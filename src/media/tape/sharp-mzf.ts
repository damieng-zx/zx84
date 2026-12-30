/**
 * Sharp MZ cassettes: `.mzf`, `.m12` and `.mzt` files, and the pulses the
 * MZ-80K puts on tape.
 *
 * The three extensions are one format, the tape's bytes with no pulses: a
 * 128-byte header, then as many bytes of data as the header says, and in an
 * `.mzt` perhaps another file after that.
 *
 *     00      file type
 *     01-11   name in Sharp's character codes, ended by 0D
 *     12-13   length of the data
 *     14-15   load address
 *     16-17   start address
 *     18-7F   comment, which some programs keep code in
 *
 * On tape a bit is one cycle, high then low, long for a 1 and short for a 0,
 * and a byte is a 1 followed by its eight bits, highest first. The header and
 * the data are each a block of their own:
 *
 *     leader     22,000 zeros (header) or 11,000 (data)
 *     mark       40 ones, 40 zeros (header) or 20 and 20 (data), then a 1
 *     bytes      then the checksum, high byte first, and a 1
 *     256 zeros, then the bytes, checksum and 1 once more
 *
 * The checksum counts the 1 bits in the bytes. A reader takes the second copy
 * only when the first is bad. A file of no length has no data block at all.
 *
 * All of this, and the pulse widths, are read from the SP-1002 monitor's own
 * SAVE (0436-0475 and 0733-07E5). Its pulses are timed by counting
 * instructions, so the half that carries the program's own work between bits
 * is the longer: at 2 MHz a 0 is 480 T-states high and about 554 low, a 1 is
 * 940 high and about 1,000 low.
 */

import type { CswBlock, TapeBlock } from '@/media/tape/tap.ts';

const HEADER_SIZE = 0x80;
const NAME_AT = 0x01;
const NAME_SIZE = 17;
const NAME_END = 0x0D;

/** Half-cycles in the deck's 3.5 MHz units: 2 MHz T-states × 1.75. */
const SHORT_HIGH = 840;
const SHORT_LOW = 970;
const LONG_HIGH = 1645;
const LONG_LOW = 1750;

const HEADER_LEADER = 22_000;
const DATA_LEADER = 11_000;
const HEADER_MARK = 40;
const DATA_MARK = 20;
const COPY_GAP = 256;

export interface MzfFile {
  readonly type: number;
  /** The name, as text. */
  readonly name: string;
  readonly load: number;
  readonly start: number;
  /** The 128 bytes as recorded. */
  readonly header: Uint8Array;
  readonly data: Uint8Array;
}

/** Machine code: the monitor's LOAD runs it. */
export const MZF_CODE = 0x01;
/** A program for the MZ-80 BASICs, which their own LOAD reads. */
export const MZF_BASIC = 0x02;

/** Sharp's codes for a to z, which are in no order. */
const SMALL_LETTERS = [
  0xA1, 0x9A, 0x9F, 0x9C, 0x92, 0xAA, 0x97, 0x98, 0xA6, 0xAF, 0xA9, 0xB8, 0xB3,
  0xB0, 0xB7, 0x9E, 0xA0, 0x9D, 0xA4, 0x96, 0xA5, 0xAB, 0xA3, 0x9B, 0xBD, 0xA2,
];

/** Text of a name field: ASCII up to `]`, the small letters, and `?` for a
 *  graphic. */
export function mzfName(bytes: Uint8Array): string {
  let out = '';
  for (const c of bytes) {
    if (c === NAME_END) break;
    const small = SMALL_LETTERS.indexOf(c);
    if (small >= 0) out += String.fromCharCode(0x61 + small);
    else if (c >= 0x20 && c <= 0x5D) out += String.fromCharCode(c);
    else if (c >= 0x20) out += '?';
  }
  return out.trim();
}

const u16 = (b: Uint8Array, at: number): number => b[at] | (b[at + 1] << 8);

function fileFrom(header: Uint8Array, data: Uint8Array): MzfFile {
  return {
    type: header[0],
    name: mzfName(header.subarray(NAME_AT, NAME_AT + NAME_SIZE)),
    load: u16(header, 0x14),
    start: u16(header, 0x16),
    header,
    data,
  };
}

