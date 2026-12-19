import { describe, expect, it, vi } from 'vitest';
import {
  evaluateTimelineAt,
  FIXED_TIMESTEP_MS,
  MAX_FRAME_DELTA_MS,
  MAX_SUBSTEPS_PER_FRAME,
  ShredTimeline,
} from '../simulators/shredly/engine/timeline/timeline';
import type { ShredEvent } from '../simulators/shredly/engine/types';

function createManualClock() {
  let nowMs = 0;
  let nextHandle = 1;
  const callbacks = new Map<number, (ts: number) => void>();

  return {
    clock: {
      now: () => nowMs,
      requestFrame: (cb: (ts: number) => void) => {
        const id = nextHandle++;
        callbacks.set(id, cb);
        return id;
      },
      cancelFrame: (handle: number) => {
        callbacks.delete(handle);
      },
    },
    pendingFrames: () => callbacks.size,
    setNow: (ms: number) => {
      nowMs = ms;
    },
  };
}

describe('ShredTimeline', () => {
  it('advances monotonically through detect, grip, feed, release, and settle stages at 1.0x speed', () => {
    const { clock } = createManualClock();
    const timeline = new ShredTimeline(clock);
    const events: ShredEvent[] = [];
    timeline.subscribe((ev) => {
      events.push(ev);
    });

    const completed = vi.fn();
    timeline.start({
      jobId: 'job-t1',
      speed: 1,
      cutSteps: 20,
      manualClock: true,
      onComplete: completed,
    });

    expect(timeline.getSnapshot().stage).toBe('detect');
    expect(timeline.getSnapshot().feedDistance).toBe(0);

    // Move into detect (100ms)
    let snap = timeline.advanceBy(100);
    expect(snap.stage).toBe('detect');
    expect(snap.alignProgress).toBeGreaterThan(0);
    expect(snap.feedDistance).toBe(0);

    // Move into grip (300ms total)
    timeline.advanceBy(50);
    timeline.advanceBy(50);
    timeline.advanceBy(50);
    snap = timeline.advanceBy(50);
    expect(snap.stage).toBe('grip');
    expect(snap.feedDistance).toBeGreaterThan(0);
    expect(snap.feedDistance).toBeLessThan(0.05);

    // Step across feed, release, and settle in 50ms chunks
    let prevFeed = snap.feedDistance;
    for (let i = 0; i < 60 && timeline.isRunning; i += 1) {
      snap = timeline.advanceBy(50);
      expect(snap.feedDistance).toBeGreaterThanOrEqual(prevFeed);
      prevFeed = snap.feedDistance;
    }

    expect(completed).toHaveBeenCalledTimes(1);
    expect(completed).toHaveBeenCalledWith('job-t1');
    expect(timeline.isRunning).toBe(false);

    // Verify exact-once stage events
    expect(events.filter((e) => e.type === 'grip')).toHaveLength(1);
    expect(events.filter((e) => e.type === 'release')).toHaveLength(1);
    expect(events.filter((e) => e.type === 'stop')).toHaveLength(1);
    expect(events.filter((e) => e.type === 'cut')).toHaveLength(20);
    expect(events.filter((e) => e.type === 'impact').length).toBeGreaterThan(0);
  });

  it('clamps large frame deltas to 100ms and caps substeps at 4 per frame without replay burst', () => {
    const { clock } = createManualClock();
    const timeline = new ShredTimeline(clock);
    timeline.start({
      jobId: 'job-clamp',
      speed: 1,
      manualClock: true,
    });

    // Huge 5000ms spike (e.g. debugger freeze) should clamp to MAX_FRAME_DELTA_MS (100ms)
    // and execute at most MAX_SUBSTEPS_PER_FRAME (4) fixed substeps.
    const snap = timeline.advanceBy(5000);
    expect(MAX_FRAME_DELTA_MS).toBe(100);
    expect(MAX_SUBSTEPS_PER_FRAME).toBe(4);
    expect(snap.simulationTimeMs).toBeCloseTo(FIXED_TIMESTEP_MS * 4, 2);
  });

  it('pauses cleanly, resets baseline on resume, and respects frozen job speed', () => {
    const { clock, pendingFrames } = createManualClock();
    const timeline = new ShredTimeline(clock);

    timeline.start({
      jobId: 'job-speed',
      speed: 1.5,
      manualClock: false,
    });
    expect(pendingFrames()).toBe(1);

    timeline.pause();
    expect(timeline.isPaused).toBe(true);
    expect(pendingFrames()).toBe(0);

    // Advancing while paused must not progress simulation time
    const pausedSnap = timeline.advanceBy(100);
    expect(pausedSnap.simulationTimeMs).toBe(0);

    timeline.resume();
    expect(timeline.isPaused).toBe(false);
    expect(pendingFrames()).toBe(1);

    // 100ms clamped -> 4 substeps * (1000/60) * 1.5 = 100ms sim time
    const resumedSnap = timeline.advanceBy(100);
    expect(resumedSnap.simulationTimeMs).toBeCloseTo(100, 1);

    timeline.dispose();
    expect(pendingFrames()).toBe(0);
  });

  it('evaluates timeline stages accurately at key timestamps', () => {
    expect(evaluateTimelineAt('j', 90, 1, 0, true, false).stage).toBe('detect');
    expect(evaluateTimelineAt('j', 320, 1, 0, true, false).stage).toBe('grip');
    expect(evaluateTimelineAt('j', 1100, 1, 0, true, false).stage).toBe('feed');
    expect(evaluateTimelineAt('j', 2000, 1, 0, true, false).stage).toBe('release');
    expect(evaluateTimelineAt('j', 2500, 1, 0, true, false).stage).toBe('settle');
  });
});
