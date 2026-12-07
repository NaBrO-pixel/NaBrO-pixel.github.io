import { COLLISION_OUTCOME_LABELS } from './physics/CollisionOutcomes';
import * as THREE from 'three';
import { createId } from './objects/BodyFactory';
import type { BodyDefinition } from './objects/CelestialBody';
import { COLLISION_MODE_LABELS } from './physics/CollisionSystem';
import { Simulation } from './physics/Simulation';
import { computeStatistics } from './physics/Statistics';
import { INTEGRATOR_SHORT_LABELS } from './physics/Integrator';
import { analyseBody, potentialAtPoint, type BodyAnalysis } from './physics/Analysis';
import { TrajectoryPredictor } from './physics/TrajectoryPredictor';
import { OrbitOverlay, PotentialSurface } from './rendering/OrbitOverlay';
import { CollisionLogPanel } from './ui/CollisionLogPanel';
import { BodyRenderer } from './rendering/BodyRenderer';
import type { ViewPreset } from './rendering/CameraController';
import { PlacementController } from './rendering/PlacementController';
import { SceneManager } from './rendering/SceneManager';
import type { Lens } from './rendering/LensingPass';
import { C_LIGHT, G, SUN_MASS, YEAR } from './physics/constants';
import { TrajectoryRenderer } from './rendering/TrajectoryRenderer';
import { VectorRenderer, VECTOR_COLORS } from './rendering/VectorRenderer';
import { DEFAULT_SETTINGS, type Settings } from './settings';
import { EXAMPLES } from './storage/examples';
import { SaveManager, ValidationError, type SaveData } from './storage/SaveManager';
import { restoreSimulation, snapshotSimulation } from './storage/serialize';
import { CreationPanel } from './ui/CreationPanel';
import { openHelpDialog, openSettingsDialog } from './ui/dialogs';
import { h, setText } from './ui/dom';
import { formatNumber } from './ui/format';
import { confirmDialog, showDialog, toast } from './ui/Modal';
import { ObjectPanel } from './ui/ObjectPanel';
import { PropertiesPanel } from './ui/PropertiesPanel';
import { StatisticsPanel } from './ui/StatisticsPanel';
import { GW_OBSERVER_DISTANCE, GravitationalWavePanel } from './ui/GravitationalWavePanel';
import { GravitationalWaveRenderer } from './rendering/GravitationalWaveRenderer';
import { Toolbar } from './ui/Toolbar';
import { TopBar, type MenuItem } from './ui/TopBar';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** Application controller: wires the physics simulation, renderers, UI and storage together. */
export class App {
  readonly sim = new Simulation();
  settings: Settings = { ...DEFAULT_SETTINGS };
  private scene: SceneManager;
  private bodyRenderer: BodyRenderer;
  private trails: TrajectoryRenderer;
  private vectors: VectorRenderer;
  private placement: PlacementController;
  private toolbar: Toolbar;
  private objectPanel: ObjectPanel;
  private props: PropertiesPanel;
  private creation: CreationPanel;
  private stats: StatisticsPanel;
  private saves = new SaveManager();
  private selectedId: string | null = null;
  private followId: string | null = null;
  private lagUntil = 0;
  private lastFrame = performance.now();
  private uiAccum = 0;
  private statsAccum = 0;
  private autosaveAccum = 0;
  private changed = false;
  private hud: { grid: HTMLElement; legend: HTMLElement; follow: HTMLElement; mode: HTMLElement };
  private emptyHint: HTMLElement;
  private projBtn: HTMLButtonElement;
  private navSelect!: HTMLSelectElement;
  private navPrev!: HTMLButtonElement;
  private navNext!: HTMLButtonElement;
  private navSig = '';
  private lastTeleportToast = 0;
  /** Tidal streams whose debris impacts have already been announced. */
  private streamToasted = new Set<string>();
  private gwPanel!: GravitationalWavePanel;
  private gwWaves!: GravitationalWaveRenderer;
  private selBar!: { root: HTMLElement; dot: HTMLElement; name: HTMLElement };
  private orbitOverlay: OrbitOverlay;
  private potential: PotentialSurface;
  private potentialAccum = 0;
  private potentialReadout!: HTMLElement;
  private predictor = new TrajectoryPredictor();
  private predictionSig = '';
  private predictionAge = 0;
  private collisionPanel!: CollisionLogPanel;
  /** Analysis of the selected body (orbit, Lagrange points…), refreshed with the panels. */
  private analysis: BodyAnalysis | null = null;

