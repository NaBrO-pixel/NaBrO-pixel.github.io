/**
 * Two-body (Keplerian) orbital mechanics: conversion between orbital elements and state vectors,
 * osculating elements of a body relative to its primary, trajectory classification, barycentres and
 * the Lagrange points of the circular restricted three-body problem.
 *
 * In an N-body system the elements are *osculating*: those of the two-body orbit the body would follow
 * if every other body vanished at this instant. They change as other bodies perturb the motion; the
 * `perturbation` ratio says how far the two-body approximation can be trusted.
 *
 * Conventions: angles in radians; the reference plane is the XY plane and the reference direction +X;
 * inclination i ∈ [0, π] (i > π/2: retrograde); a < 0 for hyperbolic orbits, a = ∞ for parabolic ones;
 * μ = G(m₁ + m₂) for the relative orbit of a pair.
 */
import { add, cross, dot, length, scale, sub, type Vec3 } from './vector';

/** Classical elements. The periapsis distance q replaces a as the size so that parabolas (a = ∞) are included. */
export interface OrbitalElements {
  /** Eccentricity e ≥ 0. */
  e: number;
  /** Periapsis distance q = a(1 − e) (m), > 0. */
  q: number;
  /** Inclination i (rad), 0–π. */
  i: number;
  /** Longitude of the ascending node Ω (rad). */
  raan: number;
  /** Argument of periapsis ω (rad). */
  argp: number;
  /** Mean anomaly M (rad): ellipse M = E − e sin E; hyperbola M = e sinh H − H; parabola M = D + D³/3, D = tan(ν/2). */
  meanAnomaly: number;
}

/** Semi-major axis from periapsis distance and eccentricity (∞ for a parabola, negative for a hyperbola). */
export function semiMajorAxis(q: number, e: number): number {
  return Math.abs(1 - e) < 1e-12 ? Infinity : q / (1 - e);
}

/** Periapsis distance q = a(1 − e) from semi-major axis and eccentricity (a < 0 for a hyperbola). */
export function periapsisFromA(a: number, e: number): number {
  return a * (1 - e);
}

const TWO_PI = 2 * Math.PI;
const wrap = (x: number) => ((x % TWO_PI) + TWO_PI) % TWO_PI;

/** Solves Kepler's equation M = E − e sin E for the eccentric anomaly (e < 1), Newton–Raphson. */
export function eccentricAnomaly(M: number, e: number): number {
  const m = wrap(M);
  let E = e < 0.8 ? m : Math.PI;
  for (let k = 0; k < 100; k++) {
    const f = E - e * Math.sin(E) - m;
    const d = f / (1 - e * Math.cos(E));
    E -= d;
    if (Math.abs(d) < 1e-15) break;
  }
  return E;
}

/** Solves the hyperbolic Kepler equation M = e sinh H − H for H (e > 1), Newton–Raphson. */
export function hyperbolicAnomaly(M: number, e: number): number {
  let H = Math.asinh(M / e);
  for (let k = 0; k < 200; k++) {
    const f = e * Math.sinh(H) - H - M;
    const d = f / (e * Math.cosh(H) - 1);
    H -= d;
    if (Math.abs(d) < 1e-15 * Math.max(1, Math.abs(H))) break;
  }
  return H;
}

/** True anomaly ν from the mean anomaly (any conic). */
export function trueFromMean(M: number, e: number): number {
  if (Math.abs(e - 1) < 1e-12) {
    // Barker's equation M = D + D³/3: D = Y − 1/Y with Y³ = (3M + √(9M² + 4)) / 2
    const Y = Math.cbrt((3 * M + Math.sqrt(9 * M * M + 4)) / 2);
    return 2 * Math.atan(Y - 1 / Y);
  }
  if (e < 1) {
    const E = eccentricAnomaly(M, e);
    return 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
  }
  const H = hyperbolicAnomaly(M, e);
  return 2 * Math.atan(Math.sqrt((e + 1) / (e - 1)) * Math.tanh(H / 2));
}

