import { DEFAULT_COLLISION_MODE, type CollisionMode } from './physics/CollisionSystem';
import type { IntegratorKind } from './physics/Integrator';
import { DAY, YEAR } from './physics/constants';

export type VectorScaleMode = 'auto' | 'fixed';

export interface Settings {
  // physics
  timestep: number; // s
  softening: number; // m
  collisionMode: CollisionMode;
  restitution: number;
  /**
   * General-relativity corrections (1PN, 1.5PN spin–orbit) and proper-time clocks. Always on in the app:
   * kept in the settings for save-file compatibility, and forced to true on load and apply.
   */
  relativity: boolean;
  /** Gravitational radiation reaction: binaries lose energy to gravitational waves. */
  gravitationalWaves: boolean;
  /** Bodies passing inside the tidal radius R(M/m)^{1/3} of a heavier body are stripped, partly or completely, into debris. */
  tidalDisruption: boolean;
  /** Integration scheme. */
  integrator: IntegratorKind;
  /** Adaptive substepping accuracy η (substep ≤ η × free-fall time of the closest pair). */
  substepEta: number;
  /** Largest number of substeps per step. */
  maxSubsteps: number;
  // time
  /** Simulated seconds per real second at 1x speed. */
  timeRate: number;
  speedMultiplier: number;
  // visualization
  showGrid: boolean;
  showAxes: boolean;
  showTrajectories: boolean;
  showVelocity: boolean;
  showAcceleration: boolean;
  showForce: boolean;
  showLabels: boolean;
  trailMaxPoints: number;
  /** Bodies smaller than this many pixels are drawn enlarged (display only; physics uses real radii). */
  minBodyPixels: number;
  vectorScaleMode: VectorScaleMode;
  /** Auto mode: longest arrow length as a fraction of the camera distance. */
  vectorAutoScale: number;
  /** Fixed mode: arrow length (m) per unit of magnitude. */
  velocityScale: number; // m per (m/s) = s
  accelerationScale: number; // m per (m/s^2) = s^2
  forceScale: number; // m per N
  lowQuality: boolean;
  showStats: boolean;
  /** Show the gravitational-wave monitor while gravitational waves are on. */
  showGwPanel: boolean;
  /** Bend the view round black holes (gravitational lensing, exact Schwarzschild deflection). */
  lensing: boolean;
  /** Faint background stars (they show the lensing). */
  showStars: boolean;
  /** Draw a fan of exact light paths (null geodesics) round each black hole. */
  showLightRays: boolean;
  /** Multiplier for mouse-wheel and pinch zoom speed (lower = gentler). */
  zoomSensitivity: number;
  /** Predicted future paths (a separate copy of the simulation run ahead). */
  showPredictions: boolean;
  /** How far ahead to predict (s). */
  predictionDuration: number;
  /** Points per predicted path. */
  predictionSamples: number;
  /** Osculating orbit, periapsis/apoapsis markers and orbital plane of the selected body. */
  showOrbit: boolean;
  /** Lagrange points of the selected body and its primary. */
  showLagrange: boolean;
  /** Gravitational potential surface (a visualisation, not a deformation of space). */
  showPotential: boolean;
  /** Collision diagnostics panel. */
  showCollisionLog: boolean;
  /** Draw stars' light with the inverse-square law and eclipses (shadows of bodies). */
  realisticLighting: boolean;
}

/** Touch screens get gentler zoom by default. */
const COARSE_POINTER = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

export const DEFAULT_SETTINGS: Settings = {
  timestep: 600,
  softening: 0,
  collisionMode: DEFAULT_COLLISION_MODE, // saves without a collision mode also get this
  restitution: 0.1,
  relativity: true,
  gravitationalWaves: false,
  tidalDisruption: true,
  integrator: 'verlet',
  substepEta: 0.03,
  maxSubsteps: 256,
  timeRate: DAY,
  speedMultiplier: 1,
  showGrid: true,
  showAxes: true,
  showTrajectories: true,
  showVelocity: false,
  showAcceleration: false,
  showForce: false,
  showLabels: true,
  trailMaxPoints: 5000,
  minBodyPixels: 6,
  vectorScaleMode: 'auto',
  vectorAutoScale: 0.2,
  velocityScale: 1e4,
  accelerationScale: 1e10,
  forceScale: 1e-14,
  lowQuality: false,
  showStats: false,
  showGwPanel: true,
  lensing: true,
  showStars: true,
  showLightRays: false,
  zoomSensitivity: COARSE_POINTER ? 0.45 : 0.8,
  showPredictions: false,
  predictionDuration: YEAR,
  predictionSamples: 600,
  showOrbit: true,
  showLagrange: false,
  showPotential: false,
  showCollisionLog: false,
  realisticLighting: true,
};

export const SPEED_PRESETS = [0.1, 0.5, 1, 2, 5, 10];

export const TIME_RATE_PRESETS: { label: string; value: number }[] = [
  { label: '1 second / s (real time)', value: 1 },
  { label: '1 minute / s', value: 60 },
  { label: '1 hour / s', value: 3600 },
  { label: '1 day / s', value: DAY },
  { label: '1 week / s', value: 604800 },
  { label: '30 days / s', value: 2592000 },
  { label: '1 year / s', value: YEAR },
];
