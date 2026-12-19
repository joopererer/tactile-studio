import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShredderController } from '../simulators/shredly/domain/shredderController';
import manifestJson from '../simulators/shredly/assets/sounds/manifest.json';
import {
  SOUND_ASSET_CATALOG,
  synthesizeAssetSamples,
} from '../simulators/shredly/engine/audio/proceduralSamples';
import {
  computePileQualityMetrics,
  createPaperVolumeRecord,
  evaluateBinCapacity,
  evaluateResourceAdmission,
  type FragmentGeometrySample,
} from '../simulators/shredly/engine/physics/binCapacity';
import { MatterPhysicsWorld, type WorldBounds } from '../simulators/shredly/engine/physics/physicsWorld';
import type { ActiveTextureSource } from '../simulators/shredly/engine/rendering/shredderRenderer';
import { useJobStore } from '../simulators/shredly/stores/jobStore';
import { useSettingsStore } from '../simulators/shredly/stores/settingsStore';
import { useStatsStore } from '../simulators/shredly/stores/statsStore';

function createMockTextureFactory(releasedLog: string[]) {
  let seq = 0;
  return (_url: string, w: number, h: number): Promise<ActiveTextureSource> => {
    const id = `m81-tex-${String(++seq)}`;
    return Promise.resolve({
      source: {} as CanvasImageSource,
      width: w,
      height: h,
      release: () => {
        releasedLog.push(id);
      },
    });
  };
}

const TEST_BOUNDS: WorldBounds = {
  width: 510,
  height: 205,
  binTopY: 0,
  binBottomY: 175,
  binLeftX: 4,
  binRightX: 506,
};

