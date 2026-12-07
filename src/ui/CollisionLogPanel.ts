import type { CollisionRecord } from '../physics/CollisionSystem';
import { COLLISION_OUTCOME_LABELS } from '../physics/CollisionOutcomes';
import { h } from './dom';
import { formatNumber } from './format';

const KIND_LABELS: Record<CollisionRecord['kind'], string> = {
  merge: 'Merge',
  capture: 'Swallowed by black hole',
  bounce: 'Bounce (inelastic)',
  fragmentation: 'Fragmentation',
  graze: 'Graze',
  'tidal-disruption': 'Tidal disruption',
};

const mag = (v: { x: number; y: number; z: number }) => Math.hypot(v.x, v.y, v.z);
const vec = (v: { x: number; y: number; z: number }, d = 3) => `(${formatNumber(v.x, d)}, ${formatNumber(v.y, d)}, ${formatNumber(v.z, d)})`;

/**
 * Floating "collision diagnostics" panel: every contact the collision system resolved, newest first, with
 * its participants, time, relative velocity, contact normal and the momentum, kinetic energy and angular
 * momentum of the participants just before and just after. The kinetic energy that disappears in a merge
 * or inelastic bounce becomes heat, deformation and sound, which the simulation does not model.
 */
export class CollisionLogPanel {
  private list: HTMLElement;
  private shown = -1;
  private lastTop: CollisionRecord | null = null;

  constructor(root: HTMLElement, onClose: () => void) {
    this.list = h('div', { class: 'coll-list' });
    root.append(
      h('div', { class: 'gw-head' },
        h('h3', { class: 'panel-title' }, 'Collision diagnostics'),
        h('button', { class: 'icon-btn small', type: 'button', 'aria-label': 'Hide collision diagnostics', title: 'Hide (View menu shows it again)', onclick: onClose }, '✕')),
      h('div', { class: 'gw-caption' }, 'Participants’ totals just before and after each contact. Lost kinetic energy becomes heat (not simulated). Pass-through mode records nothing.'),
      this.list,
    );
  }

  update(log: readonly CollisionRecord[]): void {
    const top = log.length ? log[log.length - 1] : null;
    if (log.length === this.shown && top === this.lastTop) return;
    this.shown = log.length;
    this.lastTop = top;
    if (!log.length) {
      this.list.replaceChildren(h('div', { class: 'hint' }, 'No collisions yet.'));
      return;
    }
    const items: HTMLElement[] = [];
    for (let i = log.length - 1; i >= Math.max(0, log.length - 50); i--) items.push(this.item(log[i]));
    this.list.replaceChildren(...items);
  }

  private item(r: CollisionRecord): HTMLElement {
    const row = (l: string, v: string, title?: string) => h('div', { class: 'read-row', ...(title ? { title } : {}) }, h('span', { class: 'rl' }, l), h('span', { class: 'rv mono' }, v));
    const b = r.before, a = r.after;
    const dKE = a.kineticEnergy - b.kineticEnergy;
    const dP = mag({ x: a.momentum.x - b.momentum.x, y: a.momentum.y - b.momentum.y, z: a.momentum.z - b.momentum.z });
    const dL = mag({ x: a.angularMomentum.x - b.angularMomentum.x, y: a.angularMomentum.y - b.angularMomentum.y, z: a.angularMomentum.z - b.angularMomentum.z });
    const pScale = Math.max(mag(b.momentum), 1e-300), lScale = Math.max(mag(b.angularMomentum), 1e-300);
    const title = `${KIND_LABELS[r.kind]}${r.outcome ? ` — ${COLLISION_OUTCOME_LABELS[r.outcome]}` : ''}`;
    return h('details', { class: 'coll-item' },
      h('summary', {}, h('b', {}, title), ` · ${r.participants[0]} + ${r.participants[1]} · t = ${formatNumber(r.time, 4)} s`),
      row('Impact speed', `${formatNumber(r.impactSpeed, 4)} m/s`, 'Magnitude of the relative velocity v₂ − v₁ at contact'),
      row('Relative velocity', `${vec(r.relativeVelocity)} m/s`),
      row('Contact normal', vec(r.normal, 3), 'Unit vector from the first body to the second at the moment of contact'),
      row('Momentum before', `${formatNumber(mag(b.momentum), 5)} kg·m/s`),
      row('Momentum change', `${formatNumber(dP / pScale, 2)} (relative)`, 'Should be at round-off level: impulses and merges conserve momentum exactly'),
      row('Kinetic energy before', `${formatNumber(b.kineticEnergy, 5)} J`),
      row('Kinetic energy after', `${formatNumber(a.kineticEnergy, 5)} J`),
      row('Converted to heat', `${formatNumber(-dKE, 4)} J (${formatNumber(b.kineticEnergy > 0 ? (-100 * dKE) / b.kineticEnergy : 0, 3)} %)`, 'Kinetic energy removed by the collision'),
      ...(r.tidal
        ? [
            row('Penetration β = r_t/r_p', formatNumber(r.tidal.beta, 4), 'How deep the orbit dips inside the tidal radius R(M/m)^⅓'),
            row('Mass stripped', `${formatNumber(100 * r.tidal.fraction, 4)} %`, 'From hydrodynamic simulations (Guillochon & Ramirez-Ruiz 2013); 100 % = complete disruption'),
            row('Debris bound', `${formatNumber(100 * r.tidal.boundFraction, 3)} %`),
            row('First debris returns', Number.isFinite(r.tidal.fallbackTime) ? `${formatNumber(r.tidal.fallbackTime / 86400, 4)} d` : '— (none bound)', 'Estimate: Kepler period of the most bound debris'),
            row('Peak fallback rate', `${formatNumber(r.tidal.peakFallbackRate, 3)} kg/s${r.tidal.eddingtonRatio !== null ? ` (${formatNumber(r.tidal.eddingtonRatio, 3)} × Eddington)` : ''}`, 'Estimate for a flat distribution of debris energies; it then fades as t^−5/3'),
          ]
        : []),
      row('Angular momentum change', `${formatNumber(dL / lScale, 2)} (relative)`, 'Orbital plus spin angular momentum about the origin; conserved by merges and fragmentation'),
    );
  }
}
