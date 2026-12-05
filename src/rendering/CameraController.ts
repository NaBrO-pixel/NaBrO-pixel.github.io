import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export type ViewPreset = 'reset' | 'top' | 'front' | 'side';

const FOV = 50;
const TAN_HALF = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
const UP = new THREE.Vector3(0, 0, 1);

interface CameraAnim {
  t: number;
  duration: number;
  fromTarget: THREE.Vector3;
  toTarget: () => THREE.Vector3;
  fromDir: THREE.Vector3;
  toDir: THREE.Vector3;
  fromDist: number;
  toDist: number;
}

/**
 * Perspective/orthographic camera pair driven by OrbitControls, with Z as the "up" axis
 * (so the XY plane is horizontal). Supports smooth animated focus, preset views and
 * following a moving body.
 */
export class CameraController {
  readonly perspective: THREE.PerspectiveCamera;
  readonly orthographic: THREE.OrthographicCamera;
  readonly controls: OrbitControls;
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  isOrtho = false;
  private orthoBaseHeight = 1;
  private aspect = 1;
  private anim: CameraAnim | null = null;
  private followPos: THREE.Vector3 | null = null;
  /** Remaining logarithmic zoom to apply smoothly (from the zoom buttons). */
  private pendingZoomLog = 0;
  /** Called when the user starts interacting (used to cancel animations). */
  onUserInteract: (() => void) | null = null;

