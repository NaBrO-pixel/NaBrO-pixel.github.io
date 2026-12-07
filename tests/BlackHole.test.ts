import { describe, expect, it } from 'vitest';
import { CollisionSystem, closestApproachSq } from '../src/physics/CollisionSystem';
import { Simulation } from '../src/physics/Simulation';
import { C_LIGHT, G } from '../src/physics/constants';
import { blackHoleVolume, schwarzschildRadius } from '../src/objects/CelestialBody';
import { BODY_PRESETS, validateDefinition } from '../src/objects/BodyFactory';
import { EXAMPLES } from '../src/storage/examples';
import { parseSaveJSON } from '../src/storage/SaveManager';
import { restoreSimulation, snapshotSimulation } from '../src/storage/serialize';
import { DEFAULT_SETTINGS } from '../src/settings';
import { body, def } from './helpers';

const SUN = 1.989e30;
const momentum = (bs: { mass: number; velocity: { x: number; y: number; z: number } }[]) =>
  bs.reduce((p, b) => ({ x: p.x + b.mass * b.velocity.x, y: p.y + b.mass * b.velocity.y, z: p.z + b.mass * b.velocity.z }), { x: 0, y: 0, z: 0 });

describe('Black holes', () => {
  it('event-horizon radius is r_s = 2GM/c² (≈ 2.95 km for one solar mass)', () => {
    expect(schwarzschildRadius(SUN)).toBeCloseTo((2 * G * SUN) / (C_LIGHT * C_LIGHT), 6);
    expect(schwarzschildRadius(SUN)).toBeGreaterThan(2950);
    expect(schwarzschildRadius(SUN)).toBeLessThan(2956);
    expect(schwarzschildRadius(10 * SUN) / schwarzschildRadius(SUN)).toBeCloseTo(10, 12);
  });

  it('a black hole’s volume and radius are set by its mass, whatever volume is given', () => {
    const bh = body(10 * SUN, { x: 0, y: 0, z: 0 }, undefined, 1e30, { type: 'blackhole' });
    expect(bh.radius).toBeCloseTo(schwarzschildRadius(10 * SUN), 3);
    expect(bh.volume).toBeCloseTo(blackHoleVolume(10 * SUN), -3);
    expect(bh.density).toBeGreaterThan(1e17); // far denser than any ordinary body
  });

  it('editing a black hole’s mass moves its horizon, also in the initial conditions', () => {
    const sim = new Simulation();
    const d = def(10 * SUN, { x: 0, y: 0, z: 0 }, undefined, 1, { type: 'blackhole' });
    sim.addBody(d);
    expect(sim.initialConfig[0].volume).toBeCloseTo(blackHoleVolume(10 * SUN), -3);
    sim.updateBody(d.id, { mass: 20 * SUN }, false);
    expect(sim.bodies[0].radius).toBeCloseTo(schwarzschildRadius(20 * SUN), 3);
    sim.reset();
    expect(sim.bodies[0].radius).toBeCloseTo(schwarzschildRadius(20 * SUN), 3);
    // turning a planet into a black hole collapses it to its horizon
    const p = def(5.972e24, { x: 1e9, y: 0, z: 0 }, undefined, 1.08321e21);
    sim.addBody(p);
    sim.updateBody(p.id, { type: 'blackhole' }, false);
    expect(sim.getBody(p.id)!.radius).toBeCloseTo(schwarzschildRadius(5.972e24), 6); // ≈ 8.9 mm
  });

  it('swallows a body touching the horizon in every collision mode, conserving mass and momentum', () => {
    for (const mode of ['pass', 'merge', 'bounce'] as const) {
      const bh = body(10 * SUN, { x: 0, y: 0, z: 0 }, { x: 0, y: 1000, z: 0 }, 1, { type: 'blackhole', name: 'BH' });
      const star = body(SUN, { x: 1e5, y: 0, z: 0 }, { x: -5e4, y: 0, z: 0 }, 1.412e27, { type: 'star', name: 'Star' });
      const p0 = momentum([bh, star]);
      const res = new CollisionSystem().process([bh, star], mode, 1);
      expect(res.merges.length).toBe(1);
      expect(res.bodies.length).toBe(1);
      const m = res.bodies[0];
      expect(m.type).toBe('blackhole');
      expect(m.name).toBe('BH');
      expect(m.mass).toBe(11 * SUN);
      expect(m.radius).toBeCloseTo(schwarzschildRadius(11 * SUN), 3);
      const p1 = momentum([m]);
      expect(p1.x).toBeCloseTo(p0.x, -20);
      expect(p1.y).toBeCloseTo(p0.y, -20);
    }
  });

  it('the black hole survives even when it absorbs a heavier body', () => {
    const bh = body(SUN, { x: 0, y: 0, z: 0 }, undefined, 1, { type: 'blackhole', name: 'BH' });
    const star = body(5 * SUN, { x: 1e3, y: 0, z: 0 }, undefined, 1e27, { type: 'star', name: 'Big star' });
    const res = new CollisionSystem().process([bh, star], 'merge', 1);
    expect(res.bodies[0].type).toBe('blackhole');
    expect(res.bodies[0].name).toBe('BH');
  });

  it('ordinary bodies still pass through each other in pass-through mode when a black hole is present', () => {
    const bh = body(SUN, { x: 1e12, y: 0, z: 0 }, undefined, 1, { type: 'blackhole' });
    const a = body(1e24, { x: 0, y: 0, z: 0 }, undefined, 1e21);
    const b = body(1e24, { x: 1e5, y: 0, z: 0 }, undefined, 1e21);
    const res = new CollisionSystem().process([bh, a, b], 'pass', 1);
    expect(res.merges.length).toBe(0);
    expect(res.bodies.length).toBe(3);
  });

  it('a fast body that crosses the horizon within one step is still captured (swept test)', () => {
    const bh = body(10 * SUN, { x: 0, y: 0, z: 0 }, undefined, 1, { type: 'blackhole' });
    const rock = body(1e10, { x: 1e8, y: 10, z: 0 }, undefined, 1);
    rock.prevPosition = { x: -1e8, y: 10, z: 0 }; // jumped straight past the 30 km horizon
    expect(closestApproachSq(bh, rock)).toBeCloseTo(100, 3);
    const res = new CollisionSystem().process([bh, rock], 'pass', 1);
    expect(res.merges.length).toBe(1);
    // ...but a body that stayed far away is not
    const far = body(1e10, { x: 1e8, y: 1e7, z: 0 }, undefined, 1);
    far.prevPosition = { x: -1e8, y: 1e7, z: 0 };
    expect(new CollisionSystem().process([bh, far], 'pass', 1).merges.length).toBe(0);
  });

  it('black-hole presets are valid and the example swallows its red dwarf while the other stars keep orbiting', () => {
    const presets = BODY_PRESETS.filter((p) => p.type === 'blackhole');
    expect(presets.length).toBeGreaterThanOrEqual(2);
    for (const p of presets) {
      expect(validateDefinition({ ...p, name: 'x', position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } }).ok).toBe(true);
    }
    const data = EXAMPLES.find((e) => e.name === 'Black hole with stars')!.build();
    const sim = new Simulation();
    restoreSimulation(sim, data);
    const swallowed: string[] = [];
    sim.onMerge = (m) => swallowed.push(...m.removed.map((b) => b.name));
    for (let i = 0; i < 288 * 60; i++) expect(sim.step()).toBe(true); // 60 days, dt = 300 s
    expect(swallowed).toContain('Doomed red dwarf');
    expect(sim.bodies.map((b) => b.name).sort()).toEqual(['Black hole', 'Blue star', 'Yellow star']);
    const bh = sim.bodies.find((b) => b.type === 'blackhole')!;
    const blue = sim.bodies.find((b) => b.name === 'Blue star')!;
    const r = Math.hypot(blue.position.x - bh.position.x, blue.position.y - bh.position.y, blue.position.z - bh.position.z);
    expect(r / 7.48e10).toBeGreaterThan(0.95); // still on its ~0.5 AU orbit
    expect(r / 7.48e10).toBeLessThan(1.05);
  });

  it('the black-hole type survives save and load', () => {
    const sim = new Simulation();
    sim.addBody(def(4e6 * SUN, { x: 0, y: 0, z: 0 }, undefined, 1, { type: 'blackhole', name: 'Sgr A*' }));
    const loaded = new Simulation();
    restoreSimulation(loaded, parseSaveJSON(JSON.stringify(snapshotSimulation(sim, DEFAULT_SETTINGS, 'bh'))));
    expect(loaded.bodies[0].type).toBe('blackhole');
    expect(loaded.bodies[0].radius).toBeCloseTo(schwarzschildRadius(4e6 * SUN), 0);
  });
});
