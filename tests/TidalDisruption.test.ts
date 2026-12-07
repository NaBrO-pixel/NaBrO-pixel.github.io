import { describe, expect, it } from 'vitest';
import { CelestialBody, blackHoleVolume, type BodyDefinition } from '../src/objects/CelestialBody';
import { G, SUN_MASS, SUN_RADIUS } from '../src/physics/constants';
import { computeStatistics } from '../src/physics/Statistics';
import { Simulation } from '../src/physics/Simulation';
import { rocheLimit } from '../src/physics/Tidal';
import { TIDAL_PARCELS, disrupt, sliceCentroids, tidalDisruptionDistance, tidalEncounter, type TidalDisruptionEvent } from '../src/physics/TidalDisruption';
import { DEFAULT_SETTINGS } from '../src/settings';
import { parseSaveJSON } from '../src/storage/SaveManager';
import { restoreSimulation, snapshotSimulation } from '../src/storage/serialize';
import type { Vec3 } from '../src/physics/vector';

const SUN_VOLUME = (4 / 3) * Math.PI * SUN_RADIUS ** 3;
const mag = (v: Vec3) => Math.hypot(v.x, v.y, v.z);
const diff = (a: Vec3, b: Vec3) => mag({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });

function bh(M: number): BodyDefinition {
  return { id: 'bh', name: 'Black hole', type: 'blackhole', color: '#000000', mass: M, volume: blackHoleVolume(M), position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } };
}

/** A Sun-like star on a parabolic orbit about a mass M with periapsis q, started at distance r0 on the way in. */
function parabolicStar(M: number, q: number, r0: number, extra: Partial<BodyDefinition> = {}): BodyDefinition {
  // parabola r = 2q/(1 + cos ν): position and velocity at true anomaly −ν0
  const mu = G * (M + SUN_MASS);
  const nu = -Math.acos((2 * q) / r0 - 1);
  const p = 2 * q;
  const r = p / (1 + Math.cos(nu));
  const k = Math.sqrt(mu / p);
  return {
    id: 'star',
    name: 'Star',
    type: 'star',
    color: '#ffd27a',
    mass: SUN_MASS,
    volume: SUN_VOLUME,
    position: { x: r * Math.cos(nu), y: r * Math.sin(nu), z: 0 },
    velocity: { x: -k * Math.sin(nu), y: k * (1 + Math.cos(nu)), z: 0 },
    ...extra,
  };
}

function totals(sim: Simulation) {
  sim.ensureAccelerations();
  return computeStatistics(sim.bodies, G, sim.params.softening);
}

