import type { CutMode, MaterialId } from '../../domain/types';
import manifestJson from '../../assets/sounds/manifest.json';
import { createSeededRng } from '../geometry/slicer';
import { MATERIAL_PROFILES } from '../materials/materials';
import type {
  AudioTelemetry,
  PaperImpactEvent,
  ShredEvent,
  ShredStage,
  TimelineSnapshot,
} from '../types';
import type { AudioEngine, PauseReason } from './audioEngine';
import {
  createAudioMixGraph,
  disconnectMixGraph,
  type AudioBusName,
  type AudioMixGraphNodes,
} from './mixGraph';
import type { SoundAssetId } from './proceduralSamples';
import {
  AudioSampleBank,
  type SampleAssetManifestEntry,
} from './sampleBank';
import { AudioVoicePool, type VoicePriority } from './voicePool';

const VOLUME_RAMP_SEC = 0.028;
const LOOKAHEAD_SEC = 0.016;
const LATE_EVENT_CUTOFF_SEC = 0.045;
const MAX_IMPACTS_PER_SEC_AUDIO = 8;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export type AudioContextFactory = () => AudioContext;

function defaultAudioContextFactory(): AudioContext {
  const win =
    typeof window !== 'undefined'
      ? (window as unknown as {
          AudioContext?: typeof AudioContext;
          webkitAudioContext?: typeof AudioContext;
        })
      : undefined;
  const Ctor = win?.AudioContext ?? win?.webkitAudioContext;
  if (!Ctor) {
    throw new Error('Web Audio API is unavailable in this environment');
  }
  return new Ctor();
}

export interface WebAudioEngineOptions {
  contextFactory?: AudioContextFactory;
  existingContext?: BaseAudioContext;
  enableStreamTap?: boolean;
}

/**
 * Full Web Audio mechanical & paper sound engine.
 * - Single AudioContext + bus graph (motor/paper/impact/ui -> master -> compressor -> destination)
 * - Deterministic procedural sample bank + replaceable manifest loader
 * - 16-voice priority pool with clean `onended` cleanup
 * - Event-driven anchor sync (AudioContext.currentTime <-> simulationTimeMs)
 */
export class WebAudioEngine implements AudioEngine {
  volume = 0.5;
  muted = false;
  unlocked = false;

  private readonly contextFactory: AudioContextFactory;
  private readonly injectedContext: BaseAudioContext | null;
  private readonly ownsContext: boolean;
  private readonly enableStreamTap: boolean;

  private ctx: BaseAudioContext | null = null;
  private graph: AudioMixGraphNodes | null = null;
  private readonly sampleBank = new AudioSampleBank();
  private readonly voicePool = new AudioVoicePool();
  private readonly rng = createSeededRng(0x41554449);

  private generationEpoch = 0;
  private contextCount = 0;
  private blockedReason: string | null = null;
  private disposed = false;

  // Synchronization & active job state
  private activeJobId: string | null = null;
  private activeJobSpeed = 1;
  private activeMaterial: MaterialId = 'plain_paper';
  private activeCutMode: CutMode = 'strip';
  private activeStage: ShredStage = 'idle';
  private motorLoadSmoothed = 0;

  private anchorAudioTimeSec = 0;
  private anchorSimTimeMs = 0;
  private lastKnownSimTimeMs = 0;
  private cutIndex = 0;
  private motorStopPlayedForJob: string | null = null;
  private motorLoopVoiceId: string | null = null;
  private motorLoopSourceNode: AudioBufferSourceNode | null = null;
  private motorLoopGainNode: GainNode | null = null;
  private motorFilterNode: BiquadFilterNode | null = null;

  private userPaused = false;
  private visibilityPaused = false;
  private readonly processedEventKeys = new Set<string>();
  private readonly syncOffsetsMs: number[] = [];
  private readonly impactPlayTimestampsSec: number[] = [];
  private impactScheduledCount = 0;
  private impactDroppedRateLimit = 0;

  constructor(options: WebAudioEngineOptions = {}) {
    this.contextFactory = options.contextFactory ?? defaultAudioContextFactory;
    this.injectedContext = options.existingContext ?? null;
    this.ownsContext = !options.existingContext;
    this.enableStreamTap = Boolean(options.enableStreamTap);

    const parsedManifest = manifestJson as {
      assets?: SampleAssetManifestEntry[];
    };
    if (Array.isArray(parsedManifest.assets)) {
      this.sampleBank.setManifest(parsedManifest.assets);
    }
  }

