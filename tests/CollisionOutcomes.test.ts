import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/physics/Simulation';
import { computeAccelerations } from '../src/physics/GravityEngine';
import { COLLISION_MODES, DEFAULT_COLLISION_MODE, MERGE_OVERLAP_FRACTION, mergeSeparation, overlapArea, type FragmentationEvent, type MergeEvent } from '../src/physics/CollisionSystem';
import { assessCollision, disruptionThreshold, gendaCriticalRatio, interactingFraction, largestRemnantFraction } from '../src/physics/CollisionOutcomes';
import { G } from '../src/physics/constants';
import { CelestialBody, type BodyDefinition } from '../src/objects/CelestialBody';
import { DEFAULT_SETTINGS } from '../src/settings';
import { parseSaveJSON } from '../src/storage/SaveManager';
import { snapshotSimulation } from '../src/storage/serialize';
import { EARTH_MASS, def } from './helpers';

const R_EARTH = 6.371e6;
const vol = (r: number) => (4 / 3) * Math.PI * r ** 3;
const SUN_MASS = 1.989e30;
const R_SUN = 6.957e8;

type V = { x: number; y: number; z: number };
const add = (a: V, b: V, k = 1): V => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k });

/** Totals of the system: mass, volume, momentum, centre of mass. */
function totals(bodies: readonly CelestialBody[]) {
  let M = 0, V = 0;
  let P = { x: 0, y: 0, z: 0 }, C = { x: 0, y: 0, z: 0 };
  for (const b of bodies) {
    M += b.mass;
    V += b.volume;
    P = add(P, b.velocity, b.mass);
    C = add(C, b.position, b.mass);
  }
  return { M, V, P, C: { x: C.x / M, y: C.y / M, z: C.z / M } };
}

/**
 * Runs until `n` bodies remain (or the time limit) and checks every conservation law the merger
 * must keep: mass, volume, linear momentum, and the centre of mass moving uniformly.
 */
function runAndCheck(sim: Simulation, n: number, tMax: number, scale: number) {
  const t0 = { ...totals(sim.bodies), pAbs: sim.bodies.reduce((k, b) => k + b.mass * Math.hypot(b.velocity.x, b.velocity.y, b.velocity.z), 0) };
  const events: MergeEvent[] = [];
  sim.onMerge = (e) => events.push(e);
  while (sim.bodies.length > n && sim.time < tMax) expect(sim.step()).toBe(true);
  const t1 = totals(sim.bodies);
  expect(sim.bodies.length).toBe(n);
  expect(t1.M / t0.M).toBeCloseTo(1, 14);
  expect(t1.V / t0.V).toBeCloseTo(1, 14);
  // momentum error relative to the momentum the bodies carry (Σ m|v|), which is never zero here
  const momentumError = Math.hypot(t1.P.x - t0.P.x, t1.P.y - t0.P.y, t1.P.z - t0.P.z);
  expect(momentumError / t0.pAbs).toBeLessThan(1e-12);
  // the centre of mass moves in a straight line at P/M (gravity and mergers are internal)
  const expected = add(t0.C, t0.P, sim.time / t0.M);
  expect(Math.hypot(t1.C.x - expected.x, t1.C.y - expected.y, t1.C.z - expected.z) / scale).toBeLessThan(1e-9);
  return events;
}

/** Mass, momentum and centre of mass conserved (volume is not, for fragments: they keep the mean density). */
function expectConserved(t0: ReturnType<typeof totals>, sim: Simulation, scale: number) {
  const t1 = totals(sim.bodies);
  expect(t1.M / t0.M).toBeCloseTo(1, 13);
  const pAbs = sim.bodies.reduce((k, b) => k + b.mass * Math.hypot(b.velocity.x, b.velocity.y, b.velocity.z), 0);
  expect(Math.hypot(t1.P.x - t0.P.x, t1.P.y - t0.P.y, t1.P.z - t0.P.z) / pAbs).toBeLessThan(1e-12);
  const expected = add(t0.C, t0.P, sim.time / t0.M);
  expect(Math.hypot(t1.C.x - expected.x, t1.C.y - expected.y, t1.C.z - expected.z) / scale).toBeLessThan(1e-9);
}

