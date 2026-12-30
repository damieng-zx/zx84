/**
 * The Sega SC-3000 cassette signal, and the `.bit` files that hold it.
 *
 * The SC-3000 records 1200 baud frequency-shift keying:
 *
 *   bit 0   one cycle of 1200 Hz
 *   bit 1   two cycles of 2400 Hz
 *   byte    a 0 start bit, eight data bits, two 1 stop bits
 *   block   a leader of 1 bits, then a key byte and what it announces
 *
 * A file is two blocks. The first is a header: key 16 (hex) for a BASIC program
 * or 26 for machine code, a 16-character name padded with spaces, then the
 * length and a check byte. The second, key 17 or 27, is the program itself.
 *
 * Data bits are taken lowest first, as the other 1200 baud home computers send
 * them; the sources found do not say.
 *
 * A `.bit` file is text in which each character is 1/1200 second of tape: `1`
 * and `0` for the bits above and a space for silence.
 */

import { TAPE_REF_HZ, type CswBlock, type TapeBlock } from '@/media/tape/tap.ts';

const BAUD = 1200;
/** Half a cycle of each tone, in the deck's reference T-states. */
const HALF_ONE = TAPE_REF_HZ / (BAUD * 4);
const HALF_ZERO = TAPE_REF_HZ / (BAUD * 2);
/** Half cycles divide between the two tones here, and past the second limit are silence. */
const SPLIT = Math.sqrt(HALF_ONE * HALF_ZERO);
const LONGEST = HALF_ZERO * 2;

/** Silence that separates one block from the next, in `.bit` characters. */
const GAP_CELLS = BAUD / 10;
/** One bits in a row that count as a leader. */
const LEADER_BITS = 100;

const KEYS: Readonly<Record<number, { header: boolean; type: string }>> = {
  0x16: { header: true, type: 'BASIC' }, 0x17: { header: false, type: 'BASIC' },
  0x26: { header: true, type: 'Machine code' }, 0x27: { header: false, type: 'Machine code' },
};

export interface Sc3000Block {
  /** The key byte that opens the block. */
  readonly key: number;
  readonly header: boolean;
  readonly type: string;
  /** The file's name, in a header. */
  readonly name: string;
  /** Bytes after the key byte. */
  readonly data: Uint8Array;
}

/** A length of pulses in reference T-states, rounded without losing time. */
class Runs {
  private readonly out: number[] = [];
  private exact = 0;
  private sent = 0;
  push(length: number): void {
    this.exact += length;
    const t = Math.max(1, Math.round(this.exact) - this.sent);
    this.sent += t;
    this.out.push(t);
  }
  /** Lengthen the last run instead of making an edge. */
  extend(length: number): void {
    this.exact += length;
    const t = Math.round(this.exact) - this.sent;
    this.sent += t;
    if (this.out.length > 0) this.out[this.out.length - 1] += t;
    else this.out.push(t);
  }
  bit(one: boolean): void {
    if (one) for (let i = 0; i < 4; i++) this.push(HALF_ONE);
    else for (let i = 0; i < 2; i++) this.push(HALF_ZERO);
  }
  get empty(): boolean { return this.out.length === 0; }
  finish(): Uint32Array { return Uint32Array.from(this.out); }
}

/** Read a `.bit` file into deck blocks, one for each stretch of signal. A block
 *  carries the silence before it. Throws when the text is not a `.bit` file. */
export function parseSc3000Bit(data: Uint8Array): TapeBlock[] {
  const blocks: TapeBlock[] = [];
  let runs = new Runs();
  let silence = 0;
  let signal = false;
  const finish = (): void => {
    if (signal) blocks.push({ kind: 'csw', pulses: runs.finish() });
    runs = new Runs();
    signal = false;
  };
  for (const c of data) {
    if (c === 0x20) {
      silence++;
      continue;
    }
    if (c === 0x0D || c === 0x0A || c === 0x1A || c === 0) continue;
    if (c !== 0x30 && c !== 0x31) throw new Error('Not an SC-3000 .bit file');
    if (silence >= GAP_CELLS) finish();
    if (silence > 0) runs.extend(silence * (TAPE_REF_HZ / BAUD));
    silence = 0;
    runs.bit(c === 0x31);
    signal = true;
  }
  finish();
  if (blocks.length === 0) throw new Error('The .bit file holds no signal');
  tagSc3000Blocks(blocks);
  return blocks;
}

/**
 * The bits in a run of half cycles. `scale` turns their units into reference
 * T-states. A cell is recognised by its tone alone, so a recording that runs a
 * little fast or slow still reads. -1 marks a place with no signal.
 */
