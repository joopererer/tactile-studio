import type {
  EngineDisposable,
  FrameMetrics,
  ShredEvent,
  ShredStage,
  TimelineSnapshot,
} from '../types';

export const FIXED_TIMESTEP_MS = 1000 / 60;
export const MAX_FRAME_DELTA_MS = 100;
export const MAX_SUBSTEPS_PER_FRAME = 4;
export const MIN_SHRED_SPEED = 0.75;
export const MAX_SHRED_SPEED = 1.5;
export const TOTAL_BASELINE_DURATION_MS = 2800;

export interface TimelineSegment {
  stage: Exclude<ShredStage, 'idle'>;
  startMs: number;
  endMs: number;
}

/**
 * Default baseline timeline (1.0x speed) per DEVELOPMENT.md §4.1.
 * Shared clock contract for M1 visual slicing and M3 Web Audio scheduling.
 */
export const BASELINE_TIMELINE_SEGMENTS: readonly TimelineSegment[] = [
  { stage: 'detect', startMs: 0, endMs: 180 },
  { stage: 'grip', startMs: 180, endMs: 450 },
  { stage: 'feed', startMs: 450, endMs: 1900 },
  { stage: 'release', startMs: 1900, endMs: 2150 },
  { stage: 'settle', startMs: 2150, endMs: 2800 },
];

export interface TimelineClock {
  now(): number;
  requestFrame(cb: (timestampMs: number) => void): number;
  cancelFrame(handle: number): void;
}

function createDefaultClock(): TimelineClock {
  return {
    now: () =>
      typeof performance !== 'undefined' ? performance.now() : Date.now(),
    requestFrame: (cb) => {
      if (typeof requestAnimationFrame === 'function') {
        return requestAnimationFrame(cb);
      }
      return Number(setTimeout(() => { cb(Date.now()); }, 16));
    },
    cancelFrame: (handle) => {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(handle);
      } else {
        clearTimeout(handle);
      }
    },
  };
}

export interface TimelineStartOptions {
  jobId: string;
  speed: number;
  cutSteps?: number;
  /** Emit M1 placeholder timeline impact events (disabled when Matter physics supplies real paperImpact events) */
  emitPlaceholderImpacts?: boolean;
  /** When true, RAF loop is skipped and tests advance the clock deterministically via advanceBy(). */
  manualClock?: boolean;
  onFrame?: (snapshot: TimelineSnapshot) => void;
  onComplete?: (jobId: string) => void;
}

