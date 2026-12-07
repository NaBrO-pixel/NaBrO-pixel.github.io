import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/physics/Simulation';
import { CollisionSystem, type FragmentationEvent } from '../src/physics/CollisionSystem';
import { MAX_FRAGMENTS, MIN_FRAGMENT_FRACTION, FRAGMENT_SPEED_FACTOR } from '../src/physics/Fragmentation';
import { G } from '../src/physics/constants';
import type { CelestialBody } from '../src/objects/CelestialBody';
import { EARTH_MASS, body, def } from './helpers';

const R_EARTH = 6.371e6;
const vol = (r: number) => (4 / 3) * Math.PI * r ** 3;
type V = { x: number; y: number; z: number };

function totals(bodies: readonly CelestialBody[]) {
  let M = 0;
  const P = { x: 0, y: 0, z: 0 }, C = { x: 0, y: 0, z: 0 };
  for (const b of bodies) {
    M += b.mass;
    P.x += b.mass * b.velocity.x; P.y += b.mass * b.velocity.y; P.z += b.mass * b.velocity.z;
    C.x += b.mass * b.position.x; C.y += b.mass * b.position.y; C.z += b.mass * b.position.z;
  }
  return { M, P, C: { x: C.x / M, y: C.y / M, z: C.z / M } };
}

/** One collision step of two Earth-like planets in a CollisionSystem alone (no gravity step). */
function collide(massRatio: number, speed: number, b: number, dt = 1) {
  const Rt = R_EARTH, Rp = R_EARTH * Math.cbrt(massRatio);
  const off = b * (Rt + Rp);
  // positions at the end of a step in which the projectile moved `speed * dt` towards contact
  const t = body(EARTH_MASS, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, vol(Rt), { id: 't', name: 'T' });
  const contactX = Math.sqrt((Rt + Rp) ** 2 - off * off);
  const p = body(massRatio * EARTH_MASS, { x: contactX - 0.5 * speed * dt, y: off, z: 0 }, { x: -speed, y: 0, z: 0 }, vol(Rp), { id: 'p', name: 'P' });
  p.prevPosition = { x: contactX + 0.5 * speed * dt, y: off, z: 0 };
  t.prevPosition = { ...t.position };
  const before = totals([t, p]);
  // centre of mass at the end of the step if nothing had happened
  const sys = new CollisionSystem();
  let n = 0;
  const res = sys.process([t, p], 'merge', 0, dt);
  for (const f of res.fragmentations) n += f.fragments.length;
  return { res, before, after: totals(res.bodies), n, t, p };
}

function expectConserved(before: ReturnType<typeof totals>, after: ReturnType<typeof totals>, scale: number) {
  expect(after.M / before.M).toBeCloseTo(1, 14);
  const pRef = Math.hypot(before.P.x, before.P.y, before.P.z);
  expect(Math.hypot(after.P.x - before.P.x, after.P.y - before.P.y, after.P.z - before.P.z) / pRef).toBeLessThan(1e-12);
  expect(Math.hypot(after.C.x - before.C.x, after.C.y - before.C.y, after.C.z - before.C.z) / scale).toBeLessThan(1e-9);
}

