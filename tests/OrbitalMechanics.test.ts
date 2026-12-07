import { describe, expect, it } from 'vitest';
import {
  collinearPoints, conicOf, elementsToState, findPrimaries, lagrangePoints, meanFromTrue, periapsisFromA, relativeOrbit,
  stateToElements, statusOf, trueFromMean, type OrbitalElements,
} from '../src/physics/OrbitalMechanics';
import { AU, EARTH_MASS, EARTH_RADIUS, G, SUN_MASS } from '../src/physics/constants';
import { rocheLimit, tidalAcceleration, tidalBulgeHeight, tidalLockingTime, isSynchronous } from '../src/physics/Tidal';
import { Simulation } from '../src/physics/Simulation';
import { TrajectoryPredictor } from '../src/physics/TrajectoryPredictor';
import { volumeFromRadius } from '../src/objects/CelestialBody';
import { def } from './helpers';

const MU = G * (SUN_MASS + EARTH_MASS);
const MOON_MASS = 7.342e22;

function roundTrip(el: OrbitalElements) {
  const st = elementsToState(MU, el);
  return stateToElements(MU, st.position, st.velocity);
}
const angDiff = (a: number, b: number) => Math.abs(((a - b + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);

describe('Orbital elements ↔ state vectors', () => {
  const cases: [string, OrbitalElements][] = [
    ['inclined ellipse', { e: 0.3, q: periapsisFromA(AU, 0.3), i: 0.4, raan: 1.1, argp: 2.2, meanAnomaly: 0.7 }],
    ['retrograde ellipse', { e: 0.6, q: periapsisFromA(2 * AU, 0.6), i: 2.6, raan: 4, argp: 0.5, meanAnomaly: 3.5 }],
    ['hyperbola', { e: 1.8, q: 0.5 * AU, i: 0.2, raan: 3, argp: 1, meanAnomaly: 1.5 }],
    ['parabola', { e: 1, q: 0.8 * AU, i: 1.0, raan: 0.3, argp: 5, meanAnomaly: -0.9 }],
  ];
  for (const [name, el] of cases) {
    it(`${name}: elements survive the round trip`, () => {
      const o = roundTrip(el);
      expect(o.e).toBeCloseTo(el.e, 10);
      expect(o.q / el.q).toBeCloseTo(1, 10);
      expect(o.i).toBeCloseTo(el.i, 10);
      expect(angDiff(o.raan, el.raan)).toBeLessThan(1e-9);
      expect(angDiff(o.argp, el.argp)).toBeLessThan(1e-9);
      // mean anomaly: modulo 2π for an ellipse, exactly for open orbits
      if (el.e < 1) expect(angDiff(o.meanAnomaly, el.meanAnomaly)).toBeLessThan(1e-9);
      else expect(o.meanAnomaly).toBeCloseTo(el.meanAnomaly, 9);
    });
  }
  it('vis-viva and Kepler: energy −μ/2a, period 2π√(a³/μ), the Earth\'s year', () => {
    const st = elementsToState(MU, { e: 0, q: AU, i: 0, raan: 0, argp: 0, meanAnomaly: 0 });
    const o = stateToElements(MU, st.position, st.velocity);
    expect(o.energy).toBeCloseTo(-MU / (2 * AU), 6);
    expect(o.period / 31557600).toBeCloseTo(1, 3);
    expect(Math.hypot(st.velocity.x, st.velocity.y)).toBeCloseTo(29785, -1);
  });
  it('Kepler equation inverses: mean ↔ true anomaly for all conics', () => {
    for (const e of [0, 0.1, 0.9, 0.999, 1, 1.001, 3])
      for (const nu of [-2, -0.5, 0.3, 1.2, 2.5]) {
        if (e > 1 && 1 + e * Math.cos(nu) <= 0) continue;
        const back = trueFromMean(meanFromTrue(nu, e), e);
        expect(angDiff(back, nu)).toBeLessThan(1e-9);
      }
  });
});

describe('Trajectory classification', () => {
  const at = (r: number, v: number, angle = Math.PI / 2) => stateToElements(MU, { x: r, y: 0, z: 0 }, { x: v * Math.cos(angle), y: v * Math.sin(angle), z: 0 });
  const vc = Math.sqrt(MU / AU), ve = Math.sqrt(2 * MU / AU);
  it('circular, elliptical, parabolic, hyperbolic from the speed at 1 AU', () => {
    expect(conicOf(at(AU, vc))).toBe('circular');
    expect(conicOf(at(AU, 1.1 * vc))).toBe('elliptical');
    expect(conicOf(at(AU, ve))).toBe('parabolic');
    expect(conicOf(at(AU, 1.2 * ve))).toBe('hyperbolic');
    expect(conicOf(at(AU, ve, Math.PI))).toBe('radial');
  });
  it('captured, escape, unbound flyby and collision course', () => {
    expect(statusOf(at(AU, vc), 7e8)).toBe('captured');
    expect(statusOf(at(AU, 1.2 * ve, 1.2), 7e8)).toBe('escape'); // moving outwards
    expect(statusOf(at(AU, 1.2 * ve, 2.0), 7e8)).toBe('unbound'); // inbound, misses
    expect(statusOf(at(AU, 1.2 * ve, Math.PI - 1e-4), 7e8)).toBe('collision'); // aimed at the Sun
    expect(statusOf(at(AU, 0.05 * vc), 7e8)).toBe('collision'); // nearly radial fall: periapsis inside the Sun
  });
  it('the Moon orbits the Earth, the Earth the Sun (Hill spheres), and the two-body approximation is flagged', () => {
    const bodies = [
      { mass: SUN_MASS, position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } },
      { mass: EARTH_MASS, position: { x: AU, y: 0, z: 0 }, velocity: { x: 0, y: 29780, z: 0 } },
      { mass: MOON_MASS, position: { x: AU + 3.844e8, y: 0, z: 0 }, velocity: { x: 0, y: 29780 + 1080, z: 0 } },
      { mass: 1e20, position: { x: -2.5 * AU, y: 0, z: 0 }, velocity: { x: 0, y: -18000, z: 0 } },
    ];
    expect(findPrimaries(bodies)).toEqual([null, 0, 1, 0]);
    // relative orbit of the Moon, with the N-body accelerations: the Sun's tide perturbs it by ~1 %
    const sim = new Simulation();
    bodies.forEach((b, k) => sim.addBody(def(b.mass, b.position, b.velocity, 1e18, { id: `b${k}` })));
    sim.ensureAccelerations();
    const [, earth, moon] = sim.bodies;
    const ro = relativeOrbit(G, moon, earth, 2e6);
    expect(ro.conic).toBe('elliptical');
    expect(ro.status).toBe('captured');
    expect(ro.perturbation).toBeGreaterThan(0.003);
    expect(ro.perturbation).toBeLessThan(0.03);
  });
});

describe('Lagrange points (circular restricted three-body problem)', () => {
  it('Sun–Earth L1/L2 ≈ 1.5 million km from Earth (Hill radius), L3 opposite, L4/L5 equilateral', () => {
    const sun = { mass: SUN_MASS, position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } };
    const earth = { mass: EARTH_MASS, position: { x: AU, y: 0, z: 0 }, velocity: { x: 0, y: 29780, z: 0 } };
    const L = lagrangePoints(sun, earth);
    const hill = AU * Math.cbrt(L.massRatio / 3);
    expect((AU - L.points[0].x) / hill).toBeCloseTo(1, 2);
    expect((L.points[1].x - AU) / hill).toBeCloseTo(1, 2);
    expect(L.points[2].x / -AU).toBeCloseTo(1, 5);
    for (const p of [L.points[3], L.points[4]]) {
      expect(Math.hypot(p.x - earth.position.x, p.y) / AU).toBeCloseTo(1, 5);
      expect(Math.hypot(p.x - sun.position.x, p.y) / AU).toBeCloseTo(1, 5);
    }
    expect(L.points[3].y).toBeGreaterThan(0); // L4 leads
    expect(L.trojanStable).toBe(true);
  });
  it('Earth–Moon L1 is 326 000 km from Earth; at every collinear point gravity balances the centrifugal force', () => {
    const mu = MOON_MASS / (EARTH_MASS + MOON_MASS);
    const [l1, l2, l3] = collinearPoints(mu);
    expect((l1 + mu) * 3.844e8).toBeCloseTo(3.2639e8, -6);
    for (const x of [l1, l2, l3]) {
      const net = x - ((1 - mu) * (x + mu)) / Math.abs(x + mu) ** 3 - (mu * (x - 1 + mu)) / Math.abs(x - 1 + mu) ** 3;
      expect(Math.abs(net)).toBeLessThan(1e-12);
    }
  });
  it('L4/L5 of an equal-mass binary are unstable (Routh: m₁/m₂ > 24.96 needed)', () => {
    const a = { mass: 1, position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } };
    expect(lagrangePoints(a, { ...a, position: { x: 1, y: 0, z: 0 }, velocity: { x: 0, y: 1, z: 0 } }).trojanStable).toBe(false);
  });
});

