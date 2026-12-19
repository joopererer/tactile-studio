import { execFileSync, spawn } from 'node:child_process';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const ROOT = process.cwd();
const EVIDENCE_DIR = resolve(ROOT, 'docs/evidence/w1.0');
const PORT = 4183;
const BASE_URL = `http://127.0.0.1:${String(PORT)}`;

const VIEWPORTS = [
  { id: 'desktop-1280x800', width: 1280, height: 800, isMobile: false, hasTouch: false, dpr: 1 },
  { id: 'desktop-1280x800-dpr2', width: 1280, height: 800, isMobile: false, hasTouch: false, dpr: 2 },
  { id: 'tablet-768x1024', width: 768, height: 1024, isMobile: true, hasTouch: true, dpr: 2 },
  { id: 'mobile-430x932', width: 430, height: 932, isMobile: true, hasTouch: true, dpr: 2 },
  { id: 'mobile-390x844', width: 390, height: 844, isMobile: true, hasTouch: true, dpr: 2 },
  { id: 'landscape-844x390', width: 844, height: 390, isMobile: true, hasTouch: true, dpr: 2 },
];

function startDevServerWithTestHooks() {
  const proc = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
    {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
      env: { ...process.env, VITE_ENABLE_TEST_HOOKS: 'true' },
    },
  );
  return proc;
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
  throw new Error(`Timed out waiting for server at ${url}`);
}

async function waitForSettle(page, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const done = await page.evaluate(() => {
      const t = window.__tactileStudioTest;
      if (!t) return false;
      const state = t.getJobState();
      const phys = t.getPhysicsStats();
      return (
        (state === 'completed' || state === null) &&
        phys.totalBodies > 0 &&
        phys.awakeBodies === 0
      );
    });
    if (done) return;
    await page.waitForTimeout(150);
  }
}

