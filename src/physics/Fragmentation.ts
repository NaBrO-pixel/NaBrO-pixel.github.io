/**
 * Resolution of non-merging planetary collisions (partial accretion, hit-and-run, erosion and
 * disruption), following the prescription Chambers (2013, Icarus 224:43, "Late-stage planetary
 * accretion including hit-and-run collisions and fragmentation") built on the Leinhardt & Stewart
 * (2012) scaling laws (CollisionOutcomes), as used in N-body planet-formation codes:
 *
 *  - the largest remnant has the mass M_lr given by the scaling law; in a hit-and-run it is the
 *    target, and the projectile survives as a second remnant whose mass comes from the reversed impact;
 *  - the rest of the mass becomes N equal fragments, no lighter than a minimum fragment mass (smaller
 *    debris cannot be followed and stays with the remnants, as in Chambers 2013), N ≤ MAX_FRAGMENTS;
 *  - fragments are ejected in the collision plane at 1.05 times the escape speed (debris from impact
 *    simulations leaves at about the escape speed), so they neither fall straight back nor get
 *    unphysical energy;
 *  - in a hit-and-run the projectile keeps its velocity along the target's surface and loses the
 *    part towards it (a perfectly inelastic glancing contact), so it slides past and leaves, or, if
 *    that is below the escape speed, swings back for a second collision, as hit-and-run projectiles do;
 *  - total mass, linear momentum and the centre of mass are conserved exactly; remnants and fragments
 *    keep their parent bodies' densities.
 * Everything is deterministic: fragment directions are evenly spaced, not random.
 */
import { CelestialBody } from '../objects/CelestialBody';
import type { CollisionAssessment } from './CollisionOutcomes';
import type { Vec3 } from './vector';

/** Debris lighter than this fraction of the colliding mass is not followed (it stays with the remnants). */
export const MIN_FRAGMENT_FRACTION = 0.005;
/** Most fragments made by one collision (keeps the body count, and the O(N²) cost, bounded). */
export const MAX_FRAGMENTS = 32;
/** Fragment ejection speed in units of the escape speed (Chambers 2013). */
export const FRAGMENT_SPEED_FACTOR = 1.05;

export interface FragmentationResult {
  /** The target, now the largest remnant (changed in place), and in a hit-and-run the projectile. */
  survivors: CelestialBody[];
  /** Bodies destroyed (the projectile, except in a hit-and-run). */
  removed: CelestialBody[];
  /** New fragments. */
  fragments: CelestialBody[];
  /** Mass and number of fragments, and the debris folded back into the remnants (kg). */
  fragmentMass: number;
}

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const addk = (a: Vec3, b: Vec3, k: number): Vec3 => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: Vec3) => Math.sqrt(dot(a, a));
const scale = (a: Vec3, k: number): Vec3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });

/** Unit vector perpendicular to n (deterministic choice). */
function perpendicular(n: Vec3): Vec3 {
  const ref = Math.abs(n.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  const p = sub(ref, scale(n, dot(ref, n)));
  return scale(p, 1 / len(p));
}

/**
 * Resolves a collision between `target` (the more massive body) and `projectile`, given their
 * positions at the moment of contact (`pt`, `pp`) and the assessment made there. The bodies' positions
 * and velocities are set to the post-collision state at contact; new fragments are returned.
 * `newId` supplies ids for the fragments.
 */
export function fragmentCollision(target: CelestialBody, projectile: CelestialBody, pt: Vec3, pp: Vec3, as: CollisionAssessment, G: number, newId: () => string): FragmentationResult {
  const Mt = target.mass, Mp = projectile.mass, M = Mt + Mp;
  const P = addk(scale(target.velocity, Mt), projectile.velocity, Mp);
  const com = scale(addk(scale(pt, Mt), pp, Mp), 1 / M);
  const rhoT = target.density, rhoP = projectile.density;
  const rhoMix = M / (target.volume + projectile.volume);
  // collision frame: n from target to projectile, u along the sliding (tangential) motion
  let n = sub(pp, pt);
  const dn = len(n);
  const vrel = sub(projectile.velocity, target.velocity);
  n = dn > 0 ? scale(n, 1 / dn) : len(vrel) > 0 ? scale(vrel, -1 / len(vrel)) : { x: 1, y: 0, z: 0 };
  const vt = sub(vrel, scale(n, dot(vrel, n))); // relative velocity along the surfaces
  const u = len(vt) > len(vrel) * 1e-9 && len(vt) > 0 ? scale(vt, 1 / len(vt)) : perpendicular(n);

  const hitAndRun = as.outcome === 'hit-and-run';
  let Mlr = Math.min(M, Math.max(0, as.largestRemnantMass));
  let Mslr = hitAndRun ? Math.min(Mp, Math.max(0, as.secondRemnantMass)) : 0;
  let Mfrag = Math.max(0, M - Mlr - Mslr);
  // equal fragments no lighter than the minimum, none heavier than the largest remnant if possible
  const mMin = MIN_FRAGMENT_FRACTION * M;
  let N = Math.min(MAX_FRAGMENTS, Math.floor(Mfrag / mMin));
  if (N > 0 && Mlr > 0) N = Math.min(MAX_FRAGMENTS, Math.max(N, Math.ceil(Mfrag / Mlr)));
  if (N === 0) {
    // too little debris to follow: it stays with the remnants
    if (hitAndRun) Mslr += Mfrag;
    else Mlr += Mfrag;
    Mfrag = 0;
  }
  // exact mass bookkeeping
  if (hitAndRun) Mslr = M - Mlr - Mfrag;
  else Mlr = M - Mfrag;

  // remnants keep their parents' densities
  target.mass = Mlr;
  target.setVolume(Mlr / rhoT);
  const survivors = [target];
  const removed: CelestialBody[] = [];
  if (hitAndRun) {
    projectile.mass = Mslr;
    projectile.setVolume(Mslr / rhoP);
    survivors.push(projectile);
  } else removed.push(projectile);

  // positions at contact (re-centred on the centre of mass below)
  target.position = { ...pt };
  if (hitAndRun) projectile.position = addk(pt, n, (target.radius + projectile.radius) * (1 + 1e-9));

  const fragments: CelestialBody[] = [];
  if (N > 0) {
    const mf = Mfrag / N;
    const rf = Math.cbrt((3 * (mf / rhoMix)) / (4 * Math.PI));
    // fragments leave from the body they came off: the projectile in a hit-and-run (spread over
    // ±60° about the direction away from the target), the largest remnant otherwise (all round)
    const source = hitAndRun ? projectile : target;
    const span = hitAndRun ? (2 * Math.PI) / 3 : 2 * Math.PI;
    const step = span / N;
    const ring = Math.max(1.1 * (source.radius + rf), N > 1 ? (1.1 * rf) / Math.sin(Math.min(Math.PI / 2, step / 2)) : 0);
    const escapeMass = hitAndRun ? Mlr + Mslr : Mlr;
    const speed = FRAGMENT_SPEED_FACTOR * Math.sqrt((2 * G * escapeMass) / ring);
    const dirs: Vec3[] = [];
    for (let k = 0; k < N; k++) {
      const phi = hitAndRun ? -span / 2 + step * (k + 0.5) : step * (k + 0.5);
      dirs.push(addk(scale(n, Math.cos(phi)), u, Math.sin(phi)));
    }
    const S = dirs.reduce((acc, d) => addk(acc, d, mf * speed), { x: 0, y: 0, z: 0 }); // fragments' momentum relative to their source

    if (hitAndRun) {
      // glancing contact: the normal part of the relative velocity is lost, the sliding part kept
      const M2 = Mlr + Mslr;
      const V2 = scale(sub(sub(P, scale(vt, (Mfrag * Mlr) / M2)), S), 1 / M);
      target.velocity = addk(V2, vt, -Mslr / M2);
      projectile.velocity = addk(V2, vt, Mlr / M2);
    } else {
      target.velocity = scale(sub(P, S), 1 / M);
    }
    for (let k = 0; k < N; k++) {
      const name = hitAndRun ? `${projectile.name} debris ${k + 1}` : `${target.name}–${projectile.name} debris ${k + 1}`;
      fragments.push(
        new CelestialBody({
          id: newId(),
          name,
          type: 'custom',
          color: hitAndRun ? projectile.color : target.color,
          mass: mf,
          volume: mf / rhoMix,
          position: addk(source.position, dirs[k], ring),
          velocity: addk(source.velocity, dirs[k], speed),
          trailVisible: target.trailVisible,
        }),
      );
    }
  } else if (hitAndRun) {
    const M2 = Mlr + Mslr;
    const V2 = scale(P, 1 / M);
    target.velocity = addk(V2, vt, -Mslr / M2);
    projectile.velocity = addk(V2, vt, Mlr / M2);
  } else {
    target.velocity = scale(P, 1 / M);
  }

  // restore the centre of mass exactly
  const all = [...survivors, ...fragments];
  let c = { x: 0, y: 0, z: 0 };
  for (const b of all) c = addk(c, b.position, b.mass / M);
  const shift = sub(com, c);
  for (const b of all) b.position = addk(b.position, shift, 1);
  for (const b of all) b.prevPosition = { ...b.position };
  return { survivors, removed, fragments, fragmentMass: Mfrag };
}
