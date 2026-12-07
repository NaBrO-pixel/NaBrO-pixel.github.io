/**
 * Tidal estimates. These are analytic, order-of-magnitude results for spherical bodies; they are
 * *calculated*, not simulated. In the simulation, bodies are rigid spheres (point masses for gravity):
 * tidal forces do not deform them, raise bulges, dissipate energy or change spins. The estimates say what
 * the real bodies would experience.
 */
import { G as G_CONST } from './constants';
import { momentOfInertia } from './BodyProperties';

/**
 * Roche limit of a satellite of density ρ_s orbiting a primary of radius R and density ρ_p (m):
 * a fluid (strengthless, self-gravitating) satellite is torn apart inside d ≈ 2.44 R (ρ_p/ρ_s)^{1/3}
 * (Roche 1849); a rigid satellite held together only by its own gravity inside d = R (2ρ_p/ρ_s)^{1/3}.
 * Real satellites lie between (material strength lets small bodies survive well inside).
 */
export function rocheLimit(primaryRadius: number, primaryDensity: number, satelliteDensity: number): { fluid: number; rigid: number } {
  const k = Math.cbrt(primaryDensity / satelliteDensity);
  return { fluid: 2.44 * primaryRadius * k, rigid: Math.cbrt(2) * primaryRadius * k };
}

/**
 * Tidal (differential) acceleration across a body of radius R at distance d from a mass M: the difference
 * between the attraction at the near surface and at the centre, to leading order 2GMR/d³ (m/s²).
 */
export function tidalAcceleration(M: number, R: number, d: number, G = G_CONST): number {
  return (2 * G * M * R) / (d * d * d);
}

/**
 * Height of the equilibrium tidal bulge at the sub-primary point (m): Δr = h₂ (M/m) R⁴/d³, from the
 * degree-2 tidal potential W = (GMR²/d³) P₂(cos θ) and the surface gravity Gm/R². The displacement Love
 * number h₂ describes the body's response: 5/2 for a strengthless homogeneous fluid (an upper bound),
 * ≈ 0.6 for the solid Earth. Earth's equilibrium ocean tide from the Moon (h₂ = 1, the water on a rigid
 * planet) is 0.36 m, matching the textbook value.
 */
export function tidalBulgeHeight(M: number, m: number, R: number, d: number, h2 = 2.5): number {
  return (h2 * (M / m) * R ** 4) / (d * d * d);
}

/** Assumed tidal quality factor and Love number k₂ for the tidal-locking estimate (rocky bodies). */
export const LOCKING_Q = 100;
export const LOCKING_K2 = 0.3;

/**
 * Time to despin to synchronous rotation (s), Gladman et al. (1996): t ≈ ω a⁶ I Q / (3 G M² k₂ R⁵), for a
 * body of mass m, radius R and spin rate ω orbiting a mass M at semi-major axis a; I = 0.4 m R². Q and k₂
 * are assumed (LOCKING_Q, LOCKING_K2): the result is an order-of-magnitude estimate. Infinity if not rotating.
 */
export function tidalLockingTime(omega: number, a: number, m: number, R: number, M: number, G = G_CONST, Q = LOCKING_Q, k2 = LOCKING_K2): number {
  if (!(omega > 0)) return Infinity;
  return (omega * a ** 6 * momentOfInertia(m, R) * Q) / (3 * G * M * M * k2 * R ** 5);
}

/** True if the rotation period matches the orbital period to within `tol` (synchronous rotation). */
export function isSynchronous(rotationPeriod: number, orbitalPeriod: number, tol = 0.01): boolean {
  return Number.isFinite(rotationPeriod) && Number.isFinite(orbitalPeriod) && Math.abs(rotationPeriod / orbitalPeriod - 1) < tol;
}
