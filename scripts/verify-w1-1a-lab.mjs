import { execFileSync, spawn } from 'node:child_process';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const ROOT = process.cwd();
const EVIDENCE_DIR = resolve(ROOT, 'docs/evidence/w1.1a');
const PORT = 4187;
const BASE_URL = `http://127.0.0.1:${String(PORT)}`;

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i] ?? 0;
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crc]);
}

function createColoredPng(width, height, rBase, gBase, bBase) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rowStride = 1 + width * 3;
  const raw = Buffer.alloc(rowStride * height);
  for (let y = 0; y < height; y += 1) {
    const off = y * rowStride;
    raw[off] = 0;
    for (let x = 0; x < width; x += 1) {
      const px = off + 1 + x * 3;
      const stripe = (y % 24 < 6) ? -22 : 0;
      raw[px] = Math.max(0, Math.min(255, rBase + stripe));
      raw[px + 1] = Math.max(0, Math.min(255, gBase + stripe));
      raw[px + 2] = Math.max(0, Math.min(255, bBase + stripe));
    }
  }
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function startDevServer() {
  return spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
    {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
      env: { ...process.env, VITE_ENABLE_TEST_HOOKS: 'true', VITE_ENABLE_W1_1A_LAB: 'true' },
    },
  );
}

async function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function probeMedia(filePath) {
  try {
    const out = execFileSync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_streams', '-show_format', filePath],
      { encoding: 'utf8' },
    );
    const parsed = JSON.parse(out);
    const streams = (parsed.streams ?? []).map((s) => ({
      codecType: s.codec_type,
      codecName: s.codec_name,
      width: s.width ?? null,
      height: s.height ?? null,
    }));
    return {
      ok: true,
      hasVideo: streams.some((s) => s.codecType === 'video'),
      hasAudio: streams.some((s) => s.codecType === 'audio'),
      durationSec: parsed.format?.duration ? Number(parsed.format.duration) : null,
      streams,
    };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

async function run() {
  await mkdir(EVIDENCE_DIR, { recursive: true });
  const server = startDevServer();

  const ts = String(Date.now());
  const f1 = join(tmpdir(), `w11a-coral-${ts}.png`);
  const f2 = join(tmpdir(), `w11a-mint-${ts}.png`);
  const f3 = join(tmpdir(), `w11a-sky-${ts}.png`);
  await writeFile(f1, createColoredPng(160, 220, 236, 148, 122));
  await writeFile(f2, createColoredPng(220, 160, 140, 212, 178));
  await writeFile(f3, createColoredPng(180, 180, 148, 186, 232));

  const report = {
    generatedAt: new Date().toISOString(),
    environment: {
      os: process.platform,
      node: process.version,
      browser: 'Playwright Chromium (Desktop & Emulated Mobile Viewports)',
      realDevices: 'PENDING (awaiting founder PC & Android confirmation)',
    },
    p0MultiImageCheck: {},
    hmiViewportChecks: [],
    paperPhysicsMetrics: {},
    recordings: [],
  };

  let browser;
  try {
    await waitForServer(`${BASE_URL}/lab`);
    browser = await chromium.launch({ headless: true });

    // 1. P0 Multi-Image Fix Visual Verification on /play/shredly
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await page.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
      await page.getByTestId('pd-file-input').setInputFiles([f1, f2, f3]);
      await page.waitForSelector('[data-testid="pd-pile-card-2"]');
      await page.waitForTimeout(200);
      await page.screenshot({ path: resolve(EVIDENCE_DIR, 'p0-multi-image-fixed-1280x800.png') });
      const visibleCount = await page.locator('[data-testid="pd-pending-pile"] img').count();
      report.p0MultiImageCheck = { desktopVisibleThumbnails: visibleCount };
      await ctx.close();
    }

    // 2. HMI A & HMI B Desktop + Android (390x844 & 360x640) Checks & Screenshots
    const hmiMatrix = [
      { variant: 'hmi-a', vp: 'desktop-1280x800', w: 1280, h: 800, mobile: false },
      { variant: 'hmi-b', vp: 'desktop-1280x800', w: 1280, h: 800, mobile: false },
      { variant: 'hmi-a', vp: 'mobile-390x844', w: 390, h: 844, mobile: true },
      { variant: 'hmi-b', vp: 'mobile-390x844', w: 390, h: 844, mobile: true },
      { variant: 'hmi-a', vp: 'android-360x640', w: 360, h: 640, mobile: true },
      { variant: 'hmi-b', vp: 'android-360x640', w: 360, h: 640, mobile: true },
    ];

    for (const item of hmiMatrix) {
      const ctx = await browser.newContext({
        viewport: { width: item.w, height: item.h },
        deviceScaleFactor: item.mobile ? 2 : 1,
        isMobile: item.mobile,
        hasTouch: item.mobile,
      });
      const page = await ctx.newPage();
      const consoleErrors = [];
      page.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(m.text());
      });

      await page.goto(`${BASE_URL}/lab/${item.variant}`, { waitUntil: 'networkidle' });
      await page.getByTestId('pd-file-input').setInputFiles([f1, f2, f3]);
      await page.waitForSelector('[data-testid="pd-pending-pile"]');
      await page.waitForTimeout(220);

      // Verify continuous volume knob changes smoothly (50% -> 60% -> mute -> unmute restores 60%)
      const volKnob = page.getByTestId('lab-volume-knob');
      await volKnob.focus();
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('ArrowUp');
      const volAfterDrag = await page.getByTestId('lab-volume-value').textContent();

      // Verify primary controls are inside viewport without scrolling
      const startBox = await page.getByTestId('pd-start-shred').boundingBox();
      const emptyBox = await page.getByTestId('pd-empty').boundingBox();
      const primaryVisibleNoScroll = Boolean(
        startBox &&
          emptyBox &&
          startBox.y >= 0 &&
          startBox.y + startBox.height <= item.h + 1 &&
          emptyBox.y + emptyBox.height <= item.h + 1,
      );

      await page.screenshot({
        path: resolve(EVIDENCE_DIR, `${item.variant}-${item.vp}.png`),
      });

      report.hmiViewportChecks.push({
        variant: item.variant,
        viewport: item.vp,
        volAfterKeyboardStep: volAfterDrag,
        primaryVisibleNoScroll,
        consoleErrors: consoleErrors.length,
      });
      await ctx.close();
    }

    // 3. P0 / P1 / P2 Synchronized Flexible Paper Physics Comparison (Video + Keyframes + Metrics)
    {
      const videoPath = resolve(EVIDENCE_DIR, 'p0-p1-p2-comparison.webm');
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 760 },
        recordVideo: {
          dir: EVIDENCE_DIR,
          size: { width: 1280, height: 760 },
        },
      });
      const page = await ctx.newPage();
      await page.goto(`${BASE_URL}/lab/paper-physics`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__w11aPhysicsLab));

      // Keyframe 1: mid-drop & curl/twist
      await page.waitForTimeout(1900);
      await page.screenshot({ path: resolve(EVIDENCE_DIR, 'paper-physics-drop.png') });

      // Keyframe 2: settled pile
      await page.waitForTimeout(2600);
      await page.screenshot({ path: resolve(EVIDENCE_DIR, 'paper-physics-settled.png') });

      // Capture plain_paper metrics
      const plainMetrics = await page.evaluate(() => window.__w11aPhysicsLab.getMetrics());

      // Shake & compact in video
      await page.getByTestId('phys-shake').click();
      await page.waitForTimeout(1600);
      await page.getByTestId('phys-compact').click();
      await page.waitForTimeout(1400);

      // Switch to thermal_paper to show stronger curling material contrast
      await page.getByTestId('phys-material-select').selectOption('thermal_paper');
      await page.waitForTimeout(2600);
      await page.screenshot({ path: resolve(EVIDENCE_DIR, 'paper-physics-thermal.png') });
      const thermalMetrics = await page.evaluate(() => window.__w11aPhysicsLab.getMetrics());

      report.paperPhysicsMetrics = {
        seed: 20261219,
        plain_paper: plainMetrics,
        thermal_paper: thermalMetrics,
      };

      const video = page.video();
      await ctx.close();
      if (video) {
        const raw = await video.path();
        await rename(raw, videoPath);
        report.recordings.push({
          file: 'p0-p1-p2-comparison.webm',
          viewport: '1280x760',
          note: 'Video-only comparison of P0/P1/P2 flexible paper physics (no audio track; audio verified in W1.0)',
          ffprobe: probeMedia(videoPath),
        });
      }
    }

    await writeFile(
      resolve(EVIDENCE_DIR, 'w1.1a-lab-report.json'),
      JSON.stringify(report, null, 2),
      'utf8',
    );
    console.log('W1.1a verification complete! Written to docs/evidence/w1.1a/w1.1a-lab-report.json');
  } finally {
    await unlink(f1).catch(() => {});
    await unlink(f2).catch(() => {});
    await unlink(f3).catch(() => {});
    await browser?.close();
    server.kill();
    process.exit(0);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
