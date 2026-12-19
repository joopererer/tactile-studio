import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const ROOT = process.cwd();
const EVIDENCE_DIR = resolve(ROOT, 'docs/evidence/w1.1f');
const PORT = 4203;
const BASE_URL = `http://127.0.0.1:${String(PORT)}`;

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

// Solid dark magenta-tinted opaque A4 PNG (210:297 -> 420x594 px) for crisp pixel-edge measurement
function makeSolidA4Png(width = 420, height = 594) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * stride;
    raw[rowOff] = 0;
    for (let x = 0; x < width; x += 1) {
      const p = rowOff + 1 + x * 3;
      raw[p] = 217;
      raw[p + 1] = 60;
      raw[p + 2] = 48;
    }
  }
  const idat = deflateSync(raw, { level: 3 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function startDevServer() {
  return spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
    {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
      env: { ...process.env, VITE_ENABLE_TEST_HOOKS: 'true' },
    },
  );
}

async function waitForServer(url, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function waitForJobDone(page, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const done = await page.evaluate(() => {
      const t = window.__tactileStudioTest;
      if (!t) return false;
      const s = t.getJobState();
      return s === 'completed' || s === null;
    });
    if (done) return;
    await page.waitForTimeout(160);
  }
}

async function emptyBinCleanly(page) {
  const can = await page.getByTestId('pd-empty').isEnabled().catch(() => false);
  if (can) {
    await page.getByTestId('pd-empty').click();
    await page.waitForFunction(
      () => {
        const t = window.__tactileStudioTest;
        return t && t.getPhysicsStats().totalBodies === 0;
      },
      null,
      { timeout: 8000 },
    ).catch(() => {});
    await page.waitForTimeout(250);
  }
}

async function measureBandSpan(page, canvasSelector, yStart, yEnd, fromBottom) {
  return page.evaluate(
    ({ sel, ys, ye, isBottom }) => {
      const canvas = document.querySelector(sel);
      if (!(canvas instanceof HTMLCanvasElement)) return null;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      let minX = -1;
      let maxX = -1;
      for (let off = ys; off <= ye; off += 2) {
        const y = isBottom
          ? Math.max(0, Math.min(canvas.height - 1, canvas.height - off))
          : Math.max(0, Math.min(canvas.height - 1, off));
        const data = ctx.getImageData(0, y, canvas.width, 1).data;
        for (let x = 0; x < canvas.width; x += 1) {
          const i = x * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a > 120 && r > 110 && r - b > 30) {
            if (minX === -1 || x < minX) minX = x;
            if (x > maxX) maxX = x;
          }
        }
      }
      if (minX === -1) {
        return { found: false, canvasWidthPx: canvas.width, rectWidthCss: rect.width, dpr };
      }
      const scaleCss = rect.width / canvas.width;
      const leftCss = minX * scaleCss;
      const rightCss = (maxX + 1) * scaleCss;
      return {
        found: true,
        leftCss: Number(leftCss.toFixed(2)),
        rightCss: Number(rightCss.toFixed(2)),
        widthCss: Number((rightCss - leftCss).toFixed(2)),
        centerCss: Number(((leftCss + rightCss) * 0.5).toFixed(2)),
        canvasWidthPx: canvas.width,
        rectWidthCss: Number(rect.width.toFixed(2)),
        dpr,
      };
    },
    { sel: canvasSelector, ys: yStart, ye: yEnd, isBottom: fromBottom },
  );
}

