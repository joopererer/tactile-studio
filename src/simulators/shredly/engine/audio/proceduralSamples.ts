import { createSeededRng } from '../geometry/slicer';

export type SoundAssetId =
  | 'sensor_click'
  | 'motor_start'
  | 'motor_loop'
  | 'motor_stop'
  | 'grip_01'
  | 'grip_02'
  | 'grip_03'
  | 'cut_01'
  | 'cut_02'
  | 'cut_03'
  | 'cut_04'
  | 'cut_05'
  | 'rustle_01'
  | 'rustle_02'
  | 'rustle_03'
  | 'rustle_04'
  | 'release'
  | 'impact_01'
  | 'impact_02'
  | 'impact_03'
  | 'impact_04'
  | 'bin_empty'
  | 'undo'
  | 'shake_01'
  | 'shake_02'
  | 'compact_motor'
  | 'compact_press'
  | 'compact_release';

export interface SoundAssetDescriptor {
  id: SoundAssetId;
  category: 'motor' | 'paper' | 'impact' | 'ui';
  durationSec: number;
  seed: number;
  loop?: boolean;
}

export const SOUND_ASSET_CATALOG: readonly SoundAssetDescriptor[] = [
  { id: 'sensor_click', category: 'ui', durationSec: 0.06, seed: 1001 },
  { id: 'motor_start', category: 'motor', durationSec: 0.32, seed: 2001 },
  { id: 'motor_loop', category: 'motor', durationSec: 1.2, seed: 2002, loop: true },
  { id: 'motor_stop', category: 'motor', durationSec: 0.34, seed: 2003 },
  { id: 'grip_01', category: 'paper', durationSec: 0.11, seed: 3001 },
  { id: 'grip_02', category: 'paper', durationSec: 0.12, seed: 3002 },
  { id: 'grip_03', category: 'paper', durationSec: 0.11, seed: 3003 },
  { id: 'cut_01', category: 'paper', durationSec: 0.18, seed: 4001 },
  { id: 'cut_02', category: 'paper', durationSec: 0.19, seed: 4002 },
  { id: 'cut_03', category: 'paper', durationSec: 0.17, seed: 4003 },
  { id: 'cut_04', category: 'paper', durationSec: 0.2, seed: 4004 },
  { id: 'cut_05', category: 'paper', durationSec: 0.18, seed: 4005 },
  { id: 'rustle_01', category: 'paper', durationSec: 0.36, seed: 5001 },
  { id: 'rustle_02', category: 'paper', durationSec: 0.38, seed: 5002 },
  { id: 'rustle_03', category: 'paper', durationSec: 0.35, seed: 5003 },
  { id: 'rustle_04', category: 'paper', durationSec: 0.4, seed: 5004 },
  { id: 'release', category: 'paper', durationSec: 0.18, seed: 6001 },
  { id: 'impact_01', category: 'impact', durationSec: 0.1, seed: 7001 },
  { id: 'impact_02', category: 'impact', durationSec: 0.11, seed: 7002 },
  { id: 'impact_03', category: 'impact', durationSec: 0.09, seed: 7003 },
  { id: 'impact_04', category: 'impact', durationSec: 0.12, seed: 7004 },
  { id: 'bin_empty', category: 'impact', durationSec: 0.68, seed: 8001 },
  { id: 'undo', category: 'ui', durationSec: 0.24, seed: 9001 },
  { id: 'shake_01', category: 'paper', durationSec: 0.36, seed: 8101 },
  { id: 'shake_02', category: 'paper', durationSec: 0.34, seed: 8102 },
  { id: 'compact_motor', category: 'motor', durationSec: 0.56, seed: 8201 },
  { id: 'compact_press', category: 'paper', durationSec: 0.42, seed: 8202 },
  { id: 'compact_release', category: 'ui', durationSec: 0.22, seed: 8203 },
];

export interface MinimalAudioBuffer {
  readonly sampleRate: number;
  readonly length: number;
  readonly numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

export interface AudioBufferCreator {
  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): MinimalAudioBuffer;
}

