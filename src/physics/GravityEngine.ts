import type { Vec3 } from './vector';

/** Minimal shape the gravity engine needs; CelestialBody satisfies it. */
export interface GravitatingBody {
  mass: number;
  position: Vec3;
  acceleration: Vec3;
}

/**
 * Computes the Newtonian gravitational acceleration of every body due to every other body
 * (direct O(N^2) summation, all three components independently):
 *
 *   a_i = G * sum_{j != i} m_j (r_j - r_i) / (|r_j - r_i|^2 + eps^2)^(3/2)
 *
 * Each unordered pair is visited once and Newton's third law is applied to both bodies,
 * which halves the work and makes total momentum conserved to rounding error.
 *
 * Pairs with zero separation and zero softening are skipped (the force is undefined there).
 * The results are written into `body.acceleration`.
 */
export function computeAccelerations(bodies: readonly GravitatingBody[], G: number, softening: number): void {
  const n = bodies.length;
  const eps2 = softening * softening;
  for (let i = 0; i < n; i++) {
    const a = bodies[i].acceleration;
    a.x = 0;
    a.y = 0;
    a.z = 0;
  }
  for (let i = 0; i < n; i++) {
    const bi = bodies[i];
    const pi = bi.position;
    const ai = bi.acceleration;
    const mi = bi.mass;
    for (let j = i + 1; j < n; j++) {
      const bj = bodies[j];
      const pj = bj.position;
      const dx = pj.x - pi.x;
      const dy = pj.y - pi.y;
      const dz = pj.z - pi.z;
      const r2 = dx * dx + dy * dy + dz * dz + eps2;
      if (!(r2 > 0)) continue; // coincident bodies without softening: force undefined, skip
      const invR3 = 1 / (r2 * Math.sqrt(r2));
      if (!Number.isFinite(invR3)) continue;
      const si = G * bj.mass * invR3; // scale for body i (pulled toward j)
      const sj = G * mi * invR3; // scale for body j (pulled toward i)
      ai.x += dx * si;
      ai.y += dy * si;
      ai.z += dz * si;
      const aj = bj.acceleration;
      aj.x -= dx * sj;
      aj.y -= dy * sj;
      aj.z -= dz * sj;
    }
  }
}

/**
 * Acceleration on a single body `target` from a set of sources (reference implementation
 * written directly from the formula; used by tests and the orbit helper).
 */
export function accelerationAt(position: Vec3, sources: readonly { mass: number; position: Vec3 }[], G: number, softening: number, exclude?: unknown): Vec3 {
  const out = { x: 0, y: 0, z: 0 };
  const eps2 = softening * softening;
  for (const s of sources) {
    if (s === exclude) continue;
    const dx = s.position.x - position.x;
    const dy = s.position.y - position.y;
    const dz = s.position.z - position.z;
    const r2 = dx * dx + dy * dy + dz * dz + eps2;
    if (!(r2 > 0)) continue;
    const f = (G * s.mass) / Math.pow(r2, 1.5);
    out.x += f * dx;
    out.y += f * dy;
    out.z += f * dz;
  }
  return out;
}

/** A body whose velocity is known (needed for the velocity-dependent relativistic terms). */
export interface MovingGravitatingBody extends GravitatingBody {
  velocity: Vec3;
}

/**
 * Adds the first post-Newtonian (1PN) correction of general relativity to the accelerations
 * already stored in `body.acceleration` (call after computeAccelerations).
 *
 * For every pair, the relative orbit (r = x_i - x_j, v = v_i - v_j, M = m_i + m_j) gets the
 * Schwarzschild-limit 1PN term
 *
 *   a_rel = G M / (c^2 r^3) * [ (4 G M / r - v^2) r + 4 (r · v) v ]
 *
 * shared between the two bodies in proportion to the other's mass (a_i += m_j/M a_rel,
 * a_j -= m_i/M a_rel), so total momentum is still conserved exactly. This reproduces the
 * relativistic periapsis advance Δω = 6πGM / (c^2 a (1 - e^2)) per orbit (43″ per century for
 * Mercury). Terms of order (m_i m_j / M^2), higher PN orders and gravitational radiation are omitted.
 */
export function addPostNewtonianAccelerations(bodies: readonly MovingGravitatingBody[], G: number, c: number, softening: number): void {
  const n = bodies.length;
  const eps2 = softening * softening;
  const invC2 = 1 / (c * c);
  for (let i = 0; i < n; i++) {
    const bi = bodies[i];
    for (let j = i + 1; j < n; j++) {
      const bj = bodies[j];
      const M = bi.mass + bj.mass;
      if (!(M > 0)) continue;
      const rx = bi.position.x - bj.position.x;
      const ry = bi.position.y - bj.position.y;
      const rz = bi.position.z - bj.position.z;
      const r2 = rx * rx + ry * ry + rz * rz + eps2;
      if (!(r2 > 0)) continue;
      const r = Math.sqrt(r2);
      const vx = bi.velocity.x - bj.velocity.x;
      const vy = bi.velocity.y - bj.velocity.y;
      const vz = bi.velocity.z - bj.velocity.z;
      const v2 = vx * vx + vy * vy + vz * vz;
      const rv = rx * vx + ry * vy + rz * vz;
      const GM = G * M;
      const k = (GM * invC2) / (r2 * r);
      const cr = k * ((4 * GM) / r - v2);
      const cv = k * 4 * rv;
      const ax = cr * rx + cv * vx;
      const ay = cr * ry + cv * vy;
      const az = cr * rz + cv * vz;
      if (!Number.isFinite(ax + ay + az)) continue;
      const wi = bj.mass / M;
      const wj = bi.mass / M;
      bi.acceleration.x += ax * wi;
      bi.acceleration.y += ay * wi;
      bi.acceleration.z += az * wi;
      bj.acceleration.x -= ax * wj;
      bj.acceleration.y -= ay * wj;
      bj.acceleration.z -= az * wj;
    }
  }
}

/** Newtonian gravitational potential Φ = -Σ G m_j / r at a body's position (J/kg), other bodies only. */
export function potentialAt(target: GravitatingBody, bodies: readonly GravitatingBody[], G: number, softening: number): number {
  const eps2 = softening * softening;
  let phi = 0;
  for (const b of bodies) {
    if (b === target) continue;
    const dx = b.position.x - target.position.x;
    const dy = b.position.y - target.position.y;
    const dz = b.position.z - target.position.z;
    const r2 = dx * dx + dy * dy + dz * dz + eps2;
    if (r2 > 0) phi -= (G * b.mass) / Math.sqrt(r2);
  }
  return phi;
}

/**
 * Rate of a body's own clock relative to coordinate time, in the weak-field approximation:
 * dτ/dt = sqrt(1 + 2Φ/c² − v²/c²). Returns 0 where the approximation breaks down (at or inside a horizon).
 */
export function clockRate(phi: number, speed: number, c: number): number {
  const x = 1 + (2 * phi) / (c * c) - (speed * speed) / (c * c);
  return x > 0 ? Math.sqrt(x) : 0;
}
