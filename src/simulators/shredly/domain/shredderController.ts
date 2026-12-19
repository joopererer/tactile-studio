import { computeCardPilePose, MAX_VISIBLE_PILE_CARDS } from './cardPileLayout';
import {
  DEFAULT_PAPER_SCALE_PERCENT,
  resolveVirtualPaperDimensionsMm,
} from './paperSize';
import { type AudioEngine } from '../engine/audio/audioEngine';
import { WebAudioEngine } from '../engine/audio/webAudioEngine';
import {
  DeterministicStripSlicer,
  createSeededRng,
  hashStringToSeed,
  type GeometrySlicer,
} from '../engine/geometry/slicer';
import { classifyTextureMaterial } from '../engine/materials/autoMatch';
import {
  BIN_CAPACITY_THRESHOLDS,
  BIN_RESOURCE_LIMITS,
  computeImageAlphaCoverage,
  createPaperVolumeRecord,
  evaluateBinCapacity,
  evaluateResourceAdmission,
  type AdmissionDecision,
  type AdmissionDecisionReason,
  type BinCapacityEvaluation,
  type FragmentGeometrySample,
  type PaperVolumeRecord,
} from '../engine/physics/binCapacity';
import {
  MatterPhysicsWorld,
  PHYSICS_BUDGET,
  type PhysicsWorldAdapter,
  type PhysicsWorldStats,
  type WorldBounds,
} from '../engine/physics/physicsWorld';
import {
  M2ShredderRenderer,
  type ActiveTextureSource,
  type ExtractingCardRenderState,
  type ShredderCanvasRenderer,
} from '../engine/rendering/shredderRenderer';
import { UnifiedSimulationScheduler } from '../engine/timeline/scheduler';
import {
  ShredTimeline,
  type TimelineClock,
  type TimelineEngine,
} from '../engine/timeline/timeline';
import type {
  AudioTelemetry,
  FrameMetrics,
  PaperImpactEvent,
  ShredEvent,
  ShredPlan,
  TimelineSnapshot,
} from '../engine/types';
import { createDesktopBridge } from '../platform';
import type { DesktopBridge, ImportFilesResult } from '../platform/bridge';
import { useJobStore } from '../stores/jobStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useStatsStore } from '../stores/statsStore';
import { createSyntheticSample, type SampleKind } from '../assets/syntheticSamples';
import { MAX_PENDING_QUEUE } from './fileValidation';
import { getCopy } from './i18n';
import { loadTextureSourceFromUrl } from './textureLoader';
import type {
  AppSettings,
  CutMode,
  JobMode,
  JobView,
  Language,
  MaterialId,
  QueueStatsSnapshot,
  PaperSizePreset,
} from './types';

const DEFAULT_BIN_BOUNDS: WorldBounds = {
  width: 372,
  height: 175,
  binTopY: 0,
  binBottomY: 145,
  binLeftX: 4,
  binRightX: 368,
};

export interface ShredderControllerDeps {
  bridge?: DesktopBridge;
  renderer?: ShredderCanvasRenderer;
  physics?: PhysicsWorldAdapter;
  audio?: AudioEngine;
  timeline?: TimelineEngine;
  slicer?: GeometrySlicer;
  clock?: TimelineClock;
  maxVisualFragments?: number;
  maxActiveBodies?: number;
  maxTextureBytes?: number;
  fullRatioOverride?: number;
  loadTexture?: (
    previewUrl: string,
    width: number,
    height: number,
  ) => Promise<ActiveTextureSource>;
}

export interface ShredStartOptions {
  manualClock?: boolean;
  seed?: number;
}

/**
 * Coordinates platform bridge, stores, unified simulation scheduler,
 * MatterPhysicsWorld, and M2 flexible paper renderer.
 *
 * StrictMode-safe: mount -> dispose -> remount cancels async work, frees
 * ImageBitmaps / Blob URLs, tears down Matter world, and stops RAF cleanly.
 */
export class ShredderController {
  readonly bridge: DesktopBridge;
  readonly renderer: ShredderCanvasRenderer;
  readonly physics: PhysicsWorldAdapter;
  readonly audio: AudioEngine;
  readonly timeline: TimelineEngine;
  readonly slicer: GeometrySlicer;
  readonly scheduler: UnifiedSimulationScheduler;

  private readonly maxVisualFragments: number;
  private readonly maxActiveBodies: number;
  private readonly maxTextureBytes: number;
  private readonly fullRatioOverride: number;
  private readonly loadTexture: (
    previewUrl: string,
    width: number,
    height: number,
  ) => Promise<ActiveTextureSource>;

  private sampleCursor = 0;
  private mountEpoch = 0;
  private activePlan: ShredPlan | null = null;
  private activeJobId: string | null = null;
  private activeTextureId: string | null = null;
  private frozenCutMode: CutMode = 'strip';
  private enteredShreddingState = false;
  private physicsTimeMs = 0;
  private lastReportedBinCount = 0;
  private lastReportedVisualCount = 0;
  private stageWidth = 372;
  private stageHeight = 220;

  private readonly paperVolumeRecords: PaperVolumeRecord[] = [];
  private readonly alphaCoverageByJob = new Map<string, number>();
  private wasPhysicallyFull = false;
  private lastAdmissionReason: AdmissionDecisionReason = 'ok';
  private lastCapacityEval: BinCapacityEvaluation | null = null;
  private readonly interactionRng = createSeededRng(0x5348414b);
  private binInteraction: {
    kind: 'shake' | 'compact';
    elapsedMs: number;
    durationMs: number;
    lastPulseIdx: number;
    pressAudioPlayed: boolean;
    endAudioPlayed: boolean;
    compApplied: boolean;
    startHeightNorm: number;
    targetPlatenY: number;
  } | null = null;

  private extractState: {
    job: JobView;
    texture: ActiveTextureSource;
    plan: ShredPlan;
    speed: number;
    materialId: MaterialId;
    cutMode: CutMode;
    startCxNorm: number;
    startCyNorm: number;
    startWidthNorm: number;
    startHeightNorm: number;
    startAngleRad: number;
    elapsedMs: number;
    liftMs: number;
    moveMs: number;
    holdMs: number;
    enteredAligned: boolean;
    epoch: number;
  } | null = null;

  private readonly retainedBinTexByJob = new Map<string, string>();
  private unsubscribeTimeline: (() => void) | null = null;
  private unsubscribeNativeEvents: (() => void) | null = null;

  constructor(deps: ShredderControllerDeps = {}) {
    this.bridge = deps.bridge ?? createDesktopBridge();
    this.renderer = deps.renderer ?? new M2ShredderRenderer();
    this.physics = deps.physics ?? new MatterPhysicsWorld();
    this.audio = deps.audio ?? new WebAudioEngine({ enableStreamTap: true });
    this.timeline = deps.timeline ?? new ShredTimeline(deps.clock);
    this.slicer = deps.slicer ?? new DeterministicStripSlicer();
    this.maxVisualFragments =
      deps.maxVisualFragments ?? PHYSICS_BUDGET.maxVisualFragments;
    this.maxActiveBodies =
      deps.maxActiveBodies ?? PHYSICS_BUDGET.maxActiveBodies;
    this.maxTextureBytes =
      deps.maxTextureBytes ?? PHYSICS_BUDGET.maxTextureMemoryBytes;
    this.fullRatioOverride =
      deps.fullRatioOverride ?? BIN_CAPACITY_THRESHOLDS.fullRatio;
    this.loadTexture = deps.loadTexture ?? loadTextureSourceFromUrl;

    this.scheduler = new UnifiedSimulationScheduler(
      {
        hasPendingWork: () =>
          Boolean(this.extractState) ||
          Boolean(this.binInteraction) ||
          this.timeline.isRunning ||
          this.physics.activeBodyCount > 0 ||
          (this.renderer.hasActiveDumpAnimation?.() ?? false),
        isActivelyAnimating: () =>
          Boolean(this.extractState) ||
          Boolean(this.binInteraction) ||
          this.timeline.isRunning ||
          this.physics.activeBodyCount > 0 ||
          (this.renderer.hasActiveDumpAnimation?.() ?? false),
        onFixedSubstep: (dtMs) => {
          this.handleFixedSubstep(dtMs);
        },
        onRenderFrame: () => {
          this.handleRenderFrame();
        },
      },
      deps.clock,
    );
  }

  async init(): Promise<void> {
    const epoch = this.mountEpoch;
    this.audio.reinit?.();

    const persistedSettings = await this.bridge.loadPersistedSettings?.();
    if (this.mountEpoch !== epoch) return;
    if (persistedSettings) {
      useSettingsStore.getState().hydrateFromBackend(persistedSettings);
    }

    const persistedStats = await this.bridge.loadPersistedStats?.();
    if (this.mountEpoch !== epoch) return;
    if (persistedStats) {
      useStatsStore.getState().applyBackendStats(persistedStats);
    }

    const settings = useSettingsStore.getState();
    this.audio.setVolume(settings.volume);
    this.audio.setMuted(settings.muted);
    this.renderer.setReducedMotion(settings.reducedMotion);
    this.renderer.setPaperSizePreset?.(settings.paperSize ?? 'auto');
    this.renderer.setPaperScalePercent?.(
      settings.paperScalePercent ?? DEFAULT_PAPER_SCALE_PERCENT,
    );

    const bounds = this.renderer.getBinWorldBounds?.() ?? DEFAULT_BIN_BOUNDS;
    this.physics.init(bounds);
    this.physics.setImpactListener((event: PaperImpactEvent) => {
      this.audio.handlePaperImpact?.(event);
    });

    if (this.renderer instanceof M2ShredderRenderer) {
      this.renderer.setBoundsChangeListener((nextBounds) => {
        this.physics.resize(nextBounds);
        this.syncStaticPileContour(nextBounds);
        this.recomputeBinCapacity();
        this.scheduler.wake();
      });
    }

    this.unsubscribeTimeline?.();
    this.unsubscribeTimeline = this.timeline.subscribe((event: ShredEvent) => {
      this.audio.handleEvent(event);
    });

    this.unsubscribeNativeEvents?.();
    this.unsubscribeNativeEvents = null;
    if (this.bridge.subscribeNativeEvents) {
      const unsub = await this.bridge.subscribeNativeEvents({
        onDragHover: (hovering) => {
          if (this.mountEpoch === epoch) {
            useJobStore.getState().setNativeDragHover(hovering);
          }
        },
        onNativeDrop: (result) => {
          if (this.mountEpoch === epoch) {
            void this.handleNativeDropResult(result, epoch);
          }
        },
        onJobUpdated: (updated) => {
          if (this.mountEpoch === epoch) {
            this.handleBackendJobUpdated(updated, epoch);
          }
        },
      });
      if (this.mountEpoch !== epoch) {
        unsub();
        return;
      }
      this.unsubscribeNativeEvents = unsub;
    }

    const caps = await this.bridge.getCapabilities();
    if (this.mountEpoch !== epoch) return;
    useJobStore.getState().setCapabilities(caps);
    if (!caps.trashModeSupported && useSettingsStore.getState().mode === 'trash') {
      useSettingsStore.getState().setMode('simulation', false);
    }

    const crashNotice = await this.bridge.getCrashRecoveryNotice?.();
    if (this.mountEpoch !== epoch) return;
    useJobStore.getState().setCrashRecoveryNotice(crashNotice ?? null);
  }

