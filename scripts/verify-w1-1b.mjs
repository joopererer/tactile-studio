import { execFileSync, spawn } from 'node:child_process';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const ROOT = process.cwd();
const EVIDENCE_DIR = resolve(ROOT, 'docs/evidence/w1.1');
const PORT = 4191;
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

function createColoredPng(width, height, rBase, gBase, bBase, transparentBorder = false) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const colorType = transparentBorder ? 6 : 2;
  const bpp = transparentBorder ? 4 : 3;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;

  const rowStride = 1 + width * bpp;
  const raw = Buffer.alloc(rowStride * height);
  for (let y = 0; y < height; y += 1) {
    const off = y * rowStride;
    raw[off] = 0;
    for (let x = 0; x < width; x += 1) {
      const px = off + 1 + x * bpp;
      const stripe = y % 20 < 5 ? -26 : 0;
      const isBorder =
        transparentBorder && (x < 10 || y < 10 || x >= width - 10 || y >= height - 10);
      raw[px] = Math.max(0, Math.min(255, rBase + stripe));
      raw[px + 1] = Math.max(0, Math.min(255, gBase + stripe));
      raw[px + 2] = Math.max(0, Math.min(255, bBase + stripe));
      if (transparentBorder) raw[px + 3] = isBorder ? 0 : 255;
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
      env: { ...process.env, VITE_ENABLE_TEST_HOOKS: 'true' },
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

async function waitForSettle(page, timeoutMs = 14000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const done = await page.evaluate(() => {
      const t = window.__tactileStudioTest;
      if (!t) return false;
      const state = t.getJobState();
      const q = t.getPendingQueueCount();
      const phys = t.getPhysicsStats();
      return q === 0 && (state === 'completed' || state === null) && phys.totalBodies > 0 && phys.awakeBodies === 0;
    });
    if (done) return;
    await page.waitForTimeout(180);
  }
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
      sampleRate: s.sample_rate ?? null,
      channels: s.channels ?? null,
    }));
    return {
      ok: true,
      hasVideo: streams.some((s) => s.codecType === 'video'),
      hasAudio: streams.some((s) => s.codecType === 'audio'),
      durationSec: parsed.format?.duration ? Number(parsed.format.duration) : null,
      streams,
    };
  } catch (err) {
    return { ok: false, hasVideo: false, hasAudio: false, error: String(err) };
  }
}

const RESPONSIVE_MATRIX = [
  { id: 'mobile-320x568', w: 320, h: 568, dpr: 2, mobile: true },
  { id: 'android-360x640', w: 360, h: 640, dpr: 2, mobile: true },
  { id: 'mobile-390x844', w: 390, h: 844, dpr: 2, mobile: true },
  { id: 'mobile-430x932', w: 430, h: 932, dpr: 3, mobile: true },
  { id: 'landscape-844x390', w: 844, h: 390, dpr: 2, mobile: true },
  { id: 'tablet-768x1024', w: 768, h: 1024, dpr: 2, mobile: true },
  { id: 'tablet-1024x768', w: 1024, h: 768, dpr: 2, mobile: true },
  { id: 'desktop-1280x800', w: 1280, h: 800, dpr: 1, mobile: false },
  { id: 'desktop-1920x1080', w: 1920, h: 1080, dpr: 1, mobile: false },
];