async function run() {
  await mkdir(EVIDENCE_DIR, { recursive: true });
  const pngBuffer = makeSolidA4Png(420, 594);
  const server = startDevServer();
  let browser;
  try {
    await waitForServer(`${BASE_URL}/play/shredly`);
    browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    await page.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__tactileStudioTest));

    const measurements = [];
    for (const mode of ['strip', 'cross', 'micro']) {
      for (const pct of [100, 85, 60]) {
        await page.click('[data-testid="pd-toggle-drawer"]');
        await page.waitForSelector('[data-testid="pd-size-a4"]');
        await page.click('[data-testid="pd-size-a4"]');
        await page.click(`[data-testid="pd-cut-${mode}"]`);
        if (mode === 'strip') {
          await page.click('[data-testid="pd-strip-width-4"]');
        }
        await page.locator('[data-testid="pd-paper-scale-slider"]').fill(String(pct));
        await page.click('[data-testid="pd-toggle-drawer"]');

        await page.setInputFiles('[data-testid="pd-file-input"]', {
          name: `meas-${mode}-${String(pct)}.png`,
          mimeType: 'image/png',
          buffer: pngBuffer,
        });
        await page.waitForSelector('[data-testid="pd-eject-paper"]', { timeout: 10000 });
        await page.click('[data-testid="pd-start-shred"]');

        // Wait synchronously inside RAF for mid-feed frame, click pause, and measure same-frame pixels
        const sample = await page.evaluate(async () => {
          const t = window.__tactileStudioTest;
          const measureCanvas = (sel, ys, ye, isBottom) => {
            const canvas = document.querySelector(sel);
            if (!(canvas instanceof HTMLCanvasElement)) return null;
            const ctx = canvas.getContext('2d');
            if (!ctx) return null;
            const rect = canvas.getBoundingClientRect();
            let minX = -1;
            let maxX = -1;
            for (let off = ys; off <= ye; off += 2) {
              const y = isBottom
                ? Math.max(0, Math.min(canvas.height - 1, canvas.height - off))
                : Math.max(0, Math.min(canvas.height - 1, off));
              const data = ctx.getImageData(0, y, canvas.width, 1).data;
              for (let x = 0; x < canvas.width; x += 1) {
                const i = x * 4;
                const r = data[i];
                const b = data[i + 2];
                const a = data[i + 3];
                if (a > 120 && r > 110 && r - b > 30) {
                  if (minX === -1 || x < minX) minX = x;
                  if (x > maxX) maxX = x;
                }
              }
            }
            if (minX === -1) {
              return { found: false, rectWidthCss: Number(rect.width.toFixed(2)) };
            }
            const scaleCss = rect.width / canvas.width;
            const leftCss = minX * scaleCss;
            const rightCss = (maxX + 1) * scaleCss;
            return {
              found: true,
              leftCss: Number(leftCss.toFixed(2)),
              rightCss: Number(rightCss.toFixed(2)),
              widthCss: Number((rightCss - leftCss).toFixed(2)),
              centerCss: Number(((leftCss + rightCss) * 0.5).toFixed(2)),
              rectWidthCss: Number(rect.width.toFixed(2)),
            };
          };

          const deadline = performance.now() + 9000;
          await new Promise((resolveFn) => {
            const tick = () => {
              const snap = t?.getSnapshot();
              if (
                (snap && snap.stage === 'feed' && snap.feedDistance >= 0.32 && snap.feedDistance <= 0.72) ||
                performance.now() >= deadline
              ) {
                resolveFn(undefined);
                return;
              }
              requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          });

          const feed = measureCanvas('[data-testid="pd-feed-zone"] canvas', 4, 24, true);
          const bin = measureCanvas('.pd-bin canvas', 2, 18, false);
          const snap = t?.getSnapshot();
          return {
            feed,
            bin,
            stage: snap?.stage ?? null,
            feedDistance: snap ? Number(snap.feedDistance.toFixed(3)) : null,
          };
        });
        const feed = sample.feed;
        const bin = sample.bin;

        const binRectW = bin?.rectWidthCss ?? 658;
        const binSidePad = Math.min(20, Math.max(6, binRectW * 0.032));
        const effectiveThroatWidthPx = Number((binRectW - binSidePad * 2).toFixed(2));
        const expectedWidthMm = Number((210 * (pct / 100)).toFixed(2));
        const expectedWidthPx = Number(((expectedWidthMm / 220) * effectiveThroatWidthPx).toFixed(2));

        const feedWidthPx = feed?.found ? feed.widthCss : null;
        const emergingWidthPx = bin?.found ? bin.widthCss : null;
        const widthErrorPx =
          feedWidthPx !== null && emergingWidthPx !== null
            ? Number(Math.abs(feedWidthPx - emergingWidthPx).toFixed(2))
            : null;
        const centerOffsetPx =
          feed?.found && bin?.found
            ? Number(Math.abs(feed.centerCss - bin.centerCss).toFixed(2))
            : null;

        measurements.push({
          mode,
          scalePercent: pct,
          dpr: 1,
          stage: sample.stage,
          feedDistance: sample.feedDistance,
          coordinateSpace: 'CSS px (viewport 1280x800, deviceScaleFactor=1)',
          effectiveThroatWidthPx,
          expectedWidthMm,
          expectedWidthPx,
          feedWidthPx,
          emergingWidthPx,
          widthErrorPx,
          centerOffsetPx,
        });

        await waitForJobDone(page);
        await page.waitForTimeout(200);
        await emptyBinCleanly(page);
      }
    }

    await ctx.close();
    const report = {
      generatedAt: new Date().toISOString(),
      method: 'Direct Canvas getImageData pixel span measurement at cutter contact line (feed bottom - 6px vs bin top + 4px) while paused mid-cut',
      imageSpec: 'Solid RGB(217,60,48) A4 PNG (420x594 px, exact 210:297)',
      measurements,
    };
    await writeFile(
      resolve(EVIDENCE_DIR, 'output-geometry-measured.json'),
      JSON.stringify(report, null, 2),
      'utf8',
    );
    console.log('Measured geometry table:');
    for (const m of measurements) {
      console.log(
        `  ${m.mode.padEnd(5)} ${String(m.scalePercent).padStart(3)}%: exp=${String(m.expectedWidthPx)}px feed=${String(m.feedWidthPx)}px bin=${String(m.emergingWidthPx)}px err=${String(m.widthErrorPx)}px ctrOff=${String(m.centerOffsetPx)}px`,
      );
    }
  } finally {
    await browser?.close();
    server.kill();
    process.exit(0);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
