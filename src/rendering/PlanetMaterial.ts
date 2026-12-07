import * as THREE from 'three';

/**
 * Material for planets, moons and other non-luminous bodies with physically based illumination:
 *
 *  - each star contributes Lambertian light from its true direction, with an irradiance E = L/(4πd²)
 *    (inverse-square falloff); the total irradiance is mapped to brightness with a logarithmic
 *    exposure (brightness 1 at Earth's 1361 W/m², 0.3 less per factor of 10 less irradiance: Jupiter
 *    ≈ 0.57, Neptune ≈ 0.1), so outer planets look dimmer without vanishing, as in a long exposure;
 *  - eclipses and shadows are computed exactly for spheres: for every star and up to MAX_OCCLUDERS other
 *    bodies, the fraction of the star's disc hidden by the occluder's disc as seen from each surface point
 *    (umbra, penumbra and annular eclipses come out naturally);
 *  - an optional limb glow stands in for atmospheric scattering (a visual approximation: brightening at
 *    the lit limb, not a radiative-transfer calculation);
 *  - the surface texture (procedural, per body) turns with the body's rotation, so rotation and axial
 *    tilt are visible.
 * Everything here is display-only.
 */
export const MAX_STARS = 4;
export const MAX_OCCLUDERS = 6;

export interface PlanetUniforms {
  [k: string]: THREE.IUniform;
  map: THREE.IUniform<THREE.Texture>;
  color: THREE.IUniform<THREE.Color>;
  starPos: THREE.IUniform<THREE.Vector3[]>;
  starRadius: THREE.IUniform<number[]>;
  starColor: THREE.IUniform<THREE.Color[]>;
  /** Share of the displayed brightness from each star (already exposure-mapped). */
  starWeight: THREE.IUniform<number[]>;
  starCount: THREE.IUniform<number>;
  occluders: THREE.IUniform<THREE.Vector4[]>;
  occluderCount: THREE.IUniform<number>;
  headlight: THREE.IUniform<THREE.Vector3>;
  useHeadlight: THREE.IUniform<boolean>;
  atmosphere: THREE.IUniform<number>;
}