describe('Tidal disruption: criterion', () => {
  it('the disruption distance R(2M/m)^⅓ is where the tidal pull across the body equals its surface gravity, i.e. the rigid Roche limit', () => {
    const R = 1.7374e6, m = 7.342e22, M = 5.972e24, RE = 6.371e6;
    const d = tidalDisruptionDistance(R, m, M);
    expect((2 * G * M * R) / d ** 3).toBeCloseTo((G * m) / R ** 2, 10);
    const rho = (mass: number, r: number) => mass / ((4 / 3) * Math.PI * r ** 3);
    expect(d / rocheLimit(RE, rho(M, RE), rho(m, R)).rigid).toBeCloseTo(1, 12);
    // the Sun near a 10⁶ M☉ black hole: 1.26 × the usual tidal radius R(M/m)^⅓ ≈ 0.47 AU
    expect(tidalDisruptionDistance(SUN_RADIUS, SUN_MASS, 1e6 * SUN_MASS) / (SUN_RADIUS * 100)).toBeCloseTo(Math.cbrt(2), 10);
  });

  it('slices of the sphere: equal masses, symmetric about the centre, ordered, inside the body', () => {
    const x = sliceCentroids(TIDAL_PARCELS);
    expect(x).toHaveLength(TIDAL_PARCELS);
    expect(x.reduce((s, v) => s + v, 0)).toBeCloseTo(0, 12);
    for (let k = 0; k < x.length; k++) {
      expect(x[k]).toBeCloseTo(-x[x.length - 1 - k], 10);
      if (k > 0) expect(x[k]).toBeGreaterThan(x[k - 1]);
    }
    expect(x[0]).toBeGreaterThan(-1);
    // one slice: the centre; many slices: mean square → ⟨x²⟩ = 1/5 for a uniform sphere
    expect(sliceCentroids(1)[0]).toBeCloseTo(0, 12);
    const many = sliceCentroids(2000);
    expect(many.reduce((s, v) => s + v * v, 0) / many.length).toBeCloseTo(0.2, 3);
  });

  it('who is not disrupted: distant orbits, small strength-held bodies, bodies the perturber is lighter than, stars at very massive black holes', () => {
    const earth = new CelestialBody({ id: 'e', name: 'Earth', type: 'planet', color: '#fff', mass: 5.972e24, volume: 1.08321e21, position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } });
    const moon = (x: number, volume = 2.1958e19, mass = 7.342e22) =>
      new CelestialBody({ id: 'm', name: 'Moon', type: 'moon', color: '#fff', mass, volume, position: { x, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } });
    expect(tidalEncounter(moon(3.844e8), [earth, moon(3.844e8)])).toBeNull();
    const inside = moon(9e6);
    expect(tidalEncounter(inside, [earth, inside])?.perturber).toBe(earth);
    // a 500 m boulder inside the limit is held together by material strength
    const boulder = moon(9e6, (4 / 3) * Math.PI * 500 ** 3, 1e12);
    expect(tidalEncounter(boulder, [earth, boulder])).toBeNull();
    // the Earth is not torn apart by the lighter Moon
    expect(tidalEncounter(earth, [earth, inside])).toBeNull();
    // a Sun-like star near a 10⁹ M☉ black hole: the disruption distance lies inside the horizon, so it is swallowed whole
    const big = new CelestialBody(bh(1e9 * SUN_MASS));
    const star = new CelestialBody(parabolicStar(1e9 * SUN_MASS, 5 * big.radius, 2 * big.radius * 5));
    star.position = { x: 1.05 * big.radius, y: 0, z: 0 };
    expect(tidalDisruptionDistance(star.radius, star.mass, big.mass)).toBeLessThan(big.radius);
    expect(tidalEncounter(star, [big, star])).toBeNull();
  });
});

