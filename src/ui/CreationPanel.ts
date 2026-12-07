import { BODY_PRESETS, DEFAULT_COLORS, createId, validateDefinition } from '../objects/BodyFactory';
import { BODY_TYPES, BODY_TYPE_LABELS, DEFAULT_ALBEDO, densityOf, radiusFromVolume, type BodyDefinition, type BodyType, type CelestialBody } from '../objects/CelestialBody';
import { CONIC_LABELS, conicOf, elementsToState, periapsisFromA, stateToElements } from '../physics/OrbitalMechanics';
import type { PlacementPlane } from '../rendering/PlacementController';
import { G } from '../physics/constants';
import type { Vec3 } from '../physics/vector';
import { h, icon } from './dom';
import { bindBlackHoleVolume, numberField, rotationField, speedControl, vecField } from './fields';
import { formatNumber } from './format';

export interface CreationCallbacks {
  /** Creates a body; `partner` is the second mouth when a wormhole is created. */
  create(def: BodyDefinition, partner?: BodyDefinition): void;
  cancel(): void;
  /** Starts/stops picking a point on a plane in the viewport. */
  setPicking(active: boolean, plane: PlacementPlane, offset: number): void;
  /** Live preview of the body being created (null hides it). */
  preview(pos: Vec3 | null, radius: number, color: string): void;
  bodies(): readonly CelestialBody[];
}

/**
 * The CREATE BODY panel: identity, position (typed or picked on a plane), physical properties
 * (mass and volume, with derived density and radius) and initial velocity.
 */
export class CreationPanel {
  private nameInput: HTMLInputElement;
  private typeSelect: HTMLSelectElement;
  private colorInput: HTMLInputElement;
  private presetSelect: HTMLSelectElement;
  private pos = vecField('Position', 'm', { x: 0, y: 0, z: 0 });
  private exitPos = vecField('Exit mouth position', 'm', { x: 0, y: 1.495978707e11, z: 0 });
  private wormholeBox!: HTMLElement;
  private vel = vecField('Initial velocity', 'm/s', { x: 0, y: 0, z: 0 });
  private speedCtl = speedControl(this.vel);
  private mass = numberField('Mass', 'kg', 5.972e24, { positive: true });
  private volume = numberField('Volume', 'm³', 1.08321e21, { positive: true });
  private densityOut: HTMLElement;
  private radiusOut: HTMLElement;
  private planeSelect: HTMLSelectElement;
  private planeOffset = numberField('Plane offset', 'm', 0);
  private pickBtn: HTMLButtonElement;
  private pickBanner: HTMLElement;
  private pickCoords: HTMLElement;
  private orbitCenter: HTMLSelectElement;
  private orbitDir: HTMLSelectElement;
  private orbitMsg: HTMLElement;
  private error: HTMLElement;
  private rotation = rotationField({ x: 0, y: 0, z: 0 });
  private albedo = numberField('Bond albedo', '0–1', DEFAULT_ALBEDO.planet);
  private surfaceBox!: HTMLElement;
  // orbital elements (relative to the chosen central body)
  private elA = numberField('Semi-major axis a', 'm (e ≥ 1: periapsis q)', 1.495978707e11, { positive: true });
  private elE = numberField('Eccentricity e', '≥ 0', 0);
  private elI = numberField('Inclination i', '°', 0);
  private elRaan = numberField('Ascending node Ω', '°', 0);
  private elArgp = numberField('Arg. of periapsis ω', '°', 0);
  private elM = numberField('Mean anomaly M', '°', 0);
  private counter = 1;
  private syncWormhole: () => void = () => undefined;
  private bh!: { note: HTMLElement; refresh(): void; spin(): Vec3 | null };
  isOpen = false;
  picking = false;