export function createPlanetMaterial(map: THREE.Texture, color: THREE.Color): THREE.ShaderMaterial {
  const uniforms: PlanetUniforms = {
    map: { value: map },
    color: { value: color.clone() },
    starPos: { value: Array.from({ length: MAX_STARS }, () => new THREE.Vector3()) },
    starRadius: { value: new Array(MAX_STARS).fill(0) },
    starColor: { value: Array.from({ length: MAX_STARS }, () => new THREE.Color(1, 1, 1)) },
    starWeight: { value: new Array(MAX_STARS).fill(0) },
    starCount: { value: 0 },
    occluders: { value: Array.from({ length: MAX_OCCLUDERS }, () => new THREE.Vector4()) },
    occluderCount: { value: 0 },
    headlight: { value: new THREE.Vector3(0, 0, 1) },
    useHeadlight: { value: true },
    atmosphere: { value: 0 },
  };
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D map;
      uniform vec3 color;
      uniform vec3 starPos[${MAX_STARS}];
      uniform float starRadius[${MAX_STARS}];
      uniform vec3 starColor[${MAX_STARS}];
      uniform float starWeight[${MAX_STARS}];
      uniform int starCount;
      uniform vec4 occluders[${MAX_OCCLUDERS}];
      uniform int occluderCount;
      uniform vec3 headlight;
      uniform bool useHeadlight;
      uniform float atmosphere;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vNormal;

      // fraction of a star disc (angular radius a) hidden by a disc of angular radius b whose centre is
      // at angular distance d: the area of overlap of two circles, divided by the star disc's area
      float hidden(float a, float b, float d) {
        if (d >= a + b) return 0.0;
        if (d <= abs(a - b)) return min(1.0, (b * b) / (a * a));
        float a2 = a * a, b2 = b * b, d2 = d * d;
        float k1 = a2 * acos(clamp((d2 + a2 - b2) / (2.0 * d * a), -1.0, 1.0));
        float k2 = b2 * acos(clamp((d2 + b2 - a2) / (2.0 * d * b), -1.0, 1.0));
        float k3 = 0.5 * sqrt(max(0.0, (-d + a + b) * (d + a - b) * (d - a + b) * (d + a + b)));
        return clamp((k1 + k2 - k3) / (PI * a2), 0.0, 1.0);
      }

      void main() {
        #include <logdepthbuf_fragment>
        vec3 base = texture2D(map, vUv).rgb * color;
        vec3 n = normalize(vNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 light = vec3(0.0);
        float lit = 0.0;
        if (useHeadlight) {
          float l = max(dot(n, normalize(headlight)), 0.0);
          light = vec3(0.25 + 0.85 * l);
          lit = l;
        } else {
          for (int i = 0; i < ${MAX_STARS}; i++) {
            if (i >= starCount) break;
            vec3 toStar = starPos[i] - vWorldPos;
            float ds = length(toStar);
            vec3 L = toStar / ds;
            float ndl = max(dot(n, L), 0.0);
            if (ndl <= 0.0) continue;
            float vis = 1.0;
            float aS = asin(min(1.0, starRadius[i] / ds));
            for (int j = 0; j < ${MAX_OCCLUDERS}; j++) {
              if (j >= occluderCount) break;
              vec3 toO = occluders[j].xyz - vWorldPos;
              float dO = length(toO);
              if (dO >= ds || dot(toO, L) <= 0.0) continue; // behind the star, or behind the surface point
              float aO = asin(min(1.0, occluders[j].w / dO));
              float sep = acos(clamp(dot(toO / dO, L), -1.0, 1.0));
              vis *= 1.0 - hidden(max(aS, 1e-7), aO, sep);
            }
            light += starColor[i] * starWeight[i] * ndl * vis;
            lit = max(lit, ndl * vis);
          }
          light += vec3(0.006); // faint floor so the night side is not pure black on screen
        }
        vec3 col = base * light;
        if (atmosphere > 0.0) {
          float rim = pow(1.0 - max(dot(n, V), 0.0), 3.0);
          col += atmosphere * rim * lit * mix(vec3(0.35, 0.6, 1.0), color, 0.3);
        }
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

/** Display brightness for a total irradiance E (W/m²): logarithmic exposure, 1 at Earth's 1361 W/m². */
export function exposure(E: number): number {
  if (!(E > 0)) return 0;
  return Math.min(1.5, Math.max(0.1, 1 + 0.3 * Math.log10(E / 1361)));
}

const texCache = new Map<string, THREE.Texture>();

/** Small deterministic pseudo-random generator (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * Procedural greyscale surface (multiplied by the body's colour in the shader): latitude bands for gas
 * giants, mottled terrain for rocky bodies, craters for moons. Deterministic per body id. Purely decorative:
 * ORBIT has no surface data; the texture only makes rotation visible.
 */
export function surfaceTexture(id: string, kind: 'gas' | 'rocky' | 'cratered'): THREE.Texture {
  const key = `${kind}:${hash(id) % 6}`;
  const cached = texCache.get(key);
  if (cached) return cached;
  const W = 256, H = 128;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const r = rng(hash(key));
  const img = ctx.createImageData(W, H);
  // value noise on a coarse grid, wrapped in longitude
  const grid = (gw: number, gh: number) => {
    const g = Array.from({ length: (gh + 1) * gw }, () => r());
    return (x: number, y: number) => {
      const fx = (x / W) * gw, fy = (y / H) * gh;
      const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
      const s = (t: number) => t * t * (3 - 2 * t);
      const at = (i: number, j: number) => g[Math.min(gh, j) * gw + (((i % gw) + gw) % gw)];
      const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * s(tx);
      const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * s(tx);
      return a + (b - a) * s(ty);
    };
  };
  const n1 = grid(8, 4), n2 = grid(24, 12), n3 = grid(64, 32);
  const bands = Array.from({ length: 14 }, () => r());
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let v: number;
      if (kind === 'gas') {
        const lat = y / H;
        const bi = Math.floor(lat * bands.length);
        v = 0.62 + 0.3 * (bands[bi] - 0.5) + 0.12 * (n2(x, y) - 0.5) + 0.06 * (n3(x * 0.5, y) - 0.5);
      } else {
        const m = 0.55 * n1(x, y) + 0.3 * n2(x, y) + 0.15 * n3(x, y);
        v = kind === 'rocky' ? (m > 0.52 ? 0.95 : 0.62) + 0.25 * (m - 0.5) : 0.72 + 0.5 * (m - 0.5);
      }
      const k = (y * W + x) * 4;
      const g = Math.max(0, Math.min(255, Math.round(v * 255)));
      img.data[k] = img.data[k + 1] = img.data[k + 2] = g;
      img.data[k + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  if (kind === 'cratered') {
    for (let i = 0; i < 40; i++) {
      const x = r() * W, y = H * (0.15 + 0.7 * r()), rad = 2 + r() * 9;
      ctx.strokeStyle = `rgba(40,40,40,${0.25 + 0.3 * r()})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(x, y, rad, rad * 0.8, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  texCache.set(key, tex);
  return tex;
}