  private get isPaused(): boolean {
    return this.userPaused || this.visibilityPaused;
  }

  private get isContextRunning(): boolean {
    if (!this.ctx) return false;
    // OfflineAudioContext stays 'suspended' until startRendering() and lacks resume()
    if (
      typeof OfflineAudioContext !== 'undefined' &&
      this.ctx instanceof OfflineAudioContext
    ) {
      return true;
    }
    return this.ctx.state === 'running';
  }

  reinit(): void {
    this.disposed = false;
    this.blockedReason = null;
  }

  setVolume(volume: number): void {
    this.volume = clamp(volume, 0, 1);
    this.applyMasterGain();
  }

  setMuted(muted: boolean): void {
    const wasMuted = this.muted;
    this.muted = muted;
    this.applyMasterGain();

    if (muted && !wasMuted) {
      this.stopMotorLoop(0.03);
    } else if (!muted && wasMuted) {
      this.reanchorClock(this.lastKnownSimTimeMs);
      if (
        this.activeJobId &&
        !this.isPaused &&
        (this.activeStage === 'grip' || this.activeStage === 'feed')
      ) {
        this.startMotorLoopAt(this.getSafeNow() + 0.015, this.activeJobId);
      }
    }
  }

  async unlock(): Promise<void> {
    if (this.isDisposed()) return;
    const epoch = this.generationEpoch;

    try {
      const ctx = this.ensureContextAndGraph();
      if (!ctx) return;

      if (
        typeof OfflineAudioContext !== 'undefined' &&
        ctx instanceof OfflineAudioContext
      ) {
        this.sampleBank.preloadAll(ctx, ctx.sampleRate);
        this.unlocked = true;
        this.blockedReason = null;
        this.applyMasterGainImmediate();
        return;
      }

      const stateStr: string = ctx.state;
      if (
        'resume' in ctx &&
        typeof (ctx as AudioContext).resume === 'function' &&
        (stateStr === 'suspended' || stateStr === 'interrupted')
      ) {
        await (ctx as AudioContext).resume();
      }
      if (this.generationEpoch !== epoch || this.isDisposed()) return;

      this.sampleBank.preloadAll(ctx, ctx.sampleRate);
      this.unlocked = ctx.state === 'running';
      this.blockedReason = this.unlocked ? null : `AudioContext state: ${ctx.state}`;
      this.applyMasterGain();
    } catch (err) {
      if (this.generationEpoch !== epoch || this.isDisposed()) return;
      this.unlocked = false;
      this.blockedReason =
        err instanceof Error ? err.message : 'AudioContext unlock failed';
    }
  }

  private isDisposed(): boolean {
    return this.disposed;
  }

  onJobStart(params: {
    jobId: string;
    speed: number;
    materialId: MaterialId;
    cutMode?: CutMode;
  }): void {
    this.activeJobId = params.jobId;
    this.activeJobSpeed = clamp(params.speed, 0.75, 1.5);
    this.activeMaterial = params.materialId;
    this.activeCutMode = params.cutMode ?? 'strip';
    this.activeStage = 'detect';
    this.motorLoadSmoothed = 0.2;
    this.cutIndex = 0;
    this.motorStopPlayedForJob = null;
    this.userPaused = false;
    this.visibilityPaused = false;
    this.processedEventKeys.clear();
    this.lastKnownSimTimeMs = 0;

    if (this.ctx) {
      this.anchorAudioTimeSec = this.ctx.currentTime + LOOKAHEAD_SEC;
      this.anchorSimTimeMs = 0;
    }
  }