  syncAudioSettings(volume: number, muted: boolean): void {
    this.audio.setVolume(volume);
    this.audio.setMuted(muted);
  }

  syncReducedMotion(reduced: boolean): void {
    this.renderer.setReducedMotion(reduced);
  }

  syncPaperSize(preset: PaperSizePreset): void {
    this.renderer.setPaperSizePreset?.(preset);
  }

  syncPaperScalePercent(percent: number): void {
    this.renderer.setPaperScalePercent?.(percent);
  }

  private resolveStripSliceParams(imageWidth: number, imageHeight: number) {
    const s = useSettingsStore.getState();
    const paperPreset = s.paperSize ?? 'auto';
    const scalePct = s.paperScalePercent ?? DEFAULT_PAPER_SCALE_PERCENT;
    const virtualMm = resolveVirtualPaperDimensionsMm(
      imageWidth,
      imageHeight,
      paperPreset,
      scalePct,
    );
    return {
      stripWidthMm: s.stripWidthMm ?? 4,
      virtualWidthMm: virtualMm.widthMm,
    };
  }

  syncFlexSegments(segments: number): void {
    this.renderer.setFlexSegments?.(segments);
  }

  async persistSettingsToBackend(settings: AppSettings): Promise<void> {
    await this.bridge.savePersistedSettings?.(settings);
  }

  async setAlwaysOnTop(enabled: boolean): Promise<void> {
    useSettingsStore.getState().setAlwaysOnTop(enabled);
    await this.bridge.setAlwaysOnTop?.(enabled);
  }

  async setOperationMode(mode: JobMode): Promise<JobMode> {
    const caps = useJobStore.getState().capabilities;
    if (mode === 'trash' && !caps.trashModeSupported) {
      useSettingsStore.getState().setMode('simulation', false);
      return 'simulation';
    }
    const confirmed = this.bridge.setSessionMode
      ? await this.bridge.setSessionMode(mode)
      : mode;
    const effective = caps.trashModeSupported ? confirmed : 'simulation';
    useSettingsStore.getState().setMode(effective, caps.trashModeSupported);
    return effective;
  }

  async resetStatsWithBackend(): Promise<void> {
    const remoteStats = await this.bridge.resetPersistedStats?.();
    if (remoteStats) {
      useStatsStore.getState().applyBackendStats(remoteStats);
    } else {
      useStatsStore.getState().resetStats();
    }
  }

  async acknowledgeCrashRecovery(): Promise<void> {
    useJobStore.getState().setCrashRecoveryNotice(null);
    await this.bridge.acknowledgeCrashRecovery?.();
  }

  setStageDimensions(width: number, height: number): void {
    if (width > 0 && height > 0) {
      this.stageWidth = width;
      this.stageHeight = height;
    }
  }

  async openNativePicker(): Promise<boolean> {
    const jobStore = useJobStore.getState();
    if (!this.bridge.selectImagesNative || !jobStore.capabilities.nativePickerSupported) {
      return false;
    }
    if (jobStore.pendingQueue.length >= MAX_PENDING_QUEUE) {
      jobStore.setError('QUEUE_FULL', null);
      return true;
    }

    const epoch = this.mountEpoch;
    const settings = useSettingsStore.getState();
    const result = await this.bridge.selectImagesNative(settings.mode);
    if (this.mountEpoch !== epoch || !result) {
      return true;
    }
    await this.handleNativeDropResult(result, epoch);
    return true;
  }

  private isJobBusy(job: JobView | null): boolean {
    if (this.extractState) return true;
    if (!job) return false;
    return (
      job.state === 'feeding' ||
      job.state === 'shredding' ||
      job.state === 'pending_undo' ||
      job.state === 'committing'
    );
  }

  private async handleNativeDropResult(
    result: ImportFilesResult,
    epoch: number,
  ): Promise<void> {
    await this.enqueueImportedResult(result, epoch);
  }

  private async enqueueImportedResult(
    result: ImportFilesResult,
    epoch: number,
  ): Promise<void> {
    const jobStore = useJobStore.getState();
    jobStore.setLoadingPreview(true);
    jobStore.setError(null, null);

    try {
      const current = jobStore.currentJob;
      const existingPending = [...jobStore.pendingQueue];
      const rejected = [...result.rejected];
      let acceptedToAdd = [...result.accepted];

      // Determine whether a single idle preview should promote into batch card pile
      const hasSingleQueuedPreview = Boolean(current && current.state === 'queued');
      const totalIfAllAdded =
        (hasSingleQueuedPreview ? 1 : 0) + existingPending.length + acceptedToAdd.length;

      // Single-file fast path when queue is completely empty and machine is idle
      if (
        !this.isJobBusy(current) &&
        !hasSingleQueuedPreview &&
        existingPending.length === 0 &&
        acceptedToAdd.length === 1 &&
        totalIfAllAdded === 1
      ) {
        const single = acceptedToAdd[0];
        if (single) {
          await this.prepareQueuedJobVisual(single, epoch);
          if (this.mountEpoch === epoch && rejected[0]) {
            useJobStore.getState().setError(rejected[0].errorCode, rejected[0].name);
          }
          return;
        }
      }

      // If a single image was previewed at the slot, move it to front of pendingQueue
      const nextQueue: JobView[] = [...existingPending];
      if (hasSingleQueuedPreview && current) {
        this.renderer.clearActiveJob();
        this.activePlan = null;
        this.activeJobId = null;
        this.activeTextureId = null;
        nextQueue.unshift(current);
        jobStore.setCurrentJob(null);
      }

      const availableSlots = Math.max(0, MAX_PENDING_QUEUE - nextQueue.length);
      if (acceptedToAdd.length > availableSlots) {
        const overflow = acceptedToAdd.slice(availableSlots);
        acceptedToAdd = acceptedToAdd.slice(0, availableSlots);
        for (const extra of overflow) {
          rejected.push({ name: extra.name, errorCode: 'QUEUE_FULL' });
          await this.bridge.cancelJob(extra.id);
          if (this.mountEpoch !== epoch) return;
        }
      }

      nextQueue.push(...acceptedToAdd);
      jobStore.setPendingQueue(nextQueue);

      if (nextQueue.length > 0 && !this.isJobBusy(useJobStore.getState().currentJob)) {
        jobStore.setVisualPhase('queued');
      }

      if (jobStore.batchStatus === 'running' || jobStore.batchStatus === 'paused_queue') {
        const prev = jobStore.batchProgress;
        jobStore.setBatchProgress({
          total: prev.total + acceptedToAdd.length,
          completed: prev.completed,
          failed: prev.failed,
        });
      }

      if (acceptedToAdd.length === 0 && nextQueue.length === 0 && !current) {
        jobStore.setCurrentJob(null);
      }

      const firstError = rejected[0];
      if (firstError) {
        jobStore.setError(firstError.errorCode, firstError.name);
      }
    } finally {
      if (this.mountEpoch === epoch) {
        useJobStore.getState().setLoadingPreview(false);
      }
    }
  }

  handleVisibilityChange(hidden: boolean): void {
    if (hidden) {
      if (
        this.extractState ||
        this.binInteraction ||
        this.timeline.isRunning ||
        this.physics.activeBodyCount > 0
      ) {
        this.timeline.pause();
        this.scheduler.pause();
        this.audio.onPause?.('visibility');
        if (this.extractState || this.timeline.isRunning) {
          useJobStore.getState().setPaused(true);
        }
      }
    } else if (this.scheduler.paused) {
      this.timeline.resume();
      this.scheduler.resume();
      this.audio.onResume?.('visibility');
      useJobStore.getState().setPaused(false);
    }
  }

  togglePause(): void {
    if (!this.extractState && !this.timeline.isRunning && this.physics.activeBodyCount === 0) {
      return;
    }

    if (this.scheduler.paused) {
      this.timeline.resume();
      this.scheduler.resume();
      this.audio.onResume?.('user');
      useJobStore.getState().setPaused(false);
    } else {
      this.timeline.pause();
      this.scheduler.pause();
      this.audio.onPause?.('user');
      useJobStore.getState().setPaused(true);
    }
  }

  togglePauseQueue(): void {
    const jobStore = useJobStore.getState();
    if (jobStore.batchStatus === 'running') {
      jobStore.setBatchStatus('paused_queue');
    } else if (jobStore.batchStatus === 'paused_queue') {
      jobStore.setBatchStatus('running');
      if (!this.isJobBusy(jobStore.currentJob) && jobStore.pendingQueue.length > 0) {
        void this.beginExtractNextCard(this.mountEpoch);
      }
    }
  }

  async removePendingCard(jobId: string): Promise<void> {
    const epoch = this.mountEpoch;
    const jobStore = useJobStore.getState();
    const target = jobStore.pendingQueue.find((item) => item.id === jobId);
    if (!target) return;

    const remaining = jobStore.pendingQueue.filter((item) => item.id !== jobId);
    jobStore.setPendingQueue(remaining);
    await this.bridge.cancelJob(jobId);
    if (this.mountEpoch !== epoch) return;

    // If down to a single idle card and no batch active, promote back to single preview
    if (
      remaining.length === 1 &&
      !jobStore.currentJob &&
      jobStore.batchStatus === 'idle' &&
      !this.extractState
    ) {
      const lastCard = remaining[0];
      if (lastCard) {
        jobStore.setPendingQueue([]);
        await this.prepareQueuedJobVisual(lastCard, epoch);
        return;
      }
    }

    if (remaining.length === 0 && !jobStore.currentJob) {
      jobStore.setBatchStatus('idle');
      jobStore.setVisualPhase('idle');
    }
  }

