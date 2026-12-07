/**
 * TRS-80 cassette images (`.cas`) and the 500-baud cassette signal.
 *
 * A `.cas` file (Tim Mann's format, written by xtrs and most TRS-80 tools) is
 * the decoded bit stream off the tape, packed MSB first, with the leader and
 * sync byte included and no header. A 500-baud (Level II) file starts with
 * its leader of 0x00 bytes and the sync byte 0xA5; a 1500-baud (Model III
 * "high") file starts with 0x55 bytes and syncs on 0x7F.
 *
 * The 500-baud signal (TRS-80 Technical Reference Handbook, Model I): a 2 ms
 * cell per bit, every cell opening with a clock pulse, and a 1 adding a
 * second pulse 1 ms in. A pulse is a positive swing then a negative one, each
 * 128 µs, which is what the Level II ROM's own CSAVE writes through port 0xFF
 * (01 for 227 T-states, 10 for 227, then 00). The deck carries the positive
 * swing as a high level and the negative one and the rest as low; the
 * machine's input flip-flop sets where the level falls, as the signal swings
 * negative (machines/trs80/cassette.ts).
 *
 * The 1500-baud signal (Model III ROM, its writer at 3335): one cycle a bit,
 * a positive half then a negative half, so a rising edge starts every bit.
 * A 1 lasts about 376 µs and a 0 about 752 µs, and the reader times the gap
 * between rising edges against a threshold between them. A 1500-baud tape
 * starts with 256 leader bytes of 0x55 and the sync byte 0x7F; after it,
 * every byte goes out as a 0 start bit then its eight bits, MSB first. The
 * `.cas` keeps that bit stream as it is, start bits included, so past the
 * sync byte its bytes are not byte-aligned to the data.
 *
 * What is on a tape, after the sync byte (trs-80.com file formats page):
 *
 *   SYSTEM  0x55, a 6-character name, then blocks of 0x3C, a length (0 means
 *           256), the load address LSB first, the data and a checksum, ending
 *           with 0x78 and the entry address
 *   BASIC   0xD3 0xD3 0xD3, a 1-character name, then the tokenised program
 */

import type { CswBlock, PauseBlock, TapeBlock } from './tap.ts';

/** Pulse lengths are in 3.5 MHz reference T-states (see `TAPE_REF_HZ`). */
const US = 3.5;
/** The positive swing of a pulse. */
const PULSE = Math.round(128 * US);
/**
 * Bit timing as the Level II ROM's own CSAVE writes it, measured off its
 * port 0xFF output (Model I clock, 1.7745 MHz): clock pulses 3570 T-states
 * apart within a byte, a 1's data pulse 1780 T-states after its clock, about
 * 130 T-states more between bytes, and some 2020 more after the sync byte,
 * while CSAVE works out the file name. The gaps are not decoration: CLOAD
 * spends that time after the sync byte running NEW, and on exact 2 ms cells
 * it comes back too late to catch the first header bit.
 */
const CELL = Math.round(2012 * US);
const DATA_AT = Math.round(1003 * US);
const BYTE_GAP = Math.round(73 * US);
const SYNC_GAP = Math.round(1141 * US);
/** Silence before the first leader, so the ROM sees the motor settle first. */
const LEAD_IN = Math.round(500_000 * US);

/** The 500-baud leader and sync byte. */
export const CAS_LEADER = 0x00;
export const CAS_SYNC = 0xA5;
/** A 1500-baud file's first byte, and its sync byte. */
export const CAS_HIGH_LEADER = 0x55;
export const CAS_HIGH_SYNC = 0x7F;
/** 1500 baud: the halves of a 1 and of a 0. */
const HIGH_ONE_HALF = Math.round(188 * US);
const HIGH_ZERO_HALF = Math.round(376 * US);

/** What one file on a tape is, as far as the bytes after its sync say. */
export interface Trs80CasFile {
  /** Offset of the file's leader in the image. */
  start: number;
  /** Offset of its sync byte, or -1 for data with no recognisable leader. */
  sync: number;
  /** Offset just past the file's last byte. */
  end: number;
  kind: 'system' | 'basic' | 'data';
  /** The name stored on tape: six characters for SYSTEM, one for BASIC. */
  name: string;
}

/** True for a 1500-baud (Model III high-speed) image. */
export function isHighSpeedCas(data: Uint8Array): boolean {
  return data.length > 0 && data[0] === CAS_HIGH_LEADER;
}

/** Name text off the tape: printable ASCII, padding trimmed. */
function tapeName(data: Uint8Array, from: number, len: number): string {
  let s = '';
  for (let i = from; i < Math.min(data.length, from + len); i++) {
    const c = data[i];
    s += c >= 0x20 && c < 0x7F ? String.fromCharCode(c) : '';
  }
  return s.trimEnd();
}

