import { CelestialBody, type BodyDefinition, type BodyType, radiusFromVolume } from '../objects/CelestialBody';
import { cloneDefinition } from '../objects/BodyFactory';
import { C_LIGHT, G as G_CONST } from './constants';
import { sameStream, addRadiationReaction, addSpinOrbitAccelerations, precessSpins, clockRate, computeAccelerations, computeRelativisticAccelerations, potentialAt, strainOnZAxis, type GwSource } from './GravityEngine';
import { integrate, type IntegratorKind } from './Integrator';
import { kerrRingdown, mergerRemnant } from './Kerr';
import { CollisionSystem, DEFAULT_COLLISION_MODE, closestApproachSq, type CollisionMode, type CollisionRecord, type FragmentationEvent, type MergeEvent } from './CollisionSystem';
import { cloneVec, isFiniteVec, type Vec3 } from './vector';
import { betaMinOf, disrupt, tidalEncounter, tidalRadius, type TidalDisruptionEvent } from './TidalDisruption';
import { createId } from '../objects/BodyFactory';

export interface Ringdown {
  start: number;
  bodyId: string;
  name: string;
  /** Wave frequency (Hz) and damping time (s) of the remnant's fundamental quadrupole mode. */
  frequency: number;
  tau: number;
  /** Strain × distance (m) at the start, initial phase, and rotation sense of the waves. */
  amplitude: number;
  phase: number;
  sense: number;
}

export interface SimulationParams {
  /** Gravitational constant (m^3 kg^-1 s^-2). Fixed to CODATA value by default. */
  G: number;
  /** Fixed physics timestep (s). */
  dt: number;
  /** Gravitational softening length (m). */
  softening: number;
  /**
   * Split a step into 2, 4, … 256 equal substeps when two bodies come so close that Δt is no longer
   * small compared with their free-fall time (close encounters, plunges). On by default.
   */
  adaptiveSubsteps: boolean;
  collisionMode: CollisionMode;
  /** Coefficient of restitution for bounce mode (0..1). */
  restitution: number;
  /** Adds first post-Newtonian (general-relativity) corrections and tracks each body's proper time. */
  relativity: boolean;
  /** Gravitational radiation reaction (2.5PN): binaries lose energy to gravitational waves and spiral in. */
  gravitationalWaves: boolean;
  /** Integration scheme (see Integrator.ts): second-order Velocity Verlet or fourth-order Yoshida. */
  integrator: IntegratorKind;
  /**
   * Adaptive substepping accuracy η: each substep is at most η times the free-fall time
   * √(r³/(G(m₁+m₂))) of the closest pair. Smaller is more accurate and slower.
   */
  substepEta: number;
  /** Upper limit on substeps per step (rounded down to a power of two), so one step can never stall the app. */
  maxSubsteps: number;
  /**
   * Tidal disruption (TidalDisruption.ts): a body whose orbit dips inside the tidal radius R(M/m)^{1/3} of a
   * heavier one is partly stripped or torn completely into a ballistic debris stream, by its penetration
   * factor β. Independent of the collision mode.
   */
  tidalDisruption: boolean;
}

export const DEFAULT_PARAMS: SimulationParams = {
  G: G_CONST,
  dt: 600,
  softening: 0,
  collisionMode: DEFAULT_COLLISION_MODE,
  restitution: 0.1,
  relativity: false,
  gravitationalWaves: false,
  adaptiveSubsteps: true,
  integrator: 'verlet',
  substepEta: 0.03,
  maxSubsteps: 256,
  tidalDisruption: true,
};

/**
 * Default accuracy target for adaptive substepping: each substep is at most η times the free-fall time
 * √(r³/(G(m₁+m₂))) of the closest pair (≈ 200 substeps per orbit at that separation).
 */
export const SUBSTEP_ETA = DEFAULT_PARAMS.substepEta;
/** Default upper limit on substeps per step (a power of two). */
export const MAX_SUBSTEPS = DEFAULT_PARAMS.maxSubsteps;
/** Hard limits for the configurable substepping parameters. */
export const SUBSTEP_LIMITS = { etaMin: 0.001, etaMax: 0.5, maxSubstepsMax: 4096 };
/** Collision diagnostics keep the most recent records only. */
export const COLLISION_LOG_SIZE = 200;

