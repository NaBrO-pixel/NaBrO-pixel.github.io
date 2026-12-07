import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/physics/Simulation';
import { addRadiationReaction, ringdownMode, strainOnZAxis } from '../src/physics/GravityEngine';
import { C_LIGHT as c, G } from '../src/physics/constants';
import { blackHoleVolume } from '../src/objects/CelestialBody';
import { EXAMPLES } from '../src/storage/examples';
import { parseSaveJSON } from '../src/storage/SaveManager';
import { restoreSimulation, snapshotSimulation } from '../src/storage/serialize';
import { DEFAULT_SETTINGS } from '../src/settings';
import { kerrRingdown } from '../src/physics/Kerr';
import { body, def } from './helpers';

const SUN = 1.989e30;
const m1 = 36 * SUN;
const m2 = 29 * SUN;
const M = m1 + m2;

/** Circular binary in the centre-of-mass frame, separation a, in the XY plane. */
function binary(a: number, gw = true, dt = 2e-5): Simulation {
  const v = Math.sqrt((G * M) / a);
  const sim = new Simulation({ dt, gravitationalWaves: gw, collisionMode: 'merge' });
  sim.addBody(def(m1, { x: (-a * m2) / M, y: 0, z: 0 }, { x: 0, y: (-v * m2) / M, z: 0 }, blackHoleVolume(m1), { type: 'blackhole', id: 'A' }));
  sim.addBody(def(m2, { x: (a * m1) / M, y: 0, z: 0 }, { x: 0, y: (v * m1) / M, z: 0 }, blackHoleVolume(m2), { type: 'blackhole', id: 'B' }));
  return sim;
}
const separation = (sim: Simulation) => {
  const [a, b] = sim.bodies;
  return Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z);
};
const peters = (a: number) => (32 / 5) * (G ** 4 * m1 ** 2 * m2 ** 2 * M) / (c ** 5 * a ** 5);