  async clearPendingQueue(): Promise<void> {
    const epoch = this.mountEpoch;
    const jobStore = useJobStore.getState();
    const toClear = [...jobStore.pendingQueue];
    jobStore.setPendingQueue([]);
    if (
      jobStore.batchStatus === 'paused_bin_full' ||
      jobStore.batchStatus === 'paused_resource_limit' ||
      jobStore.batchStatus === 'paused_queue'
    ) {
      jobStore.setBatchStatus('idle');
    }
    for (const item of toClear) {
      await this.bridge.cancelJob(item.id);
      if (this.mountEpoch !== epoch) return;
    }
    if (!jobStore.currentJob) {
      jobStore.setVisualPhase('idle');
    }
  }

  async stopBatch(): Promise<void> {
    const jobStore = useJobStore.getState();
    jobStore.setBatchStatus('idle');
    if (this.isJobBusy(jobStore.currentJob) || this.extractState) {
      await this.cancelCurrentJob();
    }
  }

  async loadFiles(files: readonly File[]): Promise<void> {
    if (files.length === 0) return;

    const epoch = this.mountEpoch;
    const jobStore = useJobStore.getState();
    const settings = useSettingsStore.getState();

    // Reject excess right up front if queue already at cap
    const hasSinglePreview = jobStore.currentJob?.state === 'queued';
    const currentPendingCount = jobStore.pendingQueue.length + (hasSinglePreview ? 1 : 0);
    if (currentPendingCount >= MAX_PENDING_QUEUE) {
      jobStore.setError('QUEUE_FULL', files[0]?.name ?? null);
      return;
    }

    jobStore.setLoadingPreview(true);
    jobStore.setError(null, null);

    try {
      const result = await this.bridge.importFiles(files, settings.mode);
      if (this.mountEpoch !== epoch) return;
      await this.enqueueImportedResult(result, epoch);
    } finally {
      if (this.mountEpoch === epoch) {
        useJobStore.getState().setLoadingPreview(false);
      }
    }
  }

  async loadNextSample(language: Language): Promise<void> {
    const jobStore = useJobStore.getState();
    const hasPendingBatch = jobStore.pendingQueue.length > 0;
    const isBusy = this.isJobBusy(jobStore.currentJob);

    if (hasPendingBatch && jobStore.pendingQueue.length >= MAX_PENDING_QUEUE) {
      jobStore.setError('QUEUE_FULL', null);
      return;
    }

    const epoch = this.mountEpoch;
    const kinds: SampleKind[] = ['receipt', 'dialog', 'wireframe'];
    const kind = kinds[this.sampleCursor % kinds.length] ?? 'receipt';
    this.sampleCursor += 1;

    const copy = getCopy(language);
    const sampleName = copy.sampleNames[kind];

    if (!hasPendingBatch && !isBusy) {
      const previous = jobStore.currentJob;
      if (previous && previous.state === 'queued') {
        await this.bridge.cancelJob(previous.id);
        if (this.mountEpoch !== epoch) return;
      }

      this.renderer.clearActiveJob();
      this.activePlan = null;
      this.activeJobId = null;
      this.activeTextureId = null;
    }

    jobStore.setLoadingPreview(true);
    jobStore.setError(null, null);

    try {
      const sample = await createSyntheticSample(kind, sampleName, language);
      if (this.mountEpoch !== epoch) return;

      const job = await this.bridge.importSample(sample);
      if (this.mountEpoch !== epoch) return;

      if (hasPendingBatch || isBusy) {
        await this.enqueueImportedResult({ accepted: [job], rejected: [] }, epoch);
      } else {
        await this.prepareQueuedJobVisual(job, epoch);
      }
    } catch {
      if (this.mountEpoch === epoch) {
        if (!hasPendingBatch && !isBusy) {
          this.renderer.clearActiveJob();
          jobStore.setCurrentJob(null);
        }
        jobStore.setError('IMAGE_DECODE_FAILED', sampleName);
      }
    } finally {
      if (this.mountEpoch === epoch) {
        useJobStore.getState().setLoadingPreview(false);
      }
    }
  }

  private computeBinSheetSize(
    imgW: number,
    imgH: number,
    bounds: WorldBounds,
  ): { sheetW: number; sheetH: number } {
    if (this.renderer.computeBinSheetSize) {
      return this.renderer.computeBinSheetSize(imgW, imgH);
    }
    const binW = bounds.width;
    const binH = bounds.binBottomY - bounds.binTopY;
    const sidePad = Math.min(20, Math.max(6, binW * 0.032));
    const maxW = Math.max(48, binW - sidePad * 2);
    const maxH = Math.max(36, binH * 0.85);
    const scale = Math.min(maxW / Math.max(1, imgW), maxH / Math.max(1, imgH));
    return {
      sheetW: Math.max(24, imgW * scale),
      sheetH: Math.max(20, imgH * scale),
    };
  }

  private getCombinedSamples(bounds: WorldBounds): FragmentGeometrySample[] {
    const live = this.physics.getSnapshots().map((s) => ({
      x: s.x,
      y: s.y,
      width: s.width,
      height: s.height,
      angle: s.angle,
      isSleeping: s.isSleeping,
      fragment: s.fragment,
    }));
    const archived = this.renderer.getArchivedGeometrySamples?.(bounds) ?? [];
    if (archived.length === 0) return live;
    return [...archived, ...live];
  }

  private syncStaticPileContour(bounds: WorldBounds): void {
    const archived = this.renderer.getArchivedGeometrySamples?.(bounds) ?? [];
    if (archived.length === 0) {
      this.physics.updateStaticPileContour?.([]);
      return;
    }
    const evalRes = evaluateBinCapacity({
      records: this.paperVolumeRecords,
      samples: archived,
      bounds,
      wasPhysicallyFull: this.wasPhysicallyFull,
      fullRatioOverride: this.fullRatioOverride,
    });
    const spanY = Math.max(48, bounds.binBottomY - bounds.binTopY);
    const heightsPx = evalRes.quality.smoothedHeightsNorm.map((h) => h * spanY);
    this.physics.updateStaticPileContour?.(heightsPx);
  }

  private archiveSettledJobsIfNeeded(
    neededBodies: number,
    neededVisual: number,
    nextDecodePeakBytes: number,
  ): void {
    if (this.maxVisualFragments < BIN_RESOURCE_LIMITS.maxDynamicVisualFragments) {
      return;
    }
    if (
      !this.renderer.archiveSettledJob ||
      !this.physics.getSettledJobIds ||
      !this.physics.getJobSnapshots
    ) {
      return;
    }

    const bounds = this.renderer.getBinWorldBounds?.() ?? DEFAULT_BIN_BOUNDS;
    const completedOrder = Array.from(this.retainedBinTexByJob.keys()).filter(
      (id) => id !== this.activeJobId && id !== this.extractState?.job.id,
    );
    if (completedOrder.length === 0) return;

    const tryArchiveOne = (allowUnslept: boolean): boolean => {
      const settledSet = new Set(
        this.physics.getSettledJobIds?.(this.activeJobId, allowUnslept) ?? [],
      );
      const targetJobId = completedOrder.find((id) => settledSet.has(id));
      if (!targetJobId) return false;

      const snaps = this.physics.getJobSnapshots?.(targetJobId) ?? [];
      if (snaps.length === 0) return false;
      const ok = this.renderer.archiveSettledJob?.(targetJobId, snaps, bounds) ?? false;
      if (!ok) return false;

      this.physics.removeJobFragments(targetJobId);
      const texId = this.retainedBinTexByJob.get(targetJobId);
      if (texId) {
        this.renderer.releaseBinTexture?.(texId);
        this.retainedBinTexByJob.delete(targetJobId);
      }
      const idx = completedOrder.indexOf(targetJobId);
      if (idx >= 0) completedOrder.splice(idx, 1);
      return true;
    };

    for (let guard = 0; guard < 16; guard += 1) {
      const phys = this.physics.getStats();
      const mem = this.renderer.getMemoryBudgetStats?.() ?? {
        liveTextureBytes:
          this.renderer.getTextureStats?.().totalEstimatedBytes ?? 0,
        pileAtlasBytes: 0,
        offscreenCacheBytes: 0,
        archiveMetaBytes: 0,
        totalRendererMemoryBytes:
          this.renderer.getTextureStats?.().totalEstimatedBytes ?? 0,
      };
      const existingVisual = phys.visualFragments ?? phys.totalBodies;
      const maxLiveBodies = Math.min(
        this.maxActiveBodies,
        BIN_RESOURCE_LIMITS.maxDynamicBodies,
      );
      const needArchiveForHeadroom =
        phys.awakeBodies + neededBodies > this.maxActiveBodies ||
        phys.totalBodies + neededBodies > maxLiveBodies ||
        existingVisual + neededVisual > this.maxVisualFragments ||
        mem.liveTextureBytes + nextDecodePeakBytes >
          BIN_RESOURCE_LIMITS.archiveHeadroomLiveTextureBytes ||
        mem.totalRendererMemoryBytes + nextDecodePeakBytes >
          this.maxTextureBytes;

      if (!needArchiveForHeadroom) break;
      if (!tryArchiveOne(false)) {
        if (!tryArchiveOne(true)) break;
      }
    }

    this.syncStaticPileContour(bounds);
  }

  recomputeBinCapacity(
    resourceLimitDetail: 'active_bodies' | 'dynamic_fragments' | 'texture_memory' | 'archive_budget' | null = null,
  ): BinCapacityEvaluation {
    const bounds = this.renderer.getBinWorldBounds?.() ?? DEFAULT_BIN_BOUNDS;
    const samples = this.getCombinedSamples(bounds);
    const evalRes = evaluateBinCapacity({
      records: this.paperVolumeRecords,
      samples,
      bounds,
      wasPhysicallyFull: this.wasPhysicallyFull,
      fullRatioOverride: this.fullRatioOverride,
    });
    this.wasPhysicallyFull = evalRes.physicallyFull;
    this.lastCapacityEval = evalRes;

    const phys = this.physics.getStats();
    const archStats = this.renderer.getArchivedVisualStats?.() ?? {
      archivedJobs: 0,
      archivedPieces: 0,
      archivedVisualFragments: 0,
    };
    const totalVisual =
      (phys.visualFragments ?? phys.totalBodies) +
      archStats.archivedVisualFragments;
    const totalProxies = phys.totalBodies + archStats.archivedPieces;
    this.lastReportedBinCount = totalProxies;
    this.lastReportedVisualCount = totalVisual;

    const jobStore = useJobStore.getState();
    jobStore.setBinFragmentCount(totalProxies, totalVisual);
    jobStore.setBinCapacity({
      capacityPercent: evalRes.capacityPercent,
      nearFull: evalRes.nearFull,
      physicallyFull: evalRes.physicallyFull,
      throatBlocked: evalRes.throatBlocked,
      conservedPaperUnits: evalRes.conservedPaperUnits,
      compactedFraction: evalRes.compactedFraction,
      canCompactMore: evalRes.canCompactMore,
      visualFragmentCount: totalVisual,
      archivedJobCount: archStats.archivedJobs,
      resourceLimitDetail,
    });
    return evalRes;
  }

