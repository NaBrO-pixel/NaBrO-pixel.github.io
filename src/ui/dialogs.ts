import { COLLISION_MODES, COLLISION_MODE_HINT, COLLISION_MODE_LABELS } from '../physics/CollisionSystem';
import { G } from '../physics/constants';
import { TIME_RATE_PRESETS, type Settings } from '../settings';
import { h } from './dom';
import { numberField } from './fields';
import { formatNumber } from './format';
import { showDialog } from './Modal';

/** Settings dialog. Resolves with the new settings, or null if cancelled. */
export async function openSettingsDialog(current: Settings): Promise<Settings | null> {
  const dt = numberField('Physics timestep Δt', 's', current.timestep, { positive: true });
  const soft = numberField('Softening length ε', 'm', current.softening);
  const mode = h('select', { class: 'input', 'aria-label': 'Collision mode' });
  for (const m of COLLISION_MODES) mode.append(h('option', { value: m }, COLLISION_MODE_LABELS[m]));
  mode.value = current.collisionMode;
  const rest = numberField('Coefficient of restitution', '0–1', current.restitution);
  const rateSel = h('select', { class: 'input', 'aria-label': 'Time rate at 1×' });
  for (const p of TIME_RATE_PRESETS) rateSel.append(h('option', { value: String(p.value) }, p.label));
  rateSel.append(h('option', { value: 'custom' }, 'Custom…'));
  const rateCustom = numberField('Custom rate', 'simulated s per real s', current.timeRate, { positive: true });
  const isPreset = TIME_RATE_PRESETS.some((p) => p.value === current.timeRate);
  rateSel.value = isPreset ? String(current.timeRate) : 'custom';
  rateCustom.el.hidden = isPreset;
  rateSel.addEventListener('change', () => (rateCustom.el.hidden = rateSel.value !== 'custom'));
  const trail = numberField('Max trajectory points per body', 'points', current.trailMaxPoints, { positive: true });
  const minPx = numberField('Minimum displayed body size', 'px', current.minBodyPixels);
  const vmode = h('select', { class: 'input', 'aria-label': 'Vector scaling' }, h('option', { value: 'auto' }, 'Auto (longest arrow = fraction of view)'), h('option', { value: 'fixed' }, 'Fixed physical scale'));
  vmode.value = current.vectorScaleMode;
  const vauto = numberField('Auto: longest arrow', '× view distance', current.vectorAutoScale, { positive: true });
  const vvel = numberField('Fixed: velocity', 'm of arrow per m/s', current.velocityScale, { positive: true });
  const vacc = numberField('Fixed: acceleration', 'm of arrow per m/s²', current.accelerationScale, { positive: true });
  const vforce = numberField('Fixed: force', 'm of arrow per N', current.forceScale, { positive: true });
  const low = h('input', { type: 'checkbox', checked: current.lowQuality });
  const gw = h('input', { type: 'checkbox', checked: current.gravitationalWaves, 'aria-label': 'Gravitational waves' });
  const zoomOut = h('output', { class: 'mono' }, current.zoomSensitivity.toFixed(2));
  const zoomSens = h('input', { type: 'range', min: '0.05', max: '2', step: '0.05', value: String(current.zoomSensitivity), 'aria-label': 'Zoom sensitivity', class: 'range' });
  zoomSens.addEventListener('input', () => (zoomOut.textContent = Number(zoomSens.value).toFixed(2)));
  const error = h('div', { class: 'form-error', role: 'alert' });

  let result: Settings | null = null;
  const content = h(
    'div',
    { class: 'settings-form' },
    h('h4', {}, 'Physics'),
    h('div', { class: 'row-2' }, dt.el, soft.el),
    h('div', { class: 'row-2' }, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Collision mode'), mode), rest.el),
    h('p', { class: 'hint' }, `${COLLISION_MODE_HINT} The coefficient of restitution only applies to Bounce.`),
    h('p', { class: 'hint' }, `G = ${formatNumber(G, 6)} m³ kg⁻¹ s⁻² (fixed). Smaller Δt is more accurate but slower. Softening ε replaces r² with r² + ε² in the force law (0 = exact Newtonian).`),
    h('p', { class: 'check' }, h('span', {}, h('strong', {}, 'Relativity: always on'), ' — general-relativity corrections (1PN, plus 1.5PN spin–orbit for spinning black holes) and proper-time clocks')),
    h('p', { class: 'hint' }, 'Every run includes the velocity-dependent 1PN term that makes orbits precess (Mercury: 43″ per century; much faster near black holes) and tracks each body’s own clock, slowed by speed and gravity. Spinning (Kerr) black holes drag orbits round their spin axis (Lense–Thirring) and their spins precess. Light passing black holes is bent along exact Schwarzschild light paths (View → Gravitational lensing). Not included in the motion: spin–spin forces, higher orders. Newtonian energy is therefore not exactly conserved.'),
    h('label', { class: 'check' }, gw, ' Gravitational waves: orbits lose energy to gravitational radiation (2.5 post-Newtonian radiation reaction)'),
    h('p', { class: 'hint' }, 'Close, massive pairs spiral in and merge: two 30-solar-mass black holes 2,000 km apart merge in under 5 seconds, while the Earth–Sun orbit would take ~10²³ years. Shows a wave monitor (strain at 100 Mpc) and ripples expanding at the speed of light. Relativity is always on as well: a black-hole pair merges once it passes its point of no return (the plunge radius, ~5GM/c² for a slow inspiral), which post-Newtonian equations cannot follow.'),
    h('h4', {}, 'Time'),
    h('div', { class: 'row-2' }, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Simulated time per real second at 1×'), rateSel), rateCustom.el),
    h('p', { class: 'hint' }, 'The speed buttons multiply this rate. Speed never changes Δt, G or any physical property.'),
    h('h4', {}, 'Camera'),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Zoom sensitivity (mouse wheel and pinch)', zoomOut), zoomSens),
    h('p', { class: 'hint' }, 'Lower values zoom more gently. The − / + buttons always zoom in small, even steps.'),
    h('h4', {}, 'Display'),
    h('div', { class: 'row-2' }, trail.el, minPx.el),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Vector arrow scaling'), vmode),
    h('div', { class: 'row-2' }, vauto.el, vvel.el),
    h('div', { class: 'row-2' }, vacc.el, vforce.el),
    h('p', { class: 'hint' }, 'Arrow directions are always the true vector directions and lengths are proportional to magnitudes; the scale is display-only.'),
    h('h4', {}, 'Performance'),
    h('label', { class: 'check' }, low, ' Reduced visual quality (lower sphere detail, 1× pixel ratio) for weaker devices'),
    error,
  );
  const idx = await showDialog('Settings', content, [
    { label: 'Cancel' },
    {
      label: 'Apply',
      kind: 'primary',
      onClick: () => {
        const rate = rateSel.value === 'custom' ? rateCustom.value() : Number(rateSel.value);
        const s: Settings = {
          ...current,
          timestep: dt.value(),
          softening: soft.value(),
          collisionMode: mode.value as Settings['collisionMode'],
          restitution: rest.value(),
          relativity: true,
          gravitationalWaves: gw.checked,
          timeRate: rate,
          trailMaxPoints: Math.round(trail.value()),
          minBodyPixels: minPx.value(),
          vectorScaleMode: vmode.value as Settings['vectorScaleMode'],
          vectorAutoScale: vauto.value(),
          velocityScale: vvel.value(),
          accelerationScale: vacc.value(),
          forceScale: vforce.value(),
          lowQuality: low.checked,
          zoomSensitivity: Number(zoomSens.value),
        };
        const errs: string[] = [];
        if (!(s.timestep > 0)) errs.push('Timestep must be positive.');
        if (!(s.softening >= 0)) errs.push('Softening must be zero or positive.');
        if (!(s.restitution >= 0 && s.restitution <= 1)) errs.push('Restitution must be between 0 and 1.');
        if (!(s.timeRate > 0)) errs.push('Time rate must be positive.');
        if (!(s.trailMaxPoints >= 10 && s.trailMaxPoints <= 100000)) errs.push('Trajectory points must be between 10 and 100000.');
        if (!(s.minBodyPixels >= 0 && s.minBodyPixels <= 100)) errs.push('Minimum body size must be 0–100 px.');
        if (!(s.vectorAutoScale > 0 && s.velocityScale > 0 && s.accelerationScale > 0 && s.forceScale > 0)) errs.push('Vector scales must be positive.');
        if (errs.length) {
          error.textContent = errs.join(' ');
          return false;
        }
        result = s;
        return true;
      },
    },
  ], { wide: true });
  return idx === 1 ? result : null;
}

export function openHelpDialog(): void {
  const li = (k: string, v: string) => h('li', {}, h('strong', {}, k), ` — ${v}`);
  const content = h(
    'div',
    { class: 'help' },
    h('p', {}, 'ORBIT is a 3D N-body sandbox. Every body attracts every other body; all motion comes from numerically integrating Newton’s law of gravitation with general-relativity corrections (always on: 1PN, plus spin–orbit for spinning black holes) using the Velocity Verlet method.'),
    h('h4', {}, 'Getting started'),
    h('ol', {},
      h('li', {}, 'Press CREATE BODY, enter a name, position (m), mass (kg), volume (m³) and initial velocity (m/s). Numbers accept scientific notation such as 5.972e24.'),
      h('li', {}, 'Or press “Pick position on plane”, choose XY/XZ/YZ and click in the viewport.'),
      h('li', {}, 'Create more bodies (the Orbit helper computes a circular-orbit velocity), then press PLAY.'),
      h('li', {}, 'File → Examples contains ready-made systems.'),
    ),
    h('h4', {}, 'Camera'),
    h('ul', {},
      li('Left drag / one finger', 'rotate'),
      li('Right drag / two fingers', 'pan (two-finger pinch zooms)'),
      li('Mouse wheel', 'zoom'),
      li('Click / tap a body', 'select it'),
      li('Double-click / double-tap a body', 'focus and follow it'),
      li('View menu', 'reset, top, front and side views; perspective/orthographic'),
    ),
    h('h4', {}, 'Keyboard'),
    h('ul', {},
      li('Space', 'play / pause'),
      li('.', 'step one timestep'),
      li('R', 'reset to initial conditions'),
      li('N', 'create body'),
      li('F', 'focus selected body'),
      li('Delete', 'delete selected body'),
      li('Esc', 'cancel placement / close dialogs / deselect'),
    ),
    h('h4', {}, 'Physics'),
    h('ul', {},
      h('li', {}, 'aᵢ = G Σⱼ mⱼ (rⱼ − rᵢ) / (|rⱼ − rᵢ|² + ε²)^(3/2), G = 6.67430 × 10⁻¹¹ m³ kg⁻¹ s⁻².'),
      h('li', {}, 'Fixed timestep Δt with an accumulator: results do not depend on frame rate. Speed only changes how much simulated time passes per real second.'),
      h('li', {}, 'Density = mass / volume; radius = (3V / 4π)^(1/3). Collisions use these true radii.'),
      h('li', {}, 'Tiny bodies are drawn at a minimum on-screen size so they remain visible; this never affects physics.'),
      h('li', {}, 'RESET restores the configuration as created (including bodies removed by merges). Bodies added later use their state at creation as their initial condition.'),
    ),
    h('p', { class: 'hint' }, 'Your work is auto-saved in this browser. Use File → Export JSON for a portable copy.'),
  );
  void showDialog('Help — ORBIT', content, [{ label: 'Close', kind: 'primary' }], { wide: true });
}