  handleEvent(event: ShredEvent): void {
    if (this.disposed || !this.ctx || !this.graph) return;
    if (this.isPaused) return;

    const dedupeKey = `${event.jobId}:${event.type}:${event.fragmentId ?? ''}:${String(Math.round(event.timeMs))}`;
    if (this.processedEventKeys.has(dedupeKey)) return;
    this.processedEventKeys.add(dedupeKey);

    if (this.activeJobId !== event.jobId && event.type !== 'stop') {
      this.activeJobId = event.jobId;
    }

    this.lastKnownSimTimeMs = event.timeMs;

    const now = this.ctx.currentTime;
    const expectedSec =
      this.anchorAudioTimeSec +
      (event.timeMs - this.anchorSimTimeMs) / (1000 * this.activeJobSpeed);

    // Discard late events after resume/tab spike instead of bursting backlog
    if (expectedSec < now - LATE_EVENT_CUTOFF_SEC) {
      return;
    }

    const playAt = Math.max(now + 0.004, expectedSec);
    this.recordSyncOffset(Math.abs((playAt - expectedSec) * 1000));

    if (this.muted || !this.isContextRunning) {
      return;
    }

    if (event.type === 'detect') {
      this.playOneShot({
        assetId: 'sensor_click',
        jobId: event.jobId,
        bus: 'ui',
        priority: 3,
        whenSec: playAt,
        gain: 0.45,
        playbackRate: 1,
      });
    } else if (event.type === 'grip') {
      this.playOneShot({
        assetId: 'motor_start',
        jobId: event.jobId,
        bus: 'motor',
        priority: 4,
        whenSec: playAt,
        gain: 0.85,
        playbackRate: clamp(0.88 + (this.activeJobSpeed - 1) * 0.25, 0.78, 1.15),
      });
      this.startMotorLoopAt(playAt + 0.26, event.jobId);

      const gripVariant = (['grip_01', 'grip_02', 'grip_03'] as const)[
        Math.floor(this.rng() * 3)
      ] ?? 'grip_01';
      this.playOneShot({
        assetId: gripVariant,
        jobId: event.jobId,
        bus: 'paper',
        priority: 3,
        whenSec: playAt + 0.02,
        gain: 0.78,
        playbackRate: this.randomRate(),
      });
    } else if (event.type === 'cut') {
      const cutVariants = ['cut_01', 'cut_02', 'cut_03', 'cut_04', 'cut_05'] as const;
      const assetId = cutVariants[this.cutIndex % cutVariants.length] ?? 'cut_01';
      this.cutIndex += 1;

      const matProfile = MATERIAL_PROFILES[this.activeMaterial];
      const matAudio = matProfile.audio;
      const modePitchBoost =
        this.activeCutMode === 'micro'
          ? 1.12
          : this.activeCutMode === 'cross'
            ? 1.05
            : 1.0;
      const modeGainBoost =
        this.activeCutMode === 'cross' && this.cutIndex % 3 === 0 ? 1.12 : 1.0;

      const gain = clamp(
        0.58 * matAudio.cutGainScale * modeGainBoost * this.randomDbFactor(),
        0.18,
        0.95,
      );

      this.playOneShot({
        assetId,
        jobId: event.jobId,
        bus: 'paper',
        priority: 3,
        whenSec: playAt,
        gain,
        playbackRate: clamp(
          this.randomRate() *
            matAudio.pitchBias *
            modePitchBoost *
            (0.94 + (this.activeJobSpeed - 1) * 0.2),
          0.72,
          1.45,
        ),
      });

      // Layer material-shaped continuous paper rustle
      const rustleEvery = this.activeCutMode === 'micro' ? 2 : 4;
      if (this.cutIndex % rustleEvery === 1) {
        const rustleVariants = [
          'rustle_01',
          'rustle_02',
          'rustle_03',
          'rustle_04',
        ] as const;
        const rustleId =
          rustleVariants[Math.floor(this.cutIndex / rustleEvery) % rustleVariants.length] ??
          'rustle_01';
        this.playOneShot({
          assetId: rustleId,
          jobId: event.jobId,
          bus: 'paper',
          priority: 2,
          whenSec: playAt,
          gain: clamp(0.42 * matAudio.rustleGainScale * this.randomDbFactor(), 0.14, 0.8),
          playbackRate: clamp(this.randomRate() * matAudio.pitchBias, 0.75, 1.4),
        });
      }
    } else if (event.type === 'release') {
      const matAudio = MATERIAL_PROFILES[this.activeMaterial].audio;
      this.stopMotorLoopAt(playAt + 0.08, 0.09);
      this.playMotorStopOnce(event.jobId, playAt + 0.05);
      this.playOneShot({
        assetId: 'release',
        jobId: event.jobId,
        bus: 'paper',
        priority: 3,
        whenSec: playAt,
        gain: clamp(0.78 * matAudio.cutGainScale, 0.2, 0.95),
        playbackRate: clamp(this.randomRate() * matAudio.pitchBias, 0.78, 1.32),
      });
    } else if (event.type === 'stop') {
      this.stopMotorLoopAt(playAt, 0.04);
      this.playMotorStopOnce(event.jobId, playAt);
      if (this.activeJobId === event.jobId) {
        this.activeJobId = null;
        this.activeStage = 'idle';
        this.motorLoadSmoothed = 0;
      }
    }
  }