/** The merged body's acceleration must be the gravity of the new configuration, not a stale value. */
function expectFreshAccelerations(sim: Simulation) {
  const copies = sim.bodies.map((b) => ({ mass: b.mass, position: { ...b.position }, acceleration: { x: 0, y: 0, z: 0 } }));
  computeAccelerations(copies, sim.params.G, sim.params.softening);
  sim.bodies.forEach((b, i) => {
    const a = copies[i].acceleration;
    const err = Math.hypot(b.acceleration.x - a.x, b.acceleration.y - a.y, b.acceleration.z - a.z);
    expect(err).toBeLessThanOrEqual(1e-12 * Math.max(Math.hypot(a.x, a.y, a.z), 1e-30));
  });
}

function planet(mass: number, radius: number, p: V, v: V, extra: Partial<BodyDefinition> = {}): BodyDefinition {
  return def(mass, p, v, vol(radius), extra);
}

describe('Merge is the default collision mode', () => {
  it('in the settings, the engine, the mode list and saves that do not name a mode', () => {
    expect(DEFAULT_COLLISION_MODE).toBe('merge');
    expect(DEFAULT_SETTINGS.collisionMode).toBe('merge');
    expect(new Simulation().params.collisionMode).toBe('merge');
    expect(COLLISION_MODES[0]).toBe('merge');
    const data = snapshotSimulation(new Simulation(), { ...DEFAULT_SETTINGS, collisionMode: 'bounce' }, 'old');
    const raw = JSON.parse(JSON.stringify(data));
    delete raw.settings.collisionMode;
    expect(parseSaveJSON(JSON.stringify(raw)).settings.collisionMode).toBe('merge');
    // an explicit choice is kept
    expect(parseSaveJSON(JSON.stringify(data)).settings.collisionMode).toBe('bounce');
  });
});

