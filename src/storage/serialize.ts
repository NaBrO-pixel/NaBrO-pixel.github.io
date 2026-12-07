import { CelestialBody } from '../objects/CelestialBody';
import { cloneDefinition } from '../objects/BodyFactory';
import type { Simulation } from '../physics/Simulation';
import { cloneVec } from '../physics/vector';
import type { Settings } from '../settings';
import { SAVE_FORMAT, SAVE_VERSION, type SaveData } from './SaveManager';

/** Captures the complete simulation state and settings as plain JSON-safe data. */
export function snapshotSimulation(sim: Simulation, settings: Settings, name = 'Untitled'): SaveData {
  return {
    format: SAVE_FORMAT,
    version: SAVE_VERSION,
    savedAt: new Date().toISOString(),
    name,
    simulation: {
      time: sim.time,
      stepCount: sim.stepCount,
      bodies: sim.bodies.map((b) => ({
        ...b.toDefinition(),
        initialPosition: cloneVec(b.initialPosition),
        initialVelocity: cloneVec(b.initialVelocity),
      })),
      initialConfig: sim.initialConfig.map((d) => cloneDefinition(d)),
    },
    settings: { ...settings },
  };
}

/** Replaces the simulation state with validated save data. The simulation is left paused. */
export function restoreSimulation(sim: Simulation, data: SaveData): void {
  sim.clear();
  const s = data.settings;
  sim.setParams({ dt: s.timestep, softening: s.softening, collisionMode: s.collisionMode, restitution: s.restitution, relativity: s.relativity, gravitationalWaves: s.gravitationalWaves, tidalDisruption: s.tidalDisruption, integrator: s.integrator, substepEta: s.substepEta, maxSubsteps: s.maxSubsteps });
  sim.bodies = data.simulation.bodies.map((d) => {
    const b = new CelestialBody(d);
    b.initialPosition = cloneVec(d.initialPosition);
    b.initialVelocity = cloneVec(d.initialVelocity);
    return b;
  });
  sim.initialConfig = data.simulation.initialConfig.map((d) => cloneDefinition(d));
  sim.time = data.simulation.time;
  sim.stepCount = data.simulation.stepCount;
  sim.running = false;
  sim.accumulator = 0;
  sim.markDirty();
  sim.ensureAccelerations();
}
