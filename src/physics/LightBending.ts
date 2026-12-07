/**
 * Light bending in general relativity: null geodesics of the Schwarzschild geometry.
 *
 * Lengths are in units of the gravitational radius r_g = GM/c² unless a function takes G, c and M.
 * A light ray with impact parameter b (its distance of closest approach to the hole if gravity did
 * not bend it) obeys the exact orbit equation (Binet form, u = r_g/r, φ the angle round the hole)
 *
 *   d²u/dφ² + u = 3u²
 *
 * Its first integral is (du/dφ)² = 1/b² − u² + 2u³. Consequences, all exact:
 *  - photon sphere: light can circle the hole at r = 3 r_g (unstable);
 *  - critical impact parameter b_c = 3√3 r_g ≈ 5.196 r_g: rays with b < b_c fall into the hole, so a
 *    black hole casts a shadow of apparent radius b_c (2.6 times the horizon);
 *  - rays with b > b_c are deflected by α(b) = 2∫₀^{u₀} du / √(1/b² − u² + 2u³) − π, where u₀ is the
 *    turning point. Far from the hole α → 4/b (4GM/(c²b): twice the Newtonian value; 1.75″ for light
 *    grazing the Sun). Near b_c, α grows without bound and rays loop round the photon sphere.
 */

/** Photon-sphere radius, 3 r_g. */
export const PHOTON_SPHERE = 3;
/** Critical impact parameter b_c = 3√3 r_g: the radius of the shadow. */
export const CRITICAL_IMPACT = 3 * Math.sqrt(3);

/** Shadow (critical impact parameter) radius in metres: 3√3 GM/c². */
export function shadowRadius(M: number, G: number, c: number): number {
  return (CRITICAL_IMPACT * G * M) / (c * c);
}

/** Smallest positive root u₀ of 1/b² − u² + 2u³ = 0 (the turning point u = r_g/r_min), for b > b_c. */
export function turningPoint(b: number): number {
  // P(u) = 1/b² − u² + 2u³ is positive at u = 0, has its minimum at u = 1/3 (the photon sphere),
  // and is negative there exactly when b > b_c: the root lies in (0, 1/3).
  const ib2 = 1 / (b * b);
  let lo = 0;
  let hi = 1 / 3;
  for (let i = 0; i < 200; i++) {
    const mid = 0.5 * (lo + hi);
    if (ib2 - mid * mid + 2 * mid * mid * mid > 0) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-16) break;
  }
  return 0.5 * (lo + hi);
}

/**
 * Exact deflection angle α(b) (radians) of a ray with impact parameter b (in r_g), b > b_c.
 * The integral has an inverse-square-root singularity at the turning point; factoring the cubic and
 * substituting u = u₀(1 − t²) removes it, and the smooth remainder is integrated with Gauss–Legendre quadrature.
 * Returns Infinity for b ≤ b_c (the ray is captured).
 */
export function deflectionAngle(b: number): number {
  if (!(b > CRITICAL_IMPACT)) return Infinity;
  const u0 = turningPoint(b);
  // P(u) = 1/b² − u² + 2u³ = (u − u₀)Q(u) with Q(u) = 2u² + (2u₀ − 1)u + (2u₀ − 1)u₀ < 0 on [0, u₀].
  // With u = u₀(1 − t²), du = −2u₀t dt and u − u₀ = −u₀t², so the integrand becomes the smooth
  // 2√u₀ / √(−Q(u)) (factoring P avoids the cancellation that evaluating it directly suffers).
  const q1 = 2 * u0 - 1, q0 = (2 * u0 - 1) * u0;
  const f = (t: number): number => {
    const u = u0 * (1 - t * t);
    return (2 * Math.sqrt(u0)) / Math.sqrt(Math.max(-(2 * u * u + q1 * u + q0), 1e-300));
  };
  // Close to b_c the integrand develops a sharp peak near t = 0 (log divergence of α); split the
  // interval geometrically towards t = 0 so that each panel stays smooth.
  let sum = 0;
  let a = 1;
  const panels: [number, number][] = [];
  while (a > 1e-7) {
    const lo = a * 0.25;
    panels.push([lo, a]);
    a = lo;
  }
  panels.push([0, a]);
  for (const [lo, hi] of panels) sum += gauss(f, lo, hi);
  return 2 * sum - Math.PI;
}

// 16-point Gauss–Legendre nodes and weights on [−1, 1] (positive half)
const GX = [0.0950125098376374, 0.2816035507792589, 0.4580167776572274, 0.6178762444026438, 0.755404408355003, 0.8656312023878318, 0.9445750230732326, 0.9894009349916499];
const GW = [0.1894506104550685, 0.1826034150449236, 0.1691565193950025, 0.1495959888165767, 0.1246289712555339, 0.0951585116824928, 0.0622535239386479, 0.0271524594117541];
function gauss(f: (x: number) => number, a: number, b: number): number {
  const m = 0.5 * (a + b);
  const h = 0.5 * (b - a);
  let s = 0;
  for (let i = 0; i < GX.length; i++) s += GW[i] * (f(m - h * GX[i]) + f(m + h * GX[i]));
  return s * h;
}

/** Weak-field deflection 4GM/(c²b) (the leading term of α; b in metres). */
export function weakDeflection(M: number, b: number, G: number, c: number): number {
  return (4 * G * M) / (c * c * b);
}

