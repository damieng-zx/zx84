/**
 * TRS-80 Color Computer cassette images (`.cas`) and the CoCo's tape signal.
 * Unrelated to the TRS-80 Model I/III `.cas` (trs80-cas.ts).
 *
 * A CoCo `.cas` is the byte stream as it sits on the tape, leaders included,
 * with no header. Color BASIC 1.2 shows the layout. Its block writer ($A7F4)
 * sends a `$3C` sync byte, the block type, the length, that many data bytes
 * and a checksum (the sum of type, length and data, modulo 256), then a `$55`.
 * Its block reader ($A70B) hunts bit by bit for the `$3C`, then reads the rest
 * the same way. A file is a name block (type 0, 15 bytes: an 8-character
 * name, the file type 0 BASIC / 1 data / 2 machine code, an ASCII flag, a gap
 * flag, then the exec and load addresses, high byte first), data blocks
 * (type 1) and an end-of-file block (type `$FF`), each after a leader of
 * `$55` bytes.
 *
 * The signal: every bit is one sine cycle, LSB first, starting at the
 * midpoint and rising. The ROM's writer ($A82A) steps the DAC through a
 * 36-entry sine table for a 0 and through every other entry for a 1, so a 0
 * is about 1200 Hz and a 1 about 2400 Hz. Its reader ($A755) times one cycle
 * from rising edge to rising edge and calls it a 1 when it is shorter than
 * the threshold at $8F. The deck carries the positive half as a high level.
 */

import { TAPE_REF_HZ, type CswBlock, type TapeBlock } from './tap.ts';

/** The leader byte and the sync byte. */
export const COCO_CAS_LEADER = 0x55;
export const COCO_CAS_SYNC = 0x3C;
/** Block types. */
export const COCO_BLOCK_NAME = 0x00;
export const COCO_BLOCK_DATA = 0x01;
export const COCO_BLOCK_EOF = 0xFF;

/** Half-cycle lengths of a 1 (2400 Hz) and a 0 (1200 Hz), in reference
 *  T-states, kept fractional so a long run does not drift. */
const HALF_ONE = TAPE_REF_HZ / 4800;
const HALF_ZERO = TAPE_REF_HZ / 2400;
/** Silence before the tape starts, and after a name block (CSAVE pauses
 *  there while CLOAD prints the name it found). */
const LEAD_IN = Math.round(TAPE_REF_HZ * 0.5);
const NAME_GAP = Math.round(TAPE_REF_HZ * 0.5);
/** Blank tape before each file after the first. CSAVE closes the relay and
 *  waits before it writes a leader, and CLOAD waits as long before it
 *  listens: Color BASIC 1.2's CSRDON and WRTLDR count X down from <$8A (0
 *  after reset, so 65536 turns of LEAX -1,X / BNE, about 0.59 s at the slow
 *  rate). A `.cas` keeps no blank, so without this the wait runs through
 *  most of the next file's leader and the reader misses its name block. */
const FILE_GAP = Math.round(TAPE_REF_HZ * 1);

/** One block as it sits in the image. A recording can slip by a bit or
 *  two, leaving blocks off byte alignment; the ROM finds them anyway (it
 *  hunts for the sync byte bit by bit), so the exact place is kept in bits,
 *  and the byte offsets are rounded outwards. */
export interface CocoCasBlock {
  /** Offset of its leader (or of the sync byte when it has none). */
  start: number;
  /** Offset of the byte its sync byte starts in. */
  sync: number;
  /** Offset just past its checksum, and its trailing `$55` if there is one. */
  end: number;
  /** Bit offset of the sync byte (bit 0 of byte n is bit 8n; bits go to tape
   *  LSB first). */
  syncBit: number;
  /** Bit offset just past the checksum. */
  endBit: number;
  type: number;
  data: Uint8Array;
  checksumOk: boolean;
}

/** What a name block says about its file. */
export interface CocoCasFile {
  name: string;
  /** 0 BASIC, 1 data, 2 machine code. */
  fileType: number;
  ascii: boolean;
  gaps: boolean;
  exec: number;
  load: number;
}