describe('Tidal estimates', () => {
  it('Roche limits, tidal acceleration and the equilibrium tide for the Earth–Moon system', () => {
    const rho = (m: number, r: number) => m / volumeFromRadius(r);
    const roche = rocheLimit(EARTH_RADIUS, rho(EARTH_MASS, EARTH_RADIUS), 3344);
    // 2.44 R⊕ (ρ⊕/ρ☾)^{1/3} = 18 364 km (≈ 18 470 km with the equatorial radius)
    expect(roche.fluid / 1e3).toBeCloseTo(18364, 0);
    expect(roche.rigid).toBeLessThan(roche.fluid);
    // the Moon's tidal acceleration on Earth: 2GMR/d³ ≈ 1.1 × 10⁻⁶ m/s²
    expect(tidalAcceleration(MOON_MASS, EARTH_RADIUS, 3.844e8)).toBeCloseTo(1.1e-6, 7);
    // equilibrium ocean tide (water on a rigid Earth, h₂ = 1): 0.36 m
    expect(tidalBulgeHeight(MOON_MASS, EARTH_MASS, EARTH_RADIUS, 3.844e8, 1)).toBeCloseTo(0.36, 2);
  });
  it('tidal locking time grows as a⁶ and is infinite for a body that does not rotate', () => {
    const t1 = tidalLockingTime(1e-4, 1e8, MOON_MASS, 1.737e6, EARTH_MASS);
    const t2 = tidalLockingTime(1e-4, 2e8, MOON_MASS, 1.737e6, EARTH_MASS);
    expect(t2 / t1).toBeCloseTo(64, 10);
    expect(tidalLockingTime(0, 1e8, MOON_MASS, 1.737e6, EARTH_MASS)).toBe(Infinity);
    expect(isSynchronous(27.32 * 86400, 27.32 * 86400 * 1.001)).toBe(true);
    expect(isSynchronous(86400, 27.32 * 86400)).toBe(false);
  });
});

