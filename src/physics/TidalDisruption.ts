/**
 * Tidal disruption: a body that passes close enough to a heavier one is partly or completely torn apart
 * by the difference in gravity across it.
 *
 * Scale and penetration. The tidal radius r_t = R (M/m)^{1/3} is where the perturber's mean density inside
 * the orbit equals the body's; how deep the orbit goes is measured by the penetration factor β = r_t/r_p
 * (r_p: periapsis of the two-body orbit about the perturber).
 *
 * How much is stripped. Hydrodynamic simulations of polytropic stars on parabolic orbits (Guillochon &
 * Ramirez-Ruiz 2013, "GR13") give the fraction of the mass lost as a function of β, with fitting formulas
 * (as implemented in MOSFiT, Mockler, Guillochon & Ramirez-Ruiz 2019):
 *   - γ = 5/3 polytropes (fully convective low-mass stars, below 0.3 M☉; also used here for planets, moons,
 *     white dwarfs and other non-stellar bodies): nothing below β ≈ 0.5, complete disruption from β ≈ 0.9;
 *   - γ = 4/3 polytropes (Sun-like and heavier stars, above 1 M☉, whose dense cores resist): from β ≈ 0.6,
 *     complete only from β ≈ 1.85.
 * Between 0.3 and 1 M☉ the two fits are blended linearly in mass, as MOSFiT does. Below β_min or a 1 % loss
 * nothing happens. A surviving core is treated by its new mass (a simplification: a stripped core is out of
 * equilibrium, and its real structure is not that of a fresh star of that mass).
 *
 * When. The spread of debris energies is set where the body comes apart (Stone, Sari & Loeb 2013): a body
 * that will dive inside r_t (β ≥ 1) is disrupted as it crosses r_t; a grazing one (β < 1) at periapsis. Each
 * passage is handled once; a surviving core can be stripped again on its next passage (repeating partial
 * disruptions).
 *
 * Outcome: the frozen-in (ballistic) approximation (Lacy, Townes & Hollenbach 1982; Rees 1988). Every part
 * of the body keeps its position and velocity (centre-of-mass velocity plus rotation); from then on each part
 * moves on its own orbit, ignoring the debris' self-gravity and pressure. The stripped mass is cut from both
 * ends of the body along the line to the perturber (half from the near side, which becomes the bound tail,
 * half from the far side, the unbound tail), each end divided into equal-mass parcels placed at the centres of
 * mass of their slices; in a complete disruption the whole body becomes TIDAL_PARCELS parcels. Parcels nearer
 * the perturber are deeper in its potential, so the spread of orbital energies ±GMR/d² comes out naturally.
 * In a partial disruption the core survives with the rest of the mass, at its original centre and velocity
 * and the same mean density (so it is smaller). Parcels and core of one stream (same `stream` id) neither
 * attract nor collide with each other; parcels are not disrupted again.
 *
 * Not disrupted: black holes and wormholes; bodies under GRAVITY_REGIME_RADIUS (held together by material
 * strength); bodies whose periapsis is inside contact (they collide; if they reach r_t well before the
 * surface, more than their dynamical time √(R³/(Gm)) ahead, they are still torn apart first); stars whose
 * tidal radius lies inside a black hole's horizon (swallowed whole, as Sun-like stars are above ~10⁸ M☉).
 *
 * Conservation: mass, momentum and the centre of mass exactly; angular momentum exactly (orbital plus
 * spin: the spin the parcels' motion does not carry stays with the core, or with the parcels in a complete
 * disruption). Energy: the body's own binding energy was never counted in the totals and members of one
 * stream have no mutual potential energy, so the mechanical energy changes only by (a) the tidal term
 * −GM Σ m d²/r³, by which masses spread along a line sit deeper in the perturber's field than a sphere
 * (~10⁻⁵ of the orbital energy for a star at a black hole), and (b) for a rotating body, the rotational energy
 * ½ Σ m |ω × d|² the parcels' motion now carries (rotational energy is not part of the dashboard's totals).
 *
 * Flare estimates: the most bound debris (specific energy ε_min = ε − GMR/d²) returns to periapsis after
 * t_min = 2πGM/(−2ε_min)^{3/2}; with a flat distribution of energies the fallback rate then peaks at
 * Ṁ_peak = ΔM |ε_min|/(3 ΔE t_min) and declines as t^{-5/3} (Rees 1988; Phinney 1989). For a black hole it
 * is compared with the Eddington rate Ṁ_Edd = 4πGMm_p/(η σ_T c) for an efficiency η = 0.1. These are
 * analytic estimates: the debris' return to the black hole is simulated, but not the circularisation,
 * accretion disc or flare.
 */