  updateMotionTelemetry(snapshot: TimelineSnapshot): number {
    this.activeStage = snapshot.stage;
    this.lastKnownSimTimeMs = snapshot.simulationTimeMs;

    let targetLoad = 0;
    if (snapshot.stage === 'detect') {
      targetLoad = 0.22;
    } else if (snapshot.stage === 'grip') {
      targetLoad = 0.45 + 0.25 * snapshot.stageProgress;
    } else if (snapshot.stage === 'feed') {
      const density = MATERIAL_PROFILES[this.activeMaterial].density;
      const materialLoad = clamp(density / 0.002, 0.45, 1);
      targetLoad = clamp(
        0.58 + 0.25 * Math.sin(snapshot.feedDistance * Math.PI) * materialLoad,
        0.4,
        1,
      );
    } else if (snapshot.stage === 'release') {
      targetLoad = 0.35 * (1 - snapshot.stageProgress);
    }

    this.motorLoadSmoothed += (targetLoad - this.motorLoadSmoothed) * 0.22;

    if (
      this.ctx &&
      this.motorLoopSourceNode &&
      this.motorFilterNode &&
      this.isContextRunning
    ) {
      const now = this.ctx.currentTime;
      const baseRate = 0.92 + (this.activeJobSpeed - 1) * 0.36;
      const loadDip = this.motorLoadSmoothed * 0.05;
      this.motorLoopSourceNode.playbackRate.setTargetAtTime(
        clamp(baseRate - loadDip, 0.72, 1.28),
        now,
        0.05,
      );
      const cutoff =
        460 +
        this.motorLoadSmoothed *
          clamp((MATERIAL_PROFILES[this.activeMaterial].audio.filterCutoffHz - 1200) * 0.28, 360, 950);
      this.motorFilterNode.frequency.setTargetAtTime(cutoff, now, 0.05);
    }

    return this.motorLoadSmoothed;
  }

  handlePaperImpact(event: PaperImpactEvent): void {
    if (this.disposed || this.muted || this.isPaused) return;
    if (!this.ctx || !this.graph || !this.isContextRunning) return;

    const now = this.ctx.currentTime;
    while (
      this.impactPlayTimestampsSec.length > 0 &&
      now - (this.impactPlayTimestampsSec[0] ?? 0) > 1
    ) {
      this.impactPlayTimestampsSec.shift();
    }

    if (this.impactPlayTimestampsSec.length >= MAX_IMPACTS_PER_SEC_AUDIO) {
      this.impactDroppedRateLimit += 1;
      this.voicePool.recordDrop('audio_impact_rate_limit');
      return;
    }

    const variants = ['impact_01', 'impact_02', 'impact_03', 'impact_04'] as const;
    const assetId = variants[Math.floor(this.rng() * variants.length)] ?? 'impact_01';
    const matAudio = MATERIAL_PROFILES[event.materialId].audio;
    const pan = clamp((event.panX * 2 - 1) * 0.35, -0.35, 0.35);
    const gain = clamp(
      (0.16 + event.intensityProxy * 0.56) *
        matAudio.impactGainScale *
        this.randomDbFactor(),
      0.08,
      0.82,
    );

    const handle = this.playOneShot({
      assetId,
      jobId: event.jobId,
      bus: 'impact',
      priority: 1,
      whenSec: now + 0.004,
      gain,
      playbackRate: clamp(this.randomRate() * matAudio.pitchBias, 0.76, 1.38),
      pan,
    });
    if (handle) {
      this.impactPlayTimestampsSec.push(now);
      this.impactScheduledCount += 1;
    }
  }

  onPause(reason: PauseReason = 'user'): void {
    if (reason === 'user') this.userPaused = true;
    else this.visibilityPaused = true;

    this.stopMotorLoop(0.025);
    this.voicePool.stopJobVoices('ui-shake-bin', 0.02);
    this.voicePool.stopJobVoices('ui-compact-bin', 0.02);
    if (this.activeJobId) {
      this.voicePool.stopJobVoices(this.activeJobId, 0.025);
    }
  }

