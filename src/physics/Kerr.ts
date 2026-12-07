/**
 * Rotating (Kerr) black holes. A black hole of mass M and angular momentum J is described by the
 * dimensionless spin χ = cJ / (GM²), 0 ≤ χ < 1. All lengths below are in metres, using the
 * gravitational radius r_g = GM/c². Formulas are exact Kerr results unless marked as fits.
 */
import type { Vec3 } from './vector';

/** Thorne's limit: accretion cannot spin a black hole up beyond χ ≈ 0.998. */
export const MAX_SPIN = 0.998;

export function clampSpin(chi: number): number {
  return Math.min(MAX_SPIN, Math.max(0, Number.isFinite(chi) ? chi : 0));
}

/** Spin vector limited to |χ| ≤ MAX_SPIN (direction kept). */
export function clampSpinVec(s: Vec3): Vec3 {
  const m = Math.hypot(s.x, s.y, s.z);
  if (!(m > 0) || !Number.isFinite(m)) return { x: 0, y: 0, z: 0 };
  const k = Math.min(m, MAX_SPIN) / m;
  return { x: s.x * k, y: s.y * k, z: s.z * k };
}

/** Outer event horizon r₊ = r_g (1 + √(1 − χ²)). χ = 0 gives the Schwarzschild radius 2GM/c². */
export function horizonRadius(M: number, chi: number, G: number, c: number): number {
  return ((G * M) / (c * c)) * (1 + Math.sqrt(Math.max(0, 1 - chi * chi)));
}

/** Boundary of the ergosphere (static limit) at polar angle θ from the spin axis: r_E = r_g (1 + √(1 − χ² cos²θ)). */
export function ergosphereRadius(M: number, chi: number, theta: number, G: number, c: number): number {
  const ct = Math.cos(theta);
  return ((G * M) / (c * c)) * (1 + Math.sqrt(Math.max(0, 1 - chi * chi * ct * ct)));
}

/**
 * Innermost stable circular orbit in the equatorial plane (Bardeen, Press & Teukolsky 1972), in
 * units of r_g. χ > 0: prograde (orbit turning with the hole), χ < 0: retrograde.
 * 6 for χ = 0; 1 (prograde) and 9 (retrograde) for χ → 1.
 */
export function iscoRadiusRg(chi: number): number {
  const a = Math.min(1, Math.abs(chi));
  const z1 = 1 + Math.cbrt(1 - a * a) * (Math.cbrt(1 + a) + Math.cbrt(1 - a));
  const z2 = Math.sqrt(3 * a * a + z1 * z1);
  const root = Math.sqrt(Math.max(0, (3 - z1) * (3 + z1 + 2 * z2)));
  return chi >= 0 ? 3 + z2 - root : 3 + z2 + root;
}

/** Specific energy of a particle on the ISCO, Ẽ = √(1 − 2/(3 r_isco/r_g)); 1 − Ẽ is the fraction of rest mass radiated by a thin disc. */
export function iscoEnergy(chi: number): number {
  return Math.sqrt(1 - 2 / (3 * iscoRadiusRg(chi)));
}

/** Angular velocity of the horizon Ω_H = χ c / (2 r₊) (rad/s): frame dragging forces everything at the horizon to co-rotate. */
export function horizonAngularVelocity(M: number, chi: number, G: number, c: number): number {
  return (chi * c) / (2 * horizonRadius(M, chi, G, c));
}

/** Irreducible mass M_irr = M √((1 + √(1 − χ²)) / 2): what is left after all rotational energy is extracted (Christodoulou 1970). */
export function irreducibleMass(M: number, chi: number): number {
  return M * Math.sqrt((1 + Math.sqrt(Math.max(0, 1 - chi * chi))) / 2);
}

/** Hawking temperature T = ħκ / (2π c k_B), with the horizon's surface gravity κ = c² √(1 − χ²) / (2r₊) (K). χ = 0: T = ħc³/(8πGMk_B). */
export function hawkingTemperature(M: number, chi: number, G: number, c: number): number {
  const hbar = 1.054571817e-34;
  const kB = 1.380649e-23;
  const kappa = (c * c * Math.sqrt(Math.max(0, 1 - chi * chi))) / (2 * horizonRadius(M, chi, G, c));
  return (hbar * kappa) / (2 * Math.PI * kB * c);
}

/**
 * Fundamental l = m = 2 quasi-normal mode of a Kerr black hole, from the fits of Berti, Cardoso &
 * Will (2006) to the exact (Leaver) frequencies: Mω_R = 1.5251 − 1.1568 (1 − χ)^0.1292 and quality
 * factor Q = 0.7 + 1.4187 (1 − χ)^−0.4990, with τ = 2Q/ω_R. Returns the wave frequency (Hz) and the
 * damping time (s), with the fits rescaled to be exact at χ = 0. Faster spin: higher pitch, longer ring.
 */
export function kerrRingdown(M: number, chi: number, G: number, c: number): { frequency: number; tau: number } {
  const tM = (G * M) / (c * c * c);
  const j = Math.min(MAX_SPIN, Math.max(0, chi));
  // fits normalised so that χ = 0 gives the exact Schwarzschild mode Mω = 0.37367 − 0.08896 i
  const wR = ((1.5251 - 1.1568 * Math.pow(1 - j, 0.1292)) * (0.37367 / 0.3683)) / tM;
  const Q = (0.7 + 1.4187 * Math.pow(1 - j, -0.499)) * (0.37367 / (2 * 0.08896) / 2.1187);
  return { frequency: wR / (2 * Math.PI), tau: (2 * Q) / wR };
}

