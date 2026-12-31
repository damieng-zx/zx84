/**
 * The Thomson tape signals, both ways.
 *
 * MO5 (1200 baud): the level changes at the start of every bit, and again in
 * the middle of a 1. Bytes go most significant bit first with no framing.
 *
 * TO7/70 (900 baud): a 0 is 5 cycles at 4500 Hz and a 1 is 7 at 6300 Hz. The
 * tape interface makes a data line out of them, and that is all the computer
 * sees, so it is what the deck carries: low for a 0, high for a 1 and at rest.
 * A byte is a start bit of 0, eight bits, least significant first, and two stop
 * bits of 1.
 *
 * Lengths are in the deck's reference units.
 */

import { TAPE_REF_HZ, type TapeBlock } from './tap.ts';
import { wavToPulseBlocks } from './wav.ts';

const MO_BIT = TAPE_REF_HZ / 1200;
const TO_BIT = TAPE_REF_HZ / 900;

/** Whole lengths that add up to the exact ones, so that a long run does not drift. */
class Pulses {
  private readonly out: number[] = [];
  private exact = 0;
  private done = 0;
  add(length: number): void {
    this.exact += length;
    const t = Math.round(this.exact);
    this.out.push(t - this.done);
    this.done = t;
  }
  take(): Uint32Array { return Uint32Array.from(this.out); }
}

export function encodeMoBytes(bytes: Uint8Array): Uint32Array {
  const pulses = new Pulses();
  for (const byte of bytes) {
    for (let bit = 7; bit >= 0; bit--) {
      if ((byte >> bit) & 1) { pulses.add(MO_BIT / 2); pulses.add(MO_BIT / 2); } else pulses.add(MO_BIT);
    }
  }
  return pulses.take();
}

/** The data line for `bytes`, starting low. */
export function encodeToBytes(bytes: Uint8Array): Uint32Array {
  const pulses = new Pulses();
  for (const byte of bytes) {
    const frame = 0x600 | (byte << 1);
    let run = 1;
    for (let bit = 1; bit < 11; bit++) {
      if (((frame >> bit) ^ (frame >> (bit - 1))) & 1) { pulses.add(run * TO_BIT); run = 0; }
      run++;
    }
    pulses.add(run * TO_BIT);
  }
  return pulses.take();
}

/** A pulse of a deck's blocks. */
export interface TapeSpot {
  readonly block: number;
  readonly pulse: number;
}

/** Steps through the pulses of a deck's blocks, across the joins. */
class PulseWalk {
  private block: number;
  private pulse: number;
  constructor(private readonly blocks: readonly TapeBlock[], at: TapeSpot) {
    this.block = at.block;
    this.pulse = at.pulse;
    this.settle();
  }

  /** Move on past blocks with no pulses left. */
  private settle(): void {
    while (this.block < this.blocks.length) {
      const b = this.blocks[this.block];
      if (b.kind === 'csw' && this.pulse < b.pulses.length) return;
      this.block++;
      this.pulse = 0;
    }
  }

  get ended(): boolean { return this.block >= this.blocks.length; }
  get spot(): TapeSpot { return { block: this.block, pulse: this.pulse }; }
  get length(): number {
    const b = this.blocks[this.block];
    return b?.kind === 'csw' ? b.pulses[this.pulse] : 0;
  }
  /** The level, for a block that says what it starts at. */
  get level(): number {
    const b = this.blocks[this.block];
    return b?.kind === 'csw' && b.startLevel !== undefined ? b.startLevel ^ (this.pulse & 1) : 1;
  }
  next(): void { this.pulse++; this.settle(); }
}

/** Where in a bit the MO5's ROM looks to see if the level has changed back. */
const MO_SAMPLE = MO_BIT * 0.67;

/** Reads MO bits, from the first change of level after a spot. */
class MoBits {
  private readonly walk: PulseWalk;
  /** The pulse the last bit was decided in. */
  sampled: TapeSpot;
  constructor(blocks: readonly TapeBlock[], at: TapeSpot) {
    this.walk = new PulseWalk(blocks, at);
    this.sampled = this.walk.spot;
    this.walk.next();
  }
  /** -1 at the end of the tape. */
  bit(): number {
    const { walk } = this;
    if (walk.ended) return -1;
    let changes = 0;
    for (let t = walk.length; t < MO_SAMPLE; t += walk.length) {
      walk.next();
      if (walk.ended) return -1;
      changes++;
    }
    this.sampled = walk.spot;
    walk.next();
    return changes & 1;
  }
  byte(): number {
    let value = 0;
    for (let i = 0; i < 8; i++) {
      const bit = this.bit();
      if (bit < 0) return -1;
      value = (value << 1) | bit;
    }
    return value;
  }
}

export interface MoBlock {
  type: number;
  /** The count, and what it counts: data, then checksum. */
  bytes: Uint8Array;
  /** Where the tape is once it has been read. */
  spot: TapeSpot;
}

/** The next block after a spot, found as the MO5's ROM finds it: a 0 bit, then
 *  bits until they make a `01`, then bytes. Null when the tape ends first. */
export function readMoBlock(blocks: readonly TapeBlock[], at: TapeSpot): MoBlock | null {
  const tape = new MoBits(blocks, at);
  for (;;) {
    let bit: number;
    do bit = tape.bit(); while (bit === 1);
    if (bit < 0) return null;
    let last8 = 0xFE;
    while (last8 !== 0x01) {
      bit = tape.bit();
      if (bit < 0) return null;
      last8 = ((last8 << 1) | bit) & 0xFF;
    }
    let byte: number;
    do byte = tape.byte(); while (byte === 0x01);
    if (byte < 0) return null;
    if (byte !== 0x3C || tape.byte() !== 0x5A) continue;
    const type = tape.byte();
    const count = tape.byte();
    if (count < 0) return null;
    const bytes = new Uint8Array(count || 256);
    bytes[0] = count;
    for (let i = 1; i < bytes.length; i++) {
      const b = tape.byte();
      if (b < 0) return null;
      bytes[i] = b;
    }
    return { type, bytes, spot: tape.sampled };
  }
}

