import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const ROOT = process.cwd();
const EVIDENCE_DIR = resolve(ROOT, 'docs/evidence/w1.1e');
const PORT = 4195;
const BASE_URL = `http://127.0.0.1:${String(PORT)}`;
const DURATION_MS = 10 * 60 * 1000; // Real 10-minute continuous endurance stress test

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

async function waitForJobDone(page, timeoutMs = 10000) {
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

async function run() {
  await mkdir(EVIDENCE_DIR, { recursive: true });
  const server = startDevServer();
  const startedAt = Date.now();
  const modes = ['strip', 'cross', 'micro'];
  const windows = [];
  let runsCompleted = 0;
  let consoleErrors = 0;
  let worstP95 = 0;
  let worstP99 = 0;
  let maxFrameObserved = 0;
  let peakHeapMB = 0;
  let totalEscaped = 0;

  let browser;
  try {
    await waitForServer(`${BASE_URL}/play/shredly`);
    browser = await chromium.launch({
      headless: true,
      args: ['--enable-precise-memory-info'],
    });
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors += 1;
    });
    page.on('pageerror', () => {
      consoleErrors += 1;
    });

    await page.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__tactileStudioTest));

    while (Date.now() - startedAt < DURATION_MS) {
      const mode = modes[runsCompleted % modes.length];
      await page.waitForFunction(
        (m) => {
          const el = document.querySelector(`[data-testid="lab-cut-icon-${m}"]`);
          return el instanceof HTMLButtonElement && !el.disabled;
        },
        mode,
        { timeout: 15000 },
      );
      await page.getByTestId(`lab-cut-icon-${mode}`).click();
      // If idle (no paper queued), load a synthetic sample via pd-load-sample or pd-start-shred
      const hasIdleLoadBtn = await page.getByTestId('pd-load-sample').isVisible().catch(() => false);
      if (hasIdleLoadBtn) {
        await page.getByTestId('pd-load-sample').click();
      } else {
        const s = await page.evaluate(() => window.__tactileStudioTest?.getJobState() ?? null);
        if (s === null || s === 'completed' || s === 'idle') {
          await page.getByTestId('pd-start-shred').click();
        }
      }
      await page.waitForTimeout(150);
      await page.getByTestId('pd-start-shred').click();
      await waitForJobDone(page);
      runsCompleted += 1;

      if (runsCompleted % 4 === 0) {
        const shakeEnabled = await page.getByTestId('pd-shake').isEnabled();
        if (shakeEnabled) await page.getByTestId('pd-shake').click();
        await page.waitForTimeout(350);
      }
      if (runsCompleted % 6 === 0) {
        const compEnabled = await page.getByTestId('pd-compact').isEnabled();
        if (compEnabled) await page.getByTestId('pd-compact').click();
        await page.waitForTimeout(350);
      }
      if (runsCompleted % 8 === 0) {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(180);
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.waitForTimeout(180);
      }
      if (runsCompleted % 5 === 0) {
        const empEnabled = await page.getByTestId('pd-empty').isEnabled();
        if (empEnabled) {
          await page.getByTestId('pd-empty').click();
          await page.waitForTimeout(450);
        }
      }

      const snap = await page.evaluate(() => {
        const t = window.__tactileStudioTest;
        const m = t.getFrameMetrics();
        const p = t.getPhysicsStats();
        const tex = t.getTextureStats();
        const mem = performance.memory;
        return {
          fps: Number((m.fps ?? 0).toFixed(1)),
          p95: Number((m.activeP95FrameMs ?? m.p95FrameMs ?? 0).toFixed(2)),
          p99: Number((m.activeP99FrameMs ?? m.p99FrameMs ?? 0).toFixed(2)),
          maxF: Number((m.maxFrameMs ?? 0).toFixed(2)),
          escaped: p.escapedRecoveryCount ?? 0,
          bodies: p.totalBodies,
          texBytes: tex.totalEstimatedBytes,
          heapMB: mem ? Number((mem.usedJSHeapSize / (1024 * 1024)).toFixed(2)) : 0,
        };
      });

      worstP95 = Math.max(worstP95, snap.p95);
      worstP99 = Math.max(worstP99, snap.p99);
      maxFrameObserved = Math.max(maxFrameObserved, snap.maxF);
      peakHeapMB = Math.max(peakHeapMB, snap.heapMB);
      totalEscaped = Math.max(totalEscaped, snap.escaped);

      if (runsCompleted % 10 === 0) {
        const w = {
          elapsedSec: Math.round((Date.now() - startedAt) / 1000),
          runsCompleted,
          ...snap,
        };
        windows.push(w);
        console.log(
          `[stress] t=${String(w.elapsedSec)}s runs=${String(w.runsCompleted)} fps=${String(w.fps)} p95=${String(w.p95)}ms bodies=${String(w.bodies)} heap=${String(w.heapMB)}MB`,
        );
      }
    }

    // Capture pre-settle diagnostic snapshot before waiting
    const preSettle = await page.evaluate(() => {
      const t = window.__tactileStudioTest;
      const p = t.getPhysicsStats();
      const btn = document.querySelector('[data-testid="pd-empty"]');
      return {
        jobState: t.getJobState(),
        queueCount: t.getPendingQueueCount(),
        awakeBodies: p.awakeBodies,
        totalBodies: p.totalBodies,
        textureBytes: t.getTextureStats().totalEstimatedBytes,
        activeVoices: t.getAudioTelemetry()?.activeVoices ?? 0,
        pdEmptyDisabled: btn instanceof HTMLButtonElement ? btn.disabled : null,
      };
    });
    console.log('[stress] pre-settle snapshot:', JSON.stringify(preSettle));

    // Final settle: allow already-empty bin (pd-empty intentionally disabled when bin is empty!)
    await page.waitForFunction(
      () => {
        const t = window.__tactileStudioTest;
        const p = t.getPhysicsStats();
        const tex = t.getTextureStats().totalEstimatedBytes;
        const jobState = t.getJobState();
        const q = t.getPendingQueueCount();
        const btn = document.querySelector('[data-testid="pd-empty"]');
        const enabled = btn instanceof HTMLButtonElement && !btn.disabled;
        const alreadyEmpty = p.totalBodies === 0 && tex === 0;
        const jobIdle =
          jobState === null ||
          jobState === 'completed' ||
          jobState === 'settled' ||
          jobState === 'idle';
        return q === 0 && jobIdle && (enabled || alreadyEmpty);
      },
      null,
      { timeout: 30000 },
    );
    const needEmpty = await page.evaluate(() => {
      const t = window.__tactileStudioTest;
      return (
        t.getPhysicsStats().totalBodies > 0 ||
        t.getTextureStats().totalEstimatedBytes > 0
      );
    });
    if (needEmpty) {
      await page.getByTestId('pd-empty').click();
    }
    // Wait resource release grace period (dump animation + audio voice release)
    await page.waitForFunction(
      () => {
        const t = window.__tactileStudioTest;
        return (
          t.getPhysicsStats().totalBodies === 0 &&
          t.getTextureStats().totalEstimatedBytes === 0 &&
          (t.getAudioTelemetry()?.activeVoices ?? 0) === 0 &&
          t.getPendingQueueCount() === 0
        );
      },
      null,
      { timeout: 15000 },
    );
    await page.waitForTimeout(300);

    const finalState = await page.evaluate(() => {
      const t = window.__tactileStudioTest;
      const p = t.getPhysicsStats();
      return {
        bodies: p.totalBodies,
        textureBytes: t.getTextureStats().totalEstimatedBytes,
        activeVoices: t.getAudioTelemetry()?.activeVoices ?? 0,
        queueCount: t.getPendingQueueCount(),
        jobState: t.getJobState(),
        escapedRecoveryCount: p.escapedRecoveryCount,
        escapeEvents: p.escapeEvents ?? [],
      };
    });

    const elapsedMs = Date.now() - startedAt;
    const summary = {
      generatedAt: new Date().toISOString(),
      status:
        finalState.bodies === 0 &&
        finalState.textureBytes === 0 &&
        finalState.activeVoices === 0 &&
        finalState.queueCount === 0 &&
        consoleErrors === 0
          ? 'PASS'
          : 'FAIL',
      elapsedMs,
      runsCompleted,
      consoleErrors,
      worstActiveP95FrameMs: worstP95,
      worstP99FrameMs: worstP99,
      maxFrameMsObserved: maxFrameObserved,
      peakJSHeapMB: peakHeapMB,
      escapedRecoveryCount: totalEscaped,
      preSettleSnapshot: preSettle,
      finalStateAfterEmpty: finalState,
      windows,
    };

    await writeFile(
      resolve(EVIDENCE_DIR, 'stress-10min-report.json'),
      JSON.stringify(summary, null, 2),
      'utf8',
    );
    console.log(
      `10-min stress complete [${summary.status}]: ${String(runsCompleted)} runs in ${String(elapsedMs)}ms, errors=${String(consoleErrors)}, escapes=${String(totalEscaped)}, finalBodies=${String(finalState.bodies)}, finalTex=${String(finalState.textureBytes)}, finalVoices=${String(finalState.activeVoices)}, finalQueue=${String(finalState.queueCount)}`,
    );
    if (summary.status !== 'PASS') {
      process.exitCode = 1;
    }
    await ctx.close();
  } finally {
    await browser?.close();
    server.kill();
    process.exit(process.exitCode ?? 0);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
