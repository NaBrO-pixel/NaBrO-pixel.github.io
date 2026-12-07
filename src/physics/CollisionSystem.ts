import { CelestialBody } from '../objects/CelestialBody';
import { createId } from '../objects/BodyFactory';
import { C_LIGHT, G } from './constants';
import { assessCollision, type CollisionAssessment, type CollisionOutcome } from './CollisionOutcomes';
import { clampSpinVec, plungeRadius } from './Kerr';
import type { Vec3 } from './vector';

export type CollisionMode = 'pass' | 'merge' | 'bounce';
/** Merge first: it is the default and the physically realistic mode. */
export const COLLISION_MODES: CollisionMode[] = ['merge', 'bounce', 'pass'];
export const DEFAULT_COLLISION_MODE: CollisionMode = 'merge';
export const COLLISION_MODE_LABELS: Record<CollisionMode, string> = {
  merge: 'Merge (realistic, default)',
  bounce: 'Bounce (simplified, experimental)',
  pass: 'Pass through (experimental)',
};
export const COLLISION_MODE_HINT =
  'Merge: two bodies combine into one once their cross-sections overlap by at least 17 % of the smaller body\u2019s cross-sectional area (seen side-on), conserving mass, momentum, volume and the centre of mass; the likely real outcome (merger, partial accretion, hit-and-run, erosion or disruption) is assessed with published impact scaling laws and reported. ' +
  'Bounce is a simplified experimental mode: rigid spheres exchange an impulse set by the restitution, which planets and stars do not do. ' +
  'Pass through is experimental: bodies overlap freely. Black holes swallow what reaches them in every mode.';

/**
 * Resolves a collision of two bodies into the body that replaces them. Every outcome is currently
 * resolved as a complete merger (perfect accretion): partial accretion, hit-and-run, erosion and
 * disruption produce fragments whose masses and velocities are only partly constrained by the scaling
 * laws, and are not invented here. A physically calibrated resolver for an outcome can be registered
 * in RESOLVERS without changing the collision detection.
 */
export type CollisionResolver = (a: CelestialBody, b: CelestialBody, assessment: CollisionAssessment) => CelestialBody;
const completeMerger: CollisionResolver = (a, b) => mergeBodies(a, b);
export const RESOLVERS: Partial<Record<CollisionOutcome, CollisionResolver>> = {};
/** How a collision with this predicted outcome is resolved in the simulation. */
export function resolutionFor(outcome: CollisionOutcome): 'complete-merger' | 'custom' {
  return RESOLVERS[outcome] ? 'custom' : 'complete-merger';
}

export interface MergeEvent {
  removed: [CelestialBody, CelestialBody];
  created: CelestialBody;
  /** Black-hole mergers with gravitational waves on: mass-energy radiated (kg, E/c²) over the whole coalescence. */
  radiatedMass?: number;
  /** Physically predicted outcome of the impact (CollisionOutcomes), from the state at contact. */
  assessment?: CollisionAssessment;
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
    ...(primary.isBlackHole ? { spin: mergedSpin(a, b, m) } : {}),
  });
  return merged;
}

/**
 * Spin of a black hole formed by a merger or by swallowing a body, from conservation of angular
 * momentum: J = J₁ + J₂ + μ (r₂ − r₁) × (v₂ − v₁), with each hole's J = χ G m²/c; then
 * χ = cJ/(GM²), limited to 0.998 (a horizon cannot spin faster: the excess is not absorbed).
 * The gravitational-wave merger model replaces this for two black holes (see Simulation).
 */