/** Largest power of two ≤ n (at least 1). */
function powerOfTwoFloor(n: number): number {
  let k = 1;
  while (k * 2 <= n) k *= 2;
  return k;
}

/** A body that went into one wormhole mouth and came out of the other. */
export interface TeleportEvent {
  body: CelestialBody;
  from: CelestialBody;
  to: CelestialBody;
}

export interface AdvanceResult {
  steps: number;
  /** True if the CPU budget ran out and simulated time advanced slower than requested. */
  lagging: boolean;
  /** True if a non-finite value was produced; the offending step was undone and the simulation paused. */
  unstable: boolean;
}

export interface BodyPatch {
  name?: string;
  type?: BodyType;
  color?: string;
  mass?: number;
  volume?: number;
  position?: Vec3;
  velocity?: Vec3;
  trailVisible?: boolean;
  /** Black holes: dimensionless spin vector χ (|χ| ≤ 0.998). */
  spin?: Vec3;
  /** Other bodies: rotation angular velocity (rad/s). */
  angularVelocity?: Vec3;
  /** Bond albedo 0–1. */
  albedo?: number;
}

/**
 * The N-body simulation: owns the bodies, the initial configuration (used by RESET), simulated time
 * and the fixed-timestep accumulator. Completely independent of rendering.
 */
export class Simulation {
  bodies: CelestialBody[] = [];
  /** The configuration RESET restores (definitions with initial positions/velocities). */
  initialConfig: BodyDefinition[] = [];
  time = 0;
  stepCount = 0;
  running = false;
  accumulator = 0;
  params: SimulationParams;

  onMerge: ((e: MergeEvent) => void) | null = null;
  /** A planetary collision that did not merge (hit-and-run, partial accretion, erosion, disruption). */
  onFragment: ((e: FragmentationEvent) => void) | null = null;
  /** Every resolved contact (merge, capture, bounce, fragmentation, graze), with its diagnostics. */
  onCollision: ((r: CollisionRecord) => void) | null = null;
  /** The most recent contacts (at most COLLISION_LOG_SIZE), oldest first. */
  collisionLog: CollisionRecord[] = [];
  onInstability: (() => void) | null = null;
  onTeleport: ((e: TeleportEvent) => void) | null = null;
  onTidalDisruption: ((e: TidalDisruptionEvent) => void) | null = null;

  /** Gravitational waves: total power at the start of the last step (W), energy radiated since t = 0 (J), strongest pair. */
  gwPower = 0;
  radiatedEnergy = 0;
  gwSource: (GwSource & { a: CelestialBody; b: CelestialBody }) | null = null;
  /** Ringdown of the black hole formed by the last black-hole merger (with gravitational waves on). */
  gwRingdown: Ringdown | null = null;

  private collisions = new CollisionSystem();
  private accDirty = true;
  private backup = new Float64Array(0);

  constructor(params: Partial<SimulationParams> = {}) {
    this.params = { ...DEFAULT_PARAMS, ...params };
  }

  setParams(p: Partial<SimulationParams>): void {
    if (p.dt !== undefined && !(p.dt > 0 && Number.isFinite(p.dt))) throw new Error('Timestep must be positive.');
    if (p.softening !== undefined && !(p.softening >= 0 && Number.isFinite(p.softening)))
      throw new Error('Softening must be zero or positive.');
    if (p.restitution !== undefined && !(p.restitution >= 0 && p.restitution <= 1))
      throw new Error('Restitution must be between 0 and 1.');
    const softChanged = p.softening !== undefined && p.softening !== this.params.softening;
    this.params = { ...this.params, ...p };
    if (softChanged || p.G !== undefined || p.relativity !== undefined || p.gravitationalWaves !== undefined) this.accDirty = true;
    if (p.gravitationalWaves === false) {
      this.gwPower = 0;
      this.gwSource = null;
      this.gwRingdown = null;
    }
    if (p.collisionMode !== undefined) this.collisions.reset();
  }

  getBody(id: string): CelestialBody | undefined {
    return this.bodies.find((b) => b.id === id);
  }

