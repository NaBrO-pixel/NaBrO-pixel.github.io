import { betaFullOf, betaMinOf, canBeDisrupted, strippedFraction, structureWeight, tidalRadius } from '../physics/TidalDisruption';
import { PHOTON_SPHERE, shadowRadius } from '../physics/LightBending';
import { BODY_TYPES, BODY_TYPE_LABELS, densityOf, radiusFromVolume, type BodyType, type CelestialBody } from '../objects/CelestialBody';
import type { BodyPatch } from '../physics/Simulation';
import { clear, h, icon, setText } from './dom';
import { bindBlackHoleVolume, numberField, readRow, rotationField, speedControl, vecField } from './fields';
import type { BodyAnalysis } from '../physics/Analysis';
import { axialTilt, breakupAngularVelocity } from '../physics/BodyProperties';
import { CONIC_LABELS, STATUS_LABELS } from '../physics/OrbitalMechanics';
import { isSynchronous, LOCKING_K2, LOCKING_Q, rocheLimit, tidalAcceleration, tidalBulgeHeight, tidalLockingTime } from '../physics/Tidal';
import { SUN_LUMINOSITY } from '../physics/constants';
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
  /** Tidal disruption setting. */
  tidalDisruption?: boolean;
  /** Orbit, environment and potential of the body (computed by the app from the current state). */
  analysis?: BodyAnalysis | null;
}

type Rows = Record<string, { el: HTMLElement; value: HTMLElement }>;

