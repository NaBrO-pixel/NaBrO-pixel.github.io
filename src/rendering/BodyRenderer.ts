import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { CelestialBody } from '../objects/CelestialBody';
import type { CameraController } from './CameraController';
import { accretionDiskTexture, glowTexture, photonRingTexture, ringTexture } from './textures';

interface BodyVisual {
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
  glow: THREE.Sprite | null;
  /** Black holes only: accretion disc (in the XY plane) and camera-facing photon ring. */
  disk: THREE.Mesh | null;
  photon: THREE.Sprite | null;
  /** Wormholes only: camera-facing swirl and rim. */
  swirl: THREE.Sprite | null;
  rim: THREE.Sprite | null;
  label: CSS2DObject;
  labelText: HTMLSpanElement;
  type: CelestialBody['type'];
  color: string;
  name: string;
}

const MAX_STAR_LIGHTS = 4;

/**
 * Renders each body as a real Three.js sphere at its (interpolated) physics position.
 * Geometry is shared between all bodies. Bodies that would be smaller than a few pixels are drawn
 * enlarged so they stay visible and clickable; this is display-only (physics uses true radii).
 */
export class BodyRenderer {
  readonly group = new THREE.Group();
  private visuals = new Map<string, BodyVisual>();
  private geomHigh = new THREE.SphereGeometry(1, 48, 32);
  private geomLow = new THREE.SphereGeometry(1, 20, 14);
  private diskGeom = new THREE.PlaneGeometry(2, 2, 24, 24); // subdivided: keeps log-depth interpolation accurate
  private clock = new THREE.Clock();
  /** Dashed lines joining the two mouths of each wormhole, keyed by the lower mouth id. */
  private links = new Map<string, THREE.Line>();
  private lowQuality = false;
  private selection: THREE.Sprite;
  private starLights: THREE.PointLight[] = [];
  private headlight: THREE.DirectionalLight;
  private ambient: THREE.AmbientLight;
  /** Rendered position and display radius of each body for the current frame. */
  readonly renderState = new Map<string, { position: THREE.Vector3; displayRadius: number }>();

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    this.selection = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: ringTexture(), color: 0x7cc4ff, transparent: true, depthTest: false, opacity: 0.9 }),
    );
    this.selection.visible = false;
    this.selection.renderOrder = 10;
    scene.add(this.selection);
    this.ambient = new THREE.AmbientLight(0xffffff, 0.35);
    scene.add(this.ambient);
    this.headlight = new THREE.DirectionalLight(0xffffff, 1.6);
    scene.add(this.headlight);
    scene.add(this.headlight.target);
    // A fixed number of point lights (unused ones have zero intensity) avoids shader recompiles.
    for (let i = 0; i < MAX_STAR_LIGHTS; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 0, 0);
      scene.add(l);
      this.starLights.push(l);
    }
  }

  setLowQuality(low: boolean): void {
    this.lowQuality = low;
    for (const v of this.visuals.values()) v.mesh.geometry = low ? this.geomLow : this.geomHigh;
  }

  private createVisual(body: CelestialBody): BodyVisual {
    const color = new THREE.Color(body.color);
    const bh = body.type === 'blackhole';
    const wh = body.type === 'wormhole';
    const material =
      body.type === 'star' || bh || wh
        ? new THREE.MeshBasicMaterial(
            // a wormhole throat is see-through: its swirl is drawn inside it
            wh ? { color: color.clone().multiplyScalar(0.12), transparent: true, opacity: 0.85, depthWrite: false } : { color: bh ? 0x000000 : color },
          )
        : new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, emissive: color.clone().multiplyScalar(0.05) });
    const mesh = new THREE.Mesh(this.lowQuality ? this.geomLow : this.geomHigh, material);
    mesh.userData.bodyId = body.id;
    let glow: THREE.Sprite | null = null;
    if (body.type === 'star') {
      glow = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: glowTexture(), color, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      glow.userData.isGlow = true;
      this.group.add(glow);
    }
    let disk: THREE.Mesh | null = null;
    let photon: THREE.Sprite | null = null;
    if (bh) {
      disk = new THREE.Mesh(
        this.diskGeom,
        new THREE.MeshBasicMaterial({ map: accretionDiskTexture(), color, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
      );
      disk.rotation.x = 0.35; // slightly tilted so the disc reads as a disc from the default top-down view
      this.group.add(disk);
      photon = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: photonRingTexture(), color: color.clone().lerp(new THREE.Color(0xffffff), 0.45), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      this.group.add(photon);
    }
    let swirl: THREE.Sprite | null = null;
    let rim: THREE.Sprite | null = null;
    if (wh) {
      swirl = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: accretionDiskTexture(), color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.9 }),
      );
      rim = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: photonRingTexture(), color: color.clone().lerp(new THREE.Color(0xffffff), 0.35), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      swirl.renderOrder = 2;
      rim.renderOrder = 3;
      this.group.add(swirl, rim);
    }
    const div = document.createElement('div');
    div.className = 'body-label';
    const dot = document.createElement('i');
    dot.style.background = body.color;
    const text = document.createElement('span');
    text.textContent = body.name;
    div.append(dot, text);
    const label = new CSS2DObject(div);
    label.center.set(-0.08, 1.15);
    mesh.add(label);
    this.group.add(mesh);
    return { mesh, material, glow, disk, photon, swirl, rim, label, labelText: text, type: body.type, color: body.color, name: body.name };
  }

  private disposeVisual(v: BodyVisual): void {
    this.group.remove(v.mesh);
    v.mesh.remove(v.label);
    v.label.element.remove();
    v.material.dispose();
    if (v.glow) {
      this.group.remove(v.glow);
      v.glow.material.dispose();
    }
    if (v.disk) {
      this.group.remove(v.disk);
      (v.disk.material as THREE.Material).dispose();
    }
    if (v.photon) {
      this.group.remove(v.photon);
      v.photon.material.dispose();
    }
    for (const s of [v.swirl, v.rim]) {
      if (!s) continue;
      this.group.remove(s);
      s.material.dispose();
    }
  }

  /** Adds/removes/refreshes visuals so they match the body list. */
  sync(bodies: readonly CelestialBody[]): void {
    const ids = new Set(bodies.map((b) => b.id));
    for (const [id, v] of this.visuals) {
      if (!ids.has(id)) {
        this.disposeVisual(v);
        this.visuals.delete(id);
        this.renderState.delete(id);
      }
    }
    for (const b of bodies) {
      let v = this.visuals.get(b.id);
      if (v && v.type !== b.type) {
        this.disposeVisual(v);
        this.visuals.delete(b.id);
        v = undefined;
      }
      if (!v) {
        v = this.createVisual(b);
        this.visuals.set(b.id, v);
      }
      if (v.color !== b.color) {
        v.color = b.color;
        const c = new THREE.Color(b.color);
        if (v.type === 'wormhole') v.material.color.copy(c).multiplyScalar(0.12);
        else if (v.type !== 'blackhole') v.material.color.copy(c);
        if (v.swirl) v.swirl.material.color.copy(c);
        if (v.rim) v.rim.material.color.copy(c).lerp(new THREE.Color(0xffffff), 0.35);
        if (v.disk) (v.disk.material as THREE.MeshBasicMaterial).color.copy(c);
        if (v.photon) v.photon.material.color.copy(c).lerp(new THREE.Color(0xffffff), 0.45);
        if (v.material instanceof THREE.MeshStandardMaterial) v.material.emissive.copy(c).multiplyScalar(0.05);
        if (v.glow) v.glow.material.color.copy(c);
        (v.label.element.firstChild as HTMLElement).style.background = b.color;
      }
      if (v.name !== b.name) {
        v.name = b.name;
        v.labelText.textContent = b.name;
      }
    }
  }

  update(
    bodies: readonly CelestialBody[],
    alpha: number,
    cam: CameraController,
    viewportHeight: number,
    minPixels: number,
    showLabels: boolean,
    selectedId: string | null,
  ): void {
    const tmp = new THREE.Vector3();
    const spin = this.clock.getElapsedTime() * 0.6;
    const stars: { b: CelestialBody; p: THREE.Vector3 }[] = [];
    for (const b of bodies) {
      const v = this.visuals.get(b.id);
      if (!v) continue;
      const pp = b.prevPosition;
      const p = b.position;
      tmp.set(pp.x + (p.x - pp.x) * alpha, pp.y + (p.y - pp.y) * alpha, pp.z + (p.z - pp.z) * alpha);
      const minR = 0.5 * minPixels * cam.worldPerPixel(tmp, viewportHeight);
      const r = Math.max(b.radius, minR);
      v.mesh.position.copy(tmp);
      v.mesh.scale.setScalar(r);
      v.label.visible = showLabels;
      if (v.disk && v.photon) {
        v.disk.position.copy(tmp);
        v.disk.rotation.z = -spin;
        // True scale: disc inner edge ≈ 3 r_s (innermost stable orbit), ring ≈ 2.6 r_s (shadow).
        // When the horizon is drawn enlarged to stay visible, keep the decoration compact.
        const enlarged = b.radius < minR;
        v.disk.scale.setScalar(r * (enlarged ? 5 : 12));
        v.photon.position.copy(tmp);
        v.photon.scale.setScalar(r * (enlarged ? 3.2 : 7.2));
      }
      if (v.swirl && v.rim) {
        v.swirl.position.copy(tmp);
        v.swirl.scale.setScalar(r * 2.9);
        v.swirl.material.rotation = spin * 1.7;
        v.rim.position.copy(tmp);
        v.rim.scale.setScalar(r * 2.75);
      }
      if (v.glow) {
        v.glow.position.copy(tmp);
        v.glow.scale.setScalar(r * 5);
        stars.push({ b, p: v.mesh.position });
      }
      let st = this.renderState.get(b.id);
      if (!st) {
        st = { position: new THREE.Vector3(), displayRadius: 0 };
        this.renderState.set(b.id, st);
      }
      st.position.copy(tmp);
      st.displayRadius = r;
    }
    this.updateLinks(bodies);
    // Lighting: the most massive stars become point lights; without stars a camera headlight is used.
    stars.sort((a, b) => b.b.mass - a.b.mass);
    for (let i = 0; i < MAX_STAR_LIGHTS; i++) {
      const l = this.starLights[i];
      const s = stars[i];
      if (s) {
        l.position.copy(s.p);
        l.color.set(s.b.color).lerp(new THREE.Color(0xffffff), 0.6);
        l.intensity = 3.2 / Math.min(stars.length, MAX_STAR_LIGHTS) ** 0.5;
      } else l.intensity = 0;
    }
    this.headlight.intensity = stars.length > 0 ? 0.25 : 1.6;
    this.ambient.intensity = stars.length > 0 ? 0.12 : 0.35;
    this.headlight.position.copy(cam.camera.position);
    this.headlight.target.position.copy(cam.target);

    const sel = selectedId ? this.renderState.get(selectedId) : undefined;
    if (sel) {
      this.selection.visible = true;
      this.selection.position.copy(sel.position);
      const ringMin = 11 * cam.worldPerPixel(sel.position, viewportHeight);
      // Generous ring around small markers, but hug the body when it is large on screen.
      const big = sel.displayRadius > ringMin * 4;
      this.selection.scale.setScalar(Math.max(sel.displayRadius * (big ? 1.35 : 2.9), ringMin * 2));
    } else this.selection.visible = false;
  }

  /** Returns the id of the nearest body hit by the ray, if any. */
  pick(raycaster: THREE.Raycaster): string | null {
    const meshes = [...this.visuals.values()].map((v) => v.mesh);
    const hits = raycaster.intersectObjects(meshes, false);
    return hits.length ? (hits[0].object.userData.bodyId as string) : null;
  }

  dispose(): void {
    for (const v of this.visuals.values()) this.disposeVisual(v);
    this.visuals.clear();
    this.renderState.clear();
  }

  /** Keeps one dashed line between the two mouths of every linked wormhole. */
  private updateLinks(bodies: readonly CelestialBody[]): void {
    const seen = new Set<string>();
    for (const b of bodies) {
      if (!b.isWormhole || !b.linkId || b.id > b.linkId) continue;
      const a = this.renderState.get(b.id);
      const c = this.renderState.get(b.linkId);
      if (!a || !c) continue;
      seen.add(b.id);
      let line = this.links.get(b.id);
      if (!line) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
        line = new THREE.Line(g, new THREE.LineDashedMaterial({ color: b.color, transparent: true, opacity: 0.45, dashSize: 1, gapSize: 1, depthWrite: false }));
        line.frustumCulled = false;
        this.links.set(b.id, line);
        this.group.add(line);
      }
      // origin-relative vertices keep float32 precision at astronomical distances
      line.position.copy(a.position);
      const d = c.position.clone().sub(a.position);
      const attr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
      attr.setXYZ(0, 0, 0, 0);
      attr.setXYZ(1, d.x, d.y, d.z);
      attr.needsUpdate = true;
      const len = d.length();
      const mat = line.material as THREE.LineDashedMaterial;
      mat.dashSize = len / 60;
      mat.gapSize = len / 60;
      mat.color.set(b.color);
      line.computeLineDistances();
    }
    for (const [id, line] of this.links) {
      if (seen.has(id)) continue;
      this.group.remove(line);
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
      this.links.delete(id);
    }
  }
}
