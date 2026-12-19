import '@testing-library/jest-dom/vitest';

let blobSeq = 0;
Object.defineProperty(URL, 'createObjectURL', {
  writable: true,
  configurable: true,
  value: (_obj: Blob | MediaSource): string => `blob:test-mock-${String(++blobSeq)}`,
});

Object.defineProperty(URL, 'revokeObjectURL', {
  writable: true,
  configurable: true,
  value: (_url: string): void => {},
});

// jsdom logs an error when getContext('2d') is called without native canvas;
// returning null cleanly exercises the deterministic fallback paths in tests.
Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
  writable: true,
  configurable: true,
  value: (): CanvasRenderingContext2D | null => null,
});

// Simulate Image onload for mock blob URLs inside jsdom unit tests.
let mockSrcStore = new WeakMap<object, string>();
Object.defineProperty(HTMLImageElement.prototype, 'src', {
  configurable: true,
  get(this: HTMLImageElement): string {
    return mockSrcStore.get(this) ?? '';
  },
  set(this: HTMLImageElement, value: string) {
    mockSrcStore.set(this, value);
    if (value.startsWith('blob:test-mock-')) {
      Object.defineProperty(this, 'naturalWidth', {
        configurable: true,
        value: 400,
      });
      Object.defineProperty(this, 'naturalHeight', {
        configurable: true,
        value: 300,
      });
      queueMicrotask(() => {
        this.onload?.(new Event('load'));
      });
    }
  },
});

export function resetMockImageStore(): void {
  mockSrcStore = new WeakMap<object, string>();
}