/** Mean anomaly from the true anomaly (any conic); for an ellipse in [0, 2π). */
export function meanFromTrue(nu: number, e: number): number {
  if (Math.abs(e - 1) < 1e-12) {
    const D = Math.tan(nu / 2);
    return D + (D * D * D) / 3;
  }
  if (e < 1) {
    const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
    return wrap(E - e * Math.sin(E));
  }
  const H = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2));
  return e * Math.sinh(H) - H;
}

/** Rotates a vector from the perifocal frame (x to periapsis, z along h) to the reference frame: R₃(Ω) R₁(i) R₃(ω). */
function perifocalToInertial(v: { x: number; y: number }, i: number, raan: number, argp: number): Vec3 {
  const cO = Math.cos(raan), sO = Math.sin(raan), ci = Math.cos(i), si = Math.sin(i), cw = Math.cos(argp), sw = Math.sin(argp);
  return {
    x: (cO * cw - sO * sw * ci) * v.x + (-cO * sw - sO * cw * ci) * v.y,
    y: (sO * cw + cO * sw * ci) * v.x + (-sO * sw + cO * cw * ci) * v.y,
    z: sw * si * v.x + cw * si * v.y,
  };
}

/**
 * Relative position and velocity (of the orbiting body with respect to its primary) for the given
 * elements and gravitational parameter μ = G(m₁ + m₂).
 * r = p/(1 + e cos ν) along (cos ν, sin ν), v = √(μ/p) (−sin ν, e + cos ν), p = q(1 + e).
 * Hyperbolic and parabolic anomalies beyond the asymptotes are rejected.
 */
export function elementsToState(mu: number, el: OrbitalElements): { position: Vec3; velocity: Vec3 } {
  if (!(mu > 0) || !(el.q > 0) || !(el.e >= 0)) throw new Error('Need μ > 0, periapsis distance > 0 and e ≥ 0.');
  const nu = trueFromMean(el.meanAnomaly, el.e);
  const p = el.q * (1 + el.e);
  const den = 1 + el.e * Math.cos(nu);
  if (!(den > 0)) throw new Error('This anomaly lies beyond the asymptotes of the hyperbola.');
  const r = p / den;
  const k = Math.sqrt(mu / p);
  return {
    position: perifocalToInertial({ x: r * Math.cos(nu), y: r * Math.sin(nu) }, el.i, el.raan, el.argp),
    velocity: perifocalToInertial({ x: -k * Math.sin(nu), y: k * (el.e + Math.cos(nu)) }, el.i, el.raan, el.argp),
  };
}

/** Full osculating orbit: elements plus derived quantities. */
export interface OsculatingOrbit extends OrbitalElements {
  mu: number;
  /** Semi-major axis (m): negative for a hyperbola, ∞ for a parabola. */
  a: number;
  /** Apoapsis distance (m), ∞ for unbound orbits. */
  Q: number;
  /** True anomaly ν (rad). */
  trueAnomaly: number;
  /** Specific orbital energy ε = v²/2 − μ/r (J/kg). */
  energy: number;
  /** Specific angular momentum vector h = r × v (m²/s). */
  h: Vec3;
  /** Eccentricity vector (points to periapsis). */
  eVec: Vec3;
  /** Orbital period 2π√(a³/μ) (s), ∞ for unbound orbits. */
  period: number;
  /** Distance and radial velocity now. */
  r: number;
  radialVelocity: number;
}