describe('Merging collisions', () => {
  it('two planets of similar mass merge into one, conserving mass, volume, momentum and centre of mass', () => {
    const sim = new Simulation({ dt: 10 });
    const a = sim.addBody(planet(EARTH_MASS, R_EARTH, { x: -2e7, y: 0, z: 0 }, { x: 3e3, y: 0, z: 0 }, { id: 'a' }));
    const b = sim.addBody(planet(0.9 * EARTH_MASS, 0.97 * R_EARTH, { x: 2e7, y: 1e5, z: 0 }, { x: -2e3, y: 0, z: 0 }, { id: 'b' }));
    const events = runAndCheck(sim, 1, 1e5, 4e7);
    expect(events).toHaveLength(1);
    // the originals are gone
    expect(sim.getBody('a')).toBeUndefined();
    expect(sim.getBody('b')).toBeUndefined();
    expect(sim.bodies).not.toContain(a);
    expect(sim.bodies).not.toContain(b);
    const m = sim.bodies[0];
    expect(m.mass).toBeCloseTo(1.9 * EARTH_MASS, -10);
    expect(m.radius).toBeCloseTo(Math.cbrt(R_EARTH ** 3 + (0.97 * R_EARTH) ** 3), -1);
    // slow impact (falling together at about the escape speed): a real collision merges too
    const as = events[0].assessment!;
    expect(as.model).toBe('leinhardt-stewart-2012');
    expect(as.outcome).toBe('merger');
    expect(as.impactSpeed / as.escapeSpeed).toBeLessThan(1.3);
    // the remnant attracts a later neighbour with its full mass
    expectFreshAccelerations(sim);
  });

  it('the merged body\'s gravity is recomputed in the same step (a third body feels it at once)', () => {
    const sim = new Simulation({ dt: 10 });
    sim.addBody(planet(EARTH_MASS, R_EARTH, { x: -7e6, y: 0, z: 0 }, { x: 2e3, y: 0, z: 0 }));
    sim.addBody(planet(EARTH_MASS, R_EARTH, { x: 7e6, y: 0, z: 0 }, { x: -2e3, y: 0, z: 0 }));
    sim.addBody(planet(1e20, 1e5, { x: 0, y: 5e8, z: 0 }, { x: 0, y: 0, z: 0 }, { id: 'probe' }));
    let merged = false;
    sim.onMerge = () => (merged = true);
    while (!merged) sim.step();
    expectFreshAccelerations(sim);
    const probe = sim.getBody('probe')!;
    const big = sim.bodies.find((b) => b.id !== 'probe')!;
    const r = Math.hypot(big.position.x - probe.position.x, big.position.y - probe.position.y);
    expect(Math.hypot(probe.acceleration.x, probe.acceleration.y) / ((G * 2 * EARTH_MASS) / (r * r))).toBeCloseTo(1, 9);
  });

  it('a small planet hitting a massive one: the massive one survives (name, type), with all the mass', () => {
    const sim = new Simulation({ dt: 5, relativity: true });
    const mJ = 1.898e27, rJ = 6.9911e7;
    sim.addBody(planet(mJ, rJ, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { id: 'jupiter', name: 'Jupiter' }));
    sim.addBody(planet(0.107 * EARTH_MASS, 3.39e6, { x: 3e8, y: 2e7, z: 0 }, { x: -2e4, y: 0, z: 0 }, { id: 'mars', name: 'Mars' }));
    const events = runAndCheck(sim, 1, 1e5, 3e8);
    expect(sim.bodies[0].name).toBe('Jupiter');
    expect(sim.bodies[0].mass).toBe(mJ + 0.107 * EARTH_MASS);
    expect(events[0].assessment!.outcome).toBe('merger');
  });

  it('two stars merge (stellar collision: not assessed with the planetary scaling laws)', () => {
    const sim = new Simulation({ dt: 60 });
    sim.addBody(planet(SUN_MASS, R_SUN, { x: -2e9, y: 0, z: 0 }, { x: 1e5, y: 0, z: 0 }, { type: 'star', id: 's1' }));
    sim.addBody(planet(0.5 * SUN_MASS, 0.5 * R_SUN, { x: 2e9, y: 3e8, z: 0 }, { x: -1e5, y: 0, z: 0 }, { type: 'star', id: 's2' }));
    const events = runAndCheck(sim, 1, 1e6, 4e9);
    expect(sim.bodies[0].type).toBe('star');
    expect(events[0].assessment!.model).toBe('stellar');
  });

  it('high-speed collision: no tunnelling even when the bodies would cross each other many times over in one step', () => {
    // 2000 km/s closing speed and Δt = 100 s: each step moves them 2×10⁸ m, ~15 diameters
    const sim = new Simulation({ dt: 100 });
    sim.addBody(planet(EARTH_MASS, R_EARTH, { x: -3e7, y: 0, z: 0 }, { x: 1e6, y: 0, z: 0 }));
    sim.addBody(planet(EARTH_MASS, R_EARTH, { x: 3e7, y: 2e6, z: 0 }, { x: -1e6, y: 0, z: 0 }));
    const t0 = totals(sim.bodies);
    const events: FragmentationEvent[] = [];
    sim.onFragment = (e) => events.push(e);
    sim.step();
    // the impact happened in the first step: ~170 times the escape speed vaporises both planets
    expect(events).toHaveLength(1);
    expect(events[0].assessment.outcome).toBe('super-catastrophic-disruption');
    expect(events[0].fragments.length).toBeGreaterThan(1);
    expect(sim.bodies[0].mass).toBeLessThan(0.1 * EARTH_MASS);
    expectConserved(t0, sim, 1e8);
  });

  it('off-centre (grazing) collision: measured impact parameter, a hit-and-run in which the smaller planet survives', () => {
    const sim = new Simulation({ dt: 1 });
    const R = R_EARTH;
    const off = 0.8 * 2 * R; // aimed at b ≈ 0.8
    sim.addBody(planet(EARTH_MASS, R, { x: -4e7, y: 0, z: 0 }, { x: 1.5e4, y: 0, z: 0 }, { id: 't', name: 'Target' }));
    sim.addBody(planet(0.5 * EARTH_MASS, 0.8 * R, { x: 4e7, y: off * 0.9, z: 0 }, { x: -1.5e4, y: 0, z: 0 }, { id: 'p', name: 'Projectile' }));
    const t0 = totals(sim.bodies);
    const events: FragmentationEvent[] = [];
    sim.onFragment = (e) => events.push(e);
    while (events.length === 0 && sim.time < 1e4) sim.step();
    const e = events[0];
    const as = e.assessment;
    expect(as.impactParameter).toBeGreaterThan(0.6); // gravitational focusing lowers it a little
    expect(as.impactParameter).toBeLessThan(0.8);
    expect(as.impactSpeed / as.escapeSpeed).toBeGreaterThan(2);
    expect(as.outcome).toBe('hit-and-run');
    // both planets survive; the target keeps its mass, the projectile loses some (to debris)
    expect(sim.getBody('t')).toBeDefined();
    expect(sim.getBody('p')).toBeDefined();
    expect(e.removed).toHaveLength(0);
    expect(sim.getBody('t')!.mass).toBeCloseTo(EARTH_MASS, -18);
    expect(sim.getBody('p')!.mass).toBeLessThan(0.5 * EARTH_MASS);
    expect(sim.getBody('p')!.mass).toBeGreaterThan(0.05 * EARTH_MASS);
    expect(e.fragmentMass).toBeCloseTo(0.5 * EARTH_MASS - sim.getBody('p')!.mass, -18);
    expectConserved(t0, sim, 1e8);
    // and they fly apart: the projectile is faster than the mutual escape speed afterwards
    for (let i = 0; i < 2000; i++) sim.step();
    const t = sim.getBody('t')!, p = sim.getBody('p')!;
    expect(Math.hypot(p.position.x - t.position.x, p.position.y - t.position.y)).toBeGreaterThan(5 * R);
  });

  it('three-body collision sequence: two merge, then the remnant merges with the third; deterministic', () => {
    const run = () => {
      const sim = new Simulation({ dt: 20 });
      sim.addBody(planet(EARTH_MASS, R_EARTH, { x: -5e7, y: 0, z: 0 }, { x: 8e3, y: 0, z: 0 }, { id: 'a' }));
      sim.addBody(planet(0.6 * EARTH_MASS, 0.85 * R_EARTH, { x: -1e7, y: 1e6, z: 0 }, { x: 0, y: 0, z: 0 }, { id: 'b' }));
      sim.addBody(planet(0.3 * EARTH_MASS, 0.7 * R_EARTH, { x: 6e7, y: -2e6, z: 1e6 }, { x: -6e3, y: 0, z: 0 }, { id: 'c' }));
      const events = runAndCheck(sim, 1, 1e5, 1e8);
      return { sim, events };
    };
    const r1 = run();
    expect(r1.events).toHaveLength(2);
    const ids = (e: MergeEvent) => e.removed.map((b) => b.id).sort().join('+');
    expect(ids(r1.events[0])).toBe('a+b');
    expect(r1.events[1].removed).toContain(r1.events[0].created);
    expect(r1.events[1].removed.map((b) => b.id)).toContain('c');
    expectFreshAccelerations(r1.sim);
    // bit-for-bit identical on a second run
    const r2 = run();
    expect(r2.sim.time).toBe(r1.sim.time);
    expect(r2.sim.bodies[0].position).toEqual(r1.sim.bodies[0].position);
    expect(r2.sim.bodies[0].velocity).toEqual(r1.sim.bodies[0].velocity);
  });
});

