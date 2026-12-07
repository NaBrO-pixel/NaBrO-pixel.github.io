import { BODY_TYPES, type BodyDefinition } from '../objects/CelestialBody';
import { COLLISION_MODES } from '../physics/CollisionSystem';
import { INTEGRATORS } from '../physics/Integrator';
import { SUBSTEP_LIMITS } from '../physics/Simulation';
import { DEFAULT_SETTINGS, type Settings } from '../settings';
import type { Vec3 } from '../physics/vector';

export const SAVE_FORMAT = 'orbit-simulation';
export const SAVE_VERSION = 1;
const AUTOSAVE_KEY = 'orbit:autosave';
const SLOTS_KEY = 'orbit:saves';
export const MAX_BODIES = 5000;

/** A saved body: current state plus its initial conditions. */
export interface SavedBody extends BodyDefinition {
  initialPosition: Vec3;
  initialVelocity: Vec3;
}

export interface SaveData {
  format: typeof SAVE_FORMAT;
  version: number;
  savedAt: string;
  name: string;
  simulation: {
    time: number;
    stepCount: number;
    bodies: SavedBody[];
    /** The configuration RESET returns to. */
    initialConfig: BodyDefinition[];
  };
  settings: Settings;
}

export class ValidationError extends Error {}

function fail(path: string, msg: string): never {
  throw new ValidationError(`${path}: ${msg}`);
}

function num(v: unknown, path: string, opts: { positive?: boolean; nonNegative?: boolean } = {}): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(path, 'must be a finite number');
  if (opts.positive && !(v > 0)) fail(path, 'must be positive');
  if (opts.nonNegative && !(v >= 0)) fail(path, 'must not be negative');
  return v;
}

function str(v: unknown, path: string, max = 64): string {
  if (typeof v !== 'string') fail(path, 'must be a string');
  if (v.length > max) fail(path, `must be at most ${max} characters`);
  return v;
}

function bool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') fail(path, 'must be true or false');
  return v;
}

function vec(v: unknown, path: string): Vec3 {
  if (!v || typeof v !== 'object') fail(path, 'must be an {x,y,z} object');
  const o = v as Record<string, unknown>;
  return { x: num(o.x, `${path}.x`), y: num(o.y, `${path}.y`), z: num(o.z, `${path}.z`) };
}

function bodyDef(v: unknown, path: string): BodyDefinition {
  if (!v || typeof v !== 'object') fail(path, 'must be an object');
  const o = v as Record<string, unknown>;
  const id = str(o.id, `${path}.id`, 80);
  if (!/^[A-Za-z0-9_-]+$/.test(id)) fail(`${path}.id`, 'contains invalid characters');
  const name = str(o.name, `${path}.name`, 64);
  if (name.trim() === '') fail(`${path}.name`, 'must not be empty');
  const type = o.type;
  if (typeof type !== 'string' || !(BODY_TYPES as string[]).includes(type)) fail(`${path}.type`, 'unknown body type');
  const color = str(o.color, `${path}.color`, 7);
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) fail(`${path}.color`, 'must be #RRGGBB');
  return {
    id,
    name,
    type: type as BodyDefinition['type'],
    color,
    mass: num(o.mass, `${path}.mass`, { positive: true }),
    volume: num(o.volume, `${path}.volume`, { positive: true }),
    position: vec(o.position, `${path}.position`),
    velocity: vec(o.velocity, `${path}.velocity`),
    trailVisible: o.trailVisible === undefined ? true : bool(o.trailVisible, `${path}.trailVisible`),
    ...(type === 'wormhole' && o.linkId !== undefined ? { linkId: linkIdOf(o.linkId, `${path}.linkId`) } : {}),
    ...(type === 'blackhole' && o.spin !== undefined ? { spin: spinOf(o.spin, `${path}.spin`) } : {}),
    ...(type !== 'blackhole' && type !== 'wormhole' && o.angularVelocity !== undefined ? { angularVelocity: vec(o.angularVelocity, `${path}.angularVelocity`) } : {}),
    ...(o.albedo !== undefined ? { albedo: albedoOf(o.albedo, `${path}.albedo`) } : {}),
    ...(type !== 'blackhole' && type !== 'wormhole' && o.stream !== undefined ? { stream: linkIdOf(o.stream, `${path}.stream`) } : {}),
    ...(type !== 'blackhole' && type !== 'wormhole' && o.stream !== undefined && o.remnant !== undefined ? { remnant: bool(o.remnant, `${path}.remnant`) } : {}),
  };
}

