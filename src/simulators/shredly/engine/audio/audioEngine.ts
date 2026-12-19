import type { CutMode, MaterialId } from '../../domain/types';
import type {
  AudioTelemetry,
  EngineDisposable,
  PaperImpactEvent,
  ShredEvent,
  TimelineSnapshot,
} from '../types';

export interface AudioMixerConfig {
  defaultVolume: number;
  maxSimultaneousVoices: number;
  maxImpactsPerSecond: number;
}

export const AUDIO_MIXER_DEFAULTS: AudioMixerConfig = {
  defaultVolume: 0.5,
  maxSimultaneousVoices: 16,
  maxImpactsPerSecond: 8,
};

export type PauseReason = 'user' | 'visibility';

export interface AudioEngine extends EngineDisposable {
  readonly volume: number;
  readonly muted: boolean;
  readonly unlocked: boolean;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  unlock(): Promise<void>;
  reinit?(): void;
  onJobStart?(params: {
    jobId: string;
    speed: number;
    materialId: MaterialId;
    cutMode?: CutMode;
  }): void;
  handleEvent(event: ShredEvent): void;
  handlePaperImpact?(event: PaperImpactEvent): void;
  updateMotionTelemetry?(snapshot: TimelineSnapshot): number;
  onPause?(reason?: PauseReason): void;
  onResume?(reason?: PauseReason): void;
  onCancelJob?(jobId: string): void;
  onBinEmpty?(hadFragments?: boolean): void;
  onBinShake?(intensityNorm?: number): void;
  onBinCompactStart?(): void;
  onBinCompactPress?(): void;
  onBinCompactEnd?(): void;
  playTestSample?(): Promise<void>;
  getCaptureMediaStream?(): MediaStream | null;
  getTelemetry?(): AudioTelemetry;
  stopAll(): void;
}

/**
 * Lightweight no-op/stub audio engine retained for headless unit tests that don't
 * require Web Audio, while WebAudioEngine implements full runtime Web Audio.
 */
export class M0AudioEngineStub implements AudioEngine {
  volume: number = AUDIO_MIXER_DEFAULTS.defaultVolume;
  muted = false;
  unlocked = false;

  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, volume));
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  async unlock(): Promise<void> {
    this.unlocked = true;
    await Promise.resolve();
  }

  onJobStart(): void {}

  handleEvent(_event: ShredEvent): void {}

  handlePaperImpact(_event: PaperImpactEvent): void {}

  updateMotionTelemetry(): number {
    return 0;
  }

  onPause(): void {}

  onResume(): void {}

  onCancelJob(): void {}

  onBinEmpty(): void {}

  onBinShake(): void {}

  onBinCompactStart(): void {}

  onBinCompactPress(): void {}

  onBinCompactEnd(): void {}

  async playTestSample(): Promise<void> {
    await Promise.resolve();
  }

  getCaptureMediaStream(): MediaStream | null {
    return null;
  }

  stopAll(): void {}

  dispose(): void {
    this.stopAll();
    this.unlocked = false;
  }
}