export interface TimelineEngine extends EngineDisposable {
  readonly currentStage: ShredStage;
  readonly simulationTimeMs: number;
  readonly isRunning: boolean;
  readonly isPaused: boolean;
  getSnapshot(): TimelineSnapshot;
  getFrameMetrics(): FrameMetrics;
  start(jobIdOrOptions: string | TimelineStartOptions, speed?: number): void;
  stepSubstep(wallSubstepMs?: number): TimelineSnapshot;
  advanceBy(wallDeltaMs: number): TimelineSnapshot;
  pause(): void;
  resume(): void;
  stop(): void;
  resetToIdle?(): void;
  subscribe(listener: (event: ShredEvent) => void): () => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function easeOutCubic(t: number): number {
  const inv = 1 - clamp(t, 0, 1);
  return 1 - inv * inv * inv;
}

function easeInOutQuad(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

/**
 * Resolves stage, stageProgress, alignProgress, and feedDistance purely from
 * simulationTimeMs (0..2800 ms baseline coordinates).
 */
export function evaluateTimelineAt(
  jobId: string | null,
  simulationTimeMs: number,
  speed: number,
  rollerPhase: number,
  isRunning: boolean,
  isPaused: boolean,
): TimelineSnapshot {
  const t = clamp(simulationTimeMs, 0, TOTAL_BASELINE_DURATION_MS);
  const progress = t / TOTAL_BASELINE_DURATION_MS;

  let stage: ShredStage = 'idle';
  let stageProgress = 0;

  if (jobId !== null) {
    for (const seg of BASELINE_TIMELINE_SEGMENTS) {
      if (t <= seg.endMs || seg.stage === 'settle') {
        stage = seg.stage;
        const span = Math.max(1, seg.endMs - seg.startMs);
        stageProgress = clamp((t - seg.startMs) / span, 0, 1);
        break;
      }
    }
  }

  let alignProgress = 0;
  let feedDistance = 0;

  if (stage === 'detect') {
    alignProgress = easeOutCubic(stageProgress);
    feedDistance = 0;
  } else if (stage === 'grip') {
    alignProgress = 1;
    feedDistance = 0.045 * easeInOutQuad(stageProgress);
  } else if (stage === 'feed') {
    alignProgress = 1;
    feedDistance = 0.045 + 0.955 * stageProgress;
  } else if (stage === 'release' || stage === 'settle') {
    alignProgress = 1;
    feedDistance = 1;
  }

  return {
    jobId,
    stage,
    simulationTimeMs: t,
    totalDurationMs: TOTAL_BASELINE_DURATION_MS,
    progress,
    stageProgress,
    alignProgress,
    feedDistance,
    rollerPhase,
    speed,
    isRunning,
    isPaused,
  };
}

/**
 * Fixed-timestep (1/60 s) shredder timeline engine.
 * Clamps frame delta to 100 ms, caps substeps at 4 per frame, discards excess
 * backlog, emits each stage/cut/impact/stop event at most once per job, and
 * shuts down RAF immediately when idle or paused.
 */
export class ShredTimeline implements TimelineEngine {
  currentStage: ShredStage = 'idle';
  simulationTimeMs = 0;
  isRunning = false;
  isPaused = false;

  private readonly clock: TimelineClock;
  private readonly listeners = new Set<(event: ShredEvent) => void>();

  private activeJobId: string | null = null;
  private frozenSpeed = 1;
  private cutSteps = 22;
  private emitPlaceholderImpacts = true;
  private manualClock = false;
  private onFrameCallback: ((snapshot: TimelineSnapshot) => void) | null = null;
  private onCompleteCallback: ((jobId: string) => void) | null = null;

  private rafHandle: number | null = null;
  private lastWallTimeMs: number | null = null;
  private accumulatorMs = 0;
  private rollerPhase = 0;

  private emittedDetect = false;
  private emittedGrip = false;
  private emittedRelease = false;
  private emittedStop = false;
  private nextCutIndex = 0;
  private nextImpactIndex = 0;

  private readonly frameDeltas: number[] = [];
  private lastFrameDeltaMs = 0;

  constructor(clock: TimelineClock = createDefaultClock()) {
    this.clock = clock;
  }

  getSnapshot(): TimelineSnapshot {
    return evaluateTimelineAt(
      this.activeJobId,
      this.simulationTimeMs,
      this.frozenSpeed,
      this.rollerPhase,
      this.isRunning,
      this.isPaused,
    );
  }

  getFrameMetrics(): FrameMetrics {
    const count = this.frameDeltas.length;
    if (count === 0) {
      return {
        fps: 0,
        frameTimeMs: 0,
        p50FrameMs: 0,
        p95FrameMs: 0,
        sampleCount: 0,
        longFrameCount: 0,
        activeBodies: 0,
        sleepingBodies: 0,
        totalBodies: 0,
        visualFragments: 0,
        textureBytes: 0,
      };
    }

    const sorted = [...this.frameDeltas].sort((a, b) => a - b);
    const p50 = sorted[Math.floor((count - 1) * 0.5)] ?? 0;
    const p95 = sorted[Math.floor((count - 1) * 0.95)] ?? 0;
    const fps = p50 > 0 ? Math.min(240, 1000 / p50) : 0;

    return {
      fps: Number(fps.toFixed(1)),
      frameTimeMs: Number(this.lastFrameDeltaMs.toFixed(2)),
      p50FrameMs: Number(p50.toFixed(2)),
      p95FrameMs: Number(p95.toFixed(2)),
      sampleCount: count,
      longFrameCount: this.frameDeltas.filter((d) => d > 25).length,
      activeBodies: 0,
      sleepingBodies: 0,
      totalBodies: 0,
      visualFragments: this.cutSteps,
      textureBytes: 0,
    };
  }

  start(jobIdOrOptions: string | TimelineStartOptions, speedArg = 1): void {
    this.cancelPendingRaf();

    const opts: TimelineStartOptions =
      typeof jobIdOrOptions === 'string'
        ? { jobId: jobIdOrOptions, speed: speedArg }
        : jobIdOrOptions;

    this.activeJobId = opts.jobId;
    this.frozenSpeed = clamp(opts.speed, MIN_SHRED_SPEED, MAX_SHRED_SPEED);
    this.cutSteps = Math.max(1, Math.round(opts.cutSteps ?? 22));
    this.emitPlaceholderImpacts = opts.emitPlaceholderImpacts ?? true;
    this.manualClock = Boolean(opts.manualClock);
    this.onFrameCallback = opts.onFrame ?? null;
    this.onCompleteCallback = opts.onComplete ?? null;

    this.simulationTimeMs = 0;
    this.accumulatorMs = 0;
    this.lastWallTimeMs = null;
    this.rollerPhase = 0;
    this.isRunning = true;
    this.isPaused = false;
    this.currentStage = 'detect';

    this.emittedDetect = false;
    this.emittedGrip = false;
    this.emittedRelease = false;
    this.emittedStop = false;
    this.nextCutIndex = 0;
    this.nextImpactIndex = 0;
    this.frameDeltas.length = 0;
    this.lastFrameDeltaMs = 0;

    this.emittedDetect = true;
    this.emit({ type: 'detect', jobId: opts.jobId, timeMs: 0, strength: 0.4 });
    this.onFrameCallback?.(this.getSnapshot());

    if (!this.manualClock) {
      this.scheduleNextFrame();
    }
  }

  /**
   * Advances exactly one fixed substep (16.67ms wall * frozenSpeed).
   * Used by the unified SimulationScheduler so timeline, release handoff, and Matter physics
   * advance in lockstep inside a single RAF loop.
   */
  stepSubstep(wallSubstepMs: number = FIXED_TIMESTEP_MS): TimelineSnapshot {
    if (this.canStep()) {
      this.stepFixed(wallSubstepMs);
    }
    return this.getSnapshot();
  }

  /**
   * Advances simulation by wallDeltaMs using fixed 1/60s substeps and 100ms clamping.
   */
  advanceBy(wallDeltaMs: number): TimelineSnapshot {
    if (!this.isRunning || this.isPaused) {
      return this.getSnapshot();
    }

    const safeWallDelta = Math.max(0, wallDeltaMs);
    if (safeWallDelta > 0) {
      this.recordFrameDelta(safeWallDelta);
    }

    const clampedWallDelta = Math.min(safeWallDelta, MAX_FRAME_DELTA_MS);
    this.accumulatorMs += clampedWallDelta;

    let substeps = 0;
    while (
      this.accumulatorMs >= FIXED_TIMESTEP_MS &&
      substeps < MAX_SUBSTEPS_PER_FRAME &&
      this.canStep()
    ) {
      this.stepFixed(FIXED_TIMESTEP_MS);
      this.accumulatorMs -= FIXED_TIMESTEP_MS;
      substeps += 1;
    }

    // Discard excess backlog if max substeps reached so tab resume never bursts.
    if (substeps >= MAX_SUBSTEPS_PER_FRAME && this.accumulatorMs >= FIXED_TIMESTEP_MS) {
      this.accumulatorMs = 0;
    }

    const snapshot = this.getSnapshot();
    this.onFrameCallback?.(snapshot);
    return snapshot;
  }

  pause(): void {
    if (!this.isRunning || this.isPaused) return;
    this.isPaused = true;
    this.lastWallTimeMs = null;
    this.cancelPendingRaf();
    this.onFrameCallback?.(this.getSnapshot());
  }

  resume(): void {
    if (!this.isRunning || !this.isPaused) return;
    this.isPaused = false;
    // Reset frame time baseline so hidden duration is never replayed.
    this.lastWallTimeMs = null;
    this.accumulatorMs = 0;
    this.onFrameCallback?.(this.getSnapshot());
    if (!this.manualClock) {
      this.scheduleNextFrame();
    }
  }

  stop(): void {
    const wasRunning = this.isRunning;
    const jobId = this.activeJobId;

    this.cancelPendingRaf();
    this.isRunning = false;
    this.isPaused = false;
    this.lastWallTimeMs = null;
    this.accumulatorMs = 0;

    if (wasRunning && jobId && !this.emittedStop) {
      this.emittedStop = true;
      this.emit({
        type: 'stop',
        jobId,
        timeMs: this.simulationTimeMs,
      });
    }

    this.activeJobId = null;
    this.currentStage = 'idle';
    this.simulationTimeMs = 0;
    this.onFrameCallback = null;
    this.onCompleteCallback = null;
  }

  resetToIdle(): void {
    this.stop();
  }

  subscribe(listener: (event: ShredEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.stop();
    this.listeners.clear();
  }

  private scheduleNextFrame(): void {
    this.cancelPendingRaf();
    this.rafHandle = this.clock.requestFrame((wallNowMs) => {
      this.onRafTick(wallNowMs);
    });
  }

  private cancelPendingRaf(): void {
    if (this.rafHandle !== null) {
      this.clock.cancelFrame(this.rafHandle);
      this.rafHandle = null;
    }
  }

  private onRafTick(wallNowMs: number): void {
    this.rafHandle = null;
    if (!this.isRunning || this.isPaused) return;

    if (this.lastWallTimeMs === null) {
      this.lastWallTimeMs = wallNowMs;
      this.onFrameCallback?.(this.getSnapshot());
      this.scheduleNextFrame();
      return;
    }

    const wallDelta = Math.max(0, wallNowMs - this.lastWallTimeMs);
    this.lastWallTimeMs = wallNowMs;

    this.advanceBy(wallDelta);

    if (this.canStep() && !this.manualClock) {
      this.scheduleNextFrame();
    }
  }

  private canStep(): boolean {
    return this.isRunning && !this.isPaused;
  }

  private stepFixed(wallSubstepMs: number): void {
    if (!this.activeJobId || !this.isRunning) return;

    const simStepMs = wallSubstepMs * this.frozenSpeed;
    this.simulationTimeMs = Math.min(
      TOTAL_BASELINE_DURATION_MS,
      this.simulationTimeMs + simStepMs,
    );

    const snapshot = evaluateTimelineAt(
      this.activeJobId,
      this.simulationTimeMs,
      this.frozenSpeed,
      this.rollerPhase,
      this.isRunning,
      this.isPaused,
    );
    this.currentStage = snapshot.stage;

    // Advance roller phase proportionally to active cutter speed
    if (snapshot.stage === 'grip') {
      this.rollerPhase += (simStepMs / 1000) * 6.5 * (0.3 + 0.7 * snapshot.stageProgress);
    } else if (snapshot.stage === 'feed') {
      this.rollerPhase += (simStepMs / 1000) * 11.5;
    } else if (snapshot.stage === 'release') {
      this.rollerPhase += (simStepMs / 1000) * 6.5 * (1 - snapshot.stageProgress);
    }

    this.emitEventsForTime(this.activeJobId, this.simulationTimeMs);

    if (this.simulationTimeMs >= TOTAL_BASELINE_DURATION_MS) {
      const completedJobId = this.activeJobId;
      const completeCb = this.onCompleteCallback;
      const frameCb = this.onFrameCallback;

      if (!this.emittedStop) {
        this.emittedStop = true;
        this.emit({
          type: 'stop',
          jobId: completedJobId,
          timeMs: TOTAL_BASELINE_DURATION_MS,
        });
      }

      this.isRunning = false;
      this.cancelPendingRaf();
      frameCb?.(this.getSnapshot());

      this.currentStage = 'settle';
      this.onFrameCallback = null;
      this.onCompleteCallback = null;

      completeCb?.(completedJobId);
    }
  }

  private emitEventsForTime(jobId: string, simTimeMs: number): void {
    if (!this.emittedDetect && simTimeMs >= 0) {
      this.emittedDetect = true;
      this.emit({ type: 'detect', jobId, timeMs: simTimeMs, strength: 0.4 });
    }
    if (!this.emittedGrip && simTimeMs >= 180) {
      this.emittedGrip = true;
      this.emit({ type: 'grip', jobId, timeMs: simTimeMs, strength: 0.7 });
    }

    // Emit cut events monotonically across the feed window (450..1900 ms)
    const feedStart = 450;
    const feedSpan = 1900 - 450;
    if (simTimeMs >= feedStart) {
      const feedRatio = clamp((simTimeMs - feedStart) / feedSpan, 0, 1);
      const targetCuts = Math.floor(feedRatio * this.cutSteps);
      while (this.nextCutIndex < targetCuts && this.nextCutIndex < this.cutSteps) {
        this.emit({
          type: 'cut',
          jobId,
          timeMs: simTimeMs,
          strength: 0.65,
          fragmentId: `${jobId}:strip:${String(this.nextCutIndex)}`,
        });
        this.nextCutIndex += 1;
      }
    }

    if (!this.emittedRelease && simTimeMs >= 1900) {
      this.emittedRelease = true;
      this.emit({ type: 'release', jobId, timeMs: simTimeMs, strength: 0.85 });
    }

    if (this.emitPlaceholderImpacts) {
      const impactTimes = [2320, 2440, 2560, 2680];
      while (this.nextImpactIndex < impactTimes.length) {
        const targetTime = impactTimes[this.nextImpactIndex];
        if (targetTime === undefined || simTimeMs < targetTime) break;
        this.emit({
          type: 'impact',
          jobId,
          timeMs: simTimeMs,
          strength: 0.35 - this.nextImpactIndex * 0.06,
        });
        this.nextImpactIndex += 1;
      }
    }
  }

  private emit(event: ShredEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private recordFrameDelta(deltaMs: number): void {
    this.lastFrameDeltaMs = deltaMs;
    this.frameDeltas.push(deltaMs);
    if (this.frameDeltas.length > 600) {
      this.frameDeltas.shift();
    }
  }
}

/**
 * Backward-compatible alias for M0 references during incremental migration.
 */
export const M0TimelineStub = ShredTimeline;