function pulseBits(pulses: ArrayLike<number>, scale: number): Int8Array {
  const out = new Int8Array(pulses.length + 1);
  let n = 0;
  for (let i = 0; i < pulses.length;) {
    const tone = toneOf(pulses[i] * scale);
    const need = tone === 1 ? 4 : 2;
    let have = 0;
    while (have < need && i + have < pulses.length && toneOf(pulses[i + have] * scale) === tone) have++;
    if (tone < 0) { out[n++] = -1; i++; }
    // A half cycle left over at a join belongs to neither neighbour.
    else if (have < need) i += have;
    else { out[n++] = tone; i += need; }
  }
  return out.subarray(0, n);
}

function toneOf(length: number): -1 | 0 | 1 {
  return length < SPLIT ? 1 : length < LONGEST ? 0 : -1;
}

/** The blocks found in a run of half cycles. */
export function decodeSc3000Pulses(pulses: ArrayLike<number>, clockHz = TAPE_REF_HZ): Sc3000Block[] {
  const bits = pulseBits(pulses, TAPE_REF_HZ / clockHz);
  const blocks: Sc3000Block[] = [];
  let ones = 0;
  for (let i = 0; i < bits.length;) {
    if (bits[i] === 1) { ones++; i++; continue; }
    if (bits[i] !== 0 || ones < LEADER_BITS) { ones = 0; i++; continue; }
    ones = 0;
    const bytes: number[] = [];
    // Start bit, eight data bits lowest first, then the stop bits.
    while (i + 9 < bits.length && bits[i] === 0) {
      let v = 0;
      let broken = false;
      for (let b = 0; b < 8; b++) {
        const bit = bits[i + 1 + b];
        if (bit < 0) broken = true;
        else v |= bit << b;
      }
      if (broken || bits[i + 9] !== 1) break;
      bytes.push(v);
      i += 10;
      // Two stop bits, or a few more; a long run of ones is the next leader.
      while (bits[i] === 1 && ones < LEADER_BITS) { ones++; i++; }
      if (ones >= LEADER_BITS) break;
      ones = 0;
    }
    if (bytes.length === 0) { i++; continue; }
    const key = KEYS[bytes[0]];
    if (!key) continue;
    const body = Uint8Array.from(bytes.slice(1));
    blocks.push({ key: bytes[0], header: key.header, type: key.type, name: key.header ? nameOf(body) : '', data: body });
  }
  return blocks;
}

function nameOf(header: Uint8Array): string {
  let name = '';
  for (const c of header.subarray(0, 16)) name += c >= 0x20 && c < 0x7F ? String.fromCharCode(c) : ' ';
  return name.trim();
}

/** Whether a file's check byte agrees: the bytes after the key add up to nothing. */
export function sc3000CheckGood(block: Sc3000Block): boolean {
  let sum = 0;
  for (const v of block.data) sum = (sum + v) & 0xFF;
  return sum === 0;
}

/** Name the blocks for the Tape pane: a header by the file it starts, a program
 *  by its size. A recording that does not decode is left as it is. */
export function tagSc3000Blocks(blocks: TapeBlock[]): void {
  for (const block of blocks) {
    if (block.kind !== 'csw') continue;
    const found = decodeSc3000Pulses(block.pulses);
    if (found.length === 0) continue;
    const headers = found.filter(b => b.header);
    const tagged = block as CswBlock;
    tagged.role = 'data';
    if (headers.length > 0) {
      tagged.label = headers.map(h => `"${h.name}"`).join(', ');
      tagged.detail = headers.map(h => h.type).filter((t, i, all) => all.indexOf(t) === i).join(', ');
    } else {
      // The check byte is not part of the program.
      const size = Math.max(0, found[0].data.length - 1);
      tagged.label = `Program (${size} bytes)`;
      tagged.detail = found[0].type;
    }
  }
}

/**
 * The signal of one block, for making tapes: `leader` one bits, the key byte and
 * the data, with the check byte that makes it all add up to nothing.
 */
export function sc3000BlockPulses(key: number, data: Uint8Array, leader = 3600): Uint32Array {
  const runs = new Runs();
  for (let i = 0; i < leader; i++) runs.bit(true);
  let sum = 0;
  const byte = (v: number): void => {
    runs.bit(false);
    for (let b = 0; b < 8; b++) runs.bit((v >> b & 1) === 1);
    runs.bit(true);
    runs.bit(true);
  };
  byte(key);
  for (const v of data) { byte(v); sum = (sum + v) & 0xFF; }
  byte(-sum & 0xFF);
  return runs.finish();
}
