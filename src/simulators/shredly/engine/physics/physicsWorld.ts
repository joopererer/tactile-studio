import Matter from 'matter-js';
import { MATERIAL_PROFILES } from '../materials/materials';
import type {
  EngineDisposable,
  Fragment,
  PaperImpactEvent,
  ReleasedFragmentSeedState,
} from '../types';

export const PHYSICS_BUDGET = {
  maxActiveBodies: 120,
  maxVisualFragments: 400,
  maxTextureMemoryBytes: 64 * 1024 * 1024,
} as const;

export const PHYSICS_STEP_MS = 1000 / 60;
const WALL_THICKNESS = 120;
const MAX_SUBSTEP_SPEED_PX = 8.5; // ~510 px/s prevents thin-strip tunneling
const MAX_SUBSTEP_ANGULAR_VEL = 0.16;
const MIN_IMPACT_SPEED_PX_SEC = 24;
const IMPACT_COOLDOWN_MS = 95;
const MAX_IMPACTS_PER_SECOND = 8;

const WALL_CATEGORY = 0x0001;
const PAPER_CATEGORY = 0x0002;

export function pxPerSecToMatterStep(pxPerSec: number): number {
  return pxPerSec / 60;
}

export function radPerSecToMatterStep(radPerSec: number): number {
  return radPerSec / 60;
}

export interface WorldBounds {
  width: number;
  height: number;
  binTopY: number;
  binBottomY: number;
  binLeftX: number;
  binRightX: number;
}

export interface PhysicsBodySnapshot {
  fragmentId: string;
  jobId: string;
  fragment: Fragment;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  speed: number;
  isSleeping: boolean;
  flipAngle: number;
  curlAmp: number;
  swayFreq: number;
  phase: number;
  residualCurl: number;
}

export interface EscapeRecoveryEvent {
  reason: 'left_wall' | 'right_wall' | 'floor';
  jobId: string;
  fragmentId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  proxyWidth: number;
  proxyHeight: number;
  angle: number;
  afterResize: boolean;
  bounds: { left: number; right: number; top: number; bottom: number };
}

export interface PhysicsWorldStats {
  awakeBodies: number;
  sleepingBodies: number;
  totalBodies: number;
  visualFragments?: number;
  escapedRecoveryCount: number;
  escapeEvents?: readonly EscapeRecoveryEvent[];
}

export interface PhysicsWorldAdapter extends EngineDisposable {
  readonly activeBodyCount: number;
  init(bounds: WorldBounds): void;
  resize(bounds: WorldBounds): void;
  spawnFragment(fragment: Fragment, x: number, y: number): void;
  spawnReleasedFragment(seedState: ReleasedFragmentSeedState): void;
  step(dtMs: number): void;
  getSnapshots(): readonly PhysicsBodySnapshot[];
  getStats(): PhysicsWorldStats;
  removeJobFragments(jobId: string): number;
  getJobSnapshots?(jobId: string): readonly PhysicsBodySnapshot[];
  getSettledJobIds?(excludeJobId?: string | null, allowUnslept?: boolean): string[];
  updateStaticPileContour?(heightsAboveFloorPx: readonly number[]): void;
  applyShakeImpulse?(
    intensityNorm: number,
    phaseSign: number,
    rng: () => number,
  ): number;
  applyCompactStep?(platenY: number, flattenRate: number): void;
  setImpactListener(listener: ((event: PaperImpactEvent) => void) | null): void;
  clear(): void;
}

interface TrackedPaperBody {
  body: Matter.Body;
  jobId: string;
  fragment: Fragment;
  visualWidth: number;
  visualHeight: number;
  proxyWidth: number;
  proxyHeight: number;
  curlAmp: number;
  swayFreq: number;
  phase: number;
  residualCurl: number;
  flipAngle: number;
  flipVel: number;
  calmSteps: number;
  uprightHoldTicks: number;
}

