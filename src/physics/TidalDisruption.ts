/**
 * Tidal disruption: a body that comes so close to a heavier one that the tidal (differential) pull
 * across it exceeds its own surface gravity is torn apart.
 *
 * Criterion. The tidal acceleration across a body of mass m and radius R at distance d from a mass M is
 * 2GMR/d³ (Tidal.ts); its surface gravity is Gm/R². They are equal at
 *
 *     d_t = R (2M/m)^{1/3},
 *
 * the Roche limit of a body held together by its own gravity alone (Roche's "rigid" limit, which is the
 * same as R(2ρ_M/ρ_m)^{1/3} in the primary's radius and density). For stars this is 1.26 times the tidal
 * radius R(M/m)^{1/3} usually quoted for tidal disruption events; simulations of stars passing a black hole
 * find full disruption at 0.9–1.8 times that radius depending on the star's structure (Guillochon &
 * Ramirez-Ruiz 2013), so d_t is a fair single criterion. A body is only disrupted if d_t lies outside the
 * point of contact (or, for a black hole, outside the horizon): otherwise it collides, or is swallowed
 * whole, first, as Sun-like stars are by black holes above ~10⁸ M☉. Bodies smaller than
 * GRAVITY_REGIME_RADIUS are held together by material strength, not gravity, and are not disrupted. Tearing a
 * body apart takes about its dynamical time √(R³/(Gm)); a body diving straight into the perturber that
 * reaches its surface sooner hits it essentially intact and is treated as a collision (impactsFirst).
 *
 * Outcome: the frozen-in (ballistic) approximation used for tidal disruption events (Lacy, Townes &
 * Hollenbach 1982; Rees 1988; Lodato, King & Pringle 2009). At disruption every part of the body keeps
 * the velocity it had (centre-of-mass velocity plus rotation) and its position; from then on each part
 * moves on its own orbit, ignoring the debris' self-gravity and pressure. The body is replaced by
 * TIDAL_PARCELS parcels of equal mass, slices of the sphere perpendicular to the line to the perturber
 * (the direction in which tides stretch it), each placed at its slice's centre of mass. Parcels nearer the
 * perturber are deeper in its potential, so the spread of orbital energies, ±GMR/d², comes out naturally:
 * near a black hole about half the debris is bound and falls back, half escapes. Parcels of one stream
 * (same `stream` id) neither attract nor collide with each other (the ballistic approximation) and are
 * not disrupted again.
 *
 * Conservation: mass, momentum and the centre of mass exactly; angular momentum exactly (orbital plus
 * spin: the spin the parcels' motion does not carry stays as their spin). Energy: the body's own binding
 * energy was never counted in the totals and parcels of one stream have no mutual potential energy, so the
 * mechanical energy changes only by (a) the tidal term −GM Σ m d²/r³, by which a line of masses sits deeper
 * in the perturber's field than a sphere (about 0.17 (R/d)² of the orbital energy scale GMm/d, ~10⁻⁵ for a
 * star at a black hole), and (b) for a rotating body, the rotational energy ½ Σ m |ω × d|² that the parcels'
 * motion now carries (rotational energy is not part of the dashboard's kinetic energy).
 */
import { CelestialBody } from '../objects/CelestialBody';
import { GRAVITY_REGIME_RADIUS } from './CollisionOutcomes';
import { budgetOf, type CollisionRecord } from './CollisionSystem';
import { G as G_CONST, UNIFORM_SPHERE_INERTIA } from './constants';
import type { Vec3 } from './vector';

/** Number of parcels a disrupted body becomes. */
export const TIDAL_PARCELS = 16;

/** Distance (m) inside which a body of mass m and radius R is torn apart by a mass M: R (2M/m)^{1/3}. */
export function tidalDisruptionDistance(R: number, m: number, M: number): number {
  return R * Math.cbrt((2 * M) / m);
}

/** A body that can be disrupted: not a black hole or wormhole, gravity-dominated, not already debris. */
export function canBeDisrupted(b: CelestialBody): boolean {
  return !b.isBlackHole && !b.isWormhole && b.stream === undefined && b.mass > 0 && b.radius >= GRAVITY_REGIME_RADIUS;
}

