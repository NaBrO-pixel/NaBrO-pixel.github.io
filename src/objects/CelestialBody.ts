import { cloneVec, length, lengthSq, vec3, type Vec3 } from '../physics/vector';
import { C_LIGHT, G } from '../physics/constants';
import { clampSpinVec, horizonRadius } from '../physics/Kerr';

export type BodyType = 'planet' | 'star' | 'moon' | 'blackhole' | 'wormhole' | 'custom';
export const BODY_TYPES: BodyType[] = ['planet', 'star', 'moon', 'blackhole', 'wormhole', 'custom'];
export const BODY_TYPE_LABELS: Record<BodyType, string> = {
  planet: 'Planet',
  star: 'Star',
  moon: 'Moon',
  blackhole: 'Black Hole',
  wormhole: 'Wormhole',
  custom: 'Custom Body',
};

/** Plain, serialisable description of a body (used for initial conditions, saving and loading). */
export interface BodyDefinition {
  id: string;
  name: string;
  type: BodyType;
  color: string;
  /** kg */
  mass: number;
  /** m^3 */
  volume: number;
  /** m */
  position: Vec3;
  /** m/s */
  velocity: Vec3;
  trailVisible?: boolean;
  /** Wormholes only: id of the other mouth of the same wormhole. */
  linkId?: string;
  /** Black holes only: dimensionless spin vector χ = cJ/(GM²), |χ| ≤ 0.998; its direction is the spin axis. */
  spin?: Vec3;
}

/** Density from mass and volume: rho = m / V (kg/m^3). */
export function densityOf(mass: number, volume: number): number {
  return mass / volume;
}

/** Radius of a sphere with the given volume: r = (3V / 4pi)^(1/3) (m). */
export function radiusFromVolume(volume: number): number {
  return Math.cbrt((3 * volume) / (4 * Math.PI));
}

/** Schwarzschild (event-horizon) radius r_s = 2GM/c² (m). */
export function schwarzschildRadius(mass: number): number {
  return (2 * G * mass) / (C_LIGHT * C_LIGHT);
}

/** Volume of the sphere of the (outer) event horizon of a black hole of the given mass and spin |χ| (m^3). */
export function blackHoleVolume(mass: number, chi = 0): number {
  return volumeFromRadius(horizonRadius(mass, chi, G, C_LIGHT));
}

const spinOf = (v: Vec3 | undefined) => (v ? Math.hypot(v.x, v.y, v.z) : 0);

/**
 * Black holes have no free volume: their size is the event horizon, fixed by the mass.
 * Returns the definition's volume, or the horizon volume for a black hole.
 */
export function consistentVolume(type: BodyType, mass: number, volume: number, chi = 0): number {
  return type === 'blackhole' && mass > 0 && Number.isFinite(mass) ? blackHoleVolume(mass, chi) : volume;
}

/** Volume of a sphere with the given radius: V = 4/3 pi r^3 (m^3). */
export function volumeFromRadius(radius: number): number {
  return (4 / 3) * Math.PI * radius * radius * radius;
}

/**
 * A celestial body in the simulation. Holds the *current* dynamical state and, separately,
 * the initial position and velocity it was created (or last re-initialised) with.
 */
export class CelestialBody {
  id: string;
  name: string;
  type: BodyType;
  color: string;
  mass: number;
  volume: number;
  /** Cached radius, recomputed whenever volume changes. */
  radius: number;

  position: Vec3;
  velocity: Vec3;
  acceleration: Vec3 = vec3();
  /** Position before the most recent physics step (used only for render interpolation). */
  prevPosition: Vec3;

  initialPosition: Vec3;
  initialVelocity: Vec3;

  trailVisible: boolean;
  /** Wormholes only: id of the linked mouth. */
  linkId: string | undefined;
  /** Proper time τ elapsed on this body's own clock (s); advanced only when relativity is on. */
  properTime = 0;
  /** Black holes: dimensionless spin vector χ (zero for every other type). */
  spin: Vec3;

  constructor(def: BodyDefinition) {
    this.id = def.id;
    this.name = def.name;
    this.type = def.type;
    this.color = def.color;
    this.mass = def.mass;
    this.spin = def.type === 'blackhole' && def.spin ? clampSpinVec(def.spin) : vec3();
    this.volume = consistentVolume(def.type, def.mass, def.volume, spinOf(this.spin));
    this.radius = radiusFromVolume(this.volume);
    this.position = cloneVec(def.position);
    this.velocity = cloneVec(def.velocity);
    this.prevPosition = cloneVec(def.position);
    this.initialPosition = cloneVec(def.position);
    this.initialVelocity = cloneVec(def.velocity);
    this.trailVisible = def.trailVisible ?? true;
    this.linkId = def.type === 'wormhole' ? def.linkId : undefined;
  }

  get density(): number {
    return densityOf(this.mass, this.volume);
  }

  /** |χ|: 0 for a non-rotating (Schwarzschild) black hole and for every other body. */
  get spinMagnitude(): number {
    return spinOf(this.spin);
  }

  /** Sets the spin vector (black holes only; clamped to |χ| ≤ 0.998) and resizes the horizon. */
  setSpin(s: Vec3): void {
    this.spin = this.type === 'blackhole' ? clampSpinVec(s) : vec3();
    this.setVolume(this.volume);
  }

  setVolume(volume: number): void {
    this.volume = consistentVolume(this.type, this.mass, volume, spinOf(this.spin));
    this.radius = radiusFromVolume(this.volume);
  }

  get isBlackHole(): boolean {
    return this.type === 'blackhole';
  }

  get isWormhole(): boolean {
    return this.type === 'wormhole';
  }

  get speed(): number {
    return length(this.velocity);
  }

  /** Kinetic energy 1/2 m v^2 (J). */
  get kineticEnergy(): number {
    return 0.5 * this.mass * lengthSq(this.velocity);
  }

  /** Net gravitational force F = m a (N), as a vector. */
  get force(): Vec3 {
    return vec3(this.mass * this.acceleration.x, this.mass * this.acceleration.y, this.mass * this.acceleration.z);
  }

  /** Definition describing the current state. */
  toDefinition(): BodyDefinition {
    return {
      id: this.id,
      name: this.name,
      type: this.type,
      color: this.color,
      mass: this.mass,
      volume: this.volume,
      position: cloneVec(this.position),
      velocity: cloneVec(this.velocity),
      trailVisible: this.trailVisible,
      ...(this.linkId ? { linkId: this.linkId } : {}),
      ...(this.isBlackHole && spinOf(this.spin) > 0 ? { spin: cloneVec(this.spin) } : {}),
    };
  }
}
