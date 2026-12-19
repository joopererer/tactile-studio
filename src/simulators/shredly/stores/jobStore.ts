import { create } from 'zustand';
import type {
  BatchProgress,
  BatchStatus,
  BinActionState,
  BinCapacityView,
  CrashRecoveryNotice,
  JobErrorCode,
  JobView,
  RuntimeCapabilities,
  VisualPhase,
} from '../domain/types';

const DEFAULT_BIN_CAPACITY: BinCapacityView = {
  capacityPercent: 0,
  nearFull: false,
  physicallyFull: false,
  throatBlocked: false,
  conservedPaperUnits: 0,
  compactedFraction: 0,
  canCompactMore: false,
  visualFragmentCount: 0,
  archivedJobCount: 0,
  resourceLimitDetail: null,
};

interface JobStoreState {
  currentJob: JobView | null;
  pendingQueue: JobView[];
  batchStatus: BatchStatus;
  visualPhase: VisualPhase;
  batchProgress: BatchProgress;
  lastErrorCode: JobErrorCode | null;
  lastErrorFile: string | null;
  capabilities: RuntimeCapabilities;
  isLoadingPreview: boolean;
  isPaused: boolean;
  nativeDragHover: boolean;
  crashRecoveryNotice: CrashRecoveryNotice | null;
  binFragmentCount: number;
  binVisualCount: number;
  binActionState: BinActionState;
  binCapacity: BinCapacityView;
  setCapabilities: (capabilities: RuntimeCapabilities) => void;
  setCurrentJob: (job: JobView | null) => void;
  setPendingQueue: (queue: JobView[]) => void;
  setBatchStatus: (status: BatchStatus) => void;
  setVisualPhase: (phase: VisualPhase) => void;
  setBatchProgress: (progress: BatchProgress) => void;
  setLoadingPreview: (loading: boolean) => void;
  setPaused: (paused: boolean) => void;
  setNativeDragHover: (hover: boolean) => void;
  setCrashRecoveryNotice: (notice: CrashRecoveryNotice | null) => void;
  setBinFragmentCount: (count: number, visualCount?: number) => void;
  setBinActionState: (action: BinActionState) => void;
  setBinCapacity: (capacity: BinCapacityView) => void;
  setError: (code: JobErrorCode | null, fileName?: string | null) => void;
  reset: () => void;
}

const DEFAULT_CAPABILITIES: RuntimeCapabilities = {
  platform: 'browser',
  trashModeSupported: false,
  nativeDropSupported: false,
  nativePickerSupported: false,
  adapterKind: 'simulation',
  milestone: 'M8.1',
};

const EMPTY_BATCH_PROGRESS: BatchProgress = {
  total: 0,
  completed: 0,
  failed: 0,
};

export const useJobStore = create<JobStoreState>((set) => ({
  currentJob: null,
  pendingQueue: [],
  batchStatus: 'idle',
  visualPhase: 'idle',
  batchProgress: EMPTY_BATCH_PROGRESS,
  lastErrorCode: null,
  lastErrorFile: null,
  capabilities: DEFAULT_CAPABILITIES,
  isLoadingPreview: false,
  isPaused: false,
  nativeDragHover: false,
  crashRecoveryNotice: null,
  binFragmentCount: 0,
  binVisualCount: 0,
  binActionState: 'idle',
  binCapacity: DEFAULT_BIN_CAPACITY,

  setCapabilities: (capabilities) => {
    set({ capabilities });
  },

  setCurrentJob: (currentJob) => {
    set({ currentJob });
  },

  setPendingQueue: (pendingQueue) => {
    set({ pendingQueue });
  },

  setBatchStatus: (batchStatus) => {
    set({ batchStatus });
  },

  setVisualPhase: (visualPhase) => {
    set({ visualPhase });
  },

  setBatchProgress: (batchProgress) => {
    set({ batchProgress });
  },

  setLoadingPreview: (isLoadingPreview) => {
    set({ isLoadingPreview });
  },

  setPaused: (isPaused) => {
    set({ isPaused });
  },

  setNativeDragHover: (nativeDragHover) => {
    set({ nativeDragHover });
  },

  setCrashRecoveryNotice: (crashRecoveryNotice) => {
    set({ crashRecoveryNotice });
  },

  setBinFragmentCount: (binFragmentCount, visualCount) => {
    set({
      binFragmentCount,
      binVisualCount: visualCount ?? binFragmentCount,
    });
  },

  setBinActionState: (binActionState) => {
    set({ binActionState });
  },

  setBinCapacity: (binCapacity) => {
    set({ binCapacity });
  },

  setError: (lastErrorCode, fileName = null) => {
    set({ lastErrorCode, lastErrorFile: fileName });
  },

  reset: () => {
    set({
      currentJob: null,
      pendingQueue: [],
      batchStatus: 'idle',
      visualPhase: 'idle',
      batchProgress: EMPTY_BATCH_PROGRESS,
      lastErrorCode: null,
      lastErrorFile: null,
      isLoadingPreview: false,
      isPaused: false,
      nativeDragHover: false,
      binFragmentCount: 0,
      binVisualCount: 0,
      binActionState: 'idle',
      binCapacity: DEFAULT_BIN_CAPACITY,
    });
  },
}));