export interface TidalEncounter {
  body: CelestialBody;
  perturber: CelestialBody;
  /** Centre-to-centre distance and the disruption distance (m). */
  distance: number;
  limit: number;
}

/**
 * The body (if any) that `b` is being torn apart by right now: the heavier body for which it is deepest
 * inside the disruption distance, provided that distance is outside contact.
 */
export function tidalEncounter(b: CelestialBody, bodies: readonly CelestialBody[]): TidalEncounter | null {
  if (!canBeDisrupted(b)) return null;
  let best: TidalEncounter | null = null;
  let bestRatio = 1;
  const k = (2 * b.radius ** 3) / b.mass; // d_t³ = k M
  for (const o of bodies) {
    if (o === b || o.isWormhole || !(o.mass > b.mass)) continue;
    const dx = o.position.x - b.position.x, dy = o.position.y - b.position.y, dz = o.position.z - b.position.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    const lim3 = k * o.mass;
    if (d2 * Math.sqrt(d2) > lim3) continue;
    const limit = Math.cbrt(lim3);
    if (limit <= b.radius + o.radius) continue; // contact (or the horizon) comes first
    const d = Math.sqrt(d2);
    if (impactsFirst(b, o, d)) continue;
    const ratio = d / limit;
    if (ratio <= bestRatio) {
      bestRatio = ratio;
      best = { body: b, perturber: o, distance: d, limit };
    }
  }
  return best;
}

/**
 * True if the body will hit the perturber before its parts can separate: it is closing in on a
 * collision course and reaches contact within its own dynamical time √(R³/(Gm)), the time tides need to
 * pull it apart. It then strikes essentially intact, and is left to the collision system.
 */
export function impactsFirst(b: CelestialBody, o: CelestialBody, d: number, G = G_CONST): boolean {
  const rx = b.position.x - o.position.x, ry = b.position.y - o.position.y, rz = b.position.z - o.position.z;
  const vx = b.velocity.x - o.velocity.x, vy = b.velocity.y - o.velocity.y, vz = b.velocity.z - o.velocity.z;
  const vr = (rx * vx + ry * vy + rz * vz) / d;
  if (!(vr < 0)) return false;
  const contact = b.radius + o.radius;
  // periapsis of the two-body orbit: q = p / (1 + e)
  const mu = G * (o.mass + b.mass);
  const hx = ry * vz - rz * vy, hy = rz * vx - rx * vz, hz = rx * vy - ry * vx;
  const h2 = hx * hx + hy * hy + hz * hz;
  const v2 = vx * vx + vy * vy + vz * vz;
  const energy = 0.5 * v2 - mu / d;
  const e = Math.sqrt(Math.max(0, 1 + (2 * energy * h2) / (mu * mu)));
  const q = h2 / mu / (1 + e);
  if (q >= contact) return false;
  // time to contact, at least as fast as the present closing speed (gravity only speeds it up)
  const tContact = (d - contact) / -vr;
  return tContact < Math.sqrt(b.radius ** 3 / (G * b.mass));
}

/**
 * Offsets (in units of R) of the centres of mass of N equal-mass slices of a uniform sphere cut
 * perpendicular to an axis. The mass per unit length along the axis is (3/4)(1 − x²) (in units of m/R);
 * the slices' boundaries are its quantiles.
 */
export function sliceCentroids(N: number): number[] {
  const F = (x: number) => 0.5 + 0.75 * x - 0.25 * x * x * x; // cumulative mass fraction
  const bounds: number[] = [-1];
  for (let k = 1; k < N; k++) {
    let lo = -1, hi = 1;
    for (let it = 0; it < 80; it++) {
      const mid = 0.5 * (lo + hi);
      if (F(mid) < k / N) lo = mid;
      else hi = mid;
    }
    bounds.push(0.5 * (lo + hi));
  }
  bounds.push(1);
  const moment = (x: number) => 0.75 * (0.5 * x * x - 0.25 * x ** 4); // ∫ x (3/4)(1 − x²) dx
  return bounds.slice(0, N).map((a, k) => N * (moment(bounds[k + 1]) - moment(a)));
}

export interface TidalDisruptionEvent {
  body: CelestialBody;
  perturber: CelestialBody;
  parcels: CelestialBody[];
  distance: number;
  limit: number;
  /** Fraction of the debris mass bound to the perturber (negative two-body orbital energy, 1PN with relativity). */
  boundFraction: number;
  /** Spread of the debris' specific orbital energy about the perturber (max − min, J/kg). */
  energySpread: number;
  record: CollisionRecord;
}

