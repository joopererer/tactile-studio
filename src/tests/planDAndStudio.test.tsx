import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../app/App';
import { parseRouteFromPathname } from '../app/router';
import {
  beginDragFeed,
  createIdleDragFeedState,
  finishDragFeed,
  updateDragFeed,
} from '../shared/input/dragFeedGesture';
import { computeLayoutMode } from '../shared/ui/useResponsiveLayout';
import { WebAudioEngine } from '../simulators/shredly/engine/audio/webAudioEngine';
import { DeterministicStripSlicer } from '../simulators/shredly/engine/geometry/slicer';
import {
  createPaperVolumeRecord,
  evaluateBinCapacity,
  type FragmentGeometrySample,
} from '../simulators/shredly/engine/physics/binCapacity';
import { MatterPhysicsWorld } from '../simulators/shredly/engine/physics/physicsWorld';
import { SIMULATOR_REGISTRY, getPlayableSimulator } from '../studio/registry';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('Tactile Studio Registry & Router', () => {
  it('registers shredly as the sole playable simulator and keeps future entries non-playable', () => {
    expect(getPlayableSimulator('shredly')).not.toBeNull();
    expect(getPlayableSimulator('printly')).toBeNull();
    expect(getPlayableSimulator('crushly')).toBeNull();
    expect(getPlayableSimulator('airly')).toBeNull();

    const playableCount = SIMULATOR_REGISTRY.filter((s) => s.status === 'playable').length;
    expect(playableCount).toBe(1);
  });

  it('parses / and /play/shredly routes safely', () => {
    expect(parseRouteFromPathname('/')).toEqual({ kind: 'home' });
    expect(parseRouteFromPathname('/play/shredly')).toEqual({
      kind: 'simulator',
      simulatorId: 'shredly',
    });
    expect(parseRouteFromPathname('/play/shredly/')).toEqual({
      kind: 'simulator',
      simulatorId: 'shredly',
    });
    expect(parseRouteFromPathname('/unknown-path')).toEqual({ kind: 'home' });
  });

  it('renders Tactile Studio Home and launches Shredly Plan D then returns home cleanly', async () => {
    render(<App />);
    expect(screen.getByTestId('studio-home')).toBeInTheDocument();
    expect(screen.getByTestId('launch-shredly')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('launch-shredly'));

    await waitFor(
      () => {
        expect(screen.getByTestId('shredly-plan-d')).toBeInTheDocument();
      },
      { timeout: 5000 },
    );
    expect(window.location.pathname).toBe('/play/shredly');

    fireEvent.click(screen.getByTestId('pd-back-home'));
    await waitFor(() => {
      expect(screen.getByTestId('studio-home')).toBeInTheDocument();
    });
    expect(window.location.pathname).toBe('/');
  });
});

describe('Responsive Layout Mode & Drag-to-Feed Hysteresis', () => {
  it('selects desktop, mobile, and landscape-compact modes cleanly by dimensions', () => {
    expect(computeLayoutMode(1280, 800, false)).toBe('desktop');
    expect(computeLayoutMode(1024, 768, true)).toBe('desktop');
    expect(computeLayoutMode(768, 1024, true)).toBe('mobile');
    expect(computeLayoutMode(430, 932, true)).toBe('mobile');
    expect(computeLayoutMode(390, 844, true)).toBe('mobile');
    expect(computeLayoutMode(844, 390, true)).toBe('landscape-compact');
  });

  it('enforces hysteresis and rejects horizontal swipes in downward drag-to-feed', () => {
    expect(createIdleDragFeedState().activePointerId).toBeNull();
    let st = beginDragFeed(1, 200, 100);

    // Below engage threshold (38px)
    st = updateDragFeed(st, 1, 200, 130);
    expect(st.latched).toBe(false);
    expect(st.offsetY).toBe(30);

    // Cross engage threshold -> latched
    st = updateDragFeed(st, 1, 200, 142);
    expect(st.latched).toBe(true);

    // Pull back slightly to 28px (>= 24px disengage) -> stays latched due to hysteresis
    st = updateDragFeed(st, 1, 200, 128);
    expect(st.latched).toBe(true);

    // Pull back below 24px -> disengages
    st = updateDragFeed(st, 1, 200, 118);
    expect(st.latched).toBe(false);

    // Horizontal swipe before latching is ignored
    const horiz = updateDragFeed(beginDragFeed(2, 100, 100), 2, 160, 110);
    expect(horiz.offsetY).toBe(0);
    expect(horiz.latched).toBe(false);

    // Finish while latched triggers feed
    const latched = updateDragFeed(beginDragFeed(3, 200, 100), 3, 200, 150);
    const done = finishDragFeed(latched, 3);
    expect(done.shouldTriggerFeed).toBe(true);
    expect(done.nextState.activePointerId).toBeNull();
  });
});

