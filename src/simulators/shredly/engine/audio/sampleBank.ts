import {
  createProceduralAudioBuffer,
  SOUND_ASSET_CATALOG,
  type AudioBufferCreator,
  type MinimalAudioBuffer,
  type SoundAssetId,
} from './proceduralSamples';

export const AUDIO_CACHE_BUDGET_BYTES = 16 * 1024 * 1024; // 16 MiB

export interface SampleAssetManifestEntry {
  id: SoundAssetId;
  category: 'motor' | 'paper' | 'impact' | 'ui';
  kind: 'synthetic' | 'recorded';
  file?: string;
  author: string;
  source: string;
  license: string;
  modified: string;
  durationSec: number;
}

export interface SampleBankStats {
  assetCount: number;
  cachedBytes: number;
  budgetBytes: number;
  fallbackCount: number;
}

interface CachedBufferEntry {
  id: SoundAssetId;
  buffer: MinimalAudioBuffer;
  pcmBytes: number;
  lastUsedSeq: number;
}

/**
 * Caches pre-synthesized or decoded audio samples with a strict 16 MiB PCM budget.
 * Distinguishes procedural synthetic buffers from recorded assets via manifest metadata
 * and automatically falls back to deterministic procedural synthesis if any file fails.
 */
export class AudioSampleBank {
  private readonly cache = new Map<SoundAssetId, CachedBufferEntry>();
  private readonly budgetBytes: number;
  private useSeq = 0;
  private fallbackCount = 0;
  private manifestAssets: readonly SampleAssetManifestEntry[] = [];

  constructor(budgetBytes: number = AUDIO_CACHE_BUDGET_BYTES) {
    this.budgetBytes = budgetBytes;
  }

  setManifest(assets: readonly SampleAssetManifestEntry[]): void {
    this.manifestAssets = assets;
  }

  static estimatePcmBytes(buffer: MinimalAudioBuffer): number {
    return buffer.length * buffer.numberOfChannels * 4;
  }

  getStats(): SampleBankStats {
    let cachedBytes = 0;
    for (const entry of this.cache.values()) {
      cachedBytes += entry.pcmBytes;
    }
    return {
      assetCount: this.cache.size,
      cachedBytes,
      budgetBytes: this.budgetBytes,
      fallbackCount: this.fallbackCount,
    };
  }

  get(id: SoundAssetId): MinimalAudioBuffer | null {
    const entry = this.cache.get(id);
    if (!entry) return null;
    entry.lastUsedSeq = ++this.useSeq;
    return entry.buffer;
  }

  preloadAll(creator: AudioBufferCreator, sampleRate: number): void {
    for (const desc of SOUND_ASSET_CATALOG) {
      this.getOrCreateProcedural(creator, desc.id, sampleRate);
    }
  }

  async resolveAsset(
    id: SoundAssetId,
    creator: AudioBufferCreator,
    sampleRate: number,
    decodeExternal?: (url: string) => Promise<MinimalAudioBuffer>,
  ): Promise<MinimalAudioBuffer> {
    const existing = this.get(id);
    if (existing) return existing;

    const manifestItem = this.manifestAssets.find((a) => a.id === id);
    if (manifestItem?.kind === 'recorded' && manifestItem.file && decodeExternal) {
      try {
        const decoded = await decodeExternal(manifestItem.file);
        this.insert(id, decoded);
        return decoded;
      } catch {
        this.fallbackCount += 1;
      }
    }

    return this.getOrCreateProcedural(creator, id, sampleRate);
  }

  getOrCreateProcedural(
    creator: AudioBufferCreator,
    id: SoundAssetId,
    sampleRate: number,
  ): MinimalAudioBuffer {
    const existing = this.get(id);
    if (existing) return existing;

    const buf = createProceduralAudioBuffer(creator, id, sampleRate);
    this.insert(id, buf);
    return buf;
  }

  insert(id: SoundAssetId, buffer: MinimalAudioBuffer): void {
    const pcmBytes = AudioSampleBank.estimatePcmBytes(buffer);
    if (pcmBytes > this.budgetBytes) {
      return;
    }

    while (this.getStats().cachedBytes + pcmBytes > this.budgetBytes && this.cache.size > 0) {
      let oldestKey: SoundAssetId | null = null;
      let oldestSeq = Infinity;
      for (const [k, entry] of this.cache.entries()) {
        if (entry.lastUsedSeq < oldestSeq) {
          oldestSeq = entry.lastUsedSeq;
          oldestKey = k;
        }
      }
      if (!oldestKey) break;
      this.cache.delete(oldestKey);
    }

    this.cache.set(id, {
      id,
      buffer,
      pcmBytes,
      lastUsedSeq: ++this.useSeq,
    });
  }

  clear(): void {
    this.cache.clear();
    this.useSeq = 0;
  }
}