function computeRotatedHalfExtents(
  width: number,
  height: number,
  angle: number,
): { halfW: number; halfH: number } {
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  return {
    halfW: (width * cos + height * sin) * 0.5,
    halfH: (width * sin + height * cos) * 0.5,
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * Matter.js rigid-body collision proxy world for shredded paper strips.
 * Driven exclusively by external fixed 1/60s steps (no Matter.Runner).
 */
export class MatterPhysicsWorld implements PhysicsWorldAdapter {
  private engine: Matter.Engine | null = null;
  private bounds: WorldBounds | null = null;
  private walls: Matter.Body[] = [];
  private contourWalls: Matter.Body[] = [];
  private contourBucketHeights: number[] = [];
  private readonly trackedBodies = new Map<number, TrackedPaperBody>();
  private readonly orderedBodyIds: number[] = [];
  private impactListener: ((event: PaperImpactEvent) => void) | null = null;

  private physicsTimeMs = 0;
  private escapedRecoveryCount = 0;
  private readonly escapeEvents: EscapeRecoveryEvent[] = [];
  private resizeCooldownSteps = 0;
  private readonly lastFragmentImpactMs = new Map<string, number>();
  private readonly recentImpactTimestamps: number[] = [];
  private collisionHandler:
    | ((event: Matter.IEventCollision<Matter.Engine>) => void)
    | null = null;

  get activeBodyCount(): number {
    let awake = 0;
    for (const item of this.trackedBodies.values()) {
      if (!item.body.isSleeping) awake += 1;
    }
    return awake;
  }

  init(bounds: WorldBounds): void {
    this.dispose();

    const engine = Matter.Engine.create({
      enableSleeping: true,
      positionIterations: 10,
      velocityIterations: 8,
    });
    engine.gravity.x = 0;
    engine.gravity.y = 0.42;
    engine.gravity.scale = 0.001;

    this.engine = engine;
    this.bounds = { ...bounds };
    this.physicsTimeMs = 0;
    this.escapedRecoveryCount = 0;
    this.escapeEvents.length = 0;
    this.resizeCooldownSteps = 0;
    this.rebuildWalls(bounds);

    this.collisionHandler = (event) => {
      this.handleCollisionStart(event);
    };
    Matter.Events.on(engine, 'collisionStart', this.collisionHandler);
  }

  resize(newBounds: WorldBounds): void {
    if (!this.engine) {
      this.init(newBounds);
      return;
    }

    const oldBounds = this.bounds;
    this.bounds = { ...newBounds };
    this.rebuildWalls(newBounds);

    if (!oldBounds) return;

    const oldSpanX = Math.max(1, oldBounds.binRightX - oldBounds.binLeftX);
    const newSpanX = Math.max(1, newBounds.binRightX - newBounds.binLeftX);
    const oldSpanY = Math.max(1, oldBounds.binBottomY - oldBounds.binTopY);
    const newSpanY = Math.max(1, newBounds.binBottomY - newBounds.binTopY);
    const floorDelta = newBounds.binBottomY - oldBounds.binBottomY;
    const isShrinkingX = newSpanX < oldSpanX * 0.85;
    this.resizeCooldownSteps = 20;

    // Sort bottom-to-top so horizontal compression lifts higher layers cleanly instead
    // of squashing overlapping strips down through the static floor wall.
    const sorted = [...this.trackedBodies.values()].sort(
      (a, b) => b.body.position.y - a.body.position.y,
    );
    let idx = 0;
    for (const item of sorted) {
      const { halfW, halfH } = computeRotatedHalfExtents(
        item.proxyWidth,
        item.proxyHeight,
        item.body.angle,
      );
      const minX = newBounds.binLeftX + halfW + 2;
      const maxX = Math.max(minX, newBounds.binRightX - halfW - 2);
      const mappedX =
        newBounds.binLeftX +
        ((item.body.position.x - oldBounds.binLeftX) / oldSpanX) * newSpanX;
      const clampedX = clamp(mappedX, minX, maxX);

      // Anchor resting Y proportionally relative to the bin floor using rotated AABB extent
      // and expand pile height gently when shrinking horizontally (area conservation) so
      // Matter.js never squeezes bottom strips through the static floor wall.
      const oldBottomOffset = oldBounds.binBottomY - item.body.position.y;
      const horizontalCompression = newSpanX < oldSpanX ? Math.min(1.85, oldSpanX / newSpanX) : 1;
      const verticalScale = Math.max(newSpanY / oldSpanY, horizontalCompression * 0.72);
      const layerLift = isShrinkingX ? Math.min(120, idx * (halfH * 0.65)) : 0;
      const mappedY = newBounds.binBottomY - oldBottomOffset * verticalScale - layerLift;
      const maxFloorY = Math.max(
        newBounds.binTopY - 80,
        newBounds.binBottomY - halfH - 2,
      );
      const clampedY = clamp(mappedY, newBounds.binTopY - 80, maxFloorY);

      Matter.Body.setPosition(item.body, Matter.Vector.create(clampedX, clampedY));
      Matter.Body.setVelocity(item.body, Matter.Vector.create(0, 0));
      Matter.Body.setAngularVelocity(item.body, 0);
      if (Math.abs(floorDelta) > 6 && item.body.isSleeping) {
        Matter.Sleeping.set(item.body, false);
        item.calmSteps = 0;
      }
      idx += 1;
    }
  }

  spawnFragment(fragment: Fragment, x: number, y: number): void {
    const profile = MATERIAL_PROFILES[fragment.materialId];
    this.spawnReleasedFragment({
      jobId: fragment.textureId,
      fragment,
      x,
      y,
      width: fragment.width,
      height: fragment.height,
      angleRad: 0,
      vx: 0,
      vy: 60,
      angularVelocity: 0,
      curlAmp: profile.curlAmplitudePx[0],
      swayFreq: 6,
      phase: 0,
      residualCurl: profile.residualCurlPx,
      flipPhase: 0,
      flipVel: 0,
    });
  }

  spawnReleasedFragment(seedState: ReleasedFragmentSeedState): void {
    if (!this.engine || !this.bounds) return;

    const { fragment } = seedState;
    const profile = MATERIAL_PROFILES[fragment.materialId];

    const isMicro = Boolean(fragment.microChips && fragment.microChips.length > 0);
    const isTallStrip = !isMicro && seedState.height > seedState.width * 2.2;
    const isShortSegment = isMicro || seedState.height < 36;

    const binSpanX = Math.max(80, this.bounds.binRightX - this.bounds.binLeftX);
    const binSpanY = Math.max(60, this.bounds.binBottomY - this.bounds.binTopY);

    // Compact compliant collision proxy decoupled from large visual dimensions so full-width
    // strips never re-introduce rebar bridging tents or premature throat clogs.
    const proxyWidth = isMicro
      ? clamp(seedState.width * 0.56, 4, 24)
      : isTallStrip
        ? clamp(seedState.width * 0.66, 4, 18)
        : clamp(seedState.width * 0.62, 4, Math.min(28, binSpanX * 0.08));
    const proxyHeight = isMicro
      ? clamp(seedState.height * 0.3, 4.2, Math.min(18, binSpanY * 0.09))
      : isTallStrip
        ? clamp(seedState.height * 0.34, 12, Math.min(68, binSpanY * 0.28))
        : clamp(seedState.height * 0.28, 4.2, Math.min(15, binSpanY * 0.075));
    const chamferRadius = Math.max(
      1.1,
      Math.min(proxyWidth, proxyHeight) * 0.4,
    );

    const spawnExtents = computeRotatedHalfExtents(
      proxyWidth,
      proxyHeight,
      seedState.angleRad,
    );
    const minX = this.bounds.binLeftX + spawnExtents.halfW + 2;
    const maxX = Math.max(minX, this.bounds.binRightX - spawnExtents.halfW - 2);
    const safeX = clamp(seedState.x, minX, maxX);
    const safeY = clamp(
      seedState.y,
      this.bounds.binTopY - 40,
      Math.max(this.bounds.binTopY - 40, this.bounds.binBottomY - spawnExtents.halfH - 2),
    );

    const body = Matter.Bodies.rectangle(safeX, safeY, proxyWidth, proxyHeight, {
      angle: seedState.angleRad,
      chamfer: { radius: chamferRadius },
      density: profile.density,
      friction: profile.friction * (isMicro ? 0.4 : isShortSegment ? 0.34 : 0.68),
      frictionStatic: isMicro ? 0.11 : isShortSegment ? 0.08 : 0.22,
      frictionAir: profile.frictionAir,
      restitution: profile.restitution,
      sleepThreshold: profile.sleepAfterCalmSteps,
      slop: 0.04,
      collisionFilter: {
        category: PAPER_CATEGORY,
        mask: WALL_CATEGORY | PAPER_CATEGORY,
      },
      label: `paper:${fragment.id}`,
    });

    Matter.Body.setVelocity(
      body,
      Matter.Vector.create(
        clamp(
          pxPerSecToMatterStep(seedState.vx),
          -MAX_SUBSTEP_SPEED_PX,
          MAX_SUBSTEP_SPEED_PX,
        ),
        clamp(
          pxPerSecToMatterStep(seedState.vy),
          -MAX_SUBSTEP_SPEED_PX,
          MAX_SUBSTEP_SPEED_PX,
        ),
      ),
    );
    Matter.Body.setAngularVelocity(
      body,
      clamp(
        radPerSecToMatterStep(seedState.angularVelocity),
        -MAX_SUBSTEP_ANGULAR_VEL,
        MAX_SUBSTEP_ANGULAR_VEL,
      ),
    );

    Matter.Composite.add(this.engine.world, body);
    this.trackedBodies.set(body.id, {
      body,
      jobId: seedState.jobId,
      fragment: { ...fragment, bodyId: body.id },
      visualWidth: seedState.width,
      visualHeight: seedState.height,
      proxyWidth,
      proxyHeight,
      curlAmp: seedState.curlAmp,
      swayFreq: seedState.swayFreq,
      phase: seedState.phase,
      residualCurl: seedState.residualCurl,
      flipAngle: seedState.flipPhase,
      flipVel: seedState.flipVel,
      calmSteps: 0,
      uprightHoldTicks: 0,
    });
    this.orderedBodyIds.push(body.id);
  }

  step(dtMs: number = PHYSICS_STEP_MS): void {
    if (!this.engine || !this.bounds) return;

    const safeDt = clamp(dtMs, 1, 16.66);
    this.physicsTimeMs += safeDt;
    if (this.resizeCooldownSteps > 0) this.resizeCooldownSteps -= 1;

    // Gentle aerodynamic flutter & natural sideways tipping torque on airborne strips
    const timeSec = this.physicsTimeMs / 1000;
    for (const item of this.trackedBodies.values()) {
      const b = item.body;
      if (b.isSleeping) continue;

      const profile = MATERIAL_PROFILES[item.fragment.materialId];
      if (b.speed > 0.35 && b.position.y < this.bounds.binBottomY - 16) {
        const flutterForceX =
          Math.sin(timeSec * item.swayFreq + item.phase) *
          0.000024 *
          profile.stiffness *
          b.mass;
        const liftDragY = -Math.min(0.000028, b.speed * 0.0000095) * b.mass;
        Matter.Body.applyForce(
          b,
          b.position,
          Matter.Vector.create(flutterForceX, liftDragY),
        );
      }

      // Encourage upright tall strips to tip sideways toward horizontal (±PI/2, minimizing cos²(angle))
      const isTallStrip = item.visualHeight > item.visualWidth * 1.45;
      const cosA = Math.cos(b.angle);
      const sinA = Math.sin(b.angle);
      const absCos = Math.abs(cosA);
      if (isTallStrip && absCos > 0.22 && Math.abs(b.angularVelocity) < 0.09) {
        if (b.speed > 0.003 || absCos > 0.42) {
          const nearFloorBoost =
            b.position.y > this.bounds.binBottomY - item.visualHeight * 0.48 ? 1.55 : 1;
          const grad = cosA * sinA;
          const tipDir =
            Math.abs(grad) > 0.04
              ? Math.sign(grad)
              : Math.sin(item.phase) >= 0
                ? 1
                : -1;
          Matter.Body.setAngularVelocity(
            b,
            b.angularVelocity +
              tipDir * 0.009 * nearFloorBoost * (0.7 + 0.3 * profile.stiffness),
          );
        }
      }
    }

    Matter.Engine.update(this.engine, safeDt);

    const dtSec = safeDt / 1000;
    for (const item of this.trackedBodies.values()) {
      const b = item.body;
      const profile = MATERIAL_PROFILES[item.fragment.materialId];

      // Prevent tunneling via velocity/spin clamp
      if (b.speed > MAX_SUBSTEP_SPEED_PX) {
        const scale = MAX_SUBSTEP_SPEED_PX / b.speed;
        Matter.Body.setVelocity(
          b,
          Matter.Vector.create(b.velocity.x * scale, b.velocity.y * scale),
        );
      }
      if (Math.abs(b.angularVelocity) > MAX_SUBSTEP_ANGULAR_VEL) {
        Matter.Body.setAngularVelocity(
          b,
          Math.sign(b.angularVelocity) * MAX_SUBSTEP_ANGULAR_VEL,
        );
      }

      // Safety containment check against walls/floor using true rotated AABB half-extents
      const { halfW, halfH } = computeRotatedHalfExtents(
        item.proxyWidth,
        item.proxyHeight,
        b.angle,
      );
      const minX = this.bounds.binLeftX + halfW + 1;
      const maxX = Math.max(minX, this.bounds.binRightX - halfW - 1);
      const escapeReason: EscapeRecoveryEvent['reason'] | null =
        b.position.x < this.bounds.binLeftX - 4
          ? 'left_wall'
          : b.position.x > this.bounds.binRightX + 4
            ? 'right_wall'
            : b.position.y > this.bounds.binBottomY + 8
              ? 'floor'
              : null;
      if (escapeReason) {
        this.escapedRecoveryCount += 1;
        if (this.escapeEvents.length >= 50) {
          this.escapeEvents.shift();
        }
        this.escapeEvents.push({
          reason: escapeReason,
          jobId: item.jobId,
          fragmentId: item.fragment.id,
          x: Number(b.position.x.toFixed(1)),
          y: Number(b.position.y.toFixed(1)),
          vx: Number(b.velocity.x.toFixed(2)),
          vy: Number(b.velocity.y.toFixed(2)),
          proxyWidth: Number(item.proxyWidth.toFixed(1)),
          proxyHeight: Number(item.proxyHeight.toFixed(1)),
          angle: Number(b.angle.toFixed(3)),
          afterResize: this.resizeCooldownSteps > 0,
          bounds: {
            left: Math.round(this.bounds.binLeftX),
            right: Math.round(this.bounds.binRightX),
            top: Math.round(this.bounds.binTopY),
            bottom: Math.round(this.bounds.binBottomY),
          },
        });
        Matter.Body.setPosition(
          b,
          Matter.Vector.create(
            clamp(b.position.x, minX, maxX),
            clamp(
              b.position.y,
              this.bounds.binTopY,
              Math.max(this.bounds.binTopY, this.bounds.binBottomY - halfH - 2),
            ),
          ),
        );
        Matter.Body.setVelocity(b, Matter.Vector.create(0, 0));
        Matter.Body.setAngularVelocity(b, 0);
      }

      // Continuous paper flip & damping toward nearest flat rest (0 or PI)
      if (!b.isSleeping) {
        if (b.speed > 0.35) {
          item.flipAngle += item.flipVel * dtSec;
          item.flipVel *= 0.985;
        } else {
          // Settle smoothly toward nearest 0 or PI face without snapping
          const nearestPi = Math.round(item.flipAngle / Math.PI) * Math.PI;
          item.flipAngle += (nearestPi - item.flipAngle) * 0.14;
          item.flipVel *= 0.85;
        }

        // Track calm ticks (~0.8s strips / ~0.4s short chips) while delaying sleep on steep propped strips
        const isShort = item.visualHeight < 36;
        const steepTallPropped =
          item.visualHeight > item.visualWidth * 2.0 &&
          Math.abs(Math.cos(b.angle)) > 0.46 &&
          b.position.y < this.bounds.binBottomY - 18 &&
          item.uprightHoldTicks < 120;
        const speedLimit = isShort ? 0.22 : 0.14;
        const angLimit = isShort ? 0.02 : 0.012;
        const calmReq = isShort
          ? Math.min(26, profile.sleepAfterCalmSteps)
          : profile.sleepAfterCalmSteps;
        if (steepTallPropped) {
          item.uprightHoldTicks += 1;
          item.calmSteps = 0;
        } else if (b.speed < speedLimit && Math.abs(b.angularVelocity) < angLimit) {
          item.calmSteps += 1;
          if (item.calmSteps >= calmReq) {
            Matter.Body.setVelocity(b, Matter.Vector.create(0, 0));
            Matter.Body.setAngularVelocity(b, 0);
            Matter.Sleeping.set(b, true);
          }
        } else {
          item.calmSteps = 0;
        }
      }
    }
  }

  getSnapshots(): readonly PhysicsBodySnapshot[] {
    const snapshots: PhysicsBodySnapshot[] = [];
    for (const id of this.orderedBodyIds) {
      const item = this.trackedBodies.get(id);
      if (!item) continue;
      snapshots.push({
        fragmentId: item.fragment.id,
        jobId: item.jobId,
        fragment: item.fragment,
        x: item.body.position.x,
        y: item.body.position.y,
        width: item.visualWidth,
        height: item.visualHeight,
        angle: item.body.angle,
        speed: item.body.speed * 60, // CSS px/s
        isSleeping: item.body.isSleeping,
        flipAngle: item.flipAngle,
        curlAmp: item.curlAmp,
        swayFreq: item.swayFreq,
        phase: item.phase,
        residualCurl: item.residualCurl,
      });
    }
    return snapshots;
  }

  getStats(): PhysicsWorldStats {
    let awakeBodies = 0;
    let sleepingBodies = 0;
    let visualFragments = 0;
    for (const item of this.trackedBodies.values()) {
      if (item.body.isSleeping) sleepingBodies += 1;
      else awakeBodies += 1;
      visualFragments += item.fragment.visualCount ?? 1;
    }
    const base: PhysicsWorldStats = {
      awakeBodies,
      sleepingBodies,
      totalBodies: this.trackedBodies.size,
      visualFragments,
      escapedRecoveryCount: this.escapedRecoveryCount,
    };
    if (typeof __TACTILE_TEST_HOOKS__ !== 'undefined' && __TACTILE_TEST_HOOKS__) {
      base.escapeEvents = [...this.escapeEvents];
    }
    return base;
  }

  removeJobFragments(jobId: string): number {
    if (!this.engine) return 0;
    let removed = 0;
    for (const [id, item] of this.trackedBodies.entries()) {
      if (item.jobId === jobId) {
        Matter.Composite.remove(this.engine.world, item.body);
        this.trackedBodies.delete(id);
        this.lastFragmentImpactMs.delete(item.fragment.id);
        removed += 1;
      }
    }
    if (removed > 0) {
      const remaining = this.orderedBodyIds.filter((id) =>
        this.trackedBodies.has(id),
      );
      this.orderedBodyIds.length = 0;
      this.orderedBodyIds.push(...remaining);
    }
    return removed;
  }

  getJobSnapshots(jobId: string): readonly PhysicsBodySnapshot[] {
    const snapshots: PhysicsBodySnapshot[] = [];
    for (const id of this.orderedBodyIds) {
      const item = this.trackedBodies.get(id);
      if (!item || item.jobId !== jobId) continue;
      snapshots.push({
        fragmentId: item.fragment.id,
        jobId: item.jobId,
        fragment: item.fragment,
        x: item.body.position.x,
        y: item.body.position.y,
        width: item.visualWidth,
        height: item.visualHeight,
        angle: item.body.angle,
        speed: item.body.speed * 60,
        isSleeping: item.body.isSleeping,
        flipAngle: item.flipAngle,
        curlAmp: item.curlAmp,
        swayFreq: item.swayFreq,
        phase: item.phase,
        residualCurl: item.residualCurl,
      });
    }
    return snapshots;
  }

  getSettledJobIds(
    excludeJobId: string | null = null,
    allowUnslept = false,
  ): string[] {
    const order: string[] = [];
    const jobAwake = new Map<string, number>();
    for (const id of this.orderedBodyIds) {
      const item = this.trackedBodies.get(id);
      if (!item || item.jobId === excludeJobId) continue;
      if (!jobAwake.has(item.jobId)) {
        jobAwake.set(item.jobId, 0);
        order.push(item.jobId);
      }
      if (!item.body.isSleeping) {
        jobAwake.set(item.jobId, (jobAwake.get(item.jobId) ?? 0) + 1);
      }
    }
    if (allowUnslept) {
      return order;
    }
    return order.filter((jid) => (jobAwake.get(jid) ?? 1) === 0);
  }

  updateStaticPileContour(heightsAboveFloorPx: readonly number[]): void {
    if (!this.engine || !this.bounds) return;
    for (const wall of this.contourWalls) {
      Matter.Composite.remove(this.engine.world, wall);
    }
    this.contourWalls = [];
    this.contourBucketHeights = [];

    if (heightsAboveFloorPx.length === 0) return;
    const spanX = Math.max(40, this.bounds.binRightX - this.bounds.binLeftX);
    const buckets = Math.min(12, heightsAboveFloorPx.length);
    const step = Math.max(1, Math.floor(heightsAboveFloorPx.length / buckets));
    const bucketW = spanX / buckets;

    const wallOpts: Matter.IChamferableBodyDefinition = {
      isStatic: true,
      friction: 0.42,
      restitution: 0.04,
      collisionFilter: {
        category: WALL_CATEGORY,
        mask: PAPER_CATEGORY,
      },
    };

    for (let i = 0; i < buckets; i += 1) {
      let sum = 0;
      let cnt = 0;
      for (
        let k = i * step;
        k < Math.min(heightsAboveFloorPx.length, (i + 1) * step);
        k += 1
      ) {
        sum += heightsAboveFloorPx[k] ?? 0;
        cnt += 1;
      }
      const avgH = cnt > 0 ? sum / cnt : 0;
      // Keep thin surface margin so falling chips settle snugly onto archived strips
      const colliderH = Math.max(0, avgH - 6);
      this.contourBucketHeights.push(colliderH);
      if (colliderH <= 3) continue;
      const cx = this.bounds.binLeftX + (i + 0.5) * bucketW;
      const cy = this.bounds.binBottomY - colliderH * 0.5;
      const body = Matter.Bodies.rectangle(
        cx,
        cy,
        bucketW + 2,
        colliderH,
        { ...wallOpts, chamfer: { radius: 2 }, label: `contour:${String(i)}` },
      );
      this.contourWalls.push(body);
    }

    if (this.contourWalls.length > 0) {
      Matter.Composite.add(this.engine.world, this.contourWalls);
      // Lift any live dynamic body that would otherwise be embedded inside a newly added static
      // contour wall so Matter.js never violently ejects it through the bin walls/floor.
      for (const item of this.trackedBodies.values()) {
        const b = item.body;
        const localTopY = this.getContourSurfaceY(b.position.x);
        const safeY = localTopY - 4;
        if (b.position.y > safeY) {
          Matter.Body.setPosition(
            b,
            Matter.Vector.create(b.position.x, Math.max(this.bounds.binTopY + 8, safeY)),
          );
          if (b.velocity.y > 0) {
            Matter.Body.setVelocity(b, Matter.Vector.create(b.velocity.x * 0.5, 0));
          }
        }
      }
    }
  }

  private getContourSurfaceY(x: number): number {
    if (!this.bounds || this.contourBucketHeights.length === 0) {
      return this.bounds?.binBottomY ?? 145;
    }
    const spanX = Math.max(40, this.bounds.binRightX - this.bounds.binLeftX);
    const idx = clamp(
      Math.floor(((x - this.bounds.binLeftX) / spanX) * this.contourBucketHeights.length),
      0,
      this.contourBucketHeights.length - 1,
    );
    const h = this.contourBucketHeights[idx] ?? 0;
    return this.bounds.binBottomY - h;
  }

  applyShakeImpulse(
    intensityNorm: number,
    phaseSign: number,
    rng: () => number,
  ): number {
    if (!this.engine || !this.bounds) return 0;
    const intensity = clamp(intensityNorm, 0.1, 1.4);
    let woken = 0;
    for (const item of this.trackedBodies.values()) {
      const b = item.body;
      Matter.Sleeping.set(b, false);
      item.calmSteps = 0;
      item.uprightHoldTicks = 0;
      woken += 1;

      const isTall = item.visualHeight > item.visualWidth * 1.6;
      const vx =
        b.velocity.x +
        (phaseSign * 0.85 + (rng() - 0.5) * 0.75) * intensity;
      const vy =
        b.velocity.y - (0.35 + rng() * 0.85) * intensity;
      Matter.Body.setVelocity(
        b,
        Matter.Vector.create(
          clamp(vx, -MAX_SUBSTEP_SPEED_PX, MAX_SUBSTEP_SPEED_PX),
          clamp(vy, -MAX_SUBSTEP_SPEED_PX, MAX_SUBSTEP_SPEED_PX),
        ),
      );

      let angularKick = (rng() - 0.5) * 0.05 * intensity;
      if (isTall && Math.abs(Math.cos(b.angle)) > 0.28) {
        const sign = Math.sin(b.angle) >= 0 ? 1 : -1;
        angularKick += sign * 0.036 * intensity;
      }
      Matter.Body.setAngularVelocity(
        b,
        clamp(
          b.angularVelocity + angularKick,
          -MAX_SUBSTEP_ANGULAR_VEL,
          MAX_SUBSTEP_ANGULAR_VEL,
        ),
      );
      item.residualCurl = Math.max(0.45, item.residualCurl * 0.985);
    }
    return woken;
  }

  applyCompactStep(platenY: number, flattenRate: number): void {
    if (!this.engine || !this.bounds) return;
    const rate = clamp(flattenRate, 0.04, 0.6);
    const minY = this.bounds.binTopY + 8;
    const maxY = this.bounds.binBottomY - 6;

    for (const item of this.trackedBodies.values()) {
      const b = item.body;
      Matter.Sleeping.set(b, false);
      item.calmSteps = 0;

      const halfH = Math.max(3, item.visualHeight * 0.25);
      const topApprox = b.position.y - halfH;
      if (topApprox < platenY) {
        const localMaxY = Math.min(maxY, this.getContourSurfaceY(b.position.x) - 4);
        const pushedY = clamp(
          b.position.y + (platenY - topApprox) * (0.45 + 0.35 * rate),
          minY,
          Math.max(minY, localMaxY),
        );
        const minX = this.bounds.binLeftX + Math.max(3, item.visualWidth * 0.35);
        const maxX = Math.max(
          minX,
          this.bounds.binRightX - Math.max(3, item.visualWidth * 0.35),
        );
        const spreadX =
          b.position.x < (minX + maxX) * 0.5 ? -0.45 * rate : 0.45 * rate;
        Matter.Body.setPosition(
          b,
          Matter.Vector.create(clamp(b.position.x + spreadX, minX, maxX), pushedY),
        );
        Matter.Body.setVelocity(
          b,
          Matter.Vector.create(b.velocity.x * 0.5, 0),
        );
      }

      if (item.visualHeight > item.visualWidth * 1.45) {
        const twoPi = Math.PI * 2;
        let wrapped = ((b.angle % twoPi) + twoPi) % twoPi;
        if (wrapped > Math.PI) wrapped -= twoPi;
        const target = wrapped >= 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
        Matter.Body.setAngle(b, b.angle + (target - wrapped) * rate * 0.65);
        Matter.Body.setAngularVelocity(b, b.angularVelocity * 0.4);
      }
      item.residualCurl = Math.max(0.35, item.residualCurl * (1 - rate * 0.2));
    }
  }

  setImpactListener(listener: ((event: PaperImpactEvent) => void) | null): void {
    this.impactListener = listener;
  }

  clear(): void {
    if (this.engine) {
      for (const item of this.trackedBodies.values()) {
        Matter.Composite.remove(this.engine.world, item.body);
      }
      for (const wall of this.contourWalls) {
        Matter.Composite.remove(this.engine.world, wall);
      }
    }
    this.contourWalls = [];
    this.trackedBodies.clear();
    this.orderedBodyIds.length = 0;
    this.lastFragmentImpactMs.clear();
    this.recentImpactTimestamps.length = 0;
  }

  dispose(): void {
    this.clear();
    if (this.engine && this.collisionHandler) {
      Matter.Events.off(this.engine, 'collisionStart', this.collisionHandler);
    }
    this.collisionHandler = null;
    if (this.engine) {
      Matter.World.clear(this.engine.world, false);
      Matter.Engine.clear(this.engine);
    }
    this.engine = null;
    this.walls = [];
    this.contourWalls = [];
    this.bounds = null;
    this.impactListener = null;
  }

  private rebuildWalls(bounds: WorldBounds): void {
    if (!this.engine) return;
    for (const wall of this.walls) {
      Matter.Composite.remove(this.engine.world, wall);
    }
    this.walls = [];

    const binW = Math.max(40, bounds.binRightX - bounds.binLeftX);
    const wallHeight = Math.max(300, bounds.binBottomY - bounds.binTopY + 320);
    const centerY = (bounds.binTopY - 240 + bounds.binBottomY + WALL_THICKNESS) * 0.5;

    const wallOpts: Matter.IChamferableBodyDefinition = {
      isStatic: true,
      friction: 0.6,
      restitution: 0.05,
      collisionFilter: {
        category: WALL_CATEGORY,
        mask: PAPER_CATEGORY,
      },
    };

    const leftWall = Matter.Bodies.rectangle(
      bounds.binLeftX - WALL_THICKNESS * 0.5,
      centerY,
      WALL_THICKNESS,
      wallHeight,
      { ...wallOpts, label: 'wall:left' },
    );
    const rightWall = Matter.Bodies.rectangle(
      bounds.binRightX + WALL_THICKNESS * 0.5,
      centerY,
      WALL_THICKNESS,
      wallHeight,
      { ...wallOpts, label: 'wall:right' },
    );
    const floorWall = Matter.Bodies.rectangle(
      bounds.binLeftX + binW * 0.5,
      bounds.binBottomY + WALL_THICKNESS * 0.5,
      binW + WALL_THICKNESS * 2,
      WALL_THICKNESS,
      { ...wallOpts, label: 'wall:floor' },
    );

    this.walls = [leftWall, rightWall, floorWall];
    Matter.Composite.add(this.engine.world, this.walls);
  }

  private handleCollisionStart(
    event: Matter.IEventCollision<Matter.Engine>,
  ): void {
    if (!this.impactListener || !this.bounds) return;

    const binSpan = Math.max(1, this.bounds.binRightX - this.bounds.binLeftX);

    for (const pair of event.pairs) {
      const a = this.trackedBodies.get(pair.bodyA.id);
      const b = this.trackedBodies.get(pair.bodyB.id);
      const primary = a ?? b;
      if (!primary) continue;

      if (pair.bodyA.isSleeping && pair.bodyB.isSleeping) continue;

      const relVx = pair.bodyA.velocity.x - pair.bodyB.velocity.x;
      const relVy = pair.bodyA.velocity.y - pair.bodyB.velocity.y;
      const relSpeedPxSec = Math.hypot(relVx, relVy) * 60;

      if (relSpeedPxSec < MIN_IMPACT_SPEED_PX_SEC) continue;

      const lastTime = this.lastFragmentImpactMs.get(primary.fragment.id);
      if (
        lastTime !== undefined &&
        this.physicsTimeMs - lastTime < IMPACT_COOLDOWN_MS
      ) {
        continue;
      }

      // Enforce global max impacts per second window
      while (
        this.recentImpactTimestamps.length > 0 &&
        this.physicsTimeMs - (this.recentImpactTimestamps[0] ?? 0) > 1000
      ) {
        this.recentImpactTimestamps.shift();
      }
      if (this.recentImpactTimestamps.length >= MAX_IMPACTS_PER_SECOND) {
        continue;
      }

      this.lastFragmentImpactMs.set(primary.fragment.id, this.physicsTimeMs);
      this.recentImpactTimestamps.push(this.physicsTimeMs);

      const intensityProxy = clamp(
        (relSpeedPxSec - MIN_IMPACT_SPEED_PX_SEC) / 260,
        0.05,
        1,
      );
      const panX = clamp(
        (primary.body.position.x - this.bounds.binLeftX) / binSpan,
        0,
        1,
      );

      this.impactListener({
        type: 'paperImpact',
        jobId: primary.jobId,
        fragmentId: primary.fragment.id,
        materialId: primary.fragment.materialId,
        timeMs: this.physicsTimeMs,
        intensityProxy: Number(intensityProxy.toFixed(3)),
        panX: Number(panX.toFixed(3)),
      });
    }
  }
}

/**
 * Backward-compatible alias for M0/M1 tests during migration.
 */
export const M0PhysicsWorldStub = MatterPhysicsWorld;