/**
 * Generates deterministic, realistic small-appliance mechanical & dry-paper PCM
 * samples into Float32Arrays. Used as original synthetic placeholder audio
 * (explicitly distinct from recorded audio in assets/sounds/manifest.json).
 */
export function synthesizeAssetSamples(
  assetId: SoundAssetId,
  sampleRate: number,
): Float32Array {
  const desc = SOUND_ASSET_CATALOG.find((item) => item.id === assetId);
  if (!desc) {
    return new Float32Array(Math.max(1, Math.round(sampleRate * 0.05)));
  }

  const length = Math.max(64, Math.round(sampleRate * desc.durationSec));
  const out = new Float32Array(length);
  const rng = createSeededRng(desc.seed);

  if (assetId === 'sensor_click') {
    fillSensorClick(out, sampleRate, rng);
  } else if (assetId === 'motor_start') {
    fillMotorStart(out, sampleRate, rng);
  } else if (assetId === 'motor_loop') {
    fillMotorLoop(out, sampleRate, rng);
  } else if (assetId === 'motor_stop') {
    fillMotorStop(out, sampleRate, rng);
  } else if (assetId.startsWith('grip_')) {
    fillGrip(out, sampleRate, rng, desc.seed);
  } else if (assetId.startsWith('cut_')) {
    fillPaperCut(out, sampleRate, rng, desc.seed);
  } else if (assetId.startsWith('rustle_')) {
    fillPaperRustle(out, sampleRate, rng, desc.seed);
  } else if (assetId === 'release') {
    fillReleaseSnap(out, sampleRate, rng);
  } else if (assetId.startsWith('impact_')) {
    fillPaperImpact(out, sampleRate, rng, desc.seed);
  } else if (assetId === 'bin_empty') {
    fillBinEmpty(out, sampleRate, rng);
  } else if (assetId === 'undo') {
    fillUndoDetent(out, sampleRate, rng);
  } else if (assetId.startsWith('shake_')) {
    fillBinShake(out, sampleRate, rng, desc.seed);
  } else if (assetId === 'compact_motor') {
    fillCompactMotor(out, sampleRate, rng);
  } else if (assetId === 'compact_press') {
    fillCompactPress(out, sampleRate, rng);
  } else if (assetId === 'compact_release') {
    fillCompactRelease(out, sampleRate, rng);
  }

  normalizeWithHeadroom(out, 0.62);
  return out;
}

export function createProceduralAudioBuffer(
  creator: AudioBufferCreator,
  assetId: SoundAssetId,
  sampleRate: number,
): MinimalAudioBuffer {
  const mono = synthesizeAssetSamples(assetId, sampleRate);
  const buffer = creator.createBuffer(1, mono.length, sampleRate);
  buffer.getChannelData(0).set(mono);
  return buffer;
}

function softClip(x: number): number {
  return Math.tanh(x * 1.35);
}

function normalizeWithHeadroom(buf: Float32Array, targetPeak: number): void {
  let maxAbs = 0;
  for (let i = 0; i < buf.length; i += 1) {
    const v = Math.abs(buf[i] ?? 0);
    if (v > maxAbs) maxAbs = v;
  }
  if (maxAbs > targetPeak && maxAbs > 0) {
    const scale = targetPeak / maxAbs;
    for (let i = 0; i < buf.length; i += 1) {
      buf[i] = (buf[i] ?? 0) * scale;
    }
  }
}

/** One-pole lowpass + highpass bandpass helper on seeded noise */
function createBandNoiseState() {
  let lp = 0;
  let hp = 0;
  let prevIn = 0;
  return (
    white: number,
    lowCutoffHz: number,
    highCutoffHz: number,
    sr: number,
  ): number => {
    const dt = 1 / sr;
    const rcHp = 1 / (2 * Math.PI * Math.max(20, lowCutoffHz));
    const alphaHp = rcHp / (rcHp + dt);
    hp = alphaHp * (hp + white - prevIn);
    prevIn = white;

    const rcLp = 1 / (2 * Math.PI * Math.max(100, highCutoffHz));
    const alphaLp = dt / (rcLp + dt);
    lp += alphaLp * (hp - lp);
    return lp;
  };
}