/** Tooltips explaining the scientific quantities (shown on hover / long press). */
const TOOLTIPS: Record<string, string> = {
  density: 'Mass divided by volume',
  g: 'Gravitational acceleration at the surface of a non-rotating sphere',
  vesc: 'Speed needed at the surface to escape to infinity (ignoring other bodies)',
  lum: 'Power radiated, from the main-sequence mass–luminosity relation (an estimate: real stars depend on age and composition)',
  teff: 'Temperature of a black body of the star’s size radiating its luminosity (Stefan–Boltzmann)',
  albedo: 'Fraction of the incident starlight reflected (Bond albedo); the rest is absorbed',
  flux: 'Starlight power per square metre arriving from all stars (inverse-square law)',
  teq: 'Temperature of a fast-rotating black body absorbing (1 − albedo) of the flux; no greenhouse effect',
  phi: 'Gravitational potential energy per kilogram at the body’s centre due to all other bodies',
  rot: 'Sidereal rotation period 2π/|ω|. An axial tilt above 90° means retrograde rotation',
  tilt: 'Angle between the spin axis and the normal of the orbit about the primary (obliquity)',
  breakup: 'ω divided by the rate at which the equator would fly off, √(GM/R³). Above 1 a real body would shed mass',
  primary: 'The body this one orbits: the most massive body whose Hill sphere contains it',
  class: 'Conic of the two-body orbit about the primary, and whether it is bound, escaping or on a collision course',
  approx: 'Perturbation by other bodies relative to the primary’s pull. The elements are exact only for an isolated pair',
  a: 'Half the long axis of the orbit (negative for hyperbolas); sets the energy −μ/2a',
  e: '0 circle, < 1 ellipse, 1 parabola, > 1 hyperbola',
  i: 'Tilt of the orbital plane to the XY reference plane; above 90° the orbit is retrograde',
  raan: 'Longitude of the ascending node: where the orbit crosses the XY plane going up, measured from +X',
  argp: 'Angle from the ascending node to the periapsis, in the orbital plane',
  M: 'Mean anomaly (grows uniformly with time) and true anomaly ν (actual angle from periapsis)',
  peri: 'Closest and farthest distances from the primary’s centre',
  energy: 'Kinetic plus potential energy per kilogram of the relative orbit: negative means bound',
  roche: 'Distance inside which the primary’s tides would pull the body apart (fluid and rigid estimates)',
  disrupt: 'Where the primary’s mean density inside the orbit equals the body’s density. Tidal disruption is simulated',
  tbeta: 'Predicted from the two-body orbit: mass lost at this periapsis from hydrodynamic simulations of polytropes (Guillochon & Ramirez-Ruiz 2013): γ = 5/3 for low-mass stars and non-stellar bodies, 4/3 for Sun-like and heavier stars',
  stream: 'Parcels of a disrupted body move ballistically: they neither attract nor collide with each other, nor with the surviving core of a partial disruption (frozen-in approximation)',
  tidalAcc: 'Difference in the primary’s pull across the body’s radius',
  bulge: 'Height of the equilibrium tide raised by the primary, for a fluid body (estimate)',
  lock: 'Time for tides to slow the rotation to synchronous (Gladman et al. 1996; assumed Q = 100, k₂ = 0.3). An order-of-magnitude estimate',
  L1: 'Lagrange points: where a small body could stay at rest relative to the pair (circular restricted three-body problem)',
  L45: 'L4 and L5 are stable only if the primary is more than 24.96 times heavier (Routh criterion)',
  rate: 'How fast this body’s clock runs compared with a distant observer’s (gravitational and velocity time dilation)',
  beta: 'Speed as a fraction of the speed of light',
};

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
        if (TOOLTIPS[key]) r.el.title = TOOLTIPS[key];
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
        ...(b.isBlackHole || b.isWormhole
          ? []
          : ([
              ['g', 'Surface gravity GM/r²'],
              ['vesc', 'Escape velocity √(2GM/r)'],
            ] as [string, string][])),
        ...(b.type === 'star'
          ? ([
              ['lum', 'Luminosity (main sequence)'],
              ['teff', 'Effective temperature'],
            ] as [string, string][])
          : b.isBlackHole || b.isWormhole
            ? []
            : ([
                ['albedo', 'Bond albedo'],
                ['flux', 'Starlight received'],
                ['teq', 'Equilibrium temperature'],
              ] as [string, string][])),
        ['phi', 'Gravitational potential Φ'],
      ]),
      ...(b.isBlackHole || b.isWormhole
        ? []
        : [
            section('Rotation', [
              ['rot', 'Rotation period'],
              ['omega', 'Angular velocity |ω|'],
              ['tilt', 'Axial tilt (to orbit normal)'],
              ['breakup', 'Spin / break-up rate'],
            ]),
          ]),
      section('Orbit', [
        ['primary', 'Orbits'],
        ['class', 'Trajectory'],
        ['approx', 'Two-body accuracy'],
        ['a', 'Semi-major axis a'],
        ['e', 'Eccentricity e'],
        ['i', 'Inclination i'],
        ['raan', 'Ascending node Ω'],
        ['argp', 'Arg. of periapsis ω'],
        ['M', 'Mean anomaly M (ν)'],
        ['peri', 'Periapsis / apoapsis'],
        ['period', 'Orbital period'],
        ['energy', 'Specific orbital energy'],
      ]),
      ...(b.isBlackHole || b.isWormhole
        ? []
        : [
            section('Tides', [
              ['roche', 'Roche limit fluid / rigid'],
              ['rocheRatio', 'Distance / fluid Roche limit'],
              ['disrupt', 'Tidal radius r_t = R(M/m)^⅓'],
              ['tbeta', 'Penetration β = r_t / periapsis'],
              ['stream', 'Tidal debris'],
              ['tidalAcc', 'Tidal acceleration 2GMR/d³'],
              ['bulge', 'Tidal bulge (fluid, h₂ = 5/2)'],
              ['lock', 'Tidal locking time'],
            ]),
          ]),
      section('Lagrange points (with primary)', [
        ['L1', 'L1 / L2 from this body'],
        ['L3', 'L3 from primary'],
        ['L45', 'L4 / L5 (Trojan points)'],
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
      h('p', { class: 'hint' }, 'Orbit: osculating two-body elements relative to the primary (the innermost body whose Hill sphere contains this one), with μ = G(M + m), angles from the XY plane and +X. With other bodies around they are approximate: “two-body accuracy” is the other bodies’ tidal pull relative to the primary’s. Tides are analytic estimates except tidal disruption, which is simulated (bodies are otherwise rigid spheres, not deformed); the locking time assumes Q = ' + LOCKING_Q + ', k₂ = ' + LOCKING_K2 + '. Lagrange points: circular restricted three-body approximation at the current separation.'),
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
    t('stream', b.remnant ? 'the surviving core of a partial tidal disruption' : b.stream ? 'a parcel of a tidally disrupted body (ballistic)' : 'no');
    t('mass', `${formatNumber(b.mass, 5)} kg`);
    t('volume', `${formatNumber(b.volume, 5)} m³`);
    t('density', `${formatNumber(b.density, 5)} kg/m³`);
    t('radius', `${formatNumber(b.radius, 5)} m`);
    t('g', `${formatNumber(b.surfaceGravity, 5)} m/s²`);
    t('vesc', `${formatNumber(b.escapeVelocity, 5)} m/s`);
    t('lum', `${formatNumber(b.luminosity, 4)} W (${formatNumber(b.luminosity / SUN_LUMINOSITY, 4)} L☉)${b.remnant ? ' · a stripped core is out of equilibrium: rough guess' : ''}`);
    t('teff', `${formatNumber(b.effectiveTemperature, 4)} K`);
    t('albedo', formatNumber(b.albedo, 3));
    const an = ctx.analysis ?? null;
    t('flux', an && an.incidentFlux > 0 ? `${formatNumber(an.incidentFlux, 4)} W/m²` : 'no stars');
    t('teq', an && an.equilibriumTemperature > 0 ? `${formatNumber(an.equilibriumTemperature, 4)} K (${formatNumber(an.equilibriumTemperature - 273.15, 3)} °C)` : '—');
    t('phi', an ? `${formatNumber(an.potential, 5)} J/kg` : '—');
    const w = Math.hypot(b.angularVelocity.x, b.angularVelocity.y, b.angularVelocity.z);
    t('rot', w > 0 ? `${formatNumber(b.rotationPeriod / 3600, 5)} h` : 'not rotating');
    t('omega', `${formatNumber(w, 4)} rad/s`);
    const orb = an?.orbit ?? null;
    const normal = orb ? orb.orbit.h : { x: 0, y: 0, z: 1 };
    t('tilt', w > 0 ? `${formatNumber((axialTilt(b.angularVelocity, normal) * 180) / Math.PI, 4)}°${orb ? '' : ' (to +Z)'}` : '—');
    if (!b.isBlackHole && !b.isWormhole) {
      const wb = breakupAngularVelocity(b.mass, b.radius);
      t('breakup', `${formatNumber(w / wb, 3)}${w > wb ? ' ⚠ faster than break-up: a real body would shed mass' : ''}`);
    }
    const deg = (x: number) => `${formatNumber((x * 180) / Math.PI, 5)}°`;
    if (an?.primary && orb) {
      const o = orb.orbit;
      t('primary', an.primary.name);
      t('class', `${CONIC_LABELS[orb.conic]} · ${STATUS_LABELS[orb.status]}`);
      t('approx', orb.perturbation < 1e-3 ? `good (perturbation ${formatNumber(orb.perturbation * 100, 2)} %)` : orb.perturbation < 0.1 ? `approximate (perturbation ${formatNumber(orb.perturbation * 100, 3)} %)` : `poor: strongly perturbed (${formatNumber(orb.perturbation * 100, 3)} %)`);
      t('a', Number.isFinite(o.a) ? `${formatNumber(o.a, 6)} m` : '∞ (parabolic)');
      t('e', formatNumber(o.e, 6));
      t('i', `${deg(o.i)}${o.i > Math.PI / 2 ? ' (retrograde)' : ''}`);
      t('raan', deg(o.raan));
      t('argp', deg(o.argp));
      t('M', `${o.e < 1 ? deg(o.meanAnomaly) : formatNumber(o.meanAnomaly, 4)} (${deg(o.trueAnomaly)})`);
      t('peri', `${formatNumber(o.q, 5)} m / ${Number.isFinite(o.Q) ? `${formatNumber(o.Q, 5)} m` : '∞'}`);
      t('period', Number.isFinite(o.period) ? `${formatNumber(o.period, 5)} s (${formatNumber(o.period / 86400, 4)} d)` : '— (unbound)');
      t('energy', `${formatNumber(o.energy, 5)} J/kg`);
      const P = an.primary;
      const roche = rocheLimit(P.radius, P.density, b.density);
      t('roche', `${formatNumber(roche.fluid, 4)} / ${formatNumber(roche.rigid, 4)} m`);
      t('rocheRatio', `${formatNumber(o.r / roche.fluid, 4)}${o.r < roche.fluid ? ' ⚠ inside: a fluid body would slowly lose mass here' : ''}`);
      const rt = tidalRadius(b.radius, b.mass, P.mass);
      const w4 = structureWeight(b);
      const model = w4 <= 0 ? 'γ = 5/3' : w4 >= 1 ? 'γ = 4/3' : 'γ between 5/3 and 4/3';
      t('disrupt', !canBeDisrupted(b) ? (b.stream ? '— (debris)' : '— (held together by material strength)') : rt <= P.radius ? '— (inside the primary or its horizon)' : `${formatNumber(rt, 4)} m (now ${formatNumber(o.r / rt, 3)} r_t)`);
      if (!canBeDisrupted(b) || rt <= P.radius) t('tbeta', '—');
      else {
        const beta = o.q > 0 ? rt / o.q : Infinity;
        const f = strippedFraction(b, beta);
        const outcome = o.q <= b.radius + P.radius ? 'collision course' : f >= 1 ? 'complete disruption at periapsis' : f > 0 ? `partial disruption: ~${formatNumber(100 * f, 3)} % stripped` : `safe (stripping from β ${formatNumber(betaMinOf(b), 2)}, complete from ${formatNumber(betaFullOf(b), 3)})`;
        t('tbeta', `${formatNumber(beta, 3)} — ${outcome} [${model}]${ctx.tidalDisruption ? '' : ' (off in Settings)'}`);
      }
      t('tidalAcc', `${formatNumber(tidalAcceleration(P.mass, b.radius, o.r), 4)} m/s²`);
      t('bulge', `${formatNumber(tidalBulgeHeight(P.mass, b.mass, b.radius, o.r), 4)} m`);
      const lockT = Number.isFinite(o.a) && o.a > 0 ? tidalLockingTime(w, o.a, b.mass, b.radius, P.mass) : Infinity;
      t('lock', isSynchronous(b.rotationPeriod, o.period) ? 'synchronous (tidally locked)' : w === 0 ? '— (not rotating)' : Number.isFinite(lockT) ? `~${formatNumber(lockT / 3.15576e7, 2)} yr` : '— (unbound)');
      const L = an.lagrange!;
      const dist = (p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number }) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
      t('L1', `${formatNumber(dist(L.points[0], b.position), 4)} / ${formatNumber(dist(L.points[1], b.position), 4)} m`);
      t('L3', `${formatNumber(dist(L.points[2], P.position), 4)} m`);
      t('L45', `60° ahead / behind, ${L.trojanStable ? 'stable' : 'unstable (m₂/m₁ too large)'}`);
    } else {
      t('primary', 'nothing: the dominant body here');
      for (const k of ['class', 'approx', 'a', 'e', 'i', 'raan', 'argp', 'M', 'peri', 'period', 'energy', 'roche', 'rocheRatio', 'disrupt', 'tbeta', 'tidalAcc', 'bulge', 'lock', 'L1', 'L3', 'L45']) t(k, '—');
    }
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
    const rot = rotationField(b.angularVelocity);
    const albedo = numberField('Bond albedo', '0–1', b.albedo);
    const surface = h('div', {}, rot.el, albedo.el);
    const syncSurface = () => (surface.hidden = type.value === 'blackhole' || type.value === 'wormhole');
    type.addEventListener('change', syncSurface);
    syncSurface();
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
      else {
        const w = rot.value();
        if (!w) return (error.textContent = 'Rotation period and axis angles must be numbers.');
        const al = albedo.value();
        if (!(al >= 0 && al <= 1)) return (error.textContent = 'Albedo must be between 0 and 1.');
        patch.angularVelocity = w;
        patch.albedo = al;
      }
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
      surface,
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