  constructor(private root: HTMLElement, private cb: CreationCallbacks) {
    this.nameInput = h('input', { class: 'input', type: 'text', maxlength: '64', 'aria-label': 'Name' });
    this.typeSelect = h('select', { class: 'input', 'aria-label': 'Type' });
    for (const t of BODY_TYPES) this.typeSelect.append(h('option', { value: t }, BODY_TYPE_LABELS[t]));
    this.colorInput = h('input', { class: 'input color', type: 'color', value: DEFAULT_COLORS.planet, 'aria-label': 'Display colour' });
    this.typeSelect.addEventListener('change', () => {
      this.colorInput.value = DEFAULT_COLORS[this.typeSelect.value as BodyType];
      this.updatePreview();
    });
    this.colorInput.addEventListener('input', () => this.updatePreview());
    this.presetSelect = h('select', { class: 'input', 'aria-label': 'Preset' }, h('option', { value: '' }, '— Custom values —'));
    BODY_PRESETS.forEach((p, i) => this.presetSelect.append(h('option', { value: String(i) }, p.label)));
    this.presetSelect.addEventListener('change', () => {
      const p = BODY_PRESETS[Number(this.presetSelect.value)];
      if (!p || this.presetSelect.value === '') return;
      this.typeSelect.value = p.type;
      this.colorInput.value = p.color;
      this.mass.set(p.mass);
      this.volume.set(p.volume);
      this.bh.refresh();
    });

    this.densityOut = h('span', { class: 'mono' });
    this.radiusOut = h('span', { class: 'mono' });
    for (const f of [this.mass, this.volume]) f.input.addEventListener('input', () => this.updateDerived());
    this.bh = bindBlackHoleVolume(this.typeSelect, this.mass, this.volume, () => this.updateDerived());
    this.wormholeBox = h('section', { class: 'form-section wormhole-box' }, h('h4', {}, 'Wormhole'),
      h('p', { class: 'hint' },
        'Creates two linked mouths: one at the position above, one here. A body whose centre enters either throat (the radius set by the volume) comes out of the other mouth, keeping its speed and direction relative to the mouth. ',
        h('strong', {}, 'Speculative: '), 'general relativity has wormhole solutions, but none is known to exist or to be traversable; the jump is a game mechanic, not physics.'),
      this.exitPos.el);
    const syncWormhole = () => (this.wormholeBox.hidden = this.typeSelect.value !== 'wormhole');
    this.typeSelect.addEventListener('change', syncWormhole);
    this.presetSelect.addEventListener('change', syncWormhole);
    this.syncWormhole = syncWormhole;
    for (const f of this.pos.fields) f.input.addEventListener('input', () => this.updatePreview());

    this.planeSelect = h('select', { class: 'input', 'aria-label': 'Placement plane' }, h('option', { value: 'XY' }, 'XY plane'), h('option', { value: 'XZ' }, 'XZ plane'), h('option', { value: 'YZ' }, 'YZ plane'));
    const offsetLabel = () => ({ XY: 'Z', XZ: 'Y', YZ: 'X' })[this.planeSelect.value as PlacementPlane];
    const offsetLabelEl = this.planeOffset.el.querySelector('.field-label')!.firstChild as Text;
    this.planeSelect.addEventListener('change', () => {
      offsetLabelEl.textContent = `Plane at ${offsetLabel()} =`;
      if (this.picking) this.startPicking();
    });
    offsetLabelEl.textContent = 'Plane at Z =';
    this.pickBtn = h('button', { class: 'btn btn-wide', type: 'button', onclick: () => this.startPicking() }, icon('target'), ' Pick position on plane');
    this.pickCoords = h('span', { class: 'mono' }, 'move the pointer over the viewport');
    this.pickBanner = h(
      'div',
      { class: 'pick-banner' },
      h('div', {}, h('strong', { class: 'pick-title' }, 'Placement'), ' — click in the viewport to place the body on the chosen plane.'),
      h('div', { class: 'pick-coords' }, this.pickCoords),
      h('div', { class: 'form-actions' }, h('button', { class: 'btn', type: 'button', onclick: () => this.stopPicking() }, 'Cancel picking')),
    );

    this.orbitCenter = h('select', { class: 'input', 'aria-label': 'Orbit around' });
    this.orbitDir = h(
      'select',
      { class: 'input', 'aria-label': 'Orbit direction' },
      h('option', { value: 'ccw' }, 'Counter-clockwise about +Z'),
      h('option', { value: 'cw' }, 'Clockwise about +Z'),
    );
    this.orbitMsg = h('div', { class: 'hint' });
    const orbitBtn = h('button', { class: 'btn btn-small', type: 'button', onclick: () => this.applyCircularOrbit() }, 'Set circular-orbit velocity');
    const elementsBtn = h('button', { class: 'btn btn-small', type: 'button', onclick: () => this.applyElements() }, 'Set position and velocity from elements');
    this.surfaceBox = h('section', { class: 'form-section' }, h('h4', {}, 'Rotation and surface'),
      this.rotation.el,
      this.albedo.el,
      h('p', { class: 'hint' }, 'Bond albedo: the fraction of starlight reflected (Earth 0.306, Moon 0.11). It sets the planet’s equilibrium temperature, shown in its properties.'));
    const syncSurface = () => (this.surfaceBox.hidden = this.typeSelect.value === 'blackhole' || this.typeSelect.value === 'wormhole');
    this.typeSelect.addEventListener('change', () => {
      this.albedo.set(DEFAULT_ALBEDO[this.typeSelect.value as BodyType]);
      syncSurface();
    });
    this.presetSelect.addEventListener('change', syncSurface);

    this.error = h('div', { class: 'form-error', role: 'alert' });

    const form = h(
      'form',
      { class: 'creation-form', onsubmit: (e: Event) => { e.preventDefault(); this.submit(); } },
      h('section', { class: 'form-section' }, h('h4', {}, 'Identity'),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Name'), this.nameInput),
        h('div', { class: 'row-2' },
          h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Type'), this.typeSelect),
          h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Display colour'), this.colorInput)),
      ),
      h('section', { class: 'form-section' }, h('h4', {}, 'Position'),
        this.pos.el,
        h('div', { class: 'placement-box' },
          h('div', { class: 'row-2' }, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Place on'), this.planeSelect), this.planeOffset.el),
          this.pickBtn),
      ),
      h('section', { class: 'form-section' }, h('h4', {}, 'Physical properties'),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Preset (optional)'), this.presetSelect),
        h('div', { class: 'row-2' }, this.mass.el, this.volume.el),
        h('div', { class: 'derived' }, h('div', {}, 'Density ', this.densityOut), h('div', {}, 'Radius ', this.radiusOut)),
        this.bh.note,
      ),
      this.wormholeBox,
      h('section', { class: 'form-section' }, h('h4', {}, 'Initial velocity'),
        this.vel.el,
        this.speedCtl.el,
        h('details', { class: 'orbit-helper' }, h('summary', {}, 'Orbit helper'),
          h('p', { class: 'hint' }, 'Computes v = √(G(M+m)/r) perpendicular to the separation, in the plane parallel to XY where possible, plus the central body’s own velocity.'),
          h('div', { class: 'row-2' }, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Around'), this.orbitCenter), h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Direction'), this.orbitDir)),
          orbitBtn,
          h('details', { class: 'orbit-helper' }, h('summary', {}, 'From orbital elements'),
            h('p', { class: 'hint' }, 'Places the body on the Keplerian orbit with these elements relative to the body chosen above (μ = G(M + m)). Angles are measured from the XY plane and the +X axis; i > 90° gives a retrograde orbit. For e ≥ 1 (parabolic or hyperbolic) enter the periapsis distance instead of a.'),
            h('div', { class: 'row-2' }, this.elA.el, this.elE.el),
            h('div', { class: 'row-2' }, this.elI.el, this.elRaan.el),
            h('div', { class: 'row-2' }, this.elArgp.el, this.elM.el),
            elementsBtn),
          this.orbitMsg),
      ),
      this.surfaceBox,
      this.error,
      h('div', { class: 'form-actions sticky' },
        h('button', { class: 'btn', type: 'button', onclick: () => this.close(true) }, 'Cancel'),
        h('button', { class: 'btn btn-primary', type: 'submit' }, icon('plus'), ' Create body')),
    );

    root.append(
      h('div', { class: 'floating-header' }, h('h3', { class: 'panel-title' }, 'Create celestial body'), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => this.close(true) }, icon('close'))),
      this.pickBanner,
      h('div', { class: 'floating-body' }, form),
    );
    root.hidden = true;
    this.updateDerived();
  }

  open(): void {
    this.isOpen = true;
    this.root.hidden = false;
    this.nameInput.value = `Body ${this.counter}`;
    // start every new body from clean Earth-like defaults (position is kept for convenience)
    this.presetSelect.value = '';
    this.typeSelect.value = 'planet';
    this.colorInput.value = DEFAULT_COLORS.planet;
    this.mass.set(5.972e24);
    this.volume.set(1.08321e21);
    this.vel.set({ x: 0, y: 0, z: 0 });
    this.speedCtl.refresh();
    this.rotation.set({ x: 0, y: 0, z: 0 });
    this.albedo.set(DEFAULT_ALBEDO.planet);
    this.surfaceBox.hidden = false;
    this.orbitMsg.textContent = '';
    this.bh.refresh();
    this.syncWormhole();
    this.error.textContent = '';
    this.refreshOrbitTargets();
    this.updatePreview();
    this.nameInput.focus();
    this.nameInput.select();
  }

  close(cancelled = false): void {
    this.stopPicking();
    this.isOpen = false;
    this.root.hidden = true;
    this.cb.preview(null, 0, '');
    if (cancelled) this.cb.cancel();
  }

  private refreshOrbitTargets(): void {
    const bodies = this.cb.bodies();
    this.orbitCenter.replaceChildren();
    const sorted = [...bodies].sort((a, b) => b.mass - a.mass);
    for (const b of sorted) this.orbitCenter.append(h('option', { value: b.id }, `${b.name} (${formatNumber(b.mass, 3)} kg)`));
    if (sorted.length === 0) this.orbitCenter.append(h('option', { value: '' }, 'No bodies yet'));
  }

  private applyCircularOrbit(): void {
    const center = this.cb.bodies().find((b) => b.id === this.orbitCenter.value);
    if (!center) return void (this.orbitMsg.textContent = 'Create a central body first.');
    const p = this.pos.value();
    const m = this.mass.value();
    if (!this.pos.valid() || !(m > 0)) return void (this.orbitMsg.textContent = 'Enter a valid position and mass first.');
    const r = { x: p.x - center.position.x, y: p.y - center.position.y, z: p.z - center.position.z };
    const dist = Math.hypot(r.x, r.y, r.z);
    if (dist === 0) return void (this.orbitMsg.textContent = 'The body cannot be at the centre body’s position.');
    // tangent = axis x r_hat, axis = +Z (or +X if r is parallel to Z)
    let axis = { x: 0, y: 0, z: this.orbitDir.value === 'cw' ? -1 : 1 };
    if (Math.hypot(r.x, r.y) < 1e-9 * dist) axis = { x: this.orbitDir.value === 'cw' ? -1 : 1, y: 0, z: 0 };
    const t = { x: axis.y * r.z - axis.z * r.y, y: axis.z * r.x - axis.x * r.z, z: axis.x * r.y - axis.y * r.x };
    const tl = Math.hypot(t.x, t.y, t.z);
    const speed = Math.sqrt((G * (center.mass + m)) / dist);
    const v = {
      x: center.velocity.x + (t.x / tl) * speed,
      y: center.velocity.y + (t.y / tl) * speed,
      z: center.velocity.z + (t.z / tl) * speed,
    };
    this.vel.set(v);
    this.speedCtl.refresh();
    const period = (2 * Math.PI * dist) / speed;
    this.orbitMsg.textContent = `Relative speed ${formatNumber(speed, 5)} m/s, period ≈ ${formatNumber(period, 4)} s. (Other bodies will perturb this two-body estimate.)`;
  }

  private applyElements(): void {
    const center = this.cb.bodies().find((b) => b.id === this.orbitCenter.value);
    if (!center) return void (this.orbitMsg.textContent = 'Create a central body first.');
    const m = this.mass.value();
    const a = this.elA.value(), e = this.elE.value();
    const deg = Math.PI / 180;
    const angles = [this.elI, this.elRaan, this.elArgp, this.elM].map((f) => f.value() * deg);
    if (!(m > 0) || !(a > 0) || !(e >= 0) || angles.some((x) => !Number.isFinite(x))) return void (this.orbitMsg.textContent = 'Enter a positive mass, a > 0, e ≥ 0 and numeric angles.');
    if (!(angles[0] >= 0 && angles[0] <= Math.PI)) return void (this.orbitMsg.textContent = 'Inclination must be between 0° and 180°.');
    const q = e < 1 ? periapsisFromA(a, e) : a;
    const mu = G * (center.mass + m);
    try {
      const st = elementsToState(mu, { e, q, i: angles[0], raan: angles[1], argp: angles[2], meanAnomaly: angles[3] });
      const p = { x: center.position.x + st.position.x, y: center.position.y + st.position.y, z: center.position.z + st.position.z };
      this.pos.set(p);
      this.vel.set({ x: center.velocity.x + st.velocity.x, y: center.velocity.y + st.velocity.y, z: center.velocity.z + st.velocity.z });
      this.speedCtl.refresh();
      this.updatePreview();
      const o = stateToElements(mu, st.position, st.velocity);
      const r = Math.hypot(st.position.x, st.position.y, st.position.z);
      const contact = center.radius + radiusFromVolume(this.volume.value());
      const warn = o.q <= contact ? ' ⚠ Periapsis is inside the central body: this is a collision course.' : '';
      this.orbitMsg.textContent = `${CONIC_LABELS[conicOf(o)]} orbit round ${center.name}: distance now ${formatNumber(r, 4)} m, periapsis ${formatNumber(o.q, 4)} m${Number.isFinite(o.Q) ? `, apoapsis ${formatNumber(o.Q, 4)} m, period ${formatNumber(o.period, 4)} s` : ''}. Other bodies will perturb this two-body orbit.${warn}`;
    } catch (err) {
      this.orbitMsg.textContent = (err as Error).message;
    }
  }

  private updateDerived(): void {
    const m = this.mass.value();
    const v = this.volume.value();
    const ok = m > 0 && v > 0;
    this.densityOut.textContent = ok ? `${formatNumber(densityOf(m, v), 5)} kg/m³` : '—';
    this.radiusOut.textContent = v > 0 ? `${formatNumber(radiusFromVolume(v), 5)} m` : '—';
    this.updatePreview();
  }

  private updatePreview(): void {
    if (!this.isOpen) return;
    const p = this.pos.value();
    const v = this.volume.value();
    this.cb.preview(this.pos.valid() ? p : null, v > 0 ? radiusFromVolume(v) : 1, this.colorInput.value);
  }

  private startPicking(): void {
    const offset = this.planeOffset.value();
    if (!Number.isFinite(offset)) {
      this.planeOffset.setError('Enter a number');
      return;
    }
    this.picking = true;
    this.root.classList.add('picking');
    this.pickCoords.textContent = 'move the pointer over the viewport';
    this.cb.setPicking(true, this.planeSelect.value as PlacementPlane, offset);
  }

  stopPicking(): void {
    if (!this.picking) return;
    this.picking = false;
    this.root.classList.remove('picking');
    this.cb.setPicking(false, this.planeSelect.value as PlacementPlane, 0);
  }

  /** Pointer hover position while picking. */
  showHover(p: Vec3 | null): void {
    this.pickCoords.textContent = p ? `X ${formatNumber(p.x, 5)}  Y ${formatNumber(p.y, 5)}  Z ${formatNumber(p.z, 5)} m` : 'pointer is not over the plane';
  }

  /** A point was clicked on the plane: fill in the coordinates (user can still adjust them). */
  setPickedPosition(p: Vec3): void {
    this.pos.set(p);
    this.stopPicking();
    this.updatePreview();
  }

  private submit(): void {
    const def: BodyDefinition = {
      id: createId(),
      name: this.nameInput.value.trim(),
      type: this.typeSelect.value as BodyType,
      color: this.colorInput.value,
      mass: this.mass.value(),
      volume: this.volume.value(),
      position: this.pos.value(),
      velocity: this.vel.value(),
      trailVisible: true,
    };
    if (def.type === 'blackhole') {
      const spin = this.bh.spin();
      if (!spin) {
        this.error.textContent = 'Spin χ must be between 0 and 0.998, and the axis angles numbers.';
        return;
      }
      if (Math.hypot(spin.x, spin.y, spin.z) > 0) def.spin = spin;
    } else if (def.type !== 'wormhole') {
      const w = this.rotation.value();
      const al = this.albedo.value();
      if (!w) {
        this.error.textContent = 'Rotation period and axis angles must be numbers.';
        return;
      }
      if (!(al >= 0 && al <= 1)) {
        this.error.textContent = 'Albedo must be between 0 and 1.';
        return;
      }
      if (Math.hypot(w.x, w.y, w.z) > 0) def.angularVelocity = w;
      def.albedo = al;
    }
    const v = validateDefinition(def);
    if (!v.ok) {
      this.error.textContent = Object.values(v.errors).join(' ');
      return;
    }
    if (def.type === 'wormhole') {
      if (!this.exitPos.valid()) {
        this.error.textContent = 'Exit mouth position must be finite numbers.';
        return;
      }
      const exit = this.exitPos.value();
      const p = def.position;
      if (Math.hypot(exit.x - p.x, exit.y - p.y, exit.z - p.z) < 3 * radiusFromVolume(def.volume)) {
        this.error.textContent = 'The two mouths overlap: move the exit mouth further away or make the throat smaller.';
        return;
      }
      const base = def.name.slice(0, 60);
      const b: BodyDefinition = { ...def, id: createId(), name: `${base} B`, position: exit, velocity: { ...def.velocity } };
      def.name = `${base} A`;
      def.linkId = b.id;
      b.linkId = def.id;
      this.counter++;
      this.cb.create(def, b);
      this.close();
      return;
    }
    this.counter++;
    this.cb.create(def);
    this.close();
  }
}
