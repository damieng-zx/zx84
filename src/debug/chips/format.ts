/**
 * Formatting shared by the chip dumps that several machines use (the AY, the
 * 6845, the TMS9918A, the uPD765A). Each machine writes hex its own way, so a
 * dump takes the machine's formatter rather than choosing one.
 */

/** Format `v` as hex in `digits` digits (2 when left out), with the machine's prefix. */
export type HexFormat = (v: number, digits?: number) => string;

const hexDigits = (v: number, digits: number): string =>
  (v >>> 0).toString(16).toUpperCase().padStart(digits, '0');

/** Acorn and Amstrad notation: &3F. */
export const ampersandHex: HexFormat = (v, digits = 2) => `&${hexDigits(v, digits)}`;

/** C notation, as the MSX and Spectrum dumps write it: 0x3F. */
export const cHex: HexFormat = (v, digits = 2) => `0x${hexDigits(v, digits)}`;

/** A frequency in Hz, kHz or MHz. */
export function hertz(f: number): string {
  if (!Number.isFinite(f)) return '-';
  if (f >= 1e6) return `${(f / 1e6).toFixed(4)} MHz`;
  return f >= 1000 ? `${(f / 1000).toFixed(2)} kHz` : `${f.toFixed(1)} Hz`;
}

/** A duration given in seconds, in µs, ms or s. */
export function duration(s: number): string {
  if (s < 1e-3) return `${(s * 1e6).toFixed(1)} µs`;
  if (s < 1) return `${(s * 1e3).toFixed(2)} ms`;
  return `${s.toFixed(2)} s`;
}

/** The names of the set bits of `v`, from bit 7 down; `names[i]` names bit i. */
export function setBits(v: number, names: readonly (string | null)[]): string {
  const out: string[] = [];
  for (let i = names.length - 1; i >= 0; i--) {
    const n = names[i];
    if (n !== null && (v & (1 << i)) !== 0) out.push(n);
  }
  return out.length > 0 ? out.join(', ') : 'none';
}