const nameEnds = (header: Uint8Array): boolean =>
  header.subarray(NAME_AT, NAME_AT + NAME_SIZE).includes(NAME_END);

/** Bytes an image may be short of what its header says, taken as zeros: one
 *  in circulation has lost its last byte. */
const FORGIVEN = 16;

/**
 * Split an image into its files. Many images in circulation are padded, or
 * have a byte or two too many, so what follows the first file counts only if
 * it is a whole file with a type and a name that ends. The first needs only
 * one of the two: a few real tapes have a name that fills its field, and one
 * or two are type 0. Throws when even the first is not there.
 */
export function parseMzfFiles(image: Uint8Array): MzfFile[] {
  const files: MzfFile[] = [];
  let at = 0;
  while (image.length - at >= HEADER_SIZE) {
    const header = image.slice(at, at + HEADER_SIZE);
    const typed = header[0] !== 0;
    if (files.length > 0 ? !(typed && nameEnds(header)) : !(typed || nameEnds(header))) break;
    const length = u16(header, 0x12);
    const from = at + HEADER_SIZE;
    const missing = from + length - image.length;
    if (missing > 0) {
      if (files.length > 0) break;
      if (missing > FORGIVEN) throw new Error(`cut short: ${length - missing} of ${length} bytes`);
    }
    const data = new Uint8Array(length);
    data.set(image.subarray(from, from + length));
    files.push(fileFrom(header, data));
    at = from + length;
  }
  if (files.length === 0) throw new Error('not a Sharp MZ tape');
  return files;
}

/** Join files back into one image. */
export function encodeMzf(files: readonly Pick<MzfFile, 'header' | 'data'>[]): Uint8Array {
  const out = new Uint8Array(files.reduce((n, f) => n + f.header.length + f.data.length, 0));
  let at = 0;
  for (const f of files) {
    out.set(f.header, at);
    out.set(f.data, at + f.header.length);
    at += f.header.length + f.data.length;
  }
  return out;
}

/** The number of 1 bits in `bytes`, to 16 bits. */
export function mzfChecksum(bytes: Uint8Array): number {
  let n = 0;
  for (let b of bytes) for (; b !== 0; b &= b - 1) n++;
  return n & 0xFFFF;
}

// ── Files to pulses ─────────────────────────────────────────────────────────

/** Cycles in one copy of `n` bytes: the checksum's two as well, each a 1 and
 *  eight bits, and the 1 that ends it. */
const copyCycles = (n: number): number => (n + 2) * 9 + 1;

const blockCycles = (n: number, leader: number, mark: number): number =>
  leader + mark * 2 + 1 + copyCycles(n) * 2 + COPY_GAP;

class PulseWriter {
  private at = 0;
  readonly pulses: Uint32Array;
  constructor(cycles: number) { this.pulses = new Uint32Array(cycles * 2); }

  bits(one: boolean, count = 1): void {
    for (; count > 0; count--) {
      this.pulses[this.at++] = one ? LONG_HIGH : SHORT_HIGH;
      this.pulses[this.at++] = one ? LONG_LOW : SHORT_LOW;
    }
  }

  private byte(b: number): void {
    this.bits(true);
    for (let bit = 0x80; bit !== 0; bit >>= 1) this.bits((b & bit) !== 0);
  }

  private copy(bytes: Uint8Array, sum: number): void {
    for (const b of bytes) this.byte(b);
    this.byte(sum >> 8);
    this.byte(sum & 0xFF);
    this.bits(true);
  }

  block(bytes: Uint8Array, leader: number, mark: number): void {
    const sum = mzfChecksum(bytes);
    this.bits(false, leader);
    this.bits(true, mark);
    this.bits(false, mark);
    this.bits(true);
    this.copy(bytes, sum);
    this.bits(false, COPY_GAP);
    this.copy(bytes, sum);
  }
}

/** The tape one file makes, as half-cycles in the deck's units, high first. */
export function mzfPulses(file: Pick<MzfFile, 'header' | 'data'>): Uint32Array {
  const { header, data } = file;
  const w = new PulseWriter(
    blockCycles(header.length, HEADER_LEADER, HEADER_MARK)
    + (data.length > 0 ? blockCycles(data.length, DATA_LEADER, DATA_MARK) : 0),
  );
  w.block(header, HEADER_LEADER, HEADER_MARK);
  if (data.length > 0) w.block(data, DATA_LEADER, DATA_MARK);
  return w.pulses;
}