  isInitialBody(id: string): boolean {
    return this.initialConfig.some((d) => d.id === id);
  }

  /** Adds a body. Its current state also becomes its initial condition (restored by RESET). */
  addBody(def: BodyDefinition): CelestialBody {
    if (this.bodies.some((b) => b.id === def.id)) throw new Error(`Duplicate body id ${def.id}`);
    const body = new CelestialBody(def);
    this.bodies.push(body);
    this.initialConfig.push(cloneDefinition(def, { volume: body.volume }));
    this.accDirty = true;
    return body;
  }

  removeBody(id: string): boolean {
    const before = this.bodies.length;
    this.bodies = this.bodies.filter((b) => b.id !== id);
    this.initialConfig = this.initialConfig.filter((d) => d.id !== id);
    this.accDirty = true;
    return this.bodies.length !== before;
  }

  /**
   * Edits a body. Identity and physical properties are also applied to its initial definition.
   * Position/velocity changes are applied to the initial conditions only if `updateInitial` is true.
   */
  updateBody(id: string, patch: BodyPatch, updateInitial: boolean): void {
    const body = this.getBody(id);
    if (!body) throw new Error(`No body ${id}`);
    if (patch.mass !== undefined && !(patch.mass > 0 && Number.isFinite(patch.mass))) throw new Error('Mass must be positive.');
    if (patch.volume !== undefined && !(patch.volume > 0 && Number.isFinite(patch.volume)))
      throw new Error('Volume must be positive.');
    if (patch.position && !isFiniteVec(patch.position)) throw new Error('Invalid position.');
    if (patch.velocity && !isFiniteVec(patch.velocity)) throw new Error('Invalid velocity.');
    const init = this.initialConfig.find((d) => d.id === id);
    if (patch.name !== undefined) body.name = patch.name;
    if (patch.type !== undefined) body.type = patch.type;
    if (patch.color !== undefined) body.color = patch.color;
    if (patch.trailVisible !== undefined) body.trailVisible = patch.trailVisible;
    if (patch.spin && !isFiniteVec(patch.spin)) throw new Error('Invalid spin.');
    if (patch.angularVelocity && !isFiniteVec(patch.angularVelocity)) throw new Error('Invalid angular velocity.');
    if (patch.albedo !== undefined && !(patch.albedo >= 0 && patch.albedo <= 1)) throw new Error('Albedo must be between 0 and 1.');
    if (patch.albedo !== undefined) body.albedo = patch.albedo;
    if (patch.angularVelocity) body.angularVelocity = cloneVec(patch.angularVelocity);
    if (body.isBlackHole || body.isWormhole) body.angularVelocity = { x: 0, y: 0, z: 0 };
    if (patch.mass !== undefined) body.mass = patch.mass;
    // spin only exists for black holes (a type change to anything else removes it)
    if (patch.spin || patch.type !== undefined) body.setSpin(patch.spin ?? body.spin);
    if (patch.volume !== undefined) body.setVolume(patch.volume);
    else if (body.isBlackHole) body.setVolume(body.volume); // horizon follows the mass and spin
    if (patch.position) {
      body.position = cloneVec(patch.position);
      body.prevPosition = cloneVec(patch.position);
    }
    if (patch.velocity) body.velocity = cloneVec(patch.velocity);
    if (init) {
      if (patch.name !== undefined) init.name = patch.name;
      if (patch.type !== undefined) init.type = patch.type;
      if (patch.color !== undefined) init.color = patch.color;
      if (patch.trailVisible !== undefined) init.trailVisible = patch.trailVisible;
      if (patch.mass !== undefined) init.mass = patch.mass;
      init.volume = body.volume;
      if (body.isBlackHole && body.spinMagnitude > 0) init.spin = cloneVec(body.spin);
      else delete init.spin;
      const w = body.angularVelocity;
      if (w.x !== 0 || w.y !== 0 || w.z !== 0) init.angularVelocity = cloneVec(w);
      else delete init.angularVelocity;
      init.albedo = body.albedo;
    }
    if (updateInitial) {
      if (patch.position) {
        body.initialPosition = cloneVec(patch.position);
        if (init) init.position = cloneVec(patch.position);
      }
      if (patch.velocity) {
        body.initialVelocity = cloneVec(patch.velocity);
        if (init) init.velocity = cloneVec(patch.velocity);
      }
    }
    this.accDirty = true;
  }