import { CelestialBody } from '../objects/CelestialBody';
import { GRAVITY_REGIME_RADIUS } from './CollisionOutcomes';
import { budgetOf, type CollisionRecord } from './CollisionSystem';
import { ACCRETION_EFFICIENCY, G as G_CONST, PROTON_MASS, SUN_MASS, THOMSON_CROSS_SECTION, UNIFORM_SPHERE_INERTIA } from './constants';
import type { Vec3 } from './vector';

/** Number of parcels a completely disrupted body becomes (a partial disruption makes proportionally fewer). */
export const TIDAL_PARCELS = 16;
/** Mass losses below this fraction are not resolved (the stripped mass stays with the body). */
export const MIN_STRIPPED_FRACTION = 0.01;

/** Tidal radius r_t = R (M/m)^{1/3} (m). */
export function tidalRadius(R: number, m: number, M: number): number {
  return R * Math.cbrt(M / m);
}

/** A GR13 mass-loss fit for one polytropic index: ΔM/M = exp((a0 + a1 β + a2 β²)/(1 + b1 β + b2 β²)). */
export interface MassLossFit {
  label: string;
  /** Below: no mass lost. */
  betaMin: number;
  /** At and above: complete disruption. */
  betaFull: number;
  a: [number, number, number];
  b: [number, number];
}

export const FIT_GAMMA_5_3: MassLossFit = { label: 'γ = 5/3', betaMin: 0.5, betaFull: 0.9, a: [3.1647, -6.3777, 3.1797], b: [-3.4137, 2.4616] };
export const FIT_GAMMA_4_3: MassLossFit = { label: 'γ = 4/3', betaMin: 0.6, betaFull: 1.85, a: [12.996, -31.149, 12.865], b: [-5.3232, 6.4262] };

/** Fraction of the mass lost at penetration factor β for one fit (0 below β_min, 1 from β_full). */
export function fitFraction(fit: MassLossFit, beta: number): number {
  if (!(beta >= fit.betaMin)) return 0;
  if (beta >= fit.betaFull) return 1;
  const { a, b } = fit;
  const f = Math.exp((a[0] + a[1] * beta + a[2] * beta * beta) / (1 + b[0] * beta + b[1] * beta * beta));
  return Math.min(1, Math.max(0, f));
}

/** Weight of the γ = 4/3 fit: 0 for non-stars and stars below 0.3 M☉, 1 above 1 M☉, linear in between. */
export function structureWeight(b: { type: string; mass: number }): number {
  if (b.type !== 'star') return 0;
  const m = b.mass / SUN_MASS;
  return Math.min(1, Math.max(0, (m - 0.3) / 0.7));
}

/** Fraction of the body's mass stripped at penetration factor β. */
export function strippedFraction(b: { type: string; mass: number }, beta: number): number {
  const w = structureWeight(b);
  const f = (1 - w) * fitFraction(FIT_GAMMA_5_3, beta) + w * fitFraction(FIT_GAMMA_4_3, beta);
  return f < MIN_STRIPPED_FRACTION ? 0 : f;
}

/** Smallest β at which the body loses mass. */
export function betaMinOf(b: { type: string; mass: number }): number {
  const w = structureWeight(b);
  return w <= 0 ? FIT_GAMMA_5_3.betaMin : w >= 1 ? FIT_GAMMA_4_3.betaMin : Math.min(FIT_GAMMA_5_3.betaMin, FIT_GAMMA_4_3.betaMin);
}

/** Smallest β at which the body is completely disrupted. */
export function betaFullOf(b: { type: string; mass: number }): number {
  const w = structureWeight(b);
  return w <= 0 ? FIT_GAMMA_5_3.betaFull : FIT_GAMMA_4_3.betaFull;
}

/** A body that can be disrupted: not a black hole or wormhole, gravity-dominated, not a debris parcel. */
export function canBeDisrupted(b: CelestialBody): boolean {
  return !b.isBlackHole && !b.isWormhole && (b.stream === undefined || b.remnant) && b.mass > 0 && b.radius >= GRAVITY_REGIME_RADIUS;
}

/** Two-body orbit of a body about a perturber, for the tidal prediction. */
export interface TidalPrediction {
  distance: number;
  tidalRadius: number;
  /** Periapsis of the two-body (Newtonian) orbit (m). */
  periapsis: number;
  beta: number;
  /** Fraction of the mass that would be stripped at that periapsis. */
  fraction: number;
  /** Radial velocity (m/s, negative approaching). */
  radialVelocity: number;
}

