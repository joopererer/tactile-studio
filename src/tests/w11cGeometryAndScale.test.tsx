import { describe, expect, it } from 'vitest';
import {
  MACHINE_THROAT_WIDTH_MM,
  mapPaperMmToScenePx,
  resolveVirtualPaperDimensionsMm,
} from '../simulators/shredly/domain/paperSize';
import { computeUnifiedSheetMetrics } from '../simulators/shredly/engine/rendering/shredderRenderer';

describe('W1.1c virtual paper sizing & slot-width parity', () => {
  it('resolves exact mm dimensions under 220 mm throat for A4, 9:16, 1:4, and landscape', () => {
    const a4 = resolveVirtualPaperDimensionsMm(2100, 2970, 'a4');
    expect(a4.widthMm).toBeCloseTo(210, 1);
    expect(a4.heightMm).toBeCloseTo(297, 1);
    expect(a4.throatWidthRatio).toBeCloseTo(210 / MACHINE_THROAT_WIDTH_MM, 3); // ~95.5%

    const r916 = resolveVirtualPaperDimensionsMm(900, 1600, 'a4');
    expect(r916.widthMm).toBeCloseTo(167.06, 1);
    expect(r916.heightMm).toBeCloseTo(297, 1);
    expect(r916.throatWidthRatio).toBeCloseTo(167.06 / 220, 3);

    const r14 = resolveVirtualPaperDimensionsMm(300, 1200, 'a4');
    expect(r14.widthMm).toBeCloseTo(74.25, 1);
    expect(r14.heightMm).toBeCloseTo(297, 1);
    expect(r14.throatWidthRatio).toBeCloseTo(74.25 / 220, 3);

    const land169 = resolveVirtualPaperDimensionsMm(1600, 900, 'a4');
    expect(land169.orientation).toBe('landscape');
    expect(land169.widthMm).toBeLessThanOrEqual(MACHINE_THROAT_WIDTH_MM);
    expect(land169.widthMm).toBeCloseTo(220, 1);
    expect(land169.heightMm).toBeCloseTo(123.75, 1);

    const photo = resolveVirtualPaperDimensionsMm(1200, 1800, 'photo_4x6');
    expect(photo.widthMm).toBeCloseTo(101.6, 1);
    expect(photo.heightMm).toBeCloseTo(152.4, 1);
  });

  it('never shrinks A4 portrait width due to short feed-stage height', () => {
    const slotFeedW = 660;
    const binW = 660;
    const binSidePad = Math.min(20, Math.max(6, binW * 0.032));
    const effectiveSlotW = binW - binSidePad * 2;

    const desktopMetrics = computeUnifiedSheetMetrics({
      feedWidth: slotFeedW,
      feedHeight: 184, // shorter than full A4 height (~876px)!
      binWidth: binW,
      binHeight: 360,
      texWidth: 2100,
      texHeight: 2970,
      paperSizePreset: 'a4',
    });

    const mobileMetrics = computeUnifiedSheetMetrics({
      feedWidth: 360,
      feedHeight: 112,
      binWidth: 360,
      binHeight: 220,
      texWidth: 2100,
      texHeight: 2970,
      paperSizePreset: 'a4',
    });

    // Desktop A4 sheet width must be ~95.5% of effective slot width (210/220)
    expect(desktopMetrics.drawW / effectiveSlotW).toBeCloseTo(210 / 220, 2);
    expect(desktopMetrics.sheetW).toBeCloseTo(desktopMetrics.drawW, 3);
    expect(desktopMetrics.sheetH).toBeCloseTo(desktopMetrics.drawH, 3);
    expect(desktopMetrics.drawW / desktopMetrics.drawH).toBeCloseTo(210 / 297, 3);

    // Mobile A4 sheet width must also be ~95.5% of mobile effective slot width
    const mobPad = Math.min(20, Math.max(6, 360 * 0.032));
    const mobSlotW = 360 - mobPad * 2;
    expect(mobileMetrics.drawW / mobSlotW).toBeCloseTo(210 / 220, 2);
    expect(mobileMetrics.sheetW).toBeCloseTo(mobileMetrics.drawW, 3);
  });

  it('keeps exact slot-width ratio via mapPaperMmToScenePx when maxFeedHeightPx is omitted', () => {
    const dims = resolveVirtualPaperDimensionsMm(2100, 2970, 'a4');
    const mapped = mapPaperMmToScenePx(dims, 500);
    expect(mapped.widthPx / 500).toBeCloseTo(210 / 220, 3);
    expect(mapped.heightPx / mapped.widthPx).toBeCloseTo(297 / 210, 3);
  });
});
