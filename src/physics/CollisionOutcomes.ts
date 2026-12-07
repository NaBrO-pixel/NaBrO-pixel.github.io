/**
 * Physically based classification of collisions between planetary bodies, and the extension point
 * for resolving each outcome.
 *
 * Models (all from smoothed-particle-hydrodynamics and N-body impact studies):
 *  - Merging criterion: Kokubo & Genda (2010, ApJ 714:L21), fitted to SPH simulations of
 *    planetary embryo collisions (extended by Genda, Kokubo & Ida 2012, ApJ 744:137). Two bodies
 *    merge if the impact speed is below a critical speed set by the mass ratio and impact angle:
 *      v_cr / v_esc = c₁ΓΘ^c₅ + c₂Γ + c₃Θ^c₅ + c₄,   Γ = (M_t − M_p)/M_tot,  Θ = 1 − b,
 *    with c₁ = 2.43, c₂ = −0.0408, c₃ = 1.86, c₄ = 1.08, c₅ = 5/2, and v_esc the mutual escape
 *    speed √(2G M_tot/(R_t + R_p)).
 *  - Disruption and the largest remnant: Leinhardt & Stewart (2012, ApJ 745:79), "Collisions between
 *    gravity-dominated bodies. I. Outcome regimes and scaling laws":
 *      Q_R = ½ μ V_i² / M_tot                                   (specific impact energy, μ = M_pM_t/M_tot)
 *      Q*_RD(γ=1) = c* (4/5) π ρ₁ G R_C1²                         (equal-mass, head-on threshold)
 *      Q*_RD = Q*_RD(γ=1) ((γ + 1)² / (4γ))^(2/(3μ̄) − 1)          (mass ratio γ = M_p/M_t)
 *      Q*'_RD = Q*_RD (μ / μ_α)^(2 − 3μ̄/2)                         (oblique impacts: only the
 *               interacting part α of the projectile couples, μ_α = αM_pM_t/(αM_p + M_t))
 *      M_lr / M_tot = 1 − Q_R / (2Q*'_RD)                          (Q_R < 1.8 Q*'_RD)
 *      M_lr / M_tot = (0.1 / 1.8^η)(Q_R / Q*'_RD)^η, η = −1.5       (super-catastrophic)
 *    with ρ₁ = 1000 kg/m³, R_C1 the radius of the total mass at density ρ₁, c* = 1.9 and μ̄ = 0.36
 *    (their values for planet-sized, hydrodynamic bodies).
 *  Disruption (Q_R ≥ Q*'_RD) takes precedence over the merging criterion.
 *  - Grazing impacts: b > b_crit = R_t/(R_t + R_p), where the projectile's centre misses the target's
 *    limb; above the merging speed they are hit-and-run (Asphaug 2010; LS12 §4).
 *
 * The models were calibrated on rocky and icy bodies. They are not used for stars (stellar
 * collisions at these speeds end in a merger), black holes (which swallow whatever touches the
 * horizon) or wormholes (which never collide).
 */
import type { CelestialBody } from '../objects/CelestialBody';

export type CollisionOutcome =
  | 'merger' // perfect merging / accretion: one body, all the mass
  | 'partial-accretion' // the target grows, some mass is ejected
  | 'hit-and-run' // grazing: both bodies survive, the projectile is eroded
  | 'erosion' // the target loses mass
  | 'catastrophic-disruption' // the largest remnant has at most half the total mass
  | 'super-catastrophic-disruption'; // the largest remnant has less than a tenth

export const COLLISION_OUTCOME_LABELS: Record<CollisionOutcome, string> = {
  merger: 'complete merger (accretion)',
  'partial-accretion': 'partial accretion',
  'hit-and-run': 'hit-and-run',
  erosion: 'erosion',
  'catastrophic-disruption': 'catastrophic disruption',
  'super-catastrophic-disruption': 'super-catastrophic disruption',
};

/** Which model produced the assessment. */
export type CollisionModel = 'leinhardt-stewart-2012' | 'stellar' | 'black-hole' | 'small-bodies';

/**
 * The scaling laws hold for gravity-dominated bodies. Below roughly a kilometre, material strength
 * rather than gravity holds a body together (Benz & Asphaug 1999) and they do not apply: such
 * collisions are not assessed (merged at the 17 % overlap as before).
 */
