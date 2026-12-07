import { PHOTON_SPHERE, shadowRadius } from '../physics/LightBending';
import { BODY_TYPES, BODY_TYPE_LABELS, densityOf, radiusFromVolume, type BodyType, type CelestialBody } from '../objects/CelestialBody';
import type { BodyPatch } from '../physics/Simulation';
import { clear, h, icon, setText } from './dom';
import { bindBlackHoleVolume, numberField, readRow, speedControl, vecField } from './fields';
import { formatNumber } from './format';
import { C_LIGHT, G } from '../physics/constants';
import { ergosphereRadius, hawkingTemperature, horizonAngularVelocity, irreducibleMass, iscoEnergy, iscoRadiusRg, kerrRingdown } from '../physics/Kerr';

export interface PropertiesCallbacks {
  /** Applies an edit; returns an error message or null. */
  apply(id: string, patch: BodyPatch, opts: { resetTrail: boolean; updateInitial: boolean }): string | null;
  beginEdit(id: string): void;
  focus(id: string): void;
  toggleFollow(id: string): void;
  duplicate(id: string): void;
  remove(id: string): void;
  toggleTrail(id: string): void;
  clearTrail(id: string): void;
  close(): void;
  /** Called when the user finishes the edit form (Apply succeeded or Cancel pressed). */
  editDone?(applied: boolean): void;
}

export interface PropertiesContext {
  following: boolean;
  isInitial: boolean;
  time: number;
  trailPoints: number;
  /** Relativity setting and this body's clock rate dτ/dt (weak-field). */
  relativity: boolean;
  clockRate: number;
  /** Wormholes: the linked mouth, if it exists. */
  partner: { id: string; name: string } | null;
}

type Rows = Record<string, { el: HTMLElement; value: HTMLElement }>;

/** Right sidebar: live properties of the selected body and the editing form. */
export class PropertiesPanel {
  private body: CelestialBody | null = null;
  private editing = false;
  private rows: Rows = {};
  private header: HTMLElement;
  private content: HTMLElement;
  private followBtn: HTMLButtonElement | null = null;
  private trailBtn: HTMLButtonElement | null = null;

  constructor(private root: HTMLElement, private cb: PropertiesCallbacks) {
    this.header = h('div', { class: 'props-header' });
    this.content = h('div', { class: 'props-content' });
    root.append(this.header, this.content);
    this.renderEmpty();
  }

  get isEditing(): boolean {
    return this.editing;
  }

  /** Opens the editing form for the shown body (pauses the simulation via beginEdit). */
  startEdit(): void {
    if (!this.body || this.editing) return;
    this.cb.beginEdit(this.body.id);
    this.renderEdit();
    this.scrollTop();
  }

  /** Leaves edit mode without applying changes. */
  cancelEdit(): void {
    if (!this.editing || !this.body) return;
    const b = this.body;
    this.editing = false;
    this.body = null;
    this.show(b, this.ctx);
  }

  private scrollTop(): void {
    const sc = this.root.closest('.side-content') ?? this.root;
    sc.scrollTop = 0;
  }

  get selectedId(): string | null {
    return this.body?.id ?? null;
  }

  private renderEmpty(): void {
    clear(this.header);
    clear(this.content);
    this.header.append(h('h3', { class: 'panel-title' }, 'Properties'));
    this.content.append(h('p', { class: 'empty-hint' }, 'Select a body (click it in the viewport or in the list) to see and edit its properties.'));
  }

  show(body: CelestialBody | null, ctx: PropertiesContext): void {
    if (body === this.body) {
      if (!this.editing) this.updateLive(ctx);
      return;
    }
    this.body = body;
    this.editing = false;
    this.root.classList.toggle('has-selection', !!body);
    if (!body) return this.renderEmpty();
    this.renderView(ctx);
  }

  private actionBar(b: CelestialBody, ctx: PropertiesContext): HTMLElement {
    const btn = (ic: Parameters<typeof icon>[0], label: string, on: () => void, cls = '') =>
      h('button', { class: `btn btn-small ${cls}`, type: 'button', title: label, onclick: on }, icon(ic), h('span', {}, label));
    this.followBtn = btn('follow', 'Follow', () => this.cb.toggleFollow(b.id), ctx.following ? 'active' : '');
    this.trailBtn = btn(b.trailVisible ? 'eye' : 'eyeOff', 'Trail', () => this.cb.toggleTrail(b.id), b.trailVisible ? 'active' : '');
    return h(
      'div',
      { class: 'action-bar' },
      btn('focus', 'Focus', () => this.cb.focus(b.id)),
      this.followBtn,
      btn('edit', 'Edit', () => {
        this.cb.beginEdit(b.id);
        this.renderEdit();
      }),
      btn('copy', 'Duplicate', () => this.cb.duplicate(b.id)),
      this.trailBtn,
      btn('trash', 'Delete', () => this.cb.remove(b.id), 'btn-danger-ghost'),
    );
  }

