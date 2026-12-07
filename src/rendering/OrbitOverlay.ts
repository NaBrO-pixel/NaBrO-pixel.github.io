import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { CelestialBody } from '../objects/CelestialBody';
import type { BodyAnalysis } from '../physics/Analysis';
import { positionAtTrueAnomaly } from '../physics/OrbitalMechanics';
import type { PredictedPath } from '../physics/TrajectoryPredictor';
import type { CameraController } from './CameraController';
import { ringTexture } from './textures';

type RenderState = ReadonlyMap<string, { position: THREE.Vector3; displayRadius: number }>;

/** A labelled point marker (sprite of constant on-screen size plus a text label). */
class Marker {
  readonly sprite: THREE.Sprite;
  readonly label: CSS2DObject;
  constructor(text: string, color: number, parent: THREE.Object3D) {
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture(), color, transparent: true, depthTest: false, opacity: 0.95 }));
    this.sprite.renderOrder = 12;
    const div = document.createElement('div');
    div.className = 'orbit-marker-label';
    div.textContent = text;
    this.label = new CSS2DObject(div);
    this.label.center.set(-0.15, 0.5);
    this.sprite.add(this.label);
    parent.add(this.sprite);
    this.hide();
  }
  setText(t: string): void {
    if (this.label.element.textContent !== t) this.label.element.textContent = t;
  }
  show(p: THREE.Vector3, cam: CameraController, vh: number, px = 9): void {
    this.sprite.visible = true;
    this.label.visible = true;
    this.sprite.position.copy(p);
    this.sprite.scale.setScalar(px * 2 * cam.worldPerPixel(p, vh));
  }
  hide(): void {
    this.sprite.visible = false;
    this.label.visible = false;
  }
}

/**
 * Orbital overlays (display only):
 *  - predicted future paths of every body, dashed, in the body's colour (past paths are the solid trails);
 *  - for the selected body: its osculating two-body orbit about its primary (solid conic), the orbital
 *    plane (faint filled ellipse), periapsis and apoapsis markers;
 *  - the five Lagrange points of the selected body and its primary.
 * Vertices are stored relative to an origin so that float32 keeps its precision at astronomical distances.
 */