  getBinCapacity(): BinCapacityEvaluation {
    if (this.lastCapacityEval) return this.lastCapacityEval;
    return this.recomputeBinCapacity();
  }

  evaluateJobAdmission(params: {
    jobId: string;
    cutMode: CutMode;
    materialId: MaterialId;
    imageWidth: number;
    imageHeight: number;
    rigidBodyCount: number;
    visualFragmentCount: number;
    alphaCoverage?: number;
  }): AdmissionDecision {
    const bounds = this.renderer.getBinWorldBounds?.() ?? DEFAULT_BIN_BOUNDS;
    const sheet = this.computeBinSheetSize(
      params.imageWidth,
      params.imageHeight,
      bounds,
    );
    const nextDecodePeakBytes =
      Math.min(1536, Math.max(1, params.imageWidth)) *
      Math.min(1536, Math.max(1, params.imageHeight)) *
      4;

    this.archiveSettledJobsIfNeeded(
      params.rigidBodyCount,
      params.visualFragmentCount,
      nextDecodePeakBytes,
    );

    const currentEval = this.recomputeBinCapacity();
    const alphaCov =
      params.alphaCoverage ?? this.alphaCoverageByJob.get(params.jobId) ?? 1;
    const candidateRec = createPaperVolumeRecord({
      jobId: params.jobId,
      cutMode: params.cutMode,
      materialId: params.materialId,
      sheetWidthPx: sheet.sheetW,
      sheetHeightPx: sheet.sheetH,
      bounds,
      alphaCoverage: alphaCov,
    });
    const projectedEval = evaluateBinCapacity({
      records: [...this.paperVolumeRecords, candidateRec],
      samples: this.getCombinedSamples(bounds),
      bounds,
      wasPhysicallyFull: this.wasPhysicallyFull,
      fullRatioOverride: this.fullRatioOverride,
    });

    if (this.wasPhysicallyFull || currentEval.physicallyFull) {
      this.lastAdmissionReason = 'BIN_PHYSICALLY_FULL';
      return {
        allowed: false,
        reason: 'BIN_PHYSICALLY_FULL',
        resourceLimitDetail: null,
        capacityPercent: currentEval.capacityPercent,
        projectedCapacityPercent: projectedEval.capacityPercent,
        totalMemoryBytes:
          this.renderer.getMemoryBudgetStats?.().totalRendererMemoryBytes ??
          this.renderer.getTextureStats?.().totalEstimatedBytes ??
          0,
      };
    }

    if (currentEval.throatBlocked) {
      this.lastAdmissionReason = 'LOCAL_THROAT_CLOG';
      return {
        allowed: false,
        reason: 'LOCAL_THROAT_CLOG',
        resourceLimitDetail: null,
        capacityPercent: currentEval.capacityPercent,
        projectedCapacityPercent: projectedEval.capacityPercent,
        totalMemoryBytes:
          this.renderer.getMemoryBudgetStats?.().totalRendererMemoryBytes ??
          this.renderer.getTextureStats?.().totalEstimatedBytes ??
          0,
      };
    }

    const physStats = this.physics.getStats();
    const memStats = this.renderer.getMemoryBudgetStats?.() ?? {
      liveTextureBytes:
        this.renderer.getTextureStats?.().totalEstimatedBytes ?? 0,
      pileAtlasBytes: 0,
      offscreenCacheBytes: 0,
      archiveMetaBytes: 0,
      totalRendererMemoryBytes:
        this.renderer.getTextureStats?.().totalEstimatedBytes ?? 0,
    };
    const archStats = this.renderer.getArchivedVisualStats?.() ?? {
      archivedJobs: 0,
      archivedPieces: 0,
      archivedVisualFragments: 0,
    };

    const resDecision = evaluateResourceAdmission({
      awakeBodies: physStats.awakeBodies,
      dynamicBodies: physStats.totalBodies,
      dynamicVisualFragments: physStats.visualFragments ?? physStats.totalBodies,
      archivedFragments: archStats.archivedPieces,
      liveTextureBytes: memStats.liveTextureBytes,
      pileAtlasBytes: memStats.pileAtlasBytes,
      offscreenCacheBytes: memStats.offscreenCacheBytes,
      archiveMetaBytes: memStats.archiveMetaBytes,
      nextDecodePeakBytes,
      neededBodies: params.rigidBodyCount,
      neededVisualFragments: params.visualFragmentCount,
      maxActiveBodies: this.maxActiveBodies,
      maxDynamicVisualFragments: this.maxVisualFragments,
      maxTotalMemoryBytes: this.maxTextureBytes,
    });

    if (!resDecision.allowed) {
      this.lastAdmissionReason = resDecision.reason;
      this.recomputeBinCapacity(resDecision.detail);
      return {
        allowed: false,
        reason: resDecision.reason,
        resourceLimitDetail: resDecision.detail,
        capacityPercent: currentEval.capacityPercent,
        projectedCapacityPercent: projectedEval.capacityPercent,
        totalMemoryBytes: resDecision.totalMemoryBytes,
      };
    }

    this.lastAdmissionReason = 'ok';
    return {
      allowed: true,
      reason: 'ok',
      resourceLimitDetail: null,
      capacityPercent: currentEval.capacityPercent,
      projectedCapacityPercent: projectedEval.capacityPercent,
      totalMemoryBytes: resDecision.totalMemoryBytes,
    };
  }

  canFitJobInBin(
    rigidBodyCount: number,
    visualFragmentCount: number = rigidBodyCount,
  ): boolean {
    const decision = this.evaluateJobAdmission({
      jobId: 'preflight',
      cutMode: useSettingsStore.getState().cutMode ?? 'strip',
      materialId: 'plain_paper',
      imageWidth: 320,
      imageHeight: 240,
      rigidBodyCount,
      visualFragmentCount,
    });
    return decision.allowed;
  }

  private resolveMaterialForTexture(
    texture?: ActiveTextureSource | null,
  ): MaterialId {
    const pref = useSettingsStore.getState().material;
    if (pref !== 'auto') {
      return pref;
    }
    if (texture) {
      return classifyTextureMaterial(
        texture.source,
        texture.width,
        texture.height,
      );
    }
    return 'plain_paper';
  }

  async startBatch(options: ShredStartOptions = {}): Promise<void> {
    const jobStore = useJobStore.getState();
    if (jobStore.pendingQueue.length === 0) {
      if (jobStore.currentJob?.state === 'queued') {
        await this.startShred(options);
      }
      return;
    }

    if (jobStore.batchStatus === 'paused_queue' && this.isJobBusy(jobStore.currentJob)) {
      jobStore.setBatchStatus('running');
      return;
    }
    if (this.isJobBusy(jobStore.currentJob) || this.timeline.isRunning) {
      return;
    }

    const total =
      jobStore.batchStatus === 'paused_bin_full' ||
      jobStore.batchStatus === 'paused_resource_limit' ||
      jobStore.batchStatus === 'paused_queue'
        ? Math.max(jobStore.batchProgress.total, jobStore.pendingQueue.length)
        : jobStore.pendingQueue.length;

    if (jobStore.batchStatus === 'idle') {
      jobStore.setBatchProgress({ total, completed: 0, failed: 0 });
    }
    jobStore.setBatchStatus('running');
    jobStore.setError(null, null);

    await this.beginExtractNextCard(this.mountEpoch, options);
  }

