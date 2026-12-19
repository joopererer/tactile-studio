import { describe, expect, it } from 'vitest';
import { getFlexSegmentsForQuality } from '../shared/quality/qualityPreset';
import { computeCardPilePose } from '../simulators/shredly/domain/cardPileLayout';
import {
  getRelativeAreaToA4,
  MACHINE_THROAT_WIDTH_MM,
  mapPaperMmToScenePx,
  resolveVirtualPaperDimensionsMm,
} from '../simulators/shredly/domain/paperSize';
import {
  deriveStripFlexParamsP1,
  evaluateP1Centerline,
} from '../simulators/shredly/engine/rendering/flexibleStripP1';
import { computeUnifiedSheetMetrics } from '../simulators/shredly/engine/rendering/shredderRenderer';

describe('W1.1b Virtual Paper Size System (220 mm throat, max default A4)', () => {
  it('caps Auto at A4 (210×297 mm, NOT B5) and preserves exact aspect ratio', () => {
    const a4Portrait = resolveVirtualPaperDimensionsMm(2100, 2970, 'auto');
    expect(a4Portrait.widthMm).toBeCloseTo(210, 1);
    expect(a4Portrait.heightMm).toBeCloseTo(297, 1);
    expect(a4Portrait.orientation).toBe('portrait');

    const b5Portrait = resolveVirtualPaperDimensionsMm(1760, 2500, 'b5');
    expect(b5Portrait.widthMm).toBeCloseTo(176, 1);
    expect(b5Portrait.heightMm).toBeCloseTo(250, 1);

    const a5 = resolveVirtualPaperDimensionsMm(1480, 2100, 'a5');
    expect(a5.widthMm).toBeCloseTo(148, 1);
    expect(a5.heightMm).toBeCloseTo(210, 1);

    const a6 = resolveVirtualPaperDimensionsMm(1050, 1480, 'a6');
    expect(a6.widthMm).toBeCloseTo(105, 1);
    expect(a6.heightMm).toBeCloseTo(148, 1);

    const photo4x6Landscape = resolveVirtualPaperDimensionsMm(1800, 1200, 'photo_4x6');
    expect(photo4x6Landscape.widthMm).toBeCloseTo(152.4, 1);
    expect(photo4x6Landscape.heightMm).toBeCloseTo(101.6, 1);
    expect(photo4x6Landscape.orientation).toBe('landscape');

    // Relative volume scales physically: A4 > B5 > A5 > A6
    expect(getRelativeAreaToA4(a4Portrait)).toBeGreaterThan(getRelativeAreaToA4(b5Portrait));
    expect(getRelativeAreaToA4(b5Portrait)).toBeGreaterThan(getRelativeAreaToA4(a5));
    expect(getRelativeAreaToA4(a5)).toBeGreaterThan(getRelativeAreaToA4(a6));
  });

  it('keeps physical mm dimensions invariant across viewport resize & DPR and handles extreme ratios', () => {
    const cases: Array<[string, number, number]> = [
      ['landscape', 1600, 1000],
      ['portrait', 1000, 1600],
      ['square', 1000, 1000],
      ['panorama', 2400, 600],
      ['long-screenshot', 400, 2200],
    ];

    for (const [, w, h] of cases) {
      const dims = resolveVirtualPaperDimensionsMm(w, h, 'auto');
      expect(dims.widthMm).toBeLessThanOrEqual(MACHINE_THROAT_WIDTH_MM + 0.01);
      expect(dims.widthMm / dims.heightMm).toBeCloseTo(w / h, 2);

      // Mapping at different slot widths preserves exact aspect ratio
      const desktopPx = mapPaperMmToScenePx(dims, 580);
      const mobilePx = mapPaperMmToScenePx(dims, 340);
      expect(desktopPx.widthPx / desktopPx.heightPx).toBeCloseTo(w / h, 2);
      expect(mobilePx.widthPx / mobilePx.heightPx).toBeCloseTo(w / h, 2);
    }
  });

  it('maintains feed/bin aspect ratio and width parity under virtual presets', () => {
    const m = computeUnifiedSheetMetrics({
      feedWidth: 620,
      feedHeight: 224,
      binWidth: 620,
      binHeight: 320,
      texWidth: 1600,
      texHeight: 1000,
      paperSizePreset: 'a6',
    });
    expect(m.drawW / m.drawH).toBeCloseTo(1.6, 2);
    expect(m.sheetW / m.sheetH).toBeCloseTo(1.6, 2);
    expect(m.sheetW).toBeCloseTo(m.drawW, 1);
  });
});

describe('W1.1b Card Pile Original Aspect Ratio Invariance', () => {
  it('preserves exact original aspect ratio across extreme image shapes (no forced square/crop)', () => {
    const stageAspect = 1.85;
    const shapes: Array<[string, number, number]> = [
      ['landscape', 1600, 900],
      ['portrait', 900, 1600],
      ['square', 1000, 1000],
      ['panorama', 2400, 600],
      ['ultra-tall-screenshot', 420, 2100],
    ];

    for (const [id, w, h] of shapes) {
      const pose = computeCardPilePose(id, 0, 4, w, h, stageAspect, false);
      const renderedAspect = (pose.widthNorm * stageAspect) / pose.heightNorm;
      expect(renderedAspect).toBeCloseTo(w / h, 2);
    }
  });
});

describe('W1.1b P1 Flexible Paper Model & Quality Preset Segment Scaling', () => {
  it('scales centerline segments dynamically across lite/standard/high presets', () => {
    expect(getFlexSegmentsForQuality('lite')).toBe(6);
    expect(getFlexSegmentsForQuality('standard')).toBe(8);
    expect(getFlexSegmentsForQuality('high')).toBe(10);
  });

  it('pins upper roller edge when attached and differentiates thermal vs photo curl', () => {
    const thermal = deriveStripFlexParamsP1(5050, 'thermal_paper', 120);
    const photo = deriveStripFlexParamsP1(5050, 'photo_paper', 120);
    expect(thermal.baseArchPx).toBeGreaterThan(photo.baseArchPx);

    const attached = evaluateP1Centerline({
      stripH: 120,
      speed: 2.2,
      timeSec: 1.5,
      phase: 0.4,
      swayFreq: 3.1,
      flipAngle: 0.5,
      isSleeping: false,
      isAttachedToRollers: true,
      reducedMotion: false,
      flex: thermal,
      segments: 10,
    });
    expect(attached.samples[0]?.x).toBe(0);
    expect(attached.samples[0]?.twistRad).toBe(0);

    const free = evaluateP1Centerline({
      stripH: 120,
      speed: 0,
      timeSec: 3.0,
      phase: 0.4,
      swayFreq: 3.1,
      flipAngle: 0.2,
      isSleeping: true,
      isAttachedToRollers: false,
      reducedMotion: false,
      flex: thermal,
      segments: 10,
    });
    expect(free.maxDeviationPx).toBeGreaterThan(4);
  });
});