  /** RESET: restores the initial configuration and sets simulated time to zero. */
  reset(): void {
    this.bodies = this.initialConfig.map((d) => new CelestialBody(cloneDefinition(d)));
    this.resetGw();
    this.time = 0;
    this.stepCount = 0;
    this.accumulator = 0;
    this.running = false;
    this.collisions.reset();
    this.tidalPassages.clear();
    this.accDirty = true;
    this.ensureAccelerations();
  }

  /** CLEAR: removes every body. */
  clear(): void {
    this.bodies = [];
    this.initialConfig = [];
    this.time = 0;
    this.stepCount = 0;
    this.accumulator = 0;
    this.running = false;
    this.collisions.reset();
    this.tidalPassages.clear();
    this.accDirty = true;
    this.resetGw();
  }

  /**
   * Two black holes merging with gravitational waves on: the remnant's mass and spin come from
   * numerical-relativity fits (Kerr.mergerRemnant): it is lighter by the energy carried off by the
   * waves over the whole coalescence and spins (χ ≈ 0.7 for similar masses) even if neither hole
   * did, because the orbit's angular momentum ends up in its spin. Then it rings down at the Kerr
   * quasi-normal mode for that mass and spin.
   */
  private blackHoleMerger(m: MergeEvent): void {
    const [a, b] = m.removed;
    if (!a.isBlackHole || !b.isBlackHole) return;
    const { G } = this.params;
    const rx = b.position.x - a.position.x, ry = b.position.y - a.position.y, rz = b.position.z - a.position.z;
    const vx = b.velocity.x - a.velocity.x, vy = b.velocity.y - a.velocity.y, vz = b.velocity.z - a.velocity.z;
    const L = { x: ry * vz - rz * vy, y: rz * vx - rx * vz, z: rx * vy - ry * vx };
    const rem = mergerRemnant({ m1: a.mass, m2: b.mass, chi1: a.spin, chi2: b.spin, orbitalAxis: L });
    m.radiatedMass = rem.radiated;
    m.created.mass = rem.mass;
    m.created.setSpin(rem.chi); // also resizes the horizon for the new mass and spin
    // ringdown starts from the strain the pair was producing at the moment of contact
    const h = strainOnZAxis([a, b], G, C_LIGHT, 1);
    const lz = L.z;
    this.gwRingdown = {
      start: this.time,
      bodyId: m.created.id,
      name: m.created.name,
      ...kerrRingdown(m.created.mass, m.created.spinMagnitude, G, C_LIGHT),
      amplitude: Math.hypot(h.plus, h.cross),
      phase: Math.atan2(h.cross * (lz >= 0 ? 1 : -1), h.plus),
      sense: lz >= 0 ? 1 : -1,
    };
  }

  /**
   * Strain (h₊, h×) seen by an observer on the +Z axis at distance D: the quadrupole formula for all
   * bodies, plus the ringdown of the latest black-hole merger while it lasts.
   */
  strainOnZ(D: number): { plus: number; cross: number } {
    const h = strainOnZAxis(this.bodies, this.params.G, C_LIGHT, D);
    const rd = this.gwRingdown;
    if (rd) {
      const t = this.time - rd.start;
      if (t >= 0 && t < 8 * rd.tau) {
        const env = (rd.amplitude / D) * Math.exp(-t / rd.tau);
        const ph = 2 * Math.PI * rd.frequency * t;
        h.plus += env * Math.cos(rd.sense * ph + rd.phase);
        h.cross += env * rd.sense * Math.sin(rd.sense * ph + rd.phase);
      }
    }
    return h;
  }

  /** True while the ringdown of the last merger is still audible (8 damping times: down to 3 × 10⁻⁴). */
  get ringingDown(): boolean {
    const rd = this.gwRingdown;
    return !!rd && this.time - rd.start < 8 * rd.tau;
  }

  private resetGw(): void {
    this.gwPower = 0;
    this.radiatedEnergy = 0;
    this.gwSource = null;
    this.gwRingdown = null;
  }

