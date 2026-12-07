import { CelestialBody, blackHoleVolume, type BodyDefinition, type BodyType, BODY_TYPES } from './CelestialBody';
import { cloneVec, isFiniteVec } from '../physics/vector';

let idCounter = 0;

/** Generates a unique body id. */
export function createId(): string {
  idCounter += 1;
  const rand = Math.floor(Math.random() * 0xffffff).toString(36);
  return `b${Date.now().toString(36)}${idCounter.toString(36)}${rand}`;
}

/**
 * Parses a user-supplied number. Accepts plain decimals and scientific notation
 * (e.g. "5.972e24", "5.972E+24", "1.5 × 10^11", "1.5x10^11", "-3e-4").
 * Returns NaN for anything that is not a finite number.
 */
export function parseNumber(input: string): number {
  if (typeof input !== 'string') return NaN;
  let s = input.trim().replace(/\s+/g, '').replace(/,/g, '');
  if (s === '') return NaN;
  // Allow "a×10^b", "ax10^b", "a*10^b"
  const pow = s.match(/^([+-]?(?:\d+\.?\d*|\.\d+))(?:[×xX*])10\^([+-]?\d+)$/);
  if (pow) s = `${pow[1]}e${pow[2]}`;
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

export interface BodyValidation {
  ok: boolean;
  errors: Partial<Record<'name' | 'mass' | 'volume' | 'position' | 'velocity' | 'color' | 'type', string>>;
}

export function validateDefinition(def: Partial<BodyDefinition>): BodyValidation {
  const errors: BodyValidation['errors'] = {};
  if (!def.name || def.name.trim() === '') errors.name = 'Name is required.';
  else if (def.name.length > 64) errors.name = 'Name must be 64 characters or fewer.';
  if (!def.type || !BODY_TYPES.includes(def.type)) errors.type = 'Invalid type.';
  if (!def.color || !/^#[0-9a-fA-F]{6}$/.test(def.color)) errors.color = 'Colour must be #RRGGBB.';
  if (typeof def.mass !== 'number' || !Number.isFinite(def.mass) || def.mass <= 0) errors.mass = 'Mass must be a positive number.';
  if (typeof def.volume !== 'number' || !Number.isFinite(def.volume) || def.volume <= 0)
    errors.volume = 'Volume must be a positive number.';
  if (!def.position || !isFiniteVec(def.position)) errors.position = 'Position must be finite numbers.';
  if (!def.velocity || !isFiniteVec(def.velocity)) errors.velocity = 'Velocity must be finite numbers.';
  return { ok: Object.keys(errors).length === 0, errors };
}

export function createBody(def: Omit<BodyDefinition, 'id'> & { id?: string }): CelestialBody {
  const full: BodyDefinition = { ...def, id: def.id ?? createId() };
  const v = validateDefinition(full);
  if (!v.ok) throw new Error(`Invalid body definition: ${Object.values(v.errors).join(' ')}`);
  return new CelestialBody(full);
}

/** Copy of a definition with a new id (positions/velocities deep-copied). */
export function cloneDefinition(def: BodyDefinition, overrides: Partial<BodyDefinition> = {}): BodyDefinition {
  return {
    ...def,
    position: cloneVec(def.position),
    velocity: cloneVec(def.velocity),
    ...(def.spin ? { spin: cloneVec(def.spin) } : {}),
    ...overrides,
  };
}

export interface BodyPreset {
  label: string;
  type: BodyType;
  mass: number;
  volume: number;
  color: string;
}

/** Real-world reference values, offered as convenient starting points in the creation panel. */
export const BODY_PRESETS: BodyPreset[] = [
  { label: 'Earth-like planet', type: 'planet', mass: 5.972e24, volume: 1.08321e21, color: '#4f8fe6' },
  { label: 'Sun-like star', type: 'star', mass: 1.989e30, volume: 1.412e27, color: '#ffd27a' },
  { label: 'Red dwarf', type: 'star', mass: 2.4e29, volume: 4.1e25, color: '#ff8a5c' },
  { label: 'Jupiter-like planet', type: 'planet', mass: 1.898e27, volume: 1.4313e24, color: '#d9a066' },
  { label: 'Mars-like planet', type: 'planet', mass: 6.417e23, volume: 1.6318e20, color: '#d0603a' },
  { label: 'Moon-like moon', type: 'moon', mass: 7.342e22, volume: 2.1958e19, color: '#c8c8c8' },
  { label: 'Stellar black hole (10 M☉)', type: 'blackhole', mass: 1.989e31, volume: blackHoleVolume(1.989e31), color: '#ff9a3c' },
  { label: 'Supermassive black hole (4×10⁶ M☉)', type: 'blackhole', mass: 8.26e36, volume: blackHoleVolume(8.26e36), color: '#ffb35c' },
  { label: 'Wormhole (throat 200,000 km)', type: 'wormhole', mass: 1e20, volume: 3.351e25, color: '#a78bfa' },
  { label: 'Small asteroid', type: 'custom', mass: 1e15, volume: 4.2e11, color: '#9a8f80' },
];

export const DEFAULT_COLORS: Record<BodyType, string> = {
  planet: '#4f8fe6',
  star: '#ffd27a',
  moon: '#c8c8c8',
  blackhole: '#ff9a3c',
  wormhole: '#a78bfa',
  custom: '#b48cff',
};