describe('Collision outcome scaling laws (Kokubo & Genda 2010; Leinhardt & Stewart 2012)', () => {
  it('merging speed: ~2.9 v_esc head-on for equal masses, ~1.08 v_esc for grazing impacts', () => {
    expect(gendaCriticalRatio(0, 0)).toBeCloseTo(2.94, 2);
    expect(gendaCriticalRatio(0, 1)).toBeCloseTo(1.08, 2);
    // a larger mass contrast helps the projectile stick
    expect(gendaCriticalRatio(0.8, 0.5)).toBeGreaterThan(gendaCriticalRatio(0, 0.5));
  });

  it('largest remnant: half the mass at Q_R = Q*_RD, continuous at the super-catastrophic transition', () => {
    expect(largestRemnantFraction(0, 1)).toBe(1);
    expect(largestRemnantFraction(1, 1)).toBeCloseTo(0.5, 12);
    expect(largestRemnantFraction(1.8 - 1e-9, 1)).toBeCloseTo(0.1, 6);
    expect(largestRemnantFraction(1.8 + 1e-9, 1)).toBeCloseTo(0.1, 6);
    expect(largestRemnantFraction(10, 1)).toBeLessThan(0.1);
  });

  it('disruption threshold: c*(4/5)πρ₁G R_C1² for equal masses head-on, higher for oblique impacts', () => {
    const M = 2 * EARTH_MASS;
    const Rc1 = Math.cbrt((3 * M) / (4 * Math.PI * 1000));
    const q1 = 1.9 * 0.8 * Math.PI * 1000 * G * Rc1 * Rc1;
    expect(disruptionThreshold(EARTH_MASS, EARTH_MASS, R_EARTH, R_EARTH, 0, G) / q1).toBeCloseTo(1, 12);
    expect(disruptionThreshold(EARTH_MASS, EARTH_MASS, R_EARTH, R_EARTH, 0.7, G)).toBeGreaterThan(q1);
    // interacting fraction: all of the projectile head-on, part of it in a grazing hit
    expect(interactingFraction(R_EARTH, R_EARTH, 0)).toBe(1);
    expect(interactingFraction(R_EARTH, R_EARTH, 0.7)).toBeLessThan(1);
  });

  it('the Moon-forming impact (Mars-mass into proto-Earth at the escape speed, 45°) is a merger', () => {
    const Mt = 0.89 * EARTH_MASS, Mp = 0.11 * EARTH_MASS;
    const t = new CelestialBody({ id: 't', name: 'Proto-Earth', type: 'planet', color: '#fff', mass: Mt, volume: vol(6.1e6), position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } });
    const p = new CelestialBody({ id: 'p', name: 'Theia', type: 'planet', color: '#fff', mass: Mp, volume: vol(3.4e6), position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } });
    const d = t.radius + p.radius;
    const vesc = Math.sqrt((2 * G * (Mt + Mp)) / d);
    const s = Math.SQRT1_2;
    const as = assessCollision(t, p, { x: d * s, y: d * s, z: 0 }, { x: -vesc, y: 0, z: 0 }, G);
    expect(as.impactParameter).toBeCloseTo(s, 9);
    expect(as.outcome).toBe('merger');
    // the same impact at 3 v_esc is grazing enough to be hit-and-run
    expect(assessCollision(t, p, { x: d * s, y: d * s, z: 0 }, { x: -3 * vesc, y: 0, z: 0 }, G).outcome).toBe('hit-and-run');
  });

  it('head-on, 10:1 mass ratio: merger, then erosion and disruption as the impact speed rises', () => {
    const t = new CelestialBody({ id: 't', name: 'T', type: 'planet', color: '#fff', mass: EARTH_MASS, volume: vol(R_EARTH), position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } });
    const p = new CelestialBody({ id: 'p', name: 'P', type: 'planet', color: '#fff', mass: 0.1 * EARTH_MASS, volume: vol(0.5 * R_EARTH), position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } });
    const d = t.radius + p.radius;
    const vesc = Math.sqrt((2 * G * 1.1 * EARTH_MASS) / d);
    const at = (k: number, b: number) =>
      assessCollision(t, p, { x: d * Math.sqrt(1 - b * b), y: d * b, z: 0 }, { x: -k * vesc, y: 0, z: 0 }, G);
    // Kokubo–Genda: head-on, Γ = 0.82, the projectile sticks up to ~4.9 v_esc
    expect(at(1, 0).criticalSpeed / vesc).toBeCloseTo(4.89, 1);
    expect(at(4, 0).outcome).toBe('merger');
    // beyond it LS12 apply: Q_R ≈ 0.9 Q*_RD leaves a remnant lighter than the target
    expect(at(5.2, 0).outcome).toBe('erosion');
    expect(at(5.7, 0).outcome).toBe('catastrophic-disruption');
    expect(at(12, 0).outcome).toBe('super-catastrophic-disruption');
    const lr = (k: number) => at(k, 0).largestRemnantMass;
    expect(lr(5.2)).toBeGreaterThan(lr(5.7));
    expect(lr(5.7)).toBeGreaterThan(lr(12));
  });

  it('oblique (b = 0.4): a narrow partial-accretion window between merging and erosion', () => {
    const t = new CelestialBody({ id: 't', name: 'T', type: 'planet', color: '#fff', mass: EARTH_MASS, volume: vol(R_EARTH), position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } });
    const p = new CelestialBody({ id: 'p', name: 'P', type: 'planet', color: '#fff', mass: 0.1 * EARTH_MASS, volume: vol(0.5 * R_EARTH), position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } });
    const d = t.radius + p.radius;
    const vesc = Math.sqrt((2 * G * 1.1 * EARTH_MASS) / d);
    const b = 0.4;
    const at = (k: number) => assessCollision(t, p, { x: d * Math.sqrt(1 - b * b), y: d * b, z: 0 }, { x: -k * vesc, y: 0, z: 0 }, G);
    expect(at(2).outcome).toBe('merger'); // below v_cr ≈ 2.12 v_esc
    const pa = at(2.2);
    expect(pa.outcome).toBe('partial-accretion');
    expect(pa.largestRemnantMass).toBeGreaterThan(EARTH_MASS); // the target grows…
    expect(pa.largestRemnantMass).toBeLessThan(1.1 * EARTH_MASS); // …but does not keep everything
    expect(at(3).outcome).toBe('erosion');
  });
});