/** Osculating elements of the relative orbit with relative position r and velocity v. */
export function stateToElements(mu: number, rv: Vec3, vv: Vec3): OsculatingOrbit {
  const r = length(rv), v2 = dot(vv, vv);
  const h = cross(rv, vv);
  const hm = length(h);
  const eVec = sub(scale(cross(vv, h), 1 / mu), scale(rv, 1 / r));
  let e = length(eVec);
  const energy = v2 / 2 - mu / r;
  const pSemi = (hm * hm) / mu;
  const radial = hm <= 1e-12 * r * Math.sqrt(v2); // degenerate: straight-line motion towards or away from the primary
  if (radial) e = 1;
  const a = Math.abs(energy) < 1e-14 * (mu / r) ? Infinity : -mu / (2 * energy);
  const q = radial ? 0 : pSemi / (1 + e);
  const i = hm > 0 ? Math.acos(Math.min(1, Math.max(-1, h.z / hm))) : 0;
  // node vector n = ẑ × h
  const n = { x: -h.y, y: h.x, z: 0 };
  const nm = Math.hypot(n.x, n.y);
  const equatorial = nm <= 1e-12 * hm;
  const circular = e < 1e-10;
  const raan = equatorial ? 0 : wrap(Math.atan2(n.y, n.x));
  // reference direction in the orbital plane for ω and ν: the node line, or +X for an equatorial orbit
  const nHat = equatorial ? { x: 1, y: 0, z: 0 } : { x: n.x / nm, y: n.y / nm, z: 0 };
  const hHat = hm > 0 ? scale(h, 1 / hm) : { x: 0, y: 0, z: 1 };
  const angleIn = (from: Vec3, to: Vec3) => Math.atan2(dot(hHat, cross(from, to)), dot(from, to));
  const argp = circular ? 0 : wrap(angleIn(nHat, eVec));
  const periDir = circular ? nHat : scale(eVec, 1 / e);
  const nu = angleIn(periDir, rv);
  const trueAnomaly = e < 1 ? wrap(nu) : nu;
  const Q = e < 1 ? a * (1 + e) : Infinity;
  return {
    mu, e, q, i, raan, argp,
    meanAnomaly: meanFromTrue(trueAnomaly, e),
    a, Q, trueAnomaly, energy, h, eVec,
    period: e < 1 && a > 0 ? TWO_PI * Math.sqrt((a * a * a) / mu) : Infinity,
    r,
    radialVelocity: dot(rv, vv) / r,
  };
}

/** Position on the orbit (relative to the primary) at true anomaly ν. */
export function positionAtTrueAnomaly(orbit: OsculatingOrbit, nu: number): Vec3 | null {
  const p = orbit.q * (1 + orbit.e);
  const den = 1 + orbit.e * Math.cos(nu);
  if (!(den > 0)) return null;
  const r = p / den;
  return perifocalToInertial({ x: r * Math.cos(nu), y: r * Math.sin(nu) }, orbit.i, orbit.raan, orbit.argp);
}

/** Below this eccentricity an orbit is reported as circular. */
export const CIRCULAR_ECCENTRICITY = 0.005;
/** |e − 1| below this is reported as parabolic. */
export const PARABOLIC_TOLERANCE = 1e-3;

export type ConicType = 'circular' | 'elliptical' | 'parabolic' | 'hyperbolic' | 'radial';
export type OrbitStatus = 'captured' | 'escape' | 'unbound' | 'collision';

export function conicOf(orbit: OsculatingOrbit): ConicType {
  if (orbit.q === 0) return 'radial';
  if (Math.abs(orbit.e - 1) < PARABOLIC_TOLERANCE) return 'parabolic';
  if (orbit.e < CIRCULAR_ECCENTRICITY) return 'circular';
  return orbit.e < 1 ? 'elliptical' : 'hyperbolic';
}

/**
 * Status of a two-body trajectory with contact distance `contact` (sum of radii):
 *  - collision: the trajectory reaches the contact distance before (or at) its next periapsis;
 *  - captured: bound (ε < 0), the body keeps orbiting its primary;
 *  - escape: unbound (ε ≥ 0) and moving away;
 *  - unbound: unbound and still approaching (a flyby that will escape after periapsis).
 */