  onResume(reason: PauseReason = 'user'): void {
    if (reason === 'user') this.userPaused = false;
    else this.visibilityPaused = false;

    if (this.isPaused) return;

    this.reanchorClock(this.lastKnownSimTimeMs);

    if (
      this.activeJobId &&
      !this.muted &&
      this.isContextRunning &&
      (this.activeStage === 'grip' || this.activeStage === 'feed')
    ) {
      this.startMotorLoopAt(this.getSafeNow() + 0.012, this.activeJobId);
    }
  }

  onCancelJob(jobId: string): void {
    this.stopMotorLoop(0.025);
    this.voicePool.stopJobVoices(jobId, 0.025);

    if (this.activeJobId === jobId) {
      this.activeJobId = null;
      this.activeStage = 'idle';
      this.motorLoadSmoothed = 0;
    }

    if (!this.disposed && !this.muted && !this.visibilityPaused && this.isContextRunning) {
      this.playOneShot({
        assetId: 'undo',
        jobId: 'ui-cancel',
        bus: 'ui',
        priority: 3,
        whenSec: this.getSafeNow() + 0.005,
        gain: 0.45,
        playbackRate: 1,
      });
    }
  }

  onBinEmpty(hadFragments = true): void {
    this.voicePool.stopJobVoices('ui-shake-bin', 0.02);
    this.voicePool.stopJobVoices('ui-compact-bin', 0.02);
    this.voicePool.stopBusVoices('impact', 0.025);
    if (
      hadFragments &&
      !this.disposed &&
      !this.muted &&
      !this.visibilityPaused &&
      this.isContextRunning
    ) {
      this.playOneShot({
        assetId: 'bin_empty',
        jobId: 'ui-empty-bin',
        bus: 'impact',
        priority: 3,
        whenSec: this.getSafeNow() + 0.005,
        gain: 0.72,
        playbackRate: 1,
      });
    }
  }

  onBinShake(intensityNorm = 1): void {
    if (this.disposed || this.muted || this.isPaused) return;
    if (!this.ctx || !this.graph || !this.isContextRunning) return;
    this.voicePool.stopJobVoices('ui-shake-bin', 0.02);
    const now = this.getSafeNow() + 0.005;
    const gain = clamp(0.62 * intensityNorm, 0.25, 0.85);
    this.playOneShot({
      assetId: 'shake_01',
      jobId: 'ui-shake-bin',
      bus: 'paper',
      priority: 3,
      whenSec: now,
      gain,
      playbackRate: this.randomRate(),
      pan: -0.18,
    });
    this.playOneShot({
      assetId: 'shake_02',
      jobId: 'ui-shake-bin',
      bus: 'paper',
      priority: 3,
      whenSec: now + 0.28,
      gain: gain * 0.9,
      playbackRate: this.randomRate(),
      pan: 0.18,
    });
  }

  onBinCompactStart(): void {
    if (this.disposed || this.muted || this.isPaused) return;
    if (!this.ctx || !this.graph || !this.isContextRunning) return;
    this.voicePool.stopJobVoices('ui-compact-bin', 0.02);
    const now = this.getSafeNow() + 0.005;
    this.playOneShot({
      assetId: 'sensor_click',
      jobId: 'ui-compact-bin',
      bus: 'ui',
      priority: 3,
      whenSec: now,
      gain: 0.4,
      playbackRate: 0.92,
    });
    this.playOneShot({
      assetId: 'compact_motor',
      jobId: 'ui-compact-bin',
      bus: 'motor',
      priority: 4,
      whenSec: now + 0.03,
      gain: 0.68,
      playbackRate: 1,
    });
  }

  onBinCompactPress(): void {
    if (this.disposed || this.muted || this.isPaused) return;
    if (!this.ctx || !this.graph || !this.isContextRunning) return;
    const now = this.getSafeNow() + 0.005;
    this.playOneShot({
      assetId: 'compact_press',
      jobId: 'ui-compact-bin',
      bus: 'paper',
      priority: 3,
      whenSec: now,
      gain: 0.72,
      playbackRate: this.randomRate(),
    });
  }

