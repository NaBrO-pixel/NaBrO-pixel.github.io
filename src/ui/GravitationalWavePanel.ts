import { SUN_LUMINOSITY, SUN_MASS } from '../physics/constants';
import { h, setText } from './dom';
import { formatNumber } from './format';

/** Observer distance used for the strain readout: 100 megaparsecs. */
export const GW_OBSERVER_DISTANCE = 100 * 3.0857e22;
const C2 = 299792458 ** 2;
const CAPACITY = 900;

export interface GwReadout {
  power: number;
  radiatedEnergy: number;
  /** Strongest source: names, orbital period (s); null when nothing radiates. */
  source: { names: string; period: number } | null;
}

/**
 * Floating "gravitational-wave monitor": a scrolling plot of the strain h₊ a detector 100 Mpc away
 * on the +Z axis would record (the chirp of an inspiral), plus power, energy radiated and frequency.
 */
export class GravitationalWavePanel {
  private canvas: HTMLCanvasElement;
  private rows: Record<string, HTMLElement> = {};
  private t = new Float64Array(CAPACITY);
  private hp = new Float64Array(CAPACITY);
  private count = 0;
  private head = 0;
  private sinceSample = 0;
  private lastTime = -Infinity;
  private gwPeriod = 0;
  private peak = 0;

  constructor(private root: HTMLElement, onClose: () => void) {
    this.canvas = h('canvas', { class: 'gw-chart', width: '520', height: '140', 'aria-label': 'Gravitational-wave strain over time' });
    const row = (key: string, label: string) => {
      const v = h('span', { class: 'rv mono' });
      this.rows[key] = v;
      return h('div', { class: `read-row gw-${key}` }, h('span', { class: 'rl' }, label), v);
    };
    root.append(
      h('div', { class: 'gw-head' },
        h('h3', { class: 'panel-title' }, 'Gravitational waves'),
        h('button', { class: 'icon-btn small', type: 'button', 'aria-label': 'Hide gravitational-wave monitor', title: 'Hide (View menu shows it again)', onclick: onClose }, '✕')),
      this.canvas,
      h('div', { class: 'gw-caption' }, 'Strain h₊ seen 100 Mpc away, looking down the +Z axis'),
      row('source', 'Strongest source'),
      row('freq', 'Wave frequency'),
      row('amp', 'Peak strain |h|'),
      row('power', 'Radiated power'),
      row('energy', 'Energy radiated'),
    );
  }

  /** Forget the recorded waveform (after reset, load or clear). */
  clear(): void {
    this.count = 0;
    this.head = 0;
    this.peak = 0;
    this.sinceSample = 0;
    this.lastTime = -Infinity;
  }

  /**
   * Called after every physics step. Samples are decimated so that a wave period spans about
   * 40 samples whatever the timestep, keeping several periods in the buffer.
   */
  record(time: number, plus: number, gwPeriod: number, dt: number): void {
    if (time < this.lastTime) this.clear();
    this.lastTime = time;
    this.gwPeriod = gwPeriod;
    const every = gwPeriod > 0 ? Math.max(1, Math.floor(gwPeriod / (40 * dt))) : 1;
    if (++this.sinceSample < every) return;
    this.sinceSample = 0;
    this.t[this.head] = time;
    this.hp[this.head] = plus;
    this.head = (this.head + 1) % CAPACITY;
    this.count = Math.min(this.count + 1, CAPACITY);
  }

  update(r: GwReadout): void {
    if (this.root.hidden) return;
    setText(this.rows.source, r.source ? r.source.names : '—');
    setText(this.rows.freq, r.source ? `${formatNumber(2 / r.source.period, 4)} Hz` : '—');
    setText(this.rows.power, `${formatNumber(r.power, 4)} W (${formatNumber(r.power / SUN_LUMINOSITY, 3)} L☉)`);
    setText(this.rows.energy, `${formatNumber(r.radiatedEnergy, 4)} J (${formatNumber(r.radiatedEnergy / (SUN_MASS * C2), 3)} M☉c²)`);
    this.draw();
    setText(this.rows.amp, this.peak > 0 ? formatNumber(this.peak, 3) : '—');
  }

  private draw(): void {
    const c = this.canvas;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const W = c.width;
    const H = c.height;
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, H / 2);
    ctx.lineTo(W, H / 2);
    ctx.stroke();
    if (this.count < 2) {
      this.peak = 0;
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.font = '22px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Press PLAY: waveform appears here', W / 2, H / 2 - 10);
      return;
    }
    // show the last ~10 wave periods (or everything recorded, if less)
    const newest = (this.head - 1 + CAPACITY) % CAPACITY;
    const tEnd = this.t[newest];
    const span = this.gwPeriod > 0 ? 10 * this.gwPeriod : Infinity;
    const idx: number[] = [];
    for (let k = 0; k < this.count; k++) {
      const i = (newest - k + CAPACITY) % CAPACITY;
      if (tEnd - this.t[i] > span) break;
      idx.push(i);
    }
    idx.reverse();
    if (idx.length < 2) return;
    const tStart = this.t[idx[0]];
    let peak = 0;
    for (const i of idx) peak = Math.max(peak, Math.abs(this.hp[i]));
    this.peak = peak;
    if (!(peak > 0)) return;
    const sx = (t: number) => ((t - tStart) / Math.max(tEnd - tStart, 1e-300)) * W;
    const sy = (v: number) => H / 2 - (v / peak) * (H / 2 - 8);
    ctx.strokeStyle = '#67e8f9';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    idx.forEach((i, n) => (n === 0 ? ctx.moveTo(sx(this.t[i]), sy(this.hp[i])) : ctx.lineTo(sx(this.t[i]), sy(this.hp[i]))));
    ctx.stroke();
  }
}
