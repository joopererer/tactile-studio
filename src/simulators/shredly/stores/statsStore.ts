import { create } from 'zustand';
import type { AppStats } from '../domain/types';

const STATS_STORAGE_KEY = 'tactile-studio.shredly.stats.v1';

function loadStats(): AppStats {
  const defaults: AppStats = {
    recycledCount: 0,
    recycledBytes: 0,
    simulationCount: 0,
  };
  if (typeof window === 'undefined' || !('localStorage' in window)) {
    return defaults;
  }
  try {
    const raw = window.localStorage.getItem(STATS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return defaults;
    const obj = parsed as Partial<AppStats>;
    return {
      recycledCount:
        typeof obj.recycledCount === 'number' && obj.recycledCount >= 0
          ? obj.recycledCount
          : 0,
      recycledBytes:
        typeof obj.recycledBytes === 'number' && obj.recycledBytes >= 0
          ? obj.recycledBytes
          : 0,
      simulationCount:
        typeof obj.simulationCount === 'number' && obj.simulationCount >= 0
          ? obj.simulationCount
          : 0,
    };
  } catch {
    return defaults;
  }
}

function saveStats(stats: AppStats): void {
  if (typeof window === 'undefined' || !('localStorage' in window)) {
    return;
  }
  try {
    window.localStorage.setItem(STATS_STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // Ignore storage failures
  }
}

interface StatsState extends AppStats {
  incrementSimulation: () => void;
  incrementRealRecycled: (bytes: number) => void;
  applyBackendStats: (stats: AppStats) => void;
  resetStats: () => void;
}

export const useStatsStore = create<StatsState>((set) => ({
  ...loadStats(),

  incrementSimulation: () => {
    set((state) => {
      const next: AppStats = {
        recycledCount: state.recycledCount,
        recycledBytes: state.recycledBytes,
        simulationCount: state.simulationCount + 1,
      };
      saveStats(next);
      return { simulationCount: next.simulationCount };
    });
  },

  incrementRealRecycled: (bytes) => {
    set((state) => {
      const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
      const next: AppStats = {
        recycledCount: state.recycledCount + 1,
        recycledBytes: state.recycledBytes + safeBytes,
        simulationCount: state.simulationCount,
      };
      saveStats(next);
      return {
        recycledCount: next.recycledCount,
        recycledBytes: next.recycledBytes,
      };
    });
  },

  applyBackendStats: (stats) => {
    const clean: AppStats = {
      recycledCount: Math.max(0, stats.recycledCount),
      recycledBytes: Math.max(0, stats.recycledBytes),
      simulationCount: Math.max(0, stats.simulationCount),
    };
    saveStats(clean);
    set(clean);
  },

  resetStats: () => {
    const empty: AppStats = {
      recycledCount: 0,
      recycledBytes: 0,
      simulationCount: 0,
    };
    saveStats(empty);
    set(empty);
  },
}));
