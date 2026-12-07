import { parseNumber } from '../objects/BodyFactory';
import { blackHoleVolume } from '../objects/CelestialBody';
import type { Vec3 } from '../physics/vector';
import { h } from './dom';
import { formatInput } from './format';

export interface NumberField {
  el: HTMLElement;
  input: HTMLInputElement;
  /** Parsed value (NaN if invalid). */
  value(): number;
  set(v: number): void;
  setError(msg: string | null): void;
}

/** A labelled text input that accepts plain or scientific notation (e.g. 5.972e24). */
export function numberField(label: string, unit: string, initial: number, opts: { positive?: boolean; id?: string } = {}): NumberField {
  const input = h('input', { class: 'input mono', type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false', 'aria-label': `${label} (${unit})`, value: formatInput(initial) });
  const err = h('div', { class: 'field-error' });
  const el = h('label', { class: 'field' }, h('span', { class: 'field-label' }, label, h('span', { class: 'unit' }, unit)), input, err);
  const f: NumberField = {
    el,
    input,
    value: () => parseNumber(input.value),
    set: (v) => {
      input.value = formatInput(v);
      f.setError(null);
    },
    setError: (msg) => {
      err.textContent = msg ?? '';
      input.classList.toggle('invalid', !!msg);
    },
  };
  input.addEventListener('input', () => {
    const v = f.value();
    if (input.value.trim() === '') f.setError('Required');
    else if (Number.isNaN(v)) f.setError('Not a number (e.g. 5.972e24)');
    else if (opts.positive && !(v > 0)) f.setError('Must be positive');
    else f.setError(null);
  });
  return f;
}

export interface VecField {
  el: HTMLElement;
  fields: [NumberField, NumberField, NumberField];
  value(): Vec3;
  set(v: Vec3): void;
  valid(): boolean;
}

export function vecField(title: string, unit: string, initial: Vec3): VecField {
  const fx = numberField('X', unit, initial.x);
  const fy = numberField('Y', unit, initial.y);
  const fz = numberField('Z', unit, initial.z);
  const el = h('fieldset', { class: 'vec-field' }, h('legend', {}, title), h('div', { class: 'vec-row' }, fx.el, fy.el, fz.el));
  return {
    el,
    fields: [fx, fy, fz],
    value: () => ({ x: fx.value(), y: fy.value(), z: fz.value() }),
    set: (v) => {
      fx.set(v.x);
      fy.set(v.y);
      fz.set(v.z);
    },
    valid: () => [fx, fy, fz].every((f) => Number.isFinite(f.value())),
  };
}

/** Read-only value row: "label ... value unit". */
export function readRow(label: string): { el: HTMLElement; value: HTMLElement } {
  const value = h('span', { class: 'rv mono' });
  return { el: h('div', { class: 'read-row' }, h('span', { class: 'rl' }, label), value), value };
}

/**
 * "Speed |v|" control linked to a velocity field: typing a speed (or pressing a multiplier button)
 * rescales the velocity vector while keeping its direction; editing the components updates the speed.
 */
export function speedControl(vel: VecField): { el: HTMLElement; refresh(): void } {
  const speed = numberField('Speed |v|', 'm/s', 0);
  const msg = h('div', { class: 'hint' });
  const refresh = () => {
    if (!vel.valid()) return;
    const v = vel.value();
    if (document.activeElement !== speed.input) speed.set(Math.hypot(v.x, v.y, v.z));
  };
  const setSpeed = (s: number) => {
    msg.textContent = '';
    if (!vel.valid()) return void (msg.textContent = 'Fix the velocity components first.');
    if (!(s >= 0) || !Number.isFinite(s)) return void speed.setError('Enter a speed of 0 or more');
    const v = vel.value();
    const cur = Math.hypot(v.x, v.y, v.z);
    if (cur === 0) {
      if (s === 0) return;
      return void (msg.textContent = 'The body is not moving, so there is no direction to keep. Enter X/Y/Z components (or use the orbit helper) to set a direction first.');
    }
    const k = s / cur;
    vel.set({ x: v.x * k, y: v.y * k, z: v.z * k });
    speed.set(s);
  };
  speed.input.addEventListener('change', () => setSpeed(speed.value()));
  speed.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      setSpeed(speed.value());
    }
  });
  for (const f of vel.fields) f.input.addEventListener('input', refresh);
  const mult = (label: string, k: number) =>
    h('button', { class: 'btn btn-small', type: 'button', title: k === 0 ? 'Set speed to zero' : `Multiply speed by ${k}`, onclick: () => {
      const v = vel.value();
      setSpeed(k === 0 ? 0 : Math.hypot(v.x, v.y, v.z) * k);
      if (k === 0) vel.set({ x: 0, y: 0, z: 0 });
    } }, label);
  const el = h(
    'div',
    { class: 'speed-control' },
    speed.el,
    h('div', { class: 'speed-buttons' }, mult('×0.5', 0.5), mult('×0.9', 0.9), mult('×1.1', 1.1), mult('×2', 2), mult('Stop', 0)),
    msg,
  );
  refresh();
  return { el, refresh };
}

