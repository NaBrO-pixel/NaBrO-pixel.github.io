import { kerrRingdown } from './Kerr';
import type { Vec3 } from './vector';

/** Minimal shape the gravity engine needs; CelestialBody satisfies it. */
export interface GravitatingBody {
  mass: number;
  position: Vec3;
  acceleration: Vec3;
  /** Parcels of one tidal debris stream do not attract each other (ballistic approximation). */
  stream?: string;
}

/** True for two parcels of the same tidal debris stream: their mutual gravity is left out. */
export function sameStream(a: { stream?: string }, b: { stream?: string }): boolean {
  return a.stream !== undefined && a.stream === b.stream;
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
    const st = bi.stream;
    for (let j = i + 1; j < n; j++) {
      const bj = bodies[j];
      if (st !== undefined && st === bj.stream) continue;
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
      if (sameStream(bi, bj)) continue;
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

/**
 * Newtonian plus 1PN accelerations in a single pass over the pairs (relativity is always on in the
 * app, so this is the hot loop): the same result as computeAccelerations followed by
 * addPostNewtonianAccelerations, up to rounding. If `potential` is given, it also receives each
 * body's Newtonian potential Φ_i = −Σ G m_j / r (for the proper-time clocks).
 */
export function computeRelativisticAccelerations(bodies: readonly MovingGravitatingBody[], G: number, c: number, softening: number, potential?: Float64Array): void {
  const n = bodies.length;
  const eps2 = softening * softening;
  const invC2 = 1 / (c * c);
  for (let i = 0; i < n; i++) {
    const a = bodies[i].acceleration;
    a.x = 0;
    a.y = 0;
    a.z = 0;
    if (potential) potential[i] = 0;
  }
  for (let i = 0; i < n; i++) {
    const bi = bodies[i];
    const pi = bi.position, vi = bi.velocity, ai = bi.acceleration;
    const mi = bi.mass;
    const st = bi.stream;
    for (let j = i + 1; j < n; j++) {
      const bj = bodies[j];
      if (st !== undefined && st === bj.stream) continue;
      const pj = bj.position, vj = bj.velocity;
      // r = r_i − r_j
      const rx = pi.x - pj.x, ry = pi.y - pj.y, rz = pi.z - pj.z;
      const r2 = rx * rx + ry * ry + rz * rz + eps2;
      if (!(r2 > 0)) continue; // coincident bodies without softening: force undefined, skip
      const r = Math.sqrt(r2);
      const invR3 = 1 / (r2 * r);
      if (!Number.isFinite(invR3)) continue;
      const mj = bj.mass;
      if (potential) {
        potential[i] -= (G * mj) / r;
        potential[j] -= (G * mi) / r;
      }
      // Newtonian: i is pulled toward j and j toward i
      let axi = -rx * G * mj * invR3, ayi = -ry * G * mj * invR3, azi = -rz * G * mj * invR3;
      let axj = rx * G * mi * invR3, ayj = ry * G * mi * invR3, azj = rz * G * mi * invR3;
      // 1PN relative acceleration, shared in proportion to the other body's mass
      const M = mi + mj;
      if (M > 0) {
        const vx = vi.x - vj.x, vy = vi.y - vj.y, vz = vi.z - vj.z;
        const v2 = vx * vx + vy * vy + vz * vz;
        const rv = rx * vx + ry * vy + rz * vz;
        const GM = G * M;
        const k = GM * invC2 * invR3;
        const cr = k * ((4 * GM) / r - v2);
        const cv = k * 4 * rv;
        const px = cr * rx + cv * vx, py = cr * ry + cv * vy, pz = cr * rz + cv * vz;
        if (Number.isFinite(px + py + pz)) {
          const wi = mj / M, wj = mi / M;
          axi += px * wi; ayi += py * wi; azi += pz * wi;
          axj -= px * wj; ayj -= py * wj; azj -= pz * wj;
        }
      }
      ai.x += axi; ai.y += ayi; ai.z += azi;
      const aj = bj.acceleration;
      aj.x += axj; aj.y += ayj; aj.z += azj;
    }
  }
}

/** Newtonian gravitational potential Φ = -Σ G m_j / r at a body's position (J/kg), other bodies only. */
export function potentialAt(target: GravitatingBody, bodies: readonly GravitatingBody[], G: number, softening: number): number {
  const eps2 = softening * softening;
  let phi = 0;
  for (const b of bodies) {
    if (b === target || sameStream(b, target)) continue;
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

/** The pair radiating the most gravitational-wave power in the last evaluation. */
export interface GwSource {
  /** Indices into the body array. */
  i: number;
  j: number;
  /** Instantaneous radiated power of this pair (W, ≥ 0). */
  power: number;
  /** Separation (m) and Keplerian orbital period for that separation (s). */
  separation: number;
  period: number;
}

/**
 * Adds gravitational radiation reaction (the 2.5 post-Newtonian, dissipative term of general
 * relativity) to the accelerations, and returns the total radiated power and the strongest source.
 *
 * For every pair (relative orbit r = x_i − x_j, v = v_i − v_j, M = m_i + m_j, η = m_i m_j / M²,
 * n = r/|r|, ṙ = n·v):
 *
 *   a_RR = (8/5) η (GM)² / (c⁵ r³) · [ (3v² + 17/3 · GM/r) ṙ n − (v² + 3 GM/r) v ]
 *
 * shared like the 1PN term (a_i += m_j/M a_RR, a_j −= m_i/M a_RR), so momentum is conserved.
 * For a circular orbit it removes energy at exactly the quadrupole (Peters) rate
 * P = (32/5) G⁴ m_i² m_j² M / (c⁵ r⁵), which makes binaries spiral in and merge.
 */
export function addRadiationReaction(
  bodies: readonly MovingGravitatingBody[],
  G: number,
  c: number,
  softening: number,
  apply = true,
): { power: number; source: GwSource | null } {
  const n = bodies.length;
  const eps2 = softening * softening;
  const c5 = c * c * c * c * c;
  let total = 0;
  let best: GwSource | null = null;
  for (let i = 0; i < n; i++) {
    const bi = bodies[i];
    for (let j = i + 1; j < n; j++) {
      const bj = bodies[j];
      if (sameStream(bi, bj)) continue;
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
      const rdot = (rx * vx + ry * vy + rz * vz) / r;
      const GM = G * M;
      const eta = (bi.mass * bj.mass) / (M * M);
      const k = ((8 / 5) * eta * GM * GM) / (c5 * r2 * r);
      const cn = (k * (3 * v2 + ((17 / 3) * GM) / r) * rdot) / r; // coefficient of r (= n·r)
      const cv = -k * (v2 + (3 * GM) / r);
      const ax = cn * rx + cv * vx;
      const ay = cn * ry + cv * vy;
      const az = cn * rz + cv * vz;
      if (!Number.isFinite(ax + ay + az)) continue;
      // power lost by the relative orbit: −μ v·a_RR (μ = reduced mass)
      const mu = eta * M;
      const power = Math.max(0, -mu * (vx * ax + vy * ay + vz * az));
      total += power;
      if (!best || power > best.power) best = { i, j, power, separation: r, period: 2 * Math.PI * Math.sqrt((r2 * r) / GM) };
      if (!apply) continue;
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
  return { power: total, source: best };
}

/**
 * Gravitational-wave strain seen by a distant observer on the +Z axis at distance D (quadrupole
 * formula, transverse-traceless part): h+ = G/(c⁴D)·(Ï_xx − Ï_yy), h× = 2G/(c⁴D)·Ï_xy, with
 * Ï_ij = Σ m (a_i x_j + 2 v_i v_j + x_i a_j) in the centre-of-mass frame.
 */
export function strainOnZAxis(bodies: readonly MovingGravitatingBody[], G: number, c: number, D: number): { plus: number; cross: number } {
  let M = 0;
  const X = { x: 0, y: 0 };
  const V = { x: 0, y: 0 };
  for (const b of bodies) {
    M += b.mass;
    X.x += b.mass * b.position.x;
    X.y += b.mass * b.position.y;
    V.x += b.mass * b.velocity.x;
    V.y += b.mass * b.velocity.y;
  }
  if (!(M > 0)) return { plus: 0, cross: 0 };
  X.x /= M; X.y /= M; V.x /= M; V.y /= M;
  let ixx = 0, iyy = 0, ixy = 0;
  for (const b of bodies) {
    const x = b.position.x - X.x, y = b.position.y - X.y;
    const vx = b.velocity.x - V.x, vy = b.velocity.y - V.y;
    const ax = b.acceleration.x, ay = b.acceleration.y;
    ixx += b.mass * (2 * ax * x + 2 * vx * vx);
    iyy += b.mass * (2 * ay * y + 2 * vy * vy);
    ixy += b.mass * (ax * y + 2 * vx * vy + x * ay);
  }
  const k = G / (c * c * c * c * D);
  return { plus: k * (ixx - iyy), cross: 2 * k * ixy };
}

/** Fundamental (l = m = 2) quasi-normal mode of a non-rotating black hole: f (Hz) and τ (s). See Kerr.kerrRingdown. */
export function ringdownMode(M: number, G: number, c: number): { frequency: number; tau: number } {
  return kerrRingdown(M, 0, G, c);
}

/** A body that may carry spin (dimensionless χ; non-zero only for black holes). */
export interface SpinningBody extends MovingGravitatingBody {
  spin: Vec3;
}

const hasSpin = (b: SpinningBody) => b.spin.x !== 0 || b.spin.y !== 0 || b.spin.z !== 0;

/**
 * Spin–orbit coupling (1.5PN, "frame dragging"): the leading effect of black-hole spin on orbits,
 * in harmonic coordinates with the covariant spin supplementary condition (Kidder 1995, eq. 2.2c).
 * For each pair with x = x₁ − x₂, v = v₁ − v₂, n = x/r, ṙ = n·v, m = m₁ + m₂, δm = m₁ − m₂,
 * spins S_i = χ_i G m_i²/c, S = S₁ + S₂ and Δ = m (S₂/m₂ − S₁/m₁):
 *
 *   a_SO = G/(c² r³) { 6n [(n × v)·(2S + (δm/m)Δ)] − v × (7S + 3(δm/m)Δ) + 3ṙ n × (3S + (δm/m)Δ) }
 *
 * shared by mass ratio like the 1PN term (total momentum conserved). For a test body around a
 * spinning hole this gives the Lense–Thirring precession of the orbital plane, dΩ/dt = 2GJ/(c²a³(1−e²)^{3/2}),
 * and slows the periapsis advance of prograde orbits, dω/dt = −6GJ cos i/(c²a³(1−e²)^{3/2})
 * (in the equatorial plane the longitude of periapsis moves at −4GJ/(c²a³(1−e²)^{3/2})).
 */
export function addSpinOrbitAccelerations(bodies: readonly SpinningBody[], G: number, c: number, softening: number): void {
  if (!bodies.some(hasSpin)) return;
  const n = bodies.length;
  const eps2 = softening * softening;
  const invC = 1 / c;
  for (let i = 0; i < n; i++) {
    const b1 = bodies[i];
    const s1 = hasSpin(b1);
    for (let j = i + 1; j < n; j++) {
      const b2 = bodies[j];
      if (!s1 && !hasSpin(b2)) continue;
      const m1 = b1.mass, m2 = b2.mass, m = m1 + m2;
      if (!(m1 > 0 && m2 > 0)) continue;
      const rx = b1.position.x - b2.position.x, ry = b1.position.y - b2.position.y, rz = b1.position.z - b2.position.z;
      const r2 = rx * rx + ry * ry + rz * rz + eps2;
      if (!(r2 > 0)) continue;
      const r = Math.sqrt(r2);
      const nx = rx / r, ny = ry / r, nz = rz / r;
      const vx = b1.velocity.x - b2.velocity.x, vy = b1.velocity.y - b2.velocity.y, vz = b1.velocity.z - b2.velocity.z;
      const rdot = nx * vx + ny * vy + nz * vz;
      // spin angular momenta (kg m²/s)
      const k1 = (G * m1 * m1) * invC, k2 = (G * m2 * m2) * invC;
      const S1x = k1 * b1.spin.x, S1y = k1 * b1.spin.y, S1z = k1 * b1.spin.z;
      const S2x = k2 * b2.spin.x, S2y = k2 * b2.spin.y, S2z = k2 * b2.spin.z;
      const Sx = S1x + S2x, Sy = S1y + S2y, Sz = S1z + S2z;
      const d = (m1 - m2) / m; // δm/m
      const Dx = m * (S2x / m2 - S1x / m1), Dy = m * (S2y / m2 - S1y / m1), Dz = m * (S2z / m2 - S1z / m1);
      // A = 2S + dΔ, B = 7S + 3dΔ, C = 3S + dΔ
      const Ax = 2 * Sx + d * Dx, Ay = 2 * Sy + d * Dy, Az = 2 * Sz + d * Dz;
      const Bx = 7 * Sx + 3 * d * Dx, By = 7 * Sy + 3 * d * Dy, Bz = 7 * Sz + 3 * d * Dz;
      const Cx = 3 * Sx + d * Dx, Cy = 3 * Sy + d * Dy, Cz = 3 * Sz + d * Dz;
      // (n × v)·A
      const nvA = (ny * vz - nz * vy) * Ax + (nz * vx - nx * vz) * Ay + (nx * vy - ny * vx) * Az;
      const k = G / (c * c * r2 * r);
      const ax = k * (6 * nx * nvA - (vy * Bz - vz * By) + 3 * rdot * (ny * Cz - nz * Cy));
      const ay = k * (6 * ny * nvA - (vz * Bx - vx * Bz) + 3 * rdot * (nz * Cx - nx * Cz));
      const az = k * (6 * nz * nvA - (vx * By - vy * Bx) + 3 * rdot * (nx * Cy - ny * Cx));
      if (!Number.isFinite(ax + ay + az)) continue;
      const w1 = m2 / m, w2 = m1 / m;
      b1.acceleration.x += ax * w1;
      b1.acceleration.y += ay * w1;
      b1.acceleration.z += az * w1;
      b2.acceleration.x -= ax * w2;
      b2.acceleration.y -= ay * w2;
      b2.acceleration.z -= az * w2;
    }
  }
}

/**
 * Relativistic spin precession (1.5PN spin–orbit, Kidder 1995 eq. 2.4): each spin turns about the
 * orbital angular momentum of every pair it belongs to, dS₁/dt = Ω₁ × S₁ with
 *
 *   Ω₁ = G/(c² r³) (2 + 3m₂/(2m₁)) L_N,   L_N = μ x × v
 *
 * (geodetic / de Sitter precession plus frame dragging by the partner). The magnitude |χ| is kept
 * exactly: the spin is rotated by the angle |Ω|·dt. Together with the orbit's response to
 * addSpinOrbitAccelerations, the total angular momentum L + S₁ + S₂ is conserved at this order.
 */
export function precessSpins(bodies: readonly SpinningBody[], G: number, c: number, softening: number, dt: number): void {
  if (!bodies.some(hasSpin)) return;
  const n = bodies.length;
  const eps2 = softening * softening;
  const omegas = new Float64Array(3 * n);
  let any = false;
  for (let i = 0; i < n; i++) {
    const b1 = bodies[i];
    for (let j = 0; j < n; j++) {
      if (j === i || !hasSpin(b1)) continue;
      const b2 = bodies[j];
      const m1 = b1.mass, m2 = b2.mass;
      if (!(m1 > 0 && m2 > 0)) continue;
      const rx = b1.position.x - b2.position.x, ry = b1.position.y - b2.position.y, rz = b1.position.z - b2.position.z;
      const r2 = rx * rx + ry * ry + rz * rz + eps2;
      if (!(r2 > 0)) continue;
      const r = Math.sqrt(r2);
      const vx = b1.velocity.x - b2.velocity.x, vy = b1.velocity.y - b2.velocity.y, vz = b1.velocity.z - b2.velocity.z;
      const mu = (m1 * m2) / (m1 + m2);
      const k = ((G / (c * c * r2 * r)) * (2 + (3 * m2) / (2 * m1))) * mu;
      omegas[3 * i] += k * (ry * vz - rz * vy);
      omegas[3 * i + 1] += k * (rz * vx - rx * vz);
      omegas[3 * i + 2] += k * (rx * vy - ry * vx);
      any = true;
    }
  }
  if (!any) return;
  for (let i = 0; i < n; i++) {
    const wx = omegas[3 * i], wy = omegas[3 * i + 1], wz = omegas[3 * i + 2];
    const w = Math.sqrt(wx * wx + wy * wy + wz * wz);
    if (!(w > 0) || !Number.isFinite(w)) continue;
    // Rodrigues rotation of the spin by angle w·dt about the unit axis ω/|ω|
    const ux = wx / w, uy = wy / w, uz = wz / w;
    const th = w * dt;
    const cs = Math.cos(th), sn = Math.sin(th);
    const s = bodies[i].spin;
    const ud = ux * s.x + uy * s.y + uz * s.z;
    const cx = uy * s.z - uz * s.y, cy = uz * s.x - ux * s.z, cz = ux * s.y - uy * s.x;
    const nx = s.x * cs + cx * sn + ux * ud * (1 - cs);
    const ny = s.y * cs + cy * sn + uy * ud * (1 - cs);
    const nz = s.z * cs + cz * sn + uz * ud * (1 - cs);
    s.x = nx;
    s.y = ny;
    s.z = nz;
  }
}