export function tidalPrediction(b: CelestialBody, o: CelestialBody, G = G_CONST): TidalPrediction {
  const rx = b.position.x - o.position.x, ry = b.position.y - o.position.y, rz = b.position.z - o.position.z;
  const vx = b.velocity.x - o.velocity.x, vy = b.velocity.y - o.velocity.y, vz = b.velocity.z - o.velocity.z;
  const d = Math.hypot(rx, ry, rz);
  const mu = G * (o.mass + b.mass);
  const hx = ry * vz - rz * vy, hy = rz * vx - rx * vz, hz = rx * vy - ry * vx;
  const h2 = hx * hx + hy * hy + hz * hz;
  const v2 = vx * vx + vy * vy + vz * vz;
  const energy = 0.5 * v2 - mu / d;
  const e = Math.sqrt(Math.max(0, 1 + (2 * energy * h2) / (mu * mu)));
  const q = h2 / mu / (1 + e);
  const rt = tidalRadius(b.radius, b.mass, o.mass);
  const beta = q > 0 ? rt / q : Infinity;
  return { distance: d, tidalRadius: rt, periapsis: q, beta, fraction: strippedFraction(b, beta), radialVelocity: d > 0 ? (rx * vx + ry * vy + rz * vz) / d : 0 };
}

export interface TidalEncounter extends TidalPrediction {
  body: CelestialBody;
  perturber: CelestialBody;
}

/**
 * The encounter (if any) in which `b` is being stripped right now: a heavier body whose two-body orbit with
 * `b` reaches a penetration factor that strips mass, at the moment of disruption (crossing r_t if β ≥ 1, at
 * periapsis otherwise). `handled(b, o)` excludes passages already dealt with.
 */
export function tidalEncounter(b: CelestialBody, bodies: readonly CelestialBody[], handled?: (b: CelestialBody, o: CelestialBody) => boolean, G = G_CONST): TidalEncounter | null {
  if (!canBeDisrupted(b)) return null;
  const k = b.radius ** 3 / b.mass; // r_t³ = k M
  const bmin = betaMinOf(b);
  let best: TidalEncounter | null = null;
  for (const o of bodies) {
    if (o === b || o.isWormhole || !(o.mass > b.mass) || (b.stream !== undefined && o.stream === b.stream)) continue;
    const dx = o.position.x - b.position.x, dy = o.position.y - b.position.y, dz = o.position.z - b.position.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    // watch zone: within r_t/β_min, where stripping begins
    const watch3 = (k * o.mass) / (bmin * bmin * bmin);
    if (d2 * Math.sqrt(d2) > watch3) continue;
    if (handled?.(b, o)) continue;
    const p = tidalPrediction(b, o, G);
    if (p.tidalRadius <= o.radius) continue; // inside a horizon (or the perturber): swallowed or hit whole
    if (p.fraction <= 0) continue;
    const contact = b.radius + o.radius;
    const deep = p.beta >= 1;
    let now: boolean;
    if (p.periapsis <= contact) {
      // collision course: torn apart at r_t only if the surface is more than a dynamical time away
      now = deep && p.distance <= p.tidalRadius && !impactsFirst(b, o, p.distance, G);
    } else now = deep ? p.distance <= p.tidalRadius : p.radialVelocity >= 0;
    if (!now) continue;
    if (!best || p.distance / p.tidalRadius < best.distance / best.tidalRadius) best = { ...p, body: b, perturber: o };
  }
  return best;
}

/**
 * True if the body will hit the perturber before its parts can separate: it is closing in on a
 * collision course and reaches contact within its own dynamical time √(R³/(Gm)), the time tides need to
 * pull it apart. It then strikes essentially intact, and is left to the collision system.
 */
export function impactsFirst(b: CelestialBody, o: CelestialBody, d: number, G = G_CONST): boolean {
  const p = tidalPrediction(b, o, G);
  if (!(p.radialVelocity < 0)) return false;
  const contact = b.radius + o.radius;
  if (p.periapsis >= contact) return false;
  // time to contact, at least as fast as the present closing speed (gravity only speeds it up)
  const tContact = (d - contact) / -p.radialVelocity;
  return tContact < Math.sqrt(b.radius ** 3 / (G * b.mass));
}

/** Cumulative mass fraction of a uniform sphere along an axis, x in units of R. */
const massBelow = (x: number) => 0.5 + 0.75 * x - 0.25 * x * x * x;
/** ∫ x (3/4)(1 − x²) dx. */
const moment = (x: number) => 0.75 * (0.5 * x * x - 0.25 * x ** 4);

