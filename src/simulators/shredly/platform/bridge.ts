import type {
  AppSettings,
  AppStats,
  CrashRecoveryNotice,
  JobErrorCode,
  JobMode,
  JobState,
  JobView,
  RuntimeCapabilities,
} from '../domain/types';

export interface ImportFilesResult {
  accepted: JobView[];
  rejected: Array<{
    name: string;
    errorCode: NonNullable<JobView['errorCode']>;
  }>;
}

export interface NativeBridgeEventHandlers {
  onDragHover?: (hovering: boolean) => void;
  onNativeDrop?: (result: ImportFilesResult) => void;
  onJobUpdated?: (job: JobView) => void;
}

export interface DesktopBridge {
  readonly kind: 'browser-simulation' | 'tauri-desktop' | 'mock-trash-harness';
  getCapabilities(): Promise<RuntimeCapabilities>;
  importFiles(
    files: readonly File[],
    requestedMode: JobMode,
  ): Promise<ImportFilesResult>;
  selectImagesNative?(requestedMode: JobMode): Promise<ImportFilesResult | null>;
  setSessionMode?(mode: JobMode): Promise<JobMode>;
  importSample(sample: {
    name: string;
    blob: Blob;
    width: number;
    height: number;
  }): Promise<JobView>;
  startJob?(id: string, speed: number): Promise<JobView | null>;
  advanceJobToShredding?(id: string): Promise<JobView | null>;
  markAnimationComplete?(id: string): Promise<JobView | null>;
  transitionJobState(
    id: string,
    nextState: JobState,
    errorCode?: JobErrorCode,
  ): Promise<JobView | null>;
  cancelJob(id: string): Promise<JobView | null>;
  getJob(id: string): Promise<JobView | null>;
  subscribeNativeEvents?(handlers: NativeBridgeEventHandlers): Promise<() => void>;
  loadPersistedSettings?(): Promise<Partial<AppSettings> | null>;
  savePersistedSettings?(settings: AppSettings): Promise<void>;
  setAlwaysOnTop?(enabled: boolean): Promise<boolean>;
  loadPersistedStats?(): Promise<AppStats | null>;
  recordSimulationCompleted?(id: string): Promise<AppStats | null>;
  resetPersistedStats?(): Promise<AppStats | null>;
  getCrashRecoveryNotice?(): Promise<CrashRecoveryNotice | null>;
  acknowledgeCrashRecovery?(): Promise<void>;
  dispose(): void;
}
