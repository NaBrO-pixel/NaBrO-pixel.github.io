import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/physics/Simulation';
import { computeStatistics } from '../src/physics/Statistics';
import { EARTH_MASS, EARTH_RADIUS, G, SUN_MASS } from '../src/physics/constants';
import { volumeFromRadius } from '../src/objects/CelestialBody';
import { elementsToState } from '../src/physics/OrbitalMechanics';
import type { CollisionRecord } from '../src/physics/CollisionSystem';
import { def } from './helpers';

const V = volumeFromRadius(EARTH_RADIUS);
const L = (s: Simulation) => computeStatistics(s.bodies, s.params.G, 0);

describe('Angular momentum (orbital + spin) through collisions', () => {
  it('a disruptive impact: fragments, remnant spin and the second body together keep the total exactly', () => {
    const s = new Simulation({ dt: 2 });
    s.addBody(def(EARTH_MASS, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, V, { id: 'a', angularVelocity: { x: 0, y: 1e-5, z: 7e-5 } }));
    s.addBody(def(EARTH_MASS, { x: 1e8, y: 3e6, z: 1e6 }, { x: -3.5e4, y: 0, z: 0 }, V, { id: 'b' }));
    const s0 = L(s);
    const recs: CollisionRecord[] = [];
    s.onCollision = (r) => recs.push(r);
    while (recs.length === 0 && s.time < 1e4) s.step();
    expect(recs[0].kind).toBe('fragmentation');
    const s1 = L(s);
    expect(Math.hypot(s1.angularMomentum.x - s0.angularMomentum.x, s1.angularMomentum.y - s0.angularMomentum.y, s1.angularMomentum.z - s0.angularMomentum.z) / s0.angularMomentumMagnitude).toBeLessThan(1e-9);
    // the record's own before/after budget agrees
    const r = recs[0];
    const dL = Math.hypot(r.after.angularMomentum.x - r.before.angularMomentum.x, r.after.angularMomentum.y - r.before.angularMomentum.y, r.after.angularMomentum.z - r.before.angularMomentum.z);
    expect(dL / Math.hypot(r.before.angularMomentum.x, r.before.angularMomentum.y, r.before.angularMomentum.z)).toBeLessThan(1e-9);
    const dP = Math.hypot(r.after.momentum.x - r.before.momentum.x, r.after.momentum.y - r.before.momentum.y, r.after.momentum.z - r.before.momentum.z);
    expect(dP / (EARTH_MASS * 3.5e4)).toBeLessThan(1e-12);
  });

  it('a spinning planet swallowed by a black hole: its spin and orbit go into the hole\'s spin χ', () => {
    const s = new Simulation({ dt: 1e-3, relativity: false });
    const M = 10 * SUN_MASS;
    s.addBody(def(M, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 1, { id: 'bh', type: 'blackhole' }));
    const st = elementsToState(G * (M + EARTH_MASS), { e: 0.99, q: 1e4, i: 0.3, raan: 0, argp: 0, meanAnomaly: -0.002 });
    s.addBody(def(EARTH_MASS, st.position, st.velocity, V, { id: 'p', angularVelocity: { x: 0, y: 0, z: 1e-3 } }));
    const s0 = L(s);
    while (s.bodies.length > 1 && s.time < 10) s.step();
    expect(s.bodies).toHaveLength(1);
    const s1 = L(s);
    expect(s1.angularMomentumMagnitude / s0.angularMomentumMagnitude).toBeCloseTo(1, 9);
    expect(s.bodies[0].spinMagnitude).toBeGreaterThan(0);
  });

  it('rotation advances the rotation phase at |ω| and a body keeps its spin between collisions', () => {
    const s = new Simulation({ dt: 100 });
    s.addBody(def(EARTH_MASS, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, V, { id: 'a', angularVelocity: { x: 0, y: 0, z: 7.292e-5 } }));
    for (let i = 0; i < 431; i++) s.step(); // 43 100 s ≈ half a sidereal day
    expect(s.bodies[0].rotationPhase).toBeCloseTo((7.292e-5 * 43100) % (2 * Math.PI), 9);
    expect(s.bodies[0].rotationPeriod / 86164).toBeCloseTo(1, 3);
  });

  it('Yoshida is fourth order: halving Δt cuts the error ≈ 16×, Verlet ≈ 4×', () => {
    const err = (integrator: 'verlet' | 'yoshida4', steps: number) => {
      const mu = G * (SUN_MASS + EARTH_MASS), a = 1.5e11, e = 0.4;
      const st = elementsToState(mu, { e, q: a * (1 - e), i: 0, raan: 0, argp: 0, meanAnomaly: 0 });
      const T = 2 * Math.PI * Math.sqrt(a ** 3 / mu);
      const s = new Simulation({ dt: T / steps, integrator, adaptiveSubsteps: false, collisionMode: 'pass' });
      s.addBody(def(SUN_MASS, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 1, { id: 's' }));
      s.addBody(def(EARTH_MASS, st.position, st.velocity, 1, { id: 'e' }));
      // fix the Sun's recoil by putting the pair in its centre-of-mass frame is unnecessary here: compare after exactly one period
      for (let i = 0; i < steps; i++) s.step();
      const [sun, earth] = s.bodies;
      const r = { x: earth.position.x - sun.position.x - st.position.x, y: earth.position.y - sun.position.y - st.position.y };
      return Math.hypot(r.x, r.y);
    };
    const v1 = err('verlet', 400), v2 = err('verlet', 800);
    const y1 = err('yoshida4', 400), y2 = err('yoshida4', 800);
    expect(v1 / v2).toBeGreaterThan(3.5);
    expect(v1 / v2).toBeLessThan(4.5);
    expect(y1 / y2).toBeGreaterThan(13);
    expect(y1 / y2).toBeLessThan(19);
  });
});