describe('Gravitational waves (2.5PN radiation reaction)', () => {
  it('a circular binary radiates exactly the quadrupole (Peters) power', () => {
    const a = 2e6;
    const sim = binary(a);
    sim.step();
    expect(sim.gwPower / peters(a)).toBeCloseTo(1, 4);
    expect(sim.gwSource!.separation).toBeCloseTo(a, -2);
    expect(sim.gwSource!.period).toBeCloseTo(2 * Math.PI * Math.sqrt(a ** 3 / (G * M)), 4);
  });

  it('the orbit shrinks at da/dt = −(64/5) G³ m₁m₂M / (c⁵a³)', () => {
    const a = 2e6;
    const sim = binary(a);
    const steps = 20000; // 0.4 s ≈ 2 orbits
    for (let i = 0; i < steps; i++) sim.step();
    const measured = (separation(sim) - a) / (steps * sim.params.dt);
    const theory = (-(64 / 5) * G ** 3 * m1 * m2 * M) / (c ** 5 * a ** 3);
    expect(measured / theory).toBeGreaterThan(0.97);
    expect(measured / theory).toBeLessThan(1.05); // da/dt speeds up as a shrinks
  });

  it('merges at the predicted time T = (5/256) c⁵a⁴ / (G³ m₁m₂M), into one black hole', () => {
    const a = 2e6;
    const sim = binary(a);
    let mergedAt = -1;
    sim.onMerge = () => (mergedAt = sim.time);
    const energy0 = -(G * m1 * m2) / (2 * a); // Newtonian orbital energy
    let checkedBalance = false;
    while (mergedAt < 0 && sim.time < 6) {
      expect(sim.step()).toBe(true);
      if (!checkedBalance && sim.time > 3) {
        // energy balance: orbital energy lost = energy carried away by the waves
        const lost = energy0 - -(G * m1 * m2) / (2 * separation(sim));
        expect(sim.radiatedEnergy / lost).toBeGreaterThan(0.98);
        expect(sim.radiatedEnergy / lost).toBeLessThan(1.02);
        checkedBalance = true;
      }
    }
    const T = ((5 / 256) * c ** 5 * a ** 4) / (G ** 3 * m1 * m2 * M);
    expect(T).toBeCloseTo(4.77, 1);
    expect(mergedAt / T).toBeGreaterThan(0.99);
    expect(mergedAt / T).toBeLessThan(1.01);
    expect(sim.bodies.length).toBe(1);
    expect(sim.bodies[0].type).toBe('blackhole');
    // the remnant is lighter by the binding energy / c² (GW150914: 62 M☉ from 36 + 29)
    const remnant = sim.bodies[0].mass / SUN;
    expect(remnant).toBeGreaterThan(60);
    expect(remnant).toBeLessThan(62.5);
    // …and spins (χ ≈ 0.68), so its horizon is the Kerr r₊ = GM/c² (1 + √(1 − χ²))
    const chi = sim.bodies[0].spinMagnitude;
    expect(chi).toBeGreaterThan(0.6);
    expect(sim.bodies[0].radius).toBeCloseTo(((G * sim.bodies[0].mass) / (c * c)) * (1 + Math.sqrt(1 - chi * chi)), -1);
    // a few solar masses of energy are radiated (GW150914: about 3 M☉c²)
    expect(sim.radiatedEnergy / (SUN * c * c)).toBeGreaterThan(2);
    expect(sim.radiatedEnergy / (SUN * c * c)).toBeLessThan(5);
  });

  it('the remnant rings down at its quasi-normal mode, continuing the inspiral waveform', () => {
    // Schwarzschild l = m = 2 mode: f ≈ 1.207 kHz and τ ≈ 0.554 ms for 10 M☉, scaling as 1/M
    const q = ringdownMode(10 * SUN, G, c);
    expect(q.frequency).toBeGreaterThan(1195);
    expect(q.frequency).toBeLessThan(1220);
    expect(q.tau * 1e3).toBeCloseTo(0.554, 2);
    const sim = binary(2e6);
    const D = 3.0857e24;
    let before = { plus: 0, cross: 0 };
    let prev = { plus: 0, cross: 0 };
    let merged = false;
    sim.onMerge = () => (merged = true);
    while (!merged && sim.time < 6) {
      prev = before;
      before = sim.strainOnZ(D);
      sim.step();
    }
    expect(merged).toBe(true);
    const rd = sim.gwRingdown!;
    expect(rd).not.toBeNull();
    // Kerr mode of the spinning remnant: ≈ 280 Hz for 62 M☉ at χ ≈ 0.68 (higher than the 195 Hz of a non-spinning hole)
    const f = kerrRingdown(sim.bodies[0].mass, sim.bodies[0].spinMagnitude, G, c).frequency;
    expect(rd.frequency).toBeCloseTo(f, 6);
    expect(f).toBeGreaterThan(ringdownMode(sim.bodies[0].mass, G, c).frequency * 1.3);
    expect(f).toBeGreaterThan(260);
    expect(f).toBeLessThan(300);
    // the waveform is continuous: amplitude at the start of the ringdown ≈ last inspiral amplitude
    const h0 = sim.strainOnZ(D);
    const amp = (h: { plus: number; cross: number }) => Math.hypot(h.plus, h.cross);
    expect(amp(h0) / amp(before)).toBeGreaterThan(0.8);
    expect(amp(h0) / amp(before)).toBeLessThan(1.25);
    // and keeps turning the same way (polarisation angle advancing in the same sense)
    const ang = (h: { plus: number; cross: number }) => Math.atan2(h.cross, h.plus);
    const wrap = (d: number) => Math.atan2(Math.sin(d), Math.cos(d));
    const inspiralTurn = wrap(ang(before) - ang(prev));
    sim.step();
    const ringTurn = wrap(ang(sim.strainOnZ(D)) - ang(h0));
    expect(Math.sign(ringTurn)).toBe(Math.sign(inspiralTurn));
    // it decays with the damping time and then stops
    const t0 = sim.time;
    const a0 = amp(sim.strainOnZ(D));
    while (sim.time - t0 < 2 * rd.tau) sim.step();
    expect(amp(sim.strainOnZ(D)) / a0).toBeCloseTo(Math.exp(-(sim.time - t0) / rd.tau), 2);
    while (sim.ringingDown) sim.step();
    expect(amp(sim.strainOnZ(D))).toBeLessThan(1e-60); // a single body: only rounding left
    sim.reset();
    expect(sim.gwRingdown).toBeNull();
  });

  it('only black hole + black hole mergers lose mass; nothing changes with waves off', () => {
    const run = (gw: boolean, typeB: 'blackhole' | 'star') => {
      const sim = new Simulation({ dt: 1e-4, gravitationalWaves: gw, collisionMode: 'merge' });
      sim.addBody(def(m1, { x: 0, y: 0, z: 0 }, undefined, blackHoleVolume(m1), { type: 'blackhole', id: 'A' }));
      sim.addBody(def(m2, { x: 1e6, y: 0, z: 0 }, { x: -1e7, y: 0, z: 0 }, blackHoleVolume(m2) * 8, { type: typeB, id: 'B' }));
      while (sim.bodies.length > 1 && sim.time < 1) sim.step();
      expect(sim.bodies.length).toBe(1);
      return sim;
    };
    expect(run(false, 'blackhole').bodies[0].mass).toBe(m1 + m2);
    expect(run(true, 'star').bodies[0].mass).toBe(m1 + m2);
    expect(run(true, 'star').gwRingdown).toBeNull();
    expect(run(true, 'blackhole').bodies[0].mass).toBeLessThan(m1 + m2);
  });

  it('radiation reaction conserves total momentum', () => {
    const bodies = [
      body(5e30, { x: 0, y: 0, z: 0 }, { x: 1e6, y: 0, z: 3e5 }),
      body(2e30, { x: 3e7, y: 1e7, z: -2e6 }, { x: -2e6, y: 4e6, z: 0 }),
      body(9e29, { x: -1e7, y: 4e7, z: 1e7 }, { x: 0, y: -1e6, z: 2e6 }),
    ];
    // start from zero so that only the (tiny) radiation-reaction term is summed, without rounding noise
    for (const b of bodies) b.acceleration = { x: 0, y: 0, z: 0 };
    const before = bodies.map((b) => ({ ...b.acceleration }));
    const { power } = addRadiationReaction(bodies, G, c, 0);
    expect(power).toBeGreaterThan(0);
    const p = { x: 0, y: 0, z: 0 };
    let scale = 0;
    bodies.forEach((b, i) => {
      p.x += b.mass * (b.acceleration.x - before[i].x);
      p.y += b.mass * (b.acceleration.y - before[i].y);
      p.z += b.mass * (b.acceleration.z - before[i].z);
      scale += b.mass * Math.hypot(b.acceleration.x - before[i].x, b.acceleration.y - before[i].y, b.acceleration.z - before[i].z);
    });
    expect(scale).toBeGreaterThan(0);
    expect(Math.hypot(p.x, p.y, p.z) / scale).toBeLessThan(1e-12);
  });

  it('strain seen face-on has amplitude h = 4Gμω²a² / (c⁴D) at twice the orbital frequency', () => {
    const a = 2e6;
    const D = 3.0857e24; // 100 Mpc
    const sim = binary(a, false);
    sim.ensureAccelerations();
    const mu = (m1 * m2) / M;
    const w = Math.sqrt((G * M) / a ** 3);
    const expected = (4 * G * mu * w * w * a * a) / (c ** 4 * D);
    const h0 = strainOnZAxis(sim.bodies, G, c, D);
    expect(Math.hypot(h0.plus, h0.cross) / expected).toBeCloseTo(1, 6);
    // separation along x at t = 0: pure "+" polarisation, h+ = −A cos(2ωt) with this sign convention
    expect(h0.plus / expected).toBeCloseTo(-1, 6);
    // a quarter orbit later the "+" strain has gone through half a wave
    const quarter = Math.round(Math.PI / 2 / w / sim.params.dt);
    for (let i = 0; i < quarter; i++) sim.step();
    const h1 = strainOnZAxis(sim.bodies, G, c, D);
    expect(h1.plus / expected).toBeCloseTo(1, 2);
    expect(expected).toBeGreaterThan(1e-22); // LIGO-scale strain at 100 Mpc
  });

  it('is off by default, does nothing when off, and is saved with the settings', () => {
    expect(DEFAULT_SETTINGS.gravitationalWaves).toBe(false);
    const off = binary(2e6, false);
    for (let i = 0; i < 1000; i++) off.step();
    expect(off.radiatedEnergy).toBe(0);
    expect(off.gwSource).toBeNull();
    const plain = new Simulation({ dt: 2e-5 });
    const sim2 = binary(2e6, false);
    for (const b of sim2.initialConfig) plain.addBody({ ...b });
    for (let i = 0; i < 1000; i++) plain.step();
    expect(plain.bodies[1].position).toEqual(off.bodies[1].position);
    const data = parseSaveJSON(JSON.stringify(snapshotSimulation(binary(2e6), { ...DEFAULT_SETTINGS, gravitationalWaves: true }, 'gw')));
    expect(data.settings.gravitationalWaves).toBe(true);
    const loaded = new Simulation();
    restoreSimulation(loaded, data);
    expect(loaded.params.gravitationalWaves).toBe(true);
  });

  it('the merger example runs to a single black hole', () => {
    const data = EXAMPLES.find((x) => x.name.startsWith('Binary black hole merger'))!.build();
    expect(data.settings.gravitationalWaves).toBe(true);
    const sim = new Simulation();
    restoreSimulation(sim, data);
    while (sim.bodies.length > 1 && sim.time < 6) expect(sim.step()).toBe(true);
    expect(sim.bodies.length).toBe(1);
    // relativity is always on: the 1PN inspiral is followed until the pair passes its plunge radius
    // (the ISCO, ~6GM/c²), ~3.9 s, rather than until the horizons touch (~4.8 s at quadrupole order)
    expect(sim.time).toBeGreaterThan(3.7);
    expect(sim.time).toBeLessThan(4.1);
  });
});
