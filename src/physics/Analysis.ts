/**
 * Per-body analysis for the properties panel and the orbit overlays: the body's primary (Hill-sphere
 * hierarchy), its osculating orbit and classification, Lagrange points of the pair, radiative environment
 * and gravitational potential. Pure functions of the current state; nothing here changes the simulation.
 */
import type { CelestialBody } from '../objects/CelestialBody';
import { equilibriumTemperature, flux } from './BodyProperties';
import { potentialAt } from './GravityEngine';
import { findPrimaries, lagrangePoints, relativeOrbit, type LagrangePoints, type RelativeOrbit } from './OrbitalMechanics';
import type { Vec3 } from './vector';

export interface BodyAnalysis {
  /** The body it orbits (null for the dominant body of the system). */
  primary: CelestialBody | null;
  /** Osculating relative orbit about the primary. */
  orbit: RelativeOrbit | null;
  /** Lagrange points of the primary–body pair. */
  lagrange: LagrangePoints | null;
  /** Starlight received from every star (W/m²). */
  incidentFlux: number;
  /** Black-body equilibrium temperature from that flux and the albedo (K); 0 without stars. */
  equilibriumTemperature: number;
  /** Gravitational potential of all other bodies at the body's centre (J/kg). */
  potential: number;
}

/** Computes the primary of every body once (O(N²)); reuse the result for several analyses. */
export function primariesOf(bodies: readonly CelestialBody[]): Map<string, CelestialBody | null> {
  const solid = bodies.filter((b) => !b.isWormhole);
  const idx = findPrimaries(solid);
  const out = new Map<string, CelestialBody | null>();
  solid.forEach((b, k) => out.set(b.id, idx[k] === null ? null : solid[idx[k] as number]));
  return out;
}

/** Gravitational potential Φ(p) = −Σ G m / √(|p − r|² + ε²) of the bodies at a point (J/kg). */
export function potentialAtPoint(p: Vec3, bodies: readonly CelestialBody[], G: number, softening: number): number {
  return potentialAt({ mass: 0, position: p, acceleration: { x: 0, y: 0, z: 0 } }, bodies, G, softening);
}

export function analyseBody(b: CelestialBody, bodies: readonly CelestialBody[], G: number, softening: number, primaries = primariesOf(bodies)): BodyAnalysis {
  const primary = primaries.get(b.id) ?? null;
  const orbit = primary ? relativeOrbit(G, b, primary, b.radius + primary.radius) : null;
  let F = 0;
  for (const o of bodies) {
    if (o === b || o.type !== 'star') continue;
    const d = Math.hypot(o.position.x - b.position.x, o.position.y - b.position.y, o.position.z - b.position.z);
    if (d > 0) F += flux(o.luminosity, d);
  }
  return {
    primary,
    orbit,
    lagrange: primary ? lagrangePoints(primary, b) : null,
    incidentFlux: F,
    equilibriumTemperature: b.type === 'star' || b.isBlackHole || b.isWormhole ? 0 : equilibriumTemperature(F, b.albedo),
    potential: potentialAt(b, bodies, G, softening),
  };
}