  constructor(dom: HTMLElement) {
    this.perspective = new THREE.PerspectiveCamera(FOV, 1, 0.1, 1e12);
    this.orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, -1e6, 1e6);
    this.perspective.up.copy(UP);
    this.orthographic.up.copy(UP);
    this.camera = this.perspective;
    this.controls = new OrbitControls(this.perspective, dom);
    const c = this.controls;
    c.enableDamping = true;
    c.dampingFactor = 0.12;
    c.screenSpacePanning = true;
    c.zoomSpeed = 1.1;
    c.rotateSpeed = 0.8;
    c.minDistance = 1e-6;
    c.maxDistance = 1e22;
    c.minZoom = 1e-18;
    c.maxZoom = 1e18;
    c.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    c.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    c.addEventListener('start', () => {
      this.anim = null;
      this.onUserInteract?.();
    });
    this.setView('reset', 3e8, new THREE.Vector3(), false);
  }

  get target(): THREE.Vector3 {
    return this.controls.target;
  }

  /** Effective viewing distance (for orthographic: the distance giving the same visible height). */
  get distance(): number {
    if (this.isOrtho) {
      const h = this.orthoBaseHeight / this.orthographic.zoom;
      return h / (2 * TAN_HALF);
    }
    return this.perspective.position.distanceTo(this.controls.target);
  }

  /** World-space size of one screen pixel at the given point. */
  worldPerPixel(point: THREE.Vector3, viewportHeight: number): number {
    if (this.isOrtho) return this.orthoBaseHeight / this.orthographic.zoom / viewportHeight;
    const d = this.perspective.position.distanceTo(point);
    return (2 * d * TAN_HALF) / viewportHeight;
  }

  setSize(width: number, height: number): void {
    this.aspect = width / Math.max(1, height);
    this.perspective.aspect = this.aspect;
    this.perspective.updateProjectionMatrix();
    this.updateOrthoFrustum();
  }

  private updateOrthoFrustum(): void {
    const h = this.orthoBaseHeight / 2;
    this.orthographic.left = -h * this.aspect;
    this.orthographic.right = h * this.aspect;
    this.orthographic.top = h;
    this.orthographic.bottom = -h;
    this.orthographic.updateProjectionMatrix();
  }

  private direction(): THREE.Vector3 {
    return this.camera.position.clone().sub(this.controls.target).normalize();
  }

  /** Places the camera at target + dir * distance (and sets the orthographic zoom to match). */
  private place(target: THREE.Vector3, dir: THREE.Vector3, distance: number): void {
    this.controls.target.copy(target);
    this.perspective.position.copy(target).addScaledVector(dir, distance);
    this.orthographic.position.copy(this.perspective.position);
    if (this.isOrtho) {
      this.orthographic.zoom = this.orthoBaseHeight / (2 * distance * TAN_HALF);
      this.orthographic.updateProjectionMatrix();
    }
  }

  setProjection(ortho: boolean): void {
    if (ortho === this.isOrtho) return;
    const d = this.distance;
    const dir = this.direction();
    const target = this.controls.target.clone();
    if (ortho) {
      this.orthoBaseHeight = 2 * d * TAN_HALF;
      this.orthographic.zoom = 1;
      this.updateOrthoFrustum();
      this.camera = this.orthographic;
    } else {
      this.camera = this.perspective;
    }
    this.isOrtho = ortho;
    this.controls.object = this.camera;
    this.place(target, dir, d);
    this.camera.lookAt(target);
    this.controls.update();
  }

  private presetDirection(view: ViewPreset): THREE.Vector3 {
    switch (view) {
      case 'top':
        return new THREE.Vector3(0, -1e-4, 1).normalize();
      case 'front':
        return new THREE.Vector3(0, -1, 0);
      case 'side':
        return new THREE.Vector3(1, 0, 0);
      default:
        return new THREE.Vector3(0.9, -1.5, 0.85).normalize();
    }
  }

  /** Animates (or jumps) to a preset view direction around `target` at `distance`. */
  setView(view: ViewPreset, distance: number, target: THREE.Vector3, animate = true): void {
    const dir = this.presetDirection(view);
    if (!animate) {
      this.anim = null;
      this.place(target, dir, distance);
      this.camera.lookAt(target);
      this.controls.update();
      return;
    }
    const t = target.clone();
    this.startAnim(() => t, dir, distance);
  }

  /** Smoothly moves the camera to look at a (possibly moving) point from the current direction. */
  focus(getTarget: () => THREE.Vector3, distance: number): void {
    this.startAnim(getTarget, this.direction(), distance);
  }

  private startAnim(toTarget: () => THREE.Vector3, toDir: THREE.Vector3, toDist: number): void {
    this.anim = {
      t: 0,
      duration: 0.7,
      fromTarget: this.controls.target.clone(),
      toTarget,
      fromDir: this.direction(),
      toDir: toDir.clone().normalize(),
      fromDist: this.distance,
      toDist: Math.max(toDist, 1e-6),
    };
  }

  /** Sets wheel/pinch zoom sensitivity (OrbitControls zoomSpeed). */
  setZoomSensitivity(s: number): void {
    this.controls.zoomSpeed = s;
  }

  /** Smoothly zooms by a factor (< 1 moves closer, > 1 moves away) toward the orbit target. */
  zoomBy(factor: number): void {
    this.anim = null;
    this.pendingZoomLog += Math.log(factor);
  }

  get animating(): boolean {
    return this.anim !== null;
  }

  /**
   * Follow a moving point: each frame the camera and orbit target are translated by the point's
   * displacement, so rotating/zooming/panning keep working while following. Pass null to stop.
   */
  follow(point: THREE.Vector3 | null): void {
    if (!point) {
      this.followPos = null;
      return;
    }
    if (this.followPos && !this.anim) {
      const delta = point.clone().sub(this.followPos);
      this.controls.target.add(delta);
      this.perspective.position.add(delta);
      this.orthographic.position.add(delta);
    }
    this.followPos = (this.followPos ?? new THREE.Vector3()).copy(point);
  }

  update(dt: number): void {
    const a = this.anim;
    if (a) {
      a.t = Math.min(1, a.t + dt / a.duration);
      const s = a.t * a.t * (3 - 2 * a.t); // smoothstep easing
      const target = a.fromTarget.clone().lerp(a.toTarget(), s);
      const dir = a.fromDir.clone().lerp(a.toDir, s);
      if (dir.lengthSq() < 1e-8) dir.copy(a.toDir);
      dir.normalize();
      const dist = Math.exp(Math.log(a.fromDist) * (1 - s) + Math.log(a.toDist) * s);
      this.place(target, dir, dist);
      this.camera.lookAt(target);
      if (a.t >= 1) this.anim = null;
    }
    if (this.pendingZoomLog !== 0) {
      const step = Math.abs(this.pendingZoomLog) < 1e-4 ? this.pendingZoomLog : this.pendingZoomLog * Math.min(1, dt * 12);
      this.pendingZoomLog -= step;
      const f = Math.exp(step);
      if (this.isOrtho) {
        this.orthographic.zoom = Math.min(1e18, Math.max(1e-18, this.orthographic.zoom / f));
        this.orthographic.updateProjectionMatrix();
      } else {
        const off = this.perspective.position.clone().sub(this.controls.target).multiplyScalar(f);
        this.perspective.position.copy(this.controls.target).add(off);
      }
    }
    this.controls.update(dt);
    // keep both cameras in sync so switching projection is seamless
    if (this.isOrtho) this.perspective.position.copy(this.orthographic.position);
    else this.orthographic.position.copy(this.perspective.position);
    const d = this.distance;
    if (this.isOrtho) {
      // In orthographic mode zoom does not move the camera; keep it at the effective distance so
      // the (linear) depth range stays centred on what is being looked at.
      const dir = this.direction();
      this.orthographic.position.copy(this.controls.target).addScaledVector(dir, d);
      this.perspective.position.copy(this.orthographic.position);
      this.orthographic.near = -d * 2e3;
      this.orthographic.far = d * 2e3;
      this.orthographic.updateProjectionMatrix();
    } else {
      this.perspective.near = Math.max(d * 1e-6, 1e-9);
      this.perspective.far = d * 1e9 + this.perspective.position.length() * 4;
      this.perspective.updateProjectionMatrix();
    }
  }
}
