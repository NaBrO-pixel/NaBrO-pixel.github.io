/**
 * Derived physical properties of a body. A body stores only its mass, volume (hence radius and
 * density), position, velocity, angular velocity and albedo; everything here is computed from those,
 * so no two stored values can contradict each other.
 *
 * Assumptions, stated where they enter:
 *  - non-black-hole bodies are uniform, rigid spheres (moment of inertia 0.4 MR²);
 *  - a star's luminosity follows the main-sequence mass–luminosity relation (an approximation: giants,
 *    white dwarfs and pre-main-sequence stars do not obey it);
 *  - a planet's equilibrium temperature assumes it re-radiates as a black body from its whole surface
 *    (fast rotator, full heat redistribution) and ignores internal heat and greenhouse warming.
 */
import { G, SIGMA_SB, SUN_LUMINOSITY, SUN_MASS, UNIFORM_SPHERE_INERTIA } from './constants';
import type { Vec3 } from './vector';

/** Density ρ = M / V (kg/m³). */
export function density(mass: number, volume: number): number {
  return mass / volume;
}

/** Surface gravity g = GM/r² (m/s²). */
export function surfaceGravity(mass: number, radius: number, g = G): number {
  return (g * mass) / (radius * radius);
}

/** Escape velocity from the surface v = √(2GM/r) (m/s). */
export function escapeVelocity(mass: number, radius: number, g = G): number {
  return Math.sqrt((2 * g * mass) / radius);
}

/** Moment of inertia of a uniform sphere I = 0.4 M r² (kg m²). */
export function momentOfInertia(mass: number, radius: number): number {
  return UNIFORM_SPHERE_INERTIA * mass * radius * radius;
}

/** Sidereal rotation period 2π/|ω| (s); Infinity for a body that does not rotate. */
export function rotationPeriod(omega: Vec3): number {
  const w = Math.hypot(omega.x, omega.y, omega.z);
  return w > 0 ? (2 * Math.PI) / w : Infinity;
}

/**
 * Angular velocity at which the equator of a sphere is in orbit, √(GM/r³) (rad/s): a rigid body cannot
 * spin faster without shedding mass from its equator (a real fluid body flattens and sheds mass earlier).
 */
export function breakupAngularVelocity(mass: number, radius: number, g = G): number {
  return Math.sqrt((g * mass) / (radius * radius * radius));
}

/**
 * Angle between the spin axis and the normal of a reference plane (rad): the axial tilt (obliquity) when
 * the reference is the body's orbital angular-momentum direction. 0 for a body that does not rotate.
 */
export function axialTilt(omega: Vec3, normal: Vec3): number {
  const w = Math.hypot(omega.x, omega.y, omega.z), n = Math.hypot(normal.x, normal.y, normal.z);
  if (!(w > 0) || !(n > 0)) return 0;
  const c = (omega.x * normal.x + omega.y * normal.y + omega.z * normal.z) / (w * n);
  return Math.acos(Math.min(1, Math.max(-1, c)));
}

/**
 * Main-sequence luminosity from mass (W), the piecewise power law L/L☉ = 0.23 M^2.3 (M < 0.43 M☉),
 * M^4 (< 2 M☉), 1.4 M^3.5 (< 55 M☉), 32000 M (above), M in solar masses (Duric 2004). Approximate:
 * valid for hydrogen-burning stars only.
 */
export function mainSequenceLuminosity(mass: number): number {
  const m = mass / SUN_MASS;
  if (!(m > 0)) return 0;
  const l = m < 0.43 ? 0.23 * m ** 2.3 : m < 2 ? m ** 4 : m < 55 ? 1.4 * m ** 3.5 : 32000 * m;
  return l * SUN_LUMINOSITY;
}

/** Effective (photospheric) temperature from the Stefan–Boltzmann law L = 4πR²σT⁴ (K). */
export function effectiveTemperature(luminosity: number, radius: number): number {
  if (!(luminosity > 0) || !(radius > 0)) return 0;
  return (luminosity / (4 * Math.PI * radius * radius * SIGMA_SB)) ** 0.25;
}

/** Radiative flux from a source of luminosity L at distance d: F = L / (4πd²) (W/m²). */
export function flux(luminosity: number, distance: number): number {
  return luminosity / (4 * Math.PI * distance * distance);
}

/**
 * Black-body equilibrium temperature of a body receiving flux F with Bond albedo A, radiating from its
 * whole surface: T = ((1 − A) F / (4σ))^{1/4} (K). Earth (A = 0.306, F = 1361 W/m²) gives 254 K.
 */
export function equilibriumTemperature(incidentFlux: number, albedo: number): number {
  if (!(incidentFlux > 0)) return 0;
  return (((1 - albedo) * incidentFlux) / (4 * SIGMA_SB)) ** 0.25;
}