  private async beginExtractNextCard(
    epoch: number,
    options: ShredStartOptions = {},
  ): Promise<void> {
    const jobStore = useJobStore.getState();
    const nextJob = jobStore.pendingQueue[0];
    if (!nextJob) {
      jobStore.setBatchStatus('idle');
      jobStore.setVisualPhase('idle');
      return;
    }

    const settings = useSettingsStore.getState();
    const frozenSpeed = settings.speed;
    const frozenCutMode: CutMode = settings.cutMode ?? 'strip';

    let texture: ActiveTextureSource;
    try {
      if (!nextJob.previewUrl) {
        throw new Error('Missing preview URL');
      }
      texture = await this.loadTexture(nextJob.previewUrl, nextJob.width, nextJob.height);
    } catch {
      if (this.mountEpoch !== epoch) return;
      const remaining = jobStore.pendingQueue.filter((item) => item.id !== nextJob.id);
      jobStore.setPendingQueue(remaining);
      const prevProg = jobStore.batchProgress;
      jobStore.setBatchProgress({ ...prevProg, failed: prevProg.failed + 1 });
      jobStore.setError('IMAGE_DECODE_FAILED', nextJob.name);
      await this.bridge.transitionJobState(nextJob.id, 'failed', 'IMAGE_DECODE_FAILED');
      if (remaining.length > 0 && useJobStore.getState().batchStatus === 'running') {
        await this.beginExtractNextCard(epoch, options);
      } else {
        jobStore.setBatchStatus('idle');
      }
      return;
    }

    if (this.mountEpoch !== epoch) {
      texture.release();
      return;
    }

    const alphaCov = computeImageAlphaCoverage(
      texture.source,
      texture.width,
      texture.height,
    );
    this.alphaCoverageByJob.set(nextJob.id, alphaCov);

    const resolvedMat = this.resolveMaterialForTexture(texture);
    const stripParams = this.resolveStripSliceParams(texture.width, texture.height);
    const plan = this.slicer.createPlan({
      jobId: nextJob.id,
      textureId: nextJob.id,
      imageWidth: texture.width,
      imageHeight: texture.height,
      materialId: resolvedMat,
      cutMode: frozenCutMode,
      stripWidthMm: stripParams.stripWidthMm,
      virtualWidthMm: stripParams.virtualWidthMm,
      seed: options.seed ?? hashStringToSeed(nextJob.id),
    });

    const neededBodies = plan.rigidBodyCount ?? plan.stripCount;
    const neededVisual = plan.visualFragmentCount ?? plan.stripCount;
    const admission = this.evaluateJobAdmission({
      jobId: nextJob.id,
      cutMode: frozenCutMode,
      materialId: resolvedMat,
      imageWidth: texture.width,
      imageHeight: texture.height,
      rigidBodyCount: neededBodies,
      visualFragmentCount: neededVisual,
      alphaCoverage: alphaCov,
    });
    if (!admission.allowed) {
      texture.release();
      if (admission.reason.startsWith('RESOURCE_LIMIT')) {
        jobStore.setBatchStatus('paused_resource_limit');
        jobStore.setVisualPhase('queued');
        jobStore.setError('RESOURCE_LIMIT', nextJob.name);
      } else {
        jobStore.setBatchStatus('paused_bin_full');
        jobStore.setVisualPhase('queued');
        jobStore.setError(
          admission.reason === 'LOCAL_THROAT_CLOG'
            ? 'LOCAL_THROAT_CLOG'
            : 'BIN_PHYSICALLY_FULL',
          nextJob.name,
        );
      }
      return;
    }

    // Compute exact deterministic card-pile pose BEFORE removing from pendingQueue
    const visibleCount = Math.min(MAX_VISIBLE_PILE_CARDS, jobStore.pendingQueue.length);
    const stageAspect =
      this.stageWidth > 0 && this.stageHeight > 0
        ? this.stageWidth / this.stageHeight
        : 1.6;
    const compact = this.stageWidth > 0 && this.stageWidth < 360;
    const pose = computeCardPilePose(
      nextJob.id,
      0,
      visibleCount,
      nextJob.width,
      nextJob.height,
      stageAspect,
      compact,
    );

    // Pop lead card from pile & elevate into active extraction state
    const remaining = jobStore.pendingQueue.slice(1);
    jobStore.setPendingQueue(remaining);
    const frozenJob: JobView = {
      ...nextJob,
      cutMode: frozenCutMode,
      materialId: resolvedMat,
    };
    jobStore.setCurrentJob(frozenJob);
    jobStore.setVisualPhase('extracting');
    jobStore.setPaused(false);
    if (this.scheduler.paused) {
      this.scheduler.resume();
    }
    jobStore.setError(null, null);

    await this.audio.unlock();
    if (this.mountEpoch !== epoch) {
      texture.release();
      return;
    }

    const reduced = settings.reducedMotion;
    this.extractState = {
      job: frozenJob,
      texture,
      plan,
      speed: frozenSpeed,
      materialId: resolvedMat,
      cutMode: frozenCutMode,
      startCxNorm: pose.cxNorm,
      startCyNorm: pose.cyNorm,
      startWidthNorm: pose.widthNorm,
      startHeightNorm: pose.heightNorm,
      startAngleRad: (pose.angleDeg * Math.PI) / 180,
      elapsedMs: 0,
      liftMs: reduced ? 30 : 100,
      moveMs: reduced ? 60 : 280,
      holdMs: reduced ? 30 : 160,
      enteredAligned: false,
      epoch,
    };

    this.pushExtractingRenderState();
    this.scheduler.setManualClock(Boolean(options.manualClock));
    this.scheduler.wake();
    this.handleRenderFrame();
  }

  private pushExtractingRenderState(): void {
    const ext = this.extractState;
    if (!ext) {
      this.renderer.setExtractingCard?.(null);
      return;
    }
    const liftProgress = Math.min(1, ext.elapsedMs / Math.max(1, ext.liftMs));
    const moveProgress = Math.min(
      1,
      Math.max(0, (ext.elapsedMs - ext.liftMs) / Math.max(1, ext.moveMs)),
    );
    const holdProgress = Math.min(
      1,
      Math.max(0, (ext.elapsedMs - ext.liftMs - ext.moveMs) / Math.max(1, ext.holdMs)),
    );
    const state: ExtractingCardRenderState = {
      textureId: ext.job.id,
      texture: ext.texture,
      startCxNorm: ext.startCxNorm,
      startCyNorm: ext.startCyNorm,
      startWidthNorm: ext.startWidthNorm,
      startHeightNorm: ext.startHeightNorm,
      startAngleRad: ext.startAngleRad,
      liftProgress,
      moveProgress,
      holdProgress,
    };
    this.renderer.setExtractingCard?.(state);
  }

  async startShred(options: ShredStartOptions = {}): Promise<void> {
    const jobStore = useJobStore.getState();
    const job = jobStore.currentJob;
    if ((!job || job.state !== 'queued') && jobStore.pendingQueue.length > 0) {
      await this.startBatch(options);
      return;
    }
    if (!job || job.state !== 'queued' || this.timeline.isRunning || this.extractState) {
      return;
    }

    const epoch = this.mountEpoch;
    const settings = useSettingsStore.getState();
    const frozenSpeed = settings.speed;
    const frozenCutMode: CutMode = settings.cutMode ?? 'strip';
    let frozenMaterial = job.materialId ?? this.resolveMaterialForTexture(null);

    if (!this.activePlan) {
      const textureId = job.id;
      let loadedTex: ActiveTextureSource | null = null;
      if (job.previewUrl) {
        try {
          loadedTex = await this.loadTexture(job.previewUrl, job.width, job.height);
          if (this.mountEpoch !== epoch) {
            loadedTex.release();
            return;
          }
          frozenMaterial = this.resolveMaterialForTexture(loadedTex);
        } catch {
          if (this.mountEpoch === epoch) {
            await this.bridge.transitionJobState(job.id, 'failed', 'IMAGE_DECODE_FAILED');
            jobStore.setCurrentJob(null);
            jobStore.setError('IMAGE_DECODE_FAILED', job.name);
          }
          return;
        }
      }

      if (loadedTex) {
        const cov = computeImageAlphaCoverage(
          loadedTex.source,
          loadedTex.width,
          loadedTex.height,
        );
        this.alphaCoverageByJob.set(job.id, cov);
      }
      const stripParams = this.resolveStripSliceParams(
        loadedTex?.width ?? job.width,
        loadedTex?.height ?? job.height,
      );
      this.activePlan = this.slicer.createPlan({
        jobId: job.id,
        textureId,
        imageWidth: loadedTex?.width ?? job.width,
        imageHeight: loadedTex?.height ?? job.height,
        materialId: frozenMaterial,
        cutMode: frozenCutMode,
        stripWidthMm: stripParams.stripWidthMm,
        virtualWidthMm: stripParams.virtualWidthMm,
        seed: options.seed ?? hashStringToSeed(job.id),
      });
      this.activeTextureId = textureId;

      if (loadedTex) {
        this.renderer.setActivePaper(loadedTex, this.activePlan);
      }
    } else if (this.activeTextureId) {
      // Freeze latest cutMode & material if changed in settings while preview sat queued
      const existingMat =
        settings.material === 'auto'
          ? (this.activePlan.fragments[0]?.materialId ?? 'plain_paper')
          : settings.material;
      frozenMaterial = existingMat;
      const desiredSeed = options.seed ?? this.activePlan.seed;
      const stripParams = this.resolveStripSliceParams(job.width, job.height);
      const expectedStripCount =
        frozenCutMode === 'strip'
          ? Math.max(
              1,
              Math.floor(stripParams.virtualWidthMm / stripParams.stripWidthMm) +
                (stripParams.virtualWidthMm -
                  Math.floor(stripParams.virtualWidthMm / stripParams.stripWidthMm) *
                    stripParams.stripWidthMm >
                0.05
                  ? 1
                  : 0),
            )
          : this.activePlan.stripCount;
      if (
        this.activePlan.cutMode !== frozenCutMode ||
        this.activePlan.fragments[0]?.materialId !== frozenMaterial ||
        (frozenCutMode === 'strip' && this.activePlan.stripCount !== expectedStripCount) ||
        options.seed !== undefined
      ) {
        this.activePlan = this.slicer.createPlan({
          jobId: job.id,
          textureId: this.activeTextureId,
          imageWidth: job.width,
          imageHeight: job.height,
          materialId: frozenMaterial,
          cutMode: frozenCutMode,
          stripWidthMm: stripParams.stripWidthMm,
          virtualWidthMm: stripParams.virtualWidthMm,
          seed: desiredSeed,
        });
        this.renderer.updateActivePlan?.(this.activePlan);
      }
    }

    this.frozenCutMode = frozenCutMode;

    const plan = this.activePlan;
    const neededBodies = plan.rigidBodyCount ?? plan.stripCount;
    const neededVisual = plan.visualFragmentCount ?? plan.stripCount;
    const admission = this.evaluateJobAdmission({
      jobId: job.id,
      cutMode: frozenCutMode,
      materialId: frozenMaterial,
      imageWidth: job.width,
      imageHeight: job.height,
      rigidBodyCount: neededBodies,
      visualFragmentCount: neededVisual,
    });
    if (!admission.allowed) {
      if (admission.reason.startsWith('RESOURCE_LIMIT')) {
        jobStore.setError('RESOURCE_LIMIT', job.name);
      } else {
        jobStore.setError(
          admission.reason === 'LOCAL_THROAT_CLOG'
            ? 'LOCAL_THROAT_CLOG'
            : 'BIN_PHYSICALLY_FULL',
          job.name,
        );
      }
      return;
    }

    await this.audio.unlock();
    if (this.mountEpoch !== epoch) return;

    await this.launchShredTimeline(job, plan, frozenSpeed, frozenMaterial, frozenCutMode, options, epoch);
  }

