import * as THREE from 'three';
import { CRITICAL_IMPACT, deflectionTable } from '../physics/LightBending';

/** A black hole as seen by the lensing pass: interpolated position (world) and r_g = GM/c² (m). */
export interface Lens {
  position: THREE.Vector3;
  rg: number;
}

const MAX_LENSES = 4;
const TABLE_SIZE = 512;
const TABLE_CAP = 12; // radians: beyond this the ray has looped round the photon sphere almost twice

/**
 * Gravitational lensing of the rendered view by black holes. The scene is first rendered into a
 * texture (colour and logarithmic depth); then every pixel's view ray is bent by the exact
 * Schwarzschild deflection α(b) (LightBending.deflectionAngle, tabulated) of the hole it passes
 * closest to, and the pixel shows what the bent ray reaches:
 *  - rays with impact parameter b < 3√3 GM/c² fall into the hole: the shadow;
 *  - otherwise the ray is turned towards the hole by α where it passes it, and continues. The source
 *    is found in the depth buffer (two fixed-point iterations of the ray's intersection with the depth
 *    seen along it), so distant background stars and far objects are imaged exactly, as are nearer
 *    objects behind the hole when they lie on the bent ray's path;
 *  - anything in front of the hole (closer to the camera than its closest approach) is untouched.
 * The hole's own decorations (disc, photon ring) are drawn afterwards, unlensed (BodyRenderer.overlayGroup).
 * Only rays reaching things the camera can already see can be shown, so light that loops round the
 * hole or comes from behind the camera (α ≳ 90°) shows the empty background.
 */
export class LensingPass {
  private target: THREE.WebGLRenderTarget;
  private material: THREE.ShaderMaterial;
  private quad: THREE.Mesh;
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private holes = Array.from({ length: MAX_LENSES }, () => new THREE.Vector4());
  private tmp = new THREE.Vector3();

