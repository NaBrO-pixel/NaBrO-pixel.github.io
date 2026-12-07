import { describe, expect, it } from 'vitest';
import { SaveManager, ValidationError, parseSaveJSON, validateSaveData } from '../src/storage/SaveManager';
import { restoreSimulation, snapshotSimulation } from '../src/storage/serialize';
import { Simulation } from '../src/physics/Simulation';
import { DEFAULT_SETTINGS } from '../src/settings';
import { def } from './helpers';

class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
}

function makeSim() {
  const sim = new Simulation({ dt: 120, softening: 10, collisionMode: 'bounce', restitution: 0.4 });
  sim.addBody(def(1.989e30, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 1.4e27, { name: 'Sun', type: 'star', color: '#ffcc00' }));
  sim.addBody(def(5.972e24, { x: 1.496e11, y: 0, z: 0 }, { x: 0, y: 29780, z: 100 }, 1.08e21, { name: 'Earth', color: '#3366ff' }));
  for (let i = 0; i < 50; i++) sim.step();
  return sim;
}

describe('Saving and loading (TEST 10)', () => {
  it('round-trips every body property, initial conditions, time and settings', () => {
    const sim = makeSim();
    sim.setParams({ relativity: true }); // as in the app, where relativity is always on
    const settings = { ...DEFAULT_SETTINGS, timestep: 120, softening: 10, collisionMode: 'bounce' as const, restitution: 0.4, speedMultiplier: 5, showVelocity: true, showGrid: false };
    const json = JSON.stringify(snapshotSimulation(sim, settings, 'My system'));
    const data = parseSaveJSON(json);
    const loaded = new Simulation();
    restoreSimulation(loaded, data);
    expect(data.settings).toEqual(settings);
    expect(loaded.params.dt).toBe(120);
    expect(loaded.params.collisionMode).toBe('bounce');
    expect(loaded.params.restitution).toBe(0.4);
    expect(loaded.params.softening).toBe(10);
    expect(loaded.time).toBe(sim.time);
    expect(loaded.bodies.length).toBe(2);
    sim.bodies.forEach((b, i) => {
      const l = loaded.bodies[i];
      expect(l.id).toBe(b.id);
      expect(l.name).toBe(b.name);
      expect(l.type).toBe(b.type);
      expect(l.color).toBe(b.color);
      expect(l.mass).toBe(b.mass);
      expect(l.volume).toBe(b.volume);
      expect(l.position).toEqual(b.position);
      expect(l.velocity).toEqual(b.velocity);
      expect(l.initialPosition).toEqual(b.initialPosition);
      expect(l.initialVelocity).toEqual(b.initialVelocity);
    });
    // continuing the loaded simulation gives the same trajectory as the original
    for (let i = 0; i < 20; i++) {
      sim.step();
      loaded.step();
    }
    expect(loaded.bodies[1].position).toEqual(sim.bodies[1].position);
    // reset of the loaded simulation goes back to the original initial conditions
    loaded.reset();
    expect(loaded.bodies[1].position).toEqual({ x: 1.496e11, y: 0, z: 0 });
  });

  it('stores autosaves and named slots in localStorage', () => {
    const storage = new MemoryStorage();
    const mgr = new SaveManager(storage);
    const data = snapshotSimulation(makeSim(), DEFAULT_SETTINGS, 'A');
    mgr.writeAutosave(data);
    expect(mgr.readAutosave()?.simulation.bodies.length).toBe(2);
    mgr.saveSlot('first', data);
    mgr.saveSlot('second', data);
    expect(mgr.listSlots().map((s) => s.name).sort()).toEqual(['first', 'second']);
    expect(mgr.loadSlot('first').name).toBe('first');
    mgr.deleteSlot('first');
    expect(mgr.listSlots().length).toBe(1);
  });

  it('rejects invalid or malicious files', () => {
    const good = snapshotSimulation(makeSim(), DEFAULT_SETTINGS);
    expect(() => parseSaveJSON('not json')).toThrow(ValidationError);
    expect(() => validateSaveData({ ...good, format: 'other' })).toThrow(/format/);
    const bad = (mut: (d: any) => void) => {
      const d = JSON.parse(JSON.stringify(good));
      mut(d);
      return () => validateSaveData(d);
    };
    expect(bad((d) => (d.simulation.bodies[0].mass = -1))).toThrow(/mass/);
    expect(bad((d) => (d.simulation.bodies[0].volume = 0))).toThrow(/volume/);
    expect(bad((d) => (d.simulation.bodies[0].position.x = 'NaN'))).toThrow(/position/);
    expect(bad((d) => (d.simulation.bodies[0].color = 'javascript:alert(1)'))).toThrow(/color/);
    expect(bad((d) => (d.simulation.bodies[0].type = 'spaceship'))).toThrow(/type/);
    expect(bad((d) => (d.simulation.bodies[1].id = d.simulation.bodies[0].id))).toThrow(/duplicate/);
    expect(bad((d) => (d.settings.timestep = 0))).toThrow(/timestep/);
    expect(bad((d) => (d.settings.collisionMode = 'explode'))).toThrow(/collision/);
    // unknown fields are dropped, not executed or kept
    const d = JSON.parse(JSON.stringify(good));
    d.simulation.bodies[0].onload = 'alert(1)';
    d.evil = '<script>';
    const clean = validateSaveData(d) as any;
    expect(clean.evil).toBeUndefined();
    expect(clean.simulation.bodies[0].onload).toBeUndefined();
  });
});