  markDirty(): void {
    this.accDirty = true;
  }

  /** Makes sure every body's acceleration matches the current positions. */
  ensureAccelerations(): void {
    if (!this.accDirty) return;
    this.computeAcc(this.bodies);
    this.accDirty = false;
  }

  private computeAcc(bodies: readonly CelestialBody[]): void {
    const { G, softening, relativity } = this.params;
    if (relativity) {
      if (this.potential.length < bodies.length) this.potential = new Float64Array(bodies.length * 2);
      computeRelativisticAccelerations(bodies, G, C_LIGHT, softening, this.potential);
      this.potentialOf = bodies;
      this.potentialCount = bodies.length;
      addSpinOrbitAccelerations(bodies, G, C_LIGHT, softening);
    } else computeAccelerations(bodies, G, softening);
    if (this.params.gravitationalWaves) addRadiationReaction(bodies, G, C_LIGHT, softening);
  }

  /** dτ/dt of a body's own clock (weak-field approximation), whether or not relativity is on. */
  clockRateOf(body: CelestialBody): number {
    return clockRate(potentialAt(body, this.bodies, this.params.G, this.params.softening), body.speed, C_LIGHT);
  }

  /**
   * Advances the simulation by exactly one physics timestep (Velocity Verlet), then handles collisions.
   * Returns false if the step produced non-finite values (the step is undone in that case).
   */
  /**
   * Number of equal substeps needed for this step: the smallest power of two k with
   * Δt/k ≤ η √(r_min³/(G(m_i+m_j))) for every pair, where r_min is the pair's closest approach
   * during the step if it kept its current relative velocity (so fast approaches are caught
   * before they happen). 1 when every pair is well resolved, which is the usual case.
   */
  substepsFor(dt: number): number {
    if (!this.params.adaptiveSubsteps) return 1;
    const b = this.bodies;
    const n = b.length;
    const eps2 = this.params.softening ** 2;
    const eta = Math.min(SUBSTEP_LIMITS.etaMax, Math.max(SUBSTEP_LIMITS.etaMin, this.params.substepEta));
    const maxK = powerOfTwoFloor(Math.min(SUBSTEP_LIMITS.maxSubstepsMax, Math.max(1, this.params.maxSubsteps)));
    const k2 = (dt * dt * this.params.G) / (eta * eta);
    let need = 0; // max over pairs of (Δt / (η τ))²
    for (let i = 0; i < n; i++) {
      const bi = b[i];
      if (bi.isWormhole) continue;
      for (let j = i + 1; j < n; j++) {
        const bj = b[j];
        if (bj.isWormhole || sameStream(bi, bj)) continue;
        const M = bi.mass + bj.mass;
        if (!(M > 0)) continue;
        const rx = bj.position.x - bi.position.x, ry = bj.position.y - bi.position.y, rz = bj.position.z - bi.position.z;
        const vx = bj.velocity.x - bi.velocity.x, vy = bj.velocity.y - bi.velocity.y, vz = bj.velocity.z - bi.velocity.z;
        const v2 = vx * vx + vy * vy + vz * vz;
        const t = v2 > 0 ? Math.min(dt, Math.max(0, -(rx * vx + ry * vy + rz * vz) / v2)) : 0;
        const cx = rx + vx * t, cy = ry + vy * t, cz = rz + vz * t;
        const r2 = cx * cx + cy * cy + cz * cz + eps2;
        if (!(r2 > 0)) return maxK;
        const q = (k2 * M) / (r2 * Math.sqrt(r2));
        if (q > need) need = q;
      }
    }
    let k = 1;
    while (k < maxK && k * k < need) k *= 2;
    return k;
  }

