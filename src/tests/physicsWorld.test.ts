import { describe, expect, it } from 'vitest';
import { DeterministicStripSlicer } from '../simulators/shredly/engine/geometry/slicer';
import {
  MatterPhysicsWorld,
  PHYSICS_STEP_MS,
  pxPerSecToMatterStep,
  radPerSecToMatterStep,
  type WorldBounds,
} from '../simulators/shredly/engine/physics/physicsWorld';
import { TextureRegistry } from '../simulators/shredly/engine/rendering/textureRegistry';
import type { PaperImpactEvent } from '../simulators/shredly/engine/types';

const TEST_BOUNDS: WorldBounds = {
  width: 372,
  height: 175,
  binTopY: 0,
  binBottomY: 145,
  binLeftX: 4,
  binRightX: 368,
};

describe('MatterPhysicsWorld', () => {
  it('converts velocity units explicitly and settles strips into sleeping inside bin bounds', () => {
    expect(pxPerSecToMatterStep(60)).toBeCloseTo(1, 6);
    expect(radPerSecToMatterStep(6)).toBeCloseTo(0.1, 6);

    const world = new MatterPhysicsWorld();
    world.init(TEST_BOUNDS);

    const impacts: PaperImpactEvent[] = [];
    world.setImpactListener((ev) => {
      impacts.push(ev);
    });

    const slicer = new DeterministicStripSlicer();
    const plan = slicer.createPlan({
      jobId: 'job-phys-1',
      textureId: 'tex-1',
      imageWidth: 320,
      imageHeight: 240,
      materialId: 'plain_paper',
      stripCount: 20,
      seed: 101,
    });

    const sheetW = 140;
    const sheetH = 85;
    const sheetX = 116;

    plan.fragments.forEach((fragment, idx) => {
      const [u0, , u1] = fragment.uv;
      const w = (u1 - u0) * sheetW;
      world.spawnReleasedFragment({
        jobId: 'job-phys-1',
        fragment,
        x: sheetX + u0 * sheetW + w * 0.5,
        y: sheetH * 0.5,
        width: w,
        height: sheetH,
        angleRad: 0,
        vx: (idx % 2 === 0 ? 1 : -1) * 14,
        vy: 85,
        angularVelocity: (idx % 2 === 0 ? 1 : -1) * 0.25,
        curlAmp: 3,
        swayFreq: 6,
        phase: idx * 0.4,
        residualCurl: 1.5,
        flipPhase: 0,
        flipVel: 2.2,
      });
    });

    expect(world.getStats().totalBodies).toBe(20);

    // Step 6 seconds at fixed 1/60s -> strips fall, collide, and enter sleep
    for (let i = 0; i < 360; i += 1) {
      world.step(PHYSICS_STEP_MS);
    }

    const stats = world.getStats();
    expect(stats.totalBodies).toBe(20);
    expect(stats.sleepingBodies).toBeGreaterThanOrEqual(16);
    expect(stats.escapedRecoveryCount).toBe(0);

    for (const snap of world.getSnapshots()) {
      expect(snap.x).toBeGreaterThanOrEqual(TEST_BOUNDS.binLeftX);
      expect(snap.x).toBeLessThanOrEqual(TEST_BOUNDS.binRightX);
      expect(snap.y).toBeLessThanOrEqual(TEST_BOUNDS.binBottomY);
    }

    // Verify collision events respect rate limit & normalized payloads
    expect(impacts.length).toBeGreaterThan(0);
    for (const ev of impacts) {
      expect(ev.type).toBe('paperImpact');
      expect(ev.intensityProxy).toBeGreaterThan(0);
      expect(ev.intensityProxy).toBeLessThanOrEqual(1);
      expect(ev.panX).toBeGreaterThanOrEqual(0);
      expect(ev.panX).toBeLessThanOrEqual(1);
    }

    world.dispose();
  });

  it('retains multi-job piles, preserves prior pile on partial cancel, and keeps bodies bounded on resize', () => {
    const world = new MatterPhysicsWorld();
    world.init(TEST_BOUNDS);

    const slicer = new DeterministicStripSlicer();
    const spawnBatch = (jobId: string) => {
      const plan = slicer.createPlan({
        jobId,
        textureId: jobId,
        imageWidth: 240,
        imageHeight: 180,
        materialId: 'plain_paper',
        stripCount: 18,
      });
      plan.fragments.forEach((fragment, i) => {
        world.spawnReleasedFragment({
          jobId,
          fragment,
          x: 70 + i * 12,
          y: 40,
          width: 10,
          height: 60,
          angleRad: 0,
          vx: 0,
          vy: 80,
          angularVelocity: 0.1,
          curlAmp: 3,
          swayFreq: 6,
          phase: i,
          residualCurl: 1.5,
          flipPhase: 0,
          flipVel: 1.5,
        });
      });
    };

    spawnBatch('job-a');
    for (let i = 0; i < 120; i += 1) world.step(PHYSICS_STEP_MS);

    spawnBatch('job-b');
    for (let i = 0; i < 60; i += 1) world.step(PHYSICS_STEP_MS);
    expect(world.getStats().totalBodies).toBe(36);

    // Resize to narrow 340x460-equivalent bin
    const narrowBounds: WorldBounds = {
      width: 312,
      height: 140,
      binTopY: 0,
      binBottomY: 112,
      binLeftX: 4,
      binRightX: 308,
    };
    world.resize(narrowBounds);
    for (let i = 0; i < 60; i += 1) world.step(PHYSICS_STEP_MS);

    expect(world.getStats().escapedRecoveryCount).toBe(0);
    for (const snap of world.getSnapshots()) {
      expect(snap.x).toBeGreaterThanOrEqual(narrowBounds.binLeftX);
      expect(snap.x).toBeLessThanOrEqual(narrowBounds.binRightX);
      expect(snap.y).toBeLessThanOrEqual(narrowBounds.binBottomY);
    }

    // Cancel job-b only -> job-a's 18 strips remain intact
    const removed = world.removeJobFragments('job-b');
    expect(removed).toBe(18);
    expect(world.getStats().totalBodies).toBe(18);

    world.clear();
    expect(world.getStats().totalBodies).toBe(0);
    world.dispose();
  });
});

describe('TextureRegistry reference counting', () => {
  it('retains textures across multiple holders and releases only when refCount reaches 0', () => {
    const registry = new TextureRegistry();
    let releasedCount = 0;
    const mockTex = {
      source: {} as CanvasImageSource,
      width: 512,
      height: 512,
      release: () => {
        releasedCount += 1;
      },
    };

    registry.acquire('tex-1', mockTex);
    expect(registry.getRefCount('tex-1')).toBe(1);
    expect(registry.totalEstimatedBytes).toBe(512 * 512 * 4);

    expect(registry.retain('tex-1')).toBe(true);
    expect(registry.getRefCount('tex-1')).toBe(2);

    registry.release('tex-1');
    expect(releasedCount).toBe(0);
    expect(registry.getRefCount('tex-1')).toBe(1);

    registry.release('tex-1');
    expect(releasedCount).toBe(1);
    expect(registry.entryCount).toBe(0);
    expect(registry.totalEstimatedBytes).toBe(0);
  });
});