describe('WebAudioEngine Telemetry Unlock Consistency (W0 Bug Fix)', () => {
  it('reports telemetry.unlocked === false before unlock and true when AudioContext is running', async () => {
    let currentState: AudioContextState = 'suspended';
    const fakeParam = {
      value: 0,
      setValueAtTime: () => {},
      linearRampToValueAtTime: () => {},
      setTargetAtTime: () => {},
      cancelScheduledValues: () => {},
    };
    const fakeGain = () => ({
      gain: { ...fakeParam },
      connect: () => {},
      disconnect: () => {},
    });
    const fakeCtx = {
      get state() {
        return currentState;
      },
      sampleRate: 44100,
      currentTime: 0,
      destination: {},
      onstatechange: null as ((this: BaseAudioContext, ev: Event) => unknown) | null,
      resume: () => {
        currentState = 'running';
        fakeCtx.onstatechange?.call(fakeCtx, new Event('statechange'));
        return Promise.resolve();
      },
      close: () => {
        currentState = 'closed';
        return Promise.resolve();
      },
      createGain: fakeGain,
      createDynamicsCompressor: () => ({
        threshold: { ...fakeParam },
        knee: { ...fakeParam },
        ratio: { ...fakeParam },
        attack: { ...fakeParam },
        release: { ...fakeParam },
        connect: () => {},
        disconnect: () => {},
      }),
      createBuffer: (_ch: number, len: number, sr: number) => ({
        numberOfChannels: 1,
        length: len,
        sampleRate: sr,
        getChannelData: () => new Float32Array(len),
      }),
    } as unknown as AudioContext;

    const engine = new WebAudioEngine({ contextFactory: () => fakeCtx });
    expect(engine.getTelemetry().unlocked).toBe(false);
    expect(engine.getTelemetry().contextState).toBe('uninitialized');

    await engine.unlock();
    expect(engine.unlocked).toBe(true);
    expect(engine.getTelemetry().unlocked).toBe(true);
    expect(engine.getTelemetry().contextState).toBe('running');

    // Simulate OS interruption (e.g., iOS Safari background)
    currentState = 'suspended';
    fakeCtx.onstatechange?.call(fakeCtx, new Event('statechange'));
    expect(engine.getTelemetry().unlocked).toBe(false);

    // Re-unlock on next gesture
    await engine.unlock();
    expect(engine.getTelemetry().unlocked).toBe(true);

    engine.dispose();
  });
});

describe('Fixed-Seed & Multi-Seed Capacity Regression (M12 Strip & Micro Stability)', () => {
  const SEEDS = [101, 202, 303, 404, 505, 606, 707, 808, 909, 1010];

  it('keeps strip uprightStripRatio within realistic bounds across 10 fixed seeds', () => {
    const slicer = new DeterministicStripSlicer();
    const bounds = {
      width: 372,
      height: 175,
      binTopY: 0,
      binBottomY: 145,
      binLeftX: 4,
      binRightX: 368,
    };

    for (const seed of SEEDS) {
      const world = new MatterPhysicsWorld();
      world.init(bounds);
      const plan = slicer.createPlan({
        jobId: `strip-seed-${String(seed)}`,
        textureId: `tex-${String(seed)}`,
        imageWidth: 320,
        imageHeight: 420,
        materialId: 'plain_paper',
        cutMode: 'strip',
        seed,
      });

      const slotX = bounds.width * 0.5;
      for (let i = 0; i < plan.fragments.length; i++) {
        const frag = plan.fragments[i];
        if (!frag) continue;
        const t = plan.fragments.length > 1 ? i / (plan.fragments.length - 1) : 0.5;
        world.spawnReleasedFragment({
          jobId: plan.jobId,
          fragment: frag,
          x: slotX + (t - 0.5) * 180,
          y: 12,
          width: frag.width * 0.55,
          height: Math.min(95, frag.height * 0.28),
          angleRad: (t - 0.5) * 0.14,
          vx: (t - 0.5) * 16,
          vy: 75,
          angularVelocity: (t - 0.5) * 0.4,
          curlAmp: 3.5,
          swayFreq: 2.2,
          phase: t * Math.PI,
          residualCurl: 0.45,
          flipPhase: 0,
          flipVel: 0,
        });
      }

      for (let step = 0; step < 240; step++) {
        world.step(1000 / 60);
      }

      const samples: FragmentGeometrySample[] = world.getSnapshots().map((f) => ({
        x: f.x,
        y: f.y,
        width: f.width,
        height: f.height,
        angle: f.angle,
        fragment: f.fragment,
        isSleeping: f.isSleeping,
      }));

      const vol = createPaperVolumeRecord({
        jobId: plan.jobId,
        sheetWidthPx: 320,
        sheetHeightPx: 420,
        alphaCoverage: 0.92,
        materialId: 'plain_paper',
        cutMode: 'strip',
        bounds,
      });

      const cap = evaluateBinCapacity({
        records: [vol],
        samples,
        bounds,
        wasPhysicallyFull: false,
      });

      // Must not falsely report physically full after just 1 normal strip sheet
      // and must keep uprightStripRatio below M12 regression threshold (< 0.35)
      expect(cap.physicallyFull).toBe(false);
      expect(cap.capacityPercent).toBeGreaterThan(0);
      expect(cap.capacityPercent).toBeLessThan(60);
      expect(cap.quality.uprightStripRatio).toBeLessThan(0.35);
      world.dispose();
    }
  });

  it('produces deterministic, non-degenerate micro cluster counts across 10 fixed seeds', () => {
    const slicer = new DeterministicStripSlicer();
    for (const seed of SEEDS) {
      const plan = slicer.createPlan({
        jobId: `micro-seed-${String(seed)}`,
        textureId: `tex-m-${String(seed)}`,
        imageWidth: 320,
        imageHeight: 420,
        materialId: 'plain_paper',
        cutMode: 'micro',
        seed,
      });

      expect(plan.fragments.length).toBeGreaterThanOrEqual(18);
      expect(plan.visualFragmentCount ?? 0).toBeGreaterThanOrEqual(80);
      // Verify determinism on repeat call with same seed
      const repeat = slicer.createPlan({
        jobId: `micro-seed-${String(seed)}`,
        textureId: `tex-m-${String(seed)}`,
        imageWidth: 320,
        imageHeight: 420,
        materialId: 'plain_paper',
        cutMode: 'micro',
        seed,
      });
      expect(repeat.fragments.length).toBe(plan.fragments.length);
      expect(repeat.visualFragmentCount).toBe(plan.visualFragmentCount);
    }
  });
});
