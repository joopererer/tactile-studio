import {
  FileValidationError,
  MAX_PENDING_QUEUE,
  MAX_QUEUE_SIZE,
  validateAndCreatePreview,
} from '../domain/fileValidation';
import {
  assertTransitionJobState,
  resolveSafeJobMode,
} from '../domain/jobStateMachine';
import type {
  JobErrorCode,
  JobMode,
  JobState,
  JobView,
  RuntimeCapabilities,
} from '../domain/types';
import type { DesktopBridge, ImportFilesResult } from './bridge';

function createJobId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sim-${String(Date.now())}-${Math.random().toString(16).slice(2, 10)}`;
}

/**
 * Browser-only simulation bridge.
 * Strictly prohibits any filesystem mutation, deletion, or fake trash completion.
 * Tracks every allocated preview Blob URL and revokes it on cancel, completion, or dispose.
 */
export class BrowserSimulationBridge implements DesktopBridge {
  readonly kind: 'browser-simulation' | 'tauri-desktop' = 'browser-simulation';
  protected readonly jobs = new Map<string, JobView>();
  private readonly allocatedUrls = new Set<string>();
  private readonly fileFingerprintsByJob = new Map<string, string>();

  async getCapabilities(): Promise<RuntimeCapabilities> {
    return Promise.resolve({
      platform: 'browser',
      trashModeSupported: false,
      nativeDropSupported: false,
      nativePickerSupported: false,
      adapterKind: 'simulation',
      milestone: 'v0.2.0',
      appVersion: '0.2.0',
      portableMode: false,
      portableReadOnly: false,
    });
  }

  async importFiles(
    files: readonly File[],
    requestedMode: JobMode,
  ): Promise<ImportFilesResult> {
    const accepted: JobView[] = [];
    const rejected: ImportFilesResult['rejected'] = [];

    if (requestedMode === 'trash') {
      for (const file of files) {
        rejected.push({
          name: file.name,
          errorCode: 'TRASH_NOT_AVAILABLE',
        });
      }
      return { accepted, rejected };
    }

    for (const file of files) {
      if (this.pendingQueuedCount() >= MAX_PENDING_QUEUE || this.activeJobCount() >= MAX_QUEUE_SIZE) {
        rejected.push({ name: file.name, errorCode: 'QUEUE_FULL' });
        continue;
      }

      const fingerprint = `${file.name}:${String(file.size)}:${String(file.lastModified)}`;
      if (this.hasActiveFingerprint(fingerprint)) {
        rejected.push({ name: file.name, errorCode: 'DUPLICATE_IMAGE' });
        continue;
      }

      try {
        const decoded = await validateAndCreatePreview(file);
        this.allocatedUrls.add(decoded.previewUrl);

        const job: JobView = {
          id: createJobId(),
          name: file.name,
          bytes: file.size,
          mimeType: decoded.mimeType,
          width: decoded.originalWidth,
          height: decoded.originalHeight,
          mode: resolveSafeJobMode('simulation', false),
          state: 'queued',
          isSample: false,
          previewUrl: decoded.previewUrl,
          createdAtMs: Date.now(),
        };

        this.jobs.set(job.id, job);
        this.fileFingerprintsByJob.set(job.id, fingerprint);
        accepted.push(job);
      } catch (err) {
        const errorCode: JobErrorCode =
          err instanceof FileValidationError ? err.code : 'UNKNOWN_ERROR';
        rejected.push({ name: file.name, errorCode });
      }
    }

    return { accepted, rejected };
  }

  async importSample(sample: {
    name: string;
    blob: Blob;
    width: number;
    height: number;
  }): Promise<JobView> {
    const previewUrl = URL.createObjectURL(sample.blob);
    this.allocatedUrls.add(previewUrl);

    const job: JobView = {
      id: createJobId(),
      name: sample.name,
      bytes: sample.blob.size,
      mimeType: sample.blob.type || 'image/png',
      width: sample.width,
      height: sample.height,
      mode: resolveSafeJobMode('simulation', true),
      state: 'queued',
      isSample: true,
      previewUrl,
      createdAtMs: Date.now(),
    };

    this.jobs.set(job.id, job);
    return Promise.resolve(job);
  }

  async transitionJobState(
    id: string,
    nextState: JobState,
    errorCode?: JobErrorCode,
  ): Promise<JobView | null> {
    const job = this.jobs.get(id);
    if (!job) return Promise.resolve(null);

    const validated = assertTransitionJobState(job.state, nextState, job.mode);
    const updated: JobView = {
      ...job,
      state: validated,
      ...(errorCode ? { errorCode } : {}),
    };

    if (
      validated === 'completed' ||
      validated === 'cancelled' ||
      validated === 'failed' ||
      validated === 'unknown'
    ) {
      if (job.previewUrl) {
        this.revokePreviewUrl(job.previewUrl);
      }
      this.fileFingerprintsByJob.delete(id);
      delete updated.previewUrl;
    }

    this.jobs.set(id, updated);
    return Promise.resolve(updated);
  }

  async cancelJob(id: string): Promise<JobView | null> {
    const job = this.jobs.get(id);
    if (!job) return Promise.resolve(null);

    if (job.previewUrl) {
      this.revokePreviewUrl(job.previewUrl);
    }
    this.fileFingerprintsByJob.delete(id);

    const nextState = assertTransitionJobState(job.state, 'cancelled', job.mode);
    const updated: JobView = {
      ...job,
      state: nextState,
      errorCode: 'CANCELLED_BY_USER',
    };
    delete updated.previewUrl;
    this.jobs.set(id, updated);
    return Promise.resolve(updated);
  }

  async getJob(id: string): Promise<JobView | null> {
    return Promise.resolve(this.jobs.get(id) ?? null);
  }

  dispose(): void {
    for (const url of this.allocatedUrls) {
      URL.revokeObjectURL(url);
    }
    this.allocatedUrls.clear();
    this.fileFingerprintsByJob.clear();
    this.jobs.clear();
  }

  private pendingQueuedCount(): number {
    let count = 0;
    for (const job of this.jobs.values()) {
      if (job.state === 'queued') {
        count += 1;
      }
    }
    return count;
  }

  private hasActiveFingerprint(fp: string): boolean {
    for (const [jobId, existing] of this.fileFingerprintsByJob.entries()) {
      if (existing !== fp) continue;
      const job = this.jobs.get(jobId);
      if (
        job &&
        job.state !== 'completed' &&
        job.state !== 'cancelled' &&
        job.state !== 'failed' &&
        job.state !== 'unknown'
      ) {
        return true;
      }
    }
    return false;
  }

  private activeJobCount(): number {
    let count = 0;
    for (const job of this.jobs.values()) {
      if (job.state === 'queued' || job.state === 'feeding' || job.state === 'shredding') {
        count += 1;
      }
    }
    return count;
  }

  private revokePreviewUrl(url: string): void {
    if (this.allocatedUrls.has(url)) {
      URL.revokeObjectURL(url);
      this.allocatedUrls.delete(url);
    }
  }
}
