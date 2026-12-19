import { create } from 'zustand';
import {
  DEFAULT_PAPER_SCALE_PERCENT,
  sanitizePaperScalePercent,
} from '../domain/paperSize';
import type {
  AppSettings,
  CutMode,
  JobMode,
  Language,
  MaterialPreference,
  PaperSizePreset,
  StripWidthMm,
} from '../domain/types';

const SETTINGS_STORAGE_KEY = 'tactile-studio.shredly.settings.v1';

const VALID_MATERIALS: ReadonlySet<string> = new Set([
  'plain_paper',
  'photo_paper',
  'thermal_paper',
  'kraft_paper',
  'film',
  'auto',
]);

const VALID_CUT_MODES: ReadonlySet<string> = new Set(['strip', 'cross', 'micro']);
const VALID_STRIP_WIDTHS: ReadonlySet<number> = new Set([10, 6, 4, 2]);
const VALID_PAPER_SIZES: ReadonlySet<string> = new Set([
  'auto',
  'a4',
  'b5',
  'a5',
  'a6',
  'photo_4x6',
]);

function sanitizeStripWidthMm(val: unknown): StripWidthMm {
  if (typeof val === 'number' && VALID_STRIP_WIDTHS.has(val)) {
    return val as StripWidthMm;
  }
  // New installs / reset default to 4 mm Standard strip; legacy 10 mm is preserved without silent overwrite
  return 4;
}

function sanitizePaperSize(val: unknown): PaperSizePreset {
  if (typeof val === 'string' && VALID_PAPER_SIZES.has(val)) {
    return val as PaperSizePreset;
  }
  return 'auto';
}

function sanitizeMaterial(val: unknown): MaterialPreference {
  if (val === 'plastic_film') return 'film';
  if (typeof val === 'string' && VALID_MATERIALS.has(val)) {
    return val as MaterialPreference;
  }
  return 'plain_paper';
}

function sanitizeCutMode(val: unknown): CutMode {
  if (typeof val === 'string' && VALID_CUT_MODES.has(val)) {
    return val as CutMode;
  }
  return 'strip';
}

function detectSystemReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function createDefaultSettings(): AppSettings {
  return {
    schemaVersion: 1,
    mode: 'simulation',
    volume: 0.5,
    muted: false,
    speed: 1,
    reducedMotion: detectSystemReducedMotion(),
    material: 'plain_paper',
    cutMode: 'strip',
    stripWidthMm: 4,
    paperSize: 'auto',
    paperScalePercent: DEFAULT_PAPER_SCALE_PERCENT,
    alwaysOnTop: false,
    language: 'zh-CN',
  };
}

function sanitizeSettingsCandidate(raw: unknown): AppSettings {
  const defaults = createDefaultSettings();
  if (typeof raw !== 'object' || raw === null) return defaults;
  const candidate = raw as Record<string, unknown>;
  if (candidate.schemaVersion !== 1) return defaults;

  // Never auto-restore trash mode across restarts per DEVELOPMENT.md §11
  return {
    schemaVersion: 1,
    mode: 'simulation',
    volume:
      typeof candidate.volume === 'number' &&
      Number.isFinite(candidate.volume) &&
      candidate.volume >= 0 &&
      candidate.volume <= 1
        ? candidate.volume
        : defaults.volume,
    muted: typeof candidate.muted === 'boolean' ? candidate.muted : defaults.muted,
    speed:
      typeof candidate.speed === 'number' &&
      Number.isFinite(candidate.speed) &&
      candidate.speed >= 0.75 &&
      candidate.speed <= 1.5
        ? candidate.speed
        : defaults.speed,
    reducedMotion:
      typeof candidate.reducedMotion === 'boolean'
        ? candidate.reducedMotion
        : defaults.reducedMotion,
    material: sanitizeMaterial(candidate.material),
    cutMode: sanitizeCutMode(candidate.cutMode),
    stripWidthMm: sanitizeStripWidthMm(candidate.stripWidthMm),
    paperSize: sanitizePaperSize(candidate.paperSize),
    paperScalePercent: sanitizePaperScalePercent(candidate.paperScalePercent),
    alwaysOnTop:
      typeof candidate.alwaysOnTop === 'boolean'
        ? candidate.alwaysOnTop
        : defaults.alwaysOnTop,
    language: candidate.language === 'en' ? 'en' : 'zh-CN',
  };
}

function loadInitialSettings(): AppSettings {
  const defaults = createDefaultSettings();
  if (typeof window === 'undefined' || !('localStorage' in window)) {
    return defaults;
  }
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    return sanitizeSettingsCandidate(parsed);
  } catch {
    return defaults;
  }
}