export function mergedSpin(a: CelestialBody, b: CelestialBody, M = a.mass + b.mass): Vec3 {
  const ja = (G * a.mass * a.mass) / C_LIGHT;
  const jb = (G * b.mass * b.mass) / C_LIGHT;
  const mu = (a.mass * b.mass) / M;
  const r = { x: b.position.x - a.position.x, y: b.position.y - a.position.y, z: b.position.z - a.position.z };
  const v = { x: b.velocity.x - a.velocity.x, y: b.velocity.y - a.velocity.y, z: b.velocity.z - a.velocity.z };
  const J = {
    x: ja * a.spin.x + jb * b.spin.x + mu * (r.y * v.z - r.z * v.y),
    y: ja * a.spin.y + jb * b.spin.y + mu * (r.z * v.x - r.x * v.z),
    z: ja * a.spin.z + jb * b.spin.z + mu * (r.x * v.y - r.y * v.x),
  };
  const k = C_LIGHT / (G * M * M);
  return clampSpinVec({ x: J.x * k, y: J.y * k, z: J.z * k });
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

/** Straight-line path of a body during the current step: start (at fraction ts of the step) and end. */
interface Segment {
  body: CelestialBody;
  ts: number;
  ps: { x: number; y: number; z: number };
  pe: { x: number; y: number; z: number };
  alive: boolean;
}

/** Position on a segment at step fraction t (t ≥ ts). */
function at(sg: Segment, t: number): { x: number; y: number; z: number } {
  const span = 1 - sg.ts;
  const f = span > 0 ? (t - sg.ts) / span : 1;
  return { x: sg.ps.x + (sg.pe.x - sg.ps.x) * f, y: sg.ps.y + (sg.pe.y - sg.ps.y) * f, z: sg.ps.z + (sg.pe.z - sg.ps.z) * f };
}

/**
 * Time of first contact (fraction of the step in [t0, 1]) of two spheres of combined radius R moving
 * on straight segments, or -1 if they do not touch. Solves |r0 + (r1 − r0)s|² = R² for the smaller
 * root, in a numerically stable form; contact at the start (already touching) returns t0.
 */
export function firstContact(sa: Segment, sb: Segment, R: number): number {
  const t0 = Math.max(sa.ts, sb.ts);
  const a0 = at(sa, t0), b0 = at(sb, t0);
  const r0x = b0.x - a0.x, r0y = b0.y - a0.y, r0z = b0.z - a0.z;
  const c = r0x * r0x + r0y * r0y + r0z * r0z - R * R;
  if (c <= 0) return t0;
  const dx = sb.pe.x - sa.pe.x - r0x, dy = sb.pe.y - sa.pe.y - r0y, dz = sb.pe.z - sa.pe.z - r0z;
  const A = dx * dx + dy * dy + dz * dz;
  const B = 2 * (r0x * dx + r0y * dy + r0z * dz);
  if (!(A > 0) || B >= 0) return -1; // not moving relative to each other, or moving apart
  const disc = B * B - 4 * A * c;
  if (disc < 0) return -1; // closest approach is wider than R
  const q = 0.5 * (-B + Math.sqrt(disc)); // > 0
  const sRoot = c / q; // smaller root
  if (!(sRoot >= 0 && sRoot <= 1)) return -1;
  return t0 + sRoot * (1 - t0);
}

/** Pushes two overlapping spheres apart along their centre line, mass-weighted so the centre of mass stays put. */
function separate(a: CelestialBody, b: CelestialBody, n: { x: number; y: number; z: number }): void {
  const dx = b.position.x - a.position.x, dy = b.position.y - a.position.y, dz = b.position.z - a.position.z;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const R = a.radius + b.radius;
  if (d >= R) return;
  // along the actual centre line when it is defined, otherwise along the contact normal
  const ux = d > 0 ? dx / d : n.x, uy = d > 0 ? dy / d : n.y, uz = d > 0 ? dz / d : n.z;
  const overlap = (R - d) * (1 + 1e-12) + R * 1e-15;
  const M = a.mass + b.mass;
  const sa = overlap * (b.mass / M), sb = overlap * (a.mass / M);
  a.position.x -= ux * sa; a.position.y -= uy * sa; a.position.z -= uz * sa;
  b.position.x += ux * sb; b.position.y += uy * sb; b.position.z += uz * sb;
}

/** Equal and opposite impulse along n removing (1 + e) times the closing speed; returns false if not closing. */
function impulse(a: CelestialBody, b: CelestialBody, n: { x: number; y: number; z: number }, e: number): boolean {
  const vn = (a.velocity.x - b.velocity.x) * n.x + (a.velocity.y - b.velocity.y) * n.y + (a.velocity.z - b.velocity.z) * n.z;
  if (!(vn > 0)) return false;
  const j = ((1 + e) * vn) / (1 / a.mass + 1 / b.mass);
  const ja = j / a.mass, jb = j / b.mass;
  a.velocity.x -= n.x * ja; a.velocity.y -= n.y * ja; a.velocity.z -= n.z * ja;
  b.velocity.x += n.x * jb; b.velocity.y += n.y * jb; b.velocity.z += n.z * jb;
  return true;
}

/**
 * Continuous (swept) collision detection and response, using the bodies' real physical radii.
 *
 * Every body is taken to move in a straight line from `prevPosition` to `position` during the
 * step. For each pair the time of first contact is found exactly (a quadratic in time), so bodies
 * cannot tunnel through each other however fast they move or however small they are. Contacts
 * are then resolved in time order: after a bounce or merge the bodies involved get new paths for
 * the rest of the step and their pairs are re-tested, so chains of collisions within one step
 * (A hits B, B then hits C) are handled. Black holes swallow whatever touches the horizon in every
 * mode; wormhole mouths are skipped (they transport bodies, see Simulation).
 *
 * `dt` is the step length: a bounced body moves on with its new velocity for the rest of the step.
 */
/**
 * Merge mode: two bodies merge once their cross-sections overlap by at least this fraction of the
 * smaller body's cross-sectional area πr².
 */
export const MERGE_OVERLAP_FRACTION = 0.17;

/**
 * Area of overlap (lens) of two circles of radii r1 and r2 whose centres are d apart: the overlap
 * of the bodies' cross-sections in the plane through both centres (seen side-on).
 */
export function overlapArea(r1: number, r2: number, d: number): number {
  if (d >= r1 + r2) return 0;
  const rs = Math.min(r1, r2), rl = Math.max(r1, r2);
  if (d <= rl - rs) return Math.PI * rs * rs; // the smaller disc lies inside the larger
  const a1 = r1 * r1 * Math.acos(Math.min(1, Math.max(-1, (d * d + r1 * r1 - r2 * r2) / (2 * d * r1))));
  const a2 = r2 * r2 * Math.acos(Math.min(1, Math.max(-1, (d * d + r2 * r2 - r1 * r1) / (2 * d * r2))));
  const k = (-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2);
  return a1 + a2 - 0.5 * Math.sqrt(Math.max(0, k));
}

/**
 * Centre separation at which the side-on overlap of the cross-sections reaches `fraction` of the
 * smaller body's cross-section πr². The overlap grows monotonically as the bodies approach, from 0 at
 * r1 + r2 to all of the smaller disc at |r1 − r2|, so the root is found by bisection (deterministic).
 */
export function mergeSeparation(r1: number, r2: number, fraction = MERGE_OVERLAP_FRACTION): number {
  const rs = Math.min(r1, r2), rl = Math.max(r1, r2);
  if (!(rs > 0)) return rl; // a point body merges when its centre enters the other body
  if (fraction <= 0) return r1 + r2;
  if (fraction >= 1) return rl - rs;
  const target = fraction * Math.PI * rs * rs;
  let lo = rl - rs, hi = rl + rs; // overlap(lo) = πrs² ≥ target ≥ 0 = overlap(hi)
  for (let i = 0; i < 64; i++) {
    const mid = 0.5 * (lo + hi);
    if (overlapArea(rs, rl, mid) >= target) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * Distance at which a pair interacts: touching radii (bounce), the 17 % cross-section overlap (merge),
 * or for a black hole the horizon / relativistic plunge radius.
 */
function contactRadius(a: CelestialBody, b: CelestialBody, plunge?: { G: number; c: number }, mode: CollisionMode = 'bounce'): number {
  const R = a.radius + b.radius;
  if (!(a.isBlackHole || b.isBlackHole)) return mode === 'merge' ? mergeSeparation(a.radius, b.radius) : R;
  if (!plunge) return R;
  const r = { x: b.position.x - a.position.x, y: b.position.y - a.position.y, z: b.position.z - a.position.z };
  const v = { x: b.velocity.x - a.velocity.x, y: b.velocity.y - a.velocity.y, z: b.velocity.z - a.velocity.z };
  return Math.max(R, plungeRadius(a.mass + b.mass, r, v, plunge.G, plunge.c));
}

export class CollisionSystem {
  /** Pairs that were in contact in the previous call: a contact continuing from it is not a new bounce. */
  private overlapping = new Set<string>();

  reset(): void {
    this.overlapping.clear();
  }

  /**
   * With `plunge` (relativity on), a pair with a black hole merges once it passes the relativistic
   * plunge radius of its relative orbit (Kerr.plungeRadius), not only when the horizon is touched.
   */
  process(bodies: CelestialBody[], mode: CollisionMode, restitution: number, dt = 0, plunge?: { G: number; c: number }): CollisionResult {
    const result: CollisionResult = { bodies, merges: [], bounces: 0, changed: false };
    const anyBlackHole = bodies.some((b) => b.isBlackHole);
    if ((mode === 'pass' && !anyBlackHole) || bodies.length < 2) {
      this.overlapping.clear();
      return result;
    }
    const e = Math.min(1, Math.max(0, restitution));
    const segs: Segment[] = bodies.map((b) => ({ body: b, ts: 0, ps: { ...b.prevPosition }, pe: { ...b.position }, alive: true }));
    const contacts = new Set<string>();
    const bouncedThisStep = new Set<string>();
    const removed = new Set<CelestialBody>();
    const created: CelestialBody[] = [];

    const relevant = (a: CelestialBody, b: CelestialBody) => {
      if (a.isWormhole || b.isWormhole) return false;
      if (a.isBlackHole || b.isBlackHole) return true;
      return mode !== 'pass';
    };
    // candidate contacts: [time, index a, index b]; recomputed only for segments that change
    let cand: [number, number, number][] = [];
    const testPair = (i: number, j: number) => {
      const sa = segs[i], sb = segs[j];
      if (!sa.alive || !sb.alive || !relevant(sa.body, sb.body)) return;
      if (bouncedThisStep.has(pairKey(sa.body, sb.body))) return;
      const R = sa.body.radius + sb.body.radius;
      let t = firstContact(sa, sb, R);
      // merging needs more than a touch: find when the overlap reaches 17 % (or the black hole captures)
      if (t >= 0 || sa.body.isBlackHole || sb.body.isBlackHole) t = firstContact(sa, sb, contactRadius(sa.body, sb.body, plunge, mode));
      if (t >= 0) cand.push([t, i, j]);
    };
    for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) testPair(i, j);

    // Each event removes a pair for the rest of the step or removes bodies, so this terminates;
    // the cap is a safety net only.
    let guard = 4 * segs.length * segs.length + 16;
    while (cand.length > 0 && guard-- > 0) {
      // earliest contact; ties broken by body order (deterministic)
      let k = 0;
      for (let q = 1; q < cand.length; q++) {
        const c = cand[q], best = cand[k];
        if (c[0] < best[0] || (c[0] === best[0] && (c[1] < best[1] || (c[1] === best[1] && c[2] < best[2])))) k = q;
      }
      const [t, i, j] = cand[k];
      const sa = segs[i], sb = segs[j];
      const a = sa.body, b = sb.body;
      const key = pairKey(a, b);
      contacts.add(key);
      const pa = at(sa, t), pb = at(sb, t);
      let changedIdx: number[];
      if (a.isBlackHole || b.isBlackHole || mode === 'merge') {
        // assess the impact at the moment of contact, then resolve it (a complete merger by default)
        const assessment = assessCollision(a, b, { x: pb.x - pa.x, y: pb.y - pa.y, z: pb.z - pa.z }, { x: b.velocity.x - a.velocity.x, y: b.velocity.y - a.velocity.y, z: b.velocity.z - a.velocity.z }, G);
        const merged = (RESOLVERS[assessment.outcome] ?? completeMerger)(a, b, assessment);
        // continue the step on the centre-of-mass path (straight, since momentum is conserved)
        const wa = a.mass / (a.mass + b.mass), wb = 1 - wa;
        merged.prevPosition = {
          x: a.prevPosition.x * wa + b.prevPosition.x * wb,
          y: a.prevPosition.y * wa + b.prevPosition.y * wb,
          z: a.prevPosition.z * wa + b.prevPosition.z * wb,
        };
        removed.add(a);
        removed.add(b);
        created.push(merged);
        result.merges.push({ removed: [a, b], created: merged, assessment });
        result.changed = true;
        sa.alive = false;
        sb.alive = false;
        segs.push({
          body: merged,
          ts: t,
          ps: { x: pa.x * wa + pb.x * wb, y: pa.y * wa + pb.y * wb, z: pa.z * wa + pb.z * wb },
          pe: { ...merged.position },
          alive: true,
        });
        changedIdx = [segs.length - 1];
      } else {
        // bounce at the contact point, along the line of centres at the moment of contact
        bouncedThisStep.add(key);
        let nx = pb.x - pa.x, ny = pb.y - pa.y, nz = pb.z - pa.z;
        let d = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (!(d > 0)) {
          // coincident centres: use the relative velocity, else the x axis
          nx = a.velocity.x - b.velocity.x; ny = a.velocity.y - b.velocity.y; nz = a.velocity.z - b.velocity.z;
          d = Math.sqrt(nx * nx + ny * ny + nz * nz);
          if (!(d > 0)) { nx = 1; ny = 0; nz = 0; d = 1; }
        }
        const n = { x: nx / d, y: ny / d, z: nz / d };
        // a contact carried over from the previous step is resting contact: no new bounce, but the
        // closing velocity is removed (e = 0) so gravity cannot press the spheres into each other
        const persistent = this.overlapping.has(key) && t === 0;
        if (impulse(a, b, n, persistent ? 0 : e) && !persistent) result.bounces++;
        result.changed = true;
        // rest of the step from the contact point with the new velocities
        const rest = (1 - t) * dt;
        for (const [sg, p] of [[sa, pa], [sb, pb]] as const) {
          const body = sg.body;
          body.position = { x: p.x + body.velocity.x * rest, y: p.y + body.velocity.y * rest, z: p.z + body.velocity.z * rest };
          body.prevPosition = { ...p };
          sg.ts = t;
          sg.ps = { ...p };
          sg.pe = { ...body.position };
        }
        separate(a, b, n);
        sa.pe = { ...a.position };
        sb.pe = { ...b.position };
        changedIdx = [i, j];
      }
      // drop candidates involving the changed or removed bodies and re-test them against the rest
      const touched = new Set<number>([i, j, ...changedIdx]);
      cand = cand.filter((c) => !touched.has(c[1]) && !touched.has(c[2]));
      for (const ci of changedIdx) for (let q = 0; q < segs.length; q++) if (q !== ci) testPair(Math.min(q, ci), Math.max(q, ci));
    }

    // Final safety pass: no two solid bodies are left interpenetrating in bounce mode.
    if (mode === 'bounce') {
      const live = segs.filter((sg) => sg.alive).map((sg) => sg.body);
      for (let i = 0; i < live.length; i++) {
        for (let j = i + 1; j < live.length; j++) {
          const a = live[i], b = live[j];
          if (a.isWormhole || b.isWormhole || a.isBlackHole || b.isBlackHole) continue;
          const dx = b.position.x - a.position.x, dy = b.position.y - a.position.y, dz = b.position.z - a.position.z;
          const R = a.radius + b.radius;
          if (dx * dx + dy * dy + dz * dz >= R * R) continue;
          contacts.add(pairKey(a, b));
          separate(a, b, { x: 1, y: 0, z: 0 });
          result.changed = true;
        }
      }
    }

    this.overlapping = contacts;
    if (result.merges.length > 0) {
      result.bodies = segs.filter((sg) => sg.alive).map((sg) => sg.body);
    }
    return result;
  }
}
