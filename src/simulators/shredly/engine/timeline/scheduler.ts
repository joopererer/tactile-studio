import type { TimelineSnapshot } from '../types';
import {
  FIXED_TIMESTEP_MS,
  MAX_FRAME_DELTA_MS,
  MAX_SUBSTEPS_PER_FRAME,
  type TimelineClock,
} from './timeline';

export const LONG_FRAME_THRESHOLD_MS = 25;

export interface UnifiedSchedulerCallbacks {
  hasPendingWork: () => boolean;
  isActivelyAnimating?: () => boolean;
  onFixedSubstep: (dtMs: number) => void;
  onRenderFrame: () => void;
  onIdleStop?: () => void;
}

function defaultSchedulerClock(): TimelineClock {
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

/**
 * Single unified RAF loop coordinating fixed 1/60s substeps across:
 * 1) ShredTimeline
 * 2) Strip handoff to Matter.js
 * 3) MatterPhysicsWorld step
 * 4) Renderer paint
 *
 * Automatically cancels RAF when both timeline and physics world are idle/asleep.
 */
export class UnifiedSimulationScheduler {
  private readonly clock: TimelineClock;
  private readonly callbacks: UnifiedSchedulerCallbacks;

  private rafHandle: number | null = null;
  private isPaused = false;
  private manualClock = false;
  private lastWallTimeMs: number | null = null;
  private accumulatorMs = 0;

  private readonly frameDeltas: number[] = [];
  private readonly activeFrameDeltas: number[] = [];
  private lastFrameDeltaMs = 0;
  private maxFrameMs = 0;
  private longFrameCount = 0;
  private lifetimeTotalFrames = 0;
  private activeTotalFrames = 0;
  private activeLongFrames = 0;
  private idleLongFrames = 0;

  constructor(
    callbacks: UnifiedSchedulerCallbacks,
    clock: TimelineClock = defaultSchedulerClock(),
  ) {
    this.callbacks = callbacks;
    this.clock = clock;
  }

  get active(): boolean {
    return this.rafHandle !== null;
  }

  get paused(): boolean {
    return this.isPaused;
  }

  get isManualClock(): boolean {
    return this.manualClock;
  }

  setManualClock(manual: boolean): void {
    this.manualClock = manual;
    if (manual) {
      this.cancelRaf();
    }
  }

  wake(): void {
    if (this.isPaused || this.manualClock) return;
    if (this.rafHandle !== null) return;
    if (!this.callbacks.hasPendingWork()) return;

    this.lastWallTimeMs = null;
    this.accumulatorMs = 0;
    this.scheduleNext();
  }

  pause(): void {
    if (this.isPaused) return;
    this.isPaused = true;
    this.lastWallTimeMs = null;
    this.cancelRaf();
  }

  resume(): void {
    if (!this.isPaused) return;
    this.isPaused = false;
    this.lastWallTimeMs = null;
    this.accumulatorMs = 0;
    this.wake();
  }

  stop(): void {
    this.cancelRaf();
    this.isPaused = false;
    this.lastWallTimeMs = null;
    this.accumulatorMs = 0;
  }

  resetMetrics(): void {
    this.frameDeltas.length = 0;
    this.activeFrameDeltas.length = 0;
    this.lastFrameDeltaMs = 0;
    this.maxFrameMs = 0;
    this.longFrameCount = 0;
    this.lifetimeTotalFrames = 0;
    this.activeTotalFrames = 0;
    this.activeLongFrames = 0;
    this.idleLongFrames = 0;
  }

  advanceBy(wallDeltaMs: number): void {
    if (this.isPaused) return;

    const safeDelta = Math.max(0, wallDeltaMs);
    const isActivePhase =
      this.callbacks.isActivelyAnimating?.() ?? this.callbacks.hasPendingWork();
    if (safeDelta > 0) {
      this.recordFrameDelta(safeDelta, isActivePhase);
    }

    const clamped = Math.min(safeDelta, MAX_FRAME_DELTA_MS);
    this.accumulatorMs += clamped;

    let substeps = 0;
    while (
      this.accumulatorMs >= FIXED_TIMESTEP_MS &&
      substeps < MAX_SUBSTEPS_PER_FRAME &&
      this.callbacks.hasPendingWork()
    ) {
      this.callbacks.onFixedSubstep(FIXED_TIMESTEP_MS);
      this.accumulatorMs -= FIXED_TIMESTEP_MS;
      substeps += 1;
    }

    if (substeps >= MAX_SUBSTEPS_PER_FRAME && this.accumulatorMs >= FIXED_TIMESTEP_MS) {
      this.accumulatorMs = 0;
    }

    this.callbacks.onRenderFrame();

    if (!this.callbacks.hasPendingWork()) {
      this.cancelRaf();
      this.callbacks.onIdleStop?.();
    }
  }

  getTimingStats(): {
    fps: number;
    frameTimeMs: number;
    p50FrameMs: number;
    p95FrameMs: number;
    p99FrameMs: number;
    maxFrameMs: number;
    sampleCount: number;
    longFrameCount: number;
    lifetimeTotalFrames: number;
    lifetimeLongFrames: number;
    longFrameThresholdMs: number;
    activeFrameCount: number;
    activeP95FrameMs: number;
    activeP99FrameMs: number;
    activeLongFrames: number;
    idleLongFrames: number;
  } {
    const count = this.frameDeltas.length;
    if (count === 0) {
      return {
        fps: 0,
        frameTimeMs: 0,
        p50FrameMs: 0,
        p95FrameMs: 0,
        p99FrameMs: 0,
        maxFrameMs: 0,
        sampleCount: 0,
        longFrameCount: 0,
        lifetimeTotalFrames: this.lifetimeTotalFrames,
        lifetimeLongFrames: this.longFrameCount,
        longFrameThresholdMs: LONG_FRAME_THRESHOLD_MS,
        activeFrameCount: this.activeTotalFrames,
        activeP95FrameMs: 0,
        activeP99FrameMs: 0,
        activeLongFrames: this.activeLongFrames,
        idleLongFrames: this.idleLongFrames,
      };
    }

    const sorted = [...this.frameDeltas].sort((a, b) => a - b);
    const p50 = sorted[Math.floor((count - 1) * 0.5)] ?? 0;
    const p95 = sorted[Math.floor((count - 1) * 0.95)] ?? 0;
    const p99 = sorted[Math.floor((count - 1) * 0.99)] ?? 0;
    const fps = p50 > 0 ? Math.min(240, 1000 / p50) : 0;

    let activeP95 = 0;
    let activeP99 = 0;
    const actCount = this.activeFrameDeltas.length;
    if (actCount > 0) {
      const sortedActive = [...this.activeFrameDeltas].sort((a, b) => a - b);
      activeP95 = sortedActive[Math.floor((actCount - 1) * 0.95)] ?? 0;
      activeP99 = sortedActive[Math.floor((actCount - 1) * 0.99)] ?? 0;
    }

    return {
      fps: Number(fps.toFixed(1)),
      frameTimeMs: Number(this.lastFrameDeltaMs.toFixed(2)),
      p50FrameMs: Number(p50.toFixed(2)),
      p95FrameMs: Number(p95.toFixed(2)),
      p99FrameMs: Number(p99.toFixed(2)),
      maxFrameMs: Number(this.maxFrameMs.toFixed(2)),
      sampleCount: count,
      longFrameCount: this.longFrameCount,
      lifetimeTotalFrames: this.lifetimeTotalFrames,
      lifetimeLongFrames: this.longFrameCount,
      longFrameThresholdMs: LONG_FRAME_THRESHOLD_MS,
      activeFrameCount: this.activeTotalFrames,
      activeP95FrameMs: Number(activeP95.toFixed(2)),
      activeP99FrameMs: Number(activeP99.toFixed(2)),
      activeLongFrames: this.activeLongFrames,
      idleLongFrames: this.idleLongFrames,
    };
  }

  dispose(): void {
    this.stop();
    this.resetMetrics();
  }

  private scheduleNext(): void {
    this.cancelRaf();
    this.rafHandle = this.clock.requestFrame((wallNowMs) => {
      this.onRaf(wallNowMs);
    });
  }

  private cancelRaf(): void {
    if (this.rafHandle !== null) {
      this.clock.cancelFrame(this.rafHandle);
      this.rafHandle = null;
    }
  }

  private onRaf(wallNowMs: number): void {
    this.rafHandle = null;
    if (this.isPaused) return;

    if (this.lastWallTimeMs === null) {
      this.lastWallTimeMs = wallNowMs;
      this.callbacks.onRenderFrame();
      if (this.callbacks.hasPendingWork() && !this.manualClock) {
        this.scheduleNext();
      }
      return;
    }

    const wallDelta = Math.max(0, wallNowMs - this.lastWallTimeMs);
    this.lastWallTimeMs = wallNowMs;

    this.advanceBy(wallDelta);

    if (this.callbacks.hasPendingWork() && !this.manualClock) {
      this.scheduleNext();
    }
  }

  private recordFrameDelta(deltaMs: number, isActivePhase: boolean): void {
    this.lastFrameDeltaMs = deltaMs;
    this.lifetimeTotalFrames += 1;
    if (deltaMs > this.maxFrameMs) {
      this.maxFrameMs = deltaMs;
    }
    const isLong = deltaMs > LONG_FRAME_THRESHOLD_MS;
    if (isLong) {
      this.longFrameCount += 1;
    }

    this.frameDeltas.push(deltaMs);
    if (this.frameDeltas.length > 1200) {
      this.frameDeltas.shift();
    }

    if (isActivePhase) {
      this.activeTotalFrames += 1;
      if (isLong) {
        this.activeLongFrames += 1;
      }
      this.activeFrameDeltas.push(deltaMs);
      if (this.activeFrameDeltas.length > 1200) {
        this.activeFrameDeltas.shift();
      }
    } else if (isLong) {
      this.idleLongFrames += 1;
    }
  }
}

export type { TimelineSnapshot };
