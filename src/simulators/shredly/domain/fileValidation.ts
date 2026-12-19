import type { JobErrorCode } from './types';

export const MAX_IMAGE_BYTES = 50 * 1024 * 1024; // 50 MiB
export const MAX_IMAGE_PIXELS = 40_000_000; // 40 MP
export const MAX_PREVIEW_LONG_EDGE = 1536;
export const MAX_PENDING_QUEUE = 10;
export const MAX_QUEUE_SIZE = 20;

export type SupportedImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

const SUPPORTED_EXTENSIONS: ReadonlyMap<string, SupportedImageMime> = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
]);

const SUPPORTED_MIMES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export class FileValidationError extends Error {
  readonly code: JobErrorCode;

  constructor(code: JobErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'FileValidationError';
    this.code = code;
  }
}

export function getFileExtension(filename: string): string {
  const dotIndex = filename.lastIndexOf('.');
  if (dotIndex < 0) return '';
  return filename.slice(dotIndex).toLowerCase();
}

/**
 * Inspects leading magic bytes of a binary header to verify PNG / JPEG / WebP.
 */
export function detectImageMimeFromMagicBytes(
  header: Uint8Array,
): SupportedImageMime | null {
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    header.length >= 8 &&
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47 &&
    header[4] === 0x0d &&
    header[5] === 0x0a &&
    header[6] === 0x1a &&
    header[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (
    header.length >= 3 &&
    header[0] === 0xff &&
    header[1] === 0xd8 &&
    header[2] === 0xff
  ) {
    return 'image/jpeg';
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    header.length >= 12 &&
    header[0] === 0x52 &&
    header[1] === 0x49 &&
    header[2] === 0x46 &&
    header[3] === 0x46 &&
    header[8] === 0x57 &&
    header[9] === 0x45 &&
    header[10] === 0x42 &&
    header[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

export function validateImageMetadata(params: {
  name: string;
  size: number;
  type: string;
}): SupportedImageMime {
  if (params.size <= 0) {
    throw new FileValidationError('EMPTY_FILE');
  }
  if (params.size > MAX_IMAGE_BYTES) {
    throw new FileValidationError('FILE_TOO_LARGE');
  }

  const ext = getFileExtension(params.name);
  const extMime = SUPPORTED_EXTENSIONS.get(ext);
  if (!extMime) {
    throw new FileValidationError('INVALID_FILE_TYPE');
  }

  if (params.type && !SUPPORTED_MIMES.has(params.type.toLowerCase())) {
    throw new FileValidationError('INVALID_FILE_TYPE');
  }

  return extMime;
}

export function computeScaledDimensions(
  width: number,
  height: number,
  maxLongEdge: number = MAX_PREVIEW_LONG_EDGE,
): { width: number; height: number; scaled: boolean } {
  if (width <= 0 || height <= 0) {
    throw new FileValidationError('IMAGE_DECODE_FAILED');
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    throw new FileValidationError('DIMENSIONS_TOO_LARGE');
  }

  const longEdge = Math.max(width, height);
  if (longEdge <= maxLongEdge) {
    return { width, height, scaled: false };
  }

  const scale = maxLongEdge / longEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scaled: true,
  };
}

export interface DecodedPreviewResult {
  previewUrl: string;
  originalWidth: number;
  originalHeight: number;
  previewWidth: number;
  previewHeight: number;
  mimeType: SupportedImageMime;
}

async function readHeaderBytes(file: Blob, byteCount: number): Promise<Uint8Array> {
  const slice = file.slice(0, byteCount);
  if (typeof slice.arrayBuffer === 'function') {
    return new Uint8Array(await slice.arrayBuffer());
  }
  if (typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer()).subarray(0, byteCount);
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(new Uint8Array(reader.result as ArrayBuffer));
    };
    reader.onerror = () => {
      reject(new FileValidationError('IMAGE_DECODE_FAILED'));
    };
    reader.readAsArrayBuffer(slice);
  });
}

/**
 * Validates magic bytes, decodes image respecting EXIF orientation when supported,
 * enforces 40 MP limit, scales preview to <= 1536 px longest edge, and returns an
 * in-memory Blob URL that the caller MUST revoke via URL.revokeObjectURL().
 */
export async function validateAndCreatePreview(
  file: Blob & { name: string },
): Promise<DecodedPreviewResult> {
  const expectedMime = validateImageMetadata({
    name: file.name,
    size: file.size,
    type: file.type,
  });

  const headerBytes = await readHeaderBytes(file, 16);
  const detectedMime = detectImageMimeFromMagicBytes(headerBytes);
  if (!detectedMime || detectedMime !== expectedMime) {
    throw new FileValidationError('INVALID_FILE_TYPE');
  }

  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image',
      });
      const scaled = computeScaledDimensions(bitmap.width, bitmap.height);

      if (!scaled.scaled) {
        const directUrl = URL.createObjectURL(file);
        return {
          previewUrl: directUrl,
          originalWidth: bitmap.width,
          originalHeight: bitmap.height,
          previewWidth: bitmap.width,
          previewHeight: bitmap.height,
          mimeType: detectedMime,
        };
      }

      const canvas = document.createElement('canvas');
      canvas.width = scaled.width;
      canvas.height = scaled.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new FileValidationError('IMAGE_DECODE_FAILED');
      }
      ctx.drawImage(bitmap, 0, 0, scaled.width, scaled.height);

      const previewBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (blob) => {
            if (blob) resolve(blob);
            else reject(new FileValidationError('IMAGE_DECODE_FAILED'));
          },
          detectedMime === 'image/png' ? 'image/png' : 'image/jpeg',
          0.92,
        );
      });

      return {
        previewUrl: URL.createObjectURL(previewBlob),
        originalWidth: bitmap.width,
        originalHeight: bitmap.height,
        previewWidth: scaled.width,
        previewHeight: scaled.height,
        mimeType: detectedMime,
      };
    } catch (err) {
      if (err instanceof FileValidationError) throw err;
      throw new FileValidationError('IMAGE_DECODE_FAILED');
    } finally {
      bitmap?.close();
    }
  }

  // Fallback for environments without createImageBitmap
  const rawUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(rawUrl);
    const scaled = computeScaledDimensions(img.naturalWidth, img.naturalHeight);
    return {
      previewUrl: rawUrl,
      originalWidth: img.naturalWidth,
      originalHeight: img.naturalHeight,
      previewWidth: scaled.width,
      previewHeight: scaled.height,
      mimeType: detectedMime,
    };
  } catch (err) {
    URL.revokeObjectURL(rawUrl);
    if (err instanceof FileValidationError) throw err;
    throw new FileValidationError('IMAGE_DECODE_FAILED');
  }
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve(img);
    };
    img.onerror = () => {
      reject(new FileValidationError('IMAGE_DECODE_FAILED'));
    };
    img.src = src;
  });
}
