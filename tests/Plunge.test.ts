import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/physics/Simulation';
import { plungeRadius } from '../src/physics/Kerr';
import { C_LIGHT as c, G } from '../src/physics/constants';
import { blackHoleVolume } from '../src/objects/CelestialBody';
import { DEFAULT_SETTINGS } from '../src/settings';
import { parseSaveJSON } from '../src/storage/SaveManager';
import { snapshotSimulation } from '../src/storage/serialize';
import { EXAMPLES } from '../src/storage/examples';
import { def } from './helpers';

const SUN = 1.989e30;
const rg = (M: number) => (G * M) / (c * c);

describe('Relativity is always on', () => {
  it('is on by default, and turned on for saves made when it was optional', () => {
    expect(DEFAULT_SETTINGS.relativity).toBe(true);
    const old = snapshotSimulation(new Simulation(), { ...DEFAULT_SETTINGS, relativity: false }, 'old');
    expect(old.settings.relativity).toBe(false);
    expect(parseSaveJSON(JSON.stringify(old)).settings.relativity).toBe(true);
  });

  it('every example runs with relativity', () => {
    for (const ex of EXAMPLES) expect(ex.build().settings.relativity, ex.name).toBe(true);
  });
});

describe('Relativistic plunge (point of no return)', () => {
  const M = 10 * SUN;
  const at = (l: number) => {
    // relative orbit at r = 100 GM/c² moving tangentially with specific angular momentum ℓ GM/c
    const r = 100 * rg(M);
    return plungeRadius(M, { x: r, y: 0, z: 0 }, { x: 0, y: (l * G * M) / (c * r), z: 0 }, G, c) / rg(M);
  };
  it('follows the Schwarzschild effective potential (harmonic r = Schwarzschild r − GM/c²)', () => {
    expect(at(0)).toBeCloseTo(5, 12); // no barrier: the ISCO, r = 6
    expect(at(Math.sqrt(12))).toBeCloseTo(5, 12); // the ISCO itself
    expect(at(4)).toBeCloseTo(3, 12); // marginally bound orbit, r = 4
    expect(at(1e4)).toBeCloseTo(2, 5); // photon sphere, r = 3
  });

  /** A small body falling from 1000 GM/c² at the parabolic speed with angular momentum ℓ GM/c. */
  const flyby = (l: number, relativity: boolean) => {
    const sim = new Simulation({ dt: 1e-4, collisionMode: 'merge', relativity });
    sim.addBody(def(M, { x: 0, y: 0, z: 0 }, undefined, blackHoleVolume(M), { type: 'blackhole', id: 'bh' }));
    const r = 1000 * rg(M);
    const v = Math.sqrt((2 * G * M) / r);
    const b = (l * G * M) / (c * v); // impact parameter
    sim.addBody(def(1, { x: -Math.sqrt(r * r - b * b), y: b, z: 0 }, { x: v, y: 0, z: 0 }, 1e-3, { id: 'rock' }));
    while (sim.bodies.length > 1 && sim.time < 4) expect(sim.step()).toBe(true);
    return sim.bodies.length === 1;
  };

  it('captures a body whose angular momentum is below the critical 4GM/c, which Newtonian gravity would let escape', () => {
    expect(flyby(3, true)).toBe(true);
    // Newtonian periapsis ℓ²/2 = 4.5 GM/c², outside the 2GM/c² horizon
    expect(flyby(3, false)).toBe(false);
  });

  it('lets a body with more angular momentum swing past', () => {
    expect(flyby(6, true)).toBe(false);
  });
});
