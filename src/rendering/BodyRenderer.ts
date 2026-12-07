import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { CelestialBody } from '../objects/CelestialBody';
import { iscoRadiusRg } from '../physics/Kerr';
import { CRITICAL_IMPACT, tracePhoton } from '../physics/LightBending';
import type { CameraController } from './CameraController';
import { accretionDiskTexture, glowTexture, photonRingTexture, ringTexture } from './textures';
import { createPlanetMaterial, exposure, MAX_OCCLUDERS, MAX_STARS, surfaceTexture, type PlanetUniforms } from './PlanetMaterial';
import { EARTH_MASS } from '../physics/constants';
import { flux } from '../physics/BodyProperties';

interface BodyVisual {
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial | THREE.ShaderMaterial;
  /** Realistic-lighting material's uniforms (planets, moons, custom bodies). */
  planet: PlanetUniforms | null;
  glow: THREE.Sprite | null;
  /** Black holes only: accretion disc (in the XY plane) and camera-facing photon ring. */
  disk: THREE.Mesh | null;
  photon: THREE.Mesh | null;
  /** Black holes only: ergosphere shell and spin axis (hidden while the hole does not rotate). */
  ergo: THREE.Mesh | null;
  axis: THREE.Line | null;
  /** Black holes only: fan of exact light paths (shown with View → Light rays). */
  rays: THREE.LineSegments | null;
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
const WHITE = new THREE.Color(0xffffff);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const axisTmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();
const q = new THREE.Quaternion();
const qz = new THREE.Quaternion();
const eul = new THREE.Euler(0, 0, 0, 'XYZ');

/** Half-width of the light-ray fan, in GM/c². */
const FAN_R = 30;
let fanGeom: THREE.BufferGeometry | null = null;
/**
 * Light rays arriving from the left (−x) past a hole at the origin, in GM/c² units, traced along
 * exact Schwarzschild null geodesics: impact parameters on both sides, crowded round the shadow
 * edge b_c = 3√3 so that the captured rays, the ones looping round the photon sphere and the
 * gently bent ones are all visible. Captured rays are coloured red, escaping ones yellow-white.
 */
function lightFanGeometry(): THREE.BufferGeometry {
  if (fanGeom) return fanGeom;
  const bc = CRITICAL_IMPACT;
  const bs = [1.5, 3.5, 0.99 * bc, 1.001 * bc, 1.03 * bc, 1.3 * bc, 2 * bc, 3.2 * bc];
  const pos: number[] = [];
  const col: number[] = [];
  for (const sign of [1, -1]) {
    for (const b of bs) {
      const { points, captured } = tracePhoton({ x: -FAN_R, y: sign * b, z: 0 }, { x: 1, y: 0, z: 0 }, FAN_R * 1.05);
      const c = captured ? [1, 0.35, 0.25] : [1, 0.93, 0.6];
      for (let i = 3; i < points.length; i += 3) {
        pos.push(points[i - 3], points[i - 2], points[i - 1], points[i], points[i + 1], points[i + 2]);
        col.push(...c, ...c);
      }
    }
  }
  fanGeom = new THREE.BufferGeometry();
  fanGeom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  fanGeom.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return fanGeom;
}

/**
 * Renders each body as a real Three.js sphere at its (interpolated) physics position.
 * Geometry is shared between all bodies. Bodies that would be smaller than a few pixels are drawn
 * enlarged so they stay visible and clickable; this is display-only (physics uses true radii).
 */
export class BodyRenderer {
  readonly group = new THREE.Group();
  /**
   * Decorations (star glows; black holes' disc, photon ring, ergosphere, spin axis, light rays): drawn after the
   * gravitational-lensing pass, so they are not mistaken for distant background and lensed.
   */
  readonly overlayGroup = new THREE.Group();
  private visuals = new Map<string, BodyVisual>();
  private geomHigh = new THREE.SphereGeometry(1, 48, 32);
  private geomLow = new THREE.SphereGeometry(1, 20, 14);
  private diskGeom = new THREE.PlaneGeometry(2, 2, 24, 24); // subdivided: keeps log-depth interpolation accurate
  private ergoGeom = new THREE.SphereGeometry(1, 28, 14);
  private axisGeom = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, 1)]);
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
  /** Draw the light-ray fan round black holes (View → Light rays around black holes). */
  showLightRays = false;
  /** Inverse-square starlight with eclipses (PlanetMaterial); otherwise Three.js point lights without falloff. */
  private realistic = true;

  setRealisticLighting(on: boolean): void {
    if (on === this.realistic) return;
    this.realistic = on;
    for (const v of this.visuals.values()) this.disposeVisual(v);
    this.visuals.clear(); // recreated with the other material on the next sync
  }

  constructor(scene: THREE.Scene, overlay: THREE.Scene = scene) {
    scene.add(this.group);
    overlay.add(this.overlayGroup);
    this.selection = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: ringTexture(), color: 0x7cc4ff, transparent: true, depthTest: false, opacity: 0.9 }),
    );
    this.selection.visible = false;
    this.selection.renderOrder = 10;
    overlay.add(this.selection);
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
    const kind = body.type === 'moon' ? 'cratered' : body.mass > 10 * EARTH_MASS && body.density < 2500 ? 'gas' : 'rocky';
    const material =
      body.type === 'star' || bh || wh
        ? new THREE.MeshBasicMaterial(
            // a wormhole throat is see-through: its swirl is drawn inside it
            wh ? { color: color.clone().multiplyScalar(0.12), transparent: true, opacity: 0.85, depthWrite: false } : { color: bh ? 0x000000 : color },
          )
        : this.realistic
          ? createPlanetMaterial(surfaceTexture(body.id, kind), color)
          : new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, emissive: color.clone().multiplyScalar(0.05), map: surfaceTexture(body.id, kind) });
    const planet = material instanceof THREE.ShaderMaterial ? (material.uniforms as PlanetUniforms) : null;
    if (planet) planet.atmosphere.value = body.type === 'planet' && body.mass > 0.05 * EARTH_MASS ? 0.55 : 0;
    const mesh = new THREE.Mesh(this.lowQuality ? this.geomLow : this.geomHigh, material);
    mesh.userData.bodyId = body.id;
    let glow: THREE.Sprite | null = null;
    if (body.type === 'star') {
      glow = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: glowTexture(), color, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      glow.userData.isGlow = true;
      this.overlayGroup.add(glow);
    }
    let disk: THREE.Mesh | null = null;
    let photon: THREE.Mesh | null = null;
    let ergo: THREE.Mesh | null = null;
    let axis: THREE.Line | null = null;
    let rays: THREE.LineSegments | null = null;
    if (bh) {
      disk = new THREE.Mesh(
        this.diskGeom,
        new THREE.MeshBasicMaterial({ map: accretionDiskTexture(), color, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
      );
      this.overlayGroup.add(disk);
      // camera-facing, but a subdivided plane rather than a sprite: a single large quad is
      // clipped by the logarithmic depth buffer when it is big compared with the camera distance
      photon = new THREE.Mesh(
        this.diskGeom,
        new THREE.MeshBasicMaterial({ map: photonRingTexture(), color: color.clone().lerp(new THREE.Color(0xffffff), 0.45), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      photon.frustumCulled = false;
      this.overlayGroup.add(photon);
      ergo = new THREE.Mesh(
        this.ergoGeom,
        new THREE.MeshBasicMaterial({ color: color.clone().lerp(new THREE.Color(0x9bd7ff), 0.6), wireframe: true, transparent: true, opacity: 0.22, depthWrite: false }),
      );
      axis = new THREE.Line(this.axisGeom, new THREE.LineBasicMaterial({ color: 0x9bd7ff, transparent: true, opacity: 0.7, depthWrite: false }));
      ergo.frustumCulled = false;
      axis.frustumCulled = false;
      rays = new THREE.LineSegments(lightFanGeometry(), new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.75, depthWrite: false }));
      rays.frustumCulled = false;
      rays.visible = false;
      this.overlayGroup.add(ergo, axis, rays);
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
    return { mesh, material, planet, glow, disk, photon, ergo, axis, rays, swirl, rim, label, labelText: text, type: body.type, color: body.color, name: body.name };
  }

  private disposeVisual(v: BodyVisual): void {
    this.group.remove(v.mesh);
    v.mesh.remove(v.label);
    v.label.element.remove();
    v.material.dispose();
    if (v.glow) {
      this.overlayGroup.remove(v.glow);
      v.glow.material.dispose();
    }
    if (v.disk) {
      this.overlayGroup.remove(v.disk);
      (v.disk.material as THREE.Material).dispose();
    }
    if (v.photon) {
      this.overlayGroup.remove(v.photon);
      (v.photon.material as THREE.Material).dispose();
    }
    for (const o of [v.ergo, v.axis, v.rays]) {
      if (!o) continue;
      this.overlayGroup.remove(o);
      (o.material as THREE.Material).dispose();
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
        if (v.planet) v.planet.color.value.copy(c);
        else if (v.material instanceof THREE.ShaderMaterial) { /* no colour */ }
        else if (v.type === 'wormhole') v.material.color.copy(c).multiplyScalar(0.12);
        else if (v.type !== 'blackhole') v.material.color.copy(c);
        if (v.swirl) v.swirl.material.color.copy(c);
        if (v.rim) v.rim.material.color.copy(c).lerp(new THREE.Color(0xffffff), 0.35);
        if (v.disk) (v.disk.material as THREE.MeshBasicMaterial).color.copy(c);
        if (v.photon) (v.photon.material as THREE.MeshBasicMaterial).color.copy(c).lerp(new THREE.Color(0xffffff), 0.45);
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
    const camQ = (cam.isOrtho ? cam.orthographic : cam.perspective).quaternion;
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
      // rotation: the sphere's poles (local ±Y) along the spin axis (+Z when not rotating), turned by the
      // rotation phase the simulation integrates
      if (!v.disk && !v.swirl) {
        const w = b.angularVelocity;
        const wl = Math.hypot(w.x, w.y, w.z);
        axisTmp.set(0, 0, 1);
        if (wl > 0) axisTmp.set(w.x / wl, w.y / wl, w.z / wl);
        v.mesh.quaternion.setFromUnitVectors(Y_AXIS, axisTmp).multiply(qz.setFromAxisAngle(Y_AXIS, b.rotationPhase));
      }
      v.label.visible = showLabels;
      if (v.disk && v.photon) {
        // Lengths in units of the gravitational radius GM/c², scaled to the drawn horizon size.
        const chi = b.spinMagnitude;
        const rPlus = 1 + Math.sqrt(Math.max(0, 1 - chi * chi)); // horizon in units of rg
        const u = r / rPlus; // drawn size of one rg
        // When the horizon is drawn enlarged to stay visible, keep the decoration compact.
        const enlarged = b.radius < minR;
        const k = enlarged ? 5 / 12 : 1;
        v.disk.position.copy(tmp);
        // True scale: the disc's inner edge (a quarter of its radius) sits at the prograde ISCO
        // (6 GM/c² without spin, down to 1.24 GM/c² at χ = 0.998); shadow ring ≈ 5.2 GM/c².
        v.disk.scale.setScalar(4 * iscoRadiusRg(chi) * u * k);
        v.photon.position.copy(tmp);
        v.photon.quaternion.copy(camQ);
        // the plane is 2 × 2 units: half the old sprite's scale gives the same size
        v.photon.scale.setScalar(7.2 * u * (enlarged ? 3.2 / 7.2 : 1));
        if (v.rays) {
          // the fan lies in the plane facing the camera, light arriving from the left of the screen
          v.rays.visible = this.showLightRays;
          if (v.rays.visible) {
            v.rays.position.copy(tmp);
            v.rays.quaternion.copy(camQ);
            v.rays.scale.setScalar(u);
          }
        }
        if (chi > 0.01) {
          // the disc lies in the hole's equator and turns with it
          const ax = tmp2.set(b.spin.x, b.spin.y, b.spin.z).normalize();
          q.setFromUnitVectors(Z_AXIS, ax);
          v.disk.quaternion.copy(q).multiply(qz.setFromAxisAngle(Z_AXIS, spin * (0.5 + chi)));
          // ergosphere: oblate, 2 GM/c² at the equator, touching the horizon r₊ at the poles
          v.ergo!.visible = true;
          v.ergo!.position.copy(tmp);
          v.ergo!.quaternion.copy(q);
          v.ergo!.scale.set(2 * u, 2 * u, rPlus * u * 1.001);
          v.axis!.visible = true;
          v.axis!.position.copy(tmp);
          v.axis!.quaternion.copy(q);
          v.axis!.scale.setScalar(3.2 * u * (enlarged ? 2 : 1));
        } else {
          v.disk.quaternion.setFromEuler(eul.set(0.35, 0, -spin)); // slightly tilted so it reads as a disc from the top
          v.ergo!.visible = false;
          v.axis!.visible = false;
        }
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
    if (this.realistic) this.updatePlanetLighting(bodies, cam);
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

  /**
   * Realistic lighting uniforms: for every lit body, the stars (true positions, radii, inverse-square
   * irradiance through a logarithmic exposure) and the bodies most able to eclipse them (largest angular
   * size as seen from it). Physics positions are used for the geometry, rendered ones for the drawing.
   */
  private updatePlanetLighting(bodies: readonly CelestialBody[], cam: CameraController): void {
    const stars = bodies.filter((b) => b.type === 'star').sort((a, b) => b.luminosity - a.luminosity).slice(0, MAX_STARS);
    const solid = bodies.filter((b) => !b.isWormhole && b.type !== 'star');
    for (const b of bodies) {
      const v = this.visuals.get(b.id);
      const u = v?.planet;
      if (!u) continue;
      const here = this.renderState.get(b.id)?.position;
      if (!here) continue;
      u.useHeadlight.value = stars.length === 0;
      if (stars.length === 0) {
        u.headlight.value.copy(cam.camera.position).sub(here);
        continue;
      }
      let total = 0;
      const E: number[] = [];
      for (const s of stars) {
        const d = Math.hypot(s.position.x - b.position.x, s.position.y - b.position.y, s.position.z - b.position.z);
        const e = d > 0 ? flux(s.luminosity, d) : 0;
        E.push(e);
        total += e;
      }
      const bright = exposure(total);
      u.starCount.value = stars.length;
      stars.forEach((s, i) => {
        const sp = this.renderState.get(s.id)?.position;
        if (sp) u.starPos.value[i].copy(sp);
        u.starRadius.value[i] = s.radius;
        u.starColor.value[i].set(s.color).lerp(WHITE, 0.6);
        u.starWeight.value[i] = total > 0 ? (bright * E[i]) / total : 0;
      });
      // occluders: largest angular size seen from this body
      const cands: { o: CelestialBody; k: number }[] = [];
      for (const o of solid) {
        if (o === b) continue;
        const d = Math.hypot(o.position.x - b.position.x, o.position.y - b.position.y, o.position.z - b.position.z);
        if (d > 0) cands.push({ o, k: o.radius / d });
      }
      cands.sort((x, y) => y.k - x.k);
      const n = Math.min(MAX_OCCLUDERS, cands.length);
      for (let i = 0; i < n; i++) {
        const o = cands[i].o;
        const op = this.renderState.get(o.id)?.position;
        if (op) u.occluders.value[i].set(op.x, op.y, op.z, o.radius);
      }
      u.occluderCount.value = n;
    }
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