export const GRAVITY_REGIME_RADIUS = 1000; // m, radius R_C1 of the combined mass at 1000 kg/m³

export interface CollisionAssessment {
  outcome: CollisionOutcome;
  model: CollisionModel;
  /** Impact speed at contact (m/s) and impact parameter b = sin θ (0 head-on, 1 grazing). */
  impactSpeed: number;
  impactParameter: number;
  /** Mutual escape speed √(2G M_tot/(R_t + R_p)) and the Kokubo & Genda critical merging speed (m/s). */
  escapeSpeed: number;
  criticalSpeed: number;
  /** Specific impact energy Q_R and the (oblique, mass-ratio corrected) disruption threshold Q*'_RD (J/kg). */
  qR: number;
  qRDstar: number;
  /** Predicted mass of the largest remnant (kg). Equal to the total mass for a merger. */
  largestRemnantMass: number;
  /** Hit-and-run: predicted mass of the surviving projectile (kg), from the reversed impact; 0 otherwise. */
  secondRemnantMass: number;
  totalMass: number;
}

const RHO1 = 1000; // kg/m³
const C_STAR = 1.9;
const MU_BAR = 0.36;
const ETA = -1.5;

/** Kokubo & Genda (2010) critical merging speed divided by the mutual escape speed. */
export function gendaCriticalRatio(massRatioGamma: number, b: number): number {
  const theta = 1 - Math.min(1, Math.max(0, b));
  const t5 = Math.pow(theta, 2.5);
  return 2.43 * massRatioGamma * t5 - 0.0408 * massRatioGamma + 1.86 * t5 + 1.08;
}

/** Fraction α of the projectile's mass that overlaps the target in an impact at parameter b (LS12 eq. 11). */
export function interactingFraction(Rt: number, Rp: number, b: number): number {
  const l = (Rt + Rp) * (1 - b);
  if (l >= 2 * Rp) return 1;
  return Math.max(0, (3 * Rp * l * l - l * l * l) / (4 * Rp * Rp * Rp));
}

/** LS12 catastrophic-disruption threshold Q*'_RD (J/kg) for an impact at parameter b. */
export function disruptionThreshold(Mt: number, Mp: number, Rt: number, Rp: number, b: number, G: number): number {
  const M = Mt + Mp;
  const Rc1 = Math.cbrt((3 * M) / (4 * Math.PI * RHO1));
  const q1 = C_STAR * 0.8 * Math.PI * RHO1 * G * Rc1 * Rc1;
  const gamma = Mp / Mt;
  const qRD = q1 * Math.pow(((gamma + 1) * (gamma + 1)) / (4 * gamma), 2 / (3 * MU_BAR) - 1);
  const alpha = interactingFraction(Rt, Rp, b);
  if (!(alpha > 0)) return Infinity; // no overlap: nothing couples
  const mu = (Mp * Mt) / M;
  const muAlpha = (alpha * Mp * Mt) / (alpha * Mp + Mt);
  return qRD * Math.pow(mu / muAlpha, 2 - 1.5 * MU_BAR);
}

/** LS12 universal law for the largest remnant (fraction of the total mass), clamped to [0, 1]. */
export function largestRemnantFraction(qR: number, qRDstar: number): number {
  const x = qR / qRDstar;
  if (!Number.isFinite(x)) return 1;
  if (x < 1.8) return Math.min(1, Math.max(0, 1 - x / 2));
  return Math.min(1, (0.1 / Math.pow(1.8, ETA)) * Math.pow(x, ETA));
}

/**
 * Assesses a collision from the bodies' masses and radii and the relative position and velocity at
 * the moment of contact. The larger body is the target. Deterministic and side-effect free.
 */
