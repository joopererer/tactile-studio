import type { Language } from '../domain/types';

export type SampleKind = 'receipt' | 'dialog' | 'wireframe';

export interface SyntheticSampleAsset {
  name: string;
  blob: Blob;
  width: number;
  height: number;
}

/**
 * Valid 1x1 transparent PNG bytes used when 2D Canvas is unavailable (e.g. jsdom unit tests).
 */
export const MINIMAL_VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
  0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

const cachedSampleCanvasBlobs = new Map<
  string,
  { blob: Blob; width: number; height: number }
>();

/**
 * Generates original synthetic screenshot fixtures purely on local Canvas 2D.
 * Contains zero third-party or copyrighted artwork. Caches encoded PNG bytes per
 * `(kind, language)` to avoid repeated main-thread `canvas.toBlob` stalls.
 */
export async function createSyntheticSample(
  kind: SampleKind,
  name: string,
  language: Language,
): Promise<SyntheticSampleAsset> {
  const dimensions: Record<SampleKind, { width: number; height: number }> = {
    receipt: { width: 420, height: 540 },
    dialog: { width: 520, height: 360 },
    wireframe: { width: 480, height: 420 },
  };
  const { width, height } = dimensions[kind];

  if (typeof document === 'undefined') {
    return {
      name,
      blob: new Blob([MINIMAL_VALID_PNG_BYTES], { type: 'image/png' }),
      width: 1,
      height: 1,
    };
  }

  const cacheKey = `${kind}:${language}`;
  const cached = cachedSampleCanvasBlobs.get(cacheKey);
  if (cached) {
    return { name, blob: cached.blob, width: cached.width, height: cached.height };
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  if (!ctx) {
    return {
      name,
      blob: new Blob([MINIMAL_VALID_PNG_BYTES], { type: 'image/png' }),
      width: 1,
      height: 1,
    };
  }

  if (kind === 'receipt') {
    drawReceiptSample(ctx, width, height, language);
  } else if (kind === 'dialog') {
    drawDialogSample(ctx, width, height, language);
  } else {
    drawWireframeSample(ctx, width, height, language);
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error('Failed to encode synthetic sample PNG'));
    }, 'image/png');
  });

  cachedSampleCanvasBlobs.set(cacheKey, { blob, width, height });
  return { name, blob, width, height };
}

function drawReceiptSample(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  language: Language,
): void {
  ctx.fillStyle = '#faf7f0';
  ctx.fillRect(0, 0, width, height);

  // Subtle paper fibers
  ctx.fillStyle = 'rgba(110, 95, 78, 0.04)';
  for (let y = 16; y < height; y += 22) {
    ctx.fillRect(0, y, width, 1);
  }

  ctx.fillStyle = '#2b2824';
  ctx.font = '700 24px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(language === 'en' ? 'CAFÉ PAPER #042' : '纸研咖啡 · 小票 #042', 36, 62);

  ctx.fillStyle = '#756e65';
  ctx.font = '500 14px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText('2026-12-15  13:02  SAMPLE RECEIPT', 36, 92);

  drawDashedLine(ctx, 36, 114, width - 36);

  const items: Array<[string, string]> =
    language === 'en'
      ? [
          ['1x Pour-Over Ethiopia', '$6.50'],
          ['1x Oat Croissant', '$4.80'],
          ['1x Sparkling Yuzu', '$5.20'],
          ['1x Temp Screenshot', '$0.00'],
        ]
      : [
          ['1x 手冲耶加雪菲', '¥38.00'],
          ['1x 海盐可颂', '¥22.00'],
          ['1x 柚子气泡水', '¥26.00'],
          ['1x 待销毁测试截图', '¥0.00'],
        ];

  ctx.font = '500 17px ui-monospace, SFMono-Regular, Menlo, monospace';
  items.forEach(([label, price], idx) => {
    const y = 164 + idx * 46;
    ctx.fillStyle = '#2d2a26';
    ctx.fillText(label, 36, y);
    ctx.textAlign = 'right';
    ctx.fillText(price, width - 36, y);
    ctx.textAlign = 'left';
  });

  drawDashedLine(ctx, 36, 368, width - 36);

  ctx.fillStyle = '#d95d39';
  ctx.font = '700 22px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(language === 'en' ? 'TOTAL' : '合计', 36, 412);
  ctx.textAlign = 'right';
  ctx.fillText(language === 'en' ? '$16.50' : '¥86.00', width - 36, 412);
  ctx.textAlign = 'left';

  // Barcode aesthetic blocks
  ctx.fillStyle = '#2b2824';
  let bx = 42;
  for (let i = 0; i < 42; i += 1) {
    const barW = i % 3 === 0 ? 5 : i % 2 === 0 ? 2 : 3;
    ctx.fillRect(bx, 456, barW, 48);
    bx += barW + (i % 4 === 0 ? 5 : 3);
    if (bx > width - 48) break;
  }
}

