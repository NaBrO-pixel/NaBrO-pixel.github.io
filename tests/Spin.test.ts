import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/physics/Simulation';
import { addSpinOrbitAccelerations } from '../src/physics/GravityEngine';
import {
  ergosphereRadius,
  hawkingTemperature,
  horizonAngularVelocity,
  horizonRadius,
  irreducibleMass,
  iscoEnergy,
  iscoRadiusRg,
  kerrRingdown,
  mergerRemnant,
} from '../src/physics/Kerr';
import { C_LIGHT as c, G } from '../src/physics/constants';
import { blackHoleVolume, CelestialBody } from '../src/objects/CelestialBody';
import { parseSaveJSON } from '../src/storage/SaveManager';
import { restoreSimulation, snapshotSimulation } from '../src/storage/serialize';
import { EXAMPLES } from '../src/storage/examples';
import { DEFAULT_SETTINGS } from '../src/settings';
import { body, def } from './helpers';

const SUN = 1.989e30;
const rg = (M: number) => (G * M) / (c * c);
const Z = { x: 0, y: 0, z: 1 };
const scale = (v: { x: number; y: number; z: number }, k: number) => ({ x: v.x * k, y: v.y * k, z: v.z * k });

describe('Kerr black holes: exact geometry', () => {
  const M = 10 * SUN;
  it('horizon shrinks from 2GM/c² (no spin) towards GM/c² (maximal spin)', () => {
    expect(horizonRadius(M, 0, G, c) / rg(M)).toBeCloseTo(2, 12);
    expect(horizonRadius(M, 0.6, G, c) / rg(M)).toBeCloseTo(1.8, 12);
    expect(horizonRadius(M, 1, G, c) / rg(M)).toBeCloseTo(1, 12);
    // ergosphere: touches the horizon at the poles, 2GM/c² at the equator
    expect(ergosphereRadius(M, 0.9, 0, G, c)).toBeCloseTo(horizonRadius(M, 0.9, G, c), 3);
    expect(ergosphereRadius(M, 0.9, Math.PI / 2, G, c) / rg(M)).toBeCloseTo(2, 12);
  });

  it('ISCO: 6 GM/c² without spin, 1 (prograde) and 9 (retrograde) at maximal spin, 1.24 at 0.998', () => {
    expect(iscoRadiusRg(0)).toBeCloseTo(6, 12);
    expect(iscoRadiusRg(1)).toBeCloseTo(1, 6);
    expect(iscoRadiusRg(-1)).toBeCloseTo(9, 6);
    expect(iscoRadiusRg(0.998)).toBeCloseTo(1.237, 2);
    // radiative efficiency of a thin disc: 5.7 % (Schwarzschild) to 32 % (Thorne limit)
    expect(1 - iscoEnergy(0)).toBeCloseTo(1 - Math.sqrt(8 / 9), 12);
    expect(1 - iscoEnergy(0.998)).toBeCloseTo(0.32, 2);
  });

  it('horizon angular velocity, irreducible mass and Hawking temperature', () => {
    // maximal spin: Ω_H = c³/(2GM), M_irr = M/√2 (29 % of the mass is rotational energy)
    expect(horizonAngularVelocity(M, 1, G, c)).toBeCloseTo((c * c * c) / (2 * G * M), 6);
    expect(horizonAngularVelocity(M, 0, G, c)).toBe(0);
    expect(irreducibleMass(M, 1) / M).toBeCloseTo(Math.SQRT1_2, 12);
    expect(irreducibleMass(M, 0)).toBe(M);
    // T = ħc³/(8πGMk) = 6.17 × 10⁻⁸ K for one solar mass; zero for an extremal hole
    expect(hawkingTemperature(SUN, 0, G, c)).toBeCloseTo(6.17e-8, 9);
    expect(hawkingTemperature(SUN, 1, G, c)).toBe(0);
  });

  it('Kerr ringdown: exact at χ = 0, higher pitch and longer ring with spin', () => {
    const s = kerrRingdown(M, 0, G, c);
    const tM = (G * M) / c ** 3;
    expect(2 * Math.PI * s.frequency * tM).toBeCloseTo(0.37367, 5);
    expect(tM / s.tau).toBeCloseTo(0.08896, 5);
    const k = kerrRingdown(M, 0.9, G, c);
    // Leaver's exact χ = 0.9 mode: Mω = 0.6716 − 0.0649 i
    expect(2 * Math.PI * k.frequency * tM).toBeGreaterThan(0.66);
    expect(2 * Math.PI * k.frequency * tM).toBeLessThan(0.69);
    expect(tM / k.tau).toBeGreaterThan(0.062);
    expect(tM / k.tau).toBeLessThan(0.068);
  });

  it('a spinning black hole body has the Kerr horizon as its radius', () => {
    const b = new CelestialBody(def(M, { x: 0, y: 0, z: 0 }, undefined, 1, { type: 'blackhole', spin: { x: 0, y: 0, z: 0.6 } }));
    expect(b.radius / rg(M)).toBeCloseTo(1.8, 9);
    expect(b.volume).toBeCloseTo(blackHoleVolume(M, 0.6), -10);
    // above the Thorne limit: clamped to 0.998, direction kept
    b.setSpin({ x: 0, y: 3, z: 0 });
    expect(b.spin.y).toBeCloseTo(0.998, 12);
    // only black holes spin
    const star = new CelestialBody(def(SUN, { x: 0, y: 0, z: 0 }, undefined, 1e27, { spin: { x: 0, y: 0, z: 0.5 } }));
    expect(star.spinMagnitude).toBe(0);
  });
});