function albedoOf(v: unknown, path: string): number {
  const a = num(v, path, { nonNegative: true });
  if (a > 1) fail(path, 'must be between 0 and 1');
  return a;
}

/** Black-hole spin vector χ: a Kerr black hole needs |χ| ≤ 1 (beyond that there would be no horizon). */
function spinOf(v: unknown, path: string): { x: number; y: number; z: number } {
  const s = vec(v, path);
  if (!(Math.hypot(s.x, s.y, s.z) <= 1)) fail(path, 'must have magnitude at most 1 (|χ| > 1 has no event horizon)');
  return s;
}

function linkIdOf(v: unknown, path: string): string {
  const id = str(v, path, 80);
  if (!/^[A-Za-z0-9_-]+$/.test(id)) fail(path, 'contains invalid characters');
  return id;
}

/** Keeps only wormhole links that point to another wormhole mouth in the same list. */
function checkLinks<T extends BodyDefinition>(defs: T[]): T[] {
  const byId = new Map(defs.map((d) => [d.id, d]));
  return defs.map((d) => {
    if (!d.linkId) return d;
    const other = byId.get(d.linkId);
    if (other && other !== d && other.type === 'wormhole') return d;
    const { linkId: _drop, ...rest } = d;
    void _drop;
    return rest as T;
  });
}

function settingsOf(v: unknown): Settings {
  if (v === undefined) return { ...DEFAULT_SETTINGS };
  if (!v || typeof v !== 'object') fail('settings', 'must be an object');
  const o = v as Record<string, unknown>;
  const s: Settings = { ...DEFAULT_SETTINGS };
  const d = DEFAULT_SETTINGS as unknown as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    if (o[key] === undefined) continue;
    const def = d[key];
    const path = `settings.${key}`;
    if (typeof def === 'number') (s as unknown as Record<string, unknown>)[key] = num(o[key], path);
    else if (typeof def === 'boolean') (s as unknown as Record<string, unknown>)[key] = bool(o[key], path);
  }
  s.relativity = true; // relativity is always on, also for saves made when it was optional
  if (o.collisionMode !== undefined) {
    if (typeof o.collisionMode !== 'string' || !(COLLISION_MODES as string[]).includes(o.collisionMode))
      fail('settings.collisionMode', 'unknown collision mode');
    s.collisionMode = o.collisionMode as Settings['collisionMode'];
  }
  if (o.integrator !== undefined) {
    if (typeof o.integrator !== 'string' || !(INTEGRATORS as string[]).includes(o.integrator)) fail('settings.integrator', 'unknown integrator');
    s.integrator = o.integrator as Settings['integrator'];
  }
  if (o.vectorScaleMode !== undefined) {
    if (o.vectorScaleMode !== 'auto' && o.vectorScaleMode !== 'fixed') fail('settings.vectorScaleMode', 'must be auto or fixed');
    s.vectorScaleMode = o.vectorScaleMode;
  }
  if (!(s.timestep > 0)) fail('settings.timestep', 'must be positive');
  if (!(s.softening >= 0)) fail('settings.softening', 'must not be negative');
  if (!(s.restitution >= 0 && s.restitution <= 1)) fail('settings.restitution', 'must be between 0 and 1');
  if (!(s.timeRate > 0)) fail('settings.timeRate', 'must be positive');
  if (!(s.speedMultiplier > 0)) fail('settings.speedMultiplier', 'must be positive');
  if (!(s.trailMaxPoints >= 10 && s.trailMaxPoints <= 100000)) fail('settings.trailMaxPoints', 'must be between 10 and 100000');
  s.trailMaxPoints = Math.round(s.trailMaxPoints);
  if (!(s.minBodyPixels >= 0 && s.minBodyPixels <= 100)) fail('settings.minBodyPixels', 'must be between 0 and 100');
  if (!(s.zoomSensitivity >= 0.05 && s.zoomSensitivity <= 3)) fail('settings.zoomSensitivity', 'must be between 0.05 and 3');
  if (!(s.substepEta >= SUBSTEP_LIMITS.etaMin && s.substepEta <= SUBSTEP_LIMITS.etaMax)) fail('settings.substepEta', `must be between ${SUBSTEP_LIMITS.etaMin} and ${SUBSTEP_LIMITS.etaMax}`);
  if (!(s.maxSubsteps >= 1 && s.maxSubsteps <= SUBSTEP_LIMITS.maxSubstepsMax)) fail('settings.maxSubsteps', `must be between 1 and ${SUBSTEP_LIMITS.maxSubstepsMax}`);
  if (!(s.predictionDuration > 0)) fail('settings.predictionDuration', 'must be positive');
  if (!(s.predictionSamples >= 10 && s.predictionSamples <= 10000)) fail('settings.predictionSamples', 'must be between 10 and 10000');
  s.predictionSamples = Math.round(s.predictionSamples);
  for (const k of ['vectorAutoScale', 'velocityScale', 'accelerationScale', 'forceScale'] as const)
    if (!(s[k] > 0)) fail(`settings.${k}`, 'must be positive');
  return s;
}