function quantile(F: number): number {
  if (F <= 0) return -1;
  if (F >= 1) return 1;
  let lo = -1, hi = 1;
  for (let it = 0; it < 80; it++) {
    const mid = 0.5 * (lo + hi);
    if (massBelow(mid) < F) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/**
 * Offsets (in units of R) of the centres of mass of n equal-mass slices of a uniform sphere, cut
 * perpendicular to an axis, covering the mass fractions F0…F1 counted from the −R end. The mass per unit
 * length along the axis is (3/4)(1 − x²) (in units of m/R).
 */
export function sliceCentroidsBetween(F0: number, F1: number, n: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const a = quantile(F0 + ((F1 - F0) * k) / n), b = quantile(F0 + ((F1 - F0) * (k + 1)) / n);
    out.push((moment(b) - moment(a)) / ((F1 - F0) / n));
  }
  return out;
}

/** Centroids of N equal slices of the whole sphere. */
export function sliceCentroids(N: number): number[] {
  return sliceCentroidsBetween(0, 1, N);
}

export interface TidalDisruptionEvent {
  body: CelestialBody;
  perturber: CelestialBody;
  /** The debris parcels. */
  parcels: CelestialBody[];
  /** The surviving core (the same object as `body`), or null after a complete disruption. */
  remnant: CelestialBody | null;
  /** Mass before, and the fraction stripped (1 = complete disruption). */
  initialMass: number;
  fraction: number;
  beta: number;
  distance: number;
  tidalRadius: number;
  periapsis: number;
  /** Fraction of the debris mass bound to the perturber (negative two-body orbital energy, 1PN with relativity). */
  boundFraction: number;
  /** Spread of the debris' specific orbital energy about the perturber (max − min over the parcels, J/kg). */
  energySpread: number;
  /** Estimates (see the file comment): return time of the most bound debris (s), peak fallback rate (kg/s), ratio to Eddington (black holes). */
  fallbackTime: number;
  peakFallbackRate: number;
  eddingtonRatio: number | null;
  record: CollisionRecord;
}

const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });

/** Eddington accretion rate of a mass M (kg/s) for radiative efficiency η. */
export function eddingtonRate(M: number, G = G_CONST, c = 299792458, eta = ACCRETION_EFFICIENCY): number {
  return (4 * Math.PI * G * M * PROTON_MASS) / (eta * THOMSON_CROSS_SECTION * c);
}

/**
 * Strips the body of an encounter (see the file comment). In a complete disruption the caller removes
 * `body` and adds `parcels`; in a partial one `body` stays (now the smaller remnant) and `parcels` are added.
 */