  constructor() {
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: 4,
      depthTexture: new THREE.DepthTexture(1, 1),
    });
    const table = new THREE.DataTexture(deflectionTable(TABLE_SIZE, TABLE_CAP), TABLE_SIZE, 1, THREE.RedFormat, THREE.FloatType);
    table.needsUpdate = true;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: this.target.texture },
        tDepth: { value: this.target.depthTexture },
        tAlpha: { value: table },
        uProj: { value: new THREE.Matrix4() },
        uProjInv: { value: new THREE.Matrix4() },
        uLogFar: { value: 1 },
        uOrtho: { value: false },
        uHoles: { value: this.holes },
        uCount: { value: 0 },
        uMinAlpha: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        precision highp float;
        precision highp sampler2D;
        varying vec2 vUv;
        uniform sampler2D tColor;
        uniform sampler2D tDepth;
        uniform sampler2D tAlpha;
        uniform mat4 uProj;
        uniform mat4 uProjInv;
        uniform float uLogFar;
        uniform bool uOrtho;
        uniform vec4 uHoles[${MAX_LENSES}];
        uniform int uCount;
        uniform float uMinAlpha;
        const float BC = ${CRITICAL_IMPACT.toFixed(9)};
        const float N = ${TABLE_SIZE.toFixed(1)};

        vec3 unproject(vec2 ndc, float z) { vec4 p = uProjInv * vec4(ndc, z, 1.0); return p.xyz / p.w; }

        // view-space position of what the depth buffer holds at uv (depth < 1 only)
        vec3 viewPos(vec2 uv, float depth) {
          vec2 ndc = uv * 2.0 - 1.0;
          if (uOrtho) return unproject(ndc, depth * 2.0 - 1.0);
          float w = exp2(depth * uLogFar) - 1.0; // logarithmic depth: depth = log2(1 + w) / log2(far + 1)
          vec3 dir = unproject(ndc, -1.0); // near plane: the far plane is ~10⁹ times further and loses precision
          return dir * (w / -dir.z);
        }

        vec2 projectPoint(vec3 p) { vec4 c = uProj * vec4(p, 1.0); return c.xy / c.w * 0.5 + 0.5; }

        // exact deflection α for s = b_c / b, from the table (entry i at s = 1 − (1 − i/(N−1))²)
        float deflection(float s) {
          float x = (1.0 - sqrt(max(0.0, 1.0 - s))) * (N - 1.0);
          int i = int(floor(x));
          float f = x - float(i);
          float a0 = texelFetch(tAlpha, ivec2(clamp(i, 0, int(N) - 1), 0), 0).r;
          float a1 = texelFetch(tAlpha, ivec2(clamp(i + 1, 0, int(N) - 1), 0), 0).r;
          return mix(a0, a1, f);
        }

        bool onScreen(vec2 uv) { return all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0))); }

        void main() {
          vec2 ndc = vUv * 2.0 - 1.0;
          vec3 o, d;
          if (uOrtho) { o = unproject(ndc, -1.0); d = vec3(0.0, 0.0, -1.0); }
          else { o = vec3(0.0); d = normalize(unproject(ndc, -1.0)); }
          float myDepth = texture(tDepth, vUv).r;
          gl_FragDepth = myDepth; // so that the overlay drawn afterwards is hidden behind nearer bodies
          float myDist = myDepth < 1.0 ? dot(viewPos(vUv, myDepth) - o, d) : 1e38;

          float bestA = 0.0;
          vec3 bestP = vec3(0.0);
          float bestT = 0.0;
          float bestB = 1.0;
          for (int k = 0; k < ${MAX_LENSES}; k++) {
            if (k >= uCount) break;
            vec3 C = uHoles[k].xyz;
            float rg = uHoles[k].w;
            float t = dot(C - o, d);
            if (t <= 0.0 || myDist < t) continue; // hole behind the camera, or something in front of it
            vec3 p = o + d * t - C;
            float b = length(p);
            if (b <= BC * rg) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; } // the shadow (black in any colour space)
            float a = deflection(BC * rg / b);
            if (a > bestA) { bestA = a; bestP = p; bestT = t; bestB = b; }
          }
          if (bestA <= uMinAlpha) { gl_FragColor = linearToOutputTexel(texture(tColor, vUv)); return; }

          // bend the ray towards the hole by α at its closest approach L, then follow it
          vec3 L = o + d * bestT;
          vec3 n = -bestP / bestB;
          vec3 d2 = cos(bestA) * d + sin(bestA) * n;
          vec4 col = vec4(0.0);
          if (dot(d2, d) > 0.02) {
            // first guess: the source is far away (direction d2 from L)
            float far = 1e6 * max(bestT, bestB);
            vec2 uvS = projectPoint(L + d2 * far);
            // refine twice with the depth found there, if it lies beyond the hole
            for (int it = 0; it < 2; it++) {
              if (!onScreen(uvS)) break;
              float dep = texture(tDepth, uvS).r;
              if (dep >= 1.0) break;
              vec3 S = viewPos(uvS, dep);
              float along = dot(S - L, d);
              if (along <= 0.0) break;
              uvS = projectPoint(L + d2 * (along / dot(d2, d)));
            }
            if (onScreen(uvS)) {
              float dep = texture(tDepth, uvS).r;
              // what lies there must be beyond the hole, or it was never on this ray's path
              if (dep >= 1.0 || dot(viewPos(uvS, dep) - L, d) > 0.0) col = texture(tColor, uvS);
            }
          }
          gl_FragColor = col;
          #include <colorspace_fragment>
        }`,
      depthTest: true,
      depthFunc: THREE.AlwaysDepth,
      depthWrite: true,
      blending: THREE.NoBlending,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  setSize(width: number, height: number): void {
    this.target.setSize(width, height);
  }

  /**
   * Decides whether lensing is visible: true if any hole's shadow is at least half a pixel across.
   * Fills the uniforms for render().
   */
  prepare(lenses: readonly Lens[], camera: THREE.Camera, ortho: boolean, heightPx: number): boolean {
    const cam = camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
    cam.updateMatrixWorld();
    const view = cam.matrixWorldInverse;
    // world size of one pixel at unit distance (perspective) or everywhere (orthographic)
    let pxAngle: number;
    if (ortho) {
      const oc = cam as THREE.OrthographicCamera;
      pxAngle = (oc.top - oc.bottom) / oc.zoom / heightPx;
    } else {
      const pc = cam as THREE.PerspectiveCamera;
      pxAngle = (2 * Math.tan((pc.fov * Math.PI) / 360)) / heightPx;
    }
    const scored: { v: THREE.Vector4; size: number }[] = [];
    for (const l of lenses) {
      const p = this.tmp.copy(l.position).applyMatrix4(view);
      const dist = -p.z;
      if (!ortho && dist <= 0) continue;
      const size = (CRITICAL_IMPACT * l.rg) / (ortho ? pxAngle : pxAngle * dist); // shadow radius in px
      if (size < 0.5) continue;
      scored.push({ v: new THREE.Vector4(p.x, p.y, p.z, l.rg), size });
    }
    scored.sort((a, b) => b.size - a.size);
    const n = Math.min(MAX_LENSES, scored.length);
    for (let i = 0; i < n; i++) this.holes[i].copy(scored[i].v);
    const u = this.material.uniforms;
    u.uCount.value = n;
    u.uOrtho.value = ortho;
    u.uProj.value.copy(cam.projectionMatrix);
    u.uProjInv.value.copy(cam.projectionMatrixInverse);
    if (!ortho) u.uLogFar.value = Math.log2((cam as THREE.PerspectiveCamera).far + 1);
    // below a third of a pixel of displacement, keep the original pixel (no resampling blur)
    u.uMinAlpha.value = 0.3 * pxAngle * (ortho ? 0 : 1);
    return n > 0;
  }

  /** Renders `scene` lensed to the screen (the viewport set on the renderer). */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(this.quadScene, this.quadCam);
  }
}