  private async launchShredTimeline(
    job: JobView,
    plan: ShredPlan,
    frozenSpeed: number,
    frozenMaterial: MaterialId,
    frozenCutMode: CutMode,
    options: ShredStartOptions,
    epoch: number,
  ): Promise<void> {
    const jobStore = useJobStore.getState();
    this.frozenCutMode = frozenCutMode;

    const feedingJob = this.bridge.startJob
      ? await this.bridge.startJob(job.id, frozenSpeed)
      : await this.bridge.transitionJobState(job.id, 'feeding');
    if (!feedingJob || this.mountEpoch !== epoch) return;
    if (feedingJob.state !== 'feeding') {
      if (feedingJob.errorCode) {
        jobStore.setError(feedingJob.errorCode, feedingJob.name);
      }
      return;
    }

    this.activeJobId = feedingJob.id;
    this.enteredShreddingState = false;
    jobStore.setCurrentJob({
      ...feedingJob,
      cutMode: frozenCutMode,
      materialId: frozenMaterial,
    });
    jobStore.setVisualPhase('feeding');
    jobStore.setPaused(false);
    if (this.scheduler.paused) {
      this.scheduler.resume();
    }
    jobStore.setError(null, null);

    // Ensure physics world matches current bin geometry before releasing strips
    const currentBounds = this.renderer.getBinWorldBounds?.() ?? DEFAULT_BIN_BOUNDS;
    this.physics.resize(currentBounds);
    this.syncStaticPileContour(currentBounds);

    if (!this.paperVolumeRecords.some((r) => r.jobId === feedingJob.id)) {
      const sheet = this.computeBinSheetSize(
        feedingJob.width,
        feedingJob.height,
        currentBounds,
      );
      this.paperVolumeRecords.push(
        createPaperVolumeRecord({
          jobId: feedingJob.id,
          cutMode: frozenCutMode,
          materialId: frozenMaterial,
          sheetWidthPx: sheet.sheetW,
          sheetHeightPx: sheet.sheetH,
          bounds: currentBounds,
          alphaCoverage: this.alphaCoverageByJob.get(feedingJob.id) ?? 1,
        }),
      );
    }

    this.audio.onJobStart?.({
      jobId: feedingJob.id,
      speed: frozenSpeed,
      materialId: frozenMaterial,
      cutMode: this.frozenCutMode,
    });

    this.scheduler.setManualClock(Boolean(options.manualClock));
    this.timeline.start({
      jobId: feedingJob.id,
      speed: frozenSpeed,
      cutSteps: plan.stripCount,
      emitPlaceholderImpacts: false, // Matter collisionStart emits real paperImpact events
      manualClock: true, // UnifiedSimulationScheduler drives fixed substeps cleanly
      onComplete: (completedId) => {
        void this.handleTimelineComplete(completedId, epoch);
      },
    });
    this.scheduler.wake();
    this.handleRenderFrame();
  }

  async cancelCurrentJob(): Promise<void> {
    const epoch = this.mountEpoch;
    const jobStore = useJobStore.getState();
    const current = jobStore.currentJob;
    if (current?.state === 'committing') {
      jobStore.setError('COMMIT_IN_PROGRESS', current.name);
      return;
    }
    const cancelledId = this.extractState?.job.id ?? this.activeJobId ?? current?.id ?? null;

    if (this.extractState) {
      this.extractState.texture.release();
      this.extractState = null;
      this.renderer.setExtractingCard?.(null);
    }

    if (this.timeline.isRunning) {
      this.timeline.stop();
    }
    if (
      cancelledId &&
      (current?.state === 'feeding' ||
        current?.state === 'shredding' ||
        current?.state === 'pending_undo')
    ) {
      this.audio.onCancelJob?.(cancelledId);
    } else {
      this.audio.stopAll();
    }

    // Remove only fragments belonging to the cancelled active job; preserve completed piles
    if (cancelledId && current?.state !== 'pending_undo') {
      this.physics.removeJobFragments(cancelledId);
      const texId = this.retainedBinTexByJob.get(cancelledId);
      if (texId) {
        this.renderer.releaseBinTexture?.(texId);
        this.retainedBinTexByJob.delete(cancelledId);
      }
      const volIdx = this.paperVolumeRecords.findIndex((r) => r.jobId === cancelledId);
      if (volIdx >= 0) {
        this.paperVolumeRecords.splice(volIdx, 1);
      }
      this.alphaCoverageByJob.delete(cancelledId);
    }

    this.renderer.clearActiveJob();
    this.activePlan = null;
    this.activeJobId = null;
    this.activeTextureId = null;
    this.enteredShreddingState = false;
    jobStore.setPaused(false);
    if (this.scheduler.paused) {
      this.scheduler.resume();
    }
    if (jobStore.batchStatus === 'running') {
      jobStore.setBatchStatus(jobStore.pendingQueue.length > 0 ? 'paused_queue' : 'idle');
    }
    jobStore.setVisualPhase(jobStore.pendingQueue.length > 0 ? 'queued' : 'idle');

    this.recomputeBinCapacity();

    if (
      current &&
      current.state !== 'completed' &&
      current.state !== 'cancelled' &&
      current.state !== 'failed' &&
      current.state !== 'unknown'
    ) {
      const cancelled = await this.bridge.cancelJob(current.id);
      if (this.mountEpoch !== epoch) return;
      if (cancelled) {
        if (cancelled.state === 'committing' || cancelled.errorCode === 'COMMIT_IN_PROGRESS') {
          const { errorCode: _discarded, ...rest } = cancelled;
          jobStore.setCurrentJob(rest);
          jobStore.setError('COMMIT_IN_PROGRESS', cancelled.name);
          this.handleRenderFrame();
          return;
        }
        jobStore.setCurrentJob(current.state === 'pending_undo' ? cancelled : null);
      }
    } else {
      jobStore.setCurrentJob(null);
    }

    jobStore.setError(null, null);
    this.handleRenderFrame();
    if (this.physics.activeBodyCount > 0 && !this.scheduler.paused) {
      this.scheduler.wake();
    }
  }

  async clearCurrentPreview(): Promise<void> {
    await this.cancelCurrentJob();
  }

  emptyBin(): void {
    const jobStore = useJobStore.getState();
    const current = jobStore.currentJob;
    if (
      current &&
      (current.state === 'feeding' ||
        current.state === 'shredding' ||
        current.state === 'committing')
    ) {
      return;
    }

    const archStats = this.renderer.getArchivedVisualStats?.() ?? {
      archivedJobs: 0,
      archivedPieces: 0,
      archivedVisualFragments: 0,
    };
    const hadFragments =
      this.physics.getStats().totalBodies > 0 || archStats.archivedPieces > 0;
    if (hadFragments && !useSettingsStore.getState().reducedMotion) {
      this.renderer.startBinDumpAnimation?.();
    }
    this.binInteraction = null;
    jobStore.setBinActionState('idle');
    this.renderer.setBinShakeOffset?.(null);
    this.renderer.setCompactionPlatenState?.(null);

    this.physics.clear();
    this.retainedBinTexByJob.clear();
    this.paperVolumeRecords.length = 0;
    this.alphaCoverageByJob.clear();
    this.wasPhysicallyFull = false;
    this.lastAdmissionReason = 'ok';
    this.renderer.clearBin();
    this.audio.onBinEmpty?.(hadFragments);
    this.lastReportedBinCount = 0;
    this.lastReportedVisualCount = 0;
    this.recomputeBinCapacity();

    if (
      jobStore.lastErrorCode === 'BIN_FULL' ||
      jobStore.lastErrorCode === 'BIN_PHYSICALLY_FULL' ||
      jobStore.lastErrorCode === 'LOCAL_THROAT_CLOG' ||
      jobStore.lastErrorCode === 'RESOURCE_LIMIT' ||
      jobStore.lastErrorCode === 'NO_COMPACT_HEADROOM'
    ) {
      jobStore.setError(null, null);
    }
    if (
      jobStore.batchStatus === 'paused_bin_full' ||
      jobStore.batchStatus === 'paused_resource_limit'
    ) {
      jobStore.setBatchStatus(jobStore.pendingQueue.length > 0 ? 'paused_queue' : 'idle');
    }
    if (this.renderer.hasActiveDumpAnimation?.()) {
      this.scheduler.wake();
    }
    this.handleRenderFrame();
  }

  private canStartBinInteraction(): boolean {
    const jobStore = useJobStore.getState();
    const cur = jobStore.currentJob;
    if (
      this.extractState ||
      this.timeline.isRunning ||
      this.binInteraction !== null ||
      cur?.state === 'feeding' ||
      cur?.state === 'shredding' ||
      cur?.state === 'committing'
    ) {
      return false;
    }
    const phys = this.physics.getStats();
    const arch = this.renderer.getArchivedVisualStats?.() ?? {
      archivedJobs: 0,
      archivedPieces: 0,
      archivedVisualFragments: 0,
    };
    return phys.totalBodies > 0 || arch.archivedPieces > 0;
  }

  shakeBin(): boolean {
    if (!this.canStartBinInteraction()) return false;
    const jobStore = useJobStore.getState();
    const reduced = useSettingsStore.getState().reducedMotion;
    const durationMs = reduced ? 280 : 740;

    void this.audio.unlock().then(() => {
      this.audio.onBinShake?.(reduced ? 0.6 : 1.0);
    });
    this.audio.onBinShake?.(reduced ? 0.6 : 1.0);

    if (
      jobStore.lastErrorCode === 'BIN_FULL' ||
      jobStore.lastErrorCode === 'BIN_PHYSICALLY_FULL' ||
      jobStore.lastErrorCode === 'LOCAL_THROAT_CLOG' ||
      jobStore.lastErrorCode === 'RESOURCE_LIMIT' ||
      jobStore.lastErrorCode === 'NO_COMPACT_HEADROOM'
    ) {
      jobStore.setError(null, null);
    }

    this.binInteraction = {
      kind: 'shake',
      elapsedMs: 0,
      durationMs,
      lastPulseIdx: -1,
      pressAudioPlayed: false,
      endAudioPlayed: false,
      compApplied: false,
      startHeightNorm: 0,
      targetPlatenY: 0,
    };
    jobStore.setBinActionState('shaking');
    this.scheduler.wake();
    this.handleRenderFrame();
    return true;
  }