describe('Trajectory prediction', () => {
  const build = () => {
    const s = new Simulation({ dt: 3600 });
    s.addBody(def(SUN_MASS, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 1.4e27, { id: 's' }));
    s.addBody(def(EARTH_MASS, { x: AU, y: 0, z: 0 }, { x: 0, y: 29780, z: 0 }, 1.08e21, { id: 'e' }));
    s.addBody(def(1e25, { x: 0, y: 1.5 * AU, z: 0 }, { x: -20000, y: 0, z: 2000 }, 1e21, { id: 'm' }));
    return s;
  };
  it('never changes the simulation, and reproduces its future exactly with the same timestep', () => {
    const s = build();
    for (let i = 0; i < 10; i++) s.step();
    const before = JSON.stringify(s.bodies.map((b) => b.toDefinition())) + s.time;
    const p = new TrajectoryPredictor();
    p.start(s, { duration: 500 * 3600, samples: 100 });
    p.run();
    expect(JSON.stringify(s.bodies.map((b) => b.toDefinition())) + s.time).toBe(before);
    expect(p.coarsened).toBe(false);
    for (let i = 0; i < 500; i++) s.step();
    for (const b of s.bodies) {
      const pts = p.results.get(b.id)!.points;
      const n = pts.length;
      expect([pts[n - 3], pts[n - 2], pts[n - 1]]).toEqual([b.position.x, b.position.y, b.position.z]);
    }
  });
  it('a prediction longer than the step budget uses a coarser timestep and says so', () => {
    const s = build();
    const p = new TrajectoryPredictor();
    p.start(s, { duration: 1e4 * 3600, samples: 50, maxSteps: 1000 });
    expect(p.coarsened).toBe(true);
    expect(p.dt).toBe(36000);
    p.run();
    expect(p.done).toBe(true);
    expect(p.results.get('e')!.points.length / 3).toBeGreaterThanOrEqual(50);
  });
  it('records when a body is destroyed by a collision during the prediction', () => {
    const s = new Simulation({ dt: 60 });
    s.addBody(def(EARTH_MASS, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, volumeFromRadius(EARTH_RADIUS), { id: 'a' }));
    s.addBody(def(1e20, { x: 3e7, y: 0, z: 0 }, { x: -3000, y: 0, z: 0 }, volumeFromRadius(2e5), { id: 'b' }));
    const p = new TrajectoryPredictor();
    p.start(s, { duration: 3e4, samples: 100 });
    p.run();
    expect(p.results.get('b')!.ended).toBe(true);
    expect(s.bodies).toHaveLength(2);
  });
});
