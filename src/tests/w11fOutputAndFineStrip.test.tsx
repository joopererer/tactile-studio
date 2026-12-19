import { describe, expect, it } from 'vitest';
import {
  MACHINE_THROAT_WIDTH_MM,
  resolveVirtualPaperDimensionsMm,
} from '../simulators/shredly/domain/paperSize';
import { DeterministicStripSlicer } from '../simulators/shredly/engine/geometry/slicer';
import {
  BIN_RESOURCE_LIMITS,
} from '../simulators/shredly/engine/physics/binCapacity';
import { MatterPhysicsWorld } from '../simulators/shredly/engine/physics/physicsWorld';
import {
  computeUnifiedSheetMetrics,
  M2ShredderRenderer,
} from '../simulators/shredly/engine/rendering/shredderRenderer';
import { createDefaultSettings, useSettingsStore } from '../simulators/shredly/stores/settingsStore';

describe('W1.1f P0 output geometry consistency across 100% / 85% / 60%', () => {
  it('keeps feed width, bin sheet width, and throat ratio 1:1 identical inside M2ShredderRenderer', () => {
    const renderer = new M2ShredderRenderer();
    renderer.resize(658, 383, 1);
    renderer.resizeFeed(658, 184, 1);
    renderer.setPaperSizePreset('a4');

    const slotPad = Math.min(20, Math.max(6, 658 * 0.032));
    const effectiveSlotW = 658 - slotPad * 2;

    for (const [pct, expectedRatio] of [
      [100, 210 / MACHINE_THROAT_WIDTH_MM], // 95.45%
      [85, 178.5 / MACHINE_THROAT_WIDTH_MM], // 81.14%
      [60, 126 / MACHINE_THROAT_WIDTH_MM], // 57.27%
    ] as const) {
      renderer.setPaperScalePercent(pct);
      const binSize = renderer.computeBinSheetSize(2100, 2970);
      const unified = computeUnifiedSheetMetrics({
        feedWidth: 658,
        feedHeight: 184,
        binWidth: 658,
        binHeight: 383,
        texWidth: 2100,
        texHeight: 2970,
        paperSizePreset: 'a4',
        paperScalePercent: pct,
      });

      expect(binSize.sheetW).toBeCloseTo(unified.drawW, 3);
      expect(binSize.sheetH).toBeCloseTo(unified.drawH, 3);
      expect(binSize.sheetW / effectiveSlotW).toBeCloseTo(expectedRatio, 3);
    }
    renderer.dispose();
  });
});

describe('W1.1f strip width presets 6 / 4 / 2 mm & narrow 0.5 mm tail handling', () => {
  const slicer = new DeterministicStripSlicer();

  it('produces exact A4 strip counts and remainder widths for 100% and 85%', () => {
    const cases: Array<{
      pct: number;
      stripMm: 6 | 4 | 2;
      expectedCount: number;
      expectedLastMm: number;
    }> = [
      { pct: 100, stripMm: 6, expectedCount: 35, expectedLastMm: 6 },
      { pct: 100, stripMm: 4, expectedCount: 53, expectedLastMm: 2 },
      { pct: 100, stripMm: 2, expectedCount: 105, expectedLastMm: 2 },
      { pct: 85, stripMm: 6, expectedCount: 30, expectedLastMm: 4.5 },
      { pct: 85, stripMm: 4, expectedCount: 45, expectedLastMm: 2.5 },
      { pct: 85, stripMm: 2, expectedCount: 90, expectedLastMm: 0.5 },
    ];

    for (const c of cases) {
      const dims = resolveVirtualPaperDimensionsMm(2100, 2970, 'a4', c.pct);
      const plan = slicer.createPlan({
        jobId: `w11f-${String(c.pct)}-${String(c.stripMm)}`,
        textureId: 'tex',
        imageWidth: 2100,
        imageHeight: 2970,
        materialId: 'plain_paper',
        cutMode: 'strip',
        stripWidthMm: c.stripMm,
        virtualWidthMm: dims.widthMm,
        seed: 101,
      });

      expect(plan.stripCount).toBe(c.expectedCount);
      expect(plan.rigidBodyCount).toBeLessThanOrEqual(BIN_RESOURCE_LIMITS.maxActiveBodies);
      const sumU = plan.fragments.reduce((acc, f) => acc + (f.uv[2] - f.uv[0]), 0);
      expect(sumU).toBeCloseTo(1, 5);
      const last = plan.fragments[plan.fragments.length - 1];
      const lastMm = ((last?.uv[2] ?? 0) - (last?.uv[0] ?? 0)) * dims.widthMm;
      expect(lastMm).toBeCloseTo(c.expectedLastMm, 2);
    }
  });

  it('spawns all 90 strips of A4 85% + 2 mm (including 0.5 mm tail) safely inside MatterPhysicsWorld', () => {
    const dims = resolveVirtualPaperDimensionsMm(2100, 2970, 'a4', 85);
    const plan = slicer.createPlan({
      jobId: 'fine-2mm-85',
      textureId: 'tex-2',
      imageWidth: 2100,
      imageHeight: 2970,
      materialId: 'plain_paper',
      cutMode: 'strip',
      stripWidthMm: 2,
      virtualWidthMm: dims.widthMm,
      seed: 9,
    });
    const world = new MatterPhysicsWorld();
    world.init({ width: 658, height: 383, binLeftX: 0, binRightX: 658, binTopY: 0, binBottomY: 353 });
    for (let i = 0; i < plan.fragments.length; i += 1) {
      const f = plan.fragments[i];
      if (!f) continue;
      world.spawnReleasedFragment({
        jobId: 'fine-2mm-85',
        fragment: f,
        x: 60 + i * 5.5,
        y: 8,
        width: Math.max(0.8, (f.uv[2] - f.uv[0]) * 500),
        height: 400,
        angleRad: 0,
        vx: 0,
        vy: 80,
        angularVelocity: 0,
        curlAmp: 3,
        swayFreq: 5,
        phase: i,
        residualCurl: 2,
        flipPhase: 0,
        flipVel: 0,
      });
    }
    for (let s = 0; s < 30; s += 1) world.step(16.66);
    const stats = world.getStats();
    expect(stats.totalBodies).toBe(90);
    expect(stats.escapedRecoveryCount).toBe(0);
    world.dispose();
  });

  it('defaults to 4 mm + 85% and preserves legacy 10 mm without silent overwrite', () => {
    const defaults = createDefaultSettings();
    expect(defaults.stripWidthMm).toBe(4);
    expect(defaults.paperScalePercent).toBe(85);

    useSettingsStore.getState().hydrateFromBackend({
      schemaVersion: 1,
      stripWidthMm: 10,
      paperScalePercent: 100,
    });
    expect(useSettingsStore.getState().stripWidthMm).toBe(10);
    expect(useSettingsStore.getState().paperScalePercent).toBe(100);
    useSettingsStore.getState().resetDefaults();
    expect(useSettingsStore.getState().stripWidthMm).toBe(4);
    expect(useSettingsStore.getState().paperScalePercent).toBe(85);
  });
});