  onBinCompactEnd(): void {
    if (this.disposed || this.muted || this.isPaused) return;
    if (!this.ctx || !this.graph || !this.isContextRunning) return;
    const now = this.getSafeNow() + 0.005;
    this.playOneShot({
      assetId: 'compact_release',
      jobId: 'ui-compact-bin',
      bus: 'ui',
      priority: 3,
      whenSec: now,
      gain: 0.52,
      playbackRate: 1,
    });
  }

  async playTestSample(): Promise<void> {
    await this.unlock();
    if (this.disposed || !this.ctx || !this.graph) return;
    if (this.muted || !this.isContextRunning) return;

    // Preview does not run concurrently with active job motor loop
    this.voicePool.stopJobVoices('ui-preview-sample', 0.02);

    const now = this.ctx.currentTime + 0.015;
    this.playOneShot({
      assetId: 'sensor_click',
      jobId: 'ui-preview-sample',
      bus: 'ui',
      priority: 3,
      whenSec: now,
      gain: 0.45,
      playbackRate: 1,
    });
    this.playOneShot({
      assetId: 'motor_start',
      jobId: 'ui-preview-sample',
      bus: 'motor',
      priority: 3,
      whenSec: now + 0.05,
      gain: 0.72,
      playbackRate: 1,
    });
    this.playOneShot({
      assetId: 'cut_01',
      jobId: 'ui-preview-sample',
      bus: 'paper',
      priority: 3,
      whenSec: now + 0.24,
      gain: 0.65,
      playbackRate: 0.98,
    });
    this.playOneShot({
      assetId: 'cut_03',
      jobId: 'ui-preview-sample',
      bus: 'paper',
      priority: 3,
      whenSec: now + 0.42,
      gain: 0.62,
      playbackRate: 1.03,
    });
    this.playOneShot({
      assetId: 'motor_stop',
      jobId: 'ui-preview-sample',
      bus: 'motor',
      priority: 3,
      whenSec: now + 0.56,
      gain: 0.68,
      playbackRate: 1,
    });
  }

  getCaptureMediaStream(): MediaStream | null {
    this.ensureContextAndGraph();
    return this.graph?.mediaStreamDest?.stream ?? null;
  }

  getTelemetry(): AudioTelemetry {
    const pool = this.voicePool.getTelemetry();
    const bank = this.sampleBank.getStats();
    const sorted = [...this.syncOffsetsMs].sort((a, b) => a - b);
    const n = sorted.length;
    const p50 = n > 0 ? (sorted[Math.floor((n - 1) * 0.5)] ?? 0) : 0;
    const p95 = n > 0 ? (sorted[Math.floor((n - 1) * 0.95)] ?? 0) : 0;
    const max = n > 0 ? (sorted[n - 1] ?? 0) : 0;

    let baseLatencySec: number | null = null;
    let outputLatencySec: number | null = null;
    if (this.ctx && 'baseLatency' in this.ctx) {
      const aCtx = this.ctx as AudioContext;
      if (typeof aCtx.baseLatency === 'number') baseLatencySec = aCtx.baseLatency;
      if (typeof aCtx.outputLatency === 'number') {
        outputLatencySec = aCtx.outputLatency;
      }
    }

    return {
      supported: !this.blockedReason,
      unlocked: this.unlocked && this.isContextRunning,
      contextState: this.ctx?.state ?? 'uninitialized',
      contextCount: this.contextCount,
      sampleRate: this.ctx?.sampleRate ?? 0,
      baseLatencySec,
      outputLatencySec,
      activeVoices: pool.activeVoices,
      peakVoices: pool.peakVoices,
      droppedVoices: pool.droppedVoices,
      dropReasons: pool.dropReasons,
      cachedAssets: bank.assetCount,
      cachedPcmBytes: bank.cachedBytes,
      cacheBudgetBytes: bank.budgetBytes,
      syncSampleCount: n,
      p50SyncErrorMs: Number(p50.toFixed(2)),
      p95SyncErrorMs: Number(p95.toFixed(2)),
      maxSyncErrorMs: Number(max.toFixed(2)),
      impactScheduledCount: this.impactScheduledCount,
      impactDroppedRateLimit: this.impactDroppedRateLimit,
      blockedReason: this.blockedReason,
    };
  }

