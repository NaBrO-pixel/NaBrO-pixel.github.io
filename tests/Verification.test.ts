/**
 * Scientific verification scenarios A–J. Tolerances follow from the integration method and timestep
 * used in each test (second-order Verlet: errors ∝ (Δt/T)²), not from what happens to pass.
 */
import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/physics/Simulation';
import { computeStatistics } from '../src/physics/Statistics';
import { computeAccelerations } from '../src/physics/GravityEngine';
import { AU, DAY, EARTH_MASS, EARTH_RADIUS, G, SUN_LUMINOSITY, SUN_MASS, SUN_RADIUS, SUN_TEMPERATURE, YEAR } from '../src/physics/constants';
import { elementsToState, stateToElements } from '../src/physics/OrbitalMechanics';
import { equilibriumTemperature, escapeVelocity, effectiveTemperature, flux, mainSequenceLuminosity, surfaceGravity } from '../src/physics/BodyProperties';
import { volumeFromRadius, type BodyDefinition } from '../src/objects/CelestialBody';
import type { CollisionRecord } from '../src/physics/CollisionSystem';
import { def } from './helpers';

type V = { x: number; y: number; z: number };
const SUN_V = volumeFromRadius(SUN_RADIUS);
const EARTH_V = volumeFromRadius(EARTH_RADIUS);
const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const len = (a: V) => Math.hypot(a.x, a.y, a.z);

/** Two bodies on a relative orbit with the given state, placed in their centre-of-mass frame. */
function pair(m1: number, v1: number, m2: number, v2: number, r: V, v: V, extra: Partial<BodyDefinition>[] = [{}, {}]): BodyDefinition[] {
  const M = m1 + m2;
  return [
    def(m1, { x: (-m2 / M) * r.x, y: (-m2 / M) * r.y, z: (-m2 / M) * r.z }, { x: (-m2 / M) * v.x, y: (-m2 / M) * v.y, z: (-m2 / M) * v.z }, v1, { id: 'a', ...extra[0] }),
    def(m2, { x: (m1 / M) * r.x, y: (m1 / M) * r.y, z: (m1 / M) * r.z }, { x: (m1 / M) * v.x, y: (m1 / M) * v.y, z: (m1 / M) * v.z }, v2, { id: 'b', ...extra[1] }),
  ];
}

function sim(defs: BodyDefinition[], params: ConstructorParameters<typeof Simulation>[0] = {}): Simulation {
  const s = new Simulation(params);
  for (const d of defs) s.addBody(d);
  return s;
}

const stats = (s: Simulation) => computeStatistics(s.bodies, s.params.G, s.params.softening);

describe('A: two-body circular orbit', () => {
  it('a planet started on a circular orbit stays circular for 10 years (Δt = 1 h)', () => {
    const mu = G * (SUN_MASS + EARTH_MASS);
    const s = sim(pair(SUN_MASS, SUN_V, EARTH_MASS, EARTH_V, { x: AU, y: 0, z: 0 }, { x: 0, y: Math.sqrt(mu / AU), z: 0 }), { dt: 3600 });
    let maxDev = 0, maxE = 0;
    for (let i = 0; i < 10 * 8766; i++) {
      s.step();
      if (i % 50 === 0) {
        const [a, b] = s.bodies;
        maxDev = Math.max(maxDev, Math.abs(len(sub(b.position, a.position)) / AU - 1));
        maxE = Math.max(maxE, stateToElements(mu, sub(b.position, a.position), sub(b.velocity, a.velocity)).e);
      }
    }
    // Verlet's radius error for a circular orbit is of order (ω Δt)² = (2π / 8766)² ≈ 5 × 10⁻⁷
    expect(maxDev).toBeLessThan(2e-6);
    expect(maxE).toBeLessThan(2e-6);
  });
});

