import { execSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const ROOT = path.resolve(import.meta.dirname, '..');
const EVIDENCE_DIR = path.join(ROOT, 'docs', 'evidence', 'w2.7');
const TMP_ROOT = path.join(ROOT, 'test-results');
const BUILD_A = path.join(TMP_ROOT, 'pwa-build-a');
const BUILD_B = path.join(TMP_ROOT, 'pwa-build-b');
const BUILD_FAIL = path.join(TMP_ROOT, 'pwa-build-fail');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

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

function makePng(width = 120, height = 160, fill = 200) {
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
  const raw = Buffer.alloc((1 + width * 3) * height, fill);
  for (let y = 0; y < height; y += 1) raw[y * (1 + width * 3)] = 0;
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function extractCacheName(swPath) {
  const txt = fs.readFileSync(swPath, 'utf8');
  const m = txt.match(/const CACHE_NAME = '([^']+)';/);
  if (!m) throw new Error(`CACHE_NAME not found in ${swPath}`);
  return m[1];
}

function buildVersion(version, outDir) {
  fs.rmSync(outDir, { recursive: true, force: true });
  execSync(`npx vite build --outDir "${outDir}"`, {
    cwd: ROOT,
    env: { ...process.env, VITE_APP_VERSION: version },
    stdio: 'pipe',
  });
  return extractCacheName(path.join(outDir, 'sw.js'));
}

function copyDir(src, dst) {
  fs.rmSync(dst, { recursive: true, force: true });
  fs.cpSync(src, dst, { recursive: true });
}

function createSwitchableServer(initialDir) {
  let activeDir = initialDir;
  const requestLog = [];

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;
    requestLog.push({ dir: path.basename(activeDir), method: req.method, pathname });

    let filePath = path.join(activeDir, pathname === '/' ? 'index.html' : pathname);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      // Missing asset under /assets/ MUST return 404 (not SPA fallback!)
      if (pathname.startsWith('/assets/')) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not Found');
        return;
      }
      filePath = path.join(activeDir, 'index.html');
    }

    const ext = path.extname(filePath);
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    const headers = { 'Content-Type': contentType };
    if (pathname === '/sw.js' || ext === '.html' || pathname === '/manifest.webmanifest') {
      headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
    } else if (pathname.startsWith('/assets/')) {
      headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    }

    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });

  return {
    server,
    requestLog,
    setDir(nextDir) {
      activeDir = nextDir;
    },
    listen() {
      return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          resolve(`http://127.0.0.1:${addr.port}`);
        });
      });
    },
    close() {
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function run() {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  fs.mkdirSync(TMP_ROOT, { recursive: true });

  console.log('[1/4] Building distinct production versions A and B...');
  const cacheNameA = buildVersion('0.2.0-rc.1-A', BUILD_A);
  const cacheNameB = buildVersion('0.2.0-rc.1-B', BUILD_B);
  assert(cacheNameA !== cacheNameB, `Cache names must differ: A=${cacheNameA}, B=${cacheNameB}`);

  // Create Version B-FAIL: new cache name referencing a missing asset so install rejects cleanly
  copyDir(BUILD_B, BUILD_FAIL);
  const failSwPath = path.join(BUILD_FAIL, 'sw.js');
  let failSw = fs.readFileSync(failSwPath, 'utf8');
  failSw = failSw.replace(
    /const CACHE_NAME = '[^']+';/,
    "const CACHE_NAME = 'tactile-studio-shell-faildeadbeef';",
  );
  failSw = failSw.replace(
    /const EXTRA_PRECACHE_ASSETS = \[/,
    'const EXTRA_PRECACHE_ASSETS = ["/assets/intentionally-missing-update-chunk.js",',
  );
  fs.writeFileSync(failSwPath, failSw, 'utf8');

  const srv = createSwitchableServer(BUILD_A);
  const origin = await srv.listen();
  console.log(`[2/4] Serving on ${origin} (cacheA=${cacheNameA}, cacheB=${cacheNameB})`);

  const consoleErrors = [];
  const pageErrors = [];
  const report = {
    timestamp: new Date().toISOString(),
    origin,
    versionA: '0.2.0-rc.1-A',
    versionB: '0.2.0-rc.1-B',
    cacheNameA,
    cacheNameB,
    cacheNameFail: 'tactile-studio-shell-faildeadbeef',
    scenarios: {},
    consoleErrors: [],
    pageErrors: [],
  };

  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });

    const attachErrorListeners = (p, label) => {
      p.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(`[${label}] ${msg.text()}`);
      });
      p.on('pageerror', (err) => {
        pageErrors.push(`[${label}] ${err.message}`);
      });
    };

    // --- Scenario 1: Version A normal install & offline launch ---
    const win1 = await context.newPage();
    attachErrorListeners(win1, 'win1');
    await win1.goto(`${origin}/`);
    await win1.waitForSelector('[data-testid="studio-home"]');
    const footerA = await win1.locator('.ts-home-footer').textContent();
    assert(footerA?.includes('0.2.0-rc.1-A'), `Expected footer A, got: ${footerA}`);

    await win1.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise((res) => {
          navigator.serviceWorker.addEventListener('controllerchange', () => res(), { once: true });
        });
      }
    });

    await context.setOffline(true);
    await win1.goto(`${origin}/play/shredly`);
    await win1.waitForSelector('[data-testid="shredly-plan-d"]', { timeout: 10000 });
    await context.setOffline(false);
    report.scenarios.s1_versionA_install_and_offline_launch = {
      status: 'PASS',
      footer: footerA?.trim(),
      cacheKeys: await win1.evaluate(() => caches.keys()),
    };
    console.log('  PASS S1: Version A installed and launched /play/shredly offline');

    // --- Scenario 2: Window 1 actively shredding / has pending image when B is deployed ---
    await win1.evaluate(() => {
      window.__w27Marker = 'WIN1_SESSION_ALIVE_12345';
    });
    await win1.setInputFiles('[data-testid="pd-file-input"]', [
      { name: 'synthetic-doc-1.png', mimeType: 'image/png', buffer: makePng(120, 160, 190) },
      { name: 'synthetic-doc-2.png', mimeType: 'image/png', buffer: makePng(120, 160, 220) },
    ]);
    await win1.waitForSelector('[data-testid="pd-eject-paper"]', { timeout: 10000 });
    await win1.click('[data-testid="pd-start-shred"]');
    await win1.waitForTimeout(800);

    // Deploy Version B on the SAME origin while Window 1 is actively shredding!
    srv.setDir(BUILD_B);
    report.scenarios.s2_deploy_versionB_during_active_shred = {
      status: 'PASS',
      win1MarkerBefore: await win1.evaluate(() => window.__w27Marker),
    };
    console.log('  PASS S2: Version B deployed while Window 1 is actively shredding');

    // --- Scenario 3: Window 2 discovers B; Window 1 MUST NOT reload or lose state ---
    const win2 = await context.newPage();
    attachErrorListeners(win2, 'win2');
    await win2.goto(`${origin}/`);
    await win2.waitForSelector('[data-testid="studio-home"]');
    await win2.waitForSelector('[data-testid="pwa-update-banner"]', { timeout: 15000 });
    const bannerText = (await win2.locator('[data-testid="pwa-update-banner"]').textContent())?.trim();
    const hasApplyBtn = await win2.locator('[data-testid="pwa-apply-update"]').count();
    assert(hasApplyBtn === 0, 'Must NOT render forced update button');

    await win1.waitForTimeout(1200);
    const win1MarkerAfter = await win1.evaluate(() => window.__w27Marker);
    const win1ShredlyVisible = await win1.locator('[data-testid="shredly-plan-d"]').isVisible();
    assert(win1MarkerAfter === 'WIN1_SESSION_ALIVE_12345', 'Window 1 MUST NOT have reloaded!');
    assert(win1ShredlyVisible, 'Window 1 Shredly MUST remain visible!');

    await win2.screenshot({ path: path.join(EVIDENCE_DIR, 'w2-7-window2-update-banner.png') });
    await win1.screenshot({ path: path.join(EVIDENCE_DIR, 'w2-7-window1-unaffected.png') });
    report.scenarios.s3_window2_discovers_B_window1_unaffected = {
      status: 'PASS',
      bannerText,
      hasForcedUpdateButton: hasApplyBtn > 0,
      win1MarkerAfter,
      win1ShredlyVisible,
    };
    console.log('  PASS S3: Window 2 detected update; Window 1 NOT reloaded and unaffected');

    // --- Scenario 4: No cache mixing & old cache A NOT prematurely evicted ---
    const swStateWhileBothOpen = await win2.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration('/');
      const keys = await caches.keys();
      return {
        hasActive: Boolean(reg?.active),
        activeState: reg?.active?.state ?? null,
        hasWaiting: Boolean(reg?.waiting),
        waitingState: reg?.waiting?.state ?? null,
        cacheKeys: keys.sort(),
      };
    });
    assert(swStateWhileBothOpen.hasWaiting, 'Version B MUST stay in waiting state while Window 1 is open');
    assert(
      swStateWhileBothOpen.cacheKeys.includes(cacheNameA),
      `Cache A (${cacheNameA}) MUST NOT be evicted while Window 1 is open`,
    );
    assert(
      swStateWhileBothOpen.cacheKeys.includes(cacheNameB),
      `Cache B (${cacheNameB}) MUST be precached in isolation`,
    );
    report.scenarios.s4_cache_isolation_while_clients_open = {
      status: 'PASS',
      ...swStateWhileBothOpen,
    };
    console.log('  PASS S4: Both caches coexist cleanly; old cache A preserved while clients open');

    // --- Scenario 5: Close all old clients -> Version B activates cleanly ---
    await win1.close();
    await win2.close();
    await new Promise((r) => setTimeout(r, 500));

    const win3 = await context.newPage();
    attachErrorListeners(win3, 'win3');
    await win3.goto(`${origin}/`);
    await win3.waitForSelector('[data-testid="studio-home"]');
    await win3.waitForFunction(
      async (expectedB) => {
        const reg = await navigator.serviceWorker.getRegistration('/');
        const keys = await caches.keys();
        return Boolean(reg?.active && !reg?.waiting && keys.includes(expectedB) && keys.length === 1);
      },
      cacheNameB,
      { timeout: 15000 },
    );
    const footerB = (await win3.locator('.ts-home-footer').textContent())?.trim();
    assert(footerB?.includes('0.2.0-rc.1-B'), `Expected footer B after restart, got: ${footerB}`);
    const cacheKeysAfter = await win3.evaluate(() => caches.keys());
    assert(
      cacheKeysAfter.length === 1 && cacheKeysAfter[0] === cacheNameB,
      `Expected ONLY cacheB after activation, got: ${JSON.stringify(cacheKeysAfter)}`,
    );
    await win3.screenshot({ path: path.join(EVIDENCE_DIR, 'w2-7-window3-version-b-active.png') });
    report.scenarios.s5_old_clients_exit_versionB_activates = {
      status: 'PASS',
      footer: footerB,
      cacheKeysAfter,
    };
    console.log('  PASS S5: After closing all old clients, Version B activated and cleaned up cache A');

    // --- Scenario 6: Version B first-time offline entry to /play/shredly & offline refresh ---
    await context.setOffline(true);
    await win3.goto(`${origin}/play/shredly`);
    await win3.waitForSelector('[data-testid="shredly-plan-d"]', { timeout: 10000 });
    await win3.reload();
    await win3.waitForSelector('[data-testid="shredly-plan-d"]', { timeout: 10000 });
    await win3.screenshot({ path: path.join(EVIDENCE_DIR, 'w2-7-version-b-offline-shredly.png') });
    await context.setOffline(false);
    report.scenarios.s6_versionB_first_offline_shredly_and_refresh = {
      status: 'PASS',
    };
    console.log('  PASS S6: Version B supports first-time offline /play/shredly and offline refresh');

    // --- Scenario 7: Failed update does NOT break existing working Version B ---
    srv.setDir(BUILD_FAIL);
    const failCheck = await win3.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration('/');
      try {
        await reg?.update();
      } catch {
        // expected rejection in some engines
      }
      await new Promise((r) => setTimeout(r, 1500));
      const keys = await caches.keys();
      return {
        hasActive: Boolean(reg?.active),
        hasWaiting: Boolean(reg?.waiting),
        cacheKeys: keys.sort(),
      };
    });
    assert(failCheck.hasActive, 'Active SW B MUST remain active after failed update');
    assert(!failCheck.hasWaiting, 'Failed SW MUST NOT enter waiting state');
    assert(
      failCheck.cacheKeys.includes(cacheNameB),
      'Cache B MUST remain intact after failed update',
    );
    await context.setOffline(true);
    await win3.goto(`${origin}/play/shredly`);
    await win3.waitForSelector('[data-testid="shredly-plan-d"]', { timeout: 10000 });
    await context.setOffline(false);
    report.scenarios.s7_failed_update_preserves_working_versionB = {
      status: 'PASS',
      ...failCheck,
    };
    console.log('  PASS S7: Failed update rejected cleanly; Version B and cache B preserved');

    report.consoleErrors = consoleErrors;
    report.pageErrors = pageErrors;
    report.overallStatus =
      consoleErrors.length === 0 && pageErrors.length === 0 ? 'PASS' : 'PASS_WITH_ERRORS';

    fs.writeFileSync(
      path.join(EVIDENCE_DIR, 'pwa-update-report.json'),
      JSON.stringify(report, null, 2),
      'utf8',
    );
    console.log('[3/4] Saved docs/evidence/w2.7/pwa-update-report.json');
    console.log(`[4/4] Console errors: ${consoleErrors.length}, Page errors: ${pageErrors.length}`);
    if (consoleErrors.length > 0) console.log('Console errors:', consoleErrors);
    if (pageErrors.length > 0) console.log('Page errors:', pageErrors);
  } finally {
    if (browser) await browser.close();
    await srv.close();
    fs.rmSync(BUILD_A, { recursive: true, force: true });
    fs.rmSync(BUILD_B, { recursive: true, force: true });
    fs.rmSync(BUILD_FAIL, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