function fillSensorClick(
  out: Float32Array,
  sr: number,
  rng: () => number,
): void {
  const band = createBandNoiseState();
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    const env = Math.exp(-t * 95) * Math.min(1, t / 0.0015);
    const mechBody = Math.sin(2 * Math.PI * (340 - t * 900) * t) * 0.55;
    const microSwitch = band(rng() * 2 - 1, 900, 3200, sr) * 0.85;
    out[i] = (mechBody + microSwitch) * env;
  }
}

function fillMotorStart(
  out: Float32Array,
  sr: number,
  rng: () => number,
): void {
  const band = createBandNoiseState();
  let phase = 0;
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    const norm = i / out.length;
    const env = Math.min(1, t / 0.03) * (0.4 + 0.6 * Math.sin((norm * Math.PI) / 2));
    // Match end frequency (116 Hz) seamlessly to motor_loop
    const freq = 64 + 52 * (1 - Math.exp(-norm * 4.2));
    phase += (2 * Math.PI * freq) / sr;
    const harmonics =
      Math.sin(phase) * 0.55 +
      Math.sin(phase * 2) * 0.28 +
      Math.sin(phase * 3) * 0.14;
    const brush = band(rng() * 2 - 1, 120, 620, sr) * 0.35;
    out[i] = softClip(harmonics + brush) * env * 0.72;
  }
}

function fillMotorLoop(
  out: Float32Array,
  sr: number,
  rng: () => number,
): void {
  const n = out.length;
  const durationSec = n / sr;
  const overlap = Math.min(Math.floor(sr * 0.06), Math.floor(n / 4));
  const raw = new Float32Array(n + overlap);
  const band = createBandNoiseState();

  // Integer number of fundamental cycles across loop duration for zero phase jump
  const cycles = Math.max(1, Math.round(116 * durationSec));
  const baseFreq = cycles / durationSec;

  for (let i = 0; i < raw.length; i += 1) {
    const t = i / sr;
    const w = 2 * Math.PI * baseFreq * t;
    const gearHum =
      Math.sin(w * 0.5) * 0.25 +
      Math.sin(w) * 0.52 +
      Math.sin(w * 2) * 0.26 +
      Math.sin(w * 3) * 0.13 +
      Math.sin(w * 6) * 0.04;
    // Slight rotor wobble (2 cycles per loop)
    const wobble = 1 + 0.06 * Math.sin((2 * Math.PI * 2 * t) / durationSec);
    const brush = band(rng() * 2 - 1, 140, 680, sr) * 0.34;
    raw[i] = softClip(gearHum * wobble + brush) * 0.7;
  }

  // Equal-power crossfade overlap at loop seam for click-free repetition
  for (let i = 0; i < n; i += 1) {
    if (i < overlap) {
      const fadeIn = Math.sin((i / overlap) * (Math.PI * 0.5));
      const fadeOut = Math.cos((i / overlap) * (Math.PI * 0.5));
      out[i] = (raw[i] ?? 0) * fadeIn + (raw[n + i] ?? 0) * fadeOut;
    } else {
      out[i] = raw[i] ?? 0;
    }
  }
}

function fillMotorStop(
  out: Float32Array,
  sr: number,
  rng: () => number,
): void {
  const band = createBandNoiseState();
  let phase = 0;
  for (let i = 0; i < out.length; i += 1) {
    const norm = i / out.length;
    const t = i / sr;
    const env = Math.pow(1 - norm, 1.65) * Math.min(1, t / 0.01);
    const freq = 116 * (1 - 0.65 * norm);
    phase += (2 * Math.PI * freq) / sr;
    const hum =
      Math.sin(phase) * 0.52 +
      Math.sin(phase * 2) * 0.22 +
      Math.sin(phase * 3) * 0.08;
    const brush = band(rng() * 2 - 1, 90, 460, sr) * 0.28;
    out[i] = softClip(hum + brush) * env * 0.68;
  }
}

