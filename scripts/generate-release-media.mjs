import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const ROOT = path.resolve(import.meta.dirname, '..');
const MEDIA_DIR = path.join(ROOT, 'docs', 'media');
const TMP_DIR = path.join(ROOT, 'test-results', 'release-media-tmp');
const CAPTURE_OUT_DIR = path.join(TMP_DIR, 'capture-build');

fs.mkdirSync(MEDIA_DIR, { recursive: true });
fs.mkdirSync(TMP_DIR, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i] ?? 0;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Generate clean, colorful, synthetic "receipt / memo / blueprint" PNGs in memory */
function makeSyntheticDocPng(width, height, bgRgb, stripeRgb, accentRgb) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;

  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0;
    for (let x = 0; x < width; x += 1) {
      const idx = y * stride + 1 + x * 3;
      let col = bgRgb;
      // Top header bar
      if (y > height * 0.06 && y < height * 0.14 && x > width * 0.1 && x < width * 0.9) {
        col = accentRgb;
      } else if (
        x > width * 0.1 &&
        x < width * 0.88 &&
        y > height * 0.22 &&
        y < height * 0.86 &&
        y % 26 > 10 &&
        y % 26 < 17
      ) {
        // Synthetic horizontal "text" bars
        const rowLen = ((Math.floor(y / 26) * 37) % 35) / 100;
        if (x < width * (0.48 + rowLen)) col = stripeRgb;
      } else if (x < 6 || x >= width - 6 || y < 6 || y >= height - 6) {
        col = stripeRgb;
      }
      raw[idx] = col[0];
      raw[idx + 1] = col[1];
      raw[idx + 2] = col[2];
    }
  }
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const res = await fetch(url);
        if (res.ok) return resolve();
      } catch {
        // retry
      }
      if (Date.now() - start > timeoutMs) return reject(new Error(`Server timeout: ${url}`));
      setTimeout(tick, 250);
    };
    void tick();
  });
}

function dataUrl(filePath) {
  const b64 = fs.readFileSync(filePath).toString('base64');
  return `data:image/png;base64,${b64}`;
}

async function renderBrandCard(browser, { width, height, outPath, html }) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.screenshot({ path: outPath });
  await ctx.close();
}