describe('B: elliptical orbit', () => {
  it('reaches the predicted periapsis a(1 − e) and apoapsis a(1 + e), with the Kepler period', () => {
    const a = AU, e = 0.6;
    const mu = G * (SUN_MASS + EARTH_MASS);
    const st = elementsToState(mu, { e, q: a * (1 - e), i: 0.3, raan: 1, argp: 2, meanAnomaly: Math.PI });
    const s = sim(pair(SUN_MASS, SUN_V, EARTH_MASS, EARTH_V, st.position, st.velocity), { dt: 600 });
    const T = 2 * Math.PI * Math.sqrt(a ** 3 / mu);
    let rMin = Infinity, rMax = 0, tPeri = 0, prevR = Infinity, falling = false;
    const peris: number[] = [];
    while (s.time < 2.2 * T) {
      s.step();
      const [p, q] = s.bodies;
      const r = len(sub(q.position, p.position));
      if (r < rMin) { rMin = r; tPeri = s.time; }
      rMax = Math.max(rMax, r);
      if (falling && r > prevR) peris.push(s.time);
      falling = r < prevR;
      prevR = r;
    }
    expect(tPeri).toBeGreaterThan(0);
    expect(rMin / (a * (1 - e)) - 1).toBeLessThan(1e-4);
    expect(rMin / (a * (1 - e)) - 1).toBeGreaterThan(-1e-4);
    expect(Math.abs(rMax / (a * (1 + e)) - 1)).toBeLessThan(1e-4);
    expect(peris.length).toBe(2);
    expect(Math.abs((peris[1] - peris[0]) / T - 1)).toBeLessThan(1e-3); // two periapsis passages one period apart (±Δt)
  });
});

describe('C: three-body system', () => {
  it('every body attracts every other (pairwise sum, equal and opposite forces), and the bodies change each other\'s motion', () => {
    const defs = [
      def(SUN_MASS, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, SUN_V, { id: 's' }),
      def(1.898e27, { x: 5.2 * AU, y: 0, z: 0 }, { x: 0, y: 13070, z: 0 }, 1.43e24, { id: 'j' }),
      def(5.683e26, { x: 0, y: 9.5 * AU, z: 0.1 * AU }, { x: -9680, y: 0, z: 0 }, 8.27e23, { id: 'k' }),
    ];
    const s = sim(defs, { dt: DAY });
    s.ensureAccelerations();
    let F = { x: 0, y: 0, z: 0 };
    for (const b of s.bodies) {
      let ax = 0, ay = 0, az = 0;
      for (const o of s.bodies) {
        if (o === b) continue;
        const d = sub(o.position, b.position), r = len(d);
        ax += (G * o.mass * d.x) / r ** 3; ay += (G * o.mass * d.y) / r ** 3; az += (G * o.mass * d.z) / r ** 3;
      }
      expect(Math.hypot(b.acceleration.x - ax, b.acceleration.y - ay, b.acceleration.z - az) / Math.hypot(ax, ay, az)).toBeLessThan(1e-12);
      F = { x: F.x + b.mass * b.acceleration.x, y: F.y + b.mass * b.acceleration.y, z: F.z + b.mass * b.acceleration.z };
    }
    // Newton's third law: the forces sum to zero (relative to the largest force)
    expect(len(F) / (s.bodies[1].mass * len(s.bodies[1].acceleration))).toBeLessThan(1e-12);
    // Saturn's pull changes Jupiter's orbit: compare with Jupiter alone
    const alone = sim(defs.slice(0, 2), { dt: DAY });
    for (let i = 0; i < 3650; i++) { s.step(); alone.step(); }
    const dj = len(sub(s.getBody('j')!.position, alone.getBody('j')!.position));
    expect(dj).toBeGreaterThan(1e7); // thousands of km after ten years
    // and the Sun moves round the barycentre (it is not fixed)
    expect(len(s.getBody('s')!.position)).toBeGreaterThan(1e8);
  });
});

describe('D: linear momentum conservation', () => {
  it('an isolated five-body system with close encounters keeps its total momentum to rounding error', () => {
    const defs: BodyDefinition[] = [];
    for (let k = 0; k < 5; k++) {
      const ang = (2 * Math.PI * k) / 5;
      defs.push(def((1 + k) * 1e29, { x: AU * Math.cos(ang) * (1 + 0.1 * k), y: AU * Math.sin(ang), z: 0.05 * AU * k }, { x: -9000 * Math.sin(ang), y: 9000 * Math.cos(ang) + 1000 * k, z: 0 }, 1e24, { id: `b${k}` }));
    }
    const s = sim(defs, { dt: 3600, collisionMode: 'pass' });
    const p0 = stats(s);
    let maxErr = 0;
    for (let i = 0; i < 20000; i++) {
      s.step();
      if (i % 100 === 0) {
        const p = stats(s);
        maxErr = Math.max(maxErr, Math.hypot(p.momentum.x - p0.momentum.x, p.momentum.y - p0.momentum.y, p.momentum.z - p0.momentum.z) / p.momentumScale);
      }
    }
    expect(maxErr).toBeLessThan(1e-13);
  });
});