export interface SpinField {
  el: HTMLElement;
  /** Spin vector χ, or null when a field is invalid. */
  value(): Vec3 | null;
  magnitude(): number;
  set(v: Vec3): void;
}

/**
 * Black-hole spin: magnitude χ = cJ/(GM²) (0 … 0.998) and the direction of the spin axis as a tilt
 * from +Z and an azimuth around it, which is easier to type than three components.
 */
export function spinField(initial: Vec3, onChange: () => void): SpinField {
  const chi = numberField('Spin χ', '0 – 0.998', 0);
  const tilt = numberField('Axis tilt from +Z', '°', 0);
  const az = numberField('Axis azimuth', '°', 0);
  const err = h('div', { class: 'field-error' });
  const set = (v: Vec3) => {
    const m = Math.hypot(v.x, v.y, v.z);
    chi.set(Number(m.toPrecision(6)));
    tilt.set(m > 0 ? Number(((Math.acos(Math.max(-1, Math.min(1, v.z / m))) * 180) / Math.PI).toPrecision(6)) : 0);
    az.set(m > 0 && Math.hypot(v.x, v.y) > 0 ? Number(((Math.atan2(v.y, v.x) * 180) / Math.PI).toPrecision(6)) : 0);
  };
  set(initial);
  const magnitude = () => chi.value();
  const value = (): Vec3 | null => {
    const m = chi.value(), t = (tilt.value() * Math.PI) / 180, p = (az.value() * Math.PI) / 180;
    if (!(m >= 0 && m <= 0.998) || !Number.isFinite(t) || !Number.isFinite(p)) return null;
    return { x: m * Math.sin(t) * Math.cos(p), y: m * Math.sin(t) * Math.sin(p), z: m * Math.cos(t) };
  };
  const check = () => {
    const m = chi.value();
    err.textContent = Number.isNaN(m) || m < 0 ? 'Spin must be 0 or more' : m > 0.998 ? 'At most 0.998 (Thorne limit; χ ≥ 1 would have no horizon)' : '';
    onChange();
  };
  for (const f of [chi, tilt, az]) f.input.addEventListener('input', check);
  const el = h('fieldset', { class: 'vec-field spin-field' }, h('legend', {}, 'Rotation (Kerr black hole)'),
    h('div', { class: 'vec-row' }, chi.el, tilt.el, az.el), err,
    h('p', { class: 'hint' }, 'χ = 0: non-rotating (Schwarzschild). Tilt 0°: spinning counter-clockwise about +Z, like orbits made with the orbit helper; 180°: the other way.'));
  return { el, value, magnitude, set };
}

/**
 * Keeps a volume field consistent with the body type: for a black hole the volume is the
 * event-horizon sphere (r = 2GM/c²), computed from the mass and not editable.
 * Returns a note element to place under the physical properties, and a refresh function.
 */
