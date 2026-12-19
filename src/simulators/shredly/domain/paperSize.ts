/**
 * Virtual physical paper sizing system anchored to a 220 mm effective shredder throat.
 * Default maximum paper specification is A4 (210 × 297 mm), NOT B5.
 *
 * All calculations preserve the image's exact original aspect ratio — zero stretching,
 * zero cropping, and 100% invariant to viewport resize, DPR, or screen rotation.
 */

export const MACHINE_THROAT_WIDTH_MM = 220;
export const PAPER_SCALE_MIN_PERCENT = 60;
export const PAPER_SCALE_MAX_PERCENT = 100;
export const PAPER_SCALE_STEP_PERCENT = 5;
export const DEFAULT_PAPER_SCALE_PERCENT = 85;

export function sanitizePaperScalePercent(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    const snapped = Math.round(val / PAPER_SCALE_STEP_PERCENT) * PAPER_SCALE_STEP_PERCENT;
    return Math.min(PAPER_SCALE_MAX_PERCENT, Math.max(PAPER_SCALE_MIN_PERCENT, snapped));
  }
  return DEFAULT_PAPER_SCALE_PERCENT;
}

export type PaperSizePresetId = 'auto' | 'a4' | 'b5' | 'a5' | 'a6' | 'photo_4x6';

export interface PaperSizePresetSpec {
  id: PaperSizePresetId;
  /** Short-side physical dimension in millimeters (portrait width) */
  widthMm: number;
  /** Long-side physical dimension in millimeters (portrait height) */
  heightMm: number;
  label: {
    'zh-CN': string;
    en: string;
  };
  dimLabel: string;
}

export const PAPER_SIZE_PRESETS: Readonly<Record<PaperSizePresetId, PaperSizePresetSpec>> = {
  auto: {
    id: 'auto',
    widthMm: 210,
    heightMm: 297,
    label: { 'zh-CN': '自动 (A4 上限)', en: 'Auto (max A4)' },
    dimLabel: '≤ 210×297 mm',
  },
  a4: {
    id: 'a4',
    widthMm: 210,
    heightMm: 297,
    label: { 'zh-CN': 'A4 标准纸', en: 'A4 Standard' },
    dimLabel: '210×297 mm',
  },
  b5: {
    id: 'b5',
    widthMm: 176,
    heightMm: 250,
    label: { 'zh-CN': 'ISO B5', en: 'ISO B5' },
    dimLabel: '176×250 mm',
  },
  a5: {
    id: 'a5',
    widthMm: 148,
    heightMm: 210,
    label: { 'zh-CN': 'A5 半开', en: 'A5 Note' },
    dimLabel: '148×210 mm',
  },
  a6: {
    id: 'a6',
    widthMm: 105,
    heightMm: 148,
    label: { 'zh-CN': 'A6 便签', en: 'A6 Card' },
    dimLabel: '105×148 mm',
  },
  photo_4x6: {
    id: 'photo_4x6',
    widthMm: 101.6,
    heightMm: 152.4,
    label: { 'zh-CN': '4×6" 照片', en: '4×6" Photo' },
    dimLabel: '101.6×152.4 mm',
  },
};

export const PAPER_SIZE_ORDER: readonly PaperSizePresetId[] = [
  'auto',
  'a4',
  'b5',
  'a5',
  'a6',
  'photo_4x6',
];

export interface VirtualPaperDimensionsMm {
  presetId: PaperSizePresetId;
  scalePercent: number;
  widthMm: number;
  heightMm: number;
  orientation: 'portrait' | 'landscape' | 'square';
  areaMm2: number;
  /** Fraction of the 220 mm machine throat width [0..1] */
  throatWidthRatio: number;
  /** Original pixel aspect ratio preserved (texW / texH) */
  aspectRatio: number;
}

/**
 * Resolves the virtual physical dimensions (mm) for an image under the chosen
 * paper size preset and optional scale percentage [60..100].
 *
 * Guarantees:
 * 1. Exact original aspect ratio preserved (widthMm / heightMm === imgW / imgH).
 * 2. widthMm <= min(presetEnvelopeWidth, MACHINE_THROAT_WIDTH_MM) * (scalePercent / 100).
 * 3. 100% reproduces W1.1d dimensions identically.
 * 4. Independent of viewport size, DPR, or screen orientation.
 */