/**
 * Validates untrusted data (an imported file or a localStorage entry) and returns a clean copy.
 * Only plain JSON data is read: nothing is evaluated, and unknown fields are discarded.
 */
export function validateSaveData(raw: unknown): SaveData {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('file', 'not a JSON object');
  const o = raw as Record<string, unknown>;
  if (o.format !== SAVE_FORMAT) fail('format', `must be "${SAVE_FORMAT}" (is this an ORBIT file?)`);
  const version = num(o.version, 'version');
  if (version > SAVE_VERSION) fail('version', `file version ${version} is newer than supported (${SAVE_VERSION})`);
  const sim = o.simulation;
  if (!sim || typeof sim !== 'object') fail('simulation', 'missing');
  const so = sim as Record<string, unknown>;
  if (!Array.isArray(so.bodies)) fail('simulation.bodies', 'must be an array');
  if (so.bodies.length > MAX_BODIES) fail('simulation.bodies', `too many bodies (max ${MAX_BODIES})`);
  const initRaw = so.initialConfig === undefined ? [] : so.initialConfig;
  if (!Array.isArray(initRaw)) fail('simulation.initialConfig', 'must be an array');
  if (initRaw.length > MAX_BODIES) fail('simulation.initialConfig', 'too many bodies');

  const ids = new Set<string>();
  const bodies: SavedBody[] = so.bodies.map((b, i) => {
    const path = `simulation.bodies[${i}]`;
    const d = bodyDef(b, path);
    if (ids.has(d.id)) fail(`${path}.id`, 'duplicate id');
    ids.add(d.id);
    const bo = b as Record<string, unknown>;
    return {
      ...d,
      initialPosition: bo.initialPosition === undefined ? { ...d.position } : vec(bo.initialPosition, `${path}.initialPosition`),
      initialVelocity: bo.initialVelocity === undefined ? { ...d.velocity } : vec(bo.initialVelocity, `${path}.initialVelocity`),
    };
  });
  const initIds = new Set<string>();
  const initialConfig = initRaw.map((b, i) => {
    const d = bodyDef(b, `simulation.initialConfig[${i}]`);
    if (initIds.has(d.id)) fail(`simulation.initialConfig[${i}].id`, 'duplicate id');
    initIds.add(d.id);
    return d;
  });
  return {
    format: SAVE_FORMAT,
    version: SAVE_VERSION,
    savedAt: typeof o.savedAt === 'string' ? o.savedAt.slice(0, 40) : new Date().toISOString(),
    name: typeof o.name === 'string' ? o.name.slice(0, 80) : 'Untitled',
    simulation: {
      time: num(so.time ?? 0, 'simulation.time', { nonNegative: true }),
      stepCount: Math.round(num(so.stepCount ?? 0, 'simulation.stepCount', { nonNegative: true })),
      bodies: checkLinks(bodies),
      initialConfig: checkLinks(initialConfig),
    },
    settings: settingsOf(o.settings),
  };
}

