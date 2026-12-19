import { describe, expect, it } from 'vitest';
import {
  computeScaledDimensions,
  detectImageMimeFromMagicBytes,
  FileValidationError,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_PIXELS,
  MAX_PREVIEW_LONG_EDGE,
  validateImageMetadata,
} from '../simulators/shredly/domain/fileValidation';
import { MINIMAL_VALID_PNG_BYTES } from '../simulators/shredly/assets/syntheticSamples';

describe('fileValidation', () => {
  it('detects PNG, JPEG, and WebP magic bytes and rejects unknown headers', () => {
    expect(detectImageMimeFromMagicBytes(MINIMAL_VALID_PNG_BYTES)).toBe('image/png');

    const jpegHeader = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    expect(detectImageMimeFromMagicBytes(jpegHeader)).toBe('image/jpeg');

    const webpHeader = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    expect(detectImageMimeFromMagicBytes(webpHeader)).toBe('image/webp');

    const textHeader = new Uint8Array([0x48, 0x65, 0x6c, 0x6c, 0x6f]);
    expect(detectImageMimeFromMagicBytes(textHeader)).toBeNull();
  });

  it('rejects empty, oversized, or unsupported file metadata', () => {
    expect(() =>
      validateImageMetadata({ name: 'empty.png', size: 0, type: 'image/png' }),
    ).toThrow(FileValidationError);

    expect(() =>
      validateImageMetadata({
        name: 'huge.png',
        size: MAX_IMAGE_BYTES + 1,
        type: 'image/png',
      }),
    ).toThrow(/FILE_TOO_LARGE/);

    expect(() =>
      validateImageMetadata({
        name: 'document.pdf',
        size: 1024,
        type: 'application/pdf',
      }),
    ).toThrow(/INVALID_FILE_TYPE/);

    expect(
      validateImageMetadata({ name: 'shot.webp', size: 2048, type: 'image/webp' }),
    ).toBe('image/webp');
  });

  it('enforces 40 MP limit and scales preview longest edge to <= 1536 px', () => {
    expect(() => computeScaledDimensions(8000, 6000)).toThrow(
      /DIMENSIONS_TOO_LARGE/,
    );
    expect(8000 * 6000).toBeGreaterThan(MAX_IMAGE_PIXELS);

    const small = computeScaledDimensions(640, 480);
    expect(small).toEqual({ width: 640, height: 480, scaled: false });

    const wide = computeScaledDimensions(3072, 1536);
    expect(wide.width).toBe(MAX_PREVIEW_LONG_EDGE);
    expect(wide.height).toBe(768);
    expect(wide.scaled).toBe(true);
  });
});