  /**
   * Advances the simulation by one timestep dt: Velocity Verlet (split into substeps during close
   * encounters, see substepsFor), then collisions and wormhole transport after each substep.
   * Returns false (and restores the last finite state) if the integration produced non-finite numbers.
   */
  step(): boolean {
    const { dt, relativity, gravitationalWaves } = this.params;
    if (this.bodies.length === 0) {
      this.time += dt;
      this.stepCount++;
      return true;
    }
    this.ensureAccelerations();
    // proper time uses the clock rates at the start of the step
    if (relativity) {
      // the potential from the last force evaluation, which was at these positions
      const bs = this.bodies;
      const cached = this.potentialOf === bs && this.potentialCount === bs.length;
      for (let i = 0; i < bs.length; i++) {
        const b = bs[i];
        b.properTime += dt * (cached ? clockRate(this.potential[i], b.speed, C_LIGHT) : this.clockRateOf(b));
      }
    }
    if (gravitationalWaves) {
      // measure (without applying) the power being radiated at the start of the step
      const gw = addRadiationReaction(this.bodies, this.params.G, C_LIGHT, this.params.softening, false);
      this.gwPower = gw.power;
      this.radiatedEnergy += gw.power * dt;
      this.gwSource = gw.source ? { ...gw.source, a: this.bodies[gw.source.i], b: this.bodies[gw.source.j] } : null;
    }
    const substeps = this.substepsFor(dt);
    this.lastSubsteps = substeps;
    const h = dt / substeps;
    // Start-of-step positions, so that rendering interpolates over the whole step. A body whose
    // path was broken by a bounce or a wormhole gets a new prevPosition object; those are kept.
    const start = substeps > 1 ? this.bodies.map((b) => ({ b, prev: b.prevPosition, p: cloneVec(b.position) })) : null;
    for (let s = 0; s < substeps; s++) {
      if (!this.substep(h, relativity || gravitationalWaves)) return false;
    }
    if (start) {
      for (const { b, prev, p } of start) {
        if (b.prevPosition === prev && this.bodies.includes(b)) {
          prev.x = p.x;
          prev.y = p.y;
          prev.z = p.z;
        }
      }
    }
    this.stepCount++;
    return true;
  }

  /** Newtonian potential of each body from the last relativistic force evaluation, for `potentialOf`. */
  private potential = new Float64Array(0);
  private potentialOf: readonly CelestialBody[] | null = null;
  private potentialCount = 0;

  /** Substeps used by the last step (1 unless a close encounter needed more). */
  lastSubsteps = 1;

  private substep(h: number, velocityDependent: boolean): boolean {
    const bodies = this.bodies;
    const n = bodies.length;
    if (this.backup.length < n * 9) this.backup = new Float64Array(n * 9);
    const bk = this.backup;
    for (let i = 0; i < n; i++) {
      const b = bodies[i];
      const k = i * 9;
      bk[k] = b.position.x; bk[k + 1] = b.position.y; bk[k + 2] = b.position.z;
      bk[k + 3] = b.velocity.x; bk[k + 4] = b.velocity.y; bk[k + 5] = b.velocity.z;
      bk[k + 6] = b.acceleration.x; bk[k + 7] = b.acceleration.y; bk[k + 8] = b.acceleration.z;
    }
    integrate(this.params.integrator, bodies, h, (bs) => this.computeAcc(bs), velocityDependent);

    let finite = true;
    for (let i = 0; i < n && finite; i++) {
      const b = bodies[i];
      finite = isFiniteVec(b.position) && isFiniteVec(b.velocity) && isFiniteVec(b.acceleration);
    }
    if (!finite) {
      for (let i = 0; i < n; i++) {
        const b = bodies[i];
        const k = i * 9;
        b.position.x = bk[k]; b.position.y = bk[k + 1]; b.position.z = bk[k + 2];
        b.velocity.x = bk[k + 3]; b.velocity.y = bk[k + 4]; b.velocity.z = bk[k + 5];
        b.acceleration.x = bk[k + 6]; b.acceleration.y = bk[k + 7]; b.acceleration.z = bk[k + 8];
        b.prevPosition = cloneVec(b.position);
      }
      this.running = false;
      this.accumulator = 0;
      this.onInstability?.();
      return false;
    }

    if (this.params.relativity) precessSpins(bodies, this.params.G, C_LIGHT, this.params.softening, h);
    // rotation (constant ω between collisions: no torques are modelled)
    for (let i = 0; i < n; i++) {
      const b = bodies[i], w = b.angularVelocity;
      if (w.x === 0 && w.y === 0 && w.z === 0) continue;
      b.rotationPhase = (b.rotationPhase + Math.hypot(w.x, w.y, w.z) * h) % (2 * Math.PI);
    }
    const t0 = this.time;
    this.time += h;

    const res = this.collisions.process(this.bodies, this.params.collisionMode, this.params.restitution, h, this.params.relativity ? { G: this.params.G, c: C_LIGHT } : undefined);
    for (const r of res.records) {
      r.time = t0 + r.stepFraction * h;
      this.collisionLog.push(r);
      this.onCollision?.(r);
    }
    if (this.collisionLog.length > COLLISION_LOG_SIZE) this.collisionLog.splice(0, this.collisionLog.length - COLLISION_LOG_SIZE);
    if (res.merges.length > 0 || res.fragmentations.length > 0) {
      this.bodies = res.bodies;
      if (this.params.gravitationalWaves) for (const m of res.merges) this.blackHoleMerger(m);
      for (const m of res.merges) this.onMerge?.(m);
      for (const f of res.fragmentations) this.onFragment?.(f);
    }
    const disrupted = this.params.tidalDisruption && this.processTides(this.time);
    const teleported = this.processWormholes();
    if (res.changed || teleported || disrupted) {
      this.accDirty = true;
      this.ensureAccelerations();
    }
    return true;
  }