describe('Black-hole mergers (numerical-relativity fits)', () => {
  it('equal non-spinning masses: remnant spin 0.686, 4.8 % of the mass radiated', () => {
    const r = mergerRemnant({ m1: 1, m2: 1, chi1: { x: 0, y: 0, z: 0 }, chi2: { x: 0, y: 0, z: 0 }, orbitalAxis: Z });
    expect(Math.hypot(r.chi.x, r.chi.y, r.chi.z)).toBeCloseTo(0.686, 2);
    expect(r.chi.z).toBeGreaterThan(0); // along the orbital angular momentum
    expect(r.radiated / 2).toBeCloseTo(0.048, 3);
  });

  it('GW150914 (36 + 29 M☉): about 62 M☉ spinning at about 0.68', () => {
    const r = mergerRemnant({ m1: 36 * SUN, m2: 29 * SUN, chi1: { x: 0, y: 0, z: 0 }, chi2: { x: 0, y: 0, z: 0 }, orbitalAxis: Z });
    expect(r.mass / SUN).toBeGreaterThan(61.5);
    expect(r.mass / SUN).toBeLessThan(62.5);
    expect(r.chi.z).toBeGreaterThan(0.66);
    expect(r.chi.z).toBeLessThan(0.7);
  });

  it('aligned spins spin the remnant up and radiate more; anti-aligned spins do the opposite', () => {
    const run = (s: number) => mergerRemnant({ m1: 1, m2: 1, chi1: scale(Z, s), chi2: scale(Z, s), orbitalAxis: Z });
    const up = run(0.8), none = run(0), down = run(-0.8);
    expect(up.chi.z).toBeGreaterThan(0.85); // simulations: ≈ 0.89
    expect(down.chi.z).toBeLessThan(0.5); // ≈ 0.42
    expect(up.radiated).toBeGreaterThan(none.radiated);
    expect(down.radiated).toBeLessThan(none.radiated);
    // swapping the bodies changes nothing
    const a = mergerRemnant({ m1: 3, m2: 1, chi1: { x: 0.5, y: 0, z: 0 }, chi2: { x: 0, y: 0.2, z: 0.1 }, orbitalAxis: Z });
    const b = mergerRemnant({ m1: 1, m2: 3, chi1: { x: 0, y: 0.2, z: 0.1 }, chi2: { x: 0.5, y: 0, z: 0 }, orbitalAxis: Z });
    expect(a.chi).toEqual(b.chi);
    expect(a.mass).toBe(b.mass);
  });

  it('in the simulation, a merger with gravitational waves leaves a spinning Kerr remnant', () => {
    const data = EXAMPLES.find((x) => x.name.startsWith('Binary black hole merger'))!.build();
    const sim = new Simulation();
    restoreSimulation(sim, data);
    let radiated = 0;
    sim.onMerge = (e) => (radiated = e.radiatedMass ?? 0);
    while (sim.bodies.length > 1 && sim.time < 6) sim.step();
    const rem = sim.bodies[0];
    expect(rem.spinMagnitude).toBeGreaterThan(0.66);
    expect(rem.spinMagnitude).toBeLessThan(0.7);
    expect(radiated / SUN).toBeGreaterThan(2.5);
    expect(radiated / SUN).toBeLessThan(3.5);
    expect(rem.radius).toBeCloseTo(horizonRadius(rem.mass, rem.spinMagnitude, G, c), -1);
    // the remnant rings at the Kerr mode of its own mass and spin
    expect(sim.gwRingdown!.frequency).toBeCloseTo(kerrRingdown(rem.mass, rem.spinMagnitude, G, c).frequency, 6);
  });

  it('without gravitational waves, angular momentum is conserved into the spin (up to the Thorne limit)', () => {
    const M = 10 * SUN;
    const sim = new Simulation({ dt: 1e-5, collisionMode: 'merge' });
    sim.addBody(def(M, { x: 0, y: 0, z: 0 }, undefined, 1, { type: 'blackhole', id: 'bh' }));
    // a star grazing the hole with orbital angular momentum along +Z
    const r = 2e4; // inside the 29.5 km horizon: the star falls in
    sim.addBody(def(1e30, { x: r, y: -1e6, z: 0 }, { x: 0, y: 3e7, z: 0 }, 1e3, { id: 'rock' }));
    const L = 1e30 * r * 3e7; // |r × v| about the hole, ignoring the tiny reduced-mass correction
    while (sim.bodies.length > 1 && sim.time < 1) sim.step();
    expect(sim.bodies.length).toBe(1);
    const bh = sim.bodies[0];
    expect(bh.isBlackHole).toBe(true);
    expect(bh.spin.z).toBeGreaterThan(0);
    // χ = cJ/(GM²) with J ≈ L (r × v is conserved along the way)
    expect(bh.spin.z / ((c * L) / (G * bh.mass * bh.mass))).toBeCloseTo(1, 1);
  });
});

