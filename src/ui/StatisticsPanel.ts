import type { SystemStatistics } from '../physics/Statistics';
import type { Vec3 } from '../physics/vector';
import { h, icon, setText } from './dom';
import { formatDuration, formatNumber } from './format';

/** Simulation state shown with the conserved quantities. */
export interface DashboardInfo {
  time: number;
  /** Simulated seconds per real second (time rate × speed). */
  rate: number;
  dt: number;
  substeps: number;
  maxSubsteps: number;
  integrator: string;
  collisions: number;
}

/** Scientific dashboard: simulation state, whole-system conserved quantities and accuracy (SI units). */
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
    const head = (t: string) => table.append(h('span', { class: 'sh' }, t));
    head('Simulation');
    row('time', 'Elapsed time', 's');
    row('rate', 'Simulation speed', 's per s');
    row('dt', 'Timestep Δt', 's');
    row('sub', 'Substeps (last step)', '');
    row('int', 'Integrator', '');
    row('coll', 'Collisions logged', '');
    head('System');
    row('n', 'Bodies', '');
    row('mass', 'Total mass', 'kg');
    row('ke', 'Kinetic energy', 'J');
    row('pe', 'Potential energy', 'J');
    row('e', 'Mechanical energy', 'J');
    row('de', 'Energy drift ΔE / |E₀|', '');
    row('demax', 'Largest |ΔE / E₀| so far', '');
    vecRow('p', 'Momentum', 'kg·m/s');
    row('dp', '|Δp| / Σ m|v|', '');
    vecRow('l', 'Angular momentum', 'kg·m²/s');
    row('dl', 'Angular momentum drift |ΔL| / |L₀|', '');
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
        h('p', { class: 'hint' }, 'Drift values compare with the state after the last change (create, edit, collision, reset). Angular momentum is about the origin and includes the bodies’ rotation (I ω; χGm²/c for black holes); potential energy is the pairwise Newtonian potential. A collision resets the reference: a merger turns the pair’s mutual potential energy into the merged body’s internal energy, which these sums do not include.'),
        this.warn),
    );
  }

  /** Forget the reference state (called after any structural change). */
  resetReference(): void {
    this.reference = null;
    this.maxDrift = 0;
  }
  private maxDrift = 0;

  update(s: SystemStatistics, info: DashboardInfo, relativity = false): void {
    if (!this.reference) this.reference = s;
    const ref = this.reference;
    const dt = info.dt;
    const set = (k: string, v: string) => setText(this.values[k], v);
    set('time', `${formatNumber(info.time, 7)} (${formatDuration(info.time)})`);
    set('rate', formatNumber(info.rate, 4));
    set('dt', formatNumber(dt, 5));
    set('sub', `${info.substeps} (max ${info.maxSubsteps})`);
    set('int', info.integrator);
    set('coll', String(info.collisions));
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
    const drift = ref.mechanicalEnergy !== 0 ? (s.mechanicalEnergy - ref.mechanicalEnergy) / Math.abs(ref.mechanicalEnergy) : NaN;
    if (Number.isFinite(drift)) this.maxDrift = Math.max(this.maxDrift, Math.abs(drift));
    set('de', Number.isFinite(drift) ? formatNumber(drift, 3) : '—');
    set('demax', Number.isFinite(drift) ? formatNumber(this.maxDrift, 3) : '—');
    vec('p', s.momentum, s.momentumMagnitude);
    const dp = Math.hypot(s.momentum.x - ref.momentum.x, s.momentum.y - ref.momentum.y, s.momentum.z - ref.momentum.z);
    set('dp', s.momentumScale > 0 ? formatNumber(dp / s.momentumScale, 3) : '—');
    vec('l', s.angularMomentum, s.angularMomentumMagnitude);
    const dL = Math.hypot(s.angularMomentum.x - ref.angularMomentum.x, s.angularMomentum.y - ref.angularMomentum.y, s.angularMomentum.z - ref.angularMomentum.z);
    set('dl', ref.angularMomentumMagnitude > 0 ? formatNumber(dL / ref.angularMomentumMagnitude, 3) : '—');
    set('cx', formatNumber(s.centerOfMass.x, 6));
    set('cy', formatNumber(s.centerOfMass.y, 6));
    set('cz', formatNumber(s.centerOfMass.z, 6));
    const warn = Number.isFinite(s.minDynamicalTime) && dt > 0.05 * s.minDynamicalTime;
    const notes: string[] = [];
    if (warn)
      notes.push(`⚠ Timestep (${formatDuration(dt)}) is large compared with the fastest dynamical time scale (~${formatDuration(s.minDynamicalTime)}). Reduce Δt in Settings for accurate close encounters.`);
    if (info.substeps >= info.maxSubsteps)
      notes.push(`⚠ The last step needed the maximum ${info.maxSubsteps} substeps: an encounter is closer than the substep limit can resolve. Reduce Δt or raise the limit (Settings → Advanced).`);
    if (Number.isFinite(drift) && this.maxDrift > 1e-3)
      notes.push(`⚠ Energy has drifted by up to ${formatNumber(this.maxDrift * 100, 2)} %: the integration is probably not accurate at this timestep (relativistic corrections change the Newtonian energy far less, except close to black holes). Try a smaller Δt or the 4th-order integrator.`);
    if (relativity)
      notes.push('Relativity is always on: the energy shown is the Newtonian energy, which is therefore not exactly conserved (and decreases when gravitational waves carry energy away). Momentum is still conserved.');
    setText(this.warn, notes.join(' '));
  }
}