export function assessCollision(a: CelestialBody, b: CelestialBody, relPos: { x: number; y: number; z: number }, relVel: { x: number; y: number; z: number }, G: number): CollisionAssessment {
  const [t, p] = a.mass >= b.mass ? [a, b] : [b, a];
  const Mt = t.mass, Mp = p.mass, M = Mt + Mp;
  const Rt = t.radius, Rp = p.radius;
  const v = Math.hypot(relVel.x, relVel.y, relVel.z);
  const r = Math.hypot(relPos.x, relPos.y, relPos.z);
  // b = sin θ at first touch = (perpendicular offset of the paths) / (R_t + R_p); the offset
  // |r × v|/|v| is the same anywhere along the (straight) relative path, so this holds whether the
  // state given is at first touch or later (merge mode merges at a 17 % overlap, after the touch).
  const cx = relPos.y * relVel.z - relPos.z * relVel.y;
  const cy = relPos.z * relVel.x - relPos.x * relVel.z;
  const cz = relPos.x * relVel.y - relPos.y * relVel.x;
  const bImp = r > 0 && v > 0 ? Math.min(1, Math.hypot(cx, cy, cz) / (v * Math.max(Rt + Rp, 1e-300))) : 0;
  const vesc = Math.sqrt((2 * G * M) / Math.max(Rt + Rp, 1e-300));
  const Gamma = (Mt - Mp) / M;
  const vcr = gendaCriticalRatio(Gamma, bImp) * vesc;
  const mu = (Mp * Mt) / M;
  const qR = (0.5 * mu * v * v) / M;
  const qRDstar = disruptionThreshold(Mt, Mp, Rt, Rp, bImp, G);
  const base = { impactSpeed: v, impactParameter: bImp, escapeSpeed: vesc, criticalSpeed: vcr, qR, qRDstar, totalMass: M, secondRemnantMass: 0 };

  if (a.isBlackHole || b.isBlackHole) return { ...base, outcome: 'merger', model: 'black-hole', largestRemnantMass: M };
  if (a.type === 'star' || b.type === 'star') return { ...base, outcome: 'merger', model: 'stellar', largestRemnantMass: M };
  if (Math.cbrt((3 * M) / (4 * Math.PI * RHO1)) < GRAVITY_REGIME_RADIUS) return { ...base, outcome: 'merger', model: 'small-bodies', largestRemnantMass: M };

  const model: CollisionModel = 'leinhardt-stewart-2012';
  const frac = largestRemnantFraction(qR, qRDstar);
  const Mlr = frac * M;
  const grazing = bImp > Rt / (Rt + Rp);
  let outcome: CollisionOutcome;
  // Disruption first: for fast head-on impacts the merging fit would otherwise extend past the
  // energy at which LS12 find the bodies destroyed.
  if (qR >= 1.8 * qRDstar) outcome = 'super-catastrophic-disruption';
  else if (qR >= qRDstar) outcome = 'catastrophic-disruption';
  else if (v <= vcr) return { ...base, outcome: 'merger', model, largestRemnantMass: M };
  else if (grazing) outcome = 'hit-and-run';
  else if (Mlr < Mt) outcome = 'erosion';
  else outcome = 'partial-accretion';
  if (outcome === 'hit-and-run') {
    // the target survives essentially intact; the projectile is eroded (LS12 §4.3)
    return { ...base, outcome, model, largestRemnantMass: Mt, secondRemnantMass: hitAndRunProjectileMass(Mt, Mp, Rt, Rp, bImp, v, G) };
  }
  return { ...base, outcome, model, largestRemnantMass: Mlr };
}

/**
 * Hit-and-run: mass of the projectile that survives (LS12 §4.3, as implemented by Chambers 2013).
 * The impact is reversed: the projectile is treated as a target struck by the part of the target that
 * overlaps its path, α_t M_t, at the same speed, and the universal law gives what is left of it.
 */
export function hitAndRunProjectileMass(Mt: number, Mp: number, Rt: number, Rp: number, b: number, v: number, G: number): number {
  const alphaT = interactingFraction(Rp, Rt, b); // fraction of the target's mass that the projectile meets
  const Mi = alphaT * Mt;
  if (!(Mi > 0)) return Mp;
  const M = Mp + Mi;
  const [mT, mP] = Mp >= Mi ? [Mp, Mi] : [Mi, Mp];
  const mu = (Mp * Mi) / M;
  const qR = (0.5 * mu * v * v) / M;
  // head-on threshold for the reversed pair (the overlap is already the interacting mass)
  const qStar = disruptionThreshold(mT, mP, Math.cbrt(mT), Math.cbrt(mP), 0, G);
  return Math.min(Mp, largestRemnantFraction(qR, qStar) * M);
}