/** The next byte on a TO data line after a spot, or null when the tape ends
 *  first. The tape is left in the stop bits, waiting for the next start bit. */
export function readToByte(blocks: readonly TapeBlock[], at: TapeSpot): { byte: number; spot: TapeSpot } | null {
  const walk = new PulseWalk(blocks, at);
  // Wait for a start bit; something shorter than half of one is noise.
  while (!walk.ended && (walk.level !== 0 || walk.length < TO_BIT / 2)) walk.next();
  let end = walk.length;
  let byte = 0;
  for (let bit = 0; bit < 9; bit++) {
    while (!walk.ended && end <= TO_BIT * (bit + 1.5)) {
      walk.next();
      end += walk.length;
    }
    if (walk.ended) return null;
    if (bit < 8) byte |= walk.level << bit;
  }
  return { byte, spot: walk.spot };
}

/** Longest half of a cycle that is still a tone. */
const TONE_HALF_MAX = TAPE_REF_HZ * 250e-6;
/** Halfway between the lengths of a cycle at 6300 Hz (a 1) and at 4500 Hz (a 0). */
const TONE_CYCLE_MID = TAPE_REF_HZ * (1 / 6300 + 1 / 4500) / 2;
/** A stretch of data line shorter than this is noise. */
const LINE_MIN = TO_BIT * 0.35;

/** The TO7/70's tape interface: tones in, data line out. Times are whatever the
 *  caller counts in, with `unit` reference units to one of them. */
export class ToneDemodulator {
  /** When the line changed, first from high to low. */
  private readonly changes: number[] = [];
  private last = -Infinity;
  private before = -Infinity;
  constructor(private readonly unit = 1) {}

  private get level(): number { return (this.changes.length & 1) ^ 1; }

  /** The signal crossed zero at `t`. */
  edge(t: number): void {
    const { last, before, unit } = this;
    this.before = last;
    this.last = t;
    if ((t - last) * unit > TONE_HALF_MAX) {
      // Silence, which reads as a 1.
      if (this.level === 0) this.changes.push(last);
      this.before = -Infinity;
    } else if (before > -Infinity && (t - before) * unit <= 2 * TONE_HALF_MAX) {
      const level = (t - before) * unit < TONE_CYCLE_MID ? 1 : 0;
      if (level !== this.level) this.changes.push(last);
    }
  }

  reset(): void {
    this.changes.length = 0;
    this.last = this.before = -Infinity;
  }

  /** The line so far, high to start with and at the end, as a deck block. */
  line(): TapeBlock {
    const { unit } = this;
    const at = [...this.changes];
    if (at.length & 1) at.push(this.last);
    // Take out stretches too short to be data.
    const kept: number[] = [];
    for (const t of at) {
      if (kept.length > 0 && (t - kept[kept.length - 1]) * unit < LINE_MIN) kept.pop(); else kept.push(t);
    }
    const pulses = new Pulses();
    pulses.add(TO_BIT * 4);
    for (let i = 1; i < kept.length; i++) pulses.add((kept[i] - kept[i - 1]) * unit);
    // Room for the rest of a last byte that ends in 1s.
    if (kept.length > 0) pulses.add(TO_BIT * 12);
    return { kind: 'csw', pulses: pulses.take(), startLevel: 1 };
  }
}

/** A recording of a TO7/70 tape as the data line its interface makes. */
export function toWavBlocks(data: Uint8Array): TapeBlock[] {
  const demodulator = new ToneDemodulator();
  for (const block of wavToPulseBlocks(data)) {
    if (block.kind !== 'csw') continue;
    let t = 0;
    demodulator.edge(t);
    for (const pulse of block.pulses) demodulator.edge(t += pulse);
  }
  return [demodulator.line()];
}

/** A TO data line's bytes. */
export function decodeToLine(line: TapeBlock): Uint8Array {
  const out: number[] = [];
  let spot: TapeSpot = { block: 0, pulse: 0 };
  for (let read = readToByte([line], spot); read; read = readToByte([line], spot)) {
    out.push(read.byte);
    spot = read.spot;
  }
  return Uint8Array.from(out);
}

/** Changes of level further apart than this have a pause between them. */
const MO_PAUSE = MO_BIT * 1.4;

/**
 * What an MO5 wrote, from the times its output changed, as one run of bits for
 * each stretch between pauses.
 */
export function decodeMoChanges(changes: ArrayLike<number>, unit: number): Uint8Array[] {
  const runs: Uint8Array[] = [];
  let pulses: number[] = [];
  const flush = (): void => {
    // The last bit has no change after it.
    const tape = new MoBits([
      { kind: 'csw', pulses: Uint32Array.of(1) },
      { kind: 'csw', pulses: Uint32Array.from([...pulses, 2 * MO_BIT]) },
    ], { block: 0, pulse: 0 });
    const bits: number[] = [];
    for (let bit = tape.bit(); bit >= 0; bit = tape.bit()) bits.push(bit);
    runs.push(Uint8Array.from(bits));
    pulses = [];
  };
  for (let i = 1; i < changes.length; i++) {
    const length = (changes[i] - changes[i - 1]) * unit;
    if (length > MO_PAUSE) flush(); else pulses.push(length);
  }
  if (changes.length > 0) flush();
  return runs;
}