export interface RemnantInput {
  m1: number;
  m2: number;
  /** Dimensionless spin vectors of the two holes. */
  chi1: Vec3;
  chi2: Vec3;
  /** Direction of the orbital angular momentum (any length). */
  orbitalAxis: Vec3;
}

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const norm = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3): Vec3 => {
  const n = norm(a);
  return n > 0 ? { x: a.x / n, y: a.y / n, z: a.z / n } : { x: 0, y: 0, z: 1 };
};

/**
 * Mass and spin of the black hole left by a merger, from numerical-relativity-calibrated formulas:
 * - spin: Barausse & Rezzolla (2009), valid for any spin orientation. The remnant's angular momentum
 *   is the two spins plus the orbital angular momentum left at the last orbit, ℓ (in units of
 *   G m₁ m₂/c), whose test-mass value is the Schwarzschild ISCO's 2√3:
 *     χ_f = |χ₁ + q²χ₂ + q ℓ L̂| / (1 + q)²,  q = m₂/m₁ ≤ 1.
 * - energy radiated: Barausse, Morozova & Rezzolla (2012): the test-mass ISCO binding energy
 *   1 − Ẽ_isco(ã) scaled by ν, plus a fitted ν² term:
 *     E_rad / M = (1 − Ẽ_isco) ν + 4ν² [4p₀ + 16p₁ ã(ã + 1) + Ẽ_isco − 1].
 * Equal non-spinning masses give χ_f = 0.686 and 4.8 % of the mass radiated, as in simulations;
 * GW150914 (36 + 29 M☉) gives 62 M☉ spinning at 0.68.
 */
export function mergerRemnant(inp: RemnantInput): { mass: number; chi: Vec3; radiated: number } {
  // order so that body 1 is the heavier (q ≤ 1)
  const swap = inp.m2 > inp.m1;
  const m1 = swap ? inp.m2 : inp.m1;
  const m2 = swap ? inp.m1 : inp.m2;
  const c1 = swap ? inp.chi2 : inp.chi1;
  const c2 = swap ? inp.chi1 : inp.chi2;
  const M = m1 + m2;
  const q = m2 / m1;
  const nu = (m1 * m2) / (M * M);
  const L = unit(inp.orbitalAxis);
  const a1 = norm(c1);
  const a2 = norm(c2);
  const cosA = a1 > 0 && a2 > 0 ? dot(c1, c2) / (a1 * a2) : 0;
  const cosB = a1 > 0 ? dot(c1, L) / a1 : 0;
  const cosG = a2 > 0 ? dot(c2, L) / a2 : 0;
  const s4 = -0.1229, s5 = 0.4537, t0 = -2.8904, t2 = -3.5171, t3 = 2.5763;
  const q2 = q * q;
  const ell =
    (s4 / (1 + q2) ** 2) * (a1 * a1 + a2 * a2 * q2 * q2 + 2 * a1 * a2 * q2 * cosA) +
    ((s5 * nu + t0 + 2) / (1 + q2)) * (a1 * cosB + a2 * q2 * cosG) +
    2 * Math.sqrt(3) + t2 * nu + t3 * nu * nu;
  const k = 1 / (1 + q) ** 2;
  const chi = clampSpinVec({
    x: k * (c1.x + q2 * c2.x + q * ell * L.x),
    y: k * (c1.y + q2 * c2.y + q * ell * L.y),
    z: k * (c1.z + q2 * c2.z + q * ell * L.z),
  });
  // effective spin along the orbit for the radiated energy (prograde > 0)
  const aEff = Math.max(-MAX_SPIN, Math.min(MAX_SPIN, k * (dot(c1, L) + q2 * dot(c2, L))));
  const E = iscoEnergy(aEff);
  const p0 = 0.04827, p1 = 0.01707;
  const frac = (1 - E) * nu + 4 * nu * nu * (4 * p0 + 16 * p1 * aEff * (aEff + 1) + E - 1);
  const radiated = Math.max(0, Math.min(0.5, frac)) * M;
  return { mass: M - radiated, chi, radiated };
}

/**
 * Plunge radius of a pair, in the simulation's (harmonic) coordinates, in metres. Post-Newtonian
 * equations cannot follow the last plunge, so a pair is merged once it passes the point of no return
 * of its relative orbit, mapped (as in the effective-one-body picture) to a test particle in the
 * Schwarzschild geometry of the total mass M:
 *   V²(r) = (1 − 2/r)(1 + ℓ²/r²), r in GM/c², ℓ = |r × v| / (GM/c) (relative orbit).
 * For ℓ² ≥ 12 the potential has a barrier, whose top is the unstable circular orbit
 *   r_peak = (ℓ²/2)(1 − √(1 − 12/ℓ²)),  between 6 (ℓ² = 12, the ISCO) and 3 (ℓ → ∞, the photon sphere);
 * anything moving inward inside it falls in. For ℓ² < 12 there is no barrier and inside the ISCO
 * (r = 6) nothing can stay in orbit. Schwarzschild r is the harmonic r plus GM/c².
 */
export function plungeRadius(M: number, r: Vec3, v: Vec3, G: number, c: number): number {
  const rg = (G * M) / (c * c);
  const lx = r.y * v.z - r.z * v.y, ly = r.z * v.x - r.x * v.z, lz = r.x * v.y - r.y * v.x;
  const l2 = (lx * lx + ly * ly + lz * lz) / ((G * M) / c) ** 2;
  const rPeak = l2 >= 12 ? (l2 / 2) * (1 - Math.sqrt(1 - 12 / l2)) : 6;
  return (rPeak - 1) * rg;
}
