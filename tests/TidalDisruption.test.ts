import { describe, expect, it } from 'vitest';
import { CelestialBody, blackHoleVolume, type BodyDefinition } from '../src/objects/CelestialBody';
import { G, SUN_MASS, SUN_RADIUS } from '../src/physics/constants';
import { computeStatistics } from '../src/physics/Statistics';
import { Simulation } from '../src/physics/Simulation';
import { rocheLimit } from '../src/physics/Tidal';
import {
  FIT_GAMMA_4_3,
  FIT_GAMMA_5_3,
  TIDAL_PARCELS,
  betaFullOf,
  betaMinOf,
  disrupt,
  eddingtonRate,
  fitFraction,
  sliceCentroids,
  sliceCentroidsBetween,
  strippedFraction,
  structureWeight,
  tidalEncounter,
  tidalPrediction,
  tidalRadius,
  type TidalDisruptionEvent,
} from '../src/physics/TidalDisruption';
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

describe('Tidal disruption: criterion and mass-loss fits', () => {
  it('the tidal radius r_t = R(M/m)^⅓ is 2^-⅓ of the rigid Roche limit; for the Sun at a 10⁶ M☉ hole it is 100 R☉', () => {
    const R = 1.7374e6, m = 7.342e22, M = 5.972e24, RE = 6.371e6;
    const rt = tidalRadius(R, m, M);
    expect((G * M * R) / rt ** 3).toBeCloseTo((G * m) / R ** 2, 10);
    const rho = (mass: number, r: number) => mass / ((4 / 3) * Math.PI * r ** 3);
    expect(rocheLimit(RE, rho(M, RE), rho(m, R)).rigid / rt).toBeCloseTo(Math.cbrt(2), 12);
    expect(tidalRadius(SUN_RADIUS, SUN_MASS, 1e6 * SUN_MASS) / SUN_RADIUS).toBeCloseTo(100, 8);
  });

  it('the Guillochon & Ramirez-Ruiz (2013) fits: nothing below β_min, partial in between, complete from β_full, nearly continuous at both ends', () => {
    for (const fit of [FIT_GAMMA_5_3, FIT_GAMMA_4_3]) {
      expect(fitFraction(fit, 0.99 * fit.betaMin)).toBe(0);
      expect(fitFraction(fit, fit.betaMin)).toBeLessThan(1e-3);
      expect(fitFraction(fit, 0.999 * fit.betaFull)).toBeGreaterThan(0.95);
      expect(fitFraction(fit, fit.betaFull)).toBe(1);
      // monotonic in between
      let last = 0;
      for (let k = 0; k <= 100; k++) {
        const f = fitFraction(fit, fit.betaMin + ((fit.betaFull - fit.betaMin) * k) / 100);
        expect(f).toBeGreaterThanOrEqual(last - 1e-12);
        last = f;
      }
    }
    // values from the fits (as in MOSFiT)
    expect(fitFraction(FIT_GAMMA_5_3, 0.7)).toBeCloseTo(0.244, 2);
    expect(fitFraction(FIT_GAMMA_4_3, 1)).toBeCloseTo(0.081, 2);
    // a centrally concentrated (γ = 4/3) star is harder to strip than a γ = 5/3 body at the same β
    expect(fitFraction(FIT_GAMMA_4_3, 0.85)).toBeLessThan(fitFraction(FIT_GAMMA_5_3, 0.85));
  });

  it('stellar structure: γ = 5/3 for low-mass stars, planets and moons, γ = 4/3 above 1 M☉, blended in between', () => {
    expect(structureWeight({ type: 'star', mass: 0.2 * SUN_MASS })).toBe(0);
    expect(structureWeight({ type: 'star', mass: SUN_MASS })).toBe(1);
    expect(structureWeight({ type: 'star', mass: 5 * SUN_MASS })).toBe(1);
    expect(structureWeight({ type: 'star', mass: 0.65 * SUN_MASS })).toBeCloseTo(0.5, 12);
    expect(structureWeight({ type: 'moon', mass: 7e22 })).toBe(0);
    expect(structureWeight({ type: 'planet', mass: 2e27 })).toBe(0);
    const half = { type: 'star', mass: 0.65 * SUN_MASS };
    expect(strippedFraction(half, 1.2)).toBeCloseTo(0.5 * fitFraction(FIT_GAMMA_5_3, 1.2) + 0.5 * fitFraction(FIT_GAMMA_4_3, 1.2), 12);
    expect(betaFullOf({ type: 'moon', mass: 7e22 })).toBe(0.9);
    expect(betaFullOf({ type: 'star', mass: SUN_MASS })).toBe(1.85);
    expect(betaMinOf({ type: 'star', mass: SUN_MASS })).toBe(0.6);
    // losses below 1 % are not resolved
    expect(strippedFraction({ type: 'moon', mass: 1 }, 0.55)).toBe(0);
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
    // the outer caps: the near cap mirrors the far one
    const near = sliceCentroidsBetween(0, 0.1, 2), far = sliceCentroidsBetween(0.9, 1, 2);
    expect(near[0]).toBeCloseTo(-far[1], 10);
    expect(near[1]).toBeLessThan(-0.5);
  });

  it('who is not disrupted: distant orbits, small strength-held bodies, bodies the perturber is lighter than, stars at very massive black holes', () => {
    const earth = new CelestialBody({ id: 'e', name: 'Earth', type: 'planet', color: '#fff', mass: 5.972e24, volume: 1.08321e21, position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } });
    const moon = (x: number, volume = 2.1958e19, mass = 7.342e22) =>
      new CelestialBody({ id: 'm', name: 'Moon', type: 'moon', color: '#fff', mass, volume, position: { x, y: 0, z: 0 }, velocity: { x: 0, y: Math.sqrt((G * 5.972e24) / x), z: 0 } });
    expect(tidalEncounter(moon(3.844e8), [earth, moon(3.844e8)])).toBeNull();
    // a circular orbit at 9000 km: β ≈ 0.84, stripped (at "periapsis", i.e. now)
    const inside = moon(9e6);
    const enc = tidalEncounter(inside, [earth, inside]);
    expect(enc?.perturber).toBe(earth);
    expect(enc!.beta).toBeCloseTo(tidalRadius(inside.radius, inside.mass, earth.mass) / enc!.periapsis, 12);
    expect(enc!.beta).toBeCloseTo(tidalRadius(inside.radius, inside.mass, earth.mass) / 9e6, 1);
    expect(enc!.fraction).toBeGreaterThan(0.3);
    expect(enc!.fraction).toBeLessThan(1);
    // a 500 m boulder there is held together by material strength
    const boulder = moon(9e6, (4 / 3) * Math.PI * 500 ** 3, 1e12);
    expect(tidalEncounter(boulder, [earth, boulder])).toBeNull();
    // the Earth is not torn apart by the lighter Moon
    expect(tidalEncounter(earth, [earth, inside])).toBeNull();
    // a Sun-like star near a 10⁹ M☉ black hole: the tidal radius lies inside the horizon, so it is swallowed whole
    const big = new CelestialBody(bh(1e9 * SUN_MASS));
    const star = new CelestialBody(parabolicStar(1e9 * SUN_MASS, 5 * big.radius, 2 * big.radius * 5));
    star.position = { x: 1.05 * big.radius, y: 0, z: 0 };
    expect(tidalRadius(star.radius, star.mass, big.mass)).toBeLessThan(big.radius);
    expect(tidalEncounter(star, [big, star])).toBeNull();
  });
});