function persistSettings(settings: AppSettings): void {
  if (typeof window === 'undefined' || !('localStorage' in window)) {
    return;
  }
  try {
    // Always persist mode as 'simulation' so restart never auto-authorizes trash mode
    const safeToSave: AppSettings = { ...settings, mode: 'simulation' };
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(safeToSave));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

interface SettingsState extends AppSettings {
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  setMuted: (muted: boolean) => void;
  setSpeed: (speed: number) => void;
  setReducedMotion: (reducedMotion: boolean) => void;
  setAlwaysOnTop: (alwaysOnTop: boolean) => void;
  setLanguage: (language: Language) => void;
  setMode: (mode: JobMode, trashModeSupported?: boolean) => void;
  setMaterial: (material: MaterialPreference) => void;
  setCutMode: (cutMode: CutMode) => void;
  setStripWidthMm: (stripWidthMm: StripWidthMm) => void;
  setPaperSize: (paperSize: PaperSizePreset) => void;
  setPaperScalePercent: (paperScalePercent: number) => void;
  hydrateFromBackend: (remote: Partial<AppSettings> | null | undefined) => void;
  resetDefaults: () => void;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  ...loadInitialSettings(),

  setVolume: (volume) => {
    const clamped = Math.min(1, Math.max(0, volume));
    set((state) => {
      const next = { ...state, volume: clamped, muted: clamped === 0 ? true : false };
      persistSettings(next);
      return { volume: next.volume, muted: next.muted };
    });
  },

  toggleMute: () => {
    const nextMuted = !get().muted;
    set((state) => {
      const next = { ...state, muted: nextMuted };
      persistSettings(next);
      return { muted: nextMuted };
    });
  },

  setMuted: (muted) => {
    set((state) => {
      const next = { ...state, muted };
      persistSettings(next);
      return { muted };
    });
  },

  setSpeed: (speed) => {
    const clamped = Math.min(1.5, Math.max(0.75, speed));
    set((state) => {
      const next = { ...state, speed: clamped };
      persistSettings(next);
      return { speed: clamped };
    });
  },

  setReducedMotion: (reducedMotion) => {
    set((state) => {
      const next = { ...state, reducedMotion };
      persistSettings(next);
      return { reducedMotion };
    });
  },

  setAlwaysOnTop: (alwaysOnTop) => {
    set((state) => {
      const next = { ...state, alwaysOnTop };
      persistSettings(next);
      return { alwaysOnTop };
    });
  },

  setLanguage: (language) => {
    set((state) => {
      const next = { ...state, language };
      persistSettings(next);
      return { language };
    });
  },

  setMode: (mode, trashModeSupported = false) => {
    // Only allow session-local 'trash' if backend capabilities explicitly support it.
    // Never persisted across restarts.
    if (mode === 'trash' && trashModeSupported) {
      set({ mode: 'trash' });
    } else {
      set({ mode: 'simulation' });
    }
  },

  setMaterial: (material) => {
    const clean = sanitizeMaterial(material);
    set((state) => {
      const next: AppSettings = {
        schemaVersion: state.schemaVersion,
        mode: state.mode,
        volume: state.volume,
        muted: state.muted,
        speed: state.speed,
        reducedMotion: state.reducedMotion,
        material: clean,
        cutMode: state.cutMode ?? 'strip',
        alwaysOnTop: state.alwaysOnTop,
        language: state.language,
      };
      persistSettings(next);
      return { material: clean };
    });
  },

  setCutMode: (cutMode) => {
    const clean = sanitizeCutMode(cutMode);
    set((state) => {
      const next: AppSettings = {
        schemaVersion: state.schemaVersion,
        mode: state.mode,
        volume: state.volume,
        muted: state.muted,
        speed: state.speed,
        reducedMotion: state.reducedMotion,
        material: state.material,
        cutMode: clean,
        stripWidthMm: state.stripWidthMm ?? 4,
        paperSize: state.paperSize ?? 'auto',
        paperScalePercent: state.paperScalePercent ?? DEFAULT_PAPER_SCALE_PERCENT,
        alwaysOnTop: state.alwaysOnTop,
        language: state.language,
      };
      persistSettings(next);
      return { cutMode: clean };
    });
  },

  setStripWidthMm: (stripWidthMm) => {
    const clean = sanitizeStripWidthMm(stripWidthMm);
    set((state) => {
      const next: AppSettings = {
        schemaVersion: state.schemaVersion,
        mode: state.mode,
        volume: state.volume,
        muted: state.muted,
        speed: state.speed,
        reducedMotion: state.reducedMotion,
        material: state.material,
        cutMode: state.cutMode ?? 'strip',
        stripWidthMm: clean,
        paperSize: state.paperSize ?? 'auto',
        paperScalePercent: state.paperScalePercent ?? DEFAULT_PAPER_SCALE_PERCENT,
        alwaysOnTop: state.alwaysOnTop,
        language: state.language,
      };
      persistSettings(next);
      return { stripWidthMm: clean };
    });
  },

  setPaperSize: (paperSize) => {
    const clean = sanitizePaperSize(paperSize);
    set((state) => {
      const next: AppSettings = {
        schemaVersion: state.schemaVersion,
        mode: state.mode,
        volume: state.volume,
        muted: state.muted,
        speed: state.speed,
        reducedMotion: state.reducedMotion,
        material: state.material,
        cutMode: state.cutMode ?? 'strip',
        stripWidthMm: state.stripWidthMm ?? 4,
        paperSize: clean,
        paperScalePercent: state.paperScalePercent ?? DEFAULT_PAPER_SCALE_PERCENT,
        alwaysOnTop: state.alwaysOnTop,
        language: state.language,
      };
      persistSettings(next);
      return { paperSize: clean };
    });
  },

  setPaperScalePercent: (paperScalePercent) => {
    const clean = sanitizePaperScalePercent(paperScalePercent);
    set((state) => {
      const next: AppSettings = {
        schemaVersion: state.schemaVersion,
        mode: state.mode,
        volume: state.volume,
        muted: state.muted,
        speed: state.speed,
        reducedMotion: state.reducedMotion,
        material: state.material,
        cutMode: state.cutMode ?? 'strip',
        stripWidthMm: state.stripWidthMm ?? 4,
        paperSize: state.paperSize ?? 'auto',
        paperScalePercent: clean,
        alwaysOnTop: state.alwaysOnTop,
        language: state.language,
      };
      persistSettings(next);
      return { paperScalePercent: clean };
    });
  },

  hydrateFromBackend: (remote) => {
    const clean = sanitizeSettingsCandidate(remote);
    persistSettings(clean);
    set(clean);
  },

  resetDefaults: () => {
    const defaults = createDefaultSettings();
    persistSettings(defaults);
    set(defaults);
  },
}));