  compactBin(): boolean {
    if (!this.canStartBinInteraction()) return false;
    const jobStore = useJobStore.getState();
    const currentEval = this.recomputeBinCapacity();
    if (!currentEval.canCompactMore) {
      jobStore.setError('NO_COMPACT_HEADROOM', null);
      return false;
    }

    const reduced = useSettingsStore.getState().reducedMotion;
    const durationMs = reduced ? 540 : 1280;
    const bounds = this.renderer.getBinWorldBounds?.() ?? DEFAULT_BIN_BOUNDS;
    const spanY = Math.max(48, bounds.binBottomY - bounds.binTopY);
    const startHeightNorm = Math.max(
      0.16,
      currentEval.quality.meanHeightNorm * 0.72 +
        currentEval.quality.centralThroatHeightNorm * 0.28,
    );
    const targetHeightNorm = Math.max(0.08, startHeightNorm * 0.72);
    const targetPlatenY = bounds.binBottomY - targetHeightNorm * spanY;

    void this.audio.unlock().then(() => {
      this.audio.onBinCompactStart?.();
    });
    this.audio.onBinCompactStart?.();

    if (
      jobStore.lastErrorCode === 'BIN_FULL' ||
      jobStore.lastErrorCode === 'BIN_PHYSICALLY_FULL' ||
      jobStore.lastErrorCode === 'LOCAL_THROAT_CLOG' ||
      jobStore.lastErrorCode === 'RESOURCE_LIMIT' ||
      jobStore.lastErrorCode === 'NO_COMPACT_HEADROOM'
    ) {
      jobStore.setError(null, null);
    }

    this.binInteraction = {
      kind: 'compact',
      elapsedMs: 0,
      durationMs,
      lastPulseIdx: -1,
      pressAudioPlayed: false,
      endAudioPlayed: false,
      compApplied: false,
      startHeightNorm,
      targetPlatenY,
    };
    jobStore.setBinActionState('compacting');
    this.scheduler.wake();
    this.handleRenderFrame();
    return true;
  }

  async playTestAudioSample(): Promise<void> {
    if (this.timeline.isRunning) return;
    await this.audio.playTestSample?.();
  }

  getAudioTelemetry(): AudioTelemetry | undefined {
    return this.audio.getTelemetry?.();
  }

  getCaptureMediaStream(): MediaStream | null {
    return this.audio.getCaptureMediaStream?.() ?? null;
  }

  advanceManualClock(ms: number): TimelineSnapshot {
    this.scheduler.advanceBy(ms);
    return this.timeline.getSnapshot();
  }

  getTimelineSnapshot(): TimelineSnapshot {
    return this.timeline.getSnapshot();
  }

  getPhysicsStats(): PhysicsWorldStats {
    return this.physics.getStats();
  }

  getFrameMetrics(): FrameMetrics {
    const timing = this.scheduler.getTimingStats();
    const phys = this.physics.getStats();
    const mem = this.renderer.getMemoryBudgetStats?.() ?? {
      liveTextureBytes:
        this.renderer.getTextureStats?.().totalEstimatedBytes ?? 0,
      pileAtlasBytes: 0,
      offscreenCacheBytes: 0,
      archiveMetaBytes: 0,
      totalRendererMemoryBytes:
        this.renderer.getTextureStats?.().totalEstimatedBytes ?? 0,
    };
    const arch = this.renderer.getArchivedVisualStats?.() ?? {
      archivedJobs: 0,
      archivedPieces: 0,
      archivedVisualFragments: 0,
    };
    const cap = this.getBinCapacity();
    const queueStats = this.getQueueStats();
    const perfBreakdown = this.renderer.getPerfBreakdown?.();
    return {
      fps: timing.fps,
      frameTimeMs: timing.frameTimeMs,
      p50FrameMs: timing.p50FrameMs,
      p95FrameMs: timing.p95FrameMs,
      p99FrameMs: timing.p99FrameMs,
      maxFrameMs: timing.maxFrameMs,
      sampleCount: timing.sampleCount,
      longFrameCount: timing.longFrameCount,
      lifetimeTotalFrames: timing.lifetimeTotalFrames,
      lifetimeLongFrames: timing.lifetimeLongFrames,
      longFrameThresholdMs: timing.longFrameThresholdMs,
      activeFrameCount: timing.activeFrameCount,
      activeP95FrameMs: timing.activeP95FrameMs,
      activeP99FrameMs: timing.activeP99FrameMs,
      activeLongFrames: timing.activeLongFrames,
      idleLongFrames: timing.idleLongFrames,
      activeBodies: phys.awakeBodies,
      sleepingBodies: phys.sleepingBodies,
      totalBodies: phys.totalBodies,
      visualFragments:
        (phys.visualFragments ?? phys.totalBodies) +
        arch.archivedVisualFragments,
      archivedBodies: arch.archivedPieces,
      archivedVisualFragments: arch.archivedVisualFragments,
      textureBytes: mem.liveTextureBytes,
      pileAtlasBytes: mem.pileAtlasBytes,
      offscreenCacheBytes: mem.offscreenCacheBytes,
      archiveMetaBytes: mem.archiveMetaBytes,
      totalRendererMemoryBytes: mem.totalRendererMemoryBytes,
      binCapacityPercent: cap.capacityPercent,
      binNearFull: cap.nearFull,
      binPhysicallyFull: cap.physicallyFull,
      throatBlocked: cap.throatBlocked,
      conservedPaperUnits: cap.conservedPaperUnits,
      compactionGainPercent: Math.round(cap.compactedFraction * 100),
      lastAdmissionReason: this.lastAdmissionReason,
      pendingQueueCount: queueStats.pendingCount,
      queuePreviewBytes: queueStats.estimatedQueuePreviewBytes,
      ...(perfBreakdown ? { perfBreakdown } : {}),
    };
  }

  dispose(): void {
    this.mountEpoch += 1;
    this.unsubscribeTimeline?.();
    this.unsubscribeTimeline = null;
    this.unsubscribeNativeEvents?.();
    this.unsubscribeNativeEvents = null;
    this.scheduler.dispose();
    this.timeline.dispose();
    this.audio.dispose();
    this.physics.dispose();
    if (this.extractState) {
      this.extractState.texture.release();
      this.extractState = null;
    }
    this.renderer.dispose();
    this.bridge.dispose();
    this.retainedBinTexByJob.clear();
    this.paperVolumeRecords.length = 0;
    this.alphaCoverageByJob.clear();
    this.binInteraction = null;
    this.lastCapacityEval = null;
    this.wasPhysicallyFull = false;
    this.activePlan = null;
    this.activeJobId = null;
    this.activeTextureId = null;
    this.enteredShreddingState = false;
    useJobStore.getState().reset();
  }

  getQueueStats(): QueueStatsSnapshot {
    const store = useJobStore.getState();
    let previewBytes = 0;
    for (const item of store.pendingQueue) {
      previewBytes += Math.min(item.bytes, 512 * 1024);
    }
    return {
      pendingCount: store.pendingQueue.length,
      activeCount: this.isJobBusy(store.currentJob) ? 1 : 0,
      completedCount: store.batchProgress.completed,
      failedCount: store.batchProgress.failed,
      estimatedQueuePreviewBytes: previewBytes,
    };
  }

  private handleFixedSubstep(dtMs: number): void {
    // 0. Advance card-pile extraction animation if active (same fixed-step scheduler)
    if (this.extractState) {
      const ext = this.extractState;
      ext.elapsedMs += dtMs * ext.speed;
      if (!ext.enteredAligned && ext.elapsedMs >= ext.liftMs + ext.moveMs) {
        ext.enteredAligned = true;
        useJobStore.getState().setVisualPhase('aligned');
      }
      this.pushExtractingRenderState();

      if (ext.elapsedMs >= ext.liftMs + ext.moveMs + ext.holdMs) {
        this.extractState = null;
        this.renderer.setExtractingCard?.(null);
        this.activePlan = ext.plan;
        this.activeTextureId = ext.job.id;
        this.timeline.resetToIdle?.();
        this.renderer.setActivePaper(ext.texture, ext.plan);
        void this.launchShredTimeline(
          ext.job,
          ext.plan,
          ext.speed,
          ext.materialId,
          ext.cutMode,
          { manualClock: this.scheduler.isManualClock },
          ext.epoch,
        );
      }
    }

    // 1. Advance timeline substep
    const snap =
      this.timeline.isRunning && !this.timeline.isPaused
        ? this.timeline.stepSubstep(dtMs)
        : this.timeline.getSnapshot();

    // 2. Consume release handoffs once per strip & retain bin texture reference
    if (this.activePlan && this.activeJobId) {
      const releases = this.renderer.extractPendingReleases?.(snap) ?? [];
      if (releases.length > 0) {
        if (!this.retainedBinTexByJob.has(this.activeJobId) && this.activeTextureId) {
          if (this.renderer.retainBinTexture?.(this.activeTextureId)) {
            this.retainedBinTexByJob.set(this.activeJobId, this.activeTextureId);
          }
        }
        for (const seedState of releases) {
          this.physics.spawnReleasedFragment(seedState);
        }
      }

      // Low-frequency job state promotion once feed starts
      if (
        !this.enteredShreddingState &&
        (snap.stage === 'feed' ||
          snap.stage === 'release' ||
          snap.stage === 'settle')
      ) {
        this.enteredShreddingState = true;
        useJobStore.getState().setVisualPhase('shredding');
        const targetId = this.activeJobId;
        const epoch = this.mountEpoch;
        const advancePromise = this.bridge.advanceJobToShredding
          ? this.bridge.advanceJobToShredding(targetId)
          : this.bridge.transitionJobState(targetId, 'shredding');
        void advancePromise.then((updated) => {
          if (updated && this.mountEpoch === epoch && this.activeJobId === targetId) {
            useJobStore.getState().setCurrentJob(updated);
          }
        });
      }
    }

    // 3. Advance bin interactions (Shake / Compact) driven strictly by unified scheduler
    this.stepBinInteraction(dtMs);

    // 4. Advance Matter physics & optional bin-empty dump animation at fixed 1/60s step
    this.renderer.stepBinDump?.(dtMs);
    const physStats = this.physics.getStats();
    if (physStats.totalBodies > 0) {
      this.physicsTimeMs += dtMs;
      this.physics.step(dtMs);
    }

    const physSnapshotStats = this.physics.getStats();
    const archStats = this.renderer.getArchivedVisualStats?.() ?? {
      archivedJobs: 0,
      archivedPieces: 0,
      archivedVisualFragments: 0,
    };
    const totalBodies = physSnapshotStats.totalBodies + archStats.archivedPieces;
    const totalVisual =
      (physSnapshotStats.visualFragments ?? physSnapshotStats.totalBodies) +
      archStats.archivedVisualFragments;
    if (
      totalBodies !== this.lastReportedBinCount ||
      totalVisual !== this.lastReportedVisualCount
    ) {
      this.lastReportedBinCount = totalBodies;
      this.lastReportedVisualCount = totalVisual;
      useJobStore.getState().setBinFragmentCount(totalBodies, totalVisual);
    }
  }

