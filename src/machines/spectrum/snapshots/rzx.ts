/**
 * RZX input-recording parser (RZX format revision 0.13).
 *
 * An .rzx file is the 10-byte header ("RZX!", major, minor, DWORD flags)
 * followed by blocks, each `id(1) length(4)` where the length counts the
 * 5-byte block header too. All values are little-endian. The blocks this
 * parser reads:
 *
 *   0x10 creator     ASCIIZ[20] name, WORD major, WORD minor, custom data
 *   0x30 snapshot    DWORD flags (b0 external file, b1 compressed),
 *                    ASCIIZ[4] extension, DWORD uncompressed length, data
 *   0x80 input       DWORD frame count, BYTE reserved, DWORD T-states at the
 *                    start, DWORD flags (b0 protected, b1 compressed), frames
 *
 * Each input frame is `WORD fetch count, WORD IN count, BYTE[IN count]`: the
 * number of opcode fetches (R increments, the interrupt acknowledge excluded)
 * from one interrupt to the next, and the value every port read returned in
 * that span. An IN count of 0xFFFF repeats the previous frame's values. The
 * repeats are resolved here, so a player never sees one.
 *
 * Security blocks (0x20/0x21) are skipped, as is anything unknown. A protected
 * (encrypted) input block cannot be played and is refused.
 *
 * A file can hold several snapshot + input pairs (a multiload recorded across
 * sessions): they are returned in file order as sessions. An input block with
 * no snapshot before it carries on from the state the previous one left; an
 * input block with no frames is dropped, so every session has at least one.
 */

import { inflateZlibSync } from '@/media/tape/inflate.ts';

export interface RzxCreator {
  name: string;
  major: number;
  minor: number;
}

export interface RzxSnapshot {
  /** Lower-case snapshot extension without the dot: 'z80', 'szx', 'sna', … */
  ext: string;
  /** The snapshot image, decompressed. */
  data: Uint8Array;
}

/** One input recording block, its frames held flat for the player. */
export interface RzxInput {
  /** T-states since the interrupt at the point the recording starts. */
  tStates: number;
  frameCount: number;
  /** Opcode fetches in each frame. */
  fetches: Uint16Array;
  /** Port-read count of each frame (repeats resolved). */
  inCounts: Uint16Array;
  /** Offset of each frame's first value in `inValues`. */
  inStarts: Uint32Array;
  /** Every frame's port-read values, back to back. */
  inValues: Uint8Array;
}

export interface RzxSession {
  /** The state the recording starts from; null carries on from the session before. */
  snapshot: RzxSnapshot | null;
  input: RzxInput;
}

export interface RzxFile {
  major: number;
  minor: number;
  creator: RzxCreator | null;
  sessions: RzxSession[];
}

const SIGNATURE = [0x52, 0x5A, 0x58, 0x21]; // "RZX!"
const BLOCK_CREATOR = 0x10;
const BLOCK_SNAPSHOT = 0x30;
const BLOCK_INPUT = 0x80;
const REPEAT_FRAME = 0xFFFF;
/** A bound on what one compressed block may inflate to (a decompression-bomb guard). */
const MAX_INFLATE = 64 * 1024 * 1024;