const TYPE_NAMES: Readonly<Record<number, string>> = {
  [MZF_CODE]: 'CODE', [MZF_BASIC]: 'BASIC', 3: 'DATA', 4: 'MZ-700 DATA', 5: 'MZ-700 BASIC',
};

/** Deck blocks for a set of files, one to a file. */
export function mzfBlocks(files: readonly MzfFile[]): TapeBlock[] {
  return files.map((f): CswBlock => {
    const type = TYPE_NAMES[f.type] ?? `Type ${f.type.toString(16).toUpperCase().padStart(2, '0')}`;
    const at = f.type === MZF_CODE ? ` at ${f.load.toString(16).toUpperCase().padStart(4, '0')}` : '';
    return {
      kind: 'csw', pulses: mzfPulses(f), startLevel: 1, role: 'data',
      label: f.name || '(no name)', detail: `${type} · ${f.data.length} bytes${at}`,
    };
  });
}

/** Deck blocks for an `.mzf`, `.m12` or `.mzt` image. */
export function parseSharpMzf(image: Uint8Array): TapeBlock[] {
  return mzfBlocks(parseMzfFiles(image));
}

// ── Pulses to files ─────────────────────────────────────────────────────────

/** A high half longer than this, in seconds, is a 1: half way from 240 µs to
 *  470. The low half is no guide, as whatever the saver did last is in it. */
const ONE_SECONDS = 355e-6;

/**
 * Read back what a program saved: `pulses` are the times between the edges of
 * the tape output, the first of them high when `firstLevel` is 1, in units of
 * `hz`. A block whose two copies are both bad is left out, and its file too.
 */
export function decodeMzfRecording(pulses: ArrayLike<number>, hz: number, firstLevel = 1): MzfFile[] {
  const threshold = ONE_SECONDS * hz;
  const first = firstLevel ? 0 : 1;
  const cycles = Math.max(0, Math.ceil((pulses.length - first) / 2));
  const bit = (i: number): number => (i < cycles && pulses[first + i * 2] > threshold ? 1 : 0);
  /** Cycles from `i` that are all `value`. */
  const run = (i: number, value: number): number => {
    let n = 0;
    while (i + n < cycles && bit(i + n) === value) n++;
    return n;
  };

  /** One copy of `length` bytes from `i`, or null if it is not sound. */
  const copy = (i: number, length: number): Uint8Array | null => {
    if (i + copyCycles(length) > cycles) return null;
    const bytes = new Uint8Array(length + 2);
    for (let n = 0; n < bytes.length; n++, i += 9) {
      if (!bit(i)) return null;
      for (let b = 1; b <= 8; b++) bytes[n] = (bytes[n] << 1) | bit(i + b);
    }
    const data = bytes.slice(0, length);
    return ((bytes[length] << 8) | bytes[length + 1]) === mzfChecksum(data) ? data : null;
  };
  /** The block whose bytes start at `i`: the first copy, or the second. */
  const block = (i: number, length: number): Uint8Array | null =>
    copy(i, length) ?? copy(i + copyCycles(length) + COPY_GAP, length);

  const files: MzfFile[] = [];
  let header: Uint8Array | null = null;
  for (let i = 0; i < cycles;) {
    const ones = run(i, 1);
    if (ones === 0) { i += run(i, 0); continue; }
    const mark = ones === HEADER_MARK || ones === DATA_MARK ? ones : 0;
    if (mark === 0 || run(i + ones, 0) !== mark) { i += ones; continue; }
    i += mark * 2 + 1;                       // the mark, and the 1 after it
    if (mark === HEADER_MARK) {
      header = block(i, HEADER_SIZE);
      if (header) {
        i += copyCycles(HEADER_SIZE);
        if (u16(header, 0x12) === 0) { files.push(fileFrom(header, new Uint8Array(0))); header = null; }
      }
    } else if (header) {
      const length = u16(header, 0x12);
      const data = block(i, length);
      if (data) { files.push(fileFrom(header, data)); i += copyCycles(length); }
      header = null;
    }
  }
  return files;
}