/**
 * Split a 500-baud image into its files. A file starts where a run of leader
 * bytes (at least 16 0x00s) meets the sync byte; it runs to the next such
 * leader, or the end of the image.
 */
export function splitCasFiles(data: Uint8Array): Trs80CasFile[] {
  const syncs: { start: number; sync: number }[] = [];
  let zeros = 0;
  let runStart = 0;
  for (let i = 0; i < data.length; i++) {
    const b = data[i];
    if (b === CAS_LEADER) {
      if (zeros === 0) runStart = i;
      zeros++;
      continue;
    }
    if (b === CAS_SYNC && zeros >= 16) syncs.push({ start: runStart, sync: i });
    zeros = 0;
  }
  // An image that is all data with no recognisable leader still plays.
  if (syncs.length === 0) return data.length > 0 ? [{ start: 0, sync: -1, end: data.length, kind: 'data', name: '' }] : [];
  if (syncs[0].start > 0) syncs[0].start = 0;
  return syncs.map((s, i) => {
    const end = i + 1 < syncs.length ? syncs[i + 1].start : data.length;
    const body = s.sync + 1;
    const at = { start: s.start, sync: s.sync, end };
    if (data[body] === 0x55) return { ...at, kind: 'system', name: tapeName(data, body + 1, 6) };
    if (data[body] === 0xD3 && data[body + 1] === 0xD3 && data[body + 2] === 0xD3) {
      return { ...at, kind: 'basic', name: tapeName(data, body + 3, 1) };
    }
    return { ...at, kind: 'data', name: '' };
  });
}

/** The 500-baud pulse train for `bytes`: lengths alternating high (a pulse's
 *  positive swing) and low (the rest of the gap), starting high. `sync` is
 *  the index of the sync byte, which CSAVE follows with a longer pause. */
function encode500(bytes: Uint8Array, sync: number): Uint32Array {
  let ones = 0;
  for (const b of bytes) for (let v = b; v; v &= v - 1) ones++;
  const bits = bytes.length * 8;
  const out = new Uint32Array((bits + ones) * 2);
  let n = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    for (let bit = 7; bit >= 0; bit--) {
      // The last cell of a byte runs on into the gap before the next one.
      const cell = CELL + (bit > 0 ? 0 : i === sync ? SYNC_GAP : BYTE_GAP);
      out[n++] = PULSE;
      if ((b >> bit) & 1) {
        out[n++] = DATA_AT - PULSE;
        out[n++] = PULSE;
        out[n++] = cell - DATA_AT - PULSE;
      } else {
        out[n++] = cell - PULSE;
      }
    }
  }
  return out;
}

const describe = (f: Trs80CasFile): { label: string; detail: string } => {
  if (f.kind === 'system') return { label: `SYSTEM "${f.name}"`, detail: 'machine code: SYSTEM, then the name' };
  if (f.kind === 'basic') return { label: `BASIC "${f.name}"`, detail: 'BASIC program: CLOAD' };
  return { label: 'Data', detail: '' };
};

/** The 1500-baud signal for a bit stream, MSB first: each bit a high half
 *  then a low half (lengths alternating, starting high). */
function encode1500(bytes: Uint8Array): Uint32Array {
  const out = new Uint32Array(bytes.length * 16);
  let n = 0;
  for (const b of bytes) {
    for (let bit = 7; bit >= 0; bit--) {
      const half = (b >> bit) & 1 ? HIGH_ONE_HALF : HIGH_ZERO_HALF;
      out[n++] = half;
      out[n++] = half;
    }
  }
  return out;
}

/**
 * A `.cas` image as deck blocks: half a second of silence, then the signal.
 * A 500-baud image gets a block of pulses per file. The files play as one
 * unbroken signal, as they were recorded: where one file ends and the next
 * one's leader begins is only a guess when the first ends in zero bytes
 * (splitCasFiles), so a gap there could cut a file short. A 1500-baud image
 * is one block; only a Model III reads one (`highSpeed`), so it throws
 * otherwise.
 */
export function parseTrs80Cas(data: Uint8Array, highSpeed = false): TapeBlock[] {
  if (isHighSpeedCas(data)) {
    if (!highSpeed) throw new Error('This is a 1500-baud tape, which only a Model III can read');
    return [
      { kind: 'csw', pulses: Uint32Array.of(LEAD_IN), startLevel: 0, role: 'tone', label: 'Silence' },
      { kind: 'csw', pulses: encode1500(data), startLevel: 1, role: 'data', label: '1500 baud', detail: 'Model III high speed: answer H at Cass?' },
      { kind: 'pause', duration: 500 },
    ];
  }
  const files = splitCasFiles(data);
  const blocks: TapeBlock[] = [];
  if (files.length > 0) {
    blocks.push({ kind: 'csw', pulses: Uint32Array.of(LEAD_IN), startLevel: 0, role: 'tone', label: 'Silence' });
  }
  for (const f of files) {
    const { label, detail } = describe(f);
    const body: CswBlock = {
      kind: 'csw', pulses: encode500(data.subarray(f.start, f.end), f.sync - f.start), startLevel: 1, role: 'data', label, detail,
    };
    blocks.push(body);
  }
  const tail: PauseBlock = { kind: 'pause', duration: 500 };
  if (blocks.length > 0) blocks.push(tail);
  return blocks;
}

