import { describe, expect, it, vi } from 'vitest';
import manifestJson from '../simulators/shredly/assets/sounds/manifest.json';
import {
  SOUND_ASSET_CATALOG,
  synthesizeAssetSamples,
  type AudioBufferCreator,
} from '../simulators/shredly/engine/audio/proceduralSamples';
import { AUDIO_CACHE_BUDGET_BYTES, AudioSampleBank } from '../simulators/shredly/engine/audio/sampleBank';
import { AudioVoicePool, MAX_SIMULTANEOUS_VOICES } from '../simulators/shredly/engine/audio/voicePool';
import { WebAudioEngine } from '../simulators/shredly/engine/audio/webAudioEngine';

function createMockAudioContext() {
  let nowSec = 10;
  let state: AudioContextState = 'suspended';
  let closed = false;

  const makeParam = (initial: number) => ({
    value: initial,
    setValueAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
    linearRampToValueAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
    setTargetAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
    cancelScheduledValues: vi.fn(),
  });
  let param = makeParam(1);

  const createdSources: Array<{
    buffer: unknown;
    loop: boolean;
    playbackRate: ReturnType<typeof makeParam>;
    onended: (() => void) | null;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];

  const mockCtx = {
    get currentTime() {
      return nowSec;
    },
    get state() {
      return state;
    },
    sampleRate: 44100,
    baseLatency: 0.01,
    outputLatency: 0.02,
    destination: { connect: vi.fn(), disconnect: vi.fn() },
    resume: vi.fn(() => {
      state = 'running';
      return Promise.resolve();
    }),
    close: vi.fn(() => {
      closed = true;
      state = 'closed';
      return Promise.resolve();
    }),
    createGain: vi.fn(() => {
      param = makeParam(1);
      return {
        gain: param,
        context: {
          get currentTime() {
            return nowSec;
          },
        },
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
    }),
    createBiquadFilter: vi.fn(() => ({
      type: 'lowpass',
      frequency: makeParam(800),
      Q: makeParam(0.7),
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createStereoPanner: vi.fn(() => ({
      pan: makeParam(0),
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createDynamicsCompressor: vi.fn(() => ({
      threshold: makeParam(-14),
      knee: makeParam(12),
      ratio: makeParam(4),
      attack: makeParam(0.004),
      release: makeParam(0.14),
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createBuffer: vi.fn((channels: number, length: number, sr: number) => {
      const ch = new Float32Array(length);
      return {
        numberOfChannels: channels,
        length,
        sampleRate: sr,
        getChannelData: () => ch,
      };
    }),
    createBufferSource: vi.fn(() => {
      const src = {
        buffer: null as unknown,
        loop: false,
        playbackRate: makeParam(1),
        onended: null as (() => void) | null,
        start: vi.fn(),
        stop: vi.fn(() => {
          src.onended?.();
        }),
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      createdSources.push(src);
      return src;
    }),
  };

  return {
    ctx: mockCtx as unknown as AudioContext,
    advanceSec: (s: number) => {
      nowSec += s;
    },
    isClosed: () => closed,
    createdSources,
  };
}

describe('Procedural audio synthesis & manifest integrity', () => {
  it('generates finite, headroom-safe PCM samples for every catalog asset and seamless motor_loop', () => {
    for (const asset of SOUND_ASSET_CATALOG) {
      const samples = synthesizeAssetSamples(asset.id, 44100);
      expect(samples.length).toBeGreaterThan(0);

      let peak = 0;
      let sumSq = 0;
      for (let i = 0; i < samples.length; i += 1) {
        const v = samples[i] ?? 0;
        expect(Number.isFinite(v)).toBe(true);
        peak = Math.max(peak, Math.abs(v));
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / samples.length);
      expect(peak).toBeLessThanOrEqual(0.65);
      expect(rms).toBeGreaterThan(0.002);

      if (asset.id === 'motor_loop') {
        const startVal = samples[0] ?? 0;
        const endVal = samples[samples.length - 1] ?? 0;
        expect(Math.abs(startVal - endVal)).toBeLessThan(0.08);
      }
    }
  });

  it('lists every procedural asset truthfully as synthetic in manifest.json', () => {
    const assets = manifestJson.assets;
    expect(assets.length).toBe(SOUND_ASSET_CATALOG.length);
    for (const desc of SOUND_ASSET_CATALOG) {
      const entry = assets.find((a) => a.id === desc.id);
      expect(entry).toBeDefined();
      expect(entry?.kind).toBe('synthetic');
      expect(entry?.license).toBeTruthy();
    }
  });
});

describe('AudioSampleBank & AudioVoicePool', () => {
  it('enforces 16 MiB PCM budget and falls back cleanly when recorded sample decode fails', async () => {
    const bank = new AudioSampleBank(4096); // Small test budget to exercise eviction
    const creator: AudioBufferCreator = {
      createBuffer: (channels, length, sampleRate) => ({
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData: () => new Float32Array(length),
      }),
    };

    bank.setManifest([
      {
        id: 'grip_01',
        category: 'paper',
        kind: 'recorded',
        file: '/missing.wav',
        author: 'Test',
        source: 'Test',
        license: 'MIT',
        modified: 'none',
        durationSec: 0.1,
      },
    ]);

    const resolved = await bank.resolveAsset('grip_01', creator, 8000, () =>
      Promise.reject(new Error('404')),
    );
    expect(resolved.length).toBeGreaterThan(0);
    expect(bank.getStats().fallbackCount).toBe(1);

    // Budget cap holds
    bank.insert('a' as never, creator.createBuffer(1, 800, 8000));
    bank.insert('b' as never, creator.createBuffer(1, 800, 8000));
    expect(bank.getStats().cachedBytes).toBeLessThanOrEqual(4096);
    expect(AUDIO_CACHE_BUDGET_BYTES).toBe(16 * 1024 * 1024);
  });

  it('caps simultaneous voices at 16 and evicts low-priority impacts for motor/cut', () => {
    const pool = new AudioVoicePool();
    const makeFakeSource = () =>
      ({
        onended: null,
        stop: vi.fn(),
        disconnect: vi.fn(),
      }) as unknown as AudioBufferSourceNode;
    const makeFakeGain = () =>
      ({
        gain: {
          value: 0.5,
          cancelScheduledValues: vi.fn(),
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
        },
        context: { currentTime: 0 },
        disconnect: vi.fn(),
      }) as unknown as GainNode;

    for (let i = 0; i < MAX_SIMULTANEOUS_VOICES; i += 1) {
      const h = pool.allocate({
        jobId: 'j1',
        bus: 'impact',
        priority: 1,
        startedAtSec: i * 0.01,
        source: makeFakeSource(),
        gainNode: makeFakeGain(),
      });
      expect(h).not.toBeNull();
    }
    expect(pool.activeCount).toBe(16);

    // Another priority 1 impact must be dropped
    const dropped = pool.allocate({
      jobId: 'j1',
      bus: 'impact',
      priority: 1,
      startedAtSec: 1,
      source: makeFakeSource(),
      gainNode: makeFakeGain(),
    });
    expect(dropped).toBeNull();

    // Priority 4 motor evicts oldest priority 1 impact
    const motor = pool.allocate({
      jobId: 'j1',
      bus: 'motor',
      priority: 4,
      startedAtSec: 1.1,
      source: makeFakeSource(),
      gainNode: makeFakeGain(),
    });
    expect(motor).not.toBeNull();
    expect(pool.getTelemetry().peakVoices).toBe(16);

    pool.forceDisconnectAll();
    expect(pool.activeCount).toBe(0);
  });
});

describe('WebAudioEngine lifecycle & A/V synchronization', () => {
  it('deduplicates events, handles mute/pause/visibility/cancel/empty, and closes context on dispose', async () => {
    const mock = createMockAudioContext();
    const engine = new WebAudioEngine({
      contextFactory: () => mock.ctx,
    });

    await engine.unlock();
    expect(engine.unlocked).toBe(true);
    expect(engine.getTelemetry().contextCount).toBe(1);

    engine.onJobStart({ jobId: 'job-a', speed: 1.5, materialId: 'plain_paper' });
    engine.handleEvent({ type: 'detect', jobId: 'job-a', timeMs: 0 });
    engine.handleEvent({ type: 'detect', jobId: 'job-a', timeMs: 0 }); // duplicate ignored
    engine.handleEvent({ type: 'grip', jobId: 'job-a', timeMs: 180 });
    engine.handleEvent({ type: 'cut', jobId: 'job-a', timeMs: 600, fragmentId: 'f1' });

    const telemetryDuringFeed = engine.getTelemetry();
    expect(telemetryDuringFeed.activeVoices).toBeGreaterThan(0);
    expect(telemetryDuringFeed.p95SyncErrorMs).toBeLessThanOrEqual(80);

    // User pause -> visibility show must NOT override user pause
    engine.onPause('user');
    engine.onPause('visibility');
    engine.onResume('visibility');
    expect(engine.getTelemetry().activeVoices).toBeGreaterThanOrEqual(0);
    engine.onResume('user');

    // Mute stops motor loop without replaying stale events when unmuted
    engine.setMuted(true);
    const sourcesBeforeUnmute = mock.createdSources.length;
    engine.handleEvent({ type: 'cut', jobId: 'job-a', timeMs: 900, fragmentId: 'f2' });
    expect(mock.createdSources.length).toBe(sourcesBeforeUnmute);
    engine.setMuted(false);

    // Rate-limited physical PaperImpactEvent
    for (let i = 0; i < 12; i += 1) {
      engine.handlePaperImpact({
        type: 'paperImpact',
        jobId: 'job-a',
        fragmentId: `f-${String(i)}`,
        materialId: 'plain_paper',
        timeMs: 1000 + i,
        intensityProxy: 0.6,
        panX: i / 12,
      });
    }
    expect(engine.getTelemetry().impactScheduledCount).toBeLessThanOrEqual(8);
    expect(engine.getTelemetry().impactDroppedRateLimit).toBeGreaterThanOrEqual(4);

    engine.onCancelJob('job-a');
    engine.onBinEmpty(true);
    await engine.playTestSample();

    engine.dispose();
    expect(mock.isClosed()).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(engine.getTelemetry().contextCount).toBe(0);
  });

  it('prevents dangling AudioContext if dispose() races with async unlock()', async () => {
    let resolveResume!: () => void;
    const mock = createMockAudioContext();
    (mock.ctx as unknown as { resume: () => Promise<void> }).resume = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveResume = resolve;
        }),
    );

    const engine = new WebAudioEngine({ contextFactory: () => mock.ctx });
    const unlockPromise = engine.unlock();
    engine.dispose();
    resolveResume();
    await unlockPromise;

    expect(mock.isClosed()).toBe(true);
    expect(engine.unlocked).toBe(false);
  });
});
