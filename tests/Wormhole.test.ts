import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/physics/Simulation';
import { volumeFromRadius } from '../src/objects/CelestialBody';
import { EXAMPLES } from '../src/storage/examples';
import { parseSaveJSON } from '../src/storage/SaveManager';
import { restoreSimulation, snapshotSimulation } from '../src/storage/serialize';
import { DEFAULT_SETTINGS } from '../src/settings';
import { def } from './helpers';

const THROAT = volumeFromRadius(1e6); // 1000 km throat

function pair(sim: Simulation, a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, vb = { x: 0, y: 0, z: 0 }) {
  const A = def(1, a, undefined, THROAT, { id: 'mA', name: 'A', type: 'wormhole', linkId: 'mB' });
  const B = def(1, b, vb, THROAT, { id: 'mB', name: 'B', type: 'wormhole', linkId: 'mA' });
  sim.addBody(A);
  sim.addBody(B);
}

describe('Wormholes', () => {
  it('a body entering one mouth leaves the other with the same velocity relative to the mouth', () => {
    const sim = new Simulation({ dt: 1, G: 0 }); // no gravity: pure transport
    pair(sim, { x: 0, y: 0, z: 0 }, { x: 1e12, y: 5e11, z: 0 }, { x: 0, y: 0, z: 300 });
    const rock = def(1000, { x: -5e6, y: 0, z: 0 }, { x: 1e5, y: 0, z: 0 }, 1, { id: 'rock' });
    sim.addBody(rock);
    const jumps: string[] = [];
    sim.onTeleport = (e) => jumps.push(`${e.body.id}:${e.from.id}->${e.to.id}`);
    for (let i = 0; i < 60; i++) sim.step(); // reaches the throat after ~40 s
    expect(jumps).toEqual(['rock:mA->mB']);
    const r = sim.getBody('rock')!;
    const B = sim.getBody('mB')!;
    // velocity: exit-mouth velocity + velocity relative to the entry mouth
    expect(r.velocity.x).toBeCloseTo(1e5, 6);
    expect(r.velocity.z).toBeCloseTo(300, 6);
    // it comes out on the far side of mouth B and keeps going away from it
    expect(r.position.x - B.position.x).toBeGreaterThan(1e6);
    expect(Math.abs(r.position.y - B.position.y)).toBeLessThan(1);
  });

  it('a fast body cannot skip a mouth within one step (swept test)', () => {
    const sim = new Simulation({ dt: 1000, G: 0 });
    pair(sim, { x: 0, y: 0, z: 0 }, { x: 1e12, y: 0, z: 0 });
    sim.addBody(def(1, { x: -3e7, y: 1e5, z: 0 }, { x: 6e4, y: 0, z: 0 }, 1, { id: 'fast' })); // 60,000 km per step
    let n = 0;
    sim.onTeleport = () => n++;
    sim.step();
    expect(n).toBe(1);
  });

  it('mouths never merge, bounce or get swallowed, and an unlinked mouth does nothing', () => {
    for (const mode of ['merge', 'bounce', 'pass'] as const) {
      const sim = new Simulation({ dt: 1, G: 0, collisionMode: mode });
      // only mouth A exists: its link points nowhere
      sim.addBody(def(1, { x: 0, y: 0, z: 0 }, undefined, THROAT, { id: 'lone', type: 'wormhole', linkId: 'gone' }));
      sim.addBody(def(1e30, { x: 10, y: 0, z: 0 }, undefined, 1, { id: 'bh', type: 'blackhole' }));
      sim.addBody(def(1e20, { x: -10, y: 0, z: 0 }, undefined, 1e15, { id: 'rock' }));
      let teleports = 0;
      sim.onTeleport = () => teleports++;
      sim.step();
      expect(teleports).toBe(0);
      expect(sim.getBody('lone')).toBeDefined();
    }
  });

  it('the link survives save and load, and broken links are dropped on load', () => {
    const sim = new Simulation();
    pair(sim, { x: 0, y: 0, z: 0 }, { x: 1e11, y: 0, z: 0 });
    const json = JSON.stringify(snapshotSimulation(sim, DEFAULT_SETTINGS, 'wh'));
    const loaded = new Simulation();
    restoreSimulation(loaded, parseSaveJSON(json));
    expect(loaded.getBody('mA')!.linkId).toBe('mB');
    expect(loaded.getBody('mB')!.linkId).toBe('mA');
    const data = JSON.parse(json);
    data.simulation.bodies[1].linkId = 'nobody';
    const fixed = parseSaveJSON(JSON.stringify(data));
    expect(fixed.simulation.bodies[1].linkId).toBeUndefined();
    data.simulation.bodies[1].linkId = '<script>';
    expect(() => parseSaveJSON(JSON.stringify(data))).toThrow(/linkId/);
  });

  it('RESET restores both linked mouths', () => {
    const sim = new Simulation({ dt: 10 });
    pair(sim, { x: 0, y: 0, z: 0 }, { x: 1e11, y: 0, z: 0 });
    for (let i = 0; i < 5; i++) sim.step();
    sim.reset();
    expect(sim.getBody('mA')!.linkId).toBe('mB');
  });

  it('the example sends the traveller from Earth’s orbit to a Mars-like orbit', () => {
    const data = EXAMPLES.find((x) => x.name === 'Wormhole between orbits')!.build();
    const sim = new Simulation();
    restoreSimulation(sim, data);
    const AU = 1.495978707e11;
    const jumps: number[] = [];
    sim.onTeleport = (e) => {
      if (e.body.name === 'Traveller') jumps.push(sim.time / 86400);
    };
    const traveller = () => sim.bodies.find((b) => b.name === 'Traveller')!;
    const rStart = Math.hypot(traveller().position.x, traveller().position.y) / AU;
    expect(rStart).toBeGreaterThan(0.9);
    expect(rStart).toBeLessThan(1.1);
    for (let i = 0; i < (30 * 86400) / 600; i++) sim.step();
    expect(jumps.length).toBe(1);
    expect(jumps[0]).toBeGreaterThan(24);
    expect(jumps[0]).toBeLessThan(26);
    const rAfter = Math.hypot(traveller().position.x, traveller().position.y) / AU;
    expect(rAfter).toBeGreaterThan(1.45);
    expect(rAfter).toBeLessThan(1.7);
  });
});