describe('Tidal disruption of a star by a black hole (frozen-in debris stream)', () => {
  const M = 1e6 * SUN_MASS;
  // β = r_t/q = 2: beyond β_full = 1.85 for a γ = 4/3 Sun-like star, so the whole star is torn apart
  const rt = tidalRadius(SUN_RADIUS, SUN_MASS, M);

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

  it('is torn apart completely at the tidal radius (β ≥ 1) into equal parcels on the line to the hole', () => {
    const { sim, events, at } = run();
    expect(events).toHaveLength(1);
    const e = events[0];
    expect(e.beta).toBeCloseTo(2, 2);
    expect(e.fraction).toBe(1);
    expect(e.remnant).toBeNull();
    expect(e.distance).toBeLessThanOrEqual(e.tidalRadius);
    expect(e.distance).toBeGreaterThan(0.95 * e.tidalRadius); // caught on the way in, not later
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

  it('flare estimates: the most bound debris returns after ~40 days and falls back at ~3 M☉/yr, ~100 × Eddington', () => {
    const { events } = run();
    const e = events[0];
    const day = 86400, yr = 3.15576e7;
    // t_min = 2πGM/(2ΔE)^{3/2} with ΔE = GMR/r_t² for a parabolic orbit: 41 days for the Sun at 10⁶ M☉
    expect(e.fallbackTime / day).toBeGreaterThan(36);
    expect(e.fallbackTime / day).toBeLessThan(46);
    // a flat distribution of mass in energy: Ṁ_peak = M/(3 t_min)
    expect((e.peakFallbackRate * yr) / SUN_MASS).toBeGreaterThan(2.4);
    expect((e.peakFallbackRate * yr) / SUN_MASS).toBeLessThan(3.6);
    // Eddington rate (η = 0.1) of a 10⁶ M☉ hole is about 0.022 M☉/yr
    expect((eddingtonRate(M) * yr) / SUN_MASS).toBeCloseTo(0.022, 2);
    expect(e.eddingtonRatio!).toBeGreaterThan(100);
    expect(e.eddingtonRatio!).toBeLessThan(170);
    expect(e.record.tidal?.fallbackTime).toBe(e.fallbackTime);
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

describe('Partial tidal disruption: a moon whose orbit dips inside its planet’s tidal radius', () => {
  const EARTH = { mass: 5.972e24, volume: 1.08321e21 };
  const MOON = { mass: 7.342e22, volume: 2.1958e19, radius: 1.7374e6 };

  /** The Moon on an eccentric orbit with periapsis r_t/β and apoapsis 60 000 km, started at apoapsis. */
  function moonSim(beta: number, density = MOON.mass / MOON.volume) {
    const volume = MOON.mass / density, r = Math.cbrt((3 * volume) / (4 * Math.PI));
    const rt = tidalRadius(r, MOON.mass, EARTH.mass);
    const sim = new Simulation({ dt: 30, collisionMode: 'merge' });
    sim.addBody({ id: 'earth', name: 'Earth', type: 'planet', color: '#4f8fe6', ...EARTH, position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } });
    const q = rt / beta, Q = 6e7, a = (q + Q) / 2, mu = G * (EARTH.mass + MOON.mass);
    const vq = Math.sqrt(mu * (2 / Q - 1 / a));
    sim.addBody({ id: 'moon', name: 'Moon', type: 'moon', color: '#cccccc', mass: MOON.mass, volume, position: { x: Q, y: 0, z: 0 }, velocity: { x: 0, y: vq, z: 0 } });
    const events: TidalDisruptionEvent[] = [];
    sim.onTidalDisruption = (e) => events.push(e);
    return { sim, events, q };
  }

  it('at β = 0.75 the Moon loses its outer layers at periapsis; the core survives with the rest of the mass', () => {
    const { sim, events, q } = moonSim(0.75);
    let before = totals(sim);
    for (let i = 0; i < 20000 && events.length === 0; i++) {
      before = totals(sim);
      sim.step();
    }
    expect(events).toHaveLength(1);
    const e = events[0];
    expect(e.perturber.name).toBe('Earth');
    expect(e.beta).toBeCloseTo(0.75, 2);
    // stripped at periapsis (β < 1: the star is not torn before its closest approach)
    expect(Math.abs(e.distance - q) / q).toBeLessThan(0.01);
    const f = strippedFraction({ type: 'moon', mass: MOON.mass }, e.beta);
    expect(e.fraction).toBeCloseTo(f, 12);
    expect(f).toBeGreaterThan(0.3);
    expect(f).toBeLessThan(0.45);
    // the core: the same body, lighter, smaller, same density, flagged as a remnant of its own stream
    const core = sim.getBody('moon')!;
    expect(e.remnant).toBe(core);
    expect(core.remnant).toBe(true);
    expect(core.stream).toBe(e.parcels[0].stream);
    expect(core.mass / MOON.mass).toBeCloseTo(1 - f, 12);
    expect(core.mass / core.volume).toBeCloseTo(MOON.mass / MOON.volume, 6);
    // two equal caps of debris, near and far side
    expect(e.parcels).toHaveLength(2 * Math.round(8 * f));
    for (const p of e.parcels) expect(p.mass).toBeCloseTo((f * MOON.mass) / e.parcels.length, -10);
    // exact conservation at the event
    const r = e.record;
    expect(diff(r.after.momentum, r.before.momentum) / mag(r.before.momentum)).toBeLessThan(1e-14);
    expect(diff(r.after.angularMomentum, r.before.angularMomentum) / mag(r.before.angularMomentum)).toBeLessThan(1e-13);
    const after = totals(sim);
    expect(Math.abs(after.totalMass / before.totalMass - 1)).toBeLessThan(1e-15);
    // the centre of mass of the Moon's material stays at the core (the two caps balance)
    const all = [core, ...e.parcels];
    const cm = all.reduce((acc, x) => ({ x: acc.x + x.mass * x.position.x, y: acc.y + x.mass * x.position.y, z: acc.z + x.mass * x.position.z }), { x: 0, y: 0, z: 0 });
    expect(diff({ x: cm.x / MOON.mass, y: cm.y / MOON.mass, z: cm.z / MOON.mass }, core.position) / MOON.radius).toBeLessThan(1e-9);
    // the stripped debris is on orbits about the Earth: most of it stays bound
    expect(e.boundFraction).toBeGreaterThan(0.5);
  });

  it('the surviving core is stripped once per passage: again on the next periapsis, not twice on the same one', () => {
    const { sim, events } = moonSim(0.75);
    // two orbits: period ≈ 18 h
    for (let i = 0; i < 6000 && events.length < 2; i++) sim.step();
    expect(events).toHaveLength(2);
    const [a, b] = events;
    expect(b.body).toBe(a.body);
    expect(b.record.time).toBeGreaterThan(a.record.time);
    // same density, so the same r_t and β, and the same fraction of what is left
    expect(b.beta).toBeCloseTo(a.beta, 2);
    expect(b.initialMass / MOON.mass).toBeCloseTo(1 - a.fraction, 12);
    expect(sim.getBody('moon')!.mass / MOON.mass).toBeCloseTo((1 - a.fraction) * (1 - b.fraction), 10);
    // a new stream for the second passage
    expect(b.parcels[0].stream).not.toBe(a.parcels[0].stream);
  });

  it('at β = 1.05 the Moon would hit the Earth before reaching its tidal radius (r_t is less than 1.2 Earth radii)', () => {
    const { sim, events } = moonSim(1.05);
    let hit = 0;
    sim.onCollision = () => hit++;
    for (let i = 0; i < 20000 && hit === 0; i++) sim.step();
    expect(hit).toBeGreaterThan(0);
    expect(events).toHaveLength(0);
  });

  it('an icy moon (1000 kg/m³, larger r_t) at β = 1.05 (γ = 5/3, β_full = 0.9) is torn apart completely', () => {
    const { sim, events } = moonSim(1.05, 1000);
    for (let i = 0; i < 20000 && events.length === 0; i++) sim.step();
    expect(events).toHaveLength(1);
    expect(events[0].fraction).toBe(1);
    expect(events[0].remnant).toBeNull();
    expect(sim.getBody('moon')).toBeUndefined();
    expect(events[0].parcels).toHaveLength(TIDAL_PARCELS);
    expect(events[0].boundFraction).toBeGreaterThan(0.5);
  });

  it('the remnant flag survives save/load', () => {
    const { sim, events } = moonSim(0.75);
    for (let i = 0; i < 20000 && events.length === 0; i++) sim.step();
    const data = parseSaveJSON(JSON.stringify(snapshotSimulation(sim, { ...DEFAULT_SETTINGS }, 'moon')));
    const copy = new Simulation();
    restoreSimulation(copy, data);
    const core = copy.getBody('moon')!;
    expect(core.remnant).toBe(true);
    expect(core.stream).toBe(events[0].parcels[0].stream);
    expect(copy.bodies.filter((x) => x.stream === core.stream && !x.remnant)).toHaveLength(events[0].parcels.length);
  });

  it('disrupt() also works on its own, conserving the totals with the perturber', () => {
    const earth = new CelestialBody({ id: 'e', name: 'Earth', type: 'planet', color: '#fff', mass: 5.972e24, volume: 1.08321e21, position: { x: 0, y: 0, z: 0 }, velocity: { x: 10, y: 0, z: 0 } });
    const moon = new CelestialBody({ id: 'm', name: 'Moon', type: 'moon', color: '#fff', mass: 7.342e22, volume: 2.1958e19, position: { x: 8e6, y: 3e6, z: 1e6 }, velocity: { x: -200, y: 7000, z: 300 }, angularVelocity: { x: 1e-4, y: 2e-5, z: 3e-4 } });
    // a complete disruption, whatever its orbit
    const enc = { ...tidalPrediction(moon, earth), body: moon, perturber: earth, fraction: 1 };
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
    expect(events[0].fraction).toBe(1);
    expect(events[0].beta).toBeCloseTo(2, 1);
    expect(events[0].boundFraction).toBeGreaterThanOrEqual(0.4);
    expect(events[0].boundFraction).toBeLessThanOrEqual(0.6);
    expect(sim.bodies).toHaveLength(1 + TIDAL_PARCELS);
  });

  it('repeating partial disruption: stripped at each periapsis, more each time as the core gets lighter, destroyed on the third pass', async () => {
    const { EXAMPLES } = await import('../src/storage/examples');
    const data = EXAMPLES.find((x) => x.name === 'Repeating partial tidal disruption')!.build();
    const sim = new Simulation();
    restoreSimulation(sim, data);
    const events: TidalDisruptionEvent[] = [];
    sim.onTidalDisruption = (e) => events.push(e);
    for (let i = 0; i < (4 * 86400) / sim.params.dt; i++) expect(sim.step()).toBe(true);
    expect(events).toHaveLength(3);
    let m = SUN_MASS;
    for (const e of events) {
      expect(e.body.name).toBe('Sun-like star');
      expect(e.beta).toBeGreaterThan(1.25);
      expect(e.beta).toBeLessThan(1.4);
      expect(e.initialMass / m).toBeCloseTo(1, 10);
      // the fraction the fits give for the core's present mass
      expect(e.fraction).toBeCloseTo(strippedFraction({ type: 'star', mass: m }, e.beta), 12);
      // a tight bound orbit: all the debris stays bound
      expect(e.boundFraction).toBeCloseTo(1, 12);
      m *= 1 - e.fraction;
    }
    expect(events[0].fraction).toBeGreaterThan(0.25);
    expect(events[0].fraction).toBeLessThan(0.4);
    expect(events[1].fraction).toBeGreaterThan(events[0].fraction);
    expect(events[2].fraction).toBe(1);
    expect(sim.bodies.find((b) => b.name === 'Sun-like star')).toBeUndefined();
    expect(sim.bodies.filter((b) => b.stream)).toHaveLength(events.reduce((n, e) => n + e.parcels.length, 0));
  });
});