export class OrbitOverlay {
  readonly group = new THREE.Group();
  private predictions = new Map<string, THREE.Line>();
  private orbitLine: THREE.Line;
  private orbitAttr: THREE.BufferAttribute;
  private plane: THREE.Mesh;
  private planeAttr: THREE.BufferAttribute;
  private peri: Marker;
  private apo: Marker;
  private lagrange: Marker[];
  private static readonly N = 256;

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    const N = OrbitOverlay.N;
    this.orbitAttr = new THREE.BufferAttribute(new Float32Array((N + 1) * 3), 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.orbitAttr);
    this.orbitLine = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x9bd7ff, transparent: true, opacity: 0.85, depthWrite: false }));
    this.orbitLine.frustumCulled = false;
    this.planeAttr = new THREE.BufferAttribute(new Float32Array((N + 2) * 3), 3);
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', this.planeAttr);
    const idx: number[] = [];
    for (let i = 1; i <= N; i++) idx.push(0, i, i + 1);
    pg.setIndex(idx);
    this.plane = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ color: 0x5aa9ff, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false }));
    this.plane.frustumCulled = false;
    this.group.add(this.orbitLine, this.plane);
    this.peri = new Marker('Pe', 0xffb86b, this.group);
    this.apo = new Marker('Ap', 0x9bd7ff, this.group);
    this.lagrange = ['L1', 'L2', 'L3', 'L4', 'L5'].map((t) => new Marker(t, 0xc792ff, this.group));
    this.hideOrbit();
  }

  private hideOrbit(): void {
    this.orbitLine.visible = false;
    this.plane.visible = false;
    this.peri.hide();
    this.apo.hide();
  }

  /** Predicted paths (dashed, body colour). `paths` null hides them. */
  updatePredictions(paths: ReadonlyMap<string, PredictedPath> | null, bodies: readonly CelestialBody[]): void {
    const colors = new Map(bodies.map((b) => [b.id, b.color]));
    const seen = new Set<string>();
    if (paths) {
      for (const p of paths.values()) {
        if (p.points.length < 6) continue;
        seen.add(p.id);
        let line = this.predictions.get(p.id);
        const n = p.points.length / 3;
        if (!line || (line.geometry.getAttribute('position') as THREE.BufferAttribute).count < n) {
          if (line) this.disposeLine(p.id, line);
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Math.max(n, 16) * 3), 3));
          line = new THREE.Line(g, new THREE.LineDashedMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthWrite: false }));
          line.frustumCulled = false;
          this.predictions.set(p.id, line);
          this.group.add(line);
        }
        const attr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
        const a = attr.array as Float32Array;
        const ox = p.points[0], oy = p.points[1], oz = p.points[2];
        line.position.set(ox, oy, oz);
        let len = 0;
        for (let i = 0; i < n; i++) {
          a[i * 3] = p.points[i * 3] - ox;
          a[i * 3 + 1] = p.points[i * 3 + 1] - oy;
          a[i * 3 + 2] = p.points[i * 3 + 2] - oz;
          if (i > 0) len += Math.hypot(a[i * 3] - a[i * 3 - 3], a[i * 3 + 1] - a[i * 3 - 2], a[i * 3 + 2] - a[i * 3 - 1]);
        }
        attr.needsUpdate = true;
        line.geometry.setDrawRange(0, n);
        line.computeLineDistances();
        const mat = line.material as THREE.LineDashedMaterial;
        mat.dashSize = mat.gapSize = Math.max(len / 160, 1e-9);
        mat.color.set(colors.get(p.id) ?? '#ffffff');
        line.visible = true;
      }
    }
    for (const [id, line] of this.predictions) if (!seen.has(id)) this.disposeLine(id, line);
  }

  private disposeLine(id: string, line: THREE.Line): void {
    this.group.remove(line);
    line.geometry.dispose();
    (line.material as THREE.Material).dispose();
    this.predictions.delete(id);
  }

  /** Osculating orbit, plane and apsides of the selected body, and Lagrange points. */
  updateSelected(body: CelestialBody | null, an: BodyAnalysis | null, rs: RenderState, cam: CameraController, vh: number, showOrbit: boolean, showLagrange: boolean): void {
    const prim = an?.primary ?? null;
    const primPos = prim ? rs.get(prim.id)?.position : undefined;
    const orb = an?.orbit?.orbit;
    if (!body || !showOrbit || !orb || !primPos || orb.q === 0) this.hideOrbit();
    else {
      const N = OrbitOverlay.N;
      // ellipse: the whole orbit; open orbits: between the asymptotes, out to a few times the current distance
      let nuMax = Math.PI;
      if (orb.e >= 1) {
        const rMax = 4 * Math.max(orb.r, orb.q);
        const p = orb.q * (1 + orb.e);
        nuMax = Math.min(Math.acos(Math.max(-1, Math.min(1, (p / rMax - 1) / orb.e))), Math.acos(-1 / orb.e) - 1e-3);
      }
      const a = this.orbitAttr.array as Float32Array;
      const pa = this.planeAttr.array as Float32Array;
      pa[0] = pa[1] = pa[2] = 0;
      for (let i = 0; i <= N; i++) {
        const nu = -nuMax + (2 * nuMax * i) / N;
        const q = positionAtTrueAnomaly(orb, nu) ?? { x: 0, y: 0, z: 0 };
        a[i * 3] = q.x; a[i * 3 + 1] = q.y; a[i * 3 + 2] = q.z;
        pa[(i + 1) * 3] = q.x; pa[(i + 1) * 3 + 1] = q.y; pa[(i + 1) * 3 + 2] = q.z;
      }
      this.orbitAttr.needsUpdate = true;
      this.planeAttr.needsUpdate = true;
      this.orbitLine.position.copy(primPos);
      this.plane.position.copy(primPos);
      this.orbitLine.visible = true;
      this.plane.visible = orb.e < 1;
      (this.orbitLine.material as THREE.LineBasicMaterial).color.set(body.color).lerp(new THREE.Color(0xffffff), 0.4);
      const pe = positionAtTrueAnomaly(orb, 0)!;
      this.peri.show(new THREE.Vector3(primPos.x + pe.x, primPos.y + pe.y, primPos.z + pe.z), cam, vh);
      if (orb.e < 1) {
        const ap = positionAtTrueAnomaly(orb, Math.PI)!;
        this.apo.show(new THREE.Vector3(primPos.x + ap.x, primPos.y + ap.y, primPos.z + ap.z), cam, vh);
      } else this.apo.hide();
    }
    const L = an?.lagrange;
    if (body && showLagrange && L && prim) {
      // the points are computed from physics positions; shift them with the primary's rendered offset
      const off = primPos ? new THREE.Vector3(primPos.x - prim.position.x, primPos.y - prim.position.y, primPos.z - prim.position.z) : new THREE.Vector3();
      L.points.forEach((p, i) => this.lagrange[i].show(new THREE.Vector3(p.x + off.x, p.y + off.y, p.z + off.z), cam, vh, 7));
    } else for (const m of this.lagrange) m.hide();
  }
}

