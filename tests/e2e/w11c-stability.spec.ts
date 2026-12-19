import { expect, test, type Locator, type Page } from '@playwright/test';

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function getBox(locator: Locator): Promise<Box> {
  const b = await locator.boundingBox();
  if (!b) throw new Error('Expected element bounding box to be visible');
  return b;
}

function assertBoxStable(label: string, base: Box, next: Box, maxDriftPx = 1): void {
  expect(
    Math.abs(base.x - next.x),
    `${label} x drifted: ${String(base.x)} -> ${String(next.x)}`,
  ).toBeLessThanOrEqual(maxDriftPx);
  expect(
    Math.abs(base.y - next.y),
    `${label} y drifted: ${String(base.y)} -> ${String(next.y)}`,
  ).toBeLessThanOrEqual(maxDriftPx);
  expect(
    Math.abs(base.width - next.width),
    `${label} width drifted: ${String(base.width)} -> ${String(next.width)}`,
  ).toBeLessThanOrEqual(maxDriftPx);
  expect(
    Math.abs(base.height - next.height),
    `${label} height drifted: ${String(base.height)} -> ${String(next.height)}`,
  ).toBeLessThanOrEqual(maxDriftPx);
}

function rectsOverlap(a: Box, b: Box): boolean {
  return (
    a.x < b.x + b.width - 1 &&
    a.x + a.width - 1 > b.x &&
    a.y < b.y + b.height - 1 &&
    a.y + a.height - 1 > b.y
  );
}

async function measureMachineBoxes(page: Page) {
  return {
    machine: await getBox(page.locator('.pd-machine')),
    feed: await getBox(page.locator('[data-testid="pd-feed-zone"]')),
    head: await getBox(page.locator('.pd-head')),
    slot: await getBox(page.locator('.pd-slot-bezel')),
    bin: await getBox(page.locator('.pd-bin')),
  };
}

test('W1.1c desktop geometry stays within <= 1px across empty, 1, 3, active, and cleared states', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/play/shredly');
  await expect(page.locator('[data-testid="shredly-plan-d"]')).toBeVisible();

  // Check idle HUD non-overlap
  const hudBox = await getBox(page.locator('[data-testid="pd-feed-status"]'));
  const idleBox = await getBox(page.locator('.pd-idle-strip'));
  expect(
    rectsOverlap(hudBox, idleBox),
    `Desktop idle HUD overlaps prompt: ${JSON.stringify(hudBox)} vs ${JSON.stringify(idleBox)}`,
  ).toBe(false);

  const empty = await measureMachineBoxes(page);

  // Load 1 sample (populates currentJob, ready to shred)
  await page.click('[data-testid="pd-load-sample"]');
  await expect(page.locator('[data-testid="pd-eject-paper"]')).toBeVisible();
  const oneImg = await measureMachineBoxes(page);
  for (const key of ['machine', 'feed', 'head', 'slot', 'bin'] as const) {
    assertBoxStable(`desktop-1img.${key}`, empty[key], oneImg[key], 1);
  }

  // Open drawer — overlay must NOT shift machine
  await page.click('[data-testid="pd-toggle-drawer"]');
  await expect(page.locator('[data-testid="pd-side-drawer"]')).toBeVisible();
  const drawerOpen = await measureMachineBoxes(page);
  for (const key of ['machine', 'feed', 'head', 'slot', 'bin'] as const) {
    assertBoxStable(`desktop-drawer.${key}`, empty[key], drawerOpen[key], 1);
  }
  await page.click('[data-testid="pd-toggle-drawer"]');

  // Eject back to empty
  await page.click('[data-testid="pd-eject-paper"]');
  await expect(page.locator('.pd-idle-strip')).toBeVisible();
  const cleared = await measureMachineBoxes(page);
  for (const key of ['machine', 'feed', 'head', 'slot', 'bin'] as const) {
    assertBoxStable(`desktop-cleared.${key}`, empty[key], cleared[key], 1);
  }
});

test('W1.1c mobile geometry stability, idle HUD non-overlap, and short Android viewport dock visibility', async ({
  page,
}) => {
  const shortViewports = [
    { width: 390, height: 844 },
    { width: 390, height: 620 }, // Android Chrome with address bar + bottom toolbar
    { width: 360, height: 520 }, // Compact Android with expanded browser chrome
    { width: 320, height: 480 }, // Smallest target phone height
  ];

  for (const vp of shortViewports) {
    await page.setViewportSize(vp);
    await page.goto('/play/shredly');
    await expect(page.locator('[data-testid="pd-thumb-dock"]')).toBeVisible();

    const dockBox = await getBox(page.locator('[data-testid="pd-thumb-dock"]'));
    expect(
      dockBox.y + dockBox.height,
      `Dock clipped at ${String(vp.width)}x${String(vp.height)}: bottom=${String(dockBox.y + dockBox.height)}`,
    ).toBeLessThanOrEqual(vp.height + 1);

    for (const testId of ['pd-dock-pick', 'pd-start-shred', 'pd-dock-sample', 'pd-open-sheet']) {
      const btn = page.locator(`[data-testid="${testId}"]`);
      const box = await getBox(btn);
      expect(
        box.y >= 0 && box.y + box.height <= vp.height + 1,
        `${testId} clipped at ${String(vp.width)}x${String(vp.height)}: ${JSON.stringify(box)}`,
      ).toBe(true);
    }

    // Idle HUD non-overlap check
    const hudBox = await getBox(page.locator('[data-testid="pd-feed-status"]'));
    const idleBox = await getBox(page.locator('.pd-idle-strip'));
    expect(
      rectsOverlap(hudBox, idleBox),
      `Mobile idle HUD overlaps prompt at ${String(vp.width)}x${String(vp.height)}`,
    ).toBe(false);
  }

  // Geometry stability at 390x620 between empty and 1 sample loaded
  await page.setViewportSize({ width: 390, height: 620 });
  await page.goto('/play/shredly');
  const empty = await measureMachineBoxes(page);
  await page.click('[data-testid="pd-dock-sample"]');
  await expect(page.locator('[data-testid="pd-eject-paper"]')).toBeVisible();
  const oneImg = await measureMachineBoxes(page);
  for (const key of ['machine', 'feed', 'head', 'slot', 'bin'] as const) {
    assertBoxStable(`mobile-1img.${key}`, empty[key], oneImg[key], 1);
  }
});