  /**
   * Tidal disruption after each substep (TidalDisruption.ts): every body at the moment of stripping on a
   * passage not yet handled loses its debris; a completely disrupted body is replaced by its stream, a partly
   * disrupted one stays as the smaller core. Returns true if anything was disrupted.
   */
  private processTides(time: number): boolean {
    // forget passages that are over (the pair has left the zone where stripping begins, or a body is gone)
    for (const [key, p] of this.tidalPassages) {
      if (!this.bodies.includes(p.b) || !this.bodies.includes(p.o)) {
        this.tidalPassages.delete(key);
        continue;
      }
      const d = Math.hypot(p.b.position.x - p.o.position.x, p.b.position.y - p.o.position.y, p.b.position.z - p.o.position.z);
      if (d > (1.05 * tidalRadius(p.b.radius, p.b.mass, p.o.mass)) / betaMinOf(p.b)) this.tidalPassages.delete(key);
    }
    const handled = (b: CelestialBody, o: CelestialBody) => this.tidalPassages.has(`${b.id}|${o.id}`);
    let events: TidalDisruptionEvent[] | null = null;
    for (const b of this.bodies) {
      const enc = tidalEncounter(b, this.bodies, handled, this.params.G);
      if (!enc) continue;
      // one event per body and per perturber in a pass
      if (events?.some((e) => e.body === enc.perturber || e.body === b)) continue;
      (events ??= []).push(disrupt(enc, this.params.G, createId, undefined, this.params.relativity ? C_LIGHT : undefined));
    }
    if (!events) return false;
    const next: CelestialBody[] = [];
    for (const b of this.bodies) {
      const e = events.find((x) => x.body === b);
      if (!e) next.push(b);
      else {
        if (e.remnant) {
          next.push(e.remnant);
          this.tidalPassages.set(`${b.id}|${e.perturber.id}`, { b, o: e.perturber });
        }
        next.push(...e.parcels);
      }
    }
    this.bodies = next;
    for (const e of events) {
      e.record.time = time;
      this.collisionLog.push(e.record);
      this.onCollision?.(e.record);
      this.onTidalDisruption?.(e);
    }
    if (this.collisionLog.length > COLLISION_LOG_SIZE) this.collisionLog.splice(0, this.collisionLog.length - COLLISION_LOG_SIZE);
    return true;
  }

  /** Body–perturber pairs whose current passage has already stripped the body (a remnant survives it). */
  private tidalPassages = new Map<string, { b: CelestialBody; o: CelestialBody }>();

