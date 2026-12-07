import { Simulation } from '../physics/Simulation';
import { AU, C_LIGHT, G, SUN_MASS } from '../physics/constants';
import { DEFAULT_SETTINGS, type Settings } from '../settings';
import { blackHoleVolume, type BodyDefinition } from '../objects/CelestialBody';
import type { SaveData } from './SaveManager';
import { snapshotSimulation } from './serialize';

const SUN = { mass: SUN_MASS, volume: 1.412e27 };

let k = 0;
const id = () => `ex${(++k).toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

function body(name: string, type: BodyDefinition['type'], color: string, mass: number, volume: number, p: [number, number, number], v: [number, number, number]): BodyDefinition {
  return { id: id(), name, type, color, mass, volume, position: { x: p[0], y: p[1], z: p[2] }, velocity: { x: v[0], y: v[1], z: v[2] }, trailVisible: true };
}

/**
 * Adds a real rotation: sidereal period (hours, negative = retrograde) and obliquity (degrees) to the ecliptic
 * (+Z) normal, tilted towards −Y (the axis direction is otherwise arbitrary).
 */
function spin(d: BodyDefinition, periodHours: number, tiltDeg: number): BodyDefinition {
  const w = (2 * Math.PI) / (periodHours * 3600);
  const t = (tiltDeg * Math.PI) / 180;
  return { ...d, angularVelocity: { x: 0, y: -w * Math.sin(t), z: w * Math.cos(t) } };
}

/** Shifts velocities so total momentum is zero (keeps the system from drifting off-screen). */
function zeroMomentum(defs: BodyDefinition[]): BodyDefinition[] {
  const M = defs.reduce((s, d) => s + d.mass, 0);
  const p = defs.reduce((s, d) => ({ x: s.x + d.mass * d.velocity.x, y: s.y + d.mass * d.velocity.y, z: s.z + d.mass * d.velocity.z }), { x: 0, y: 0, z: 0 });
  return defs.map((d) => ({ ...d, velocity: { x: d.velocity.x - p.x / M, y: d.velocity.y - p.y / M, z: d.velocity.z - p.z / M } }));
}

function build(name: string, defs: BodyDefinition[], settings: Partial<Settings>): SaveData {
  const s = { ...DEFAULT_SETTINGS, showTrajectories: true, ...settings, relativity: true };
  const sim = new Simulation({ dt: s.timestep, softening: s.softening, collisionMode: s.collisionMode, restitution: s.restitution, relativity: s.relativity, gravitationalWaves: s.gravitationalWaves, tidalDisruption: s.tidalDisruption, integrator: s.integrator, substepEta: s.substepEta, maxSubsteps: s.maxSubsteps });
  for (const d of defs) sim.addBody(d);
  return snapshotSimulation(sim, s, name);
}

export interface Example {
  name: string;
  description: string;
  build: () => SaveData;
}

const vc = (M: number, r: number) => Math.sqrt((G * M) / r);

export const EXAMPLES: Example[] = [
  {
    name: 'Sun, Earth and Moon',
    description: 'Real masses and distances. The Moon orbits the Earth while both orbit the Sun.',
    build: () =>
      build(
        'Sun, Earth and Moon',
        zeroMomentum([
          spin(body('Sun', 'star', '#ffd27a', SUN.mass, SUN.volume, [0, 0, 0], [0, 0, 0]), 609.12, 7.25),
          spin(body('Earth', 'planet', '#4f8fe6', 5.972e24, 1.08321e21, [AU, 0, 0], [0, 29780, 0]), 23.9345, 23.44),
          spin(body('Moon', 'moon', '#c8c8c8', 7.342e22, 2.1958e19, [AU + 3.844e8, 0, 0], [0, 29780 + 1022, 0]), 655.72, 1.54),
        ]),
        { timestep: 600, timeRate: 86400 * 4, collisionMode: 'merge' },
      ),
  },
  {
    name: 'Inner solar system',
    description: 'Sun with Mercury, Venus, Earth and Mars on (approximately) their real orbits, including small inclinations.',
    build: () => {
      // name, colour, mass, volume, a (AU), inclination (°), sidereal rotation (h; negative = retrograde), obliquity (°)
      const planets: [string, string, number, number, number, number, number, number][] = [
        ['Mercury', '#a8a29e', 3.301e23, 6.083e19, 0.387, 7.0, 1407.6, 0.03],
        ['Venus', '#e8c27a', 4.867e24, 9.2843e20, 0.723, 3.4, -5832.5, 2.64],
        ['Earth', '#4f8fe6', 5.972e24, 1.08321e21, 1.0, 0, 23.9345, 23.44],
        ['Mars', '#d0603a', 6.417e23, 1.6318e20, 1.524, 1.85, 24.6229, 25.19],
      ];
      const defs = [body('Sun', 'star', '#ffd27a', SUN.mass, SUN.volume, [0, 0, 0], [0, 0, 0])];
      planets.forEach(([n, c, m, vol, a, incDeg, rot, tilt], i) => {
        const r = a * AU;
        const ang = i * 1.7;
        const inc = (incDeg * Math.PI) / 180;
        const v = vc(SUN.mass, r);
        defs.push(spin(body(n, 'planet', c, m, vol, [r * Math.cos(ang), r * Math.sin(ang), 0], [-v * Math.sin(ang) * Math.cos(inc), v * Math.cos(ang) * Math.cos(inc), v * Math.sin(inc)]), rot, tilt));
      });
      return build('Inner solar system', zeroMomentum(defs), { timestep: 1800, timeRate: 86400 * 8 });
    },
  },
  {
    name: 'Binary star with planet',
    description: 'Two stars orbit their common centre of mass; a planet orbits both (circumbinary orbit).',
    build: () => {
      const m1 = SUN.mass;
      const m2 = 0.6 * SUN.mass;
      const a = 0.25 * AU;
      const M = m1 + m2;
      const v = vc(M, a);
      const r1 = (a * m2) / M;
      const r2 = (a * m1) / M;
      const rp = 1.6 * AU;
      const vp = vc(M, rp);
      return build(
        'Binary star with planet',
        zeroMomentum([
          body('Star A', 'star', '#ffd27a', m1, SUN.volume, [-r1, 0, 0], [0, (-v * m2) / M, 0]),
          body('Star B', 'star', '#ff9b6b', m2, 0.5 * SUN.volume, [r2, 0, 0], [0, (v * m1) / M, 0]),
          body('Circumbinary planet', 'planet', '#7fd1ff', 5.972e24, 1.08321e21, [rp, 0, 0], [0, vp, 0]),
        ]),
        { timestep: 900, timeRate: 86400 * 4 },
      );
    },
  },
  {
    name: 'Figure-eight three-body orbit',
    description: 'The Chenciner–Montgomery periodic solution: three equal stars chase each other along a figure eight.',
    build: () => {
      const M = 1e30;
      const L = 1e10;
      const V = Math.sqrt((G * M) / L);
      const x1 = [0.97000436, -0.24308753];
      const v3 = [-0.93240737, -0.86473146];
      const c = ['#ffd27a', '#7fd1ff', '#ff8a8a'];
      return build(
        'Figure-eight three-body orbit',
        [
          body('Star 1', 'star', c[0], M, 4e26, [x1[0] * L, x1[1] * L, 0], [(-v3[0] / 2) * V, (-v3[1] / 2) * V, 0]),
          body('Star 2', 'star', c[1], M, 4e26, [-x1[0] * L, -x1[1] * L, 0], [(-v3[0] / 2) * V, (-v3[1] / 2) * V, 0]),
          body('Star 3', 'star', c[2], M, 4e26, [0, 0, 0], [v3[0] * V, v3[1] * V, 0]),
        ],
        { timestep: 60, timeRate: 86400, collisionMode: 'pass' },
      );
    },
  },
  {
    name: 'Inclined orbits',
    description: 'Three planets around a star with 0°, 30° and 60° inclinations: their orbits leave the XY plane.',
    build: () => {
      const defs = [body('Star', 'star', '#ffd27a', SUN.mass, SUN.volume, [0, 0, 0], [0, 0, 0])];
      const cols = ['#4f8fe6', '#4ade80', '#f472b6'];
      [0, 30, 60].forEach((deg, i) => {
        const r = (0.6 + 0.4 * i) * AU;
        const v = vc(SUN.mass, r);
        const inc = (deg * Math.PI) / 180;
        defs.push(body(`Planet ${deg}°`, 'planet', cols[i], 5.972e24, 1.08321e21, [r, 0, 0], [0, v * Math.cos(inc), v * Math.sin(inc)]));
      });
      return build('Inclined orbits', zeroMomentum(defs), { timestep: 1800, timeRate: 86400 * 8 });
    },
  },
  {
    name: 'Black hole with stars',
    description:
      'A 10-solar-mass black hole with two stars in stable orbits and a red dwarf on a plunging orbit that is swallowed at the event horizon.',
    build: () => {
      const M = 10 * SUN.mass;
      const r1 = 0.5 * AU;
      const r2 = 1.2 * AU;
      const inc = (20 * Math.PI) / 180;
      const v2 = vc(M, r2);
      const defs = [
        body('Black hole', 'blackhole', '#ff9a3c', M, blackHoleVolume(M), [0, 0, 0], [0, 0, 0]),
        body('Blue star', 'star', '#9cc8ff', SUN.mass, SUN.volume, [r1, 0, 0], [0, vc(M, r1), 0]),
        body('Yellow star', 'star', '#ffd27a', 0.8 * SUN.mass, 0.7 * SUN.volume, [-r2, 0, 0], [0, -v2 * Math.cos(inc), v2 * Math.sin(inc)]),
        // Starts above the orbital plane, almost at rest: it plunges straight in and is swallowed.
        body('Doomed red dwarf', 'star', '#ff6a4a', 0.3 * SUN.mass, 4.1e25, [0, 0, 0.35 * AU], [5000, 0, 0]),
      ];
      return build('Black hole with stars', zeroMomentum(defs), { timestep: 300, timeRate: 86400, collisionMode: 'merge' });
    },
  },
  {
    name: 'Tidal disruption event',
    description:
      'A Sun-like star on a parabolic orbit dives to half the tidal radius r_t = R(M/m)^⅓ ≈ 0.22 AU of a 100 000-solar-mass black hole (penetration factor β = 2, past the β ≈ 1.85 at which a Sun-like star is destroyed completely). The tides tear it into a stream of debris: about half is bound and swings back on long eccentric orbits, the first after about 13 days, half escapes. (The star moves at about 0.1 c, where the first relativistic correction is still accurate.)',
    build: () => {
      const M = 1e5 * SUN.mass;
      const R = Math.cbrt((3 * SUN.volume) / (4 * Math.PI));
      const rt = R * Math.cbrt(M / SUN.mass);
      // parabola with periapsis q = r_t/2, starting 8 r_t out on the way in
      const q = rt / 2, r0 = 8 * rt, mu = G * (M + SUN.mass);
      const nu = -Math.acos((2 * q) / r0 - 1), k = Math.sqrt(mu / (2 * q));
      const defs = [
        body('Black hole (10⁵ M☉)', 'blackhole', '#ff9a3c', M, blackHoleVolume(M), [0, 0, 0], [0, 0, 0]),
        body('Sun-like star', 'star', '#ffd27a', SUN.mass, SUN.volume, [r0 * Math.cos(nu), r0 * Math.sin(nu), 0], [-k * Math.sin(nu), k * (1 + Math.cos(nu)), 0]),
      ];
      return build('Tidal disruption event', zeroMomentum(defs), { timestep: 30, timeRate: 86400 / 4, relativity: true, trailMaxPoints: 6000, collisionMode: 'merge' });
    },
  },
  {
    name: 'Repeating partial tidal disruption',
    description:
      'A Sun-like star on a tight eccentric orbit (period about 1.5 days) about a 100 000-solar-mass black hole dips to β ≈ 1.3 at every periapsis: too shallow to destroy it at once (a Sun-like star needs β ≈ 1.85). The first passage strips about a third of its mass into two debris tails, one ahead of the star and one behind, all still bound to the hole. The lighter core is less centrally concentrated, so the next passage strips two thirds of what is left, and the third destroys it. Mass loss follows the Guillochon & Ramirez-Ruiz (2013) fits; relativity turns the orbit about 6° a lap.',
    build: () => {
      const M = 1e5 * SUN.mass;
      const R = Math.cbrt((3 * SUN.volume) / (4 * Math.PI));
      const rt = R * Math.cbrt(M / SUN.mass);
      // periapsis r_t/1.3, apoapsis 10 r_t, starting at apoapsis
      const q = rt / 1.3, Q = 10 * rt, a = (q + Q) / 2, mu = G * (M + SUN.mass);
      const vQ = Math.sqrt(mu * (2 / Q - 1 / a));
      const defs = [
        body('Black hole (10⁵ M☉)', 'blackhole', '#ff9a3c', M, blackHoleVolume(M), [0, 0, 0], [0, 0, 0]),
        body('Sun-like star', 'star', '#ffd27a', SUN.mass, SUN.volume, [Q, 0, 0], [0, vQ, 0]),
      ];
      return build('Repeating partial tidal disruption', zeroMomentum(defs), { timestep: 20, timeRate: 3600 * 3, relativity: true, trailMaxPoints: 6000, collisionMode: 'merge' });
    },
  },
  {
    name: 'Relativistic rosette orbit',
    description:
      'Two stars on eccentric orbits close to a 4-million-solar-mass black hole, with relativity on: each orbit turns (precesses) every lap, by about 10° and 3.5°, tracing a rosette.',
    build: () => {
      const M = 4e6 * SUN.mass;
      const GM = G * M;
      // apoapsis start: r_a = a(1+e), v_a = sqrt(GM(1-e)/(a(1+e)))
      const star = (a: number, e: number) => ({ ra: a * (1 + e), va: Math.sqrt((GM * (1 - e)) / (a * (1 + e))) });
      const s1 = star(1e12, 0.6);
      const s2 = star(2e12, 0.3);
      const inc = (30 * Math.PI) / 180;
      const defs = [
        body('Sgr A*-like black hole', 'blackhole', '#ffb35c', M, blackHoleVolume(M), [0, 0, 0], [0, 0, 0]),
        body('S1 (e = 0.6)', 'star', '#9cc8ff', 10 * SUN.mass, 8 * SUN.volume, [s1.ra, 0, 0], [0, s1.va, 0]),
        body('S2 (e = 0.3, 30°)', 'star', '#ffe08a', 15 * SUN.mass, 12 * SUN.volume, [-s2.ra, 0, 0], [0, -s2.va * Math.cos(inc), s2.va * Math.sin(inc)]),
      ];
      return build('Relativistic rosette orbit', zeroMomentum(defs), { timestep: 60, timeRate: 86400, relativity: true, trailMaxPoints: 15000, collisionMode: 'merge' });
    },
  },
  {
    name: 'Spinning black hole: frame dragging',
    description:
      'Three white dwarfs on circular orbits 20–30 GM/c² from a 4-million-solar-mass black hole spinning at χ = 0.95, with relativity on. (A Sun-like star this close would be torn apart by tides: white dwarfs are compact enough to survive.) The spinning hole drags space round with it (Lense–Thirring effect): the two tilted orbits swing round the spin axis, about 8° and 4° per lap, while the orbit in the equator stays put.',
    build: () => {
      const M = 4e6 * SUN.mass;
      const GM = G * M;
      const rg = GM / C_LIGHT ** 2;
      const chi = 0.95;
      // circular orbit at 1PN in these (harmonic) coordinates: v² = (GM/r)(1 − 4GM/(c²r)) / (1 − GM/(c²r))
      const orbitAt = (k: number, incDeg: number, phase: number, name: string, color: string): BodyDefinition => {
        const r = k * rg;
        const x = rg / r;
        const v = Math.sqrt(((GM / r) * (1 - 4 * x)) / (1 - x));
        const inc = (incDeg * Math.PI) / 180;
        const c = Math.cos(phase), sn = Math.sin(phase);
        // position in the XY plane at angle `phase`, velocity tilted about the position vector by `inc`
        // white dwarf: 0.6 M☉, radius 7000 km (its tidal radius lies inside the horizon)
        return body(name, 'custom', color, 0.6 * SUN.mass, (4 / 3) * Math.PI * 7e6 ** 3, [r * c, r * sn, 0], [-v * sn * Math.cos(inc), v * c * Math.cos(inc), v * Math.sin(inc)]);
      };
      const bh = { ...body('Kerr black hole (χ = 0.95)', 'blackhole', '#ffb35c', M, blackHoleVolume(M, chi), [0, 0, 0], [0, 0, 0]), spin: { x: 0, y: 0, z: chi } };
      const defs = [
        bh,
        orbitAt(20, 60, 0, 'White dwarf A (tilted 60°)', '#9cc8ff'),
        orbitAt(30, 120, 2.1, 'White dwarf B (tilted 120°, retrograde)', '#ff9cc8'),
        orbitAt(25, 0, 4.2, 'White dwarf C (in the equator)', '#ffe08a'),
      ];
      return build('Spinning black hole: frame dragging', zeroMomentum(defs), { timestep: 10, timeRate: 3600, relativity: true, trailMaxPoints: 20000, collisionMode: 'merge' });
    },
  },
  {
    name: 'Binary black hole merger (gravitational waves)',
    description:
      'Two black holes of 36 and 29 solar masses (like GW150914, the first wave LIGO detected), 2,000 km apart. Gravitational waves carry away energy: they spiral in faster and faster and, after about 3.9 s, pass the innermost stable orbit (~6GM/c²) and plunge together into one spinning black hole.',
    build: () => {
      const m1 = 36 * SUN.mass;
      const m2 = 29 * SUN.mass;
      const M = m1 + m2;
      const a = 2e6;
      // relative circular speed of the 1PN orbit (relativity is always on): slower than Newtonian, so that the
      // pair starts on a circular rather than an eccentric orbit
      const x = (G * M) / (C_LIGHT * C_LIGHT * a);
      const v = Math.sqrt(((G * M) / a) * (1 - 4 * x) / (1 - x));
      const defs = [
        body('Black hole 36 M☉', 'blackhole', '#ff9a3c', m1, blackHoleVolume(m1), [(-a * m2) / M, 0, 0], [0, (-v * m2) / M, 0]),
        body('Black hole 29 M☉', 'blackhole', '#ffcf7a', m2, blackHoleVolume(m2), [(a * m1) / M, 0, 0], [0, (v * m1) / M, 0]),
      ];
      return build('Binary black hole merger', defs, {
        timestep: 2e-5,
        timeRate: 0.25,
        gravitationalWaves: true,
        collisionMode: 'merge',
        trailMaxPoints: 8000,
      });
    },
  },
  {
    name: 'Wormhole between orbits',
    description:
      'A planet catches up with a wormhole mouth on Earth’s orbit and comes out of the other mouth on a Mars-like orbit, continuing on a new, eccentric orbit. (Wormholes are speculative.)',
    build: () => {
      const r1 = AU;
      const r2 = 1.6 * AU;
      const v1 = vc(SUN.mass, r1);
      const v2 = vc(SUN.mass, r2);
      const throat = 3.351e25; // volume of a 200,000 km throat
      // State at the moment the planet reaches mouth A (t = T): 4 km/s faster than the mouth,
      // coming from behind along the orbit, its centre 100,000 km inside the throat (not at the
      // mouth's centre: two point masses on the same spot would be a gravitational singularity).
      // Mouth B is on the far side of the Sun.
      const atArrival = [
        body('Sun', 'star', '#ffd27a', SUN.mass, SUN.volume, [0, 0, 0], [0, 0, 0]),
        { ...body('Mouth A', 'wormhole', '#a78bfa', 1e20, throat, [r1, 0, 0], [0, v1, 0]) },
        { ...body('Mouth B', 'wormhole', '#a78bfa', 1e20, throat, [-r2, 0, 0], [0, -v2, 0]) },
        body('Traveller', 'planet', '#4ade80', 5.972e24, 1.08321e21, [r1, -1e8, 0], [-500, v1 + 4000, 0]),
      ];
      atArrival[1].linkId = atArrival[2].id;
      atArrival[2].linkId = atArrival[1].id;
      // Velocity Verlet is time-reversible: run the system backwards for 25 days (reverse all
      // velocities, step forward, reverse again) to get the starting state that arrives on target.
      const dt = 600;
      const back = new Simulation({ dt, collisionMode: 'pass', tidalDisruption: false }); // a mechanical trick: mouths stand in as planets
      for (const d of atArrival) back.addBody({ ...d, type: d.type === 'wormhole' ? 'planet' : d.type, linkId: undefined, velocity: { x: -d.velocity.x, y: -d.velocity.y, z: -d.velocity.z } });
      for (let i = 0; i < (25 * 86400) / dt; i++) back.step();
      const start = atArrival.map((d, i) => {
        const b = back.bodies[i];
        return { ...d, position: { ...b.position }, velocity: { x: -b.velocity.x, y: -b.velocity.y, z: -b.velocity.z } };
      });
      return build('Wormhole between orbits', start, { timestep: dt, timeRate: 86400 * 2, collisionMode: 'merge' });
    },
  },
  {
    name: '100-body disc (performance)',
    description: 'A heavy central star with 99 small bodies on circular orbits in a thick disc, for performance testing.',
    build: () => {
      let seed = 12345;
      const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
      const defs = [body('Central star', 'star', '#ffd27a', SUN.mass, SUN.volume, [0, 0, 0], [0, 0, 0])];
      for (let i = 0; i < 99; i++) {
        const r = (0.3 + 2.2 * rnd()) * AU;
        const th = rnd() * Math.PI * 2;
        const z = (rnd() - 0.5) * 0.05 * r;
        const v = vc(SUN.mass, Math.hypot(r, z));
        const hue = Math.floor(180 + rnd() * 160) % 360;
        const color = hslToHex(hue, 70, 65);
        defs.push(body(`Body ${i + 1}`, 'planet', color, 1e23 + rnd() * 5e24, 1e20 + rnd() * 1e21, [r * Math.cos(th), r * Math.sin(th), z], [-v * Math.sin(th), v * Math.cos(th), (rnd() - 0.5) * 0.02 * v]));
      }
      return build('100-body disc', zeroMomentum(defs), { timestep: 3600, timeRate: 86400 * 8, trailMaxPoints: 1500, showLabels: false });
    },
  },
];

function hslToHex(h: number, s: number, l: number): string {
  s /= 100;
  l /= 100;
  const k2 = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k2(n) - 3, Math.min(9 - k2(n), 1)));
  const hex = (x: number) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}
