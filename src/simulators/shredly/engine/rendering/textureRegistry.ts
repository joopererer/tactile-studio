import type { ActiveTextureSource } from './shredderRenderer';

interface TextureEntry {
  id: string;
  texture: ActiveTextureSource;
  byteEstimate: number;
  refCount: number;
}

/**
 * Reference-counted texture ownership registry.
 * Ensures shared ImageBitmap textures remain alive while strips sit in the
 * persistent collector bin, and are closed immediately once refCount hits 0.
 *
 * Byte estimate formula: width * height * 4 (decoded RGBA proxy budget).
 */
export class TextureRegistry {
  private readonly entries = new Map<string, TextureEntry>();

  get entryCount(): number {
    return this.entries.size;
  }

  get totalEstimatedBytes(): number {
    let total = 0;
    for (const entry of this.entries.values()) {
      total += entry.byteEstimate;
    }
    return total;
  }

  static estimateRgbaBytes(width: number, height: number): number {
    return Math.max(0, Math.round(width)) * Math.max(0, Math.round(height)) * 4;
  }

  acquire(id: string, texture: ActiveTextureSource): void {
    const existing = this.entries.get(id);
    if (existing) {
      if (existing.texture === texture) {
        existing.refCount += 1;
        return;
      }
      // Replace distinct texture if same id is re-acquired
      existing.texture.release();
      this.entries.delete(id);
    }

    this.entries.set(id, {
      id,
      texture,
      byteEstimate: TextureRegistry.estimateRgbaBytes(texture.width, texture.height),
      refCount: 1,
    });
  }

  retain(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    entry.refCount += 1;
    return true;
  }

  release(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.refCount -= 1;
    if (entry.refCount <= 0) {
      this.entries.delete(id);
      entry.texture.release();
    }
  }

  get(id: string): ActiveTextureSource | null {
    return this.entries.get(id)?.texture ?? null;
  }

  getRefCount(id: string): number {
    return this.entries.get(id)?.refCount ?? 0;
  }

  clear(): void {
    for (const entry of this.entries.values()) {
      entry.texture.release();
    }
    this.entries.clear();
  }
}
