import { describe, expect, it, vi } from 'vitest';
import { AudioVoicePool } from '../simulators/shredly/engine/audio/voicePool';

function makeMockSource() {
  const stopSpy = vi.fn();
  const source = {
    onended: null as (() => void) | null,
    stop: stopSpy,
    disconnect: vi.fn(),
  } as unknown as AudioBufferSourceNode;
  return { source, stopSpy };
}

function makeMockGain() {
  return {
    context: { currentTime: 0 },
    gain: {
      value: 1,
      setValueAtTime: vi.fn(),
      cancelScheduledValues: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
    },
    disconnect: vi.fn(),
  } as unknown as GainNode;
}

describe('W2.6 deterministic audio voice lifecycle', () => {
  it('releases finite one-shot bin_empty voice naturally via onended without truncation', () => {
    const pool = new AudioVoicePool(16);
    const { source, stopSpy } = makeMockSource();
    const gainNode = makeMockGain();

    const handle = pool.allocate({
      jobId: 'ui-empty-bin',
      bus: 'impact',
      priority: 3,
      startedAtSec: 0,
      source,
      gainNode,
    });

    expect(handle).not.toBeNull();
    // While bin_empty swoosh tail plays naturally, activeVoices MUST be 1
    expect(pool.getTelemetry().activeVoices).toBe(1);
    expect(stopSpy).not.toHaveBeenCalled();

    // When the buffer finishes naturally, onended releases the voice to exact 0
    if (source.onended) {
      source.onended(new Event('ended'));
    }
    expect(pool.getTelemetry().activeVoices).toBe(0);
    expect(stopSpy).not.toHaveBeenCalled();
  });

  it('cleans up remaining active voices deterministically on stopAll (simulator exit)', () => {
    const pool = new AudioVoicePool(16);
    const { source } = makeMockSource();
    const gainNode = makeMockGain();

    pool.allocate({
      jobId: 'job-exit',
      bus: 'motor',
      priority: 2,
      startedAtSec: 0,
      source,
      gainNode,
    });

    expect(pool.getTelemetry().activeVoices).toBe(1);
    pool.stopAll(0.02);
    // Simulate Web Audio completing the 20ms fade-out and firing onended
    if (source.onended) {
      source.onended(new Event('ended'));
    }
    expect(pool.getTelemetry().activeVoices).toBe(0);
  });
});