describe('Tidal disruption of a star by a black hole (frozen-in debris stream)', () => {
  const M = 1e6 * SUN_MASS;
  const rt = tidalDisruptionDistance(SUN_RADIUS, SUN_MASS, M);

  function run(extra: Partial<BodyDefinition> = {}) {
    const sim = new Simulation({ dt: 30, relativity: false, collisionMode: 'merge' });
    sim.addBody(bh(M));
    sim.addBody(parabolicStar(M, 0.5 * rt, 1.6 * rt, extra));
    const events: TidalDisruptionEvent[] = [];
    /** Parcel positions at the moment of disruption. */
    const at: Vec3[] = [];
    sim.onTidalDisruption = (e) => {
      events.push(e);
      // relative to the hole (which moves a little)
      const h = e.perturber.position;
      for (const p of e.parcels) at.push({ x: p.position.x - h.x, y: p.position.y - h.y, z: p.position.z - h.z });
    };
    let before = totals(sim);
    let after = before;
    for (let i = 0; i < 2000 && events.length === 0; i++) {
      before = totals(sim);
      sim.step();
      if (events.length) after = totals(sim);
    }
    return { sim, events, before, after, at };
  }

  it('is torn apart at the disruption distance into equal parcels on the line to the hole', () => {
    const { sim, events, at } = run();
    expect(events).toHaveLength(1);
    const e = events[0];
    expect(e.distance).toBeLessThanOrEqual(e.limit);
    expect(e.distance).toBeGreaterThan(0.97 * e.limit); // caught on the way in, not later
    expect(e.parcels).toHaveLength(TIDAL_PARCELS);
    expect(sim.bodies).toHaveLength(1 + TIDAL_PARCELS);
    expect(sim.getBody('star')).toBeUndefined();
    e.parcels.forEach((p, k) => {
      expect(p.mass).toBeCloseTo(SUN_MASS / TIDAL_PARCELS, -20);
      expect(p.density).toBeCloseTo(SUN_MASS / SUN_VOLUME, 6); // same material
      expect(p.stream).toBe(e.parcels[0].stream);
      // along the line from the hole through the star's centre
      const r = at[k], n = e.record.normal;
      const along = r.x * n.x + r.y * n.y + r.z * n.z;
      expect(diff(r, { x: n.x * along, y: n.y * along, z: n.z * along }) / mag(r)).toBeLessThan(1e-12);
    });
    // the debris spans the star (centroids of the outer slices, at ±0.83 R for 16 slices)
    const ds = at.map((p) => mag(p));
    expect((Math.max(...ds) - Math.min(...ds)) / SUN_RADIUS).toBeCloseTo(2 * sliceCentroids(TIDAL_PARCELS).at(-1)!, 6);
  });

  it('conserves mass, momentum, centre of mass, angular momentum and energy exactly at the disruption', () => {
    const { events, before, after } = run();
    expect(events).toHaveLength(1);
    const e = events[0];
    // the disruption itself (same instant): diagnostics record
    expect(diff(e.record.after.momentum, e.record.before.momentum) / mag(e.record.before.momentum)).toBeLessThan(1e-14);
    expect(diff(e.record.after.angularMomentum, e.record.before.angularMomentum) / mag(e.record.before.angularMomentum)).toBeLessThan(1e-14);
    expect(Math.abs(e.record.after.kineticEnergy / e.record.before.kineticEnergy - 1)).toBeLessThan(1e-14); // non-rotating star
    // across the whole step: the system totals
    expect(after.totalMass).toBe(before.totalMass);
    expect(diff(after.momentum, before.momentum) / before.momentumScale).toBeLessThan(1e-12);
    expect(diff(after.angularMomentum, before.angularMomentum) / mag(before.angularMomentum)).toBeLessThan(1e-9);
    // parcels of the stream do not attract each other, and the star's own binding energy was never counted:
    // the mechanical energy is continuous through the disruption up to the tidal term −GM Σ m d²/r³ (≈ 10⁻⁵ of
    // the kinetic energy here; a parabolic orbit has E ≈ 0, so compare with KE) and the Verlet error of the step
    expect(Math.abs(after.mechanicalEnergy - before.mechanicalEnergy) / before.kineticEnergy).toBeLessThan(3e-5);
  });

  it('spreads the debris in energy by ±GMR/d²: about half is bound and falls back, half escapes', () => {
    const { events } = run();
    const e = events[0];
    const x = sliceCentroids(TIDAL_PARCELS);
    const expected = (G * M * SUN_RADIUS * (x.at(-1)! - x[0])) / e.distance ** 2;
    expect(e.energySpread / expected).toBeGreaterThan(0.95);
    expect(e.energySpread / expected).toBeLessThan(1.05);
    expect(e.boundFraction).toBeGreaterThan(0.4);
    expect(e.boundFraction).toBeLessThan(0.6);
  });

  it('afterwards each parcel moves ballistically: no mutual gravity, no collisions between parcels, no second disruption', () => {
    const { sim, events } = run();
    const stream = events[0].parcels[0].stream!;
    let merges = 0, more = 0;
    sim.onMerge = (m) => {
      if (m.removed.every((b) => b.stream === stream)) merges++;
    };
    sim.onTidalDisruption = () => more++;
    const t0 = totals(sim), e0 = t0.mechanicalEnergy;
    for (let i = 0; i < 4000; i++) sim.step();
    expect(merges).toBe(0);
    expect(more).toBe(0);
    // energy still conserved while the stream spreads (Verlet error only)
    expect(Math.abs(totals(sim).mechanicalEnergy - e0) / t0.kineticEnergy).toBeLessThan(1e-4);
    const hole = sim.getBody('bh')!;
    // the stream stretches along the orbit (its length grows well beyond the star's diameter)
    const parcels = sim.bodies.filter((b) => b.stream === stream);
    const spread = Math.max(...parcels.map((p) => diff(p.position, hole.position))) - Math.min(...parcels.map((p) => diff(p.position, hole.position)));
    expect(spread).toBeGreaterThan(20 * SUN_RADIUS);
  });

  it('a spinning star: its spin angular momentum is kept (in the parcels’ motion and spins)', () => {
    const w = { x: 0, y: 0, z: (2 * Math.PI) / (25 * 86400) };
    const { events } = run({ angularVelocity: w });
    const e = events[0];
    expect(diff(e.record.after.angularMomentum, e.record.before.angularMomentum) / mag(e.record.before.angularMomentum)).toBeLessThan(1e-13);
    // the parcels rotate with the star about its centre (velocity ω × d)
    const c = e.parcels.reduce((s, p) => ({ x: s.x + p.velocity.x, y: s.y + p.velocity.y, z: s.z + p.velocity.z }), { x: 0, y: 0, z: 0 });
    expect(diff({ x: c.x / TIDAL_PARCELS, y: c.y / TIDAL_PARCELS, z: c.z / TIDAL_PARCELS }, e.body.velocity) / mag(e.body.velocity)).toBeLessThan(1e-14);
  });

  it('a star diving straight in reaches the horizon intact (no time to come apart) and is swallowed', () => {
    const sim = new Simulation({ dt: 10, relativity: true });
    sim.addBody(bh(M));
    // radial infall from 0.9 r_t at the free-fall speed: contact comes within the star’s dynamical time
    const r0 = 0.5 * rt;
    sim.addBody({ ...parabolicStar(M, 0, r0), position: { x: r0, y: 0, z: 0 }, velocity: { x: -Math.sqrt((2 * G * M) / r0), y: 0, z: 0 } });
    let disrupted = 0, swallowed = 0;
    sim.onTidalDisruption = () => disrupted++;
    sim.onMerge = () => swallowed++;
    for (let i = 0; i < 20000 && sim.bodies.length > 1; i++) sim.step();
    expect(disrupted).toBe(0);
    expect(swallowed).toBe(1);
  });

  it('can be switched off', () => {
    const sim = new Simulation({ dt: 30, collisionMode: 'merge', tidalDisruption: false });
    sim.addBody(bh(M));
    sim.addBody(parabolicStar(M, 0.5 * rt, 1.6 * rt));
    for (let i = 0; i < 3000; i++) sim.step();
    expect(sim.getBody('star')).toBeDefined();
  });

  it('the stream survives save/load and trajectory prediction (it stays one stream)', () => {
    const { sim } = run();
    const data = parseSaveJSON(JSON.stringify(snapshotSimulation(sim, { ...DEFAULT_SETTINGS }, 'tde')));
    const copy = new Simulation();
    restoreSimulation(copy, data);
    const streams = new Set(copy.bodies.filter((b) => b.stream).map((b) => b.stream));
    expect(streams.size).toBe(1);
    expect(copy.bodies.filter((b) => b.stream)).toHaveLength(TIDAL_PARCELS);
    expect(copy.params.tidalDisruption).toBe(true);
  });
});

