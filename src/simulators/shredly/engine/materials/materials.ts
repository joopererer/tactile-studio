import type { MaterialId } from '../../domain/types';

export interface MaterialAudioParams {
  pitchBias: number;
  filterCutoffHz: number;
  cutGainScale: number;
  rustleGainScale: number;
  impactGainScale: number;
  crispness: number;
}

export interface MaterialProfile {
  id: MaterialId;
  density: number;
  friction: number;
  frictionAir: number;
  restitution: number;
  stiffness: number;
  loftFactor: number;
  maxCompactionRatio: number;
  curlAmplitudePx: [number, number];
  residualCurlPx: number;
  creaseIntensity: number;
  glossiness: number;
  edgeThicknessPx: number;
  sleepAfterCalmSteps: number;
  backFaceColor: string;
  backingTint: string | null;
  availableInM0: boolean;
  audio: MaterialAudioParams;
}

/**
 * Centralized artistic simulation material presets (not physical engineering constants).
 * Tuning covers physics proxy damping, visual sheen/fold/backing, and Web Audio synthesis bias.
 */
export const MATERIAL_PROFILES: Readonly<Record<MaterialId, MaterialProfile>> = {
  plain_paper: {
    id: 'plain_paper',
    density: 0.001,
    friction: 0.45,
    frictionAir: 0.035,
    restitution: 0.08,
    stiffness: 1.0,
    loftFactor: 1.0,
    maxCompactionRatio: 0.28,
    curlAmplitudePx: [2.2, 6.2],
    residualCurlPx: 1.7,
    creaseIntensity: 0.12,
    glossiness: 0.04,
    edgeThicknessPx: 1.1,
    sleepAfterCalmSteps: 48,
    backFaceColor: '#e2d9c8',
    backingTint: '#faf7f0',
    availableInM0: true,
    audio: {
      pitchBias: 1.0,
      filterCutoffHz: 2800,
      cutGainScale: 1.0,
      rustleGainScale: 1.0,
      impactGainScale: 1.0,
      crispness: 0.5,
    },
  },
  photo_paper: {
    id: 'photo_paper',
    density: 0.0025,
    friction: 0.3,
    frictionAir: 0.02,
    restitution: 0.14,
    stiffness: 0.48,
    loftFactor: 1.2,
    maxCompactionRatio: 0.16,
    curlAmplitudePx: [0.9, 2.6],
    residualCurlPx: 0.75,
    creaseIntensity: 0.06,
    glossiness: 0.36,
    edgeThicknessPx: 1.45,
    sleepAfterCalmSteps: 48,
    backFaceColor: '#f3f1ec',
    backingTint: '#ffffff',
    availableInM0: false,
    audio: {
      pitchBias: 1.14,
      filterCutoffHz: 3900,
      cutGainScale: 1.15,
      rustleGainScale: 0.78,
      impactGainScale: 1.18,
      crispness: 0.86,
    },
  },
  thermal_paper: {
    id: 'thermal_paper',
    density: 0.0008,
    friction: 0.35,
    frictionAir: 0.055,
    restitution: 0.05,
    stiffness: 1.42,
    loftFactor: 0.74,
    maxCompactionRatio: 0.34,
    curlAmplitudePx: [4.2, 9.2],
    residualCurlPx: 3.1,
    creaseIntensity: 0.22,
    glossiness: 0.14,
    edgeThicknessPx: 0.85,
    sleepAfterCalmSteps: 48,
    backFaceColor: '#e8e4dc',
    backingTint: '#f5f2eb',
    availableInM0: false,
    audio: {
      pitchBias: 1.18,
      filterCutoffHz: 4200,
      cutGainScale: 0.8,
      rustleGainScale: 1.28,
      impactGainScale: 0.72,
      crispness: 0.65,
    },
  },
  kraft_paper: {
    id: 'kraft_paper',
    density: 0.002,
    friction: 0.55,
    frictionAir: 0.025,
    restitution: 0.08,
    stiffness: 0.68,
    loftFactor: 1.28,
    maxCompactionRatio: 0.2,
    curlAmplitudePx: [1.5, 4.0],
    residualCurlPx: 1.4,
    creaseIntensity: 0.18,
    glossiness: 0.02,
    edgeThicknessPx: 1.65,
    sleepAfterCalmSteps: 48,
    backFaceColor: '#c9b293',
    backingTint: '#dcc6a8',
    availableInM0: false,
    audio: {
      pitchBias: 0.84,
      filterCutoffHz: 1850,
      cutGainScale: 1.24,
      rustleGainScale: 1.15,
      impactGainScale: 1.22,
      crispness: 0.32,
    },
  },
  film: {
    id: 'film',
    density: 0.0012,
    friction: 0.15,
    frictionAir: 0.044,
    restitution: 0.26,
    stiffness: 1.26,
    loftFactor: 0.88,
    maxCompactionRatio: 0.24,
    curlAmplitudePx: [2.4, 5.4],
    residualCurlPx: 1.35,
    creaseIntensity: 0.25,
    glossiness: 0.44,
    edgeThicknessPx: 0.78,
    sleepAfterCalmSteps: 48,
    backFaceColor: '#dce6ec',
    // Translucent sheet preserves transparent PNG alpha without opaque white backing
    backingTint: null,
    availableInM0: false,
    audio: {
      pitchBias: 1.26,
      filterCutoffHz: 4800,
      cutGainScale: 0.88,
      rustleGainScale: 1.34,
      impactGainScale: 0.94,
      crispness: 0.92,
    },
  },
};