async function run() {
  const docWarm = makeSyntheticDocPng(420, 560, [247, 241, 229], [160, 148, 130], [217, 93, 57]);
  const docMint = makeSyntheticDocPng(420, 560, [232, 244, 238], [108, 146, 130], [56, 132, 102]);
  const docNote = makeSyntheticDocPng(420, 560, [252, 243, 212], [176, 152, 92], [198, 126, 46]);

  console.log('[1/5] Building temporary local capture bundle (does NOT touch dist/)...');
  fs.rmSync(CAPTURE_OUT_DIR, { recursive: true, force: true });
  execFileSync('npx', ['vite', 'build', '--outDir', CAPTURE_OUT_DIR], {
    cwd: ROOT,
    shell: true,
    env: { ...process.env, VITE_ENABLE_TEST_HOOKS: 'true' },
    stdio: 'pipe',
  });

  const port = 4189;
  const baseUrl = `http://127.0.0.1:${port}`;
  const previewProc = spawn(
    'npx',
    ['vite', 'preview', '--outDir', CAPTURE_OUT_DIR, '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: ROOT, shell: true, stdio: 'pipe' },
  );

  const browser = await chromium.launch({ headless: true });
  try {
    await waitForServer(baseUrl);
    console.log(`[2/5] Capturing curated screenshots from ${baseUrl}...`);

    // Desktop Home
    const deskCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const desk = await deskCtx.newPage();
    await desk.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    await desk.waitForSelector('[data-testid="studio-home"]');
    await desk.screenshot({ path: path.join(MEDIA_DIR, 'screenshot-home-desktop.png') });

    // Mobile Home & Shredly
    const mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mob = await mobCtx.newPage();
    await mob.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    await mob.waitForSelector('[data-testid="studio-home"]');
    await mob.screenshot({ path: path.join(MEDIA_DIR, 'screenshot-home-mobile.png') });
    await mob.click('[data-testid="launch-shredly"]');
    await mob.waitForSelector('[data-testid="shredly-plan-d"]');
    await mob.setInputFiles('[data-testid="pd-file-input"]', {
      name: 'synthetic-warm.png',
      mimeType: 'image/png',
      buffer: docWarm,
    });
    await mob.waitForSelector('[data-testid="pd-eject-paper"]');
    await mob.click('[data-testid="pd-start-shred"]');
    await mob.waitForTimeout(2000);
    await mob.screenshot({ path: path.join(MEDIA_DIR, 'screenshot-shredly-mobile.png') });
    await mobCtx.close();

    // Desktop Shredly feature screenshots (queue, strip, cross, micro, compaction)
    await desk.click('[data-testid="launch-shredly"]');
    await desk.waitForSelector('[data-testid="shredly-plan-d"]');
    await desk.setInputFiles('[data-testid="pd-file-input"]', [
      { name: 'synthetic-warm.png', mimeType: 'image/png', buffer: docWarm },
      { name: 'synthetic-mint.png', mimeType: 'image/png', buffer: docMint },
      { name: 'synthetic-note.png', mimeType: 'image/png', buffer: docNote },
    ]);
    await desk.waitForSelector('[data-testid="pd-eject-paper"]');
    await desk.waitForTimeout(400);
    await desk.screenshot({ path: path.join(MEDIA_DIR, 'screenshot-queue.png') });

    // Strip mode feeding
    await desk.click('[data-testid="pd-start-shred"]');
    await desk.waitForTimeout(1900);
    await desk.screenshot({ path: path.join(MEDIA_DIR, 'screenshot-strip.png') });
    await desk.waitForTimeout(1800);
    await desk.screenshot({ path: path.join(MEDIA_DIR, 'screenshot-shredly-desktop.png') });

    // Switch to cross-cut mode on a fresh Shredly page so the bin shows pure cross-cut
    await desk.goto(`${baseUrl}/play/shredly`, { waitUntil: 'networkidle' });
    await desk.waitForSelector('[data-testid="shredly-plan-d"]');
    const modeKnob = desk.locator('[data-testid="pd-mode-knob"], [data-testid="pd-cut-mode-cross"]').first();
    if (await desk.locator('[data-testid="pd-cut-mode-cross"]').count()) {
      await desk.click('[data-testid="pd-cut-mode-cross"]');
    } else if (await modeKnob.count()) {
      await modeKnob.click();
    }
    await desk.waitForTimeout(250);
    await desk.setInputFiles('[data-testid="pd-file-input"]', {
      name: 'synthetic-cross.png',
      mimeType: 'image/png',
      buffer: docMint,
    });
    await desk.waitForSelector('[data-testid="pd-eject-paper"]');
    await desk.click('[data-testid="pd-start-shred"]');
    await desk.waitForTimeout(2500);
    await desk.screenshot({ path: path.join(MEDIA_DIR, 'screenshot-cross.png') });

    // Switch to micro-cut mode on a fresh Shredly page so the bin shows pure micro-cut
    await desk.goto(`${baseUrl}/play/shredly`, { waitUntil: 'networkidle' });
    await desk.waitForSelector('[data-testid="shredly-plan-d"]');
    if (await desk.locator('[data-testid="pd-cut-mode-micro"]').count()) {
      await desk.click('[data-testid="pd-cut-mode-micro"]');
    } else if (await modeKnob.count()) {
      await modeKnob.click();
      await modeKnob.click();
    }
    await desk.waitForTimeout(250);
    await desk.setInputFiles('[data-testid="pd-file-input"]', {
      name: 'synthetic-micro.png',
      mimeType: 'image/png',
      buffer: docNote,
    });
    await desk.waitForSelector('[data-testid="pd-eject-paper"]');
    await desk.click('[data-testid="pd-start-shred"]');
    await desk.waitForTimeout(2500);
    await desk.screenshot({ path: path.join(MEDIA_DIR, 'screenshot-micro.png') });

    // Compaction / Shake screenshot
    const shakeBtn = desk.locator('[data-testid="pd-shake"]');
    const compactBtn = desk.locator('[data-testid="pd-compact"]');
    if (await shakeBtn.isEnabled()) await shakeBtn.click();
    await desk.waitForTimeout(700);
    if (await compactBtn.isEnabled()) await compactBtn.click();
    await desk.waitForTimeout(900);
    await desk.screenshot({ path: path.join(MEDIA_DIR, 'screenshot-compaction.png') });
    await deskCtx.close();

    // --- 3. Record REAL 1.0x Audio + Video demo-av.mp4 ---
    console.log('[3/5] Recording real 1.0x demo-av.mp4 with Web Audio ASMR soundtrack...');
    const recDir = path.join(TMP_DIR, 'rec');
    fs.mkdirSync(recDir, { recursive: true });
    const recCtx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      recordVideo: { dir: recDir, size: { width: 1280, height: 720 } },
    });
    const rp = await recCtx.newPage();
    await rp.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    await rp.waitForSelector('[data-testid="studio-home"]');
    await rp.waitForTimeout(1600);

    await rp.click('[data-testid="launch-shredly"]');
    await rp.waitForSelector('[data-testid="shredly-plan-d"]');
    await rp.waitForTimeout(600);

    // Start in-page real Web Audio MediaRecorder
    const audioRecStarted = await rp.evaluate(() => {
      const stream = window.__tactileStudioTest?.getAudioCaptureStream();
      if (!stream || typeof MediaRecorder === 'undefined') return false;
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const chunks = [];
      const recorder = new MediaRecorder(stream, { mimeType: mime });
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      recorder.start(100);
      window.__w27cAudioRec = { recorder, chunks };
      return true;
    });

    // Load 3 synthetic docs (show queue)
    await rp.setInputFiles('[data-testid="pd-file-input"]', [
      { name: 'synthetic-warm.png', mimeType: 'image/png', buffer: docWarm },
      { name: 'synthetic-mint.png', mimeType: 'image/png', buffer: docMint },
      { name: 'synthetic-note.png', mimeType: 'image/png', buffer: docNote },
    ]);
    await rp.waitForSelector('[data-testid="pd-eject-paper"]');
    await rp.waitForTimeout(2200);

    // Start sequential shredding (real 1.0x speed!)
    await rp.click('[data-testid="pd-start-shred"]');
    await rp.waitForTimeout(9000);

    // Shake & Compact
    const rShake = rp.locator('[data-testid="pd-shake"]');
    const rCompact = rp.locator('[data-testid="pd-compact"]');
    const rEmpty = rp.locator('[data-testid="pd-empty"]');
    if (await rShake.isEnabled()) {
      await rShake.click();
      await rp.waitForTimeout(1800);
    }
    if (await rCompact.isEnabled()) {
      await rCompact.click();
      await rp.waitForTimeout(2000);
    }
    if (await rEmpty.isEnabled()) {
      await rEmpty.click();
      await rp.waitForTimeout(2200);
    }
    await rp.waitForTimeout(800);

    let audioBase64 = null;
    if (audioRecStarted) {
      audioBase64 = await rp.evaluate(async () => {
        const rec = window.__w27cAudioRec;
        if (!rec) return null;
        await new Promise((res) => {
          rec.recorder.onstop = res;
          rec.recorder.stop();
        });
        const blob = new Blob(rec.chunks, { type: 'audio/webm' });
        const buf = new Uint8Array(await blob.arrayBuffer());
        let bin = '';
        for (let i = 0; i < buf.length; i += 1) bin += String.fromCharCode(buf[i]);
        return btoa(bin);
      });
    }

    const videoObj = rp.video();
    await recCtx.close();
    const rawVideoPath = await videoObj.path();
    const rawAudioPath = path.join(TMP_DIR, 'audio.webm');
    const mp4Path = path.join(MEDIA_DIR, 'demo-av.mp4');
    const gifPath = path.join(MEDIA_DIR, 'demo.gif');

    if (audioBase64) {
      fs.writeFileSync(rawAudioPath, Buffer.from(audioBase64, 'base64'));
      execFileSync('ffmpeg', [
        '-y',
        '-i', rawVideoPath,
        '-i', rawAudioPath,
        '-c:v', 'libx264',
        '-preset', 'medium',
        '-crf', '24',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-ar', '48000',
        '-movflags', '+faststart',
        '-shortest',
        mp4Path,
      ], { stdio: 'pipe' });
    } else {
      throw new Error('FAILED to capture live Web Audio track! Refusing to produce silent demo-av.mp4.');
    }

    // Generate high-quality lightweight GIF (9s starting at 4.5s, 720px wide, 10fps)
    const palettePath = path.join(TMP_DIR, 'palette.png');
    execFileSync('ffmpeg', [
      '-y', '-ss', '4.5', '-t', '9', '-i', mp4Path,
      '-vf', 'fps=10,scale=720:-1:flags=lanczos,palettegen=max_colors=128',
      palettePath,
    ], { stdio: 'pipe' });
    execFileSync('ffmpeg', [
      '-y', '-ss', '4.5', '-t', '9', '-i', mp4Path, '-i', palettePath,
      '-lavfi', 'fps=10,scale=720:-1:flags=lanczos [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=3',
      gifPath,
    ], { stdio: 'pipe' });

    // --- 4. Render Brand Banner (1280x360) & Social Preview (1280x640) ---
    console.log('[4/5] Generating banner.png (1280x360) and social-preview.png (1280x640)...');
    const shredlyShotUrl = dataUrl(path.join(MEDIA_DIR, 'screenshot-strip.png'));
    const mobileShotUrl = dataUrl(path.join(MEDIA_DIR, 'screenshot-shredly-mobile.png'));

    await renderBrandCard(browser, {
      width: 1280,
      height: 360,
      outPath: path.join(MEDIA_DIR, 'banner.png'),
      html: `<!doctype html><html><body style="margin:0;font-family:system-ui,-apple-system,sans-serif;background:radial-gradient(circle at 80% 30%, #2f2a24 0%, #171513 62%, #11100e 100%);color:#f4ede3;display:flex;align-items:center;justify-content:space-between;padding:0 56px;height:360px;box-sizing:border-box;overflow:hidden;">
        <div style="max-width:600px;">
          <div style="display:flex;align-items:center;gap:12px;margin-bottom:14px;">
            <span style="width:14px;height:14px;border-radius:50%;background:#d95d39;box-shadow:0 0 18px rgba(217,93,57,.7);display:inline-block;"></span>
            <span style="font-size:13px;letter-spacing:.22em;text-transform:uppercase;color:#d6c9b8;">TACTILE STUDIO · v0.2.0</span>
          </div>
          <h1 style="margin:0;font-size:58px;line-height:1.05;letter-spacing:-.02em;font-weight:800;">Tactile Studio</h1>
          <p style="margin:12px 0 18px;font-size:21px;color:#e8dfd1;opacity:.92;">A little world of tactile satisfaction.</p>
          <div style="display:flex;gap:10px;font-size:13px;color:#e8dfd1;">
            <span style="padding:5px 12px;border-radius:999px;background:rgba(217,93,57,.2);border:1px solid rgba(217,93,57,.5);">Shredly · Available Now</span>
            <span style="padding:5px 12px;border-radius:999px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.16);">100% Local · Offline PWA</span>
            <span style="padding:5px 12px;border-radius:999px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.16);">Zero Uploads</span>
          </div>
        </div>
        <div style="display:flex;align-items:flex-end;gap:14px;">
          <img src="${shredlyShotUrl}" style="width:410px;height:256px;object-fit:cover;border-radius:14px;border:1px solid rgba(255,255,255,.14);box-shadow:0 24px 50px rgba(0,0,0,.55);" />
        </div>
      </body></html>`,
    });

    await renderBrandCard(browser, {
      width: 1280,
      height: 640,
      outPath: path.join(MEDIA_DIR, 'social-preview.png'),
      html: `<!doctype html><html><body style="margin:0;font-family:system-ui,-apple-system,sans-serif;background:radial-gradient(circle at 75% 28%, #312b25 0%, #181614 60%, #100f0d 100%);color:#f4ede3;display:flex;align-items:center;justify-content:space-between;padding:0 64px;height:640px;box-sizing:border-box;overflow:hidden;">
        <div style="max-width:520px;">
          <div style="display:flex;align-items:center;gap:12px;margin-bottom:20px;">
            <span style="width:16px;height:16px;border-radius:50%;background:#d95d39;box-shadow:0 0 22px rgba(217,93,57,.75);display:inline-block;"></span>
            <span style="font-size:15px;letter-spacing:.22em;text-transform:uppercase;color:#d6c9b8;">DIGITAL TACTILE WORKBENCH</span>
          </div>
          <h1 style="margin:0;font-size:66px;line-height:1.05;letter-spacing:-.025em;font-weight:800;">Tactile Studio</h1>
          <p style="margin:18px 0 26px;font-size:25px;line-height:1.35;color:#e8dfd1;">A little world of tactile satisfaction. Realistic physics, interactive ASMR, and offline PWA.</p>
          <div style="display:flex;flex-wrap:wrap;gap:10px;font-size:14px;color:#f3ede3;">
            <span style="padding:7px 14px;border-radius:999px;background:rgba(217,93,57,.22);border:1px solid rgba(217,93,57,.55);">Flagship #1: Shredly</span>
            <span style="padding:7px 14px;border-radius:999px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.18);">MIT License</span>
            <span style="padding:7px 14px;border-radius:999px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.18);">tactilestudio.joopererer.com</span>
          </div>
        </div>
        <div style="position:relative;width:540px;height:420px;">
          <img src="${shredlyShotUrl}" style="width:500px;height:312px;object-fit:cover;border-radius:16px;border:1px solid rgba(255,255,255,.16);box-shadow:0 28px 60px rgba(0,0,0,.6);position:absolute;top:24px;left:0;" />
          <img src="${mobileShotUrl}" style="width:142px;height:306px;object-fit:cover;border-radius:18px;border:2px solid rgba(255,255,255,.22);box-shadow:0 24px 48px rgba(0,0,0,.72);position:absolute;bottom:0;right:0;" />
        </div>
      </body></html>`,
    });

    // --- 5. Verify ffprobe & volumedetect + write SHA256SUMS.txt ---
    console.log('[5/5] Verifying demo-av.mp4 with ffprobe/ffmpeg and generating SHA256SUMS.txt...');
    const probeJson = execFileSync('ffprobe', [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', mp4Path,
    ], { encoding: 'utf8' });
    const probe = JSON.parse(probeJson);
    const hasVideo = probe.streams.some((s) => s.codec_type === 'video');
    const hasAudio = probe.streams.some((s) => s.codec_type === 'audio');
    const volOut = (() => {
      try {
        execFileSync('ffmpeg', ['-i', mp4Path, '-af', 'volumedetect', '-f', 'null', '-'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        return '';
      } catch (e) {
        return String(e.stderr ?? '');
      }
    })();
    const mediaFiles = fs.readdirSync(MEDIA_DIR)
      .filter((f) => f !== 'SHA256SUMS.txt' && !f.startsWith('.'))
      .sort();
    const sums = mediaFiles.map((f) => {
      const h = crypto.createHash('sha256').update(fs.readFileSync(path.join(MEDIA_DIR, f))).digest('hex');
      return `${h}  ${f}`;
    });
    fs.writeFileSync(path.join(MEDIA_DIR, 'SHA256SUMS.txt'), `${sums.join('\n')}\n`, 'utf8');

    const mp4MB = +(fs.statSync(mp4Path).size / 1048576).toFixed(2);
    const gifMB = +(fs.statSync(gifPath).size / 1048576).toFixed(2);
    console.log(JSON.stringify({
      hasVideo,
      hasAudio,
      durationSec: Number(probe.format.duration).toFixed(2),
      mp4MB,
      gifMB,
      streams: probe.streams.map((s) => ({ type: s.codec_type, codec: s.codec_name, w: s.width, h: s.height, sr: s.sample_rate, ch: s.channels })),
      mediaCount: mediaFiles.length,
      volSnippet: volOut.split('\n').filter((l) => /mean_volume|max_volume/.test(l)),
    }, null, 2));
  } finally {
    await browser.close();
    previewProc.kill();
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