function fillGrip(
  out: Float32Array,
  sr: number,
  rng: () => number,
  seed: number,
): void {
  const band = createBandNoiseState();
  const pitchShift = 0.92 + ((seed % 7) / 7) * 0.16;
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    const norm = i / out.length;
    const env = Math.min(1, t / 0.004) * Math.exp(-norm * 5.2);
    const rollerThud = Math.sin(2 * Math.PI * 165 * pitchShift * t) * Math.exp(-t * 45) * 0.55;
    const paperPinch = band(rng() * 2 - 1, 950, 2900 * pitchShift, sr) * 0.95;
    out[i] = (rollerThud + paperPinch) * env;
  }
}

function fillPaperCut(
  out: Float32Array,
  sr: number,
  rng: () => number,
  seed: number,
): void {
  const bandFiber = createBandNoiseState();
  const bandBody = createBandNoiseState();
  const variant = seed % 5;
  const centerLo = 1350 + variant * 140;
  const centerHi = 3600 + variant * 240;

  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    const norm = i / out.length;
    const env = Math.min(1, t / 0.008) * Math.sin(Math.PI * norm);
    // Micro-burst grain simulates individual paper fibers shearing across cutter teeth
    const grain = 0.55 + 0.45 * Math.max(0, Math.sin(2 * Math.PI * (34 + variant * 4) * t));
    const white = rng() * 2 - 1;
    const fiber = bandFiber(white, centerLo, centerHi, sr) * 1.15;
    const shearBody = bandBody(white, 420, 1100, sr) * 0.45;
    out[i] = (fiber * grain + shearBody) * env;
  }
}

function fillPaperRustle(
  out: Float32Array,
  sr: number,
  rng: () => number,
  seed: number,
): void {
  const band = createBandNoiseState();
  const variant = seed % 4;
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    const norm = i / out.length;
    const env = Math.sin(Math.PI * norm) * (0.72 + 0.28 * Math.sin(2 * Math.PI * (7 + variant) * t));
    const white = rng() * 2 - 1;
    out[i] = band(white, 750 + variant * 90, 2600 + variant * 180, sr) * env * 0.9;
  }
}

function fillReleaseSnap(
  out: Float32Array,
  sr: number,
  rng: () => number,
): void {
  const band = createBandNoiseState();
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    const norm = i / out.length;
    const env = Math.min(1, t / 0.003) * Math.pow(1 - norm, 1.8);
    const flap = Math.sin(2 * Math.PI * (520 - 300 * norm) * t) * Math.exp(-t * 28) * 0.45;
    const whip = band(rng() * 2 - 1, 1400, 4200, sr) * 0.9;
    out[i] = (flap + whip) * env;
  }
}

function fillPaperImpact(
  out: Float32Array,
  sr: number,
  rng: () => number,
  seed: number,
): void {
  const band = createBandNoiseState();
  const variant = seed % 4;
  const tapFreq = 420 + variant * 65;
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    const norm = i / out.length;
    const env = Math.min(1, t / 0.002) * Math.exp(-norm * 6.5);
    const acrylicTap = Math.sin(2 * Math.PI * tapFreq * t) * Math.exp(-t * 75) * 0.32;
    const dryTouch = band(rng() * 2 - 1, 1100, 3300, sr) * 0.82;
    out[i] = (acrylicTap + dryTouch) * env;
  }
}

function fillBinEmpty(
  out: Float32Array,
  sr: number,
  rng: () => number,
): void {
  const bandSlide = createBandNoiseState();
  const bandTap = createBandNoiseState();
  // Staggered sliding bursts as strips tumble out
  const burstTimes = [0.04, 0.14, 0.25, 0.38, 0.51];
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    const norm = i / out.length;
    const globalEnv = Math.sin(Math.PI * Math.min(1, norm * 1.05));
    let burstEnv = 0.25;
    for (const bt of burstTimes) {
      const dt = t - bt;
      if (dt >= 0 && dt < 0.16) {
        burstEnv += Math.sin((dt / 0.16) * Math.PI) * 0.65;
      }
    }
    const white = rng() * 2 - 1;
    const slide = bandSlide(white, 680, 2500, sr) * 0.78;
    const rattle = bandTap(white, 280, 950, sr) * 0.42;
    out[i] = (slide + rattle) * burstEnv * globalEnv;
  }
}