describe('Merging needs a 17 % overlap of the cross-sections', () => {
  it('lens area: 0 when touching, the whole smaller disc when inside, exact for equal circles', () => {
    expect(MERGE_OVERLAP_FRACTION).toBe(0.17);
    expect(overlapArea(3, 2, 5)).toBe(0);
    expect(overlapArea(3, 2, 0.5)).toBeCloseTo(Math.PI * 4, 12);
    // equal circles: A = 2r²acos(x) − 2r²x√(1 − x²), x = d/(2r)
    const r = 10, d = 12, x = d / (2 * r);
    expect(overlapArea(r, r, d)).toBeCloseTo(2 * r * r * Math.acos(x) - 2 * r * r * x * Math.sqrt(1 - x * x), 9);
  });

  it('merge separation: overlap exactly 17 % of the smaller cross-section; 14.40 m for two 10 m bodies', () => {
    expect(mergeSeparation(10, 10)).toBeCloseTo(14.40428, 4);
    for (const [r1, r2] of [[10, 10], [1, 5], [6.4e6, 3.4e6], [7e8, 6.4e6]]) {
      const d = mergeSeparation(r1, r2);
      const rs = Math.min(r1, r2);
      expect(overlapArea(r1, r2, d) / (Math.PI * rs * rs)).toBeCloseTo(0.17, 9);
      expect(d).toBeLessThan(r1 + r2);
      expect(d).toBeGreaterThan(Math.abs(r1 - r2));
    }
  });

  it('head-on: bodies that only touch do not merge; they merge exactly at the 17 % separation', () => {
    // two Earths approaching slowly (no gravity in the way: G tiny), one step at a time
    const sim = new Simulation({ dt: 1, G: 1e-30 });
    sim.addBody(planet(EARTH_MASS, R_EARTH, { x: -R_EARTH - 100, y: 0, z: 0 }, { x: 50, y: 0, z: 0 }, { id: 'a' }));
    sim.addBody(planet(EARTH_MASS, R_EARTH, { x: R_EARTH + 100, y: 0, z: 0 }, { x: -50, y: 0, z: 0 }, { id: 'b' }));
    let mergedAtSep = -1;
    let sep = 0;
    sim.onMerge = () => (mergedAtSep = sep);
    let touched = false;
    while (sim.bodies.length > 1 && sim.time < 1e6) {
      const [a, b] = sim.bodies;
      sep = b.position.x - a.position.x;
      if (sep < 2 * R_EARTH) touched = true;
      sim.step();
    }
    expect(touched).toBe(true); // they overlapped without merging first…
    // …and merged within the step in which the separation crossed the threshold (100 m/s closing)
    const dStar = mergeSeparation(R_EARTH, R_EARTH);
    expect(mergedAtSep).toBeGreaterThan(dStar);
    expect(mergedAtSep - dStar).toBeLessThanOrEqual(100 + 1e-6);
  });

  it('a slow grazing contact whose overlap never reaches 17 % does not merge at once; a slightly deeper one does', () => {
    const run = (offset: number) => {
      // gravity off in the simulation so that the path is straight (and the grazing bodies never return)
      const sim = new Simulation({ dt: 1, G: 1e-30 });
      sim.addBody(planet(EARTH_MASS, R_EARTH, { x: -2.5e5 - R_EARTH, y: 0, z: 0 }, { x: 500, y: 0, z: 0 }));
      sim.addBody(planet(EARTH_MASS, R_EARTH, { x: 2.5e5 + R_EARTH, y: offset, z: 0 }, { x: -500, y: 0, z: 0 }));
      const grazes: FragmentationEvent[] = [];
      sim.onFragment = (e) => grazes.push(e);
      while (sim.time < 3e4 && sim.bodies.length > 1) sim.step();
      return { n: sim.bodies.length, grazes, sim };
    };
    const dStar = mergeSeparation(R_EARTH, R_EARTH);
    for (const off of [1.9 * R_EARTH, dStar * 1.01]) {
      // touches, but would overlap by < 17 %: a graze, no mass lost, the speed towards each other removed
      const r = run(off);
      expect(r.n).toBe(2);
      expect(r.grazes).toHaveLength(1);
      expect(r.grazes[0].graze).toBe(true);
      expect(r.grazes[0].assessment.model).toBe('leinhardt-stewart-2012');
      expect(r.sim.bodies.map((b) => b.mass)).toEqual([EARTH_MASS, EARTH_MASS]);
    }
    expect(run(dStar * 0.99).n).toBe(1);
  });

  it('graze-and-merge: with gravity, a slow grazing planet falls back and merges', () => {
    const sim = new Simulation({ dt: 5 });
    // a bound orbit (below the escape speed at 2×10⁷ m) aimed to graze: several grazes, then a merger
    sim.addBody(planet(EARTH_MASS, R_EARTH, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }));
    sim.addBody(planet(0.3 * EARTH_MASS, 0.67 * R_EARTH, { x: 2e7, y: 2.3 * R_EARTH, z: 0 }, { x: -6e3, y: 0, z: 0 }));
    const grazes: FragmentationEvent[] = [];
    sim.onFragment = (e) => grazes.push(e);
    const events = runAndCheck(sim, 1, 3e5, 1e8);
    expect(grazes.length).toBeGreaterThan(1);
    expect(grazes.every((g) => g.graze)).toBe(true);
    expect(events).toHaveLength(1);
  });

  it('a small body hitting a big one merges when 17 % of the small body\'s cross-section is covered', () => {
    const rs = 1e6, rl = 6e7;
    const d = mergeSeparation(rl, rs);
    expect(d).toBeGreaterThan(rl); // its centre is still outside the big body
    expect(overlapArea(rl, rs, d) / (Math.PI * rs * rs)).toBeCloseTo(0.17, 9);
  });

  it('high speed: collisions are still continuous (no tunnelling at 2000 km/s, ~15 diameters per step)', () => {
    for (const y of [0.5 * mergeSeparation(R_EARTH, R_EARTH), 1.95 * R_EARTH]) {
      const sim = new Simulation({ dt: 100 });
      sim.addBody(planet(EARTH_MASS, R_EARTH, { x: -3e7, y: 0, z: 0 }, { x: 1e6, y: 0, z: 0 }));
      sim.addBody(planet(EARTH_MASS, R_EARTH, { x: 3e7, y, z: 0 }, { x: -1e6, y: 0, z: 0 }));
      const events: FragmentationEvent[] = [];
      sim.onFragment = (e) => events.push(e);
      sim.step();
      expect(events).toHaveLength(1);
    }
  });
});
