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

/**
 * Keeps a volume field consistent with the body type: for a black hole the volume is the
 * event-horizon sphere (r = 2GM/c²), computed from the mass and not editable.
 * Returns a note element to place under the physical properties, and a refresh function.
 */
export function bindBlackHoleVolume(type: HTMLSelectElement, mass: NumberField, volume: NumberField, onChange: () => void): { note: HTMLElement; refresh(): void } {
  const note = h('div', { class: 'hint bh-note' },
    'Black hole: the radius is the event horizon r = 2GM/c², set by the mass. Anything that reaches it is swallowed, in every collision mode. Gravity stays Newtonian (no relativity).');
  const refresh = () => {
    const bh = type.value === 'blackhole';
    volume.input.readOnly = bh;
    volume.input.classList.toggle('locked', bh);
    note.hidden = !bh;
    const m = mass.value();
    if (bh && m > 0) volume.set(blackHoleVolume(m));
    onChange();
  };
  type.addEventListener('change', refresh);
  mass.input.addEventListener('input', refresh);
  return { note, refresh };
}
