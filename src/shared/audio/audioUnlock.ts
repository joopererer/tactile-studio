export type AudioUnlockStatus = 'idle' | 'unlocked' | 'blocked';

export interface UnlockableAudio {
  unlocked: boolean;
  unlock(): Promise<void>;
  getTelemetry?(): {
    unlocked?: boolean;
    contextState?: string;
    blockedReason?: string | null;
  };
}

/**
 * Triggers Web Audio unlock synchronously within a user gesture and returns
 * the resulting truthful status based on actual AudioContext state.
 */
export async function attemptAudioUnlock(
  audio: UnlockableAudio,
): Promise<AudioUnlockStatus> {
  try {
    await audio.unlock();
    const telemetry = audio.getTelemetry?.();
    if (audio.unlocked || telemetry?.unlocked || telemetry?.contextState === 'running') {
      return 'unlocked';
    }
    return 'blocked';
  } catch {
    return 'blocked';
  }
}