  /**
   * Wormhole transport. A body whose centre passes within a mouth's throat radius during the last
   * step (swept test) leaves the linked mouth: it keeps its velocity relative to the mouth and its
   * direction of travel, and appears just outside the exit throat. Mouths never collide with anything.
   * This is a game mechanic, not physics: momentum and energy are not conserved by the jump.
   */
  private processWormholes(): boolean {
    let any = false;
    // A body goes through at most one mouth per (sub)step: right after the jump its path is a single
    // point, which the exit mouth's own motion during the step must not sweep over and send back.
    const moved = new Set<CelestialBody>();
    for (const w of this.bodies) {
      if (!w.isWormhole || !w.linkId) continue;
      const exit = this.getBody(w.linkId);
      if (!exit || !exit.isWormhole) continue;
      const r2 = w.radius * w.radius;
      for (const b of this.bodies) {
        if (b.isWormhole || moved.has(b)) continue;
        if (closestApproachSq(w, b) >= r2) continue;
        moved.add(b);
        // velocity relative to the entry mouth; it is kept relative to the exit mouth
        const rvx = b.velocity.x - w.velocity.x;
        const rvy = b.velocity.y - w.velocity.y;
        const rvz = b.velocity.z - w.velocity.z;
        let dx = rvx, dy = rvy, dz = rvz;
        let len = Math.hypot(dx, dy, dz);
        if (!(len > 0)) {
          dx = b.position.x - w.position.x;
          dy = b.position.y - w.position.y;
          dz = b.position.z - w.position.z;
          len = Math.hypot(dx, dy, dz);
          if (!(len > 0)) { dx = 1; dy = 0; dz = 0; len = 1; }
        }
        const out = (exit.radius + b.radius) * 1.02;
        b.position = { x: exit.position.x + (dx / len) * out, y: exit.position.y + (dy / len) * out, z: exit.position.z + (dz / len) * out };
        b.prevPosition = cloneVec(b.position);
        b.velocity = { x: exit.velocity.x + rvx, y: exit.velocity.y + rvy, z: exit.velocity.z + rvz };
        any = true;
        this.onTeleport?.({ body: b, from: w, to: exit });
      }
    }
    return any;
  }

  /**
   * Fixed-timestep driver. Adds `simSeconds` of requested simulated time to the accumulator and
   * performs as many whole `dt` steps as fit, so results do not depend on the rendering frame rate.
   * If the CPU budget (ms) is exhausted, the remaining backlog is dropped: simulated time then runs
   * slower than requested, but every step that is taken is still a full, accurate step.
   */
  advance(simSeconds: number, budgetMs = Infinity, onStep?: () => void): AdvanceResult {
    const result: AdvanceResult = { steps: 0, lagging: false, unstable: false };
    const dt = this.params.dt;
    if (!(simSeconds > 0)) return result;
    this.accumulator += simSeconds;
    const threshold = dt * (1 - 1e-9);
    const start = budgetMs === Infinity ? 0 : performance.now();
    while (this.accumulator >= threshold) {
      if (budgetMs !== Infinity && performance.now() - start > budgetMs) {
        result.lagging = true;
        this.accumulator = this.accumulator % dt;
        break;
      }
      if (!this.step()) {
        result.unstable = true;
        return result;
      }
      this.accumulator -= dt;
      result.steps++;
      onStep?.();
    }
    if (this.accumulator < 0) this.accumulator = 0;
    return result;
  }

  /** Fraction (0..1) of a step stored in the accumulator, used to interpolate rendering between states. */
  get interpolationAlpha(): number {
    return this.running ? Math.min(1, Math.max(0, this.accumulator / this.params.dt)) : 1;
  }

  /** Duplicates a body with a small positional offset; the copy is added to the initial configuration. */
  duplicateBody(id: string, newId: string, offset: Vec3): CelestialBody | undefined {
    const src = this.getBody(id);
    if (!src) return undefined;
    const def = src.toDefinition();
    def.id = newId;
    def.name = `${src.name} (copy)`.slice(0, 64);
    def.position = { x: def.position.x + offset.x, y: def.position.y + offset.y, z: def.position.z + offset.z };
    return this.addBody(def);
  }

  /** Total radius-based extent of the system, for camera framing. */
  boundingRadius(center: Vec3): number {
    let r = 0;
    for (const b of this.bodies) {
      const dx = b.position.x - center.x;
      const dy = b.position.y - center.y;
      const dz = b.position.z - center.z;
      r = Math.max(r, Math.sqrt(dx * dx + dy * dy + dz * dz) + radiusFromVolume(b.volume));
    }
    return r;
  }
}