export function bindBlackHoleVolume(
  type: HTMLSelectElement,
  mass: NumberField,
  volume: NumberField,
  onChange: () => void,
  initialSpin: Vec3 = { x: 0, y: 0, z: 0 },
): { note: HTMLElement; refresh(): void; spin(): Vec3 | null } {
  let refresh = () => undefined as void;
  const spin = spinField(initialSpin, () => refresh());
  const note = h('div', { class: 'bh-note' },
    h('p', { class: 'hint' },
      'Black hole: the radius is the event horizon r₊ = GM/c² (1 + √(1 − χ²)), set by the mass and spin (2GM/c² without spin). Anything that reaches it is swallowed, in every collision mode. With Relativity on (Settings), a spinning hole drags orbits round (Lense–Thirring) and its spin axis precesses.'),
    spin.el);
  refresh = () => {
    const bh = type.value === 'blackhole';
    volume.input.readOnly = bh;
    volume.input.classList.toggle('locked', bh);
    note.hidden = !bh;
    const m = mass.value();
    const chi = spin.magnitude();
    if (bh && m > 0) volume.set(blackHoleVolume(m, chi >= 0 && chi <= 0.998 ? chi : 0));
    onChange();
  };
  type.addEventListener('change', refresh);
  mass.input.addEventListener('input', refresh);
  return { note, refresh, spin: () => (type.value === 'blackhole' ? spin.value() : { x: 0, y: 0, z: 0 }) };
}

export interface RotationField {
  el: HTMLElement;
  /** Angular velocity vector (rad/s), or null when a field is invalid. */
  value(): Vec3 | null;
  set(omega: Vec3): void;
}

/**
 * Rotation of an ordinary body: sidereal period (0 = not rotating; negative = retrograde, i.e. about the
 * opposite axis) and the direction of the spin axis as a tilt from +Z and an azimuth. The axis tilt from +Z
 * equals the axial tilt (obliquity) for a body orbiting in the XY plane.
 */
export function rotationField(initial: Vec3): RotationField {
  const period = numberField('Rotation period', 'h (0 = none)', 0);
  const tilt = numberField('Axis tilt from +Z', '°', 0);
  const az = numberField('Axis azimuth', '°', 0);
  const set = (w: Vec3) => {
    const m = Math.hypot(w.x, w.y, w.z);
    period.set(m > 0 ? Number(((2 * Math.PI) / m / 3600).toPrecision(8)) : 0);
    tilt.set(m > 0 ? Number(((Math.acos(Math.max(-1, Math.min(1, w.z / m))) * 180) / Math.PI).toPrecision(6)) : 0);
    az.set(m > 0 && Math.hypot(w.x, w.y) > 0 ? Number(((Math.atan2(w.y, w.x) * 180) / Math.PI).toPrecision(6)) : 0);
  };
  set(initial);
  const value = (): Vec3 | null => {
    const P = period.value() * 3600, t = (tilt.value() * Math.PI) / 180, p = (az.value() * Math.PI) / 180;
    if (!Number.isFinite(P) || !Number.isFinite(t) || !Number.isFinite(p)) return null;
    if (P === 0) return { x: 0, y: 0, z: 0 };
    const w = (2 * Math.PI) / P; // negative period: retrograde rotation
    return { x: w * Math.sin(t) * Math.cos(p), y: w * Math.sin(t) * Math.sin(p), z: w * Math.cos(t) };
  };
  const el = h('fieldset', { class: 'vec-field' }, h('legend', {}, 'Rotation'),
    h('div', { class: 'vec-row' }, period.el, tilt.el, az.el),
    h('p', { class: 'hint' }, 'Sidereal period (Earth 23.934 h; negative = retrograde). Tilt 0°: spinning counter-clockwise about +Z; for an orbit in the XY plane the tilt is the axial tilt (Earth 23.44°). Rotation is shown on the body and enters angular momentum: a merger turns the impact’s orbital angular momentum into rotation.'));
  return { el, value, set };
}