function u16(d: Uint8Array, o: number): number { return d[o] | (d[o + 1] << 8); }
function u32(d: Uint8Array, o: number): number {
  return (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0;
}

function asciiz(d: Uint8Array, o: number, max: number): string {
  let s = '';
  for (let i = 0; i < max && d[o + i] !== 0; i++) s += String.fromCharCode(d[o + i]);
  return s;
}

/** Whether `data` starts with the RZX signature. */
export function isRzx(data: Uint8Array): boolean {
  return data.length >= 10 && SIGNATURE.every((b, i) => data[i] === b);
}

export function parseRzx(data: Uint8Array): RzxFile {
  if (!isRzx(data)) throw new Error('Not an RZX file');
  const file: RzxFile = { major: data[4], minor: data[5], creator: null, sessions: [] };

  let pendingSnapshot: RzxSnapshot | null = null;
  // The last frame's values, carried across blocks for a repeat frame that
  // opens a block.
  let prevValues = new Uint8Array(0);

  let o = 10;
  while (o + 5 <= data.length) {
    const id = data[o];
    const len = u32(data, o + 1);
    if (len < 5 || o + len > data.length) throw new Error(`RZX block 0x${id.toString(16)} overruns the file`);
    const body = data.subarray(o, o + len);

    if (id === BLOCK_CREATOR && len >= 29) {
      file.creator = { name: asciiz(body, 5, 20), major: u16(body, 0x19), minor: u16(body, 0x1B) };
    } else if (id === BLOCK_SNAPSHOT) {
      if (len < 17) throw new Error('RZX snapshot block is truncated');
      const flags = u32(body, 5);
      if (flags & 1) throw new Error('RZX snapshot refers to an external file, which is not supported');
      const ext = asciiz(body, 9, 4).toLowerCase();
      const usl = u32(body, 13);
      const payload = body.subarray(17);
      const snap = flags & 2 ? inflateZlibSync(payload, Math.min(usl, MAX_INFLATE)) : payload.slice();
      pendingSnapshot = { ext, data: snap };
    } else if (id === BLOCK_INPUT) {
      if (len < 18) throw new Error('RZX input block is truncated');
      const frameCount = u32(body, 5);
      const tStates = u32(body, 10);
      const flags = u32(body, 14);
      if (flags & 1) throw new Error('RZX recording is protected (encrypted) and cannot be played');
      const raw = flags & 2 ? inflateZlibSync(body.subarray(18), MAX_INFLATE) : body.subarray(18);
      const input = parseFrames(raw, frameCount, tStates, prevValues);
      if (input.frameCount > 0) {
        const last = input.frameCount - 1;
        prevValues = input.inValues.slice(input.inStarts[last], input.inStarts[last] + input.inCounts[last]);
      }
      // A block with no frames plays nothing: a snapshot before it stays
      // pending for the next block.
      if (input.frameCount > 0) {
        if (file.sessions.length === 0 && pendingSnapshot === null) {
          throw new Error('RZX recording has no snapshot to start from');
        }
        file.sessions.push({ snapshot: pendingSnapshot, input });
        pendingSnapshot = null;
      }
    }
    // 0x20/0x21 security blocks and anything unknown: skipped.
    o += len;
  }

  if (file.sessions.length === 0) throw new Error('RZX file holds no input recording');
  return file;
}

function parseFrames(raw: Uint8Array, frameCount: number, tStates: number, prevValues: Uint8Array): RzxInput {
  const fetches = new Uint16Array(frameCount);
  const inCounts = new Uint16Array(frameCount);
  const inStarts = new Uint32Array(frameCount);

  // First pass: sizes, so the values go into one buffer.
  let total = 0;
  let prevCount = prevValues.length;
  let o = 0;
  for (let f = 0; f < frameCount; f++) {
    if (o + 4 > raw.length) throw new Error(`RZX input block ends at frame ${f} of ${frameCount}`);
    const n = u16(raw, o + 2);
    const count = n === REPEAT_FRAME ? prevCount : n;
    o += 4 + (n === REPEAT_FRAME ? 0 : n);
    if (o > raw.length) throw new Error(`RZX input block ends inside frame ${f}`);
    total += count;
    prevCount = count;
  }

  const inValues = new Uint8Array(total);
  let w = 0;
  let prevStart = -1;   // -1: the previous frame's values are in prevValues
  prevCount = prevValues.length;
  o = 0;
  for (let f = 0; f < frameCount; f++) {
    fetches[f] = u16(raw, o);
    const n = u16(raw, o + 2);
    o += 4;
    inStarts[f] = w;
    if (n === REPEAT_FRAME) {
      if (prevStart < 0) inValues.set(prevValues, w);
      else inValues.copyWithin(w, prevStart, prevStart + prevCount);
      inCounts[f] = prevCount;
    } else {
      inValues.set(raw.subarray(o, o + n), w);
      inCounts[f] = n;
      prevCount = n;
      o += n;
    }
    prevStart = w;
    w += inCounts[f];
  }

  return { tStates, frameCount, fetches, inCounts, inStarts, inValues };
}
