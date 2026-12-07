import * as THREE from 'three';

let glowTex: THREE.Texture | null = null;
let ringTex: THREE.Texture | null = null;

/** Soft radial gradient used for the subtle halo around stars. */
export function glowTexture(): THREE.Texture {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.35)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.08)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

/** Thin ring used to highlight the selected body. */
export function ringTexture(): THREE.Texture {
  if (ringTex) return ringTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.strokeStyle = 'rgba(255,255,255,1)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(64, 64, 56, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 3;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    ctx.beginPath();
    ctx.moveTo(64 + Math.cos(a) * 46, 64 + Math.sin(a) * 46);
    ctx.lineTo(64 + Math.cos(a) * 36, 64 + Math.sin(a) * 36);
    ctx.stroke();
  }
  ringTex = new THREE.CanvasTexture(c);
  ringTex.colorSpace = THREE.SRGBColorSpace;
  return ringTex;
}

let diskTex: THREE.Texture | null = null;
let photonTex: THREE.Texture | null = null;

/**
 * Accretion-disc texture: a white annulus (tinted by the material colour) that is brightest at its
 * inner edge and fades outwards, with faint spiral streaks so its rotation is visible.
 * The square texture spans the disc's outer diameter; the inner hole is at 22% of the radius.
 */
export function accretionDiskTexture(): THREE.Texture {
  if (diskTex) return diskTex;
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d')!;
  const R = S / 2;
  const g = ctx.createRadialGradient(R, R, 0, R, R, R);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.2, 'rgba(255,255,255,0)');
  g.addColorStop(0.24, 'rgba(255,255,255,1)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.16)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  // spiral streaks
  ctx.globalCompositeOperation = 'destination-out';
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 70; i++) {
    const r = R * (0.25 + 0.7 * rnd());
    const a0 = rnd() * Math.PI * 2;
    ctx.strokeStyle = `rgba(0,0,0,${0.25 + 0.35 * rnd()})`;
    ctx.lineWidth = 1 + 3 * rnd();
    ctx.beginPath();
    ctx.arc(R, R, r, a0, a0 + 0.6 + 1.6 * rnd());
    ctx.stroke();
  }
  diskTex = new THREE.CanvasTexture(c);
  diskTex.colorSpace = THREE.SRGBColorSpace;
  return diskTex;
}

/** Thin, soft bright circle used as the photon ring that outlines a black hole's shadow. */
export function photonRingTexture(): THREE.Texture {
  if (photonTex) return photonTex;
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d')!;
  const R = S / 2;
  const g = ctx.createRadialGradient(R, R, 0, R, R, R);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.62, 'rgba(255,255,255,0)');
  g.addColorStop(0.72, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.8, 'rgba(255,255,255,0.25)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  photonTex = new THREE.CanvasTexture(c);
  photonTex.colorSpace = THREE.SRGBColorSpace;
  return photonTex;
}