describe('Tidal disruption of a moon that strays inside its planet’s limit', () => {
  it('a Moon-like body on an eccentric orbit dipping inside the limit is torn apart; most debris stays in orbit', () => {
    const sim = new Simulation({ dt: 30, collisionMode: 'merge' });
    sim.addBody({ id: 'earth', name: 'Earth', type: 'planet', color: '#4f8fe6', mass: 5.972e24, volume: 1.08321e21, position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } });
    const limit = tidalDisruptionDistance(1.7374e6, 7.342e22, 5.972e24);
    // periapsis at 0.9 × the disruption distance (above the Earth's surface), apoapsis 60 000 km
    const q = 0.9 * limit, Q = 6e7, a = (q + Q) / 2, mu = G * (5.972e24 + 7.342e22);
    const vq = Math.sqrt(mu * (2 / Q - 1 / a));
    sim.addBody({ id: 'moon', name: 'Moon', type: 'moon', color: '#ccc', mass: 7.342e22, volume: 2.1958e19, position: { x: Q, y: 0, z: 0 }, velocity: { x: 0, y: vq, z: 0 } });
    const events: TidalDisruptionEvent[] = [];
    sim.onTidalDisruption = (e) => events.push(e);
    for (let i = 0; i < 20000 && events.length === 0; i++) sim.step();
    expect(events).toHaveLength(1);
    expect(events[0].perturber.name).toBe('Earth');
    // the energy spread ±GMR/d² (1.6 × 10⁷ J/kg) exceeds the orbit's binding (6 × 10⁶ J/kg): the outermost slice escapes
    expect(events[0].boundFraction).toBeCloseTo(15 / 16, 12);
  });

  it('disrupt() also works on its own, conserving the totals with the perturber', () => {
    const earth = new CelestialBody({ id: 'e', name: 'Earth', type: 'planet', color: '#fff', mass: 5.972e24, volume: 1.08321e21, position: { x: 0, y: 0, z: 0 }, velocity: { x: 10, y: 0, z: 0 } });
    const moon = new CelestialBody({ id: 'm', name: 'Moon', type: 'moon', color: '#fff', mass: 7.342e22, volume: 2.1958e19, position: { x: 8e6, y: 3e6, z: 1e6 }, velocity: { x: -200, y: 7000, z: 300 }, angularVelocity: { x: 1e-4, y: 2e-5, z: 3e-4 } });
    const enc = tidalEncounter(moon, [earth, moon])!;
    expect(enc).not.toBeNull();
    let k = 0;
    const e = disrupt(enc, G, () => `p${k++}`);
    const tot = (bs: CelestialBody[]) => computeStatistics(bs, G, 0);
    const s0 = tot([earth, moon]), s1 = tot([earth, ...e.parcels]);
    expect(Math.abs(s1.totalMass / s0.totalMass - 1)).toBeLessThan(1e-14);
    expect(diff(s1.centerOfMass, s0.centerOfMass)).toBeLessThan(1e-6);
    expect(diff(s1.momentum, s0.momentum) / s0.momentumScale).toBeLessThan(1e-14);
    expect(diff(s1.angularMomentum, s0.angularMomentum) / mag(s0.angularMomentum)).toBeLessThan(1e-13);
    // energy: unchanged except for (a) the parcels' potential in the Earth's field, which for a line of masses
    // differs from a sphere's by the tidal term −GM Σ m d²/r³ (to leading order), and (b) the part of the
    // Moon's rotation the parcels carry as motion, ½ Σ m |ω × d|², which the kinetic energy (translational
    // only: rotational energy is not in the totals) now includes
    const rv = { x: moon.position.x - earth.position.x, y: moon.position.y - earth.position.y, z: moon.position.z - earth.position.z };
    const r = mag(rv);
    const d2 = e.parcels.reduce((acc, p) => acc + p.mass * diff(p.position, moon.position) ** 2, 0);
    const tidal = (-G * earth.mass * d2) / r ** 3;
    const rot = (bs: CelestialBody[], self: (b: CelestialBody) => number) => bs.reduce((acc, b) => acc + self(b), 0);
    const wd = (p: CelestialBody) => {
      const d = { x: p.position.x - moon.position.x, y: p.position.y - moon.position.y, z: p.position.z - moon.position.z }, w = moon.angularVelocity;
      return 0.5 * p.mass * mag({ x: w.y * d.z - w.z * d.y, y: w.z * d.x - w.x * d.z, z: w.x * d.y - w.y * d.x }) ** 2;
    };
    const dRot = rot(e.parcels, wd);
    const dE = s1.mechanicalEnergy - s0.mechanicalEnergy;
    expect(Math.abs(dE - tidal - dRot) / Math.abs(tidal)).toBeLessThan(0.02);
  });
});

describe('Tidal disruption event example', () => {
  it('the star is torn apart near the hole (relativity on): half the debris bound, half escaping', async () => {
    const { EXAMPLES } = await import('../src/storage/examples');
    const data = EXAMPLES.find((x) => x.name === 'Tidal disruption event')!.build();
    expect(data.settings.relativity).toBe(true);
    expect(data.settings.tidalDisruption).toBe(true);
    const sim = new Simulation();
    restoreSimulation(sim, data);
    const events: TidalDisruptionEvent[] = [];
    sim.onTidalDisruption = (e) => events.push(e);
    for (let i = 0; i < (2 * 86400) / sim.params.dt; i++) expect(sim.step()).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0].body.name).toBe('Sun-like star');
    expect(events[0].boundFraction).toBeGreaterThanOrEqual(0.4);
    expect(events[0].boundFraction).toBeLessThanOrEqual(0.6);
    expect(sim.bodies).toHaveLength(1 + TIDAL_PARCELS);
  });
});
