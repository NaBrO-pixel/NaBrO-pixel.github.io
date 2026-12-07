import * as THREE from 'three';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { AdaptiveGrid } from './AdaptiveGrid';
import { CameraController } from './CameraController';
import { LensingPass, type Lens } from './LensingPass';
import { OrientationGizmo } from './OrientationGizmo';

/** X/Y/Z axes through the origin, scaled to always reach well past the view. */
class WorldAxes {
  readonly group = new THREE.Group();
  private lines: THREE.LineSegments;
  private labels: CSS2DObject[] = [];
  private origin: CSS2DObject;

  constructor() {
    const pos: number[] = [];
    const col: number[] = [];
    const colors = [new THREE.Color(0xff5a5a), new THREE.Color(0x5ad17a), new THREE.Color(0x5a9bff)];
    const dirs = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
    dirs.forEach((d, i) => {
      const c = colors[i];
      const dim = c.clone().multiplyScalar(0.35);
      pos.push(0, 0, 0, d.x, d.y, d.z, 0, 0, 0, -d.x, -d.y, -d.z);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b, dim.r, dim.g, dim.b, dim.r, dim.g, dim.b);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    this.lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8 }));
    this.lines.frustumCulled = false;
    this.group.add(this.lines);
    ['X', 'Y', 'Z'].forEach((t, i) => {
      const div = document.createElement('div');
      div.className = `axis-label axis-${t.toLowerCase()}`;
      div.textContent = `+${t}`;
      const o = new CSS2DObject(div);
      o.userData.dir = dirs[i];
      this.labels.push(o);
      this.group.add(o);
    });
    const od = document.createElement('div');
    od.className = 'axis-label axis-origin';
    od.textContent = '0';
    this.origin = new CSS2DObject(od);
    this.group.add(this.origin);
  }

  update(target: THREE.Vector3, distance: number): void {
    const len = distance * 1e4 + target.length() * 2;
    this.lines.scale.setScalar(len);
    for (const l of this.labels) l.position.copy(l.userData.dir as THREE.Vector3).multiplyScalar(distance * 0.3);
  }

  set visible(v: boolean) {
    this.group.visible = v;
    // CSS2D children follow group visibility through the renderer
  }
}

/**
 * Faint background stars, fixed directions on the sky (far beyond every body): they make the
 * gravitational lensing of black holes visible. Deterministic (seeded) positions.
 */
class StarField {
  readonly points: THREE.Points;

  constructor(count = 3500) {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const z = 2 * rnd() - 1;
      const ph = 2 * Math.PI * rnd();
      const s = Math.sqrt(1 - z * z);
      pos.set([s * Math.cos(ph), s * Math.sin(ph), z], i * 3);
      // mostly faint, a few bright; slightly blue or yellow
      const m = 0.18 + 0.82 * Math.pow(rnd(), 6);
      const tint = rnd();
      col.set([m * (0.85 + 0.15 * tint), m * 0.92, m * (1 - 0.15 * tint)], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.points = new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, depthWrite: true, transparent: false }));
    this.points.frustumCulled = false;
    this.points.renderOrder = -1;
  }

  /** Keeps the sphere centred on the camera, just inside the far plane. */
  update(camera: THREE.Camera, far: number): void {
    this.points.position.copy(camera.position);
    this.points.scale.setScalar(far * 0.5);
  }
}

/**
 * Owns the WebGL renderer, the scene, cameras, grid, axes, orientation gizmo and label renderer.
 * Uses a logarithmic depth buffer so objects from metres to astronomical distances render correctly.
 */
export class SceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly labelRenderer: CSS2DRenderer;
  readonly scene = new THREE.Scene();
  /** Drawn after the main scene (and after lensing), depth-tested against it. */
  readonly overlay = new THREE.Scene();
  readonly camera: CameraController;
  readonly grid = new AdaptiveGrid();
  private axes = new WorldAxes();
  private stars = new StarField();
  private lensing = new LensingPass();
  /** Black holes to lens the view with (set each frame); lensing is off when empty. */
  lenses: Lens[] = [];
  lensingEnabled = true;
  private gizmo = new OrientationGizmo();
  width = 1;
  height = 1;
  private pixelRatioCap = 2;

  constructor(private container: HTMLElement, private gizmoAnchor: HTMLElement | null) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.autoClear = false;
    this.renderer.domElement.className = 'viewport-canvas';
    container.appendChild(this.renderer.domElement);
    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.domElement.className = 'label-layer';
    container.appendChild(this.labelRenderer.domElement);
    this.camera = new CameraController(this.renderer.domElement);
    this.scene.add(this.stars.points);
    this.overlay.add(this.grid.group, this.axes.group);
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(container);
    this.resize();
  }

  setLowQuality(low: boolean): void {
    this.pixelRatioCap = low ? 1 : 2;
    this.resize();
  }

  resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.width = w;
    this.height = h;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.pixelRatioCap));
    this.renderer.setSize(w, h, false);
    const pr = this.renderer.getPixelRatio();
    this.lensing.setSize(Math.round(w * pr), Math.round(h * pr));
    this.labelRenderer.setSize(w, h);
    this.camera.setSize(w, h);
  }

  setGridVisible(v: boolean): void {
    this.grid.visible = v;
  }

  setAxesVisible(v: boolean): void {
    this.axes.visible = v;
  }

  private starsWanted = true;

  /** Background stars (not drawn with the orthographic camera, where a sky at infinity has no image). */
  setStarsVisible(v: boolean): void {
    this.starsWanted = v;
  }

  /** Normalised device coordinates for a client-space pointer position. */
  ndc(clientX: number, clientY: number): THREE.Vector2 {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  }

  raycaster(clientX: number, clientY: number): THREE.Raycaster {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(this.ndc(clientX, clientY), this.camera.camera);
    return rc;
  }

  render(): void {
    const cam = this.camera;
    const d = cam.distance;
    this.grid.update(cam.target, d);
    this.axes.update(cam.target, d);
    this.renderer.setViewport(0, 0, this.width, this.height);
    const c = cam.camera;
    const far = cam.isOrtho ? Math.abs(cam.orthographic.far) : cam.perspective.far;
    this.stars.points.visible = this.starsWanted && !cam.isOrtho;
    this.stars.update(c, far);
    this.renderer.clear();
    if (this.lensingEnabled && this.lenses.length > 0 && this.lensing.prepare(this.lenses, c, cam.isOrtho, this.height)) {
      this.lensing.render(this.renderer, this.scene, c);
    } else this.renderer.render(this.scene, c);
    this.renderer.render(this.overlay, c);
    if (this.gizmoAnchor && this.gizmoAnchor.getClientRects().length > 0) {
      const cr = this.renderer.domElement.getBoundingClientRect();
      const gr = this.gizmoAnchor.getBoundingClientRect();
      const size = Math.min(gr.width, gr.height);
      if (size > 0) {
        this.gizmo.render(this.renderer, cam.camera, { left: gr.left - cr.left, bottom: cr.bottom - gr.bottom, size });
        this.renderer.setViewport(0, 0, this.width, this.height);
      }
    }
    this.labelRenderer.render(this.scene, cam.camera);
    this.labelRenderer.render(this.overlay, cam.camera); // axis labels
  }
}