/**
 * Angular radius (radians) of the Einstein ring of a point source exactly behind a lens of mass M,
 * with distances observer–lens D_l, observer–source D_s and lens–source D_ls (weak field):
 * θ_E = √(4GM D_ls / (c² D_l D_s)).
 */
export function einsteinRadius(M: number, Dl: number, Ds: number, G: number, c: number): number {
  const Dls = Ds - Dl;
  return Math.sqrt((4 * G * M * Dls) / (c * c * Dl * Ds));
}

/**
 * Table of α as a function of s = b_c/b ∈ [0, 1) for the lensing shader: entry i is at
 * s = 1 − (1 − i/(n−1))², which crowds entries towards the shadow edge where α changes fastest.
 * Entry 0 (b → ∞) is 0; the last (b = b_c) is capped at `cap` radians.
 */
export function deflectionTable(n = 512, cap = 12): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    const s = 1 - (1 - x) * (1 - x);
    out[i] = s <= 0 ? 0 : s >= 1 ? cap : Math.min(cap, deflectionAngle(CRITICAL_IMPACT / s));
  }
  return out;
}

/**
 * Path of a light ray past a black hole (r_g units, hole at the origin), integrated from the exact
 * geodesic equation in vector form: in Schwarzschild r and the orbital plane treated as flat polar
 * coordinates, the photon's path x(λ) obeys
 *
 *   d²x/dλ² = −3 h² x / |x|⁵,   h = |x × dx/dλ| (conserved),
 *
 * which reproduces d²u/dφ² + u = 3u² exactly. The ray starts at `start` moving along `dir`; it is
 * followed (RK4, steps a small fraction of the distance to the hole) until it falls through the
 * horizon (r ≤ 2), leaves the sphere of radius `rMax`, or `maxSteps` is reached.
 * Returns the points, whether the ray was captured, and its final direction.
 */
export function tracePhoton(
  start: { x: number; y: number; z: number },
  dir: { x: number; y: number; z: number },
  rMax: number,
  maxSteps = 20000,
): { points: number[]; captured: boolean; direction: { x: number; y: number; z: number } } {
  const dl = Math.hypot(dir.x, dir.y, dir.z);
  let px = start.x, py = start.y, pz = start.z;
  let vx = dir.x / dl, vy = dir.y / dl, vz = dir.z / dl;
  const hx = py * vz - pz * vy, hy = pz * vx - px * vz, hz = px * vy - py * vx;
  const h2 = hx * hx + hy * hy + hz * hz;
  const acc = (x: number, y: number, z: number, o: number[]) => {
    const r2 = x * x + y * y + z * z;
    const k = (-3 * h2) / (r2 * r2 * Math.sqrt(r2));
    o[0] = k * x; o[1] = k * y; o[2] = k * z;
  };
  const pts = [px, py, pz];
  const a1 = [0, 0, 0], a2 = [0, 0, 0], a3 = [0, 0, 0], a4 = [0, 0, 0];
  let captured = false;
  let lastStored = 0;
  for (let i = 0; i < maxSteps; i++) {
    const r = Math.hypot(px, py, pz);
    if (r <= 2) { captured = true; break; }
    if (r > rMax && px * vx + py * vy + pz * vz > 0) break;
    const step = 0.01 * r;
    // RK4 for x'' = a(x)
    acc(px, py, pz, a1);
    const x2 = px + 0.5 * step * vx, y2 = py + 0.5 * step * vy, z2 = pz + 0.5 * step * vz;
    const u2x = vx + 0.5 * step * a1[0], u2y = vy + 0.5 * step * a1[1], u2z = vz + 0.5 * step * a1[2];
    acc(x2, y2, z2, a2);
    const x3 = px + 0.5 * step * u2x, y3 = py + 0.5 * step * u2y, z3 = pz + 0.5 * step * u2z;
    const u3x = vx + 0.5 * step * a2[0], u3y = vy + 0.5 * step * a2[1], u3z = vz + 0.5 * step * a2[2];
    acc(x3, y3, z3, a3);
    const x4 = px + step * u3x, y4 = py + step * u3y, z4 = pz + step * u3z;
    const u4x = vx + step * a3[0], u4y = vy + step * a3[1], u4z = vz + step * a3[2];
    acc(x4, y4, z4, a4);
    px += (step / 6) * (vx + 2 * u2x + 2 * u3x + u4x);
    py += (step / 6) * (vy + 2 * u2y + 2 * u3y + u4y);
    pz += (step / 6) * (vz + 2 * u2z + 2 * u3z + u4z);
    vx += (step / 6) * (a1[0] + 2 * a2[0] + 2 * a3[0] + a4[0]);
    vy += (step / 6) * (a1[1] + 2 * a2[1] + 2 * a3[1] + a4[1]);
    vz += (step / 6) * (a1[2] + 2 * a2[2] + 2 * a3[2] + a4[2]);
    // store a point whenever the path has moved a fair fraction of r (keeps the line smooth near the hole)
    lastStored += step;
    if (lastStored > 0.05 * r) {
      pts.push(px, py, pz);
      lastStored = 0;
    }
  }
  pts.push(px, py, pz);
  const vl = Math.hypot(vx, vy, vz);
  return { points: pts, captured, direction: { x: vx / vl, y: vy / vl, z: vz / vl } };
}