/** The eight bits from bit offset `bit`, LSB first; -1 past the end. */
function bitsAt(data: Uint8Array, bit: number): number {
  const at = bit >> 3;
  if (at >= data.length) return -1;
  const shift = bit & 7;
  if (shift === 0) return data[at];
  if (at + 1 >= data.length) return -1;
  return ((data[at] | (data[at + 1] << 8)) >> shift) & 0xFF;
}

/** One bit, or -1 past the end. */
function bitAt(data: Uint8Array, bit: number): number {
  return bit >> 3 < data.length ? (data[bit >> 3] >> (bit & 7)) & 1 : -1;
}

/** Leader is the 1-0 tone, at any alignment: bits that alternate. */
const LEADER_BITS = 16;
/** Bits a slip may leave between the leader and the sync byte. */
const LEADER_SLACK = 16;

/** True when `[from, to)` alternates 1-0. */
function alternates(data: Uint8Array, from: number, to: number): boolean {
  for (let b = from + 1; b < to; b++) if (bitAt(data, b) === bitAt(data, b - 1)) return false;
  return true;
}

/** Where the leader before a sync byte at `syncBit` starts: LEADER_BITS of
 *  1-0 ending within LEADER_SLACK bits of it, extended back as far as it
 *  goes, not before `floor`. -1 when there is none. */
function leaderBefore(data: Uint8Array, syncBit: number, floor: number): number {
  for (let gap = 0; gap <= LEADER_SLACK; gap++) {
    const to = syncBit - gap;
    const from = to - LEADER_BITS;
    if (from < floor) return -1;
    if (!alternates(data, from, to)) continue;
    let start = from;
    while (start - 1 >= floor && bitAt(data, start - 1) !== bitAt(data, start)) start--;
    return start;
  }
  return -1;
}

/**
 * The blocks in an image, in order, as Color BASIC reads them. The reader
 * hunts bit by bit for the `$3C` sync byte, then takes the type, the length,
 * the data and the checksum from there. Within a file it hunts from just
 * after the last block's checksum, so the next sync byte at any bit offset is
 * the next block, leader or none (some tapes run their blocks back to back).
 * A file's name block, and the data after it, are found only after a leader
 * (CSRDON syncs on the 1-0 tone first), so there the sync byte needs leader
 * before it: alternating bits, at any alignment, ending a few bits before it
 * (a recording can drop a bit in the last leader byte). Bytes that make no
 * block (a cut-off end) are left out of the list but still play.
 */
export function splitCocoCas(data: Uint8Array): CocoCasBlock[] {
  const blocks: CocoCasBlock[] = [];
  const bits = data.length * 8;
  let bit = 0;
  // The last block's checksum end, and its end with its trailing $55: the
  // trailer stays the last block's, but may be the only leader before the next.
  let prevEnd = 0;
  let floor = 0;
  // The tape's start, and after a name block or an end-of-file block: CSRDON.
  let needLeader = true;
  while (bit + 24 <= bits) {
    if (bitsAt(data, bit) !== COCO_CAS_SYNC || (needLeader && leaderBefore(data, bit, prevEnd) < 0)) {
      bit++;
      continue;
    }
    const syncBit = bit;
    const type = bitsAt(data, syncBit + 8);
    const len = bitsAt(data, syncBit + 16);
    const checksumBit = syncBit + 24 + 8 * len;
    if (len < 0 || checksumBit + 8 > bits) break;
    let sum = (type + len) & 0xFF;
    const body = new Uint8Array(len);
    for (let k = 0; k < len; k++) {
      body[k] = bitsAt(data, syncBit + 24 + 8 * k);
      sum = (sum + body[k]) & 0xFF;
    }
    const checksumOk = bitsAt(data, checksumBit) === sum;
    const endBit = checksumBit + 8;
    const found = leaderBefore(data, syncBit, floor);
    const leader = found < 0 ? syncBit : found;
    const trailer = bitsAt(data, endBit) === COCO_CAS_LEADER ? 8 : 0;
    blocks.push({
      // Not into a byte the last block ends in, so runs cut here never overlap.
      start: Math.min(syncBit >> 3, Math.max(leader >> 3, Math.ceil(floor / 8))), sync: syncBit >> 3, end: Math.min(data.length, Math.ceil((endBit + trailer) / 8)),
      syncBit, endBit, type, data: body, checksumOk,
    });
    prevEnd = endBit;
    floor = endBit + trailer;
    needLeader = type === COCO_BLOCK_NAME || type === 0xFF;
    bit = endBit;
  }
  return blocks;
}

