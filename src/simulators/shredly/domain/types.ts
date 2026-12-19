export type JobMode = 'simulation' | 'trash';

export type JobState =
  | 'queued'
  | 'feeding'
  | 'shredding'
  | 'pending_undo'
  | 'committing'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'unknown';

export type MaterialId =
  | 'plain_paper'
  | 'photo_paper'
  | 'thermal_paper'
  | 'film'
  | 'kraft_paper';

export type MaterialPreference = MaterialId | 'auto';

export type PaperSizePreset = 'auto' | 'a4' | 'b5' | 'a5' | 'a6' | 'photo_4x6';

export type CutMode = 'strip' | 'cross' | 'micro';

export type StripWidthMm = 10 | 6 | 4 | 2;

export type BatchStatus =
  | 'idle'
  | 'running'
  | 'paused_queue'
  | 'paused_bin_full'
  | 'paused_resource_limit';

export type VisualPhase =
  | 'idle'
  | 'queued'
  | 'extracting'
  | 'aligned'
  | 'feeding'
  | 'shredding'
  | 'settled';

export type Language = 'zh-CN' | 'en';

export type JobErrorCode =
  | 'INVALID_FILE_TYPE'
  | 'FILE_TOO_LARGE'
  | 'EMPTY_FILE'
  | 'IMAGE_DECODE_FAILED'
  | 'DIMENSIONS_TOO_LARGE'
  | 'QUEUE_FULL'
  | 'BIN_FULL'
  | 'BIN_PHYSICALLY_FULL'
  | 'LOCAL_THROAT_CLOG'
  | 'RESOURCE_LIMIT'
  | 'NO_COMPACT_HEADROOM'
  | 'DUPLICATE_IMAGE'
  | 'TRASH_NOT_AVAILABLE'
  | 'INVALID_STATE_TRANSITION'
  | 'CANCELLED_BY_USER'
  | 'COMMIT_IN_PROGRESS'
  | 'FILE_IDENTITY_CHANGED'
  | 'UNSAFE_FILE_LOCATION'
  | 'TRASH_MOVE_FAILED'
  | 'TRASH_OUTCOME_UNKNOWN'
  | 'UNAUTHORIZED_JOB'
  | 'PREVIEW_TOO_EARLY'
  | 'IPC_ERROR'
  | 'UNKNOWN_ERROR';

export interface JobView {
  id: string;
  name: string;
  bytes: number;
  mimeType: string;
  width: number;
  height: number;
  mode: JobMode;
  state: JobState;
  isSample: boolean;
  cutMode?: CutMode;
  materialId?: MaterialId;
  autoMatchedMaterial?: MaterialId;
  previewUrl?: string;
  undoDeadlineMs?: number;
  undoRemainingMs?: number;
  errorCode?: JobErrorCode;
  errorMessage?: string;
  createdAtMs: number;
  revision?: number;
  sessionId?: string;
}

export interface AppSettings {
  schemaVersion: 1;
  mode: JobMode;
  volume: number;
  muted: boolean;
  speed: number;
  reducedMotion: boolean;
  material: MaterialPreference;
  cutMode?: CutMode;
  stripWidthMm?: StripWidthMm;
  paperSize?: PaperSizePreset;
  /** Virtual paper scale percentage [60..100], step 5, default 85 (100 matches W1.1d) */
  paperScalePercent?: number;
  alwaysOnTop: boolean;
  language: Language;
}

export interface BatchProgress {
  total: number;
  completed: number;
  failed: number;
}

export interface QueueStatsSnapshot {
  pendingCount: number;
  activeCount: number;
  completedCount: number;
  failedCount: number;
  estimatedQueuePreviewBytes: number;
}

export interface AppStats {
  recycledCount: number;
  recycledBytes: number;
  simulationCount: number;
}

export interface CrashRecoveryNotice {
  jobToken: string;
  startedAtUnixMs: number;
}

export interface RuntimeCapabilities {
  platform: string;
  trashModeSupported: boolean;
  nativeDropSupported: boolean;
  nativePickerSupported?: boolean;
  adapterKind?: 'simulation' | 'disabled' | 'mock' | 'native';
  milestone: string;
  sessionId?: string;
  portableMode?: boolean;
  portableReadOnly?: boolean;
  appVersion?: string;
}

export type BinActionState = 'idle' | 'shaking' | 'compacting';

export type ResourceLimitDetail =
  | 'active_bodies'
  | 'dynamic_fragments'
  | 'texture_memory'
  | 'archive_budget';

export interface BinCapacityView {
  capacityPercent: number;
  nearFull: boolean;
  physicallyFull: boolean;
  throatBlocked: boolean;
  conservedPaperUnits: number;
  compactedFraction: number;
  canCompactMore: boolean;
  visualFragmentCount: number;
  archivedJobCount: number;
  resourceLimitDetail: ResourceLimitDetail | null;
}