describe('E: energy conservation', () => {
  /** Max |ΔE/E| over windows of an e = 0.5 orbit integrated for 40 periods with Δt = T/2000. */
  function drift(integrator: 'verlet' | 'yoshida4') {
    const a = AU, e = 0.5, mu = G * (SUN_MASS + EARTH_MASS);
    const st = elementsToState(mu, { e, q: a * (1 - e), i: 0, raan: 0, argp: 0, meanAnomaly: 0 });
    const T = 2 * Math.PI * Math.sqrt(a ** 3 / mu);
    const s = sim(pair(SUN_MASS, SUN_V, EARTH_MASS, EARTH_V, st.position, st.velocity), { dt: T / 2000, integrator, adaptiveSubsteps: false });
    const E0 = stats(s).mechanicalEnergy;
    let early = 0, late = 0;
    for (let i = 0; i < 40 * 2000; i++) {
      s.step();
      if (i % 20 === 0) {
        const err = Math.abs(stats(s).mechanicalEnergy / E0 - 1);
        if (i < 5 * 2000) early = Math.max(early, err);
        if (i >= 35 * 2000) late = Math.max(late, err);
      }
    }
    return { early, late };
  }
  it('Velocity Verlet: the energy error stays bounded (no secular drift over 40 orbits)', () => {
    const { early, late } = drift('verlet');
    expect(early).toBeLessThan(1e-4);
    expect(late).toBeLessThan(1.5 * early);
  });
  it('Yoshida 4th order: far smaller error at the same timestep, also without drift', () => {
    const v = drift('verlet'), y = drift('yoshida4');
    expect(y.early).toBeLessThan(v.early / 100);
    expect(y.late).toBeLessThan(1.5 * y.early + 1e-13);
  });
});