/** A name block's fields, or null when it is too short to be one. */
export function cocoNameBlock(block: CocoCasBlock): CocoCasFile | null {
  const d = block.data;
  if (block.type !== COCO_BLOCK_NAME || d.length < 15) return null;
  let name = '';
  for (let k = 0; k < 8; k++) name += d[k] >= 0x20 && d[k] < 0x7F ? String.fromCharCode(d[k]) : ' ';
  return {
    name: name.trimEnd(),
    fileType: d[8],
    ascii: d[9] !== 0,
    gaps: d[10] !== 0,
    exec: (d[11] << 8) | d[12],
    load: (d[13] << 8) | d[14],
  };
}

const FILE_KIND = ['BASIC', 'Data', 'Machine code'];

/** What to type for a file of this type. */
export function cocoLoadCommand(file: CocoCasFile): string {
  if (file.fileType === 2) return `CLOADM"${file.name}" then EXEC`;
  if (file.fileType === 1) return 'OPEN "I",#-1 and INPUT #-1 (a data file)';
  return `CLOAD"${file.name}" then RUN`;
}

/** The signal for `bytes`: half-cycle lengths alternating high and low,
 *  starting high, LSB first. */
export function encodeCocoBytes(bytes: Uint8Array): Uint32Array {
  const out = new Uint32Array(bytes.length * 16);
  let n = 0;
  let exact = 0;
  let done = 0;
  for (const b of bytes) {
    for (let bit = 0; bit < 8; bit++) {
      const half = (b >> bit) & 1 ? HALF_ONE : HALF_ZERO;
      for (let h = 0; h < 2; h++) {
        exact += half;
        const t = Math.round(exact);
        out[n++] = t - done;
        done = t;
      }
    }
  }
  return out;
}

const silence = (len: number): CswBlock =>
  ({ kind: 'csw', pulses: Uint32Array.of(len), startLevel: 0, role: 'tone', label: 'Silence' });

/** Where a deck block's pulses came from: the image and the byte range they
 *  encode, 16 pulses a byte. Kept beside the blocks (not in them) so the
 *  shared deck types stay as they are; the fast loader reads it. */
export interface CocoCasRun {
  readonly image: Uint8Array;
  readonly from: number;
  readonly to: number;
}

const runs = new WeakMap<TapeBlock, CocoCasRun>();

/** The bytes a block of `parseCocoCas` plays, or undefined for silence and
 *  for blocks from elsewhere. */
export function cocoCasRun(block: TapeBlock | undefined): CocoCasRun | undefined {
  return block ? runs.get(block) : undefined;
}

/** Pulses a byte takes: eight bits of one cycle each. */
export const COCO_PULSES_PER_BYTE = 16;

/**
 * A `.cas` image as deck blocks: half a second of silence, then each file
 * from its name block to its end-of-file block, with CSAVE's pause after the
 * name block. An image whose blocks cannot be found plays as one run.
 */