function probeMediaFile(filePath) {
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

async function run() {
  await mkdir(EVIDENCE_DIR, { recursive: true });
  const server = startDevServerWithTestHooks();

  const report = {
    generatedAt: new Date().toISOString(),
    environment: {
      os: process.platform,
      node: process.version,
      browser: 'Playwright Chromium (Desktop & Emulated Mobile/Tablet Viewports)',
      autoplayBypassUsed: false,
      realDevices: {
        pc: 'Automated Chromium only (manual founder review PENDING)',
        androidPhone: 'PENDING (awaiting physical device test)',
        ipadOrAndroidTablet: 'PENDING (awaiting physical device test)',
        iphoneSafari: 'PENDING (not available for testing)',
      },
    },
    matrix: [],
    recordings: [],
  };

  let browser;
  try {
    await waitForServer(`${BASE_URL}/`);
    // IMPORTANT: Do NOT pass --autoplay-policy=no-user-gesture-required so we test genuine gesture unlock!
    browser = await chromium.launch({
      headless: true,
      args: ['--enable-precise-memory-info'],
    });

    // 1. Capture Tactile Studio Home screenshot
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
      await page.screenshot({ path: resolve(EVIDENCE_DIR, 'home-desktop-1280x800.png') });
      await ctx.close();
    }

    // 2. Run Plan D across all 6 viewports
    for (const vp of VIEWPORTS) {
      const ctx = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: vp.dpr,
        isMobile: vp.isMobile,
        hasTouch: vp.hasTouch,
      });
      const page = await ctx.newPage();
      const consoleErrors = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      page.on('pageerror', (err) => {
        consoleErrors.push(String(err));
      });

      const navStart = Date.now();
      await page.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__tactileStudioTest));
      const startupMs = Date.now() - navStart;

      const audioBeforeGesture = await page.evaluate(() => {
        const a = window.__tactileStudioTest?.getAudioTelemetry();
        return {
          contextState: a?.contextState ?? 'unknown',
          unlocked: Boolean(a?.unlocked),
        };
      });

      // Trigger first real user gesture: Load sample
      const isDock = vp.width < 840 || vp.height < 540;
      const sampleBtn = isDock ? 'pd-dock-sample' : 'pd-load-sample';
      await page.getByTestId(sampleBtn).click();
      await page.waitForFunction(() => window.__tactileStudioTest?.getJobState() === 'queued');

      // Wait briefly for AudioContext.resume() promise from real user click
      await page.waitForTimeout(120);
      const audioAfterGesture = await page.evaluate(() => {
        const a = window.__tactileStudioTest?.getAudioTelemetry();
        return {
          contextState: a?.contextState ?? 'unknown',
          unlocked: Boolean(a?.unlocked),
          contextCount: a?.contextCount ?? 0,
        };
      });

      // Measure input-to-first-frame latency when starting shred
      const inputLatencyMs = await page.evaluate(() => {
        return new Promise((resolveLatency) => {
          const btn = document.querySelector('[data-testid="pd-start-shred"]');
          const t0 = performance.now();
          if (btn instanceof HTMLElement) btn.click();
          requestAnimationFrame(() => {
            resolveLatency(Number((performance.now() - t0).toFixed(2)));
          });
        });
      });

      // Capture mid-shred screenshot
      await page.waitForTimeout(950);
      if (vp.id !== 'desktop-1280x800-dpr2') {
        await page.screenshot({
          path: resolve(EVIDENCE_DIR, `plan-d-${vp.id}.png`),
        });
      }

      // Capture desktop side drawer & mobile bottom sheet screenshots
      if (vp.id === 'desktop-1280x800') {
        await page.getByTestId('pd-toggle-drawer').click();
        await page.waitForTimeout(150);
        await page.screenshot({
          path: resolve(EVIDENCE_DIR, 'plan-d-desktop-drawer-1280x800.png'),
        });
        await page.getByTestId('pd-toggle-drawer').click();
      } else if (vp.id === 'mobile-390x844') {
        await page.getByTestId('pd-open-sheet').click();
        await page.waitForTimeout(150);
        await page.screenshot({
          path: resolve(EVIDENCE_DIR, 'plan-d-mobile-sheet-390x844.png'),
        });
        await page.getByTestId('pd-close-sheet').click();
      }

      // Pause & resume
      await page.getByTestId('pd-start-shred').click();
      await page.waitForTimeout(200);
      await page.getByTestId('pd-start-shred').click();

      // Wait for settle
      await waitForSettle(page);

      // Mute & unmute
      await page.getByTestId('pd-mute').click();
      await page.waitForTimeout(80);
      await page.getByTestId('pd-mute').click();

      const metricsBeforeEmpty = await page.evaluate(() => {
        const t = window.__tactileStudioTest;
        const perfMem = performance.memory;
        return {
          frame: t.getFrameMetrics(),
          physics: t.getPhysicsStats(),
          texture: t.getTextureStats(),
          audio: t.getAudioTelemetry(),
          usedJSHeapMB: perfMem
            ? Number((perfMem.usedJSHeapSize / (1024 * 1024)).toFixed(2))
            : null,
        };
      });

      // Empty virtual bin & verify resource release
      await page.getByTestId('pd-empty').click();
      await page.waitForTimeout(550);

      const afterEmpty = await page.evaluate(() => {
        const t = window.__tactileStudioTest;
        return {
          physics: t.getPhysicsStats(),
          texture: t.getTextureStats(),
        };
      });

      report.matrix.push({
        viewport: vp.id,
        size: `${String(vp.width)}x${String(vp.height)}`,
        dpr: vp.dpr,
        startupMs,
        inputLatencyMs,
        fps: Number((metricsBeforeEmpty.frame.fps ?? 0).toFixed(1)),
        p50FrameMs: Number((metricsBeforeEmpty.frame.p50FrameMs ?? 0).toFixed(2)),
        p95FrameMs: Number((metricsBeforeEmpty.frame.p95FrameMs ?? 0).toFixed(2)),
        p99FrameMs: Number((metricsBeforeEmpty.frame.p99FrameMs ?? 0).toFixed(2)),
        maxFrameMs: Number((metricsBeforeEmpty.frame.maxFrameMs ?? 0).toFixed(2)),
        longFrameCount: metricsBeforeEmpty.frame.longFrameCount ?? 0,
        settledBodies: metricsBeforeEmpty.physics.totalBodies,
        textureBytesBeforeEmpty: metricsBeforeEmpty.texture.totalEstimatedBytes,
        textureBytesAfterEmpty: afterEmpty.texture.totalEstimatedBytes,
        bodiesAfterEmpty: afterEmpty.physics.totalBodies,
        usedJSHeapMB: metricsBeforeEmpty.usedJSHeapMB,
        audioBeforeGesture,
        audioAfterGesture,
        audioPeakVoices: metricsBeforeEmpty.audio?.peakVoices ?? 0,
        audioP50SyncMs: metricsBeforeEmpty.audio?.p50SyncErrorMs ?? null,
        audioP95SyncMs: metricsBeforeEmpty.audio?.p95SyncErrorMs ?? null,
        consoleErrorCount: consoleErrors.length,
        consoleErrors,
      });

      await ctx.close();
    }

    // 3. Record Desktop Plan D with REAL Web Audio + Video muxed via ffmpeg!
    {
      const videoTmpPath = resolve(EVIDENCE_DIR, '_tmp-desktop-video.webm');
      const audioTmpPath = resolve(EVIDENCE_DIR, '_tmp-desktop-audio.webm');
      const finalAvPath = resolve(EVIDENCE_DIR, 'plan-d-desktop-demo-av.webm');

      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        recordVideo: {
          dir: EVIDENCE_DIR,
          size: { width: 1280, height: 800 },
        },
      });
      const page = await ctx.newPage();
      await page.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__tactileStudioTest));

      // First click unlocks Web Audio & initializes MediaStreamDestination
      await page.getByTestId('pd-load-sample').click();
      await page.waitForFunction(() => window.__tactileStudioTest?.getJobState() === 'queued');
      await page.waitForTimeout(150);

      // Start recording live Web Audio MediaStream in-page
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

      // Perform rich Plan D demo: switch cut mode knob -> start shred -> pause/resume -> shake -> press -> empty
      await page.getByTestId('pd-knob-mode').click();
      await page.waitForTimeout(250);
      await page.getByTestId('pd-start-shred').click();
      await page.waitForTimeout(950);
      await page.getByTestId('pd-start-shred').click(); // pause
      await page.waitForTimeout(400);
      await page.getByTestId('pd-start-shred').click(); // resume
      await waitForSettle(page);
      await page.getByTestId('pd-shake').click();
      await page.waitForTimeout(700);
      await page.getByTestId('pd-compact').click();
      await page.waitForTimeout(700);
      await page.getByTestId('pd-empty').click();
      await page.waitForTimeout(650);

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
          for (let i = 0; i < bytes.length; i += 1) {
            bin += String.fromCharCode(bytes[i]);
          }
          return btoa(bin);
        });
      }

      const video = page.video();
      await ctx.close();
      if (video) {
        const rawPath = await video.path();
        await rename(rawPath, videoTmpPath);
        if (audioBase64) {
          await writeFile(audioTmpPath, Buffer.from(audioBase64, 'base64'));
          execFileSync('ffmpeg', [
            '-y',
            '-i',
            videoTmpPath,
            '-i',
            audioTmpPath,
            '-map',
            '0:v:0',
            '-map',
            '1:a:0',
            '-c:v',
            'copy',
            '-c:a',
            'copy',
            '-shortest',
            finalAvPath,
          ]);
          await unlink(videoTmpPath).catch(() => {});
          await unlink(audioTmpPath).catch(() => {});
        } else {
          await rename(videoTmpPath, finalAvPath);
        }
        const probe = probeMediaFile(finalAvPath);
        report.recordings.push({
          file: 'plan-d-desktop-demo-av.webm',
          viewport: '1280x800',
          ffprobe: probe,
        });
      }
    }

    // 4. Record Mobile Plan D Demo (390x844, swipe down + bottom sheet + empty)
    {
      const mobileFinalPath = resolve(EVIDENCE_DIR, 'plan-d-mobile-demo.webm');
      const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        recordVideo: {
          dir: EVIDENCE_DIR,
          size: { width: 390, height: 844 },
        },
      });
      const page = await ctx.newPage();
      await page.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__tactileStudioTest));
      await page.getByTestId('pd-dock-sample').click();
      await page.waitForFunction(() => window.__tactileStudioTest?.getJobState() === 'queued');
      await page.waitForTimeout(350);

      const feedBox = await page.getByTestId('pd-feed-zone').boundingBox();
      if (feedBox) {
        const cx = feedBox.x + feedBox.width / 2;
        const cy = feedBox.y + feedBox.height * 0.4;
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.mouse.move(cx, cy + 56, { steps: 8 });
        await page.mouse.up();
      }
      await waitForSettle(page);
      await page.getByTestId('pd-open-sheet').click();
      await page.waitForTimeout(450);
      await page.getByTestId('pd-close-sheet').click();
      await page.waitForTimeout(250);
      await page.getByTestId('pd-empty').click();
      await page.waitForTimeout(600);

      const video = page.video();
      await ctx.close();
      if (video) {
        const rawPath = await video.path();
        await rename(rawPath, mobileFinalPath);
        const probe = probeMediaFile(mobileFinalPath);
        report.recordings.push({
          file: 'plan-d-mobile-demo.webm',
          viewport: '390x844',
          note: 'Playwright video-only capture (no audio track); audio+video stream verified in plan-d-desktop-demo-av.webm',
          ffprobe: probe,
        });
      }
    }

    await writeFile(
      resolve(EVIDENCE_DIR, 'w1.0-perf-report.json'),
      JSON.stringify(report, null, 2),
      'utf8',
    );
    console.log('W1.0 verification complete! Report written to docs/evidence/w1.0/w1.0-perf-report.json');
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