export function resolveVirtualPaperDimensionsMm(
  imageWidthPx: number,
  imageHeightPx: number,
  presetId: PaperSizePresetId = 'auto',
  scalePercent: number = 100,
): VirtualPaperDimensionsMm {
  const safeW = Math.max(1, imageWidthPx);
  const safeH = Math.max(1, imageHeightPx);
  const aspectRatio = safeW / safeH;
  const spec = PAPER_SIZE_PRESETS[presetId];
  const safeScalePct = sanitizePaperScalePercent(scalePercent);
  const scaleFactor = safeScalePct / 100;

  const orientation: VirtualPaperDimensionsMm['orientation'] =
    Math.abs(safeW - safeH) <= Math.max(safeW, safeH) * 0.02
      ? 'square'
      : safeW > safeH
        ? 'landscape'
        : 'portrait';

  // Orient the target envelope to match the image orientation when it still fits
  // inside the 220 mm throat; otherwise clamp width to the throat limit.
  const envelopeW =
    orientation === 'landscape'
      ? Math.min(MACHINE_THROAT_WIDTH_MM, spec.heightMm)
      : Math.min(MACHINE_THROAT_WIDTH_MM, spec.widthMm);
  const envelopeH =
    orientation === 'landscape' ? spec.widthMm : spec.heightMm;

  // Apply uniform proportional scaling after fitting inside the preset envelope.
  const fitScale = Math.min(envelopeW / safeW, envelopeH / safeH) * scaleFactor;
  const widthMm = safeW * fitScale;
  const heightMm = safeH * fitScale;

  return {
    presetId,
    scalePercent: safeScalePct,
    widthMm: Number(widthMm.toFixed(2)),
    heightMm: Number(heightMm.toFixed(2)),
    orientation,
    areaMm2: Number((widthMm * heightMm).toFixed(1)),
    throatWidthRatio: Math.min(1, Math.max(0.05, widthMm / MACHINE_THROAT_WIDTH_MM)),
    aspectRatio,
  };
}

/**
 * Converts virtual millimeter sheet dimensions into CSS pixels anchored to a
 * machine container whose inner slot width corresponds to 220 mm.
 *
 * By default, width is strictly anchored to slotWidthPx * (widthMm / 220) and
 * is NEVER shrunk to fit a short feed-stage height — tall portrait sheets
 * naturally extend upward past the top crop edge of the entry neck just like a
 * real desktop shredder.
 *
 * Only pass `maxFeedHeightPx` for explicit thumbnail / contain previews.
 */
export function mapPaperMmToScenePx(
  dims: VirtualPaperDimensionsMm,
  slotWidthPx: number,
  maxFeedHeightPx?: number,
): {
  widthPx: number;
  heightPx: number;
  pxPerMm: number;
} {
  const safeSlotW = Math.max(48, slotWidthPx);
  const pxPerMm = safeSlotW / MACHINE_THROAT_WIDTH_MM;
  let widthPx = dims.widthMm * pxPerMm;
  let heightPx = dims.heightMm * pxPerMm;

  if (maxFeedHeightPx && maxFeedHeightPx > 24 && heightPx > maxFeedHeightPx) {
    const capScale = maxFeedHeightPx / heightPx;
    widthPx *= capScale;
    heightPx *= capScale;
  }

  return {
    widthPx: Math.max(12, widthPx),
    heightPx: Math.max(12, heightPx),
    pxPerMm,
  };
}

/**
 * Computes relative volume weight compared to a standard A4 sheet (210 × 297 mm).
 * Used by bin capacity estimation so shredding A6 / 4×6" fills noticeably less
 * virtual bin volume than shredding A4.
 */
export function getRelativeAreaToA4(dims: VirtualPaperDimensionsMm): number {
  const a4AreaMm2 = 210 * 297;
  return Math.max(0.08, Math.min(1.15, dims.areaMm2 / a4AreaMm2));
}
