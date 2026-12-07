import { describe, expect, it } from 'vitest';
import { Simulation, MAX_SUBSTEPS } from '../src/physics/Simulation';
import type { CollisionMode } from '../src/physics/CollisionSystem';
import { computeStatistics } from '../src/physics/Statistics';
import { G } from '../src/physics/constants';
import { volumeFromRadius } from '../src/objects/CelestialBody';
import { EXAMPLES } from '../src/storage/examples';
import { restoreSimulation } from '../src/storage/serialize';
import { def } from './helpers';

type V = { x: number; y: number; z: number };
const R10 = volumeFromRadius(10); // 10 m spheres
const momentum = (sim: Simulation): V =>
  sim.bodies.reduce((p, b) => ({ x: p.x + b.mass * b.velocity.x, y: p.y + b.mass * b.velocity.y, z: p.z + b.mass * b.velocity.z }), { x: 0, y: 0, z: 0 });
const dist = (a: V, b: V) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const close = (a: V, b: V, scale: number, tol = 1e-12) => expect(dist(a, b) / scale).toBeLessThan(tol);

/** No gravity: pure kinematics, so the expected contact is exact. */
function kinematic(mode: CollisionMode, restitution = 1, dt = 10) {
  return new Simulation({ G: 0, dt, collisionMode: mode, restitution });
}