describe('Fragmentation (Chambers 2013 prescription on the Leinhardt & Stewart 2012 laws)', () => {
  const cases: [string, number, number, number][] = [
    ['partial accretion', 0.1, 2.2e4, 0.4],
    ['hit-and-run', 0.5, 3e4, 0.8],
    ['erosion', 0.1, 4.9e4, 0],
    ['catastrophic disruption', 1, 2.7e4, 0],
    ['super-catastrophic disruption', 1, 2e5, 0],
  ];
  for (const [label, ratio, v, b] of cases) {
    it(`${label}: mass, momentum and centre of mass conserved exactly; fragment masses and counts bounded`, () => {
      const { res, before, after } = collide(ratio, v, b);
      expect(res.fragmentations).toHaveLength(1);
      const f = res.fragmentations[0];
      expect(f.assessment.outcome).toBe(label.replace(/ /g, '-'));
      expectConserved(before, after, R_EARTH);
      expect(f.fragments.length).toBeLessThanOrEqual(MAX_FRAGMENTS);
      const M = before.M;
      for (const fr of f.fragments) expect(fr.mass).toBeGreaterThanOrEqual(MIN_FRAGMENT_FRACTION * M * (1 - 1e-12));
      // the largest remnant has the mass the scaling law gives, unless debris too small to follow was folded back
      const lr = f.target.mass;
      if (f.fragments.length > 0) expect(lr / M).toBeCloseTo(f.assessment.largestRemnantMass / M, 12);
      // no fragment starts inside another body
      const all = res.bodies;
      for (let i = 0; i < all.length; i++)
        for (let j = i + 1; j < all.length; j++) {
          const a = all[i], c = all[j];
          const d = Math.hypot(a.position.x - c.position.x, a.position.y - c.position.y, a.position.z - c.position.z);
          expect(d).toBeGreaterThanOrEqual((a.radius + c.radius) * (1 - 1e-9));
        }
    });
  }

  it('hit-and-run: both bodies survive, the target keeps its mass, the projectile keeps its sliding speed', () => {
    const { res } = collide(0.5, 3e4, 0.8);
    const f = res.fragmentations[0];
    expect(f.removed).toHaveLength(0);
    expect(res.bodies).toContain(f.target);
    expect(res.bodies).toContain(f.projectile);
    expect(f.target.mass).toBeCloseTo(EARTH_MASS, -18);
    expect(f.projectile.mass).toBeLessThan(0.5 * EARTH_MASS);
    // separating: the relative velocity points away from the target
    const r = { x: f.projectile.position.x - f.target.position.x, y: f.projectile.position.y - f.target.position.y };
    const vr = { x: f.projectile.velocity.x - f.target.velocity.x, y: f.projectile.velocity.y - f.target.velocity.y };
    expect(r.x * vr.x + r.y * vr.y).toBeGreaterThanOrEqual(-1e-6 * Math.hypot(vr.x, vr.y) * Math.hypot(r.x, r.y));
  });

  it('fragments leave at 1.05 times the escape speed of the remnant they come from', () => {
    const { res } = collide(1, 2.7e4, 0);
    const f = res.fragmentations[0];
    const lr = f.target;
    for (const fr of f.fragments) {
      const d = Math.hypot(fr.position.x - lr.position.x, fr.position.y - lr.position.y, fr.position.z - lr.position.z);
      const v = Math.hypot(fr.velocity.x - lr.velocity.x, fr.velocity.y - lr.velocity.y, fr.velocity.z - lr.velocity.z);
      expect(v / Math.sqrt((2 * G * lr.mass) / d)).toBeCloseTo(FRAGMENT_SPEED_FACTOR, 1);
    }
  });

  it('is deterministic: the same collision gives identical bodies', () => {
    const a = collide(1, 4e4, 0.3).res.bodies, b = collide(1, 4e4, 0.3).res.bodies;
    expect(a.length).toBe(b.length);
    const strip = (x: CelestialBody) => [x.name, x.mass, x.radius, x.position, x.velocity];
    expect(a.map(strip)).toEqual(b.map(strip));
  });

  it('bodies under ~1 km (held by strength, not gravity) merge as before, with no fragments', () => {
    const sys = new CollisionSystem();
    const a = body(1e9, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, vol(10), { id: 'a' });
    const c = body(1e9, { x: 14, y: 0, z: 0 }, { x: -1e4, y: 0, z: 0 }, vol(10), { id: 'c' });
    c.prevPosition = { x: 40, y: 0, z: 0 };
    const res = sys.process([a, c], 'merge', 0, 1);
    expect(res.fragmentations).toHaveLength(0);
    expect(res.merges).toHaveLength(1);
    expect(res.merges[0].assessment!.model).toBe('small-bodies');
  });

  it('a disruptive impact in a full simulation: debris orbits under gravity and conserves momentum', () => {
    const sim = new Simulation({ dt: 10 });
    sim.addBody(def(EARTH_MASS, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, vol(R_EARTH)));
    sim.addBody(def(EARTH_MASS, { x: 1e8, y: 0, z: 0 }, { x: -4e4, y: 0, z: 0 }, vol(R_EARTH)));
    const P0 = totals(sim.bodies).P;
    const events: FragmentationEvent[] = [];
    sim.onFragment = (e) => events.push(e);
    for (let i = 0; i < 500; i++) sim.step();
    expect(events.length).toBeGreaterThan(0);
    expect(sim.bodies.length).toBeGreaterThan(2);
    const P1 = totals(sim.bodies).P;
    const pAbs = sim.bodies.reduce((k, b) => k + b.mass * Math.hypot(b.velocity.x, b.velocity.y, b.velocity.z), 0);
    expect(Math.hypot(P1.x - P0.x, P1.y - P0.y, P1.z - P0.z) / pAbs).toBeLessThan(1e-10);
    for (const b of sim.bodies) {
      const v: V = b.acceleration;
      expect(Number.isFinite(v.x + v.y + v.z)).toBe(true);
    }
  });
});
