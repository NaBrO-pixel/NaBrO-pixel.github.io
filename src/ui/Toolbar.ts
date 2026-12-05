import { SPEED_PRESETS } from '../settings';
import { h, icon, setText } from './dom';
import { formatDuration, formatNumber, formatRate } from './format';
import { parseNumber } from '../objects/BodyFactory';

export interface ToolbarCallbacks {
  create(): void;
  play(): void;
  pause(): void;
  step(): void;
  reset(): void;
  clear(): void;
  setSpeed(multiplier: number): void;
}

export interface ToolbarState {
  running: boolean;
  time: number;
  speed: number;
  timeRate: number;
  dt: number;
  bodyCount: number;
  lagging: boolean;
  stepCount: number;
}

/** Persistent bottom toolbar: PLAY / PAUSE / STEP / RESET / CLEAR, speed and status read-outs. */
export class Toolbar {
  private playBtn: HTMLButtonElement;
  private pauseBtn: HTMLButtonElement;
  private speedSelect: HTMLSelectElement;
  private customInput: HTMLInputElement;
  private stateEl: HTMLElement;
  private timeEl: HTMLElement;
  private timeSubEl: HTMLElement;
  private rateEl: HTMLElement;
  private dtEl: HTMLElement;
  private countEl: HTMLElement;
  private lagEl: HTMLElement;

  constructor(root: HTMLElement, cb: ToolbarCallbacks) {
    const btn = (cls: string, label: string, ic: Parameters<typeof icon>[0], onclick: () => void, title: string) =>
      h('button', { class: `tb-btn ${cls}`, type: 'button', title, 'aria-label': label, onclick }, icon(ic), h('span', { class: 'tb-label' }, label));
    this.playBtn = btn('tb-play', 'PLAY', 'play', () => cb.play(), 'Play (Space)');
    this.pauseBtn = btn('tb-pause', 'PAUSE', 'pause', () => cb.pause(), 'Pause (Space)');
    const stepBtn = btn('', 'STEP', 'step', () => cb.step(), 'Advance exactly one timestep (.)');
    const resetBtn = btn('', 'RESET', 'reset', () => cb.reset(), 'Restore initial conditions (R)');
    const clearBtn = btn('tb-danger', 'CLEAR', 'clear', () => cb.clear(), 'Remove all bodies');
    const createBtn = btn('tb-create', 'BODY', 'plus', () => cb.create(), 'Create a new celestial body (N)');
    createBtn.dataset.create = '';

    this.speedSelect = h('select', { class: 'tb-select', 'aria-label': 'Simulation speed', title: 'Simulation speed multiplier' });
    for (const s of SPEED_PRESETS) this.speedSelect.append(h('option', { value: String(s) }, `${s}×`));
    this.speedSelect.append(h('option', { value: 'custom' }, 'Custom…'));
    this.customInput = h('input', { class: 'tb-input', type: 'text', inputmode: 'decimal', 'aria-label': 'Custom speed multiplier', placeholder: '×', title: 'Custom multiplier (Enter to apply)' });
    this.customInput.hidden = true;
    this.speedSelect.addEventListener('change', () => {
      if (this.speedSelect.value === 'custom') {
        this.customInput.hidden = false;
        this.customInput.focus();
        this.customInput.select();
      } else {
        this.customInput.hidden = true;
        cb.setSpeed(Number(this.speedSelect.value));
      }
    });
    const applyCustom = () => {
      const v = parseNumber(this.customInput.value);
      if (v > 0 && v <= 1e9) {
        this.customInput.classList.remove('invalid');
        cb.setSpeed(v);
      } else this.customInput.classList.add('invalid');
    };
    this.customInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') applyCustom();
    });
    this.customInput.addEventListener('change', applyCustom);

    this.stateEl = h('span', { class: 'state-badge' }, 'PAUSED');
    this.timeEl = h('span', { class: 'tb-value mono' });
    this.timeSubEl = h('span', { class: 'tb-sub mono' });
    this.rateEl = h('span', { class: 'tb-sub mono' });
    this.dtEl = h('span', { class: 'tb-value mono' });
    this.countEl = h('span', { class: 'tb-value mono' });
    this.lagEl = h('span', { class: 'lag-badge', title: 'The CPU cannot keep up with the requested speed; simulated time is advancing more slowly than requested. Every step is still a full, accurate step.' }, 'CPU-limited');
    this.lagEl.hidden = true;

    const stat = (label: string, ...els: HTMLElement[]) => h('div', { class: 'tb-stat' }, h('span', { class: 'tb-stat-label' }, label), ...els);
    root.append(
      h('div', { class: 'tb-group tb-controls' }, createBtn, this.playBtn, this.pauseBtn, stepBtn, resetBtn, clearBtn),
      h('div', { class: 'tb-group tb-speed' }, h('label', { class: 'tb-stat-label' }, 'Speed'), this.speedSelect, this.customInput, this.rateEl),
      h(
        'div',
        { class: 'tb-group tb-info' },
        this.stateEl,
        this.lagEl,
        stat('Elapsed', this.timeEl, this.timeSubEl),
        stat('Δt', this.dtEl),
        stat('Bodies', this.countEl),
      ),
    );
  }

  setSpeedDisplay(speed: number): void {
    if (SPEED_PRESETS.includes(speed)) {
      this.speedSelect.value = String(speed);
      this.customInput.hidden = true;
    } else {
      this.speedSelect.value = 'custom';
      this.customInput.hidden = false;
      if (document.activeElement !== this.customInput) this.customInput.value = String(speed);
    }
  }

  update(s: ToolbarState): void {
    this.playBtn.disabled = s.running;
    this.pauseBtn.disabled = !s.running;
    this.playBtn.classList.toggle('active', s.running);
    setText(this.stateEl, s.running ? 'RUNNING' : s.time === 0 ? 'READY' : 'PAUSED');
    this.stateEl.className = `state-badge ${s.running ? 'running' : 'paused'}`;
    setText(this.timeEl, `${formatNumber(s.time, 6)} s`);
    setText(this.timeSubEl, s.time > 0 ? `(${formatDuration(s.time)})` : '');
    setText(this.rateEl, formatRate(s.timeRate * s.speed));
    setText(this.dtEl, `${formatNumber(s.dt, 4)} s`);
    setText(this.countEl, String(s.bodyCount));
    this.lagEl.hidden = !(s.running && s.lagging);
  }
}