function fillUndoDetent(
  out: Float32Array,
  sr: number,
  rng: () => number,
): void {
  const band = createBandNoiseState();
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    const norm = i / out.length;
    const env = Math.min(1, t / 0.005) * Math.pow(1 - norm, 2.0);
    // Double mechanical detent click (reverse latch)
    const detent2 = t > 0.085 && t < 0.14 ? Math.exp(-(t - 0.085) * 70) * 0.7 : 0;
    const tone = Math.sin(2 * Math.PI * (260 - 90 * norm) * t) * 0.38;
    const click = band(rng() * 2 - 1, 700, 2100, sr) * (0.45 + detent2);
    out[i] = (tone + click) * env;
  }
}

function fillBinShake(
  out: Float32Array,
  sr: number,
  rng: () => number,
  seed: number,
): void {
  const bandPaper = createBandNoiseState();
  const bandBox = createBandNoiseState();
  const pulseCount = seed % 2 === 0 ? 3 : 4;
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    const norm = i / out.length;
    const env = Math.sin(Math.PI * Math.min(1, norm)) * Math.min(1, t / 0.012);
    const pulse = 0.35 + 0.65 * Math.abs(Math.sin(Math.PI * pulseCount * norm));
    const white = rng() * 2 - 1;
    const rustle = bandPaper(white, 820, 3100, sr) * 0.95;
    const boxThud =
      Math.sin(2 * Math.PI * 138 * t) *
        Math.max(0, Math.sin(Math.PI * pulseCount * norm)) *
        0.24 +
      bandBox(white, 210, 620, sr) * 0.36;
    out[i] = softClip((rustle + boxThud) * pulse) * env * 0.78;
  }
}

function fillCompactMotor(
  out: Float32Array,
  sr: number,
  rng: () => number,
): void {
  const band = createBandNoiseState();
  let phase = 0;
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    const norm = i / out.length;
    const env = Math.min(1, t / 0.035) * Math.min(1, (1 - norm) / 0.08);
    // Low-torque linear screw actuator (drops pitch gently as resistance increases)
    const freq = 92 - 16 * norm;
    phase += (2 * Math.PI * freq) / sr;
    const gear =
      Math.sin(phase) * 0.52 +
      Math.sin(phase * 2) * 0.24 +
      Math.sin(phase * 3) * 0.1;
    const brush = band(rng() * 2 - 1, 140, 560, sr) * 0.28;
    out[i] = softClip(gear + brush) * env * 0.62;
  }
}

function fillCompactPress(
  out: Float32Array,
  sr: number,
  rng: () => number,
): void {
  const bandFiber = createBandNoiseState();
  const bandDeep = createBandNoiseState();
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    const norm = i / out.length;
    const env = Math.sin(Math.PI * norm) * Math.min(1, t / 0.015);
    // Dry compressed paper crunch micro-bursts
    const crinkle =
      0.42 +
      0.58 * Math.pow(Math.max(0, Math.sin(2 * Math.PI * 19 * t + Math.sin(t * 9) * 1.4)), 2);
    const white = rng() * 2 - 1;
    const fiber = bandFiber(white, 1050, 3600, sr) * 0.92;
    const body = bandDeep(white, 240, 720, sr) * 0.42;
    out[i] = softClip((fiber * crinkle + body) * env) * 0.78;
  }
}

function fillCompactRelease(
  out: Float32Array,
  sr: number,
  rng: () => number,
): void {
  const band = createBandNoiseState();
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    const norm = i / out.length;
    const env = Math.min(1, t / 0.004) * Math.pow(1 - norm, 1.7);
    const latch = Math.sin(2 * Math.PI * (310 + 110 * norm) * t) * Math.exp(-t * 28) * 0.42;
    const spring = band(rng() * 2 - 1, 680, 2200, sr) * 0.64;
    out[i] = softClip(latch + spring) * env * 0.72;
  }
}