/**
 * Read back a 500-baud recording: `pulses` are the T-states at which each
 * positive swing began, `tPerMs` the machine's T-states per millisecond.
 *
 * Within a run, each clock pulse is followed either by a data pulse about
 * 1 ms later (a 1) or by the next clock pulse about 2 ms later (a 0). A gap
 * of more than 8 ms ends the run. In each run the bits before the first 1 are
 * leader; the first 1 starts the sync byte, so bytes are framed from there.
 * Every run becomes a file with a standard 256-byte leader. Returns null when
 * nothing was written.
 */
export function decodeTrs80Recording(pulses: ArrayLike<number>, tPerMs: number): Uint8Array | null {
  const gap = 8 * tPerMs;
  const dataMin = 0.5 * tPerMs;
  const dataMax = 1.5 * tPerMs;
  const files: number[][] = [];

  let i = 0;
  while (i < pulses.length) {
    const bits: number[] = [];
    while (i < pulses.length) {
      const clock = pulses[i];
      const next = i + 1 < pulses.length ? pulses[i + 1] : Infinity;
      const dt = next - clock;
      if (dt > dataMin && dt < dataMax) {
        bits.push(1);
        i += 2;
        const after = i < pulses.length ? pulses[i] : Infinity;
        if (after - next > gap) break;
      } else {
        bits.push(0);
        i += 1;
        if (dt > gap) break;
      }
    }
    const first = bits.indexOf(1);
    if (first < 0) continue;
    const bytes: number[] = new Array(256).fill(CAS_LEADER);
    for (let b = first; b + 8 <= bits.length; b += 8) {
      let v = 0;
      for (let k = 0; k < 8; k++) v = (v << 1) | bits[b + k];
      bytes.push(v);
    }
    // A run that never got past its sync byte carries nothing.
    if (bytes.length > 257) files.push(bytes);
  }
  if (files.length === 0) return null;
  return Uint8Array.from(files.flat());
}

/**
 * Read back a 1500-baud recording. `pulses` are the T-states at which each
 * positive swing began: the writer ends every bit by swinging positive, so
 * the gap from one to the next is one bit, short for a 1 and long for a 0
 * (the threshold sits between 376 and 752 µs). A gap of more than 8 ms ends
 * a run. The first bit of a run is lost (it started from rest), which the
 * leader can spare: each run is re-framed on its sync byte 0x7F and written
 * as 256 leader bytes, the sync, then the bits after it as they came, start
 * bits included, packed MSB first and padded with zeros. Null when nothing
 * was written.
 */
export function decodeTrs80HighRecording(pulses: ArrayLike<number>, tPerMs: number): Uint8Array | null {
  const gap = 8 * tPerMs;
  const threshold = 0.564 * tPerMs;
  const files: number[][] = [];
  let i = 0;
  while (i + 1 < pulses.length) {
    const bits: number[] = [];
    for (; i + 1 < pulses.length; i++) {
      const dt = pulses[i + 1] - pulses[i];
      if (dt > gap) { i++; break; }
      bits.push(dt < threshold ? 1 : 0);
    }
    // The sync byte: 0x7F after at least a byte of leader.
    let sync = -1;
    for (let b = 8; b + 8 <= bits.length; b++) {
      let v = 0;
      for (let k = 0; k < 8; k++) v = (v << 1) | bits[b + k];
      if (v === CAS_HIGH_SYNC) { sync = b + 8; break; }
    }
    if (sync < 0 || sync >= bits.length) continue;
    const out: number[] = new Array(256).fill(CAS_HIGH_LEADER);
    out.push(CAS_HIGH_SYNC);
    for (let b = sync; b < bits.length; b += 8) {
      let v = 0;
      for (let k = 0; k < 8; k++) v = (v << 1) | (bits[b + k] ?? 0);
      out.push(v);
    }
    files.push(out);
  }
  if (files.length === 0) return null;
  return Uint8Array.from(files.flat());
}

/** True when a recording's pulses come faster than 500 baud's 1 ms. */
export function isHighSpeedRecording(pulses: ArrayLike<number>, tPerMs: number): boolean {
  let fast = 0, slow = 0;
  for (let i = 1; i < Math.min(pulses.length, 257); i++) {
    const dt = pulses[i] - pulses[i - 1];
    if (dt < 0.9 * tPerMs) fast++;
    else if (dt < 8 * tPerMs) slow++;
  }
  return fast > slow;
}
