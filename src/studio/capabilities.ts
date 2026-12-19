import type { QualityTier } from './types';

export interface DeviceCapabilities {
  isCoarsePointer: boolean;
  prefersReducedMotion: boolean;
  devicePixelRatio: number;
  recommendedQuality: QualityTier;
}

export function detectDeviceCapabilities(): DeviceCapabilities {
  if (typeof window === 'undefined') {
    return {
      isCoarsePointer: false,
      prefersReducedMotion: false,
      devicePixelRatio: 1,
      recommendedQuality: 'standard',
    };
  }

  const isCoarsePointer =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false;
  const prefersReducedMotion =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));

  const recommendedQuality: QualityTier = isCoarsePointer ? 'standard' : 'high';

  return {
    isCoarsePointer,
    prefersReducedMotion,
    devicePixelRatio: dpr,
    recommendedQuality,
  };
}