  private renderHeader(b: CelestialBody): void {
    clear(this.header);
    const sw = h('span', { class: 'color-dot large' });
    sw.style.background = b.color;
    this.header.append(
      sw,
      h('div', { class: 'props-title' }, h('h3', { class: 'panel-title' }, b.name), h('span', { class: 'body-type' }, BODY_TYPE_LABELS[b.type])),
      h('button', { class: 'icon-btn', type: 'button', title: 'Deselect', 'aria-label': 'Deselect', onclick: () => this.cb.close() }, icon('close')),
    );
  }

  private renderView(ctx: PropertiesContext): void {
    const b = this.body!;
    this.renderHeader(b);
    clear(this.content);
    this.rows = {};
    const section = (title: string, keys: [string, string][]) => {
      const s = h('section', { class: 'props-section' }, h('h4', {}, title));
      for (const [key, label] of keys) {
        const r = readRow(label);
        this.rows[key] = r;
        s.append(r.el);
      }
      return s;
    };
    const trailRow = h(
      'div',
      { class: 'read-row' },
      h('span', { class: 'rl' }, 'Trajectory'),
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => this.cb.clearTrail(b.id) }, 'Clear history'),
    );
    this.content.append(
      this.actionBar(b, ctx),
      section('Physical', [
        ['mass', 'Mass'],
        ['volume', 'Volume'],
        ['density', 'Density'],
        ['radius', b.type === 'blackhole' ? 'Event horizon r₊' : b.type === 'wormhole' ? 'Throat radius' : 'Radius'],
      ]),
      ...(b.isBlackHole
        ? [
            section('Black hole (Kerr)', [
              ['chi', 'Spin χ = cJ/(GM²)'],
              ['axis', 'Spin axis (tilt, azimuth)'],
              ['ergo', 'Ergosphere (equator)'],
              ['isco', 'ISCO prograde / retrograde'],
              ['photon', 'Photon sphere 3GM/c²'],
              ['shadow', 'Shadow radius 3√3 GM/c²'],
              ['eff', 'Disc efficiency 1 − Ẽ_isco'],
              ['omegaH', 'Horizon rotation Ω_H'],
              ['mirr', 'Irreducible mass'],
              ['erot', 'Extractable spin energy'],
              ['ring', 'Ringdown f, τ (l = m = 2)'],
              ['hawking', 'Hawking temperature'],
            ]),
          ]
        : []),
      ...(b.isWormhole ? [this.wormholeSection(b, ctx)] : []),
      section('Position (m)', [
        ['px', 'X'],
        ['py', 'Y'],
        ['pz', 'Z'],
      ]),
      section('Velocity (m/s)', [
        ['vx', 'X'],
        ['vy', 'Y'],
        ['vz', 'Z'],
        ['speed', 'Speed |v|'],
      ]),
      section('Acceleration (m/s²)', [
        ['ax', 'X'],
        ['ay', 'Y'],
        ['az', 'Z'],
        ['amag', '|a|'],
      ]),
      section('Dynamics', [
        ['ke', 'Kinetic energy'],
        ['force', 'Gravitational force |F|'],
        ['fvec', 'F (x, y, z)'],
      ]),
      section('Relativity', [
        ['beta', 'Speed v/c'],
        ['rate', 'Clock rate dτ/dt'],
        ['tau', 'Proper time τ'],
      ]),
      section('Initial conditions', [
        ['ip', 'Position'],
        ['iv', 'Velocity'],
      ]),
      h('section', { class: 'props-section' }, trailRow),
    );
    this.updateLive(ctx);
  }

  updateLive(ctx: PropertiesContext): void {
    const b = this.body;
    if (!b || this.editing) return;
    const r = this.rows;
    const t = (k: string, s: string) => r[k] && setText(r[k].value, s);
    t('mass', `${formatNumber(b.mass, 5)} kg`);
    t('volume', `${formatNumber(b.volume, 5)} m³`);
    t('density', `${formatNumber(b.density, 5)} kg/m³`);
    t('radius', `${formatNumber(b.radius, 5)} m`);
    if (b.isBlackHole) {
      const chi = b.spinMagnitude;
      const rg = (G * b.mass) / (C_LIGHT * C_LIGHT);
      t('chi', chi > 0 ? formatNumber(chi, 4) : '0 (non-rotating)');
      const sp = b.spin;
      t('axis', chi > 0 ? `${formatNumber((Math.acos(Math.max(-1, Math.min(1, sp.z / chi))) * 180) / Math.PI, 4)}°, ${formatNumber((Math.atan2(sp.y, sp.x) * 180) / Math.PI, 4)}°` : '—');
      t('ergo', `${formatNumber(ergosphereRadius(b.mass, chi, Math.PI / 2, G, C_LIGHT), 5)} m`);
      t('isco', `${formatNumber(iscoRadiusRg(chi) * rg, 4)} / ${formatNumber(iscoRadiusRg(-chi) * rg, 4)} m`);
      // light bending (Schwarzschild values: spin makes the shadow slightly lopsided, not modelled)
      t('photon', `${formatNumber(PHOTON_SPHERE * rg, 4)} m`);
      t('shadow', `${formatNumber(shadowRadius(b.mass, G, C_LIGHT), 4)} m`);
      t('eff', `${formatNumber((1 - iscoEnergy(chi)) * 100, 3)} % of rest mass`);
      const om = horizonAngularVelocity(b.mass, chi, G, C_LIGHT);
      t('omegaH', chi > 0 ? `${formatNumber(om, 4)} rad/s (${formatNumber(om / (2 * Math.PI), 4)} turns/s)` : '0');
      const mi = irreducibleMass(b.mass, chi);
      t('mirr', `${formatNumber(mi, 5)} kg`);
      t('erot', `${formatNumber((b.mass - mi) * C_LIGHT * C_LIGHT, 4)} J (${formatNumber(((b.mass - mi) / b.mass) * 100, 3)} %)`);
      const q = kerrRingdown(b.mass, chi, G, C_LIGHT);
      t('ring', `${formatNumber(q.frequency, 4)} Hz, ${formatNumber(q.tau, 3)} s`);
      t('hawking', `${formatNumber(hawkingTemperature(b.mass, chi, G, C_LIGHT), 4)} K`);
    }
    t('px', formatNumber(b.position.x, 7));
    t('py', formatNumber(b.position.y, 7));
    t('pz', formatNumber(b.position.z, 7));
    t('vx', formatNumber(b.velocity.x, 6));
    t('vy', formatNumber(b.velocity.y, 6));
    t('vz', formatNumber(b.velocity.z, 6));
    t('speed', `${formatNumber(b.speed, 6)} m/s`);
    t('ax', formatNumber(b.acceleration.x, 5));
    t('ay', formatNumber(b.acceleration.y, 5));
    t('az', formatNumber(b.acceleration.z, 5));
    const a = Math.hypot(b.acceleration.x, b.acceleration.y, b.acceleration.z);
    t('amag', `${formatNumber(a, 5)} m/s²`);
    t('ke', `${formatNumber(b.kineticEnergy, 5)} J`);
    t('force', `${formatNumber(a * b.mass, 5)} N`);
    const f = b.force;
    t('fvec', `${formatNumber(f.x, 3)}, ${formatNumber(f.y, 3)}, ${formatNumber(f.z, 3)} N`);
    const ip = b.initialPosition;
    const iv = b.initialVelocity;
    t('ip', ctx.isInitial ? `${formatNumber(ip.x, 4)}, ${formatNumber(ip.y, 4)}, ${formatNumber(ip.z, 4)} m` : 'formed by merge');
    t('iv', ctx.isInitial ? `${formatNumber(iv.x, 4)}, ${formatNumber(iv.y, 4)}, ${formatNumber(iv.z, 4)} m/s` : '—');
    const C = 299792458;
    t('beta', formatNumber(b.speed / C, 4));
    t('rate', ctx.clockRate > 0 ? (1 - ctx.clockRate < 1e-6 ? `1 − ${formatNumber(1 - ctx.clockRate, 4)}` : formatNumber(ctx.clockRate, 6)) : '0 (at a horizon)');
    t('tau', ctx.relativity ? `${formatNumber(b.properTime, 7)} s (coordinate ${formatNumber(ctx.time, 7)} s)` : 'off — turn on Relativity in Settings');
    this.followBtn?.classList.toggle('active', ctx.following);
    this.trailBtn?.classList.toggle('active', b.trailVisible);
    this.ctx = ctx;
  }

  private ctx: PropertiesContext = { following: false, isInitial: true, time: 0, trailPoints: 0, relativity: false, clockRate: 1, partner: null };

  private wormholeSection(b: CelestialBody, ctx: PropertiesContext): HTMLElement {
    const p = ctx.partner;
    return h('section', { class: 'props-section' }, h('h4', {}, 'Wormhole'),
      h('div', { class: 'read-row' }, h('span', { class: 'rl' }, 'Other mouth'),
        p ? h('button', { class: 'btn btn-small', type: 'button', onclick: () => this.cb.focus(p.id) }, `Go to ${p.name}`) : h('span', { class: 'rv' }, 'none (inactive)')),
      h('p', { class: 'hint' }, `Bodies entering ${b.name} come out of ${p ? p.name : 'the other mouth'} with the same velocity relative to the mouth. Speculative: a game mechanic, not established physics.`));
  }

  /** Editing form. The simulation is paused (by beginEdit) before this is shown. */
  private renderEdit(): void {
    const b = this.body;
    if (!b) return;
    this.editing = true;
    clear(this.content);
    const name = h('input', { class: 'input', type: 'text', maxlength: '64', value: b.name, 'aria-label': 'Name' });
    const type = h('select', { class: 'input', 'aria-label': 'Type' });
    // Wormhole mouths come in linked pairs: a body cannot become one, and a mouth stays one.
    for (const t of BODY_TYPES) if ((t === 'wormhole') === b.isWormhole) type.append(h('option', { value: t }, BODY_TYPE_LABELS[t]));
    type.value = b.type;
    type.disabled = b.isWormhole;
    const color = h('input', { class: 'input color', type: 'color', value: b.color, 'aria-label': 'Colour' });
    const mass = numberField('Mass', 'kg', b.mass, { positive: true });
    const volume = numberField('Volume', 'm³', b.volume, { positive: true });
    const derived = h('div', { class: 'derived mono' });
    const updDerived = () => {
      const m = mass.value();
      const v = volume.value();
      derived.textContent = m > 0 && v > 0 ? `Density ${formatNumber(densityOf(m, v), 5)} kg/m³ · Radius ${formatNumber(radiusFromVolume(v), 5)} m` : 'Density — · Radius —';
    };
    mass.input.addEventListener('input', updDerived);
    volume.input.addEventListener('input', updDerived);
    const bh = bindBlackHoleVolume(type, mass, volume, updDerived, b.spin);
    bh.refresh();
    const pos = vecField('Position', 'm', b.position);
    const vel = vecField('Velocity', 'm/s', b.velocity);
    const speedCtl = speedControl(vel);
    const resetTrail = h('input', { type: 'checkbox', checked: true });
    const updateInitial = h('input', { type: 'checkbox', checked: this.ctx.time === 0 && this.ctx.isInitial, disabled: !this.ctx.isInitial });
    const error = h('div', { class: 'form-error', role: 'alert' });
    const apply = () => {
      const patch: BodyPatch = {};
      const nm = name.value.trim();
      if (!nm) return (error.textContent = 'Name is required.');
      if (!(mass.value() > 0)) return (error.textContent = 'Mass must be a positive number.');
      if (!(volume.value() > 0)) return (error.textContent = 'Volume must be a positive number.');
      if (!pos.valid() || !vel.valid()) return (error.textContent = 'Position and velocity must be numbers.');
      const spin = bh.spin();
      if (!spin) return (error.textContent = 'Spin χ must be between 0 and 0.998, and the axis angles numbers.');
      if (type.value === 'blackhole') patch.spin = spin;
      patch.name = nm;
      patch.type = type.value as BodyType;
      patch.color = color.value;
      patch.mass = mass.value();
      patch.volume = volume.value();
      const p = pos.value();
      const v = vel.value();
      const moved = p.x !== b.position.x || p.y !== b.position.y || p.z !== b.position.z;
      const sped = v.x !== b.velocity.x || v.y !== b.velocity.y || v.z !== b.velocity.z;
      if (moved) patch.position = p;
      if (sped) patch.velocity = v;
      const err = this.cb.apply(b.id, patch, { resetTrail: resetTrail.checked && (moved || sped), updateInitial: updateInitial.checked });
      if (err) return (error.textContent = err);
      this.editing = false;
      this.body = null; // force re-render
      this.show(b, this.ctx);
      this.scrollTop();
      this.cb.editDone?.(true);
      return '';
    };
    const cancel = () => {
      this.editing = false;
      this.body = null;
      this.show(b, this.ctx);
      this.scrollTop();
      this.cb.editDone?.(false);
    };
    const form = h(
      'form',
      { class: 'edit-form', onsubmit: (e: Event) => { e.preventDefault(); apply(); } },
      h('p', { class: 'hint' }, 'The simulation is paused while editing.'),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Name'), name),
      h('div', { class: 'row-2' }, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Type'), type), h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Colour'), color)),
      h('div', { class: 'row-2' }, mass.el, volume.el),
      derived,
      bh.note,
      pos.el,
      vel.el,
      speedCtl.el,
      h('label', { class: 'check' }, resetTrail, ' Reset trajectory history if position/velocity change'),
      h(
        'label',
        { class: 'check' },
        updateInitial,
        this.ctx.isInitial ? ' Also use new position/velocity as initial conditions (RESET)' : ' (Merged body: not part of the initial configuration)',
      ),
      error,
      h('div', { class: 'form-actions' }, h('button', { class: 'btn', type: 'button', onclick: cancel }, 'Cancel'), h('button', { class: 'btn btn-primary', type: 'submit' }, 'Apply changes')),
    );
    this.content.append(form);
    name.focus();
  }
}