export function statusOf(orbit: OsculatingOrbit, contact: number): OrbitStatus {
  const approaching = orbit.radialVelocity < 0;
  if (orbit.q <= contact && (approaching || orbit.e < 1)) return 'collision';
  if (orbit.energy < 0) return 'captured';
  return approaching ? 'unbound' : 'escape';
}

export const CONIC_LABELS: Record<ConicType, string> = {
  circular: 'Circular',
  elliptical: 'Elliptical',
  parabolic: 'Parabolic',
  hyperbolic: 'Hyperbolic',
  radial: 'Radial (straight-line fall or rise)',
};
export const STATUS_LABELS: Record<OrbitStatus, string> = {
  captured: 'Captured orbit (bound)',
  escape: 'Escape trajectory',
  unbound: 'Unbound flyby (approaching)',
  collision: 'Collision course',
};

/** Minimal body description for the functions below. */
export interface MassPoint {
  mass: number;
  position: Vec3;
  velocity: Vec3;
}

/** Centre of mass (barycentre) position and velocity. */
export function barycentre(bodies: readonly MassPoint[]): { position: Vec3; velocity: Vec3; mass: number } {
  let m = 0;
  let p = { x: 0, y: 0, z: 0 }, v = { x: 0, y: 0, z: 0 };
  for (const b of bodies) {
    m += b.mass;
    p = add(p, scale(b.position, b.mass));
    v = add(v, scale(b.velocity, b.mass));
  }
  return m > 0 ? { position: scale(p, 1 / m), velocity: scale(v, 1 / m), mass: m } : { position: p, velocity: v, mass: 0 };
}

/**
 * The primary each body orbits: the body (at least as massive, earlier in mass order on ties) whose Hill
 * sphere r_H = d (m/(3(M + m)))^{1/3} — d the distance to its own primary of mass M — contains it,
 * choosing the innermost such sphere. The most massive body has an infinite Hill sphere. A body inside
 * no other's sphere (e.g. the most massive) gets null. Returns the index of each body's primary.
 */
export function findPrimaries(bodies: readonly MassPoint[]): (number | null)[] {
  const n = bodies.length;
  const order = [...bodies.keys()].sort((x, y) => bodies[y].mass - bodies[x].mass || x - y);
  const primary: (number | null)[] = new Array(n).fill(null);
  const hill = new Array<number>(n).fill(Infinity);
  for (let oi = 0; oi < n; oi++) {
    const i = order[oi];
    const bi = bodies[i];
    let best: number | null = null;
    let bestR = Infinity;
    for (let oj = 0; oj < oi; oj++) {
      const j = order[oj];
      const d = length(sub(bi.position, bodies[j].position));
      if (d < hill[j] && hill[j] <= bestR) {
        best = j;
        bestR = hill[j];
      }
    }
    primary[i] = best;
    if (best !== null) {
      const d = length(sub(bi.position, bodies[best].position));
      hill[i] = d * Math.cbrt(bi.mass / (3 * (bodies[best].mass + bi.mass)));
    }
  }
  return primary;
}

/** Orbit of one body relative to another, with its classification. */
export interface RelativeOrbit {
  orbit: OsculatingOrbit;
  conic: ConicType;
  status: OrbitStatus;
  /**
   * |a_actual − a_two-body| / |a_two-body| for the relative motion: the other bodies' tidal acceleration
   * against the pair's own gravity. Above ~1 % the two-body elements are only a rough guide.
   */
  perturbation: number;
}

/**
 * Osculating relative orbit of body `b` about `primary`, with μ = G(m_b + m_primary). `accel` gives each
 * body's actual (N-body) acceleration, used to measure the perturbation; contact = sum of radii.
 */
