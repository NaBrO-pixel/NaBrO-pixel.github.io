import { CelestialBody } from '../objects/CelestialBody';
import { createId } from '../objects/BodyFactory';

export type CollisionMode = 'pass' | 'merge' | 'bounce';
export const COLLISION_MODES: CollisionMode[] = ['pass', 'merge', 'bounce'];
export const COLLISION_MODE_LABELS: Record<CollisionMode, string> = {
  pass: 'Pass through',
  merge: 'Merge',
  bounce: 'Bounce',
};

export interface MergeEvent {
  removed: [CelestialBody, CelestialBody];
  created: CelestialBody;
  /** Mass (kg) the remnant of a black-hole merger lost to gravitational waves (binding energy / c²). */
  bindingMass?: number;
}

export interface CollisionResult {
  /** The body list after collisions (a new array if any merge happened). */
  bodies: CelestialBody[];
  merges: MergeEvent[];
  bounces: number;
  /** True if any position/velocity/mass changed (accelerations must be recomputed). */
  changed: boolean;
}

const pairKey = (a: CelestialBody, b: CelestialBody) => (a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`);

/** Combines two bodies into one, conserving mass, volume, linear momentum and centre of mass. */
export function mergeBodies(a: CelestialBody, b: CelestialBody, id: string = createId()): CelestialBody {
  const m = a.mass + b.mass;
  const wa = a.mass / m;
  const wb = b.mass / m;
  // A black hole always survives a merger (the more massive one if both are black holes).
  const primary = a.isBlackHole !== b.isBlackHole ? (a.isBlackHole ? a : b) : a.mass >= b.mass ? a : b;
  const merged = new CelestialBody({
    id,
    name: primary.name,
    type: primary.type,
    color: primary.color,
    mass: m,
    // Volume is conserved, except for a black hole, whose horizon is set by the new mass.
    volume: a.volume + b.volume,
    // centre of mass position
    position: {
      x: a.position.x * wa + b.position.x * wb,
      y: a.position.y * wa + b.position.y * wb,
      z: a.position.z * wa + b.position.z * wb,
    },
    // v_new = (m1 v1 + m2 v2) / (m1 + m2)
    velocity: {
      x: a.velocity.x * wa + b.velocity.x * wb,
      y: a.velocity.y * wa + b.velocity.y * wb,
      z: a.velocity.z * wa + b.velocity.z * wb,
    },
    trailVisible: primary.trailVisible,
  });
  return merged;
}

/**
 * Applies an impulse-based elastic/inelastic collision between two overlapping spheres.
 * Conserves linear momentum exactly; kinetic energy is scaled along the contact normal by e^2.
 * Also separates the spheres (mass-weighted, so the centre of mass does not move).
 * Returns false if the bodies are already separating (no impulse applied).
 */
export function bounceBodies(a: CelestialBody, b: CelestialBody, restitution: number): boolean {
  let nx = b.position.x - a.position.x;
  let ny = b.position.y - a.position.y;
  let nz = b.position.z - a.position.z;
  let d = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (d === 0) {
    // Exactly coincident: pick the relative velocity direction, else the x axis.
    const rvx = a.velocity.x - b.velocity.x;
    const rvy = a.velocity.y - b.velocity.y;
    const rvz = a.velocity.z - b.velocity.z;
    const rl = Math.sqrt(rvx * rvx + rvy * rvy + rvz * rvz);
    if (rl > 0) {
      nx = rvx / rl;
      ny = rvy / rl;
      nz = rvz / rl;
    } else {
      nx = 1;
      ny = 0;
      nz = 0;
    }
    d = 0;
  } else {
    nx /= d;
    ny /= d;
    nz /= d;
  }
  const totalM = a.mass + b.mass;
  // Separate the overlapping spheres along the normal, preserving the centre of mass.
  const overlap = a.radius + b.radius - d;
  if (overlap > 0) {
    const sa = overlap * (b.mass / totalM);
    const sb = overlap * (a.mass / totalM);
    a.position.x -= nx * sa;
    a.position.y -= ny * sa;
    a.position.z -= nz * sa;
    b.position.x += nx * sb;
    b.position.y += ny * sb;
    b.position.z += nz * sb;
    a.prevPosition.x = a.position.x;
    a.prevPosition.y = a.position.y;
    a.prevPosition.z = a.position.z;
    b.prevPosition.x = b.position.x;
    b.prevPosition.y = b.position.y;
    b.prevPosition.z = b.position.z;
  }
  // Closing speed along the normal (positive = approaching).
  const vn =
    (a.velocity.x - b.velocity.x) * nx + (a.velocity.y - b.velocity.y) * ny + (a.velocity.z - b.velocity.z) * nz;
  if (vn <= 0) return overlap > 0;
  const e = Math.min(1, Math.max(0, restitution));
  const j = ((1 + e) * vn) / (1 / a.mass + 1 / b.mass);
  const ja = j / a.mass;
  const jb = j / b.mass;
  a.velocity.x -= nx * ja;
  a.velocity.y -= ny * ja;
  a.velocity.z -= nz * ja;
  b.velocity.x += nx * jb;
  b.velocity.y += ny * jb;
  b.velocity.z += nz * jb;
  return true;
}

/**
 * Smallest squared separation of two bodies during the last step, assuming straight-line
 * relative motion from their previous to their current positions.
 */
export function closestApproachSq(a: CelestialBody, b: CelestialBody): number {
  const p0x = b.prevPosition.x - a.prevPosition.x;
  const p0y = b.prevPosition.y - a.prevPosition.y;
  const p0z = b.prevPosition.z - a.prevPosition.z;
  const p1x = b.position.x - a.position.x;
  const p1y = b.position.y - a.position.y;
  const p1z = b.position.z - a.position.z;
  const dx = p1x - p0x;
  const dy = p1y - p0y;
  const dz = p1z - p0z;
  const dd = dx * dx + dy * dy + dz * dz;
  let t = dd > 0 ? -(p0x * dx + p0y * dy + p0z * dz) / dd : 1;
  t = Math.min(1, Math.max(0, t));
  const cx = p0x + dx * t;
  const cy = p0y + dy * t;
  const cz = p0z + dz * t;
  return cx * cx + cy * cy + cz * cz;
}

/**
 * Detects overlapping spheres (using their real physical radii) and resolves them according
 * to the collision mode. A pair is processed once when it starts overlapping; it is not processed
 * again until it has separated, preventing repeated handling of the same overlap.
 */
export class CollisionSystem {
  private overlapping = new Set<string>();

  reset(): void {
    this.overlapping.clear();
  }

  process(bodies: CelestialBody[], mode: CollisionMode, restitution: number): CollisionResult {
    const result: CollisionResult = { bodies, merges: [], bounces: 0, changed: false };
    const anyBlackHole = bodies.some((b) => b.isBlackHole);
    if ((mode === 'pass' && !anyBlackHole) || bodies.length < 2) {
      this.overlapping.clear();
      return result;
    }
    const n = bodies.length;
    const stillOverlapping = new Set<string>();
    const removed = new Set<CelestialBody>();
    const created: CelestialBody[] = [];

    for (let i = 0; i < n; i++) {
      const a = bodies[i];
      if (removed.has(a)) continue;
      for (let j = i + 1; j < n; j++) {
        const b = bodies[j];
        if (removed.has(b) || removed.has(a)) continue;
        if (a.isWormhole || b.isWormhole) continue; // mouths transport bodies instead (see Simulation)
        const dx = b.position.x - a.position.x;
        const dy = b.position.y - a.position.y;
        const dz = b.position.z - a.position.z;
        const rs = a.radius + b.radius;
        const absorb = a.isBlackHole || b.isBlackHole;
        if (absorb) {
          // Event-horizon capture happens in every collision mode. The horizon is tiny, so test the
          // closest approach during the last step (swept), not just the end positions.
          if (closestApproachSq(a, b) >= rs * rs) continue;
        } else {
          if (mode === 'pass') continue;
          if (dx * dx + dy * dy + dz * dz >= rs * rs) continue;
        }
        const key = pairKey(a, b);
        if (absorb || mode === 'merge') {
          const merged = mergeBodies(a, b);
          removed.add(a);
          removed.add(b);
          created.push(merged);
          result.merges.push({ removed: [a, b], created: merged });
          result.changed = true;
          break; // a no longer exists
        } else {
          stillOverlapping.add(key);
          if (this.overlapping.has(key)) continue; // already handled this overlap
          if (bounceBodies(a, b, restitution)) {
            result.bounces++;
            result.changed = true;
          }
        }
      }
    }
    this.overlapping = stillOverlapping;
    if (result.merges.length > 0) {
      result.bodies = bodies.filter((b) => !removed.has(b)).concat(created);
    }
    return result;
  }
}