/** Elements of the orbit of body 1 around body 0: inclination, node longitude, periapsis direction. */
function elements(sim: Simulation) {
  const [a, b] = sim.bodies;
  const r = { x: b.position.x - a.position.x, y: b.position.y - a.position.y, z: b.position.z - a.position.z };
  const v = { x: b.velocity.x - a.velocity.x, y: b.velocity.y - a.velocity.y, z: b.velocity.z - a.velocity.z };
  const h = { x: r.y * v.z - r.z * v.y, y: r.z * v.x - r.x * v.z, z: r.x * v.y - r.y * v.x };
  const node = Math.atan2(h.x, -h.y);
  const GM = G * (a.mass + b.mass);
  const rn = Math.hypot(r.x, r.y, r.z);
  // eccentricity vector e = v × h / GM − r̂
  const e = { x: (v.y * h.z - v.z * h.y) / GM - r.x / rn, y: (v.z * h.x - v.x * h.z) / GM - r.y / rn };
  return { node, peri: Math.atan2(e.y, e.x) };
}

describe('Frame dragging (1.5PN spin–orbit coupling)', () => {
  const M = 1e6 * SUN;
  const m = 1e-6 * M; // test body
  function orbit(chi: number, a: number, ecc: number, incl: number) {
    const sim = new Simulation({ dt: 1, relativity: true, collisionMode: 'pass' });
    const rp = a * (1 - ecc);
    const vp = Math.sqrt((G * (M + m) * (1 + ecc)) / rp);
    sim.addBody(def(M, { x: 0, y: 0, z: 0 }, undefined, 1, { type: 'blackhole', spin: { x: 0, y: 0, z: chi } }));
    sim.addBody(def(m, { x: rp, y: 0, z: 0 }, { x: 0, y: vp * Math.cos(incl), z: vp * Math.sin(incl) }));
    const period = 2 * Math.PI * Math.sqrt(a ** 3 / (G * (M + m)));
    sim.setParams({ dt: period / 4000 });
    return { sim, period };
  }
  const wrap = (d: number) => Math.atan2(Math.sin(d), Math.cos(d));

  it('the orbital plane precesses at the Lense–Thirring rate 2GJ/(c²a³)', () => {
    const chi = 0.9;
    const a = 100 * rg(M);
    const orbits = 10;
    const run = (spin: number) => {
      const { sim, period } = orbit(spin, a, 0, 0.5);
      const n0 = elements(sim).node;
      const steps = Math.round((orbits * period) / sim.params.dt);
      let rMin = Infinity, rMax = 0;
      for (let i = 0; i < steps; i++) {
        sim.step();
        const p = sim.bodies[1].position;
        const r = Math.hypot(p.x, p.y, p.z);
        rMin = Math.min(rMin, r);
        rMax = Math.max(rMax, r);
      }
      return { dNode: wrap(elements(sim).node - n0), t: steps * sim.params.dt, sma: (rMin + rMax) / 2, e: (rMax - rMin) / (rMax + rMin) };
    };
    const spin = run(chi);
    const noSpin = run(0);
    expect(Math.abs(noSpin.dNode)).toBeLessThan(1e-9);
    const J = (chi * G * M * M) / c;
    // the 1PN term makes the Newtonian "circular" start slightly eccentric: use the orbit actually followed
    const theory = ((2 * G * J) / (c * c * spin.sma ** 3 * (1 - spin.e ** 2) ** 1.5)) * spin.t;
    expect(spin.dNode).toBeGreaterThan(0); // the node is dragged round in the sense of the spin
    expect(spin.dNode / theory).toBeGreaterThan(0.97);
    expect(spin.dNode / theory).toBeLessThan(1.03);
  });

  it('prograde orbits precess less, retrograde more: Δϖ = −4GJ/(c²a³(1−e²)^{3/2}) per unit time in the equator', () => {
    // equatorial orbit: the longitude of periapsis ϖ = Ω + ω moves at 2GJ/… − 6GJ/… = −4GJ/(c²a³(1−e²)^{3/2})
    const chi = 0.9;
    // far enough out that the next post-Newtonian order (a GM/(c²a) correction: +8 % at 100 GM/c²,
    // +4 % at 200, +2 % at 400) stays within the tolerance
    const a = 400 * rg(M);
    const e = 0.5;
    const run = (spin: number) => {
      // (the 1PN orbit from these Newtonian starting values is wider than a: run until 8 passages)
      const { sim, period } = orbit(spin, a, e, 0);
      const steps = Math.round((40 * period) / sim.params.dt);
      // angle of each periapsis passage, refined with a parabola through the three samples around r_min
      const sample = () => {
        const p = sim.bodies[1].position, q = sim.bodies[0].position;
        return { r: Math.hypot(p.x - q.x, p.y - q.y), th: Math.atan2(p.y - q.y, p.x - q.x) };
      };
      const peri: number[] = [];
      const times: number[] = [];
      let rMin = Infinity, rMax = 0;
      let p2 = sample();
      sim.step();
      let p1 = sample();
      for (let i = 0; i < steps && peri.length < 8; i++) {
        sim.step();
        const p0 = sample();
        rMin = Math.min(rMin, p0.r);
        rMax = Math.max(rMax, p0.r);
        if (p1.r < p2.r && p1.r <= p0.r) {
          const x0 = wrap(p2.th - p1.th), x2 = wrap(p0.th - p1.th);
          const y0 = p2.r - p1.r, y2 = p0.r - p1.r;
          const den = 2 * (y0 * x2 - y2 * x0);
          peri.push(p1.th + (den !== 0 ? (y0 * x2 * x2 - y2 * x0 * x0) / den : 0));
          times.push(sim.time);
        }
        p2 = p1;
        p1 = p0;
      }
      let total = 0;
      for (let k = 1; k < peri.length; k++) total += wrap(peri[k] - peri[k - 1]);
      return { total, t: times[times.length - 1] - times[0], passages: peri.length, sma: (rMin + rMax) / 2, ecc: (rMax - rMin) / (rMax + rMin) };
    };
    const pro = run(chi);
    const none = run(0);
    const retro = run(-chi);
    expect(pro.passages).toBe(8);
    const J = (chi * G * M * M) / c;
    const rate = (-4 * G * J) / (c * c * none.sma ** 3 * (1 - none.ecc ** 2) ** 1.5);
    // per-unit-time rates; the difference removes the (much larger) 1PN Schwarzschild precession
    const dPro = pro.total / pro.t - none.total / none.t;
    const dRetro = retro.total / retro.t - none.total / none.t;
    expect(dPro / rate).toBeGreaterThan(0.95);
    expect(dPro / rate).toBeLessThan(1.05);
    expect(dRetro / -rate).toBeGreaterThan(0.95);
    expect(dRetro / -rate).toBeLessThan(1.05);
  });

  it('spin–orbit forces conserve momentum and vanish without spin', () => {
    const bodies = [
      { ...body(5e31, { x: 0, y: 0, z: 0 }, { x: 1e6, y: 0, z: 3e5 }), spin: { x: 0.3, y: -0.5, z: 0.6 } },
      { ...body(2e31, { x: 3e7, y: 1e7, z: -2e6 }, { x: -2e6, y: 4e6, z: 0 }), spin: { x: 0, y: 0.9, z: 0 } },
      { ...body(9e30, { x: -1e7, y: 4e7, z: 1e7 }, { x: 0, y: -1e6, z: 2e6 }), spin: { x: 0, y: 0, z: 0 } },
    ];
    for (const b of bodies) b.acceleration = { x: 0, y: 0, z: 0 };
    addSpinOrbitAccelerations(bodies, G, c, 0);
    const p = { x: 0, y: 0, z: 0 };
    let sc = 0;
    for (const b of bodies) {
      p.x += b.mass * b.acceleration.x;
      p.y += b.mass * b.acceleration.y;
      p.z += b.mass * b.acceleration.z;
      sc += b.mass * Math.hypot(b.acceleration.x, b.acceleration.y, b.acceleration.z);
    }
    expect(sc).toBeGreaterThan(0);
    expect(Math.hypot(p.x, p.y, p.z) / sc).toBeLessThan(1e-12);
    const still = bodies.map((b) => ({ ...b, spin: { x: 0, y: 0, z: 0 }, acceleration: { x: 0, y: 0, z: 0 } }));
    addSpinOrbitAccelerations(still, G, c, 0);
    expect(still.every((b) => b.acceleration.x === 0 && b.acceleration.y === 0 && b.acceleration.z === 0)).toBe(true);
  });
});

