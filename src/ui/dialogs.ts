import { COLLISION_MODES, COLLISION_MODE_HINT, COLLISION_MODE_LABELS } from '../physics/CollisionSystem';
import { G } from '../physics/constants';
import { TIME_RATE_PRESETS, type Settings } from '../settings';
import { INTEGRATORS, INTEGRATOR_LABELS } from '../physics/Integrator';
import { SUBSTEP_LIMITS } from '../physics/Simulation';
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
  const tides = h('input', { type: 'checkbox', checked: current.tidalDisruption, 'aria-label': 'Tidal disruption' });
  const zoomOut = h('output', { class: 'mono' }, current.zoomSensitivity.toFixed(2));
  const zoomSens = h('input', { type: 'range', min: '0.05', max: '2', step: '0.05', value: String(current.zoomSensitivity), 'aria-label': 'Zoom sensitivity', class: 'range' });
  zoomSens.addEventListener('input', () => (zoomOut.textContent = Number(zoomSens.value).toFixed(2)));
  const integ = h('select', { class: 'input', 'aria-label': 'Integrator' });
  for (const k of INTEGRATORS) integ.append(h('option', { value: k }, INTEGRATOR_LABELS[k]));
  integ.value = current.integrator;
  const adaptive = numberField('Substep accuracy η', `${SUBSTEP_LIMITS.etaMin}–${SUBSTEP_LIMITS.etaMax}`, current.substepEta, { positive: true });
  const maxSub = numberField('Max substeps per step', `1–${SUBSTEP_LIMITS.maxSubstepsMax}`, current.maxSubsteps, { positive: true });
  const predDur = numberField('Prediction length', 's', current.predictionDuration, { positive: true });
  const predN = numberField('Points per predicted path', '10–10000', current.predictionSamples, { positive: true });
  const lighting = h('input', { type: 'checkbox', checked: current.realisticLighting });
  const error = h('div', { class: 'form-error', role: 'alert' });

  let result: Settings | null = null;
  const content = h(
    'div',
    { class: 'settings-form' },
    h('h4', {}, 'Physics'),
    h('div', { class: 'row-2' }, dt.el, soft.el),
    h('div', { class: 'row-2' }, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Collision mode'), mode), rest.el),
    h('p', { class: 'hint' }, `${COLLISION_MODE_HINT} The coefficient of restitution only applies to Bounce: the impulse J = (1 + e) μ v_n along the line of centres keeps a fraction e² of the impact energy (default 0.1, i.e. 1 %, since planets are far from elastic).`),
    h('p', { class: 'hint' }, `G = ${formatNumber(G, 6)} m³ kg⁻¹ s⁻² (fixed). Smaller Δt is more accurate but slower. Softening ε replaces r² with r² + ε² in the force law (0 = exact Newtonian).`),
    h('p', { class: 'check' }, h('span', {}, h('strong', {}, 'Relativity: always on'), ' — general-relativity corrections (1PN, plus 1.5PN spin–orbit for spinning black holes) and proper-time clocks')),
    h('p', { class: 'hint' }, 'Every run includes the velocity-dependent 1PN term that makes orbits precess (Mercury: 43″ per century; much faster near black holes) and tracks each body’s own clock, slowed by speed and gravity. Spinning (Kerr) black holes drag orbits round their spin axis (Lense–Thirring) and their spins precess. Light passing black holes is bent along exact Schwarzschild light paths (View → Gravitational lensing). Not included in the motion: spin–spin forces, higher orders. Newtonian energy is therefore not exactly conserved.'),
    h('label', { class: 'check' }, gw, ' Gravitational waves: orbits lose energy to gravitational radiation (2.5 post-Newtonian radiation reaction)'),
    h('label', { class: 'check', title: 'Works in every collision mode' }, tides, ' Tidal disruption: a body whose orbit dips inside the tidal radius R(M/m)^⅓ of a heavier body loses mass by the penetration factor β (Guillochon & Ramirez-Ruiz 2013 fits): partly stripped, leaving a surviving core, or torn completely into a stream of debris (frozen-in approximation; the debris then moves ballistically)'),
    h('p', { class: 'hint' }, 'Close, massive pairs spiral in and merge: two 30-solar-mass black holes 2,000 km apart merge in under 5 seconds, while the Earth–Sun orbit would take ~10²³ years. Shows a wave monitor (strain at 100 Mpc) and ripples expanding at the speed of light. Relativity is always on as well: a black-hole pair merges once it passes its point of no return (the plunge radius, ~5GM/c² for a slow inspiral), which post-Newtonian equations cannot follow.'),
    h('details', { class: 'advanced' }, h('summary', {}, 'Advanced: integration and prediction'),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Integrator'), integ),
      h('p', { class: 'hint' }, 'Both are symplectic (energy errors stay bounded instead of drifting). Velocity Verlet is second order: halving Δt divides the error by 4. Yoshida is fourth order (error ÷ 16) at three force evaluations per step: better for long, accurate runs. Neither is switched automatically.'),
      h('div', { class: 'row-2' }, adaptive.el, maxSub.el),
      h('p', { class: 'hint' }, 'Adaptive substepping splits a step into 2, 4, 8… equal substeps when a pair comes close: each substep is at most η × its free-fall time √(r³/G(m₁+m₂)), judged at the pair’s closest approach during the step. Smaller η is more accurate and slower; the limit (rounded down to a power of two) stops one step from stalling the app. Collisions are found exactly along each substep, so a large Δt cannot skip them.'),
      h('div', { class: 'row-2' }, predDur.el, predN.el),
      h('p', { class: 'hint' }, 'View → Predicted trajectories runs a copy of the simulation ahead with the same physics and Δt (coarser only if more than 200 000 steps would be needed). The prediction never changes the simulation; in chaotic systems small differences grow, so long predictions are indicative only.')),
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
    h('label', { class: 'check' }, lighting, ' Realistic lighting: inverse-square starlight (shown with a logarithmic exposure), eclipses and shadows'),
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
          tidalDisruption: tides.checked,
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
          integrator: integ.value as Settings['integrator'],
          substepEta: adaptive.value(),
          maxSubsteps: Math.round(maxSub.value()),
          predictionDuration: predDur.value(),
          predictionSamples: Math.round(predN.value()),
          realisticLighting: lighting.checked,
        };
        const errs: string[] = [];
        if (!(s.timestep > 0)) errs.push('Timestep must be positive.');
        if (!(s.softening >= 0)) errs.push('Softening must be zero or positive.');
        if (!(s.restitution >= 0 && s.restitution <= 1)) errs.push('Restitution must be between 0 and 1.');
        if (!(s.timeRate > 0)) errs.push('Time rate must be positive.');
        if (!(s.substepEta >= SUBSTEP_LIMITS.etaMin && s.substepEta <= SUBSTEP_LIMITS.etaMax)) errs.push(`Substep accuracy must be between ${SUBSTEP_LIMITS.etaMin} and ${SUBSTEP_LIMITS.etaMax}.`);
        if (!(s.maxSubsteps >= 1 && s.maxSubsteps <= SUBSTEP_LIMITS.maxSubstepsMax)) errs.push(`Max substeps must be between 1 and ${SUBSTEP_LIMITS.maxSubstepsMax}.`);
        if (!(s.predictionDuration > 0)) errs.push('Prediction length must be positive.');
        if (!(s.predictionSamples >= 10 && s.predictionSamples <= 10000)) errs.push('Points per predicted path must be 10–10000.');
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
    h('p', {}, 'ORBIT is a 3D N-body sandbox. Every body attracts every other body; all motion comes from numerically integrating Newton’s law of gravitation with general-relativity corrections (always on: 1PN, plus spin–orbit for spinning black holes) using the Velocity Verlet method (or the 4th-order Yoshida method, Settings → Advanced), with adaptive substeps during close encounters.'),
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
      h('li', {}, 'RESET restores the configuration as created (including bodies removed by merges). Bodies added later use their state at creation as their initial condition.'),      h('li', {}, 'Collisions are detected continuously along each substep (no tunnelling). Merges conserve mass, momentum, volume and angular momentum (orbital → spin); bounces use the impulse J = −(1+e)(v_rel·n)/(1/m₁+1/m₂) and keep e² of the impact energy; fragmentation follows Leinhardt & Stewart (2012) scaling laws.'),
      h('li', {}, 'The Statistics panel tracks energy, momentum and angular momentum (orbital + spin) and their drift. Collisions, gravitational waves and fragmentation change them for physical reasons.'),
    ),
    h('h4', {}, 'Orbits and analysis'),
    h('ul', {},
      li('Properties panel', 'orbital elements (a, e, i, Ω, ω, M) of the osculating two-body orbit about the body’s primary, its class (circular, elliptical, parabolic, hyperbolic, collision course…), rotation, tides (estimates), Lagrange points, temperature'),
      li('“Two-body accuracy”', 'how strongly other bodies perturb the orbit: the elements are exact only for an isolated pair'),
      li('Create body → From orbital elements', 'place a body on an orbit given by its elements'),
      li('View → Predicted trajectories', 'dashed future paths from a separate copy of the simulation (never changes it). In chaotic systems small changes make the real future diverge from the prediction'),
      li('View → Selected body: orbit, Pe/Ap, Lagrange points', 'the osculating conic, its plane, periapsis/apoapsis and L1–L5'),
      li('View → Gravitational potential', 'a log-scaled surface showing Φ = −Σ Gm/r (hover to read values). A visualisation of a scalar field, not a picture of curved space'),
      li('Tidal disruption', 'a body passing inside the tidal radius R(M/m)^⅓ of a heavier body is stripped by an amount set by β = r_t / periapsis and its structure: partly (a core survives, and is stripped again next time) or completely, into a debris stream that then moves ballistically; the toast estimates the flare (Settings → Physics; examples: File → Examples → Tidal disruption event, Repeating partial tidal disruption)'),
      li('View → Collision diagnostics', 'every contact with its time, relative velocity, normal and momentum/energy/angular momentum before and after'),
    ),

    h('p', { class: 'hint' }, 'Your work is auto-saved in this browser. Use File → Export JSON for a portable copy.'),
  );
  void showDialog('Help — ORBIT', content, [{ label: 'Close', kind: 'primary' }], { wide: true });
}