describe('Continuous collision detection', () => {
  it('two bodies that pass completely through each other within one step are caught (merge)', () => {
    const sim = kinematic('merge');
    // 10 km each per step, 20 m combined radius: they swap sides within the first step
    sim.addBody(def(1e3, { x: -5000, y: 0, z: 0 }, { x: 1000, y: 0, z: 0 }, R10, { id: 'a' }));
    sim.addBody(def(3e3, { x: 5000, y: 0, z: 0 }, { x: -1000, y: 0, z: 0 }, R10, { id: 'b' }));
    const p0 = momentum(sim);
    let merges = 0;
    sim.onMerge = () => merges++;
    sim.step();
    expect(merges).toBe(1);
    expect(sim.bodies.length).toBe(1);
    close(momentum(sim), p0, 4e6);
    // the old end-of-step test would have missed it: the bodies end the step 10 km apart
    const pass = kinematic('pass');
    pass.addBody(def(1e3, { x: -5000, y: 0, z: 0 }, { x: 1000, y: 0, z: 0 }, R10, { id: 'a' }));
    pass.addBody(def(3e3, { x: 5000, y: 0, z: 0 }, { x: -1000, y: 0, z: 0 }, R10, { id: 'b' }));
    pass.step();
    expect(dist(pass.bodies[0].position, pass.bodies[1].position)).toBeCloseTo(10000, 6);
  });

  it('pass-through mode leaves crossing bodies untouched', () => {
    const sim = kinematic('pass');
    sim.addBody(def(1e3, { x: -5000, y: 3, z: -2 }, { x: 500, y: 0, z: 0 }, R10, { id: 'a' }));
    sim.addBody(def(3e3, { x: 5000, y: 0, z: 0 }, { x: -500, y: 0, z: 0 }, R10, { id: 'b' }));
    sim.step();
    expect(sim.bodies.length).toBe(2);
    expect(sim.getBody('a')!.velocity).toEqual({ x: 500, y: 0, z: 0 });
    expect(sim.getBody('a')!.position.x).toBeCloseTo(0, 9);
  });

  it('bounce: an off-axis 3D collision inside one step gives the exact elastic result, without overlap', () => {
    const sim = kinematic('bounce', 1);
    // impact parameter (b_y, b_z) = (6, 8) m → 10 m, half the combined radius of 20 m
    sim.addBody(def(1e3, { x: -5000, y: 0, z: 0 }, { x: 1000, y: 0, z: 0 }, R10, { id: 'a' }));
    sim.addBody(def(1e3, { x: 0, y: 6, z: 8 }, { x: 0, y: 0, z: 0 }, R10, { id: 'b' }));
    const p0 = momentum(sim);
    const k0 = sim.bodies.reduce((s, b) => s + b.kineticEnergy, 0);
    sim.step();
    const a = sim.getBody('a')!, b = sim.getBody('b')!;
    // contact when A's centre is at x = −√(20² − 10²): normal from A to B at that moment
    const xc = -Math.sqrt(400 - 100);
    const n = { x: (0 - xc) / 20, y: 6 / 20, z: 8 / 20 };
    // equal masses, e = 1: the normal velocity is handed over completely
    const vn = 1000 * n.x;
    close(b.velocity, { x: vn * n.x, y: vn * n.y, z: vn * n.z }, 1000, 1e-12);
    close(a.velocity, { x: 1000 - vn * n.x, y: -vn * n.y, z: -vn * n.z }, 1000, 1e-12);
    close(momentum(sim), p0, 1e6);
    expect(sim.bodies.reduce((s, x) => s + x.kineticEnergy, 0) / k0).toBeCloseTo(1, 12);
    // they moved on from the contact point for the rest of the step and do not overlap
    const tc = (xc + 5000) / 1000 / 10; // fraction of the step at contact
    close(b.position, { x: n.x * vn * (1 - tc) * 10, y: 6 + n.y * vn * (1 - tc) * 10, z: 8 + n.z * vn * (1 - tc) * 10 }, 1e4, 1e-12);
    expect(dist(a.position, b.position)).toBeGreaterThanOrEqual(20);
  });

  it('an off-axis pass that misses (impact parameter > R) is not a collision, in any direction', () => {
    for (const dir of [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0.6, y: 0, z: -0.8 }]) {
      const sim = kinematic('bounce');
      const v = { x: dir.x * 1000, y: dir.y * 1000, z: dir.z * 1000 };
      // offset perpendicular to the motion by 20.5 m (> 20 m combined radius)
      const perp = dir.x !== 0 || dir.z !== 0 ? { x: -dir.z, y: 0, z: dir.x } : { x: 1, y: 0, z: 0 };
      sim.addBody(def(1, { x: -5000 * dir.x, y: -5000 * dir.y, z: -5000 * dir.z }, v, R10));
      sim.addBody(def(1, { x: 20.5 * perp.x, y: 20.5 * perp.y, z: 20.5 * perp.z }, undefined, R10));
      sim.step();
      expect(sim.bodies.length).toBe(2);
      expect(sim.bodies.every((b) => b.velocity.x === v.x || b.velocity.x === 0)).toBe(true);
      // …and 19.5 m does collide (bounce: any touch)
      const hit = kinematic('bounce');
      hit.addBody(def(1, { x: -5000 * dir.x, y: -5000 * dir.y, z: -5000 * dir.z }, v, R10));
      hit.addBody(def(1, { x: 19.5 * perp.x, y: 19.5 * perp.y, z: 19.5 * perp.z }, undefined, R10));
      const v0 = { ...hit.bodies[1].velocity };
      hit.step();
      expect(hit.bodies[1].velocity).not.toEqual(v0);
      // merge needs the cross-sections to overlap by 17 % (centres 14.40 m apart for two 10 m bodies):
      // a pass 14.9 m off-centre overlaps but less than that and does not merge; 13.9 m merges
      for (const [off, n] of [[14.9, 2], [13.9, 1]] as const) {
        const m = kinematic('merge');
        m.addBody(def(1, { x: -5000 * dir.x, y: -5000 * dir.y, z: -5000 * dir.z }, v, R10));
        m.addBody(def(1, { x: off * perp.x, y: off * perp.y, z: off * perp.z }, undefined, R10));
        m.step();
        expect(m.bodies.length).toBe(n);
      }
    }
  });

  it('high-speed collision: 3000 km/s bodies of 10 m radius, moving 30,000 km per step', () => {
    const sim = kinematic('bounce', 1);
    sim.addBody(def(2, { x: -1.5e7, y: 1, z: -1 }, { x: 3e6, y: 0, z: 0 }, R10, { id: 'a' }));
    sim.addBody(def(1, { x: 1.5e7, y: 0, z: 0 }, { x: -3e6, y: 0, z: 0 }, R10, { id: 'b' }));
    const p0 = momentum(sim);
    sim.step();
    expect(sim.getBody('a')!.velocity.x).toBeLessThan(3e6); // slowed by the hit
    expect(sim.getBody('b')!.velocity.x).toBeGreaterThan(0); // thrown back
    close(momentum(sim), p0, 9e6, 1e-12);
    expect(dist(sim.bodies[0].position, sim.bodies[1].position)).toBeGreaterThanOrEqual(20);
  });

  it('low-speed collision: 1 mm/s contact is found and resolved once', () => {
    const sim = kinematic('bounce', 0.5, 1);
    sim.addBody(def(5, { x: 0, y: 0, z: 0 }, { x: 0.001, y: 0, z: 0 }, R10, { id: 'a' }));
    sim.addBody(def(5, { x: 20.0035, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, R10, { id: 'b' }));
    let first = -1;
    for (let i = 0; i < 20; i++) {
      sim.step();
      if (first < 0 && sim.getBody('b')!.velocity.x > 0) first = i + 1;
    }
    expect(first).toBe(4); // contact after 3.5 s, inside the 4th step
    // e = 0.5: relative speed after = 0.5 × before, momentum kept
    const a = sim.getBody('a')!, b = sim.getBody('b')!;
    expect(b.velocity.x - a.velocity.x).toBeCloseTo(0.0005, 12);
    expect(5 * a.velocity.x + 5 * b.velocity.x).toBeCloseTo(0.005, 12);
    expect(b.position.x - a.position.x).toBeGreaterThanOrEqual(20);
  });

  it('several collisions in one step are resolved in time order (Newton’s cradle)', () => {
    // A hits B, then B hits C, all within one step: equal masses, elastic → only C moves on
    const sim = kinematic('bounce', 1, 1);
    sim.addBody(def(1, { x: -100, y: 0, z: 0 }, { x: 300, y: 0, z: 0 }, R10, { id: 'a' }));
    sim.addBody(def(1, { x: 0, y: 0, z: 0 }, undefined, R10, { id: 'b' }));
    sim.addBody(def(1, { x: 30, y: 0, z: 0 }, undefined, R10, { id: 'c' }));
    sim.step();
    expect(sim.getBody('a')!.velocity.x).toBeCloseTo(0, 9);
    expect(sim.getBody('b')!.velocity.x).toBeCloseTo(0, 9);
    expect(sim.getBody('c')!.velocity.x).toBeCloseTo(300, 9);
    close(momentum(sim), { x: 300, y: 0, z: 0 }, 300);
    // nobody overlaps
    const [a, b, c] = ['a', 'b', 'c'].map((id) => sim.getBody(id)!.position);
    expect(dist(a, b)).toBeGreaterThanOrEqual(20);
    expect(dist(b, c)).toBeGreaterThanOrEqual(20);
  });

  it('several merges in one step: a body sweeping through two others swallows both', () => {
    const sim = kinematic('merge', 1, 1);
    sim.addBody(def(4, { x: -1000, y: 0, z: 0 }, { x: 3000, y: 0, z: 0 }, R10, { id: 'a' }));
    sim.addBody(def(1, { x: 0, y: 5, z: 0 }, undefined, R10, { id: 'b' }));
    sim.addBody(def(1, { x: 1000, y: 0, z: -5 }, undefined, R10, { id: 'c' }));
    sim.addBody(def(1, { x: 0, y: 500, z: 0 }, undefined, R10, { id: 'far' }));
    let merges = 0;
    sim.onMerge = () => merges++;
    sim.step();
    expect(merges).toBe(2);
    expect(sim.bodies.length).toBe(2);
    expect(sim.getBody('far')).toBeDefined();
    close(momentum(sim), { x: 12000, y: 0, z: 0 }, 12000);
  });

  it('a bounce is a single event: no repeated impulses while the bodies separate', () => {
    const sim = new Simulation({ G: 0, dt: 0.01, collisionMode: 'bounce', restitution: 0.3 });
    sim.addBody(def(1, { x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, R10, { id: 'a' }));
    sim.addBody(def(1, { x: 25, y: 0, z: 0 }, undefined, R10, { id: 'b' }));
    const vrel: number[] = [];
    for (let i = 0; i < 200; i++) {
      sim.step();
      vrel.push(sim.getBody('b')!.velocity.x - sim.getBody('a')!.velocity.x);
    }
    // relative velocity jumps once from −10 to +3 (contact after 0.5 s) and then stays
    const changes = vrel.filter((v, i) => i > 0 && v !== vrel[i - 1]).length;
    expect(changes).toBe(1);
    expect(vrel[vrel.length - 1]).toBeCloseTo(3, 12);
  });

  it('with gravity: two planets falling together merge or bounce, conserving momentum', () => {
    for (const mode of ['merge', 'bounce'] as const) {
      const sim = new Simulation({ dt: 600, collisionMode: mode, restitution: 0.5 });
      sim.addBody(def(6e24, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 1.08e21));
      sim.addBody(def(7e22, { x: 4e7, y: 3e6, z: -2e6 }, { x: -3000, y: 0, z: 0 }, 2.2e19));
      const p0 = momentum(sim);
      let events = 0;
      sim.onMerge = () => events++;
      for (let i = 0; i < 400; i++) sim.step();
      if (mode === 'merge') expect(events).toBe(1);
      const p1 = momentum(sim);
      close(p1, p0, 7e22 * 3000, 1e-9);
      // bounced bodies never end a step inside each other
      if (mode === 'bounce') {
        const [a, b] = sim.bodies;
        expect(dist(a.position, b.position)).toBeGreaterThanOrEqual(a.radius + b.radius);
      }
    }
  });

  it('black holes swallow a body crossing the horizon within a step, in every mode', () => {
    for (const mode of ['pass', 'merge', 'bounce'] as const) {
      const sim = new Simulation({ G: 0, dt: 1, collisionMode: mode });
      sim.addBody(def(2e31, { x: 0, y: 0, z: 0 }, undefined, 1, { type: 'blackhole', id: 'bh' }));
      // 29.5 km horizon; the rock crosses it from 1e6 m to −1e6 m in one step, 10 km off-centre
      sim.addBody(def(1e20, { x: 1e6, y: 1e4, z: 0 }, { x: -2e6, y: 0, z: 0 }, 1));
      sim.step();
      expect(sim.bodies.length).toBe(1);
      expect(sim.bodies[0].isBlackHole).toBe(true);
    }
  });

  it('the collision radius is the physical radius, not the on-screen minimum size', () => {
    // two 1 m bodies passing 2.5 m apart: no collision however large they are drawn
    const sim = kinematic('merge');
    sim.addBody(def(1, { x: -500, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }, volumeFromRadius(1)));
    sim.addBody(def(1, { x: 0, y: 2.5, z: 0 }, undefined, volumeFromRadius(1)));
    for (let i = 0; i < 10; i++) sim.step();
    expect(sim.bodies.length).toBe(2);
  });

  it('is deterministic', () => {
    const run = () => {
      const sim = new Simulation({ dt: 600, collisionMode: 'bounce', restitution: 0.7 });
      const data = EXAMPLES.find((x) => x.name.startsWith('100-body'))!.build();
      restoreSimulation(sim, data);
      sim.setParams({ collisionMode: 'bounce', restitution: 0.7 });
      for (let i = 0; i < 300; i++) sim.step();
      return sim.bodies.map((b) => [b.position.x, b.position.y, b.position.z, b.velocity.x]);
    };
    expect(run()).toEqual(run());
  });
});

describe('Adaptive substepping for close encounters', () => {
  function flyby(adaptive: boolean, dt: number) {
    // two suns passing ~7 × 10⁸ m apart (one solar radius), as point masses
    const sim = new Simulation({ dt, collisionMode: 'pass', adaptiveSubsteps: adaptive });
    sim.addBody(def(2e30, { x: 0, y: 0, z: 0 }, undefined, 1));
    sim.addBody(def(2e30, { x: -5e10, y: 1e10, z: 0 }, { x: 6e4, y: 0, z: 0 }, 1));
    const E0 = computeStatistics(sim.bodies, G, 0).mechanicalEnergy;
    let maxK = 1;
    for (let i = 0; i < Math.round(3e6 / dt); i++) {
      sim.step();
      maxK = Math.max(maxK, sim.lastSubsteps);
    }
    const E1 = computeStatistics(sim.bodies, G, 0).mechanicalEnergy;
    return { err: Math.abs((E1 - E0) / E0), maxK };
  }

  it('a close flyby with a coarse step keeps its energy only with substepping', () => {
    const fixed = flyby(false, 3600);
    const adaptive = flyby(true, 3600);
    // fixed 1-hour step: the encounter is mangled (energy error ≈ 150 × |E|)
    expect(fixed.err).toBeGreaterThan(1);
    // substepped: ≈ 3 × 10⁻³ of this nearly unbound pair's small total energy, i.e. ≈ 10⁻⁵ of the
    // potential energy at closest approach (Velocity Verlet with ~37 substeps per free-fall time)
    expect(adaptive.err).toBeLessThan(0.01);
    expect(adaptive.err).toBeLessThan(fixed.err * 1e-4);
    expect(adaptive.maxK).toBeGreaterThan(1);
    expect(adaptive.maxK).toBeLessThanOrEqual(MAX_SUBSTEPS);
  });

  it('well-resolved systems take exactly one substep (results unchanged)', () => {
    const data = EXAMPLES.find((x) => x.name === 'Sun, Earth and Moon')!.build();
    const sim = new Simulation();
    restoreSimulation(sim, data);
    for (let i = 0; i < 500; i++) {
      sim.step();
      expect(sim.lastSubsteps).toBe(1);
    }
  });

  it('substeps keep the render interpolation over the whole step', () => {
    const sim = new Simulation({ dt: 3600, collisionMode: 'pass' });
    sim.addBody(def(2e30, { x: 0, y: 0, z: 0 }, undefined, 1, { id: 'a' }));
    sim.addBody(def(2e30, { x: 2e9, y: 0, z: 0 }, { x: 0, y: 1e5, z: 0 }, 1, { id: 'b' }));
    const before = { ...sim.getBody('b')!.position };
    sim.step();
    expect(sim.lastSubsteps).toBeGreaterThan(1);
    expect(sim.getBody('b')!.prevPosition).toEqual(before);
  });
});