export function parseCocoCas(data: Uint8Array): TapeBlock[] {
  if (data.length === 0) return [];
  const blocks = splitCocoCas(data);
  const out: TapeBlock[] = [silence(LEAD_IN)];
  const push = (from: number, to: number, label: string, detail?: string) => {
    const block: CswBlock = { kind: 'csw', pulses: encodeCocoBytes(data.subarray(from, to)), startLevel: 1, role: 'data', label };
    if (detail !== undefined) block.detail = detail;
    runs.set(block, { image: data, from, to });
    out.push(block);
  };
  if (blocks.length === 0) {
    push(0, data.length, 'Data', 'no CoCo blocks found');
    return out;
  }
  let from = 0;
  for (let b = 0; b < blocks.length; b++) {
    const block = blocks[b];
    const file = cocoNameBlock(block);
    if (file === null) continue;
    // The name block, then its file's blocks up to the next name block.
    const startAt = b === 0 ? 0 : Math.max(block.start, from);
    if (startAt > from) push(from, startAt, 'Data');
    if (b > 0) out.push(silence(FILE_GAP));
    push(startAt, block.end, `${FILE_KIND[file.fileType] ?? 'File'} "${file.name}"`, cocoLoadCommand(file));
    out.push(silence(NAME_GAP));
    let next = b + 1;
    while (next < blocks.length && cocoNameBlock(blocks[next]) === null) next++;
    const endAt = next < blocks.length ? blocks[next].start : data.length;
    const count = next - b - 1;
    if (endAt > block.end) push(block.end, endAt, `${count} block${count === 1 ? '' : 's'}`, `"${file.name}" contents`);
    from = Math.max(endAt, block.end);
    b = next - 1;
  }
  if (from < data.length) push(from, data.length, 'Data');
  return out;
}

/** Rising edges further apart than this end a burst: a 0's cycle is about
 *  0.9 ms as CSAVE writes it, and the ROM's pauses between blocks (summing
 *  the next block's checksum) are some 3 ms. */
const GAP_MS = 1.25;
/** A cycle shorter than this is a 1: midway between 417 µs (2400 Hz) and
 *  833 µs (1200 Hz). */
const ONE_BELOW_US = 625;

/**
 * Bytes from what the machine wrote: the clock times of each rising crossing
 * of the DAC's midpoint, as the cassette records them. Each burst (the
 * writing between gaps) is cut into bits by its cycle lengths and aligned on
 * its own leader: the first place eight bits read `$55` and are followed,
 * after more leader, by the `$3C` sync. Returns null when no block was written.
 */
export function decodeCocoRecording(rises: ArrayLike<number>, clockHz: number): Uint8Array | null {
  const gap = clockHz * GAP_MS / 1000;
  const oneBelow = clockHz * ONE_BELOW_US / 1_000_000;
  const out: number[] = [];
  let bits: number[] = [];
  const flush = (): void => {
    const bytes = alignBurst(bits);
    for (const b of bytes) out.push(b);
    bits = [];
  };
  for (let k = 1; k < rises.length; k++) {
    const dt = rises[k] - rises[k - 1];
    if (dt > gap) { flush(); continue; }
    bits.push(dt < oneBelow ? 1 : 0);
  }
  flush();
  if (out.length === 0 || splitCocoCas(Uint8Array.from(out)).length === 0) return null;
  return Uint8Array.from(out);
}

function byteAt(bits: number[], at: number): number {
  let v = 0;
  for (let k = 0; k < 8; k++) v |= bits[at + k] << k;
  return v;
}

/**
 * A burst's bytes from the bit offset where its leader leads to a sync. A
 * burst that is only leader (CSAVE writes a file's leader, then pauses to sum
 * the first block before writing it) is kept as its run of `$55`s: CLOAD needs
 * that leader to find the block again after the name block.
 */
function alignBurst(bits: number[]): number[] {
  const from = (at: number, leaderOnly: boolean): number[] => {
    const out: number[] = [];
    for (let p = at; p + 8 <= bits.length; p += 8) {
      const b = byteAt(bits, p);
      if (leaderOnly && b !== COCO_CAS_LEADER) break;
      out.push(b);
    }
    return out;
  };
  let longestAt = -1, longest = 0;
  for (let at = 0; at + 16 <= bits.length; at++) {
    if (byteAt(bits, at) !== COCO_CAS_LEADER) continue;
    let k = at + 8;
    while (k + 8 <= bits.length && byteAt(bits, k) === COCO_CAS_LEADER) k += 8;
    if (k + 8 <= bits.length && byteAt(bits, k) === COCO_CAS_SYNC) return from(at, false);
    const run = (k - at) / 8;
    if (run > longest) { longest = run; longestAt = at; }
  }
  // No sync: the burst's longest run of leader, if it is a leader at all.
  return longest >= 2 ? from(longestAt, true) : [];
}