function drawDialogSample(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  language: Language,
): void {
  // Desktop gradient backdrop
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#dfe5ec');
  bg.addColorStop(1, '#c8d1dc');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Dialog card
  const x = 44;
  const y = 52;
  const w = width - 88;
  const h = height - 104;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  roundRectPath(ctx, x, y, w, h, 16);
  ctx.fill();

  // Accent banner stripe
  ctx.fillStyle = '#e65f3e';
  ctx.fillRect(x + 28, y + 32, 48, 8);

  ctx.fillStyle = '#1f2328';
  ctx.font = '700 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    language === 'en'
      ? 'Screenshot Capture #2049'
      : '临时截图通知 #2049',
    x + 28,
    y + 78,
  );

  ctx.fillStyle = '#57606a';
  ctx.font = '400 15px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    language === 'en'
      ? 'This synthetic capture is ready for shred preview.'
      : '这是一张合成示例截图，用于验证进纸口与纹理。',
    x + 28,
    y + 114,
  );
  ctx.fillText(
    language === 'en'
      ? 'No real files are harmed in simulation mode.'
      : '纯模拟模式下不会修改任何本地磁盘文件。',
    x + 28,
    y + 140,
  );

  // Faux CTA pills
  ctx.fillStyle = '#ebeef2';
  roundRectPath(ctx, x + 28, y + h - 68, 120, 38, 10);
  ctx.fill();
  ctx.fillStyle = '#24292f';
  ctx.font = '600 14px system-ui, -apple-system, sans-serif';
  ctx.fillText(language === 'en' ? 'Archive' : '稍后处理', x + 54, y + h - 44);

  ctx.fillStyle = '#e65f3e';
  roundRectPath(ctx, x + 164, y + h - 68, 148, 38, 10);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(language === 'en' ? 'Send to Shredly' : '送入碎纸机', x + 196, y + h - 44);
}

function drawWireframeSample(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  language: Language,
): void {
  ctx.fillStyle = '#1e242b';
  ctx.fillRect(0, 0, width, height);

  // Blueprint grid
  ctx.strokeStyle = 'rgba(134, 185, 224, 0.14)';
  ctx.lineWidth = 1;
  for (let gx = 0; gx < width; gx += 24) {
    ctx.beginPath();
    ctx.moveTo(gx + 0.5, 0);
    ctx.lineTo(gx + 0.5, height);
    ctx.stroke();
  }
  for (let gy = 0; gy < height; gy += 24) {
    ctx.beginPath();
    ctx.moveTo(0, gy + 0.5);
    ctx.lineTo(width, gy + 0.5);
    ctx.stroke();
  }

  // Header & color blocks for strong visual strip contrast in M1
  ctx.fillStyle = '#f2b84b';
  roundRectPath(ctx, 34, 34, width - 68, 56, 10);
  ctx.fill();

  ctx.fillStyle = '#1e242b';
  ctx.font = '700 18px ui-monospace, monospace';
  ctx.fillText(
    language === 'en' ? 'DRAFT LAYOUT · V0.1' : '界面草图归档 · V0.1',
    52,
    68,
  );

  const cards = [
    { x: 34, y: 112, w: 196, h: 120, color: '#4ea8de' },
    { x: 250, y: 112, w: 196, h: 120, color: '#e76f51' },
    { x: 34, y: 252, w: 412, h: 130, color: '#52b788' },
  ];

  for (const card of cards) {
    ctx.fillStyle = card.color;
    roundRectPath(ctx, card.x, card.y, card.w, card.h, 12);
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(card.x + 18, card.y + 22, card.w * 0.45, 12);
    ctx.fillRect(card.x + 18, card.y + 46, card.w * 0.72, 10);
    ctx.fillRect(card.x + 18, card.y + 66, card.w * 0.58, 10);
  }
}

function drawDashedLine(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y: number,
  x2: number,
): void {
  ctx.save();
  ctx.strokeStyle = '#c9c1b4';
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
  ctx.restore();
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