export function relativeOrbit(G: number, b: MassPoint & { acceleration?: Vec3 }, primary: MassPoint & { acceleration?: Vec3 }, contact: number): RelativeOrbit {
  const mu = G * (b.mass + primary.mass);
  const rv = sub(b.position, primary.position);
  const vv = sub(b.velocity, primary.velocity);
  const orbit = stateToElements(mu, rv, vv);
  let perturbation = 0;
  if (b.acceleration && primary.acceleration) {
    const r = length(rv);
    const twoBody = scale(rv, -mu / (r * r * r));
    const actual = sub(b.acceleration, primary.acceleration);
    perturbation = length(sub(actual, twoBody)) / length(twoBody);
  }
  return { orbit, conic: conicOf(orbit), status: statusOf(orbit, contact), perturbation };
}

/** Lagrange points of a primary–secondary pair (circular restricted three-body problem). */
export interface LagrangePoints {
  /** Mass parameter μ = m₂/(m₁ + m₂). */
  massRatio: number;
  /** Positions in the reference frame (m), L1…L5. */
  points: [Vec3, Vec3, Vec3, Vec3, Vec3];
  /** L4 and L5 are linearly stable when m₁/m₂ > 24.96 (Routh's criterion, μ < 0.0385). */
  trojanStable: boolean;
}

/**
 * Collinear Lagrange points in units of the separation, rotating frame with the barycentre at the origin,
 * m₁ at −μ and m₂ at 1 − μ: roots of x − (1 − μ)(x + μ)/|x + μ|³ − μ(x − 1 + μ)/|x − 1 + μ|³ = 0.
 * The left side increases monotonically between the singularities, so each root is found by bisection.
 */
export function collinearPoints(mu: number): [number, number, number] {
  const f = (x: number) => {
    const d1 = x + mu, d2 = x - 1 + mu;
    return x - ((1 - mu) * d1) / Math.abs(d1) ** 3 - (mu * d2) / Math.abs(d2) ** 3;
  };
  const root = (lo: number, hi: number) => {
    for (let k = 0; k < 200; k++) {
      const mid = 0.5 * (lo + hi);
      if (f(mid) < 0) lo = mid;
      else hi = mid;
    }
    return 0.5 * (lo + hi);
  };
  const tiny = 1e-12;
  return [root(-mu + tiny, 1 - mu - tiny), root(1 - mu + tiny, 2 + tiny), root(-2, -mu - tiny)];
}

/**
 * Lagrange points of the pair at its current separation, in the plane of its relative motion. Exact for a
 * circular orbit of the two (and no other bodies); for an eccentric orbit they are the instantaneous points.
 */
export function lagrangePoints(primary: MassPoint, secondary: MassPoint): LagrangePoints {
  const M = primary.mass + secondary.mass;
  const mu = secondary.mass / M;
  const rel = sub(secondary.position, primary.position);
  const R = length(rel);
  const ex = scale(rel, 1 / R);
  const vrel = sub(secondary.velocity, primary.velocity);
  // in-plane direction of motion, perpendicular to the separation
  let ey = sub(vrel, scale(ex, dot(vrel, ex)));
  const eyl = length(ey);
  if (eyl > 0) ey = scale(ey, 1 / eyl);
  else ey = Math.abs(ex.z) < 0.9 ? cross({ x: 0, y: 0, z: 1 }, ex) : cross({ x: 1, y: 0, z: 0 }, ex);
  ey = scale(ey, 1 / length(ey));
  const bary = add(scale(primary.position, primary.mass / M), scale(secondary.position, secondary.mass / M));
  const at = (x: number, y: number) => add(bary, add(scale(ex, x * R), scale(ey, y * R)));
  const [l1, l2, l3] = collinearPoints(mu);
  const h = Math.sqrt(3) / 2;
  return {
    massRatio: mu,
    points: [at(l1, 0), at(l2, 0), at(l3, 0), at(0.5 - mu, h), at(0.5 - mu, -h)],
    trojanStable: mu < 0.5 * (1 - Math.sqrt(23 / 27)),
  };
}
