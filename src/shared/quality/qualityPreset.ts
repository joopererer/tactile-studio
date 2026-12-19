import type { QualityTier } from '../../studio/types';

export interface QualityPresetSpec {
  id: QualityTier;
  dprCap: number;
  /** Number of flexible centerline segments for P1 paper strips */
  flexSegments: number;
  reduceChassisShake: boolean;
  label: {
    'zh-CN': string;
    en: string;
  };
  note: {
    'zh-CN': string;
    en: string;
  };
}

/**
 * W1.1b quality presets controlling Canvas DPR cap, P1 flexible strip
 * centerline resolution, and chassis micro-shake.
 */
export const QUALITY_PRESETS: Readonly<Record<QualityTier, QualityPresetSpec>> = {
  lite: {
    id: 'lite',
    dprCap: 1,
    flexSegments: 6,
    reduceChassisShake: true,
    label: { 'zh-CN': '轻量', en: 'Lite' },
    note: { 'zh-CN': 'DPR ≤ 1 · 6 段柔性', en: 'DPR ≤ 1 · 6 segs' },
  },
  standard: {
    id: 'standard',
    dprCap: 1.5,
    flexSegments: 8,
    reduceChassisShake: false,
    label: { 'zh-CN': '标准', en: 'Standard' },
    note: { 'zh-CN': 'DPR ≤ 1.5 · 8 段柔性', en: 'DPR ≤ 1.5 · 8 segs' },
  },
  high: {
    id: 'high',
    dprCap: 2,
    flexSegments: 10,
    reduceChassisShake: false,
    label: { 'zh-CN': '高拟真', en: 'High' },
    note: { 'zh-CN': 'DPR ≤ 2 · 10 段柔性', en: 'DPR ≤ 2 · 10 segs' },
  },
};

export function getDprCapForQuality(tier: QualityTier): number {
  return QUALITY_PRESETS[tier].dprCap;
}

export function getFlexSegmentsForQuality(tier: QualityTier): number {
  return QUALITY_PRESETS[tier].flexSegments;
}