/**
 * Gravitational potential surface: a grid in a horizontal plane (constant Z through the view target) whose
 * height shows the Newtonian potential Φ = −Σ G m / r of all bodies, on a logarithmic scale and coloured by
 * depth. This is a VISUALISATION of a scalar field ("potential well"), not a picture of curved space: in
 * Newtonian gravity nothing is deformed, and the depth axis has no physical length.
 */
export class PotentialSurface {
  readonly mesh: THREE.LineSegments;
  private attr: THREE.BufferAttribute;
  private colors: THREE.BufferAttribute;
  private static readonly N = 64;
  /** Plane height (Z) and extent used for the last update. */
  planeZ = 0;

  constructor(scene: THREE.Scene) {
    const N = PotentialSurface.N;
    const verts = (N + 1) * (N + 1);
    this.attr = new THREE.BufferAttribute(new Float32Array(verts * 3), 3);
    this.colors = new THREE.BufferAttribute(new Float32Array(verts * 3), 3);
    const idx: number[] = [];
    for (let j = 0; j <= N; j++)
      for (let i = 0; i <= N; i++) {
        const k = j * (N + 1) + i;
        if (i < N) idx.push(k, k + 1);
        if (j < N) idx.push(k, k + N + 1);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.attr);
    g.setAttribute('color', this.colors);
    g.setIndex(idx);
    this.mesh = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /**
   * Recomputes the surface around `center` (half-width `extent`) with `phi(x, y, z)` (J/kg). The depth is
   * logarithmic in |Φ| between the edge of the grid and the deepest vertex, scaled to 0.3 × extent.
   */
  update(visible: boolean, center: THREE.Vector3, extent: number, phi: (x: number, y: number, z: number) => number): void {
    this.mesh.visible = visible;
    if (!visible) return;
    const N = PotentialSurface.N;
    this.planeZ = center.z;
    const vals = new Float64Array((N + 1) * (N + 1));
    let lo = Infinity, hi = 0;
    for (let j = 0; j <= N; j++)
      for (let i = 0; i <= N; i++) {
        const x = center.x - extent + (2 * extent * i) / N, y = center.y - extent + (2 * extent * j) / N;
        const v = Math.abs(phi(x, y, center.z));
        vals[j * (N + 1) + i] = v;
        if (v > 0) lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    // clip the singular spikes at the bodies: the deepest 1 % of vertices share the floor
    const sorted = Array.from(vals).filter((v) => v > 0).sort((p, q) => p - q);
    const cap = sorted.length ? sorted[Math.floor(0.99 * (sorted.length - 1))] : hi;
    const span = Math.log(Math.max(cap, lo * 1.0001) / lo);
    const depth = 0.3 * extent;
    const a = this.attr.array as Float32Array, c = this.colors.array as Float32Array;
    for (let j = 0; j <= N; j++)
      for (let i = 0; i <= N; i++) {
        const k = j * (N + 1) + i;
        const v = vals[k];
        const f = v > 0 && span > 0 ? Math.min(1, Math.log(Math.min(v, cap) / lo) / span) : 0;
        a[k * 3] = -extent + (2 * extent * i) / N;
        a[k * 3 + 1] = -extent + (2 * extent * j) / N;
        a[k * 3 + 2] = -depth * f;
        c[k * 3] = 0.25 + 0.75 * f;
        c[k * 3 + 1] = 0.45 + 0.2 * (1 - f);
        c[k * 3 + 2] = 1 - 0.6 * f;
      }
    this.attr.needsUpdate = true;
    this.colors.needsUpdate = true;
    this.mesh.position.copy(center);
  }
}
