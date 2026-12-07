import { DAY, YEAR } from '../physics/constants';
const SUP: Record<string, string> = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };

function trimZeros(s: string): string {
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

/** Human-readable number: plain for moderate values, "a × 10ⁿ" scientific notation otherwise. */
export function formatNumber(n: number, sig = 4): string {
  if (!Number.isFinite(n)) return n > 0 ? '∞' : n < 0 ? '−∞' : '—';
  if (n === 0) return '0';
  const a = Math.abs(n);
  if (a >= 1e-3 && a < 1e6) {
    const s = trimZeros(n.toPrecision(sig));
    return s.includes('e') ? formatNumber(n, sig + 1) : s.replace('-', '−');
  }
  const [m, e] = n.toExponential(sig - 1).split('e');
  const exp = String(parseInt(e, 10))
    .split('')
    .map((c) => SUP[c] ?? c)
    .join('');
  return `${trimZeros(m).replace('-', '−')} × 10${exp}`;
}

export function formatWithUnit(n: number, unit: string, sig = 4): string {
  return `${formatNumber(n, sig)} ${unit}`;
}

/** Number text for an editable input: round-trips through parseNumber, uses e-notation when large/small. */
export function formatInput(n: number): string {
  if (!Number.isFinite(n)) return '';
  if (n === 0) return '0';
  const a = Math.abs(n);
  const p = Number(n.toPrecision(10));
  if (a >= 1e-4 && a < 1e9) return String(p);
  return p.toExponential().replace('e+', 'e');
}

/** Duration in seconds as a compact human string, e.g. "3.25 d" or "1.002 yr". */
export function formatDuration(s: number): string {
  const a = Math.abs(s);
  if (a < 60) return `${formatNumber(s, 4)} s`;
  if (a < 3600) return `${formatNumber(s / 60, 4)} min`;
  if (a < DAY) return `${formatNumber(s / 3600, 4)} h`;
  if (a < YEAR) return `${formatNumber(s / DAY, 4)} d`;
  return `${formatNumber(s / YEAR, 4)} yr`;
}

/** Simulation rate in simulated time per real second. */
export function formatRate(simSecondsPerSecond: number): string {
  return `${formatDuration(simSecondsPerSecond)}/s`;
}