describe('M8.1 Dual Capacity, Pile Realism, Shake/Compact & ASMR Audio', () => {
  afterEach(() => {
    useJobStore.getState().reset();
    useSettingsStore.getState().resetDefaults();
    useStatsStore.getState().resetStats();
  });

  it('conserves paper volume across cut modes and differentiates BIN_PHYSICALLY_FULL vs LOCAL_THROAT_CLOG vs RESOURCE_LIMIT', () => {
    const stripRec = createPaperVolumeRecord({
      jobId: 'j-strip',
      cutMode: 'strip',
      materialId: 'plain_paper',
      sheetWidthPx: 112,
      sheetHeightPx: 84,
      bounds: TEST_BOUNDS,
      alphaCoverage: 1,
    });
    const crossRec = createPaperVolumeRecord({
      jobId: 'j-cross',
      cutMode: 'cross',
      materialId: 'plain_paper',
      sheetWidthPx: 112,
      sheetHeightPx: 84,
      bounds: TEST_BOUNDS,
      alphaCoverage: 1,
    });
    const microRec = createPaperVolumeRecord({
      jobId: 'j-micro',
      cutMode: 'micro',
      materialId: 'plain_paper',
      sheetWidthPx: 112,
      sheetHeightPx: 84,
      bounds: TEST_BOUNDS,
      alphaCoverage: 1,
    });

    // Conserved raw paper mass is identical regardless of cut pattern; only loft differs
    expect(stripRec.rawPaperUnits).toBeCloseTo(crossRec.rawPaperUnits, 5);
    expect(crossRec.rawPaperUnits).toBeCloseTo(microRec.rawPaperUnits, 5);
    expect(stripRec.initialLoft).toBeGreaterThan(crossRec.initialLoft);
    expect(crossRec.initialLoft).toBeGreaterThan(microRec.initialLoft);

    // Local throat clog check: high central cone while volume < 88%
    const clogSamples: FragmentGeometrySample[] = Array.from({ length: 8 }, (_, i) => ({
      x: 220 + (i - 4) * 14,
      y: 22,
      width: 14,
      height: 150,
      angle: 0.05,
      isSleeping: true,
      fragment: {
        id: `clog:${String(i)}`,
        textureId: 'j-strip',
        uv: [0, 0, 1, 1],
        width: 14,
        height: 150,
        materialId: 'plain_paper',
        seed: i,
      },
    }));
    const clogEval = evaluateBinCapacity({
      records: [stripRec, crossRec],
      samples: clogSamples,
      bounds: TEST_BOUNDS,
      wasPhysicallyFull: false,
    });
    expect(clogEval.throatBlocked).toBe(true);
    expect(clogEval.volumeRatio).toBeLessThan(0.5);

    // Resource limit check cleanly separates engineering limit from physical capacity
    const resCheck = evaluateResourceAdmission({
      awakeBodies: 60,
      dynamicBodies: 60,
      dynamicVisualFragments: 60,
      archivedFragments: 0,
      liveTextureBytes: 1024 * 1024,
      pileAtlasBytes: 0,
      offscreenCacheBytes: 0,
      archiveMetaBytes: 0,
      nextDecodePeakBytes: 1024 * 1024,
      neededBodies: 77,
      neededVisualFragments: 77,
      maxActiveBodies: 120,
      maxDynamicVisualFragments: 400,
      maxTotalMemoryBytes: 64 * 1024 * 1024,
    });
    expect(resCheck.allowed).toBe(false);
    expect(resCheck.reason).toBe('RESOURCE_LIMIT_ACTIVE_BODIES');
    expect(resCheck.detail).toBe('active_bodies');
  });

  it('archives settled cross/micro jobs instead of rejecting prematurely at 1-2 images', async () => {
    const released: string[] = [];
    const controller = new ShredderController({
      loadTexture: createMockTextureFactory(released),
    });
    await controller.init();

    // Cross-cut and Micro-cut can each run >= 4 identical sheets without hitting false BIN_FULL
    for (const cutMode of ['cross', 'micro'] as const) {
      controller.emptyBin();
      useSettingsStore.getState().setCutMode(cutMode);
      useSettingsStore.getState().setMaterial('plain_paper');

      for (let i = 0; i < 4; i += 1) {
        await controller.loadNextSample('zh-CN');
        await controller.startShred({ manualClock: true, seed: 500 + i });
        expect(useJobStore.getState().lastErrorCode).toBeNull();
        for (
          let step = 0;
          step < 110 &&
          (controller.timeline.isRunning ||
            controller.getPhysicsStats().awakeBodies > 0);
          step += 1
        ) {
          controller.advanceManualClock(50);
        }
        await vi.waitFor(() => {
          expect(useJobStore.getState().currentJob?.state).toBe('completed');
        });
      }

      const metrics = controller.getFrameMetrics();
      expect(metrics.totalBodies).toBeLessThanOrEqual(400);
      expect(metrics.activeBodies).toBeLessThanOrEqual(120);
      expect(metrics.binCapacityPercent ?? 0).toBeLessThan(95);
    }

    controller.dispose();
  }, 60_000);

  it('enforces Shake & Compact mutual exclusion, diminishing compaction, stats invariance, and hysteresis resume', async () => {
    const released: string[] = [];
    const controller = new ShredderController({
      fullRatioOverride: 0.24, // Allows deterministic 2-sheet physical fill in fast unit test
      loadTexture: createMockTextureFactory(released),
    });
    await controller.init();
    useSettingsStore.getState().setCutMode('strip');
    useSettingsStore.getState().setMaterial('thermal_paper'); // up to 34% compaction headroom

    // Empty bin blocks shake & compact
    expect(controller.shakeBin()).toBe(false);
    expect(controller.compactBin()).toBe(false);

    // Shred 2 sheets to reach >= 24% test fullRatio threshold
    for (let i = 0; i < 2; i += 1) {
      await controller.loadNextSample('zh-CN');
      await controller.startShred({ manualClock: true, seed: 88 + i });
      for (let s = 0; s < 100 && controller.timeline.isRunning; s += 1) {
        controller.advanceManualClock(50);
      }
      await vi.waitFor(() => {
        expect(useJobStore.getState().currentJob?.state).toBe('completed');
      });
      for (let s = 0; s < 40 && controller.getPhysicsStats().awakeBodies > 0; s += 1) {
        controller.advanceManualClock(50);
      }
    }

    const beforeCap = controller.getBinCapacity();
    const simBefore = useStatsStore.getState().simulationCount;
    const conservedBefore = beforeCap.conservedPaperUnits;
    expect(beforeCap.capacityPercent).toBeGreaterThan(0);

    // During active shred, shake/compact must be locked out
    await controller.loadNextSample('zh-CN');
    await controller.startShred({ manualClock: true, seed: 91 });
    if (controller.timeline.isRunning) {
      expect(controller.shakeBin()).toBe(false);
      expect(controller.compactBin()).toBe(false);
      await controller.cancelCurrentJob();
    } else {
      // If fullRatioOverride already blocked 3rd sheet with BIN_PHYSICALLY_FULL
      expect(useJobStore.getState().lastErrorCode).toBe('BIN_PHYSICALLY_FULL');
      await controller.clearCurrentPreview();
    }

    // Run Shake to completion on unified manual clock; ignore re-trigger mid-action
    expect(controller.shakeBin()).toBe(true);
    expect(useJobStore.getState().binActionState).toBe('shaking');
    expect(controller.shakeBin()).toBe(false);
    expect(controller.compactBin()).toBe(false);
    for (let t = 0; t < 30; t += 1) {
      controller.advanceManualClock(50);
    }
    expect(useJobStore.getState().binActionState).toBe('idle');

    // Run Compact until diminishing returns exhaust material cap
    let compactRuns = 0;
    let prevEff = controller.getBinCapacity().effectivePaperUnits;
    while (compactRuns < 8 && controller.compactBin()) {
      compactRuns += 1;
      expect(useJobStore.getState().binActionState).toBe('compacting');
      expect(controller.compactBin()).toBe(false);
      for (let t = 0; t < 40; t += 1) {
        controller.advanceManualClock(50);
      }
      expect(useJobStore.getState().binActionState).toBe('idle');
      const nextCap = controller.getBinCapacity();
      expect(nextCap.effectivePaperUnits).toBeLessThanOrEqual(prevEff);
      // Conserved paper volume and stats NEVER change on compaction!
      expect(nextCap.conservedPaperUnits).toBeCloseTo(conservedBefore, 4);
      prevEff = nextCap.effectivePaperUnits;
    }

    expect(compactRuns).toBeGreaterThanOrEqual(2);
    expect(controller.compactBin()).toBe(false);
    expect(useJobStore.getState().lastErrorCode).toBe('NO_COMPACT_HEADROOM');
    expect(useStatsStore.getState().simulationCount).toBe(simBefore);
    expect(useStatsStore.getState().recycledCount).toBe(0);

    controller.dispose();
  }, 60_000);

  it('reduces upright strip bridging under Matter physics settlement', () => {
    const world = new MatterPhysicsWorld();
    world.init(TEST_BOUNDS);
    for (let i = 0; i < 22; i += 1) {
      world.spawnReleasedFragment({
        jobId: 'tip-test',
        fragment: {
          id: `tip-test:strip:${String(i)}`,
          textureId: 'tip-test',
          uv: [i / 22, 0, (i + 1) / 22, 1],
          width: 9,
          height: 92,
          materialId: 'plain_paper',
          seed: i,
        },
        x: 160 + i * 8.5,
        y: 26,
        width: 9,
        height: 92,
        angleRad: (i % 2 === 0 ? 1 : -1) * 0.25,
        vx: (i - 11) * 6,
        vy: 75,
        angularVelocity: (i % 2 === 0 ? 1 : -1) * 1.4,
        curlAmp: 4,
        swayFreq: 6,
        phase: i * 0.7,
        residualCurl: 2.2,
        flipPhase: 0.1,
        flipVel: 1.5,
      });
    }

    for (let step = 0; step < 260; step += 1) {
      world.step(1000 / 60);
    }

    const quality = computePileQualityMetrics(world.getSnapshots(), TEST_BOUNDS);
    // Most long strips must tip sideways rather than freezing upright like wooden sticks
    expect(quality.uprightStripRatio).toBeLessThan(0.35);
    expect(quality.throatClearanceNorm).toBeGreaterThan(0.35);
    world.dispose();
  });

  it('synthesizes M8.1 shake & compact procedural ASMR samples within manifest & budget', () => {
    const ids = [
      'shake_01',
      'shake_02',
      'compact_motor',
      'compact_press',
      'compact_release',
    ] as const;
    const manifestIds = new Set(manifestJson.assets.map((a) => a.id));
    let totalPcmBytes = 0;

    for (const desc of SOUND_ASSET_CATALOG) {
      const pcm = synthesizeAssetSamples(desc.id, 44100);
      totalPcmBytes += pcm.byteLength;
    }
    expect(totalPcmBytes).toBeLessThanOrEqual(16 * 1024 * 1024);

    for (const id of ids) {
      expect(manifestIds.has(id)).toBe(true);
      const samples = synthesizeAssetSamples(id, 44100);
      let sq = 0;
      let peak = 0;
      for (const s of samples) {
        sq += s * s;
        peak = Math.max(peak, Math.abs(s));
      }
      const rms = Math.sqrt(sq / Math.max(1, samples.length));
      expect(rms).toBeGreaterThan(0.01);
      expect(peak).toBeLessThanOrEqual(0.65);
    }
  });
});