  stopAll(): void {
    this.stopMotorLoop(0.025);
    this.voicePool.stopAll(0.025);
    this.activeJobId = null;
    this.activeStage = 'idle';
    this.motorLoadSmoothed = 0;
  }

  dispose(): void {
    this.disposed = true;
    this.generationEpoch += 1;
    this.voicePool.forceDisconnectAll();
    this.motorLoopVoiceId = null;
    this.motorLoopSourceNode = null;
    this.motorLoopGainNode = null;
    this.motorFilterNode = null;
    if (this.graph) {
      disconnectMixGraph(this.graph);
      this.graph = null;
    }
    if (this.ctx && this.ownsContext && 'close' in this.ctx) {
      const realCtx = this.ctx as AudioContext;
      if (realCtx.state !== 'closed') {
        void realCtx.close().catch(() => {});
      }
    }
    this.ctx = null;
    this.contextCount = 0;
    this.sampleBank.clear();
    this.processedEventKeys.clear();
    this.unlocked = false;
  }

  private ensureContextAndGraph(): BaseAudioContext | null {
    if (this.ctx && this.graph) return this.ctx;
    try {
      const ctx = this.injectedContext ?? this.contextFactory();
      this.ctx = ctx;
      this.contextCount = 1;
      this.graph = createAudioMixGraph(ctx, this.enableStreamTap);
      if ('onstatechange' in ctx) {
        ctx.onstatechange = () => {
          if (this.disposed || this.ctx !== ctx) return;
          const running = this.isContextRunning;
          this.unlocked = running;
          if (!running && ctx.state !== 'closed') {
            this.blockedReason = `AudioContext state: ${ctx.state}`;
          } else if (running) {
            this.blockedReason = null;
          }
        };
      }
      this.applyMasterGainImmediate();
      return ctx;
    } catch (err) {
      this.blockedReason =
        err instanceof Error ? err.message : 'Failed to create AudioContext';
      return null;
    }
  }

  private applyMasterGainImmediate(): void {
    if (!this.ctx || !this.graph) return;
    this.graph.masterGain.gain.value = this.muted ? 0 : this.volume;
  }

  private applyMasterGain(): void {
    if (!this.ctx || !this.graph) return;
    const now = this.ctx.currentTime;
    const target = this.muted ? 0 : this.volume;
    const gainParam = this.graph.masterGain.gain;
    gainParam.cancelScheduledValues(now);
    gainParam.setValueAtTime(gainParam.value, now);
    gainParam.linearRampToValueAtTime(target, now + VOLUME_RAMP_SEC);
  }

  private reanchorClock(simTimeMs: number): void {
    if (!this.ctx) return;
    this.anchorAudioTimeSec = this.ctx.currentTime + LOOKAHEAD_SEC;
    this.anchorSimTimeMs = simTimeMs;
  }

  private getSafeNow(): number {
    return this.ctx?.currentTime ?? 0;
  }

  private playMotorStopOnce(jobId: string, whenSec: number): void {
    if (this.motorStopPlayedForJob === jobId) return;
    this.motorStopPlayedForJob = jobId;
    this.playOneShot({
      assetId: 'motor_stop',
      jobId,
      bus: 'motor',
      priority: 4,
      whenSec,
      gain: 0.78,
      playbackRate: clamp(0.92 + (this.activeJobSpeed - 1) * 0.2, 0.8, 1.15),
    });
  }

  private startMotorLoopAt(whenSec: number, jobId: string): void {
    if (!this.ctx || !this.graph || this.muted || !this.isContextRunning) return;
    if (this.motorLoopVoiceId) return;

    const buf = this.sampleBank.getOrCreateProcedural(
      this.ctx,
      'motor_loop',
      this.ctx.sampleRate,
    ) as unknown as AudioBuffer;

    const source = this.ctx.createBufferSource();
    source.buffer = buf;
    source.loop = true;
    source.playbackRate.value = clamp(
      0.92 + (this.activeJobSpeed - 1) * 0.36,
      0.75,
      1.25,
    );

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 540 + this.motorLoadSmoothed * 560;
    filter.Q.value = 0.7;

    const voiceGain = this.ctx.createGain();
    voiceGain.gain.setValueAtTime(0, whenSec);
    voiceGain.gain.linearRampToValueAtTime(0.62, whenSec + 0.045);

    source.connect(filter);
    filter.connect(voiceGain);
    voiceGain.connect(this.graph.buses.motor);

    const handle = this.voicePool.allocate({
      jobId,
      bus: 'motor',
      priority: 4,
      startedAtSec: whenSec,
      source,
      gainNode: voiceGain,
      extraNodes: [filter],
    });
    if (!handle) {
      source.disconnect();
      filter.disconnect();
      voiceGain.disconnect();
      return;
    }

    this.motorLoopVoiceId = handle.id;
    this.motorLoopSourceNode = source;
    this.motorLoopGainNode = voiceGain;
    this.motorFilterNode = filter;
    source.start(whenSec);
  }

