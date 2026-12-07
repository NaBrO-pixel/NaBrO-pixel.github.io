import { describe, expect, it } from 'vitest';
import { CRITICAL_IMPACT, deflectionAngle, deflectionTable, einsteinRadius, shadowRadius, tracePhoton, turningPoint, weakDeflection } from '../src/physics/LightBending';
import { C_LIGHT as c, G } from '../src/physics/constants';

const SUN = 1.989e30;
const ARCSEC = Math.PI / 180 / 3600;

/** Deflection measured from a traced ray: angle between incoming and outgoing directions. */
function tracedDeflection(b: number): { alpha: number; captured: boolean } {
  const R = 2e5;
  const { captured, direction } = tracePhoton({ x: -R, y: b, z: 0 }, { x: 1, y: 0, z: 0 }, R);
  return { alpha: Math.atan2(-direction.y, direction.x), captured };
}

describe('Light bending: exact Schwarzschild null geodesics', () => {
  it('shadow: the critical impact parameter is 3√3 GM/c², 2.6 times the horizon', () => {
    expect(CRITICAL_IMPACT).toBeCloseTo(5.196152, 6);
    const M = 4e6 * SUN;
    expect(shadowRadius(M, G, c) / ((2 * G * M) / (c * c))).toBeCloseTo((3 * Math.sqrt(3)) / 2, 12);
  });

  it('turning point: closest approach r_min with b² = r³/(r − 2)', () => {
    for (const b of [6, 10, 100]) {
      const r = 1 / turningPoint(b);
      expect((r * r * r) / (r - 2)).toBeCloseTo(b * b, 6);
    }
  });

  it('weak field: α → 4GM/(c²b), twice the Newtonian value; 1.75″ for light grazing the Sun', () => {
    const b = 1e5;
    expect(deflectionAngle(b) * b).toBeCloseTo(4, 3);
    // next order: α = 4/b + 15π/(4b²) + …
    expect((deflectionAngle(1000) - 4 / 1000) * 1e6).toBeCloseTo((15 * Math.PI) / 4, 0);
    const Rsun = 6.957e8;
    const rg = (G * SUN) / (c * c);
    const sun = deflectionAngle(Rsun / rg) / ARCSEC;
    expect(sun).toBeCloseTo(1.75, 2);
    expect(weakDeflection(SUN, Rsun, G, c) / ARCSEC).toBeCloseTo(1.75, 2);
  });

  it('strong field: α diverges logarithmically at the shadow edge (Bozza 2002)', () => {
    // α ≈ −ln(b/b_c − 1) + ln(216(7 − 4√3)) − π
    for (const e of [1e-3, 1e-5]) {
      const strong = -Math.log(e) + Math.log(216 * (7 - 4 * Math.sqrt(3))) - Math.PI;
      expect(deflectionAngle(CRITICAL_IMPACT * (1 + e))).toBeCloseTo(strong, 2);
    }
    expect(deflectionAngle(CRITICAL_IMPACT * 0.99)).toBe(Infinity);
  });

  it('the traced geodesic agrees with the exact deflection, and rays inside b_c are captured', () => {
    for (const b of [6, 8, 20, 50]) {
      const t = tracedDeflection(b);
      expect(t.captured).toBe(false);
      // the ray starts and ends 2×10⁵ r_g away: the bending beyond that is ≈ 2·(2/R) = 2e-5
      expect(t.alpha).toBeCloseTo(deflectionAngle(b) - 4 / 2e5, 3);
    }
    expect(tracedDeflection(5).captured).toBe(true);
    expect(tracedDeflection(5.19).captured).toBe(true);
    expect(tracedDeflection(5.21).captured).toBe(false);
  });

  it('a ray just outside b_c loops round the photon sphere at r = 3 GM/c²', () => {
    const { points, captured } = tracePhoton({ x: -1e3, y: CRITICAL_IMPACT * (1 + 1e-6), z: 0 }, { x: 1, y: 0, z: 0 }, 1e3);
    expect(captured).toBe(false);
    let rMin = Infinity;
    for (let i = 0; i < points.length; i += 3) rMin = Math.min(rMin, Math.hypot(points[i], points[i + 1]));
    expect(rMin).toBeGreaterThan(3);
    expect(rMin).toBeLessThan(3.01);
    expect(deflectionAngle(CRITICAL_IMPACT * (1 + 1e-6))).toBeGreaterThan(2 * Math.PI); // more than a full loop
  });

  it('Einstein ring: θ_E = √(4GM D_ls/(c² D_l D_s))', () => {
    const M = 4e6 * SUN;
    const Dl = 2.5e20, Ds = 5e20;
    const thE = einsteinRadius(M, Dl, Ds, G, c);
    // a source exactly behind the lens is imaged where the lens equation θ = α(θD_l)·D_ls/D_s holds
    const rg = (G * M) / (c * c);
    expect((deflectionAngle((thE * Dl) / rg) * ((Ds - Dl) / Ds)) / thE).toBeCloseTo(1, 4);
  });

  it('shader table: 0 far away, rising monotonically to the shadow edge', () => {
    const t = deflectionTable(256, 12);
    expect(t[0]).toBe(0);
    expect(t[255]).toBe(12);
    for (let i = 1; i < 256; i++) if (t[i] < 12) expect(t[i]).toBeGreaterThan(t[i - 1]);
    // entry i is at s = b_c/b = 1 − (1 − i/255)²
    const i = 100, s = 1 - (1 - i / 255) ** 2;
    expect(t[i]).toBeCloseTo(deflectionAngle(CRITICAL_IMPACT / s), 5);
  });
});
