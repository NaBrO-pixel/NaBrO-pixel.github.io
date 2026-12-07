import { sameStream } from './GravityEngine';
import type { Vec3 } from './vector';

export interface StatBody {
  mass: number;
  position: Vec3;
  velocity: Vec3;
  acceleration?: Vec3;
  /** Spin angular momentum (kg m²/s), included in the total angular momentum. */
  spinAngularMomentum?: Vec3;
  /** Tidal debris stream: parcels of one stream have no mutual potential energy (they do not attract). */
  stream?: string;
}

export interface SystemStatistics {
  bodyCount: number;
  /** kg */
  totalMass: number;
  /** J */
  kineticEnergy: number;
  /** J (pairwise Newtonian potential, softened consistently with the force law) */
  potentialEnergy: number;
  /** J */
  mechanicalEnergy: number;
  /** kg m/s */
  momentum: Vec3;
  momentumMagnitude: number;
  /** Sum of |m v| over all bodies: the natural scale against which momentum drift is judged. */
  momentumScale: number;
  /** kg m^2/s, about the origin: orbital Σ m r × v plus the bodies' spins */
  angularMomentum: Vec3;
  angularMomentumMagnitude: number;
  /** m */
  centerOfMass: Vec3;
  /** m/s */
  centerOfMassVelocity: Vec3;
  /** Smallest |v|/|a| over all bodies (s): a rough dynamical time scale, used to warn about large timesteps. */
  minDynamicalTime: number;
}

/**
 * Whole-system conserved quantities.
 *
 * Potential energy uses the pairwise Newtonian potential  U = -sum_{i<j} G m_i m_j / sqrt(r_ij^2 + eps^2),
 * which is the exact potential of the softened force used by the engine (for eps = 0 it is the
 * ordinary -G m_i m_j / r_ij). With this choice, total mechanical energy is conserved by the dynamics.
 */
export function computeStatistics(bodies: readonly StatBody[], G: number, softening: number): SystemStatistics {
  let totalMass = 0;
  let ke = 0;
  let px = 0, py = 0, pz = 0;
  let lx = 0, ly = 0, lz = 0;
  let cx = 0, cy = 0, cz = 0;
  let minDyn = Infinity;
  let pScale = 0;
  for (const b of bodies) {
    const m = b.mass;
    const p = b.position;
    const v = b.velocity;
    totalMass += m;
    ke += 0.5 * m * (v.x * v.x + v.y * v.y + v.z * v.z);
    pScale += m * Math.hypot(v.x, v.y, v.z);
    px += m * v.x;
    py += m * v.y;
    pz += m * v.z;
    // L = r x (m v)
    lx += m * (p.y * v.z - p.z * v.y);
    ly += m * (p.z * v.x - p.x * v.z);
    lz += m * (p.x * v.y - p.y * v.x);
    const s = b.spinAngularMomentum;
    if (s) {
      lx += s.x;
      ly += s.y;
      lz += s.z;
    }
    cx += m * p.x;
    cy += m * p.y;
    cz += m * p.z;
    if (b.acceleration) {
      const a = Math.hypot(b.acceleration.x, b.acceleration.y, b.acceleration.z);
      const s = Math.hypot(v.x, v.y, v.z);
      if (a > 0 && s > 0) minDyn = Math.min(minDyn, s / a);
    }
  }
  const eps2 = softening * softening;
  let pe = 0;
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i];
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j];
      if (sameStream(a, b)) continue; // parcels of one tidal stream do not attract each other
      const dx = b.position.x - a.position.x;
      const dy = b.position.y - a.position.y;
      const dz = b.position.z - a.position.z;
      const r = Math.sqrt(dx * dx + dy * dy + dz * dz + eps2);
      if (r > 0) pe -= (G * a.mass * b.mass) / r;
    }
  }
  const com = totalMass > 0 ? { x: cx / totalMass, y: cy / totalMass, z: cz / totalMass } : { x: 0, y: 0, z: 0 };
  const comV = totalMass > 0 ? { x: px / totalMass, y: py / totalMass, z: pz / totalMass } : { x: 0, y: 0, z: 0 };
  return {
    bodyCount: bodies.length,
    totalMass,
    kineticEnergy: ke,
    potentialEnergy: pe,
    mechanicalEnergy: ke + pe,
    momentum: { x: px, y: py, z: pz },
    momentumMagnitude: Math.hypot(px, py, pz),
    momentumScale: pScale,
    angularMomentum: { x: lx, y: ly, z: lz },
    angularMomentumMagnitude: Math.hypot(lx, ly, lz),
    centerOfMass: com,
    centerOfMassVelocity: comV,
    minDynamicalTime: minDyn,
  };
}
