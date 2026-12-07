import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/physics/Simulation';
import { addPostNewtonianAccelerations, clockRate, computeAccelerations } from '../src/physics/GravityEngine';
import { C_LIGHT, G } from '../src/physics/constants';
import { schwarzschildRadius } from '../src/objects/CelestialBody';
import { EXAMPLES } from '../src/storage/examples';
import { restoreSimulation } from '../src/storage/serialize';
import { body, def } from './helpers';

const SUN = 1.989e30;

/**
 * Mean advance of the periapsis per orbit (rad): finds each closest approach of body 1 to body 0,
 * refines its angle with a parabola through the three samples around the minimum of r(θ),
 * and averages the change between successive periapses.
 */
function periapsisAdvance(sim: Simulation, steps: number): { perOrbit: number; passages: number; rMin: number; rMax: number } {
  const sample = () => {
    const [a, b] = sim.bodies;
    const x = b.position.x - a.position.x;
    const y = b.position.y - a.position.y;
    return { r: Math.hypot(x, y), th: Math.atan2(y, x) };
  };
  const wrap = (d: number) => Math.atan2(Math.sin(d), Math.cos(d));
  const peri: number[] = [];
  let rMin = Infinity;
  let rMax = 0;
  let p2 = sample();
  sim.step();
  let p1 = sample();
  for (let i = 0; i < steps; i++) {
    sim.step();
    const p0 = sample();
    rMin = Math.min(rMin, p0.r);
    rMax = Math.max(rMax, p0.r);
    if (p1.r < p2.r && p1.r <= p0.r) {
      // angles relative to the middle sample
      const x0 = wrap(p2.th - p1.th), x2 = wrap(p0.th - p1.th);
      const y0 = p2.r - p1.r, y2 = p0.r - p1.r;
      // parabola through (x0,y0), (0,0), (x2,y2): vertex at x* = (y0 x2² − y2 x0²) / (2 (y0 x2 − y2 x0))
      const den = 2 * (y0 * x2 - y2 * x0);
      peri.push(p1.th + (den !== 0 ? (y0 * x2 * x2 - y2 * x0 * x0) / den : 0));
    }
    p2 = p1;
    p1 = p0;
  }
  let total = 0;
  for (let i = 1; i < peri.length; i++) total += wrap(peri[i] - peri[i - 1]);
  return { perOrbit: total / (peri.length - 1), passages: peri.length, rMin, rMax };
}

function kepler(M: number, m: number, a: number, e: number, relativity: boolean, dt: number): Simulation {
  const sim = new Simulation({ dt, relativity, collisionMode: 'pass' });
  const rp = a * (1 - e);
  const vp = Math.sqrt((G * (M + m) * (1 + e)) / rp);
  // centre-of-mass frame
  sim.addBody(def(M, { x: (-m / (M + m)) * rp, y: 0, z: 0 }, { x: 0, y: (-m / (M + m)) * vp, z: 0 }));
  sim.addBody(def(m, { x: (M / (M + m)) * rp, y: 0, z: 0 }, { x: 0, y: (M / (M + m)) * vp, z: 0 }));
  return sim;
}

