import type { SystemStatistics } from '../physics/Statistics';
import type { Vec3 } from '../physics/vector';
import { h, icon, setText } from './dom';
import { formatDuration, formatNumber } from './format';

/** Expandable panel with whole-system conserved quantities (SI units). */
export class StatisticsPanel {
  private values: Record<string, HTMLElement> = {};
  private reference: SystemStatistics | null = null;
  private warn: HTMLElement;
  onClose: (() => void) | null = null;

  constructor(root: HTMLElement) {
    const table = h('div', { class: 'stats-grid' });
    const row = (key: string, label: string, unit: string) => {
      const v = h('span', { class: 'mono sv' });
      this.values[key] = v;
      table.append(h('span', { class: 'sl' }, label), v, h('span', { class: 'su' }, unit));
    };
    const vecRow = (key: string, label: string, unit: string) => {
      row(`${key}x`, `${label} X`, unit);
      row(`${key}y`, `${label} Y`, unit);
      row(`${key}z`, `${label} Z`, unit);
      row(`${key}m`, `|${label}|`, unit);
    };
    row('n', 'Bodies', '');
    row('mass', 'Total mass', 'kg');
    row('ke', 'Kinetic energy', 'J');
    row('pe', 'Potential energy', 'J');
    row('e', 'Mechanical energy', 'J');
    row('de', 'ΔE / |E₀|', '');
    vecRow('p', 'Momentum', 'kg·m/s');
    row('dp', '|Δp| / Σ m|v|', '');
    vecRow('l', 'Angular momentum', 'kg·m²/s');
    row('dl', 'Δ|L| / |L₀|', '');
    row('cx', 'Centre of mass X', 'm');
    row('cy', 'Centre of mass Y', 'm');
    row('cz', 'Centre of mass Z', 'm');
    this.warn = h('p', { class: 'hint warn' });
    root.append(
      h(
        'div',
        { class: 'floating-header' },
        h('h3', { class: 'panel-title' }, icon('stats'), ' System statistics'),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Hide statistics', onclick: () => this.onClose?.() }, icon('close')),
      ),
      h('div', { class: 'stats-body' },
        table,
        h('p', { class: 'hint' }, 'Drift values compare with the state after the last change (create, edit, merge, reset). Angular momentum is about the origin; potential energy is the pairwise Newtonian potential.'),
        this.warn),
    );
  }

  /** Forget the reference state (called after any structural change). */
  resetReference(): void {
    this.reference = null;
  }

  update(s: SystemStatistics, dt: number, relativity = false): void {
    if (!this.reference) this.reference = s;
    const ref = this.reference;
    const set = (k: string, v: string) => setText(this.values[k], v);
    const vec = (k: string, v: Vec3, m: number) => {
      set(`${k}x`, formatNumber(v.x, 5));
      set(`${k}y`, formatNumber(v.y, 5));
      set(`${k}z`, formatNumber(v.z, 5));
      set(`${k}m`, formatNumber(m, 5));
    };
    set('n', String(s.bodyCount));
    set('mass', formatNumber(s.totalMass, 6));
    set('ke', formatNumber(s.kineticEnergy, 6));
    set('pe', formatNumber(s.potentialEnergy, 6));
    set('e', formatNumber(s.mechanicalEnergy, 8));
    set('de', ref.mechanicalEnergy !== 0 ? formatNumber((s.mechanicalEnergy - ref.mechanicalEnergy) / Math.abs(ref.mechanicalEnergy), 3) : '—');
    vec('p', s.momentum, s.momentumMagnitude);
    const dp = Math.hypot(s.momentum.x - ref.momentum.x, s.momentum.y - ref.momentum.y, s.momentum.z - ref.momentum.z);
    set('dp', s.momentumScale > 0 ? formatNumber(dp / s.momentumScale, 3) : '—');
    vec('l', s.angularMomentum, s.angularMomentumMagnitude);
    set('dl', ref.angularMomentumMagnitude > 0 ? formatNumber((s.angularMomentumMagnitude - ref.angularMomentumMagnitude) / ref.angularMomentumMagnitude, 3) : '—');
    set('cx', formatNumber(s.centerOfMass.x, 6));
    set('cy', formatNumber(s.centerOfMass.y, 6));
    set('cz', formatNumber(s.centerOfMass.z, 6));
    const warn = Number.isFinite(s.minDynamicalTime) && dt > 0.05 * s.minDynamicalTime;
    const notes: string[] = [];
    if (warn)
      notes.push(`⚠ Timestep (${formatDuration(dt)}) is large compared with the fastest dynamical time scale (~${formatDuration(s.minDynamicalTime)}). Reduce Δt in Settings for accurate close encounters.`);
    if (relativity)
      notes.push('Relativity or gravitational waves are on: the energy shown is the Newtonian energy, which is not exactly conserved then (gravitational waves carry energy away, so it decreases). Momentum is still conserved.');
    setText(this.warn, notes.join(' '));
  }
}
