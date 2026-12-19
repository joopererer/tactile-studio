import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PAPER_SCALE_PERCENT,
  resolveVirtualPaperDimensionsMm,
  sanitizePaperScalePercent,
} from '../simulators/shredly/domain/paperSize';
import { DeterministicStripSlicer } from '../simulators/shredly/engine/geometry/slicer';
import { computeUnifiedSheetMetrics } from '../simulators/shredly/engine/rendering/shredderRenderer';

describe('W1.1e paperScalePercent (60-100%, default 85%)', () => {
  const slicer = new DeterministicStripSlicer();

  it('sanitizes and snaps scale percent to [60..100] step 5 with default 85', () => {
    expect(DEFAULT_PAPER_SCALE_PERCENT).toBe(85);
    expect(sanitizePaperScalePercent(undefined)).toBe(85);
    expect(sanitizePaperScalePercent(null)).toBe(85);
    expect(sanitizePaperScalePercent(40)).toBe(60);
    expect(sanitizePaperScalePercent(120)).toBe(100);
    expect(sanitizePaperScalePercent(83)).toBe(85);
    expect(sanitizePaperScalePercent(72)).toBe(70);
    expect(sanitizePaperScalePercent(100)).toBe(100);
  });

  it('computes exact mm dimensions for 60 / 75 / 85 / 100% and preserves aspect ratio', () => {
    const a4_100 = resolveVirtualPaperDimensionsMm(2100, 2970, 'a4', 100);
    expect(a4_100.widthMm).toBeCloseTo(210, 2);
    expect(a4_100.heightMm).toBeCloseTo(297, 2);

    const a4_85 = resolveVirtualPaperDimensionsMm(2100, 2970, 'a4', 85);
    expect(a4_85.widthMm).toBeCloseTo(178.5, 2);
    expect(a4_85.heightMm).toBeCloseTo(252.45, 2);
    expect(a4_85.widthMm / a4_85.heightMm).toBeCloseTo(210 / 297, 3);

    const a4_75 = resolveVirtualPaperDimensionsMm(2100, 2970, 'a4', 75);
    expect(a4_75.widthMm).toBeCloseTo(157.5, 2);
    expect(a4_75.heightMm).toBeCloseTo(222.75, 2);

    const a4_60 = resolveVirtualPaperDimensionsMm(2100, 2970, 'a4', 60);
    expect(a4_60.widthMm).toBeCloseTo(126, 2);
    expect(a4_60.heightMm).toBeCloseTo(178.2, 2);

    const b5_85 = resolveVirtualPaperDimensionsMm(1760, 2500, 'b5', 85);
    expect(b5_85.widthMm).toBeCloseTo(149.6, 2);
    expect(b5_85.heightMm).toBeCloseTo(212.5, 2);

    const a6_85 = resolveVirtualPaperDimensionsMm(1050, 1480, 'a6', 85);
    expect(a6_85.widthMm).toBeCloseTo(89.25, 2);
    expect(a6_85.heightMm).toBeCloseTo(125.8, 2);
  });

  it('produces exact strip counts and remainder widths for A4 85% (18/30/45) and 100% (21/35/53)', () => {
    const cases: Array<{
      pct: number;
      widthMm: number;
      stripMm: 10 | 6 | 4;
      expectedCount: number;
      expectedLastMm: number;
    }> = [
      { pct: 100, widthMm: 210, stripMm: 10, expectedCount: 21, expectedLastMm: 10 },
      { pct: 100, widthMm: 210, stripMm: 6, expectedCount: 35, expectedLastMm: 6 },
      { pct: 100, widthMm: 210, stripMm: 4, expectedCount: 53, expectedLastMm: 2 },
      { pct: 85, widthMm: 178.5, stripMm: 10, expectedCount: 18, expectedLastMm: 8.5 },
      { pct: 85, widthMm: 178.5, stripMm: 6, expectedCount: 30, expectedLastMm: 4.5 },
      { pct: 85, widthMm: 178.5, stripMm: 4, expectedCount: 45, expectedLastMm: 2.5 },
    ];

    for (const c of cases) {
      const plan = slicer.createPlan({
        jobId: `a4-${String(c.pct)}-${String(c.stripMm)}`,
        textureId: 't',
        imageWidth: 2100,
        imageHeight: 2970,
        materialId: 'plain_paper',
        cutMode: 'strip',
        stripWidthMm: c.stripMm,
        virtualWidthMm: c.widthMm,
        seed: 7,
      });

      expect(plan.stripCount).toBe(c.expectedCount);
      const sumU = plan.fragments.reduce((acc, f) => acc + (f.uv[2] - f.uv[0]), 0);
      expect(sumU).toBeCloseTo(1, 5);
      const last = plan.fragments[plan.fragments.length - 1];
      const lastMm = ((last?.uv[2] ?? 0) - (last?.uv[0] ?? 0)) * c.widthMm;
      expect(lastMm).toBeCloseTo(c.expectedLastMm, 2);
    }
  });

  it('keeps feed-to-bin width parity and matches 85% / 100% scale ratio in scene metrics', () => {
    const m100 = computeUnifiedSheetMetrics({
      feedWidth: 658,
      feedHeight: 184,
      binWidth: 658,
      binHeight: 383,
      texWidth: 2100,
      texHeight: 2970,
      paperSizePreset: 'a4',
      paperScalePercent: 100,
    });
    const m85 = computeUnifiedSheetMetrics({
      feedWidth: 658,
      feedHeight: 184,
      binWidth: 658,
      binHeight: 383,
      texWidth: 2100,
      texHeight: 2970,
      paperSizePreset: 'a4',
      paperScalePercent: 85,
    });

    expect(m85.drawW / m100.drawW).toBeCloseTo(0.85, 3);
    expect(m85.drawH / m100.drawH).toBeCloseTo(0.85, 3);
    expect(m85.sheetW).toBeCloseTo(m85.drawW, 3);
    expect(m85.sheetH).toBeCloseTo(m85.drawH, 3);
  });
});