export function disrupt(enc: TidalEncounter, G: number, newId: () => string, N = TIDAL_PARCELS, c?: number): TidalDisruptionEvent {
  const { body: b, perturber: o } = enc;
  const before = budgetOf([{ body: b, position: b.position }, { body: o, position: o.position }]);
  let n = { x: b.position.x - o.position.x, y: b.position.y - o.position.y, z: b.position.z - o.position.z };
  const dn = Math.hypot(n.x, n.y, n.z);
  n = dn > 0 ? { x: n.x / dn, y: n.y / dn, z: n.z / dn } : { x: 1, y: 0, z: 0 };
  const full = enc.fraction >= 1;
  const f = full ? 1 : enc.fraction;
  const M0 = b.mass, V0 = b.volume, R = b.radius, w = { ...b.angularVelocity };
  const P0 = { ...b.position }, U0 = { ...b.velocity };
  const S = b.spinAngularMomentum;
  const stream = `stream-${newId()}`;
  // slices: the whole body, or two equal caps at the ends of the axis (near side first)
  let offsets: number[];
  if (full) offsets = sliceCentroids(N);
  else {
    const perCap = Math.max(1, Math.round((N / 2) * f));
    offsets = [...sliceCentroidsBetween(0, f / 2, perCap), ...sliceCentroidsBetween(1 - f / 2, 1, perCap)];
  }
  const count = offsets.length;
  const m = (f * M0) / count;
  const parcels: CelestialBody[] = [];
  // angular momentum the parcels' motion carries relative to the centre of mass: Σ m d × (ω × d)
  let carried = { x: 0, y: 0, z: 0 };
  offsets.forEach((x, k) => {
    const d = { x: n.x * x * R, y: n.y * x * R, z: n.z * x * R };
    const u = cross(w, d);
    const l = cross(d, u);
    carried = { x: carried.x + m * l.x, y: carried.y + m * l.y, z: carried.z + m * l.z };
    parcels.push(
      new CelestialBody({
        id: newId(),
        name: `${b.name} debris ${k + 1}`,
        type: 'custom',
        color: b.color,
        mass: m,
        volume: (f * V0) / count,
        position: { x: P0.x + d.x, y: P0.y + d.y, z: P0.z + d.z },
        velocity: { x: U0.x + u.x, y: U0.y + u.y, z: U0.z + u.z },
        trailVisible: b.trailVisible,
        albedo: b.albedo,
        stream,
      }),
    );
  });
  // the rest of the spin angular momentum: the core's spin, or shared by the parcels
  const rest = { x: S.x - carried.x, y: S.y - carried.y, z: S.z - carried.z };
  let remnant: CelestialBody | null = null;
  if (full) {
    const I = UNIFORM_SPHERE_INERTIA * m * parcels[0].radius ** 2;
    for (const p of parcels) p.angularVelocity = { x: rest.x / count / I, y: rest.y / count / I, z: rest.z / count / I };
  } else {
    // the core keeps the rest of the mass at the same mean density, centre and velocity (the two caps are
    // symmetric, so the centre of mass does not move)
    b.mass = (1 - f) * M0;
    b.setVolume((1 - f) * V0);
    const I = UNIFORM_SPHERE_INERTIA * b.mass * b.radius ** 2;
    b.angularVelocity = { x: rest.x / I, y: rest.y / I, z: rest.z / I };
    b.stream = stream;
    b.remnant = true;
    remnant = b;
  }
  for (const p of parcels) {
    p.rotationPhase = b.rotationPhase;
    p.properTime = b.properTime;
  }
  // two-body orbital energy about the perturber; with relativity (c given), the conserved 1PN energy of a
  // test body, which matches the 1PN motion (the Newtonian energy would misjudge boundness at ~0.1 c)
  const energyOf = (pos: Vec3, vel: Vec3, mass: number) => {
    const vx = vel.x - o.velocity.x, vy = vel.y - o.velocity.y, vz = vel.z - o.velocity.z;
    const r = Math.hypot(pos.x - o.position.x, pos.y - o.position.y, pos.z - o.position.z);
    const v2 = vx * vx + vy * vy + vz * vz, u = (G * (o.mass + mass)) / r;
    return 0.5 * v2 - u + (c ? (0.375 * v2 * v2 + 1.5 * u * v2 + 0.5 * u * u) / (c * c) : 0);
  };
  let bound = 0, eMin = Infinity, eMax = -Infinity;
  for (const p of parcels) {
    const eps = energyOf(p.position, p.velocity, p.mass);
    if (eps < 0) bound += p.mass;
    eMin = Math.min(eMin, eps);
    eMax = Math.max(eMax, eps);
  }
  // flare estimates from the frozen-in energy spread ±GMR/d² about the body's own orbital energy
  const dE = (G * o.mass * R) / enc.distance ** 2;
  const epsMin = energyOf(P0, U0, M0) - dE;
  let fallbackTime = Infinity, peakFallbackRate = 0;
  if (epsMin < 0) {
    fallbackTime = (2 * Math.PI * G * o.mass) / (-2 * epsMin) ** 1.5;
    peakFallbackRate = (f * M0 * -epsMin) / (3 * dE * fallbackTime);
  }
  const eddingtonRatio = o.isBlackHole ? peakFallbackRate / eddingtonRate(o.mass, G, c ?? 299792458) : null;

  const rel = { x: U0.x - o.velocity.x, y: U0.y - o.velocity.y, z: U0.z - o.velocity.z };
  const after = [...parcels, ...(remnant ? [remnant] : []), o];
  const record: CollisionRecord = {
    kind: 'tidal-disruption',
    participants: [b.name, o.name],
    ids: [b.id, o.id],
    stepFraction: 1,
    time: 0,
    relativeVelocity: rel,
    impactSpeed: Math.hypot(rel.x, rel.y, rel.z),
    normal: n,
    before,
    after: budgetOf(after.map((x) => ({ body: x, position: x.position }))),
    tidal: { beta: enc.beta, fraction: f, boundFraction: f > 0 ? bound / (f * M0) : 0, fallbackTime, peakFallbackRate, eddingtonRatio },
  };
  return {
    body: b,
    perturber: o,
    parcels,
    remnant,
    initialMass: M0,
    fraction: f,
    beta: enc.beta,
    distance: enc.distance,
    tidalRadius: enc.tidalRadius,
    periapsis: enc.periapsis,
    boundFraction: bound / (f * M0),
    energySpread: eMax - eMin,
    fallbackTime,
    peakFallbackRate,
    eddingtonRatio,
    record,
  };
}
