/**
 * Trajectory prediction: runs a separate copy of the simulation forward in time and records each body's
 * path. The copy is built from the bodies' definitions (a snapshot), so the main simulation is never
 * touched. It uses the same physics (integrator, timestep, substepping, collisions, relativity), so as long
 * as nothing is edited the prediction reproduces exactly what the simulation will do; in chaotic systems
 * (close encounters, three-body interactions) any later change, however small, makes the two diverge.
 *
 * The work is done incrementally (`advance` with a time budget) so that a long prediction never blocks a frame.
 */
import { Simulation } from './Simulation';
import type { CelestialBody } from '../objects/CelestialBody';

export interface PredictionOptions {
  /** How far ahead to predict (s). */
  duration: number;
  /** Number of points recorded along each path. */
  samples: number;
  /** Upper limit on integration steps; beyond it the prediction's timestep is enlarged (and flagged). */
  maxSteps?: number;
}

export interface PredictedPath {
  id: string;
  /** Positions x, y, z (m) at successive sample times. */
  points: number[];
  /** The body merged, fragmented or was swallowed before the end of the prediction. */
  ended: boolean;
}

export const DEFAULT_MAX_PREDICTION_STEPS = 200000;

export class TrajectoryPredictor {
  private sim: Simulation | null = null;
  private paths = new Map<string, PredictedPath>();
  private sampleEvery = 1;
  private stepsDone = 0;
  private totalSteps = 0;
  /** Timestep used by the prediction (s): the simulation's, unless it had to be coarsened. */
  dt = 0;
  /** True when the prediction had to use a longer timestep than the simulation (less accurate). */
  coarsened = false;
  /** Simulated time at which the prediction started. */
  startTime = 0;

  /** Starts a new prediction from the simulation's current state (copied, never modified). */
  start(source: Simulation, opts: PredictionOptions): void {
    const maxSteps = opts.maxSteps ?? DEFAULT_MAX_PREDICTION_STEPS;
    const params = { ...source.params };
    let steps = Math.ceil(opts.duration / params.dt);
    this.coarsened = false;
    if (steps > maxSteps) {
      params.dt = opts.duration / maxSteps;
      steps = maxSteps;
      this.coarsened = true;
    }
    this.dt = params.dt;
    const sim = new Simulation(params);
    sim.time = source.time;
    for (const b of source.bodies) {
      const copy = sim.addBody(b.toDefinition());
      copy.properTime = b.properTime;
    }
    this.sim = sim;
    this.startTime = source.time;
    this.totalSteps = Math.max(1, steps);
    this.sampleEvery = Math.max(1, Math.floor(this.totalSteps / Math.max(2, opts.samples)));
    this.stepsDone = 0;
    this.paths.clear();
    for (const b of sim.bodies) this.paths.set(b.id, { id: b.id, points: [b.position.x, b.position.y, b.position.z], ended: false });
  }

  /** Advances the prediction for at most `budgetMs` milliseconds. Returns true when it is complete. */
  advance(budgetMs = 4): boolean {
    const sim = this.sim;
    if (!sim) return true;
    const t0 = performance.now();
    while (this.stepsDone < this.totalSteps) {
      if (!sim.step()) {
        this.stepsDone = this.totalSteps; // non-finite state: stop here
        break;
      }
      this.stepsDone++;
      if (this.stepsDone % this.sampleEvery === 0 || this.stepsDone === this.totalSteps) this.record(sim.bodies);
      if (performance.now() - t0 > budgetMs) break;
    }
    if (this.stepsDone >= this.totalSteps) {
      this.sim = null;
      return true;
    }
    return false;
  }

  /** Runs the whole prediction at once (tests, small systems). */
  run(): void {
    while (!this.advance(Infinity));
  }

  get done(): boolean {
    return this.sim === null;
  }

  /** Fraction completed, 0–1. */
  get progress(): number {
    return this.totalSteps > 0 ? this.stepsDone / this.totalSteps : 1;
  }

  /** Predicted paths of the bodies that existed when the prediction started. */
  get results(): ReadonlyMap<string, PredictedPath> {
    return this.paths;
  }

  private record(bodies: readonly CelestialBody[]): void {
    const alive = new Set<string>();
    for (const b of bodies) {
      alive.add(b.id);
      const p = this.paths.get(b.id);
      if (p && !p.ended) p.points.push(b.position.x, b.position.y, b.position.z);
    }
    for (const p of this.paths.values()) if (!alive.has(p.id)) p.ended = true;
  }
}