describe('Spin precession', () => {
  it('a tilted spin precesses about J = L + S at G(2 + 3m₂/2m₁)|J|/(c²r³), keeping |χ|, and J stays fixed', () => {
    const m1 = 30 * SUN, m2 = 20 * SUN, M = m1 + m2;
    const a = 30 * rg(M);
    const v = Math.sqrt((G * M) / a);
    const sim = new Simulation({ dt: 1e-5, relativity: true, collisionMode: 'pass' });
    const tilt = { x: Math.sin(1), y: 0, z: Math.cos(1) };
    sim.addBody(def(m1, { x: (-a * m2) / M, y: 0, z: 0 }, { x: 0, y: (-v * m2) / M, z: 0 }, 1, { type: 'blackhole', spin: scale(tilt, 0.9) }));
    sim.addBody(def(m2, { x: (a * m1) / M, y: 0, z: 0 }, { x: 0, y: (v * m1) / M, z: 0 }, 1, { type: 'blackhole' }));
    const period = 2 * Math.PI * Math.sqrt(a ** 3 / (G * M));
    sim.setParams({ dt: period / 3000 });
    const Ltot = () => {
      const [b1, b2] = sim.bodies;
      const L = { x: 0, y: 0, z: 0 };
      for (const b of [b1, b2]) {
        L.x += b.mass * (b.position.y * b.velocity.z - b.position.z * b.velocity.y);
        L.y += b.mass * (b.position.z * b.velocity.x - b.position.x * b.velocity.z);
        L.z += b.mass * (b.position.x * b.velocity.y - b.position.y * b.velocity.x);
      }
      return L;
    };
    const S = () => scale(sim.bodies[0].spin, (G * m1 * m1) / c);
    const J = () => {
      const L = Ltot(), s = S();
      return { x: L.x + s.x, y: L.y + s.y, z: L.z + s.z };
    };
    // dS₁/dt = k L_N × S₁ = k J × S₁ (J = L_N + S₁ conserved): S₁ precesses about J at k|J|,
    // k = G(2 + 3m₂/2m₁)/(c²r³); integrate k along the orbit actually followed
    const J0 = J();
    const Jn = Math.hypot(J0.x, J0.y, J0.z);
    const jh = scale(J0, 1 / Jn);
    // basis perpendicular to J
    const e1n = (() => { const t = { x: jh.y, y: -jh.x, z: 0 }; const n = Math.hypot(t.x, t.y); return scale(t, 1 / n); })();
    const e2 = { x: jh.y * e1n.z - jh.z * e1n.y, y: jh.z * e1n.x - jh.x * e1n.z, z: jh.x * e1n.y - jh.y * e1n.x };
    const azimuth = () => {
      const sp = sim.bodies[0].spin;
      return Math.atan2(sp.x * e2.x + sp.y * e2.y + sp.z * e2.z, sp.x * e1n.x + sp.y * e1n.y + sp.z * e1n.z);
    };
    const wrap = (d: number) => Math.atan2(Math.sin(d), Math.cos(d));
    let angle = 0;
    let expected = 0;
    let prev = azimuth();
    const steps = 3000 * 5;
    for (let i = 0; i < steps; i++) {
      const [b1, b2] = sim.bodies;
      const r = Math.hypot(b1.position.x - b2.position.x, b1.position.y - b2.position.y, b1.position.z - b2.position.z);
      expected += ((G * (2 + (3 * m2) / (2 * m1))) / (c * c * r ** 3)) * Jn * sim.params.dt;
      sim.step();
      const az = azimuth();
      angle += wrap(az - prev);
      prev = az;
    }
    const s = sim.bodies[0].spin;
    expect(Math.hypot(s.x, s.y, s.z)).toBeCloseTo(0.9, 10);
    expect(expected).toBeGreaterThan(0.3); // a clearly visible swing over 5 orbits
    expect(angle / expected).toBeGreaterThan(0.97);
    expect(angle / expected).toBeLessThan(1.03);
    // the total angular momentum keeps its direction while the spin swings round it
    const J1 = J();
    const jTilt = Math.acos(Math.min(1, (J0.x * J1.x + J0.y * J1.y + J0.z * J1.z) / (Jn * Math.hypot(J1.x, J1.y, J1.z))));
    const spinSwing = 2 * Math.sin(Math.min(Math.PI, Math.abs(angle)) / 2) * (((G * m1 * m1 * 0.9) / c) * Math.sin(1)) / Jn;
    expect(jTilt).toBeLessThan(0.1 * spinSwing);
  });

  it('spin only precesses with relativity on, and is saved, loaded and restored by RESET', () => {
    const make = (relativity: boolean) => {
      const sim = new Simulation({ dt: 1e-4, relativity });
      sim.addBody(def(30 * SUN, { x: 0, y: 0, z: 0 }, undefined, 1, { type: 'blackhole', id: 'A', spin: { x: 0.5, y: 0, z: 0.5 } }));
      sim.addBody(def(10 * SUN, { x: 2e6, y: 0, z: 0 }, { x: 0, y: 1e8, z: 0 }, 1, { type: 'blackhole', id: 'B' }));
      return sim;
    };
    const off = make(false);
    for (let i = 0; i < 100; i++) off.step();
    expect(off.getBody('A')!.spin).toEqual({ x: 0.5, y: 0, z: 0.5 });
    const on = make(true);
    for (let i = 0; i < 100; i++) on.step();
    expect(on.getBody('A')!.spin.y).not.toBe(0);
    const json = JSON.stringify(snapshotSimulation(on, DEFAULT_SETTINGS, 's'));
    const loaded = new Simulation();
    restoreSimulation(loaded, parseSaveJSON(json));
    // the save holds the current (precessed) spin, and the initial one for RESET
    expect(loaded.getBody('A')!.spin).toEqual(on.getBody('A')!.spin);
    expect(loaded.getBody('B')!.spinMagnitude).toBe(0);
    loaded.reset();
    expect(loaded.getBody('A')!.spin).toEqual({ x: 0.5, y: 0, z: 0.5 });
    on.reset();
    expect(on.getBody('A')!.spin).toEqual({ x: 0.5, y: 0, z: 0.5 });
    // |χ| > 1 would be a naked singularity: rejected on load
    const data = JSON.parse(json);
    data.simulation.bodies[0].spin = { x: 0, y: 0, z: 1.2 };
    expect(() => parseSaveJSON(JSON.stringify(data))).toThrow(/spin/);
  });
});