const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });

/**
 * Replaces the body of an encounter by its debris stream (see the file comment). Returns the event; the
 * caller removes `body` and adds `parcels`.
 */
export function disrupt(enc: TidalEncounter, G: number, newId: () => string, N = TIDAL_PARCELS, c?: number): TidalDisruptionEvent {
  const { body: b, perturber: o } = enc;
  const before = budgetOf([{ body: b, position: b.position }, { body: o, position: o.position }]);
  let n = { x: b.position.x - o.position.x, y: b.position.y - o.position.y, z: b.position.z - o.position.z };
  const dn = Math.hypot(n.x, n.y, n.z);
  n = dn > 0 ? { x: n.x / dn, y: n.y / dn, z: n.z / dn } : { x: 1, y: 0, z: 0 };
  const m = b.mass / N;
  const R = b.radius;
  const w = b.angularVelocity;
  const stream = `stream-${b.id}`;
  const offsets = sliceCentroids(N).map((x) => x * R);
  const parcels: CelestialBody[] = [];
  // angular momentum the parcels' motion carries relative to the centre of mass: Σ m d × (ω × d)
  let carried = { x: 0, y: 0, z: 0 };
  offsets.forEach((s, k) => {
    const d = { x: n.x * s, y: n.y * s, z: n.z * s };
    const u = cross(w, d);
    const l = cross(d, u);
    carried = { x: carried.x + m * l.x, y: carried.y + m * l.y, z: carried.z + m * l.z };
    parcels.push(
      new CelestialBody({
        id: newId(),
        name: `${b.name} stream ${k + 1}`,
        type: 'custom',
        color: b.color,
        mass: m,
        volume: b.volume / N,
        position: { x: b.position.x + d.x, y: b.position.y + d.y, z: b.position.z + d.z },
        velocity: { x: b.velocity.x + u.x, y: b.velocity.y + u.y, z: b.velocity.z + u.z },
        trailVisible: b.trailVisible,
        albedo: b.albedo,
        stream,
      }),
    );
  });
  // the rest of the body's spin angular momentum stays as the parcels' own spin
  const S = b.spinAngularMomentum;
  const I = UNIFORM_SPHERE_INERTIA * m * parcels[0].radius ** 2;
  const rest = { x: (S.x - carried.x) / N / I, y: (S.y - carried.y) / N / I, z: (S.z - carried.z) / N / I };
  for (const p of parcels) {
    p.angularVelocity = { ...rest };
    p.rotationPhase = b.rotationPhase;
    p.properTime = b.properTime;
  }
  // two-body orbital energy of each parcel about the perturber; with relativity (c given), the conserved
  // 1PN energy of a test body, which matches the 1PN motion: at 0.2 c (a star at a 10⁶ M☉ hole) the
  // Newtonian energy would misjudge which debris is bound
  let bound = 0, eMin = Infinity, eMax = -Infinity;
  for (const p of parcels) {
    const vx = p.velocity.x - o.velocity.x, vy = p.velocity.y - o.velocity.y, vz = p.velocity.z - o.velocity.z;
    const r = Math.hypot(p.position.x - o.position.x, p.position.y - o.position.y, p.position.z - o.position.z);
    const v2 = vx * vx + vy * vy + vz * vz, u = (G * (o.mass + p.mass)) / r;
    const eps = 0.5 * v2 - u + (c ? (0.375 * v2 * v2 + 1.5 * u * v2 + 0.5 * u * u) / (c * c) : 0);
    if (eps < 0) bound += p.mass;
    eMin = Math.min(eMin, eps);
    eMax = Math.max(eMax, eps);
  }
  const rel = { x: b.velocity.x - o.velocity.x, y: b.velocity.y - o.velocity.y, z: b.velocity.z - o.velocity.z };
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
    after: budgetOf([...parcels.map((p) => ({ body: p, position: p.position })), { body: o, position: o.position }]),
  };
  return { body: b, perturber: o, parcels, distance: enc.distance, limit: enc.limit, boundFraction: bound / b.mass, energySpread: eMax - eMin, record };
}