async function run() {
  await mkdir(EVIDENCE_DIR, { recursive: true });
  const server = startDevServer();

  const ts = String(Date.now());
  const fixtures = {
    portrait: join(tmpdir(), `w11b-portrait-${ts}.png`),
    landscape: join(tmpdir(), `w11b-landscape-${ts}.png`),
    square: join(tmpdir(), `w11b-square-${ts}.png`),
    panorama: join(tmpdir(), `w11b-panorama-${ts}.png`),
    longShot: join(tmpdir(), `w11b-long-${ts}.png`),
    transparent: join(tmpdir(), `w11b-alpha-${ts}.png`),
  };

  await writeFile(fixtures.portrait, createColoredPng(140, 220, 236, 152, 126));
  await writeFile(fixtures.landscape, createColoredPng(240, 140, 138, 214, 178));
  await writeFile(fixtures.square, createColoredPng(180, 180, 148, 186, 234));
  await writeFile(fixtures.panorama, createColoredPng(360, 90, 240, 206, 120));
  await writeFile(fixtures.longShot, createColoredPng(90, 360, 204, 158, 236));
  await writeFile(fixtures.transparent, createColoredPng(180, 180, 230, 170, 195, true));

  const report = {
    generatedAt: new Date().toISOString(),
    environment: {
      os: process.platform,
      node: process.version,
      browser: 'Playwright Chromium (Standalone /play/shredly)',
      autoplayBypassUsed: false,
      realDevices: {
        pc: 'PENDING (awaiting founder final W1.1b check)',
        androidPhone: 'PENDING (awaiting founder final W1.1b check)',
        ipadOrAndroidTablet: 'PENDING (not yet physically tested)',
      },
    },
    responsiveMatrix: [],
    aspectRatioCheck: [],
    cutModePerf: [],
    recordings: [],
  };

  let browser;
  try {
    await waitForServer(`${BASE_URL}/play/shredly`);
    browser = await chromium.launch({
      headless: true,
      args: ['--enable-precise-memory-info'],
    });

    // 1. Capture extreme aspect ratios in desktop side tray + drawer paper sizes
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await page.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__tactileStudioTest));
      await page.screenshot({ path: resolve(EVIDENCE_DIR, 'desktop-idle-1280x800.png') });

      await page.getByTestId('pd-file-input').setInputFiles(Object.values(fixtures));
      await page.waitForSelector('[data-testid="pd-pile-card-5"]');
      await page.waitForTimeout(250);
      await page.screenshot({ path: resolve(EVIDENCE_DIR, 'desktop-aspect-ratios-tray.png') });

      const ratios = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('[data-testid="pd-pending-pile"] img')).map(
          (el) => {
            const img = el;
            const r = img.getBoundingClientRect();
            return {
              alt: img.alt,
              natW: img.naturalWidth,
              natH: img.naturalHeight,
              natAspect: Number((img.naturalWidth / img.naturalHeight).toFixed(3)),
              boxAspect: Number((r.width / r.height).toFixed(3)),
              objectFit: window.getComputedStyle(img).objectFit,
            };
          },
        );
      });
      report.aspectRatioCheck = ratios;

      // Open drawer to capture virtual paper size presets
      await page.getByTestId('pd-toggle-drawer').click();
      await page.waitForTimeout(200);
      await page.screenshot({ path: resolve(EVIDENCE_DIR, 'desktop-drawer-paper-sizes.png') });
      await page.getByTestId('pd-toggle-drawer').click();
      await ctx.close();
    }

    // 2. Three cut modes (strip, cross, micro) + thermal_paper flex showcase & perf
    for (const mode of ['strip', 'cross', 'micro']) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await page.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__tactileStudioTest));
      await page.getByTestId(`lab-cut-icon-${mode}`).click();
      await page.getByTestId('pd-load-sample').click();
      await page.waitForFunction(() => window.__tactileStudioTest?.getJobState() === 'queued');
      await page.getByTestId('pd-start-shred').click();
      await page.waitForTimeout(1100);
      await page.screenshot({ path: resolve(EVIDENCE_DIR, `desktop-mode-${mode}-active.png`) });
      await waitForSettle(page);
      await page.screenshot({ path: resolve(EVIDENCE_DIR, `desktop-mode-${mode}-settled.png`) });

      const metrics = await page.evaluate(() => {
        const t = window.__tactileStudioTest;
        const m = t.getFrameMetrics();
        const a = t.getAudioTelemetry();
        const mem = performance.memory;
        return {
          fps: Number((m.fps ?? 0).toFixed(1)),
          p50FrameMs: Number((m.p50FrameMs ?? 0).toFixed(2)),
          p95FrameMs: Number((m.p95FrameMs ?? 0).toFixed(2)),
          p99FrameMs: Number((m.p99FrameMs ?? 0).toFixed(2)),
          maxFrameMs: Number((m.maxFrameMs ?? 0).toFixed(2)),
          longFrameCount: m.longFrameCount ?? 0,
          bodies: t.getPhysicsStats().totalBodies,
          textureBytesBeforeEmpty: t.getTextureStats().totalEstimatedBytes,
          audioUnlocked: Boolean(a?.unlocked),
          audioContextState: a?.contextState ?? 'unknown',
          usedJSHeapMB: mem ? Number((mem.usedJSHeapSize / (1024 * 1024)).toFixed(2)) : null,
        };
      });

      await page.getByTestId('pd-empty').click();
      await page.waitForTimeout(550);
      const afterEmpty = await page.evaluate(() => ({
        bodies: window.__tactileStudioTest.getPhysicsStats().totalBodies,
        textureBytes: window.__tactileStudioTest.getTextureStats().totalEstimatedBytes,
      }));
      report.cutModePerf.push({ mode, ...metrics, afterEmpty });
      await ctx.close();
    }

    // 3. 9-viewport responsive matrix (320×568 -> 1920×1080)
    for (const vp of RESPONSIVE_MATRIX) {
      const ctx = await browser.newContext({
        viewport: { width: vp.w, height: vp.h },
        deviceScaleFactor: vp.dpr,
        isMobile: vp.mobile,
        hasTouch: vp.mobile,
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      await page.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__tactileStudioTest));

      const startBox = await page.getByTestId('pd-start-shred').boundingBox();
      const emptyBox = await page.getByTestId('pd-empty').boundingBox();
      const primaryVisibleNoScroll = Boolean(
        startBox &&
          emptyBox &&
          startBox.y >= 0 &&
          startBox.y + startBox.height <= vp.h + 1 &&
          emptyBox.y + emptyBox.height <= vp.h + 1,
      );

      if (
        vp.id === 'android-360x640' ||
        vp.id === 'mobile-390x844' ||
        vp.id === 'landscape-844x390' ||
        vp.id === 'tablet-768x1024'
      ) {
        await page.getByTestId('pd-file-input').setInputFiles([
          fixtures.portrait,
          fixtures.landscape,
          fixtures.square,
        ]);
        await page.waitForTimeout(260);
        await page.screenshot({ path: resolve(EVIDENCE_DIR, `responsive-${vp.id}.png`) });
      }

      report.responsiveMatrix.push({
        viewport: vp.id,
        size: `${String(vp.w)}x${String(vp.h)}`,
        dpr: vp.dpr,
        primaryVisibleNoScroll,
        consoleErrors: errors.length,
      });
      await ctx.close();
    }

    // 4. Full Audio+Video Demo: multi-image extraction + P1 flex + continuous volume + shake/press/empty
    {
      const videoTmp = resolve(EVIDENCE_DIR, '_tmp-w11b-video.webm');
      const audioTmp = resolve(EVIDENCE_DIR, '_tmp-w11b-audio.webm');
      const finalAv = resolve(EVIDENCE_DIR, 'shredly-w1.1b-demo-av.webm');

      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        recordVideo: { dir: EVIDENCE_DIR, size: { width: 1280, height: 800 } },
      });
      const page = await ctx.newPage();
      await page.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__tactileStudioTest));

      // Load 2 distinct aspect-ratio images to demonstrate side tray -> extracting -> P1 flex shredding
      await page.getByTestId('pd-file-input').setInputFiles([fixtures.portrait, fixtures.landscape]);
      await page.waitForSelector('[data-testid="pd-side-tray"]');
      await page.waitForTimeout(200);

      // Unlock audio via real click on volume knob + start recording Web Audio stream
      await page.getByTestId('lab-volume-knob').focus();
      await page.keyboard.press('ArrowUp');
      await page.waitForTimeout(100);

      const audioRecStarted = await page.evaluate(() => {
        const stream = window.__tactileStudioTest?.getAudioCaptureStream();
        if (!stream || typeof MediaRecorder === 'undefined') return false;
        const chunks = [];
        const recorder = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunks.push(ev.data);
        };
        window.__audioRec = { recorder, chunks };
        recorder.start(100);
        return true;
      });

      await page.getByTestId('pd-start-shred').click();
      await waitForSettle(page, 16000);
      await page.getByTestId('pd-shake').click();
      await page.waitForTimeout(650);
      await page.getByTestId('pd-compact').click();
      await page.waitForTimeout(650);
      await page.getByTestId('pd-empty').click();
      await page.waitForTimeout(600);

      let audioBase64 = null;
      if (audioRecStarted) {
        audioBase64 = await page.evaluate(async () => {
          const rec = window.__audioRec;
          if (!rec) return null;
          await new Promise((done) => {
            rec.recorder.onstop = done;
            rec.recorder.stop();
          });
          const blob = new Blob(rec.chunks, { type: 'audio/webm' });
          const buf = await blob.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let bin = '';
          for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
          return btoa(bin);
        });
      }

      const video = page.video();
      await ctx.close();
      if (video) {
        const raw = await video.path();
        await rename(raw, videoTmp);
        if (audioBase64) {
          await writeFile(audioTmp, Buffer.from(audioBase64, 'base64'));
          execFileSync('ffmpeg', [
            '-y',
            '-i',
            videoTmp,
            '-i',
            audioTmp,
            '-map',
            '0:v:0',
            '-map',
            '1:a:0',
            '-c:v',
            'copy',
            '-c:a',
            'copy',
            '-shortest',
            finalAv,
          ]);
          await unlink(videoTmp).catch(() => {});
          await unlink(audioTmp).catch(() => {});
        } else {
          await rename(videoTmp, finalAv);
        }
        report.recordings.push({
          file: 'shredly-w1.1b-demo-av.webm',
          viewport: '1280x800',
          ffprobe: probeMedia(finalAv),
        });
      }
    }

    await writeFile(
      resolve(EVIDENCE_DIR, 'w1.1b-perf-report.json'),
      JSON.stringify(report, null, 2),
      'utf8',
    );
    console.log('W1.1b verification complete! Saved docs/evidence/w1.1/w1.1b-perf-report.json');
  } finally {
    for (const p of Object.values(fixtures)) await unlink(p).catch(() => {});
    await browser?.close();
    server.kill();
    process.exit(0);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