describe('Frame-dragging example', () => {
  it('tilted orbits swing round the spin axis at the Lense–Thirring rate; the equatorial one does not', () => {
    const data = EXAMPLES.find((x) => x.name === 'Spinning black hole: frame dragging')!.build();
    expect(data.settings.relativity).toBe(true);
    const sim = new Simulation();
    restoreSimulation(sim, data);
    const bh = sim.bodies[0];
    expect(bh.spinMagnitude).toBeCloseTo(0.95, 12);
    const node = (i: number) => {
      const b = sim.bodies[i];
      const r = { x: b.position.x - bh.position.x, y: b.position.y - bh.position.y, z: b.position.z - bh.position.z };
      const v = { x: b.velocity.x - bh.velocity.x, y: b.velocity.y - bh.velocity.y, z: b.velocity.z - bh.velocity.z };
      const h = { x: r.y * v.z - r.z * v.y, y: r.z * v.x - r.x * v.z, z: r.x * v.y - r.y * v.x };
      return { node: Math.atan2(h.x, -h.y), incl: Math.atan2(Math.hypot(h.x, h.y), h.z), r: Math.hypot(r.x, r.y, r.z) };
    };
    const n0 = [1, 2, 3].map(node);
    const day = 86400;
    for (let i = 0; i < day / sim.params.dt; i++) expect(sim.step()).toBe(true);
    expect(sim.bodies.length).toBe(4);
    const n1 = [1, 2, 3].map(node);
    const wrap = (d: number) => Math.atan2(Math.sin(d), Math.cos(d));
    const J = (0.95 * G * bh.mass * bh.mass) / c;
    for (const k of [0, 1]) {
      const theory = ((2 * G * J) / (c * c * n0[k].r ** 3)) * day;
      const moved = wrap(n1[k].node - n0[k].node);
      expect(moved / theory).toBeGreaterThan(0.85); // next PN order ≈ 10 % this close in
      expect(moved / theory).toBeLessThan(1.15);
      expect(Math.abs(n1[k].incl - n0[k].incl)).toBeLessThan(0.01); // tilt kept
      // the orbits stay circular (1PN circular speed)
      expect(Math.abs(n1[k].r / n0[k].r - 1)).toBeLessThan(0.05);
    }
    expect(wrap(n1[0].node - n0[0].node)).toBeGreaterThan(0.8); // ≈ 60° in a day for star A
    // equatorial orbit: inclination stays 0
    expect(n1[2].incl).toBeLessThan(1e-4); // only the other stars’ tiny pull tilts it
  });
});
