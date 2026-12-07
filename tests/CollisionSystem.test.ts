import { describe, expect, it } from 'vitest';
import { CollisionSystem, bounceBodies, mergeBodies } from '../src/physics/CollisionSystem';
import { Simulation } from '../src/physics/Simulation';
import { computeStatistics } from '../src/physics/Statistics';
import { G } from '../src/physics/constants';
import { radiusFromVolume } from '../src/objects/CelestialBody';
import { body, def } from './helpers';

const momentum = (bs: { mass: number; velocity: { x: number; y: number; z: number } }[]) =>
  bs.reduce((p, b) => ({ x: p.x + b.mass * b.velocity.x, y: p.y + b.mass * b.velocity.y, z: p.z + b.mass * b.velocity.z }), { x: 0, y: 0, z: 0 });

describe('Collision system', () => {
  it('detects overlap using the real radii from volume', () => {
    const v = 4188.79; // r ~ 10 m
    const a = body(1, { x: 0, y: 0, z: 0 }, undefined, v);
    // merging needs a 17 % cross-section overlap: 14.40 m apart for two 10 m bodies
    const b = body(1, { x: 14.3, y: 0, z: 0 }, undefined, v);
    const c = body(1, { x: 100, y: 0, z: 0 }, undefined, v);
    expect(a.radius).toBeCloseTo(10, 3);
    const cs = new CollisionSystem();
    const res = cs.process([a, b, c], 'merge', 1);
    expect(res.merges.length).toBe(1);
    expect(res.bodies.length).toBe(2);
    expect(res.bodies).toContain(c);
  });

  it('PASS THROUGH: overlapping bodies are untouched', () => {
    const a = body(5, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 1000);
    const b = body(7, { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, 1000);
    const res = new CollisionSystem().process([a, b], 'pass', 1);
    expect(res.changed).toBe(false);
    expect(res.bodies.length).toBe(2);
    expect(a.velocity.x).toBe(1);
    expect(b.velocity.x).toBe(-1);
  });

  it('MERGE: conserves mass, volume, momentum and centre of mass', () => {
    const a = body(3e24, { x: 0, y: 0, z: 0 }, { x: 100, y: -20, z: 5 }, 1e20, { name: 'Big' });
    const b = body(1e24, { x: 1e6, y: 2e5, z: -1e5 }, { x: -300, y: 40, z: 70 }, 3e19, { name: 'Small' });
    const p0 = momentum([a, b]);
    const m = mergeBodies(a, b, 'm1');
    expect(m.mass).toBe(4e24);
    expect(m.volume).toBe(1.3e20);
    expect(m.radius).toBeCloseTo(radiusFromVolume(1.3e20), 6);
    expect(m.density).toBeCloseTo(4e24 / 1.3e20, 6);
    const p1 = momentum([m]);
    expect(Math.abs(p1.x - p0.x) / 3e26).toBeLessThan(1e-12);
    expect(Math.abs(p1.y - p0.y) / 3e26).toBeLessThan(1e-12);
    expect(Math.abs(p1.z - p0.z) / 3e26).toBeLessThan(1e-12);
    // v_new = (m1 v1 + m2 v2)/(m1+m2)
    expect(m.velocity.x).toBeCloseTo((3e24 * 100 + 1e24 * -300) / 4e24, 9);
    expect(m.position.x).toBeCloseTo(2.5e5, 3);
    expect(m.name).toBe('Big');
    expect(m.id).not.toBe(a.id);
  });

  it('BOUNCE: conserves momentum, elastic collisions conserve kinetic energy', () => {
    const a = body(2, { x: 0, y: 0, z: 0 }, { x: 3, y: 1, z: 0 }, 4.19); // r ~ 1
    const b = body(1, { x: 1.9, y: 0.1, z: 0 }, { x: -2, y: 0, z: 0.5 }, 4.19);
    const p0 = momentum([a, b]);
    const k0 = a.kineticEnergy + b.kineticEnergy;
    expect(bounceBodies(a, b, 1)).toBe(true);
    const p1 = momentum([a, b]);
    expect(p1.x).toBeCloseTo(p0.x, 12);
    expect(p1.y).toBeCloseTo(p0.y, 12);
    expect(p1.z).toBeCloseTo(p0.z, 12);
    expect(a.kineticEnergy + b.kineticEnergy).toBeCloseTo(k0, 10);
    // after the bounce they separate along the normal
    const n = { x: b.position.x - a.position.x, y: b.position.y - a.position.y, z: b.position.z - a.position.z };
    const vn = (b.velocity.x - a.velocity.x) * n.x + (b.velocity.y - a.velocity.y) * n.y + (b.velocity.z - a.velocity.z) * n.z;
    expect(vn).toBeGreaterThan(0);
    // and no longer overlap
    expect(Math.hypot(n.x, n.y, n.z)).toBeGreaterThanOrEqual(a.radius + b.radius - 1e-9);
  });

  it('BOUNCE: restitution 0 removes the normal relative velocity, 0.5 halves it', () => {
    for (const e of [0, 0.5]) {
      const a = body(1, { x: 0, y: 0, z: 0 }, { x: 4, y: 0, z: 0 }, 4.19);
      const b = body(3, { x: 1.5, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 4.19);
      bounceBodies(a, b, e);
      expect(b.velocity.x - a.velocity.x).toBeCloseTo(4 * e, 10);
      expect(a.mass * a.velocity.x + b.mass * b.velocity.x).toBeCloseTo(4, 10);
    }
  });

  it('does not process the same overlap repeatedly', () => {
    const cs = new CollisionSystem();
    const a = body(1, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 4.19);
    const b = body(1, { x: 1.5, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, 4.19);
    const r1 = cs.process([a, b], 'bounce', 1);
    expect(r1.bounces).toBe(1);
    // Collisions are swept from prevPosition to position, so move bodies the way a step does:
    // the previous position is where the body was before the move.
    const place = (x: { a: number; b: number }) => {
      a.prevPosition = { x: x.a, y: 0, z: 0 };
      b.prevPosition = { x: x.b, y: 0, z: 0 };
      a.position = { x: x.a, y: 0, z: 0 };
      b.position = { x: x.b, y: 0, z: 0 };
    };
    // force them back into overlap moving toward each other without a separation in between
    place({ a: 0, b: 1.5 });
    a.velocity.x = 1;
    b.velocity.x = -1;
    const r2 = cs.process([a, b], 'bounce', 1);
    expect(r2.bounces).toBe(0);
    // once separated, a fresh contact is processed again
    place({ a: 0, b: 100 });
    cs.process([a, b], 'bounce', 1);
    place({ a: 0, b: 1.5 });
    a.velocity.x = 1;
    b.velocity.x = -1;
    const r3 = cs.process([a, b], 'bounce', 1);
    expect(r3.bounces).toBe(1);
  });

  it('TEST 13: inside the simulation, merging conserves mass and momentum and fires an event', () => {
    const sim = new Simulation({ dt: 50, collisionMode: 'merge' });
    sim.addBody(def(6e24, { x: 0, y: 0, z: 0 }, { x: 0, y: 10, z: 0 }, 1.08e21));
    sim.addBody(def(7e22, { x: 3e7, y: 0, z: 0 }, { x: -500, y: 0, z: 30 }, 2.2e19));
    const s0 = computeStatistics(sim.bodies, G, 0);
    let merged = 0;
    sim.onMerge = () => merged++;
    for (let i = 0; i < 20000 && sim.bodies.length > 1; i++) sim.step();
    expect(merged).toBe(1);
    expect(sim.bodies.length).toBe(1);
    const s1 = computeStatistics(sim.bodies, G, 0);
    expect(s1.totalMass).toBe(s0.totalMass);
    expect(sim.bodies[0].volume).toBeCloseTo(1.08e21 + 2.2e19, -5);
    expect(Math.abs(s1.momentum.x - s0.momentum.x) / (6e24 * 10)).toBeLessThan(1e-8);
    expect(Math.abs(s1.momentum.y - s0.momentum.y) / (6e24 * 10)).toBeLessThan(1e-8);
    expect(Math.abs(s1.momentum.z - s0.momentum.z) / (6e24 * 10)).toBeLessThan(1e-8);
  });

  it('TEST 13: inside the simulation, bouncing conserves momentum and keeps both bodies', () => {
    // tides off: this test isolates the bounce (the Moon left touching the Earth would be inside its Roche limit)
    const sim = new Simulation({ dt: 20, collisionMode: 'bounce', restitution: 1, tidalDisruption: false });
    sim.addBody(def(6e24, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 1.08e21));
    sim.addBody(def(7e22, { x: 3e7, y: 0, z: 0 }, { x: -800, y: 0, z: 0 }, 2.2e19));
    const s0 = computeStatistics(sim.bodies, G, 0);
    let minSep = Infinity;
    let reversed = false;
    for (let i = 0; i < 5000; i++) {
      sim.step();
      const [a, b] = sim.bodies;
      minSep = Math.min(minSep, b.position.x - a.position.x);
      if (b.velocity.x - a.velocity.x > 0 && b.position.x - a.position.x < 2e7) reversed = true;
      if (reversed) break;
    }
    expect(sim.bodies.length).toBe(2);
    expect(reversed).toBe(true);
    const s1 = computeStatistics(sim.bodies, G, 0);
    expect(Math.abs(s1.momentum.x - s0.momentum.x) / (7e22 * 800)).toBeLessThan(1e-6);
    expect(minSep).toBeGreaterThan(sim.bodies[0].radius + sim.bodies[1].radius - 2e5);
  });
});