  private stepBinInteraction(dtMs: number): void {
    const act = this.binInteraction;
    if (!act) return;

    act.elapsedMs += Math.max(0, dtMs);
    const t = Math.min(1, act.elapsedMs / Math.max(1, act.durationMs));
    const bounds = this.renderer.getBinWorldBounds?.() ?? DEFAULT_BIN_BOUNDS;
    const spanY = Math.max(48, bounds.binBottomY - bounds.binTopY);
    const reduced = useSettingsStore.getState().reducedMotion;

    if (act.kind === 'shake') {
      const env = Math.sin(Math.PI * t);
      const pulseIdx = Math.floor(t * 5);
      const phaseSign = pulseIdx % 2 === 0 ? 1 : -1;

      this.renderer.setBinShakeOffset?.({
        dx: reduced ? 0 : Math.sin(t * Math.PI * 5) * 3.4 * env,
        dy: reduced ? 0 : Math.abs(Math.cos(t * Math.PI * 5)) * 1.4 * env,
        tilt: reduced ? 0 : Math.sin(t * Math.PI * 5) * 0.01 * env,
      });

      if (pulseIdx > act.lastPulseIdx) {
        act.lastPulseIdx = pulseIdx;
        this.physics.applyShakeImpulse?.(
          (reduced ? 0.45 : 0.95) * env,
          phaseSign,
          this.interactionRng,
        );
        this.renderer.applyShakeToArchived?.(0.45 * env, this.interactionRng);
      }

      if (t >= 1) {
        this.binInteraction = null;
        this.renderer.setBinShakeOffset?.(null);
        for (const rec of this.paperVolumeRecords) {
          rec.settlingReduction = Math.min(
            0.08,
            rec.settlingReduction + (0.08 - rec.settlingReduction) * 0.68,
          );
        }
        this.syncStaticPileContour(bounds);
        const postEval = this.recomputeBinCapacity();
        const jobStore = useJobStore.getState();
        jobStore.setBinActionState('idle');
        if (
          (jobStore.batchStatus === 'paused_bin_full' ||
            jobStore.batchStatus === 'paused_resource_limit') &&
          !postEval.physicallyFull &&
          !postEval.throatBlocked
        ) {
          jobStore.setBatchStatus('paused_queue');
        }
      }
      return;
    }

    // Mechanical platen compaction timeline: descend (0..0.42), dwell (0.42..0.68), retract (0.68..1)
    const topRestY = bounds.binTopY + 8;
    let curPlatenY: number;
    let pressureProgress: number;

    if (t < 0.42) {
      const u = t / 0.42;
      const ease = 1 - Math.pow(1 - u, 2);
      curPlatenY = topRestY + (act.targetPlatenY - topRestY) * ease;
      pressureProgress = u * 0.45;
      this.physics.applyCompactStep?.(curPlatenY, 0.14);
    } else if (t < 0.68) {
      curPlatenY = act.targetPlatenY;
      pressureProgress = 0.55 + ((t - 0.42) / 0.26) * 0.45;
      if (!act.pressAudioPlayed) {
        act.pressAudioPlayed = true;
        this.audio.onBinCompactPress?.();
      }
      if (!act.compApplied) {
        act.compApplied = true;
        const targetHeightFromFloorNorm = Math.max(
          0.06,
          (bounds.binBottomY - act.targetPlatenY) / spanY,
        );
        this.physics.applyCompactStep?.(act.targetPlatenY, 0.48);
        this.renderer.applyCompactToArchived?.(targetHeightFromFloorNorm, 0.45);
        for (const rec of this.paperVolumeRecords) {
          const remaining = Math.max(0, rec.maxCompaction - rec.compactionApplied);
          rec.compactionApplied = Math.min(
            rec.maxCompaction,
            rec.compactionApplied + remaining * 0.46,
          );
        }
      }
    } else {
      const u = (t - 0.68) / 0.32;
      const ease = u * u;
      curPlatenY = act.targetPlatenY + (topRestY - act.targetPlatenY) * ease;
      pressureProgress = (1 - u) * 0.35;
      if (!act.endAudioPlayed) {
        act.endAudioPlayed = true;
        this.audio.onBinCompactEnd?.();
      }
    }

    this.renderer.setCompactionPlatenState?.({
      active: t < 1,
      platenY: curPlatenY,
      pressureProgress,
    });

    if (t >= 1) {
      this.binInteraction = null;
      this.renderer.setCompactionPlatenState?.(null);
      this.syncStaticPileContour(bounds);
      const postEval = this.recomputeBinCapacity();
      const jobStore = useJobStore.getState();
      jobStore.setBinActionState('idle');
      if (
        (jobStore.batchStatus === 'paused_bin_full' ||
          jobStore.batchStatus === 'paused_resource_limit') &&
        !postEval.physicallyFull &&
        !postEval.throatBlocked
      ) {
        jobStore.setBatchStatus('paused_queue');
      }
    }
  }

  private handleRenderFrame(): void {
    const snap = this.timeline.getSnapshot();
    const bodies = this.physics.getSnapshots();
    const motorLoad = this.audio.updateMotionTelemetry?.(snap) ?? 0;
    this.renderer.renderFrame(snap, bodies, this.physicsTimeMs, motorLoad);
  }

  private async prepareQueuedJobVisual(
    job: JobView,
    epoch: number,
  ): Promise<void> {
    const jobStore = useJobStore.getState();

    if (!job.previewUrl) {
      jobStore.setCurrentJob(job);
      return;
    }

    const texture = await this.loadTexture(job.previewUrl, job.width, job.height);
    if (this.mountEpoch !== epoch) {
      texture.release();
      return;
    }

    this.alphaCoverageByJob.set(
      job.id,
      computeImageAlphaCoverage(texture.source, texture.width, texture.height),
    );

    const textureId = job.id;
    const cutMode: CutMode = useSettingsStore.getState().cutMode ?? 'strip';
    const resolvedMaterial = this.resolveMaterialForTexture(texture);
    const stripParams = this.resolveStripSliceParams(texture.width, texture.height);
    const plan = this.slicer.createPlan({
      jobId: job.id,
      textureId,
      imageWidth: texture.width,
      imageHeight: texture.height,
      materialId: resolvedMaterial,
      cutMode,
      stripWidthMm: stripParams.stripWidthMm,
      virtualWidthMm: stripParams.virtualWidthMm,
      seed: hashStringToSeed(job.id),
    });

    this.activePlan = plan;
    this.activeTextureId = textureId;
    this.timeline.resetToIdle?.();
    this.renderer.setActivePaper(texture, plan);
    jobStore.setVisualPhase('queued');
    jobStore.setCurrentJob({
      ...job,
      cutMode,
      materialId: resolvedMaterial,
      ...(useSettingsStore.getState().material === 'auto'
        ? { autoMatchedMaterial: resolvedMaterial }
        : {}),
    });
    this.handleRenderFrame();
  }

  private async handleTimelineComplete(
    completedJobId: string,
    epoch: number,
  ): Promise<void> {
    if (this.mountEpoch !== epoch || this.activeJobId !== completedJobId) {
      return;
    }

    const existing = await this.bridge.getJob(completedJobId);
    if (!existing || this.mountEpoch !== epoch) return;

    let current = existing;
    if (current.state === 'feeding') {
      const promoted = this.bridge.advanceJobToShredding
        ? await this.bridge.advanceJobToShredding(completedJobId)
        : await this.bridge.transitionJobState(completedJobId, 'shredding');
      if (!promoted || this.mountEpoch !== epoch) return;
      current = promoted;
    }

    if (current.state !== 'shredding') return;

    const nextView = this.bridge.markAnimationComplete
      ? await this.bridge.markAnimationComplete(completedJobId)
      : await this.bridge.transitionJobState(completedJobId, 'completed');
    if (!nextView || this.mountEpoch !== epoch) return;

    // Release active feed/preview texture reference; bin keeps its own retained reference!
    this.renderer.clearActiveJob();
    this.activePlan = null;
    this.activeJobId = null;
    this.activeTextureId = null;
    this.enteredShreddingState = false;

    const jobStore = useJobStore.getState();
    jobStore.setPaused(false);
    if (this.scheduler.paused) {
      this.scheduler.resume();
    }
    this.recomputeBinCapacity();
    jobStore.setCurrentJob(nextView);

    if (nextView.mode === 'simulation' && nextView.state === 'completed') {
      if (this.bridge.recordSimulationCompleted && !nextView.isSample) {
        const remoteStats = await this.bridge.recordSimulationCompleted(nextView.id);
        if (remoteStats && this.mountEpoch === epoch) {
          useStatsStore.getState().applyBackendStats(remoteStats);
        }
      } else {
        useStatsStore.getState().incrementSimulation();
      }
    } else if (nextView.errorCode && (nextView.state === 'failed' || nextView.state === 'unknown')) {
      jobStore.setError(nextView.errorCode, nextView.name);
    }

    this.handleRenderFrame();

    if (
      jobStore.batchStatus === 'running' &&
      jobStore.pendingQueue.length > 0 &&
      !this.scheduler.paused
    ) {
      const prevProg = jobStore.batchProgress;
      jobStore.setBatchProgress({
        total: prevProg.total,
        completed: prevProg.completed + (nextView.state === 'completed' ? 1 : 0),
        failed: prevProg.failed + (nextView.state === 'failed' ? 1 : 0),
      });
      await this.beginExtractNextCard(epoch, { manualClock: this.scheduler.isManualClock });
    } else if (jobStore.pendingQueue.length === 0) {
      if (jobStore.batchStatus === 'running') {
        const prevProg = jobStore.batchProgress;
        jobStore.setBatchProgress({
          total: prevProg.total,
          completed: prevProg.completed + (nextView.state === 'completed' ? 1 : 0),
          failed: prevProg.failed + (nextView.state === 'failed' ? 1 : 0),
        });
      }
      jobStore.setBatchStatus('idle');
      jobStore.setVisualPhase('settled');
    }
  }

  private handleBackendJobUpdated(updated: JobView, _epoch: number): void {
    const jobStore = useJobStore.getState();
    const current = jobStore.currentJob;
    if (current && current.id !== updated.id && this.isJobBusy(current)) {
      return;
    }
    if (
      current &&
      current.id === updated.id &&
      typeof current.revision === 'number' &&
      typeof updated.revision === 'number' &&
      updated.revision < current.revision
    ) {
      return;
    }

    jobStore.setCurrentJob(updated);

    if ((updated.state === 'failed' || updated.state === 'unknown') && updated.errorCode) {
      jobStore.setError(updated.errorCode, updated.name);
    }
  }
}
