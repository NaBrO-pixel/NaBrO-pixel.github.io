import type { GravitatingBody } from './GravityEngine';
import type { Vec3 } from './vector';

export interface IntegrableBody extends GravitatingBody {
  velocity: Vec3;
  prevPosition?: Vec3;
}

let scratch = new Float64Array(0);
let vScratch = new Float64Array(0);

/**
 * One Velocity Verlet step of length dt.
 *
 * Precondition: every body's `acceleration` holds a(t) computed from the current positions
 * (step 1 of the algorithm). The step then:
 *   2. x(t+dt) = x(t) + v(t) dt + 1/2 a(t) dt^2
 *   3. a(t+dt) = computeAcc(x(t+dt))
 *   4. v(t+dt) = v(t) + 1/2 (a(t) + a(t+dt)) dt
 *
 * Velocity Verlet is second-order accurate, time-reversible and symplectic, so energy errors stay
 * bounded (oscillate) instead of drifting for orbital problems.
 */
export function velocityVerletStep<T extends IntegrableBody>(
  bodies: readonly T[],
  dt: number,
  computeAcc: (bodies: readonly T[]) => void,
  velocityDependent = false,
): void {
  const n = bodies.length;
  if (scratch.length < n * 3) scratch = new Float64Array(Math.max(n * 3, 64));
  const halfDt2 = 0.5 * dt * dt;
  for (let i = 0; i < n; i++) {
    const b = bodies[i];
    const p = b.position;
    const v = b.velocity;
    const a = b.acceleration;
    if (b.prevPosition) {
      b.prevPosition.x = p.x;
      b.prevPosition.y = p.y;
      b.prevPosition.z = p.z;
    }
    const k = i * 3;
    scratch[k] = a.x;
    scratch[k + 1] = a.y;
    scratch[k + 2] = a.z;
    p.x += v.x * dt + a.x * halfDt2;
    p.y += v.y * dt + a.y * halfDt2;
    p.z += v.z * dt + a.z * halfDt2;
  }
  if (velocityDependent) {
    // Forces that depend on velocity (relativistic terms) need v(t+dt) before it is known:
    // evaluate them with the predicted velocity v(t) + a(t) dt, then restore v(t).
    if (vScratch.length < n * 3) vScratch = new Float64Array(Math.max(n * 3, 64));
    for (let i = 0; i < n; i++) {
      const v = bodies[i].velocity;
      const k = i * 3;
      vScratch[k] = v.x;
      vScratch[k + 1] = v.y;
      vScratch[k + 2] = v.z;
      v.x += scratch[k] * dt;
      v.y += scratch[k + 1] * dt;
      v.z += scratch[k + 2] * dt;
    }
    computeAcc(bodies);
    for (let i = 0; i < n; i++) {
      const v = bodies[i].velocity;
      const k = i * 3;
      v.x = vScratch[k];
      v.y = vScratch[k + 1];
      v.z = vScratch[k + 2];
    }
  } else computeAcc(bodies);
  const halfDt = 0.5 * dt;
  for (let i = 0; i < n; i++) {
    const b = bodies[i];
    const v = b.velocity;
    const a = b.acceleration;
    const k = i * 3;
    v.x += (scratch[k] + a.x) * halfDt;
    v.y += (scratch[k + 1] + a.y) * halfDt;
    v.z += (scratch[k + 2] + a.z) * halfDt;
  }
}