  constructor() {
    this.scene = new SceneManager($('viewport'), $('gizmo-anchor'));
    const s3 = this.scene.scene;
    // Visual aids (trails, vectors, placement guides, decorations) go in the overlay, drawn after the
    // gravitational-lensing pass: only bodies and the background stars are real light sources to bend.
    const aids = this.scene.overlay;
    this.trails = new TrajectoryRenderer(aids, this.settings.trailMaxPoints);
    this.bodyRenderer = new BodyRenderer(s3, aids);
    this.vectors = new VectorRenderer(aids);
    this.placement = new PlacementController(aids);
    this.orbitOverlay = new OrbitOverlay(aids);
    this.potential = new PotentialSurface(aids);

    this.sim.onMerge = (e) => {
      const [a, b] = e.removed;
      for (const r of e.removed) this.trails.remove(r.id);
      if (this.selectedId === a.id || this.selectedId === b.id) this.selectedId = e.created.id;
      if (this.followId === a.id || this.followId === b.id) this.followId = e.created.id;
      if (a.stream !== undefined || b.stream !== undefined) {
        // tidal debris falling onto a body: one toast per stream, not one per parcel
        const key = a.stream ?? b.stream!;
        if (!this.streamToasted.has(key)) {
          this.streamToasted.add(key);
          toast(`Tidal debris is falling onto ${(a.stream !== undefined ? b : a).name}.`, 'info', 3000);
        }
        this.stats.resetReference();
        this.changed = true;
        return;
      }
      const chi = e.created.spinMagnitude;
      const lost = e.radiatedMass
        ? `; ${formatNumber(e.radiatedMass / SUN_MASS, 3)} M☉ radiated as gravitational waves, remnant spin χ = ${formatNumber(chi, 3)}`
        : e.created.isBlackHole && chi > 0.001 ? `; spin χ = ${formatNumber(chi, 3)}` : '';
      // planetary impacts: the outcome came from the impact scaling laws
      const as = e.assessment;
      const predicted = as && as.model === 'leinhardt-stewart-2012'
        ? ` Impact at ${formatNumber(as.impactSpeed / 1000, 3)} km/s (${formatNumber(as.impactSpeed / as.escapeSpeed, 2)} × escape speed).`
        : '';
      toast(`${a.name} and ${b.name} merged (mass ${formatNumber(e.created.mass, 4)} kg${lost}).${predicted}`, 'info', lost ? 7000 : 3500);
      this.stats.resetReference();
      this.changed = true;
    };
    this.sim.onFragment = (e) => {
      for (const r of e.removed) {
        this.trails.remove(r.id);
        if (this.selectedId === r.id) this.selectedId = e.target.id;
        if (this.followId === r.id) this.followId = e.target.id;
      }
      const as = e.assessment;
      const total = e.targetMass + e.projectileMass;
      const pct = (m: number) => formatNumber((100 * m) / total, 3);
      const speed = `${formatNumber(as.impactSpeed / 1000, 3)} km/s (${formatNumber(as.impactSpeed / as.escapeSpeed, 2)} × escape speed), b = ${formatNumber(as.impactParameter, 2)}`;
      const debris = e.fragments.length > 0 ? `; ${e.fragments.length} debris fragments carry ${pct(e.fragmentMass)} % of the mass` : '';
      const what = e.graze
        ? `${e.projectile.name} grazed ${e.target.name} at ${speed}, too slowly to escape: they will fall back together and merge`
        : as.outcome === 'hit-and-run'
        ? `${e.projectile.name} grazed ${e.target.name} (hit-and-run at ${speed}) and survived with ${formatNumber((100 * e.projectile.mass) / e.projectileMass, 3)} % of its mass`
        : `${e.target.name} and ${e.projectile.name}: ${COLLISION_OUTCOME_LABELS[as.outcome]} at ${speed}; the remnant of ${e.target.name} keeps ${pct(e.target.mass)} % of the mass`;
      toast(`${what}${debris}.`, 'info', e.graze ? 4000 : 7000);
      this.stats.resetReference();
      this.changed = true;
    };
    this.sim.onTidalDisruption = (e) => {
      if (!e.remnant) {
        this.trails.remove(e.body.id);
        const mid = e.parcels[Math.floor(e.parcels.length / 2)];
        if (this.selectedId === e.body.id) this.selectedId = mid.id;
        if (this.followId === e.body.id) this.followId = mid.id;
      }
      const bound = e.boundFraction;
      const who = e.perturber.name;
      const fate = bound > 0.99 ? `all the debris stays bound to ${who}` : bound < 0.01 ? `none of the debris is bound to ${who}` : `${formatNumber(100 * bound, 3)} % of the debris is bound to ${who}, the rest escapes`;
      const what = e.remnant
        ? `${e.body.name} was partly torn apart by the tides of ${who} (β = ${formatNumber(e.beta, 3)}): it lost ${formatNumber(100 * e.fraction, 3)} % of its mass and its core survives`
        : `${e.body.name} was torn apart by the tides of ${who} (β = ${formatNumber(e.beta, 3)})`;
      const flare = Number.isFinite(e.fallbackTime) && e.fallbackTime > 0
        ? ` The first debris falls back after ~${formatNumber(e.fallbackTime / 86400, 3)} days; fallback then peaks at ~${formatNumber(e.peakFallbackRate * YEAR / SUN_MASS, 3)} M☉/yr${e.eddingtonRatio !== null ? ` (${formatNumber(e.eddingtonRatio, 3)} × Eddington)` : ''} and fades as t^−5/3 (estimates).`
        : '';
      toast(`${what}; ${fate}.${flare}`, 'info', 9000);
      this.changed = true;
    };
    this.sim.onTeleport = (e) => {
      // the jump is not a path through space: start a fresh trail at the exit
      this.trails.clear(e.body.id);
      this.stats.resetReference();
      this.changed = true;
      const now = performance.now();
      if (now - this.lastTeleportToast > 1500) {
        this.lastTeleportToast = now;
        toast(`${e.body.name} went through ${e.from.name} and came out of ${e.to.name}.`, 'info', 2500);
      }
    };
    this.sim.onInstability = () => {
      toast('Numerical instability detected (non-finite values). The last step was undone and the simulation paused. Reduce the timestep or add softening in Settings.', 'error', 9000);
    };

    this.toolbar = new Toolbar($('toolbar'), {
      create: () => this.openCreation(),
      play: () => this.play(),
      pause: () => this.pause(),
      step: () => this.step(),
      reset: () => this.reset(),
      clear: () => void this.clearAll(),
      setSpeed: (m) => {
        this.settings.speedMultiplier = m;
        this.changed = true;
      },
    });
    this.objectPanel = new ObjectPanel($('left-content'), {
      create: () => this.openCreation(),
      select: (id) => {
        if (window.matchMedia('(max-width: 820px)').matches) document.body.classList.add('left-collapsed');
        this.select(id);
      },
      focus: (id) => {
        if (window.matchMedia('(max-width: 820px)').matches) document.body.classList.add('left-collapsed');
        this.focusBody(id);
      },
      toggleTrail: (id) => this.toggleTrail(id),
    });
    this.props = new PropertiesPanel($('right-content'), {
      apply: (id, patch, opts) => {
        this.pause();
        try {
          this.sim.updateBody(id, patch, opts.updateInitial);
        } catch (e) {
          return (e as Error).message;
        }
        if (opts.resetTrail) this.trails.clear(id);
        this.stats.resetReference();
        this.changed = true;
        toast('Changes applied.', 'success', 1800);
        return null;
      },
      beginEdit: () => {
        if (this.sim.running) {
          this.pause();
          toast('Simulation paused for editing.', 'info', 2000);
        }
      },
      focus: (id) => this.focusBody(id),
      toggleFollow: (id) => {
        this.followId = this.followId === id ? null : id;
        if (this.followId) this.focusBody(id);
      },
      duplicate: (id) => this.duplicate(id),
      remove: (id) => void this.deleteBody(id),
      toggleTrail: (id) => this.toggleTrail(id),
      clearTrail: (id) => this.trails.clear(id),
      close: () => {
        this.select(null);
        if (this.isMobile()) document.body.classList.add('right-collapsed');
      },
      // On phones the drawer covers the view: after Apply/Cancel go back to the simulation
      // (the selection bar stays, so Edit/Details are one tap away).
      editDone: () => {
        if (this.isMobile()) document.body.classList.add('right-collapsed');
      },
    });
    for (const side of ['left', 'right'] as const) {
      const close = h('button', { class: 'drawer-close', type: 'button', 'aria-label': `Close ${side === 'left' ? 'bodies' : 'properties'} panel`, onclick: () => document.body.classList.add(`${side}-collapsed`) }, '✕  Close');
      $(`${side}-panel`).prepend(close);
    }
    this.creation = new CreationPanel($('creation-panel'), {
      create: (def, partner) => this.createBody(def, partner),
      cancel: () => undefined,
      setPicking: (active, plane, offset) => {
        this.placement.picking = active;
        this.placement.plane = plane;
        this.placement.offset = offset;
        this.placement.setHover(null);
        document.body.classList.toggle('picking', active);
      },
      preview: (pos, radius, color) => this.placement.setPreview(pos, radius, color),
      bodies: () => this.sim.bodies,
    });
    this.stats = new StatisticsPanel($('stats-panel'));
    this.gwPanel = new GravitationalWavePanel($('gw-panel'), () => this.setSetting('showGwPanel', false));
    this.gwWaves = new GravitationalWaveRenderer(this.scene.overlay);
    this.stats.onClose = () => this.setSetting('showStats', false);
    this.collisionPanel = new CollisionLogPanel($('collision-panel'), () => this.setSetting('showCollisionLog', false));
    this.potentialReadout = h('div', { class: 'potential-readout mono', hidden: true });
    document.body.append(this.potentialReadout);

    new TopBar(
      $('topbar'),
      [
        { label: 'File', items: () => this.fileMenu() },
        { label: 'View', items: () => this.viewMenu() },
        { label: 'Settings', items: () => [], direct: () => void this.openSettings() },
        { label: 'Help', items: () => [], direct: () => openHelpDialog() },
      ],
      [
        { label: 'Bodies panel', icon: 'list', onClick: () => this.togglePanel('left') },
        { label: 'Properties panel', icon: 'info', onClick: () => this.togglePanel('right') },
        { label: 'Statistics', icon: 'stats', onClick: () => this.setSetting('showStats', !this.settings.showStats) },
      ],
    );

    // Collapse handles
    $('left-collapse').addEventListener('click', () => this.togglePanel('left'));
    $('right-collapse').addEventListener('click', () => this.togglePanel('right'));
    if (window.matchMedia('(max-width: 820px)').matches) {
      document.body.classList.add('left-collapsed', 'right-collapsed');
    }

    // Camera buttons
    const camBtns = $('camera-buttons');
    const cb = (label: string, title: string, on: () => void) => h('button', { class: 'cam-btn', type: 'button', title, 'aria-label': title, onclick: on }, label);
    this.projBtn = cb('Persp', 'Toggle perspective / orthographic projection', () => this.toggleProjection());
    camBtns.append(
      cb('Reset', 'Reset view (frame all bodies)', () => this.setView('reset')),
      cb('Top', 'Top view (look down −Z onto the XY plane)', () => this.setView('top')),
      cb('Front', 'Front view (look along +Y onto the XZ plane)', () => this.setView('front')),
      cb('Side', 'Side view (look along −X onto the YZ plane)', () => this.setView('side')),
      this.projBtn,
      h('span', { class: 'cam-sep', 'aria-hidden': 'true' }),
      cb('−', 'Zoom out', () => this.scene.camera.zoomBy(1.6)),
      cb('+', 'Zoom in', () => this.scene.camera.zoomBy(1 / 1.6)),
    );
    this.buildBodyNav();
    this.buildSelectionBar();

    this.hud = { grid: $('hud-grid'), legend: $('hud-legend'), follow: $('hud-follow'), mode: $('hud-mode') };
    this.emptyHint = $('empty-hint');
    this.hud.follow.querySelector('button')!.addEventListener('click', () => {
      this.followId = null;
    });
    $('empty-create').addEventListener('click', () => this.openCreation());

    this.scene.camera.onUserInteract = () => undefined;
    this.bindPointer();
    this.bindKeyboard();
    this.applySettings(this.settings);
    this.offerRecovery();
    window.addEventListener('pagehide', () => this.autosave());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.autosave();
    });
    requestAnimationFrame(this.frame);
  }

  // ---------------------------------------------------------------- controls

  play(): void {
    if (this.props.isEditing) this.props.cancelEdit();
    if (this.sim.bodies.length === 0) toast('The universe is empty — create a body first.', 'warning', 2500);
    this.sim.ensureAccelerations();
    this.sim.running = true;
    this.lastFrame = performance.now();
  }

  pause(): void {
    this.sim.running = false;
    this.sim.accumulator = 0;
    for (const b of this.sim.bodies) b.prevPosition = { ...b.position };
  }

  step(): void {
    if (this.props.isEditing) this.props.cancelEdit();
    this.pause();
    if (this.sim.step()) this.afterStep();
    for (const b of this.sim.bodies) b.prevPosition = { ...b.position };
    this.changed = true;
  }

  reset(): void {
    if (this.props.isEditing) this.props.cancelEdit();
    this.sim.reset();
    this.trails.removeAll();
    if (this.selectedId && !this.sim.getBody(this.selectedId)) this.selectedId = null;
    if (this.followId && !this.sim.getBody(this.followId)) this.followId = null;
    this.stats.resetReference();
    this.changed = true;
    toast('Reset to initial conditions (t = 0).', 'info', 1800);
  }

  async clearAll(): Promise<void> {
    if (this.sim.bodies.length > 0 && !(await confirmDialog('Clear simulation', `Remove all ${this.sim.bodies.length} bodies and their trajectories? This cannot be undone (unless you saved).`, 'Clear', true))) return;
    this.sim.clear();
    this.trails.removeAll();
    this.select(null);
    this.followId = null;
    this.stats.resetReference();
    this.changed = true;
  }

  // ---------------------------------------------------------------- bodies

  private openCreation(): void {
    if (this.creation.isOpen) return;
    if (window.matchMedia('(max-width: 820px)').matches) document.body.classList.add('left-collapsed', 'right-collapsed');
    this.creation.open();
  }

  private createBody(def: BodyDefinition, partner?: BodyDefinition): void {
    this.sim.addBody(def);
    if (partner) this.sim.addBody(partner);
    this.sim.markDirty();
    this.sim.ensureAccelerations();
    this.select(def.id);
    this.stats.resetReference();
    this.changed = true;
    toast(partner ? `Created wormhole mouths ${def.name} and ${partner.name}.` : `Created ${def.name}.`, 'success', 2200);
    // If the new body is far outside the view, offer to frame it.
    const p = new THREE.Vector3(def.position.x, def.position.y, def.position.z);
    const cam = this.scene.camera;
    if (p.distanceTo(cam.target) > cam.distance * 3) this.frameAll(true);
  }

  private select(id: string | null): void {
    this.selectedId = id;
    if (id && document.body.classList.contains('right-collapsed') && !window.matchMedia('(max-width: 820px)').matches) {
      document.body.classList.remove('right-collapsed');
    }
    this.refreshPanels(true);
  }

  private focusBody(id: string): void {
    const b = this.sim.getBody(id);
    if (!b) return;
    this.selectedId = id;
    this.followId = id;
    const getPos = () => this.bodyRenderer.renderState.get(id)?.position.clone() ?? new THREE.Vector3(b.position.x, b.position.y, b.position.z);
    // Frame the body by its true size (not its enlarged minimum-pixel marker), so "go to" really
    // brings it close: the body fills roughly a fifth of the view height.
    this.scene.camera.focus(getPos, Math.max(b.radius * (b.isBlackHole ? 45 : 12), 1));
    this.refreshPanels(true);
  }

  private toggleTrail(id: string): void {
    const b = this.sim.getBody(id);
    if (!b) return;
    b.trailVisible = !b.trailVisible;
    const d = this.sim.initialConfig.find((x) => x.id === id);
    if (d) d.trailVisible = b.trailVisible;
    this.changed = true;
    this.refreshPanels(true);
  }

  private duplicate(id: string): void {
    const b = this.sim.getBody(id);
    if (!b) return;
    if (b.isWormhole) {
      toast('Wormhole mouths come in linked pairs and cannot be duplicated. Create a new wormhole instead.', 'warning', 4000);
      return;
    }
    this.pause();
    const off = Math.max(b.radius * 6, this.scene.camera.distance * 0.05);
    const copy = this.sim.duplicateBody(id, createId(), { x: off, y: 0, z: 0 });
    if (copy) {
      this.sim.ensureAccelerations();
      this.select(copy.id);
      this.stats.resetReference();
      this.changed = true;
      toast(`Duplicated as ${copy.name} (offset ${formatNumber(off, 3)} m along +X). Edit it to change its position.`, 'success', 3500);
    }
  }

  private async deleteBody(id: string): Promise<void> {
    const b = this.sim.getBody(id);
    if (!b) return;
    const partner = b.isWormhole && b.linkId ? this.sim.getBody(b.linkId) : undefined;
    const what = partner ? `${b.name} and its other mouth ${partner.name}` : b.name;
    if (!(await confirmDialog('Delete body', `Delete ${what}? It is also removed from the initial configuration.`, 'Delete', true))) return;
    for (const rid of partner ? [id, partner.id] : [id]) {
      this.sim.removeBody(rid);
      this.trails.remove(rid);
      if (this.selectedId === rid) this.select(null);
      if (this.followId === rid) this.followId = null;
    }
    this.stats.resetReference();
    this.changed = true;
  }

  // ---------------------------------------------------------------- gravitational waves

  /** Work done after every physics step: trail sampling and the gravitational-wave recorder. */
  private afterStep(): void {
    const sim = this.sim;
    this.trails.sample(sim.bodies);
    if (!sim.params.gravitationalWaves) return;
    // Record while something radiates; afterwards the chart keeps the last chirp and ringdown on screen.
    const src = sim.gwSource && sim.bodies.includes(sim.gwSource.a) && sim.bodies.includes(sim.gwSource.b) ? sim.gwSource : null;
    const ringing = sim.ringingDown;
    if (!src && !ringing) return;
    const h = sim.strainOnZ(GW_OBSERVER_DISTANCE);
    this.gwPanel.record(sim.time, h.plus, src ? src.period / 2 : 1 / sim.gwRingdown!.frequency, sim.params.dt);
  }

  /** The strongest radiating pair, in render coordinates, for the ripple display. */
  private waveSource() {
    const src = this.sim.gwSource;
    if (!src || !this.sim.bodies.includes(src.a) || !this.sim.bodies.includes(src.b)) return null;
    const pa = this.bodyRenderer.renderState.get(src.a.id)?.position;
    const pb = this.bodyRenderer.renderState.get(src.b.id)?.position;
    if (!pa || !pb) return null;
    const M = src.a.mass + src.b.mass;
    const center = pa.clone().multiplyScalar(src.a.mass / M).add(pb.clone().multiplyScalar(src.b.mass / M));
    const r = new THREE.Vector3(src.b.position.x - src.a.position.x, src.b.position.y - src.a.position.y, src.b.position.z - src.a.position.z);
    const v = new THREE.Vector3(src.b.velocity.x - src.a.velocity.x, src.b.velocity.y - src.a.velocity.y, src.b.velocity.z - src.a.velocity.z);
    return { center, normal: r.cross(v), period: src.period, separation: src.separation };
  }

  // ---------------------------------------------------------------- go-to navigation

  private isMobile(): boolean {
    return window.matchMedia('(max-width: 820px)').matches;
  }

  private buildBodyNav(): void {
    const nav = $('body-nav');
    this.navPrev = h('button', { class: 'cam-btn', type: 'button', title: 'Go to previous body ([)', 'aria-label': 'Go to previous body', onclick: () => this.goToAdjacent(-1) }, '◀');
    this.navNext = h('button', { class: 'cam-btn', type: 'button', title: 'Go to next body (])', 'aria-label': 'Go to next body', onclick: () => this.goToAdjacent(1) }, '▶');
    this.navSelect = h('select', { class: 'nav-select', 'aria-label': 'Go to body', title: 'Go to a body (keys 1–9)' });
    this.navSelect.addEventListener('change', () => {
      const id = this.navSelect.value;
      // Always return to the placeholder so choosing the same body again still fires 'change'.
      this.navSelect.value = '';
      if (id) this.focusBody(id);
    });
    nav.append(this.navPrev, this.navSelect, this.navNext);
    this.refreshBodyNav();
  }

  private refreshBodyNav(): void {
    const bodies = this.sim.bodies;
    const followed = this.followId ? this.sim.getBody(this.followId) : undefined;
    const sig = `${followed?.name ?? ''}|${bodies.map((b) => `${b.id}:${b.name}`).join(',')}`;
    if (sig === this.navSig) return;
    this.navSig = sig;
    const head = bodies.length === 0 ? 'No bodies yet' : followed ? `At: ${followed.name} — go to…` : 'Go to body…';
    const opts: HTMLOptionElement[] = [h('option', { value: '' }, head)];
    bodies.forEach((b, i) => opts.push(h('option', { value: b.id }, `${i + 1}. ${b.name}`)));
    this.navSelect.replaceChildren(...opts);
    this.navSelect.value = '';
    const none = bodies.length === 0;
    this.navSelect.disabled = none;
    this.navPrev.disabled = none;
    this.navNext.disabled = none;
  }

  /** Focuses the previous/next body in list order (wraps around). */
  private goToAdjacent(dir: 1 | -1): void {
    const bodies = this.sim.bodies;
    if (bodies.length === 0) return;
    const cur = this.followId ?? this.selectedId;
    const i = cur ? bodies.findIndex((b) => b.id === cur) : -1;
    const next = i < 0 ? (dir > 0 ? 0 : bodies.length - 1) : (i + dir + bodies.length) % bodies.length;
    this.focusBody(bodies[next].id);
  }

  private buildSelectionBar(): void {
    const root = $('selection-bar');
    const dot = h('span', { class: 'color-dot' });
    const name = h('span', { class: 'sel-name' });
    const btn = (label: string, title: string, on: () => void, cls = '') => h('button', { class: `btn btn-small ${cls}`, type: 'button', title, onclick: on }, label);
    root.append(
      dot,
      name,
      btn('Go to', 'Focus and follow this body', () => this.selectedId && this.focusBody(this.selectedId)),
      btn('Edit', 'Edit this body’s properties', () => this.openProperties(true), 'btn-primary'),
      btn('Details', 'Show all properties', () => this.openProperties(false)),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Deselect', title: 'Deselect', onclick: () => this.select(null) }, '✕'),
    );
    this.selBar = { root, dot, name };
  }

  /** Opens the properties panel for the selected body, optionally straight into the edit form. */
  private openProperties(edit: boolean): void {
    if (!this.selectedId) return;
    document.body.classList.remove('right-collapsed');
    if (this.isMobile()) document.body.classList.add('left-collapsed');
    this.refreshPanels(true);
    if (edit) this.props.startEdit();
  }

  private updateSelectionBar(): void {
    const b = this.selectedId ? this.sim.getBody(this.selectedId) : undefined;
    const show = !!b && document.body.classList.contains('right-collapsed') && !this.creation.isOpen;
    this.selBar.root.hidden = !show;
    if (b && show) {
      this.selBar.dot.style.background = b.color;
      setText(this.selBar.name, b.name);
    }
  }

  // ---------------------------------------------------------------- camera

  private frameAll(animate: boolean): void {
    const bodies = this.sim.bodies;
    if (bodies.length === 0) {
      this.scene.camera.setView('reset', 3e8, new THREE.Vector3(), animate);
      return;
    }
    // centre on the centre of mass, frame the full extent
    let m = 0;
    const c = new THREE.Vector3();
    for (const b of bodies) {
      c.x += b.mass * b.position.x;
      c.y += b.mass * b.position.y;
      c.z += b.mass * b.position.z;
      m += b.mass;
    }
    c.multiplyScalar(1 / m);
    const r = this.sim.boundingRadius(c);
    const maxR = Math.max(...bodies.map((b) => b.radius));
    this.followId = null;
    this.scene.camera.setView('reset', Math.max(r * 2.6, maxR * 10, 1), c, animate);
  }

  private setView(view: ViewPreset): void {
    if (view === 'reset') return this.frameAll(true);
    const cam = this.scene.camera;
    cam.setView(view, cam.distance, cam.target.clone(), true);
  }

  private toggleProjection(): void {
    const cam = this.scene.camera;
    cam.setProjection(!cam.isOrtho);
    setText(this.projBtn, cam.isOrtho ? 'Ortho' : 'Persp');
    this.projBtn.classList.toggle('active', cam.isOrtho);
  }

  private togglePanel(which: 'left' | 'right'): void {
    const cls = `${which}-collapsed`;
    const mobile = window.matchMedia('(max-width: 820px)').matches;
    const willOpen = document.body.classList.contains(cls);
    document.body.classList.toggle(cls);
    if (mobile && willOpen) document.body.classList.add(which === 'left' ? 'right-collapsed' : 'left-collapsed');
  }

  // ---------------------------------------------------------------- input

  private bindPointer(): void {
    const canvas = this.scene.renderer.domElement;
    let down: { x: number; y: number; t: number; type: string } | null = null;
    let pointers = 0;
    let multi = false;
    let lastTap = { t: 0, x: 0, y: 0 };
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      pointers++;
      if (pointers > 1) multi = true;
      down = { x: e.clientX, y: e.clientY, t: performance.now(), type: e.pointerType };
    });
    const up = (e: PointerEvent) => {
      pointers = Math.max(0, pointers - 1);
      const d = down;
      if (pointers === 0) {
        const wasMulti = multi;
        multi = false;
        down = null;
        if (!d || wasMulti || e.button > 0) return;
        const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y);
        if (moved > (d.type === 'touch' ? 12 : 5) || performance.now() - d.t > 500) return;
        this.onTap(e.clientX, e.clientY);
        if (e.pointerType !== 'mouse') {
          const now = performance.now();
          if (now - lastTap.t < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
            this.onDoubleTap(e.clientX, e.clientY);
            lastTap = { t: 0, x: 0, y: 0 };
          } else lastTap = { t: now, x: e.clientX, y: e.clientY };
        }
      }
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', () => {
      pointers = 0;
      multi = false;
      down = null;
    });
    canvas.addEventListener('dblclick', (e) => this.onDoubleTap(e.clientX, e.clientY));
    canvas.addEventListener('pointermove', (e) => {
      if (this.settings.showPotential && !this.placement.picking && e.pointerType === 'mouse') this.showPotentialAt(e.clientX, e.clientY);
      if (!this.placement.picking) return;
      const p = this.placement.intersect(this.scene.ndc(e.clientX, e.clientY), this.scene.camera);
      this.placement.setHover(p);
      this.creation.showHover(p);
    });
  }

  /** Readout of the gravitational potential where the pointer meets the potential surface's plane. */
  private showPotentialAt(x: number, y: number): void {
    const ray = this.scene.raycaster(x, y).ray;
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -this.potential.planeZ);
    const p = ray.intersectPlane(plane, new THREE.Vector3());
    const el = this.potentialReadout;
    if (!p || this.sim.bodies.length === 0) {
      el.hidden = true;
      return;
    }
    const phi = potentialAtPoint({ x: p.x, y: p.y, z: p.z }, this.sim.bodies, this.sim.params.G, this.sim.params.softening);
    el.hidden = false;
    el.textContent = `Φ = ${formatNumber(phi, 4)} J/kg   (x ${formatNumber(p.x, 3)}, y ${formatNumber(p.y, 3)} m)`;
    el.style.left = `${x + 14}px`;
    el.style.top = `${y + 14}px`;
  }

  private onTap(x: number, y: number): void {
    if (this.placement.picking) {
      const p = this.placement.intersect(this.scene.ndc(x, y), this.scene.camera);
      if (p) this.creation.setPickedPosition(p);
      else toast('That point is not on the plane — rotate the camera so the plane is visible.', 'warning');
      return;
    }
    const id = this.bodyRenderer.pick(this.scene.raycaster(x, y));
    if (this.props.isEditing && id !== this.selectedId) this.props.cancelEdit();
    this.select(id);
  }

  private onDoubleTap(x: number, y: number): void {
    if (this.placement.picking) return;
    const id = this.bodyRenderer.pick(this.scene.raycaster(x, y));
    if (id) this.focusBody(id);
  }

  private bindKeyboard(): void {
    document.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      if (document.querySelector('.dialog-backdrop')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^[1-9]$/.test(e.key)) {
        const b = this.sim.bodies[Number(e.key) - 1];
        if (b) this.focusBody(b.id);
        return;
      }
      switch (e.key) {
        case ' ':
          e.preventDefault();
          if (this.sim.running) this.pause();
          else this.play();
          break;
        case '.':
          this.step();
          break;
        case 'r':
        case 'R':
          this.reset();
          break;
        case 'n':
        case 'N':
          this.openCreation();
          break;
        case 'f':
        case 'F':
          if (this.selectedId) this.focusBody(this.selectedId);
          break;
        case 'Delete':
        case 'Backspace':
          if (this.selectedId) void this.deleteBody(this.selectedId);
          break;
        case '[':
          this.goToAdjacent(-1);
          break;
        case ']':
          this.goToAdjacent(1);
          break;
        case '+':
        case '=':
          this.scene.camera.zoomBy(1 / 1.6);
          break;
        case '-':
        case '_':
          this.scene.camera.zoomBy(1.6);
          break;
        case 'Escape':
          if (this.creation.picking) this.creation.stopPicking();
          else if (this.creation.isOpen) this.creation.close(true);
          else this.select(null);
          break;
      }
    });
  }

  // ---------------------------------------------------------------- settings & menus

  private setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
    this.applySettings({ ...this.settings, [key]: value });
  }

  private applySettings(s: Settings): void {
    s = { ...s, relativity: true }; // relativity is always on
    const prev = this.settings;
    this.settings = s;
    this.sim.setParams({
      dt: s.timestep, softening: s.softening, collisionMode: s.collisionMode, restitution: s.restitution,
      relativity: s.relativity, gravitationalWaves: s.gravitationalWaves, tidalDisruption: s.tidalDisruption,
      integrator: s.integrator, substepEta: s.substepEta, maxSubsteps: s.maxSubsteps,
    });
    this.bodyRenderer.setRealisticLighting(s.realisticLighting);
    this.trails.setMaxPoints(s.trailMaxPoints);
    if (prev.lowQuality !== s.lowQuality || s === prev) {
      this.scene.setLowQuality(s.lowQuality);
      this.bodyRenderer.setLowQuality(s.lowQuality);
    }
    this.scene.camera.setZoomSensitivity(s.zoomSensitivity);
    this.scene.setGridVisible(s.showGrid);
    this.scene.setAxesVisible(s.showAxes);
    this.scene.setStarsVisible(s.showStars);
    this.scene.lensingEnabled = s.lensing;
    this.bodyRenderer.showLightRays = s.showLightRays;
    $('stats-panel').hidden = !s.showStats;
    $('collision-panel').hidden = !s.showCollisionLog;
    if (!s.showPotential) this.potentialReadout.hidden = true;
    this.predictionSig = ''; // settings may change the physics: predict again
    $('gw-panel').hidden = !(s.gravitationalWaves && s.showGwPanel);
    if (!s.gravitationalWaves) {
      this.gwPanel.clear();
      this.gwWaves.clear();
    }
    this.toolbar.setSpeedDisplay(s.speedMultiplier);
    if (prev.collisionMode !== s.collisionMode || prev.timestep !== s.timestep || prev.softening !== s.softening || prev.integrator !== s.integrator) this.stats.resetReference();
    this.changed = true;
  }

  private async openSettings(): Promise<void> {
    const s = await openSettingsDialog(this.settings);
    if (s) {
      this.applySettings(s);
      toast(`Settings applied (Δt = ${formatNumber(s.timestep)} s, collisions: ${COLLISION_MODE_LABELS[s.collisionMode]}).`, 'success', 2500);
    }
  }

  private fileMenu(): MenuItem[] {
    const items: MenuItem[] = [
      { label: 'New simulation', action: () => void this.newSimulation() },
      { separator: true, label: '' },
      { label: 'Save to browser…', action: () => void this.saveToBrowser() },
      { label: 'Load from browser…', action: () => void this.loadFromBrowser() },
      { label: 'Recover last session', action: () => this.recover() },
      { separator: true, label: '' },
      { label: 'Export JSON file', action: () => this.exportJSON() },
      { label: 'Import JSON file…', action: () => void this.importJSON() },
      { separator: true, label: '' },
      { label: 'Examples', heading: true },
    ];
    for (const ex of EXAMPLES) items.push({ label: ex.name, action: () => void this.loadExample(ex.name) });
    return items;
  }

  private viewMenu(): MenuItem[] {
    const toggle = (label: string, key: keyof Settings): MenuItem => ({
      label,
      checked: () => this.settings[key] as boolean,
      action: () => this.setSetting(key, !this.settings[key] as never),
    });
    const body = document.body.classList;
    return [
      toggle('Grid', 'showGrid'),
      toggle('Axes', 'showAxes'),
      toggle('Trajectories', 'showTrajectories'),
      toggle('Velocity vectors', 'showVelocity'),
      toggle('Acceleration vectors', 'showAcceleration'),
      toggle('Gravitational force vectors', 'showForce'),
      toggle('Object labels', 'showLabels'),
      toggle('Background stars', 'showStars'),
      toggle('Gravitational lensing (light bending)', 'lensing'),
      toggle('Light rays around black holes', 'showLightRays'),
      toggle('Realistic lighting (stars, eclipses)', 'realisticLighting'),
      { separator: true, label: '' },
      { label: 'Orbits & fields', heading: true },
      toggle('Predicted trajectories (dashed)', 'showPredictions'),
      toggle('Selected body: orbit, plane, Pe/Ap', 'showOrbit'),
      toggle('Selected body: Lagrange points', 'showLagrange'),
      toggle('Gravitational potential (visualisation)', 'showPotential'),
      { separator: true, label: '' },
      { label: 'Reset view', action: () => this.setView('reset') },
      { label: 'Top view', action: () => this.setView('top') },
      { label: 'Front view', action: () => this.setView('front') },
      { label: 'Side view', action: () => this.setView('side') },
      { label: 'Orthographic projection', checked: () => this.scene.camera.isOrtho, action: () => this.toggleProjection() },
      { separator: true, label: '' },
      { label: 'Bodies panel', checked: () => !body.contains('left-collapsed'), action: () => this.togglePanel('left') },
      { label: 'Properties panel', checked: () => !body.contains('right-collapsed'), action: () => this.togglePanel('right') },
      toggle('Statistics panel', 'showStats'),
      toggle('Gravitational-wave monitor', 'showGwPanel'),
      toggle('Collision diagnostics', 'showCollisionLog'),
      { separator: true, label: '' },
      { label: 'Clear all trajectories', action: () => this.trails.clearAll() },
      toggle('Reduced visual quality', 'lowQuality'),
    ];
  }

  // ---------------------------------------------------------------- saving & loading

  private snapshot(name = 'ORBIT simulation'): SaveData {
    return snapshotSimulation(this.sim, this.settings, name);
  }

  private load(data: SaveData, message: string): void {
    if (this.props.isEditing) this.props.cancelEdit();
    if (this.creation.isOpen) this.creation.close(true);
    restoreSimulation(this.sim, data);
    this.trails.removeAll();
    this.selectedId = null;
    this.followId = null;
    this.applySettings(data.settings);
    this.stats.resetReference();
    this.frameAll(false);
    this.refreshPanels(true);
    toast(message, 'success', 2500);
  }

  private async newSimulation(): Promise<void> {
    if (this.sim.bodies.length > 0 && !(await confirmDialog('New simulation', 'Discard the current simulation and start with an empty universe?', 'Start new', true))) return;
    this.sim.clear();
    this.trails.removeAll();
    this.select(null);
    this.followId = null;
    this.applySettings({ ...DEFAULT_SETTINGS, showStats: this.settings.showStats });
    this.frameAll(true);
  }

  private exportJSON(): void {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    this.saves.exportFile(this.snapshot(), `orbit-${stamp}.json`);
    toast('Exported simulation as JSON.', 'success', 2000);
  }

  private async importJSON(): Promise<void> {
    try {
      const data = await this.saves.importFile();
      this.load(data, `Imported "${data.name}" (${data.simulation.bodies.length} bodies).`);
    } catch (e) {
      const msg = e instanceof ValidationError ? `Invalid ORBIT file — ${e.message}` : (e as Error).message;
      toast(msg, 'error', 7000);
    }
  }

  private async saveToBrowser(): Promise<void> {
    if (!this.saves.available) return void toast('Browser storage is not available.', 'error');
    const input = h('input', { class: 'input', type: 'text', maxlength: '60', value: `Simulation ${new Date().toLocaleString()}`, 'aria-label': 'Save name' });
    const existing = this.saves.listSlots();
    const content = h('div', {}, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Name'), input), existing.length ? h('p', { class: 'hint' }, `Saving with an existing name overwrites it. Existing: ${existing.map((s) => s.name).join(', ')}`) : null);
    const r = await showDialog('Save simulation to this browser', content, [{ label: 'Cancel' }, { label: 'Save', kind: 'primary', onClick: () => input.value.trim() !== '' }]);
    if (r !== 1) return;
    try {
      this.saves.saveSlot(input.value.trim(), this.snapshot(input.value.trim()));
      toast(`Saved "${input.value.trim()}".`, 'success');
    } catch (e) {
      toast((e as Error).message, 'error', 6000);
    }
  }

  private async loadFromBrowser(): Promise<void> {
    const slots = this.saves.listSlots();
    if (slots.length === 0) return void toast('No saved simulations in this browser yet. Use File → Save to browser.', 'info', 3500);
    let chosen: string | null = null;
    const list = h('ul', { class: 'slot-list' });
    const render = () => {
      list.replaceChildren();
      for (const s of this.saves.listSlots()) {
        list.append(
          h(
            'li',
            {},
            h('div', {}, h('strong', {}, s.name), h('div', { class: 'hint' }, `${s.bodyCount} bodies · ${new Date(s.savedAt).toLocaleString()}`)),
            h('button', { class: 'btn btn-small btn-primary', type: 'button', onclick: () => { chosen = s.name; (document.querySelector('.dialog-backdrop .dialog-footer .btn') as HTMLButtonElement)?.click(); } }, 'Load'),
            h('button', { class: 'btn btn-small btn-danger-ghost', type: 'button', onclick: () => { this.saves.deleteSlot(s.name); render(); } }, 'Delete'),
          ),
        );
      }
    };
    render();
    await showDialog('Load simulation from this browser', list, [{ label: 'Close' }]);
    if (chosen) {
      try {
        const d = this.saves.loadSlot(chosen);
        this.load(d, `Loaded "${chosen}".`);
      } catch (e) {
        toast((e as Error).message, 'error', 6000);
      }
    }
  }

  private async loadExample(name: string): Promise<void> {
    const ex = EXAMPLES.find((e) => e.name === name);
    if (!ex) return;
    if (this.sim.bodies.length > 0 && !(await confirmDialog('Load example', `Replace the current simulation with “${ex.name}”? ${ex.description}`, 'Load example'))) return;
    this.load(ex.build(), `Loaded example “${ex.name}”. Press PLAY to start.`);
  }

  private autosave(): void {
    if (this.sim.bodies.length === 0 && this.sim.initialConfig.length === 0) return;
    this.saves.writeAutosave(this.snapshot('Autosave'));
  }

  private offerRecovery(): void {
    const data = this.saves.readAutosave();
    if (data && data.simulation.bodies.length > 0) {
      toast(`A previous session (${data.simulation.bodies.length} bodies) can be recovered.`, 'info', 15000, { label: 'Recover', onClick: () => this.load(data, 'Previous session recovered.') });
    }
  }

  private recover(): void {
    const data = this.saves.readAutosave();
    if (!data) return void toast('No autosaved session found.', 'info');
    this.load(data, 'Previous session recovered.');
  }

  // ---------------------------------------------------------------- frame loop

  private refreshPanels(force = false): void {
    const sel = this.selectedId ? this.sim.getBody(this.selectedId) ?? null : null;
    if (this.selectedId && !sel) this.selectedId = null;
    this.objectPanel.setBodies(this.sim.bodies, this.selectedId);
    this.analysis = sel && !sel.isWormhole ? analyseBody(sel, this.sim.bodies, this.sim.params.G, this.sim.params.softening) : null;
    this.props.show(sel, {
      analysis: this.analysis,
      tidalDisruption: this.settings.tidalDisruption,
      following: this.followId !== null && this.followId === this.selectedId,
      isInitial: sel ? this.sim.isInitialBody(sel.id) : true,
      time: this.sim.time,
      trailPoints: sel ? this.trails.pointCount(sel.id) : 0,
      relativity: this.settings.relativity,
      clockRate: sel ? this.sim.clockRateOf(sel) : 1,
      partner: (() => {
        const p = sel?.isWormhole && sel.linkId ? this.sim.getBody(sel.linkId) : undefined;
        return p ? { id: p.id, name: p.name } : null;
      })(),
    });
    if (force) this.uiAccum = 0;
  }

  private updateHud(): void {
    const cell = this.scene.grid.cellSize;
    setText(this.hud.grid, this.settings.showGrid ? `Grid cell ${formatNumber(cell, 2)} m` : '');
    setText(this.hud.mode, `${this.scene.camera.isOrtho ? 'Orthographic' : 'Perspective'} · Relativity on${this.settings.gravitationalWaves ? ' · Gravitational waves on' : ''}`);
    const f = this.followId ? this.sim.getBody(this.followId) : null;
    this.hud.follow.hidden = !f;
    if (f) setText(this.hud.follow.querySelector('span')!, `Following ${f.name}`);
    const legend = this.vectors.legend;
    const names = { velocity: ['Velocity', 'm/s'], acceleration: ['Acceleration', 'm/s²'], force: ['Force', 'N'] } as const;
    const sig = legend.map((l) => `${l.kind}${formatNumber(l.perMetre, 3)}${formatNumber(l.maxMagnitude, 3)}`).join('|');
    if (this.hud.legend.dataset.sig !== sig) {
      this.hud.legend.dataset.sig = sig;
      this.hud.legend.replaceChildren(
        ...legend.map((l) => {
          const sw = h('i', { class: 'legend-swatch' });
          sw.style.background = `#${VECTOR_COLORS[l.kind].toString(16).padStart(6, '0')}`;
          return h('div', { class: 'legend-row' }, sw, `${names[l.kind][0]}: 1 m of arrow = ${formatNumber(l.perMetre, 3)} ${names[l.kind][1]} (max ${formatNumber(l.maxMagnitude, 3)} ${names[l.kind][1]})`);
        }),
      );
    }
  }

  /** Signature of everything a prediction depends on, apart from time (bodies, their states, physics). */
  private predictionSignature(): string {
    const p = this.sim.params;
    // while paused the state only changes by edits: include it; while running, predictions restart periodically
    const state = (b: { position: { x: number; y: number; z: number }; velocity: { x: number; y: number; z: number } }) =>
      this.sim.running ? '' : `${b.position.x},${b.position.y},${b.position.z},${b.velocity.x},${b.velocity.y},${b.velocity.z}`;
    return `${this.sim.bodies.map((b) => `${b.id}:${b.mass}:${state(b)}`).join(',')}|${p.dt}|${p.integrator}|${p.collisionMode}|${this.settings.predictionDuration}|${this.settings.predictionSamples}`;
  }

  /** Predicted paths, the selected body's orbit and Lagrange points, and the potential surface. */
  private updateOverlays(realDt: number): void {
    const s = this.settings, sim = this.sim, cam = this.scene.camera, vh = this.scene.height;
    const rs = this.bodyRenderer.renderState;
    if (s.showPredictions && sim.bodies.length > 0) {
      // restart when the system changed, or every few seconds while running (the future moves on)
      const sig = this.predictionSignature();
      this.predictionAge += realDt;
      if (sig !== this.predictionSig || (sim.running && this.predictor.done && this.predictionAge > 3)) {
        this.predictionSig = sig;
        this.predictionAge = 0;
        this.predictor.start(sim, { duration: s.predictionDuration, samples: s.predictionSamples });
      }
      if (!this.predictor.done) this.predictor.advance(sim.running ? 3 : 6);
      this.orbitOverlay.updatePredictions(this.predictor.results, sim.bodies);
    } else {
      this.predictionSig = '';
      this.orbitOverlay.updatePredictions(null, sim.bodies);
    }
    const sel = this.selectedId ? sim.getBody(this.selectedId) ?? null : null;
    this.orbitOverlay.updateSelected(sel, sel ? this.analysis : null, rs, cam, vh, s.showOrbit, s.showLagrange);
    this.potentialAccum -= realDt;
    if (s.showPotential && sim.bodies.length > 0) {
      if (this.potentialAccum <= 0) {
        this.potentialAccum = sim.running ? 0.2 : 0.5;
        const t = cam.target;
        const extent = Math.max(cam.distance * 0.9, 1);
        const G = sim.params.G, soft = sim.params.softening, bodies = sim.bodies;
        this.potential.update(true, t, extent, (x, y, z) => potentialAtPoint({ x, y, z }, bodies, G, soft));
      }
    } else this.potential.update(false, cam.target, 1, () => 0);
  }

  private frame = (now: number): void => {
    const realDt = Math.min(Math.max((now - this.lastFrame) / 1000, 0), 0.25);
    this.lastFrame = now;
    const sim = this.sim;
    const s = this.settings;

    if (sim.running) {
      const res = sim.advance(realDt * s.timeRate * s.speedMultiplier, 14, () => this.afterStep());
      if (res.lagging) this.lagUntil = now + 1000;
      if (res.steps > 0) this.changed = true;
    }

    const cam = this.scene.camera;
    const vh = this.scene.height;
    this.bodyRenderer.sync(sim.bodies);
    this.bodyRenderer.update(sim.bodies, sim.interpolationAlpha, cam, vh, s.minBodyPixels, s.showLabels, this.selectedId);
    const followState = this.followId ? this.bodyRenderer.renderState.get(this.followId) : undefined;
    if (this.followId && !followState) this.followId = null;
    cam.follow(followState ? followState.position : null);
    cam.update(realDt);
    this.trails.update(sim.bodies, this.bodyRenderer.renderState, s.showTrajectories);
    this.vectors.update(sim.bodies, this.bodyRenderer.renderState, s, cam.distance);
    this.placement.update(cam, vh, s.minBodyPixels);
    this.updateOverlays(realDt);
    this.gwWaves.update(sim.time + sim.interpolationAlpha * sim.params.dt, this.waveSource(), s.gravitationalWaves);
    // black holes bend the light passing them: lens the view with their (interpolated) positions
    const lenses: Lens[] = [];
    if (s.lensing) {
      for (const b of sim.bodies) {
        if (!b.isBlackHole) continue;
        const st = this.bodyRenderer.renderState.get(b.id);
        if (st) lenses.push({ position: st.position, rg: (G * b.mass) / (C_LIGHT * C_LIGHT) });
      }
    }
    this.scene.lenses = lenses;
    this.scene.render();

    this.uiAccum -= realDt;
    if (this.uiAccum <= 0) {
      this.uiAccum = 0.1;
      this.toolbar.update({
        running: sim.running,
        time: sim.time,
        speed: s.speedMultiplier,
        timeRate: s.timeRate,
        dt: sim.params.dt,
        bodyCount: sim.bodies.length,
        lagging: now < this.lagUntil,
        stepCount: sim.stepCount,
      });
      if (s.gravitationalWaves && s.showGwPanel) {
        const src = sim.gwSource && sim.bodies.includes(sim.gwSource.a) && sim.bodies.includes(sim.gwSource.b) ? sim.gwSource : null;
        this.gwPanel.update({
          power: src ? sim.gwPower : 0,
          radiatedEnergy: sim.radiatedEnergy,
          source: src
            ? { names: `${src.a.name} + ${src.b.name}`, period: src.period }
            : sim.ringingDown
              ? { names: `${sim.gwRingdown!.name} (ringdown)`, period: 2 / sim.gwRingdown!.frequency }
              : null,
        });
      }
      this.refreshPanels();
      if (s.showCollisionLog) this.collisionPanel.update(sim.collisionLog);
      this.refreshBodyNav();
      this.updateHud();
      this.emptyHint.hidden = sim.bodies.length > 0 || this.creation.isOpen;
      this.updateSelectionBar();
      document.body.classList.toggle('sim-running', sim.running);
    }
    if (s.showStats) {
      this.statsAccum -= realDt;
      if (this.statsAccum <= 0) {
        this.statsAccum = 0.25;
        sim.ensureAccelerations();
        this.stats.update(
          computeStatistics(sim.bodies, sim.params.G, sim.params.softening),
          {
            time: sim.time,
            rate: s.timeRate * s.speedMultiplier,
            dt: sim.params.dt,
            substeps: sim.lastSubsteps,
            maxSubsteps: sim.params.maxSubsteps,
            integrator: INTEGRATOR_SHORT_LABELS[sim.params.integrator],
            collisions: sim.collisionLog.length,
          },
          sim.params.relativity || sim.params.gravitationalWaves,
        );
      }
    }
    this.autosaveAccum += realDt;
    if (this.autosaveAccum > 3 && this.changed) {
      this.autosaveAccum = 0;
      this.changed = false;
      this.autosave();
    }
    requestAnimationFrame(this.frame);
  };
}