describe('F: collisions do not create energy (no artificial bounce)', () => {
  /** Two Earths dropped from rest 10 radii apart. */
  const drop = (mode: 'merge' | 'bounce', restitution?: number) =>
    sim([def(EARTH_MASS, { x: -5 * EARTH_RADIUS, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, EARTH_V, { id: 'a' }), def(EARTH_MASS, { x: 5 * EARTH_RADIUS, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, EARTH_V, { id: 'b' })], { dt: 10, collisionMode: mode, ...(restitution !== undefined ? { restitution } : {}) });

  it('merge mode: the planets merge at rest; the kinetic energy of the impact is dissipated, never gained', () => {
    const s = drop('merge');
    const records: CollisionRecord[] = [];
    s.onCollision = (r) => records.push(r);
    while (s.bodies.length > 1 && s.time < 1e5) s.step();
    expect(s.bodies).toHaveLength(1);
    expect(records).toHaveLength(1);
    const r = records[0];
    expect(r.kind).toBe('merge');
    // the impact energy is dissipated (as heat in a real merger), the remnant is at rest
    expect(r.after.kineticEnergy).toBeLessThan(1e-6 * r.before.kineticEnergy);
    expect(len(s.bodies[0].velocity)).toBeLessThan(1e-9);
    expect(len(sub(r.after.momentum, r.before.momentum))).toBeLessThan(1e-9 * EARTH_MASS * 1e3);
    // (the system's 'mechanical energy' rises to 0 at the merger only because the pair's mutual potential
    // energy becomes the merged body's internal binding energy, which a sum over bodies does not include)
  });

  it('bounce mode, default restitution: low (0.1), each bounce loses energy, and resting contact never gains any', () => {
    const s = drop('bounce');
    expect(s.params.restitution).toBe(0.1);
    const records: CollisionRecord[] = [];
    s.onCollision = (r) => records.push(r);
    let Ebefore = NaN, maxE = -Infinity, maxSep = 0, last = stats(s).mechanicalEnergy;
    for (let i = 0; i < 20000; i++) {
      s.step();
      const E = stats(s).mechanicalEnergy;
      if (records.length > 0) {
        // energy at the end of the step before the first contact (the fall itself carries Verlet's
        // ordinary O(Δt²) error, which is not the collision's doing)
        if (Number.isNaN(Ebefore)) Ebefore = last;
        else maxE = Math.max(maxE, E);
        maxSep = Math.max(maxSep, len(sub(s.bodies[1].position, s.bodies[0].position)));
      }
      last = E;
    }
    expect(records.length).toBeGreaterThan(0);
    // a few real bounces, each smaller, then resting contact, which is not counted as bouncing
    expect(records.length).toBeLessThan(10);
    for (let k = 1; k < records.length; k++) expect(records[k].before.kineticEnergy).toBeLessThan(records[k - 1].before.kineticEnergy);
    for (const r of records) expect(r.after.kineticEnergy).toBeLessThanOrEqual(r.before.kineticEnergy * (1 + 1e-12));
    // first bounce keeps e² = 1 % of the impact energy in the centre-of-mass frame
    expect(records[0].after.kineticEnergy / records[0].before.kineticEnergy).toBeCloseTo(0.01, 6);
    // after the first impact the total energy never rises above what it was just before it: the impact
    // and the resting contact only dissipate (the first impact loses 99 % of the impact energy)
    expect(maxE).toBeLessThan(Ebefore);
    // and they settle: never again separated by much more than touching
    expect(maxSep).toBeLessThan(2 * EARTH_RADIUS * 1.02);
  });
});

describe('G: high-speed collisions cannot tunnel', () => {
  for (const mode of ['merge', 'bounce'] as const) {
    it(`${mode}: 1 km bodies at 3000 km/s with Δt = 1000 s (each step moves them 3 × 10⁶ diameters) still collide`, () => {
      const s = sim([
        def(1e12, { x: -1e9, y: 0, z: 0 }, { x: 1.5e6, y: 0, z: 0 }, volumeFromRadius(500), { id: 'a' }),
        def(1e12, { x: 1e9, y: 200, z: 0 }, { x: -1.5e6, y: 0, z: 0 }, volumeFromRadius(500), { id: 'b' }),
      ], { dt: 1000, collisionMode: mode });
      const records: CollisionRecord[] = [];
      s.onCollision = (r) => records.push(r);
      s.step();
      expect(records).toHaveLength(1);
      // contact time: they close 2 × 10⁹ m − 1000 m at 3 × 10⁶ m/s
      expect(records[0].time).toBeCloseTo((2e9 - Math.sqrt(1000 ** 2 - 200 ** 2)) / 3e6, 3);
      if (mode === 'bounce') expect(s.bodies[0].position.x).toBeLessThan(s.bodies[1].position.x); // they did not pass
      else expect(s.bodies).toHaveLength(1);
    });
  }
});

describe('H: merge conserves mass, momentum, volume and angular momentum', () => {
  it('an off-centre merger of spinning bodies: the merged body spins with all the angular momentum', () => {
    const s = sim([
      def(EARTH_MASS, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, EARTH_V, { id: 'a', angularVelocity: { x: 0, y: 0, z: 7.29e-5 } }),
      def(0.1 * EARTH_MASS, { x: 3e7, y: 4e6, z: 0 }, { x: -9e3, y: 0, z: 0 }, 0.15 * EARTH_V, { id: 'b', angularVelocity: { x: 1e-5, y: 0, z: 0 } }),
    ], { dt: 5 });
    const s0 = stats(s);
    const V0 = s.bodies.reduce((k, b) => k + b.volume, 0);
    while (s.bodies.length > 1 && s.time < 1e4) s.step();
    expect(s.bodies).toHaveLength(1);
    const s1 = stats(s);
    const m = s.bodies[0];
    expect(s1.totalMass / s0.totalMass).toBeCloseTo(1, 14);
    expect(m.volume / V0).toBeCloseTo(1, 14);
    expect(len(sub(s1.momentum, s0.momentum)) / s0.momentumScale).toBeLessThan(1e-12);
    expect(len(sub(s1.angularMomentum, s0.angularMomentum)) / s0.angularMomentumMagnitude).toBeLessThan(1e-9);
    // the orbital angular momentum went into rotation: much faster than Earth's own spin
    expect(Math.abs(m.angularVelocity.z)).toBeGreaterThan(7.29e-5);
    // velocity from momentum conservation, not an average of the velocities
    expect(m.velocity.x).toBeCloseTo(s0.momentum.x / s0.totalMass, 6);
  });
});

describe('I: binary star system', () => {
  it('two stars orbit their common barycentre, which stays fixed', () => {
    const m1 = SUN_MASS, m2 = 0.5 * SUN_MASS, a = 0.5 * AU, mu = G * (m1 + m2);
    const s = sim(pair(m1, SUN_V, m2, 0.5 * SUN_V, { x: a, y: 0, z: 0 }, { x: 0, y: Math.sqrt(mu / a), z: 0 }, [{ type: 'star' }, { type: 'star' }]), { dt: 3600 });
    const T = 2 * Math.PI * Math.sqrt(a ** 3 / mu);
    let maxCom = 0, d1 = { min: Infinity, max: 0 }, d2 = { min: Infinity, max: 0 };
    let angle = 0, prev = Math.atan2(s.bodies[1].position.y, s.bodies[1].position.x);
    while (s.time < 3 * T) {
      s.step();
      const st = stats(s);
      maxCom = Math.max(maxCom, len(st.centerOfMass));
      const [p, q] = s.bodies;
      const r1 = len(p.position), r2 = len(q.position);
      d1 = { min: Math.min(d1.min, r1), max: Math.max(d1.max, r1) };
      d2 = { min: Math.min(d2.min, r2), max: Math.max(d2.max, r2) };
      const ang = Math.atan2(q.position.y, q.position.x);
      angle += ((ang - prev + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
      prev = ang;
    }
    expect(maxCom / a).toBeLessThan(1e-12);
    // each star circles the barycentre at its own distance a m_other / M
    expect(Math.abs(d1.min / (a * m2 / (m1 + m2)) - 1)).toBeLessThan(1e-5);
    expect(Math.abs(d1.max / (a * m2 / (m1 + m2)) - 1)).toBeLessThan(1e-5);
    expect(Math.abs(d2.max / (a * m1 / (m1 + m2)) - 1)).toBeLessThan(1e-5);
    // three revolutions about the barycentre
    expect(angle / (2 * Math.PI)).toBeCloseTo(3, 2);
  });
});

describe('J: SI units throughout', () => {
  it('constants and derived quantities reproduce known values in SI units', () => {
    expect(G).toBe(6.6743e-11); // m³ kg⁻¹ s⁻²
    expect(surfaceGravity(EARTH_MASS, EARTH_RADIUS)).toBeCloseTo(9.82, 2); // m/s²
    expect(escapeVelocity(EARTH_MASS, EARTH_RADIUS)).toBeCloseTo(11186, -1); // m/s
    // Kepler's third law in SI: a 1 AU orbit round 1 M☉ takes one (Julian) year to 0.01 %
    expect(2 * Math.PI * Math.sqrt(AU ** 3 / (G * SUN_MASS)) / YEAR).toBeCloseTo(1, 3);
    // Stefan–Boltzmann: L☉ from R☉ gives the Sun's effective temperature in kelvin
    expect(effectiveTemperature(SUN_LUMINOSITY, SUN_RADIUS)).toBeCloseTo(SUN_TEMPERATURE, -1);
    expect(mainSequenceLuminosity(SUN_MASS) / SUN_LUMINOSITY).toBeCloseTo(1, 12);
    // solar constant at 1 AU and Earth's equilibrium temperature
    expect(flux(SUN_LUMINOSITY, AU)).toBeCloseTo(1361, -1);
    expect(equilibriumTemperature(flux(SUN_LUMINOSITY, AU), 0.306)).toBeCloseTo(254, 0);
  });
  it('the force engine returns accelerations in m/s² (Earth at 1 AU: 5.93 mm/s²)', () => {
    const bodies = [
      { mass: SUN_MASS, position: { x: 0, y: 0, z: 0 }, acceleration: { x: 0, y: 0, z: 0 } },
      { mass: EARTH_MASS, position: { x: AU, y: 0, z: 0 }, acceleration: { x: 0, y: 0, z: 0 } },
    ];
    computeAccelerations(bodies, G, 0);
    expect(-bodies[1].acceleration.x).toBeCloseTo(5.93e-3, 5);
  });
});