  private stopMotorLoop(fadeSec: number): void {
    if (!this.motorLoopVoiceId) return;
    this.voicePool.stopVoice(this.motorLoopVoiceId, fadeSec);
    this.motorLoopVoiceId = null;
    this.motorLoopSourceNode = null;
    this.motorLoopGainNode = null;
    this.motorFilterNode = null;
  }

  private stopMotorLoopAt(whenSec: number, fadeSec: number): void {
    if (!this.motorLoopVoiceId || !this.ctx) return;
    const voiceId = this.motorLoopVoiceId;
    const gainNode = this.motorLoopGainNode;
    const sourceNode = this.motorLoopSourceNode;
    this.motorLoopVoiceId = null;
    this.motorLoopSourceNode = null;
    this.motorLoopGainNode = null;
    this.motorFilterNode = null;

    const now = this.ctx.currentTime;
    if (whenSec <= now + 0.005 || !gainNode || !sourceNode) {
      this.voicePool.stopVoice(voiceId, fadeSec);
      return;
    }

    try {
      gainNode.gain.setValueAtTime(0.62, whenSec);
      gainNode.gain.linearRampToValueAtTime(0, whenSec + fadeSec);
      sourceNode.stop(whenSec + fadeSec + 0.01);
    } catch {
      this.voicePool.stopVoice(voiceId, fadeSec);
    }
  }

  private playOneShot(params: {
    assetId: SoundAssetId;
    jobId: string;
    bus: AudioBusName;
    priority: VoicePriority;
    whenSec: number;
    gain: number;
    playbackRate: number;
    pan?: number;
  }): boolean {
    if (!this.ctx || !this.graph) return false;

    if (!this.voicePool.canAllocate(params.priority)) {
      this.voicePool.recordDrop('pool_full_precheck');
      return false;
    }

    const buf = this.sampleBank.getOrCreateProcedural(
      this.ctx,
      params.assetId,
      this.ctx.sampleRate,
    ) as unknown as AudioBuffer;

    const source = this.ctx.createBufferSource();
    source.buffer = buf;
    source.playbackRate.value = params.playbackRate;

    const voiceGain = this.ctx.createGain();
    voiceGain.gain.value = params.gain;

    const extraNodes: AudioNode[] = [];
    if (
      params.pan !== undefined &&
      Math.abs(params.pan) > 0.01 &&
      'createStereoPanner' in this.ctx &&
      typeof this.ctx.createStereoPanner === 'function'
    ) {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = params.pan;
      source.connect(voiceGain);
      voiceGain.connect(panner);
      panner.connect(this.graph.buses[params.bus]);
      extraNodes.push(panner);
    } else {
      source.connect(voiceGain);
      voiceGain.connect(this.graph.buses[params.bus]);
    }

    const handle = this.voicePool.allocate({
      jobId: params.jobId,
      bus: params.bus,
      priority: params.priority,
      startedAtSec: params.whenSec,
      source,
      gainNode: voiceGain,
      extraNodes,
    });
    if (!handle) {
      source.disconnect();
      voiceGain.disconnect();
      for (const n of extraNodes) n.disconnect();
      return false;
    }

    source.start(params.whenSec);
    return true;
  }

  private randomRate(): number {
    return 0.94 + this.rng() * 0.12;
  }

  private randomDbFactor(): number {
    // ±2 dB -> ~0.794 .. 1.259
    const db = (this.rng() * 2 - 1) * 2;
    return Math.pow(10, db / 20);
  }

  private recordSyncOffset(ms: number): void {
    this.syncOffsetsMs.push(ms);
    if (this.syncOffsetsMs.length > 400) {
      this.syncOffsetsMs.shift();
    }
  }
}
