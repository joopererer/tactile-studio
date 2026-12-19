import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShredderController } from '../simulators/shredly/domain/shredderController';
import { DeterministicStripSlicer } from '../simulators/shredly/engine/geometry/slicer';
import { computePileQualityMetrics } from '../simulators/shredly/engine/physics/binCapacity';
import { MatterPhysicsWorld, type WorldBounds } from '../simulators/shredly/engine/physics/physicsWorld';
import {
  computeUnifiedSheetMetrics,
  M2ShredderRenderer,
  type ActiveTextureSource,
} from '../simulators/shredly/engine/rendering/shredderRenderer';
import { useJobStore } from '../simulators/shredly/stores/jobStore';
import { useSettingsStore } from '../simulators/shredly/stores/settingsStore';
import { useStatsStore } from '../simulators/shredly/stores/statsStore';

function createMockTexture(w: number, h: number): ActiveTextureSource {
  return {
    source: {} as CanvasImageSource,
    width: w,
    height: h,
    release: vi.fn(),
  };
}

describe('M8.2 Paper Scale Consistency & Physics Proxy Decoupling', () => {
  afterEach(() => {
    useJobStore.getState().reset();
    useSettingsStore.getState().resetDefaults();
    useStatsStore.getState().resetStats();
  });

  it('keeps feed-to-bin exit width parity (95%-105%) and isotropic UV aspect across all image & window proportions', () => {
    const images: ReadonlyArray<[string, number, number]> = [
      ['landscape', 320, 240],
      ['portrait', 300, 450],
      ['square', 320, 320],
      ['ultrawide', 640, 160],
      ['long', 240, 720],
    ];
    const viewports: ReadonlyArray<[number, number, number, number]> = [
      [310, 170, 308, 140], // 340x460 compact
      [500, 308, 497, 263], // 560x780 default
      [649, 390, 646, 333], // 1033x979
      [780, 450, 776, 390], // 1920x1080 maximized
    ];

    for (const [fw, fh, bw, bh] of viewports) {
      for (const [_label, tw, th] of images) {
        const m = computeUnifiedSheetMetrics({
          feedWidth: fw,
          feedHeight: fh,
          binWidth: bw,
          binHeight: bh,
          texWidth: tw,
          texHeight: th,
        });
        const widthRatio = m.sheetW / m.drawW;
        expect(widthRatio).toBeGreaterThanOrEqual(0.95);
        expect(widthRatio).toBeLessThanOrEqual(1.05);
        expect(m.sheetW / m.sheetH).toBeCloseTo(tw / th, 5);
        expect(m.sheetX).toBeGreaterThanOrEqual(0);
        expect(m.sheetX + m.sheetW).toBeLessThanOrEqual(bw);
      }
    }

    // Bin-only fallback preserves isotropic aspect when feed canvas is unattached
    const fallback = computeUnifiedSheetMetrics({
      feedWidth: 0,
      feedHeight: 0,
      binWidth: 497,
      binHeight: 263,
      texWidth: 320,
      texHeight: 240,
    });
    expect(fallback.sheetW / fallback.sheetH).toBeCloseTo(320 / 240, 5);
    expect(fallback.sheetW).toBeGreaterThan(200);
  });

  it('produces full-width released seed states matching feed drawW across renderer resize', () => {
    const renderer = new M2ShredderRenderer();
    renderer.resizeFeed(500, 308, 2);
    renderer.resize(497, 263, 2);
    // Match the 100% scale baseline explicitly (default production scale is now 85%)
    renderer.setPaperScalePercent(100);

    const tex = createMockTexture(320, 240);
    const slicer = new DeterministicStripSlicer();
    const plan = slicer.createPlan({
      jobId: 'm82-scale-seed',
      textureId: 'm82-scale-seed',
      imageWidth: 320,
      imageHeight: 240,
      materialId: 'plain_paper',
      cutMode: 'strip',
      seed: 1234,
    });
    renderer.setActivePaper(tex, plan);

    const seeds = renderer.computeReleasedSeedStates();
    const expected = computeUnifiedSheetMetrics({
      feedWidth: 500,
      feedHeight: 308,
      binWidth: 497,
      binHeight: 263,
      texWidth: 320,
      texHeight: 240,
    });
    const minLeft = Math.min(...seeds.map((s) => s.x - s.width * 0.5));
    const maxRight = Math.max(...seeds.map((s) => s.x + s.width * 0.5));
    expect(maxRight - minLeft).toBeCloseTo(expected.drawW, 1);
    expect(seeds[0]?.height).toBeCloseTo(expected.drawH, 1);

    // Mid-session resize must recompute cleanly without double-scaling
    renderer.resizeFeed(650, 390, 1.5);
    renderer.resize(646, 333, 1.5);
    const resizedSeeds = renderer.computeReleasedSeedStates();
    const expectedResized = computeUnifiedSheetMetrics({
      feedWidth: 650,
      feedHeight: 390,
      binWidth: 646,
      binHeight: 333,
      texWidth: 320,
      texHeight: 240,
    });
    const resizedMinL = Math.min(...resizedSeeds.map((s) => s.x - s.width * 0.5));
    const resizedMaxR = Math.max(...resizedSeeds.map((s) => s.x + s.width * 0.5));
    expect(resizedMaxR - resizedMinL).toBeCloseTo(expectedResized.drawW, 1);

    renderer.dispose();
  });

  it('decouples tall visual strips from collision proxy height so full-scale strips settle without vertical bridging', () => {
    const bounds: WorldBounds = {
      width: 497,
      height: 263,
      binTopY: 0,
      binBottomY: 233,
      binLeftX: 4,
      binRightX: 493,
    };
    const world = new MatterPhysicsWorld();
    world.init(bounds);

    const renderer = new M2ShredderRenderer();
    renderer.resizeFeed(500, 308, 2);
    renderer.resize(497, 263, 2);
    // Match the 100% scale baseline explicitly (default production scale is now 85%)
    renderer.setPaperScalePercent(100);

    const slicer = new DeterministicStripSlicer();
    for (let j = 0; j < 2; j += 1) {
      const tex = createMockTexture(320, 240);
      const plan = slicer.createPlan({
        jobId: `m82-bridging-${String(j)}`,
        textureId: `m82-bridging-${String(j)}`,
        imageWidth: 320,
        imageHeight: 240,
        materialId: 'plain_paper',
        cutMode: 'strip',
        seed: 700 + j,
      });
      renderer.setActivePaper(tex, plan);
      const seeds = renderer.computeReleasedSeedStates();
      for (const s of seeds) {
        world.spawnReleasedFragment(s);
      }
      renderer.clearActiveJob();
    }

    for (let step = 0; step < 260; step += 1) {
      world.step(1000 / 60);
    }

    const snaps = world.getSnapshots();
    expect(snaps.length).toBeGreaterThanOrEqual(40);
    // Preserves full 220px+ visual height while settling mostly horizontal without tall tent props
    expect(snaps[0]?.height).toBeGreaterThan(200);
    const quality = computePileQualityMetrics(
      snaps.map((s) => ({
        x: s.x,
        y: s.y,
        width: s.width,
        height: s.height,
        angle: s.angle,
        isSleeping: s.isSleeping,
        fragment: s.fragment,
      })),
      bounds,
    );
    expect(quality.uprightStripRatio).toBeLessThan(0.2);
    expect(world.getStats().escapedRecoveryCount).toBe(0);

    world.dispose();
    renderer.dispose();
  });

  it('unpauses UnifiedSimulationScheduler on cancelCurrentJob so subsequent jobs do not stall', async () => {
    const controller = new ShredderController({
      loadTexture: (_url, w, h) => Promise.resolve(createMockTexture(w, h)),
    });
    await controller.init();

    await controller.loadNextSample('zh-CN');
    await controller.startShred({ manualClock: true, seed: 101 });
    controller.advanceManualClock(200);
    controller.togglePause();
    expect(useJobStore.getState().isPaused).toBe(true);

    await controller.cancelCurrentJob();
    expect(useJobStore.getState().isPaused).toBe(false);

    // Next shred must advance monotonically on clock ticks without needing manual resume
    await controller.loadNextSample('zh-CN');
    await controller.startShred({ manualClock: true, seed: 102 });
    for (let s = 0; s < 30; s += 1) {
      controller.advanceManualClock(50);
    }
    expect(controller.getTimelineSnapshot().feedDistance).toBeGreaterThan(0.3);

    controller.dispose();
  });
});
