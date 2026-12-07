import * as THREE from 'three';

const C = 299792458;
const MAX_RINGS = 14;

interface Ring {
  line: THREE.LineLoop;
  emitted: number;
}

export interface WaveSourceState {
  /** Centre of mass of the radiating pair, its orbital normal, and its orbital period (s). */
  center: THREE.Vector3;
  normal: THREE.Vector3;
  period: number;
  separation: number;
}

/**
 * Draws gravitational waves as rings expanding at the speed of light (in simulated time) from the
 * strongest radiating pair, in its orbital plane. One ring is emitted per wave period, i.e. every
 * half orbit (gravitational waves have twice the orbital frequency), so the ring spacing is the
 * real wavelength λ = c·T_orbit/2. Display only.
 */
export class GravitationalWaveRenderer {
  private group = new THREE.Group();
  private rings: Ring[] = [];
  private circle: THREE.BufferGeometry;
  private nextEmit = Infinity;
  private lastTime = -Infinity;

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < 160; i++) {
      const a = (i / 160) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a), Math.sin(a), 0));
    }
    this.circle = new THREE.BufferGeometry().setFromPoints(pts);
  }

  clear(): void {
    for (const r of this.rings) this.dispose(r);
    this.rings = [];
    this.nextEmit = Infinity;
  }

  private dispose(r: Ring): void {
    this.group.remove(r.line);
    (r.line.material as THREE.Material).dispose();
  }

  update(time: number, source: WaveSourceState | null, show: boolean): void {
    this.group.visible = show;
    if (time < this.lastTime || !show || !source) {
      if (time < this.lastTime || !source) this.clear();
      this.lastTime = time;
      if (!source || !show) return;
    }
    this.lastTime = time;
    const half = source.period / 2;
    const lambda = C * half;
    // Too slow to show: wavelength would be thousands of orbit sizes (planets, ordinary stars).
    if (!(half > 0) || lambda > 2e3 * source.separation) {
      this.clear();
      return;
    }
    const rMax = 6 * lambda;
    if (!Number.isFinite(this.nextEmit)) this.nextEmit = time;
    if ((time - this.nextEmit) / half > MAX_RINGS) this.nextEmit = time - MAX_RINGS * half;
    while (this.nextEmit <= time) {
      if (C * (time - this.nextEmit) < rMax) this.emit(this.nextEmit, source);
      this.nextEmit += half;
    }
    for (let k = this.rings.length - 1; k >= 0; k--) {
      const r = this.rings[k];
      const radius = C * (time - r.emitted);
      if (radius > rMax || this.rings.length - k > MAX_RINGS) {
        this.dispose(r);
        this.rings.splice(k, 1);
        continue;
      }
      r.line.scale.setScalar(Math.max(radius, source.separation * 0.5));
      (r.line.material as THREE.LineBasicMaterial).opacity = 0.75 * (1 - radius / rMax);
    }
  }

  private emit(t: number, s: WaveSourceState): void {
    const line = new THREE.LineLoop(this.circle, new THREE.LineBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.75, depthWrite: false }));
    line.position.copy(s.center);
    line.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.normal.lengthSq() > 0 ? s.normal.clone().normalize() : new THREE.Vector3(0, 0, 1));
    line.frustumCulled = false;
    this.group.add(line);
    this.rings.push({ line, emitted: t });
  }
}