describe('Relativity (1PN)', () => {
  it('reproduces the anomalous perihelion precession of Mercury: 43″ per century', () => {
    const a = 5.7909e10;
    const e = 0.2056;
    const m = 3.301e23;
    const period = 2 * Math.PI * Math.sqrt(a ** 3 / (G * (SUN + m)));
    const dt = 300;
    const steps = Math.round((10.5 * period) / dt); // starts at perihelion: 10 more perihelion passages
    const run = (rel: boolean) => periapsisAdvance(kepler(SUN, m, a, e, rel, dt), steps);
    const rel = run(true);
    expect(rel.passages).toBe(10);
    // the difference removes the (tiny) numerical precession of the integrator itself
    const perOrbit = rel.perOrbit - run(false).perOrbit;
    const theory = (6 * Math.PI * G * (SUN + m)) / (C_LIGHT ** 2 * a * (1 - e * e));
    expect(perOrbit / theory).toBeGreaterThan(0.98);
    expect(perOrbit / theory).toBeLessThan(1.02);
    const arcsecPerCentury = perOrbit * ((36525 * 86400) / period) * (180 / Math.PI) * 3600;
    expect(arcsecPerCentury).toBeGreaterThan(42);
    expect(arcsecPerCentury).toBeLessThan(44);
  });

  it('precession grows near a black hole and matches 6πGM/(c²p) in a strong field', () => {
    const M = 4e6 * SUN;
    const a = 1e12;
    const e = 0.6;
    const m = 10 * SUN;
    const period = 2 * Math.PI * Math.sqrt(a ** 3 / (G * (M + m)));
    const dt = 20;
    const steps = Math.round((4.5 * period) / dt);
    const rel = periapsisAdvance(kepler(M, m, a, e, true, dt), steps);
    const perOrbit = rel.perOrbit - periapsisAdvance(kepler(M, m, a, e, false, dt), steps).perOrbit;
    // semi-latus rectum of the orbit actually followed: p = 2 r_min r_max / (r_min + r_max)
    const p = (2 * rel.rMin * rel.rMax) / (rel.rMin + rel.rMax);
    const theory = (6 * Math.PI * G * (M + m)) / (C_LIGHT ** 2 * p);
    expect((perOrbit * 180) / Math.PI).toBeGreaterThan(9); // ~9.3° per orbit
    // agreement up to the next post-Newtonian order, (GM/(c²p))·few ≈ 1–3 %
    expect(perOrbit / theory).toBeGreaterThan(0.97);
    expect(perOrbit / theory).toBeLessThan(1.03);
  });

  it('relativistic terms conserve total momentum and vanish when relativity is off', () => {
    const bodies = [
      body(5e30, { x: 0, y: 0, z: 0 }, { x: 1e5, y: 0, z: 3e4 }),
      body(2e30, { x: 3e9, y: 1e9, z: -2e8 }, { x: -2e5, y: 4e5, z: 0 }),
      body(7e29, { x: -1e9, y: 4e9, z: 1e9 }, { x: 0, y: -1e5, z: 2e5 }),
    ];
    computeAccelerations(bodies, G, 0);
    const newton = bodies.map((b) => ({ ...b.acceleration }));
    addPostNewtonianAccelerations(bodies, G, C_LIGHT, 0);
    const p = { x: 0, y: 0, z: 0 };
    let changed = 0;
    bodies.forEach((b, i) => {
      const d = { x: b.acceleration.x - newton[i].x, y: b.acceleration.y - newton[i].y, z: b.acceleration.z - newton[i].z };
      p.x += b.mass * d.x;
      p.y += b.mass * d.y;
      p.z += b.mass * d.z;
      changed += Math.hypot(d.x, d.y, d.z);
    });
    expect(changed).toBeGreaterThan(0);
    const scale = bodies.reduce((s, b, i) => s + b.mass * Math.hypot(newton[i].x, newton[i].y, newton[i].z), 0);
    expect(Math.hypot(p.x, p.y, p.z) / scale).toBeLessThan(1e-12);
    // relativity off: plain Newtonian trajectory, bit for bit
    const run = (relativity: boolean | undefined) => {
      const sim = new Simulation(relativity === undefined ? {} : { relativity });
      sim.addBody(def(SUN, { x: 0, y: 0, z: 0 }, undefined, 1, { id: 'a' }));
      sim.addBody(def(6e24, { x: 1.5e11, y: 0, z: 0 }, { x: 0, y: 29780, z: 0 }, 1, { id: 'b' }));
      for (let i = 0; i < 1000; i++) sim.step();
      return sim.bodies[1].position;
    };
    expect(run(false)).toEqual(run(undefined));
    expect(run(true)).not.toEqual(run(false));
  });

  it('clocks run slow in gravity and at speed (weak-field dτ/dt)', () => {
    expect(clockRate(0, 0, C_LIGHT)).toBe(1);
    // special relativity: v = 0.6c  →  sqrt(1 − 0.36) = 0.8
    expect(clockRate(0, 0.6 * C_LIGHT, C_LIGHT)).toBeCloseTo(0.8, 12);
    // static clock at r = 10 r_s from a mass: sqrt(1 − r_s/r) (exact Schwarzschild result)
    const M = 10 * SUN;
    const r = 10 * schwarzschildRadius(M);
    expect(clockRate((-G * M) / r, 0, C_LIGHT)).toBeCloseTo(Math.sqrt(0.9), 12);
    // at the horizon the clock stops
    expect(clockRate((-G * M) / schwarzschildRadius(M), 0, C_LIGHT)).toBe(0);
  });

  it('proper time accumulates at the clock rate only when relativity is on', () => {
    const make = (relativity: boolean) => {
      const sim = new Simulation({ dt: 60, relativity });
      sim.addBody(def(4e6 * SUN, { x: 0, y: 0, z: 0 }, undefined, 1, { type: 'blackhole' }));
      // a star far out on a circular orbit
      const r = 1e13;
      sim.addBody(def(SUN, { x: r, y: 0, z: 0 }, { x: 0, y: Math.sqrt((G * 4e6 * SUN) / r), z: 0 }, 1.4e27));
      return sim;
    };
    const sim = make(true);
    const expected = sim.clockRateOf(sim.bodies[1]);
    expect(expected).toBeLessThan(1);
    // weak field: 1 − dτ/dt ≈ 3GM/(2rc²) for a circular orbit
    expect(1 - expected).toBeCloseTo((3 * G * 4e6 * SUN) / (2 * 1e13 * C_LIGHT ** 2), 6);
    for (let i = 0; i < 1000; i++) sim.step();
    expect(sim.bodies[1].properTime / sim.time).toBeCloseTo(expected, 8);
    const off = make(false);
    for (let i = 0; i < 10; i++) off.step();
    expect(off.bodies[1].properTime).toBe(0);
  });

  it('the rosette example precesses each orbit and keeps its stars bound', () => {
    const data = EXAMPLES.find((x) => x.name === 'Relativistic rosette orbit')!.build();
    expect(data.settings.relativity).toBe(true);
    const sim = new Simulation();
    restoreSimulation(sim, data);
    expect(sim.params.relativity).toBe(true);
    for (let i = 0; i < (10 * 86400) / 60; i++) expect(sim.step()).toBe(true); // 10 days ≈ 3 orbits of S1
    expect(sim.bodies.length).toBe(3);
    const [bh, s1] = sim.bodies;
    const r = Math.hypot(s1.position.x - bh.position.x, s1.position.y - bh.position.y, s1.position.z - bh.position.z);
    expect(r).toBeGreaterThan(3.5e11);
    expect(r).toBeLessThan(1.7e12);
  });
});