export function parseSaveJSON(text: string): SaveData {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new ValidationError(`Not valid JSON: ${(e as Error).message}`);
  }
  return validateSaveData(raw);
}

export interface SaveSlotInfo {
  name: string;
  savedAt: string;
  bodyCount: number;
}

/** localStorage-backed autosave and named save slots, plus JSON file export/import. */
export class SaveManager {
  constructor(private storage: Storage | null = typeof localStorage !== 'undefined' ? localStorage : null) {}

  get available(): boolean {
    return this.storage !== null;
  }

  writeAutosave(data: SaveData): void {
    try {
      this.storage?.setItem(AUTOSAVE_KEY, JSON.stringify(data));
    } catch {
      /* storage full or disabled: autosave is best-effort */
    }
  }

  readAutosave(): SaveData | null {
    const text = this.storage?.getItem(AUTOSAVE_KEY);
    if (!text) return null;
    try {
      return parseSaveJSON(text);
    } catch {
      return null;
    }
  }

  clearAutosave(): void {
    this.storage?.removeItem(AUTOSAVE_KEY);
  }

  private readSlots(): Record<string, string> {
    try {
      const raw = JSON.parse(this.storage?.getItem(SLOTS_KEY) ?? '{}');
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, string>) : {};
    } catch {
      return {};
    }
  }

  listSlots(): SaveSlotInfo[] {
    const slots = this.readSlots();
    const out: SaveSlotInfo[] = [];
    for (const [name, text] of Object.entries(slots)) {
      try {
        const d = parseSaveJSON(text);
        out.push({ name, savedAt: d.savedAt, bodyCount: d.simulation.bodies.length });
      } catch {
        /* skip corrupt entries */
      }
    }
    return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }

  saveSlot(name: string, data: SaveData): void {
    if (!this.storage) throw new Error('Browser storage is not available.');
    const slots = this.readSlots();
    slots[name] = JSON.stringify({ ...data, name });
    try {
      this.storage.setItem(SLOTS_KEY, JSON.stringify(slots));
    } catch {
      throw new Error('Browser storage is full. Export to a JSON file instead.');
    }
  }

  loadSlot(name: string): SaveData {
    const text = this.readSlots()[name];
    if (!text) throw new Error(`No saved simulation named "${name}".`);
    return parseSaveJSON(text);
  }

  deleteSlot(name: string): void {
    const slots = this.readSlots();
    delete slots[name];
    this.storage?.setItem(SLOTS_KEY, JSON.stringify(slots));
  }

  /** Triggers a download of the simulation as a .json file. */
  exportFile(data: SaveData, filename = 'orbit-simulation.json'): void {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** Opens a file picker and resolves with validated data (rejects on invalid files). */
  importFile(): Promise<SaveData> {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = () => {
        const file = input.files?.[0];
        if (!file) return reject(new Error('No file selected.'));
        if (file.size > 20 * 1024 * 1024) return reject(new ValidationError('File is too large (max 20 MB).'));
        file
          .text()
          .then((text) => resolve(parseSaveJSON(text)))
          .catch(reject);
      };
      input.click();
    });
  }
}
