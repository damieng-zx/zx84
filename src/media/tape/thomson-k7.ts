/**
 * Thomson cassette images (`.k7`): the bytes on the tape, with no header.
 *
 * There are two layouts, and a machine can only read its own. Both ROMs were
 * disassembled for them (docs/plans/thomson.md):
 *
 *   MO5     leader of `01`s, `3C 5A`, type, count, data, checksum. The count
 *           takes in itself and the checksum, 0 being 256, and data and checksum
 *           add up to 0.
 *   TO7/70  leader of `FF`s, `01 3C`, type, count, data, checksum. The count is
 *           the data's alone, and the checksum adds up type, count and data.
 *
 * Types: 0 a file's name, 1 its contents, FF its end. A name block holds an
 * 8-character name, a 3-character extension, the file's type, FF for a file
 * saved as text, and a flag for a file whose blocks each have the motor stopped
 * after them.
 *
 * Images are not all clean: emulators have left their names between blocks, some
 * keep a single byte of each leader, and games follow their standard blocks with
 * bytes only their own loader reads. So every byte plays, whether or not it is
 * part of a block, and a short leader is made whole.
 *
 * MO tape has no bytes, only bits: the ROM shifts them in until it has a leader's
 * `01`. Many images were recorded some bits out of step, and hold `80 80 9E 2D`
 * for `01 01 3C 5A`. `alignK7` puts those right.
 */

import { TAPE_REF_HZ, type CswBlock, type TapeBlock } from './tap.ts';
import {
  decodeMoChanges, decodeToLine, encodeMoBytes, encodeToBytes, ToneDemodulator,
} from './thomson-signal.ts';

/** MO: MO5 and MO6. TO: TO7, TO7/70, TO8 and TO9. */
export type K7Family = 'mo' | 'to';

export interface K7Block {
  /** Offset of its leader. */
  start: number;
  /** Offset just past its checksum. */
  end: number;
  type: number;
  data: Uint8Array;
  checksumOk: boolean;
}

export const K7_NAME = 0x00;
export const K7_END = 0xFF;

export interface K7File {
  /** `NAME.EXT` */
  name: string;
  /** 0 BASIC, 1 data, 2 machine code. */
  type: number;
  /** Saved as text. */
  text: boolean;
  /** The motor stops after each of its blocks. */
  gaps: boolean;
}

/** The standard blocks of one layout in an image, in order. */
export function splitK7(raw: Uint8Array, family: K7Family): K7Block[] {
  const image = alignK7(raw, family);
  const mo = family === 'mo';
  const leader = mo ? 0x01 : 0xFF;
  const [sync1, sync2] = mo ? [0x3C, 0x5A] : [0x01, 0x3C];
  const blocks: K7Block[] = [];
  let floor = 0;
  let at = 1;
  while (at + 3 < image.length) {
    if (image[at - 1] !== leader || image[at] !== sync1 || image[at + 1] !== sync2) { at++; continue; }
    const type = image[at + 2];
    const count = image[at + 3];
    const from = at + 4;
    // Where the checksum is; an MO block too short to have one ends at its count.
    const last = mo ? from + (count || 256) - 2 : from + count;
    if (last >= image.length) { at++; continue; }
    let sum = mo ? 0 : type + count;
    for (let i = from; i < last; i++) sum += image[i];
    let start = at - 1;
    while (start > floor && image[start - 1] === leader) start--;
    const check = last < from ? 0 : image[last];
    blocks.push({
      start, end: last + 1, type, data: image.slice(from, Math.max(from, last)),
      checksumOk: ((mo ? sum + check : sum - check) & 0xFF) === 0,
    });
    floor = last + 1;
    // The next block needs a leader byte of its own.
    at = floor + 1;
  }
  return blocks;
}

/** Which layout an image is in, or null when it has no block of either. */
export function k7Family(image: Uint8Array): K7Family | null {
  const good = (family: K7Family) => splitK7(image, family).filter((b) => b.checksumOk).length;
  const mo = good('mo'), to = good('to');
  if (mo === 0 && to === 0) return null;
  return mo >= to ? 'mo' : 'to';
}

const text = (bytes: Uint8Array) =>
  String.fromCharCode(...bytes).replace(/[^\x20-\x7E]/g, ' ').trimEnd();

/** What a name block says, or null for any other block. A wrong checksum means a
 *  game's own data that only looks like one. */
export function k7File(block: K7Block): K7File | null {
  const { type, data } = block;
  if (type !== K7_NAME || !block.checksumOk || data.length < 12) return null;
  const name = text(data.subarray(0, 8)), ext = text(data.subarray(8, 11));
  return { name: ext ? `${name}.${ext}` : name, type: data[11], text: data[12] === 0xFF, gaps: (data[13] ?? 0) !== 0 };
}

const FILE_KIND = ['BASIC', 'Data', 'Machine code'];

/** What to type to load and start a file. */
export function k7LoadCommand(file: K7File): string {
  if (file.type === 1) return 'A data file, for a program to read';
  return file.type === 2 ? `LOADM"${file.name}",,R` : `LOAD"${file.name}",R`;
}

/**
 * Blank tape before a file, after its name block and its end block, and before
 * every block of a file with gaps. An image keeps none, but the ROMs run on after a
 * block before they stop the motor, and wait for it to get going again: 0.9 s in
 * all on the MO5 and 1.1 s on the TO7/70. Their leaders last only 0.1 s.
 */
const GAP = 1.25 * TAPE_REF_HZ;
/** After a BASIC file, whose lines BASIC links up again before it stops the motor:
 *  1.2 s for 10K. */
const BASIC_GAP = 5 * TAPE_REF_HZ;

/** A run this long in loose bytes is the leader of a game's own loader. */
const LOOSE_LEADER = 8;

/**
 * An MO image with its blocks on byte boundaries; any other as it is. A block
 * moves the bytes from there on into step if its checksum is right, or if it has
 * a loader's leader: some loaders have checksums of their own. The bits left over
 * before it are made up to a byte with zeros.
 */
export function alignK7(image: Uint8Array, family: K7Family): Uint8Array {
  if (family !== 'mo') return image;
  const bits = image.length * 8;
  const byteAt = (bit: number): number => {
    const i = bit >> 3, shift = bit & 7;
    return ((((image[i] ?? 0) << 8) | (image[i + 1] ?? 0)) >> (8 - shift)) & 0xFF;
  };
  const out: number[] = [];
  let done = 0;
  const copyTo = (end: number): void => {
    for (; done < end; done += 8) out.push(byteAt(done) & (0xFF00 >> Math.min(8, end - done)));
    done = end;
  };
  let window = 0;
  for (let next = 0; next < bits; next++) {
    window = ((window << 1) | ((image[next >> 3] >> (7 - (next & 7))) & 1)) >>> 0;
    if (window !== 0x01013C5A) continue;
    const type = next + 1;
    const length = byteAt(type + 8) || 256;
    const end = type + 8 + length * 8;
    if (length < 2 || end > bits) continue;
    let sum = 0;
    for (let at = type + 16; at < end; at += 8) sum += byteAt(at);
    const good = (sum & 0xFF) === 0;
    let start = type - 32;
    while (start - 8 >= done && byteAt(start - 8) === 0x01) start -= 8;
    if (!good && type - 16 - start < LOOSE_LEADER * 8) continue;
    if ((start - done) % 8 !== 0) copyTo(start);
    window = 0;
    // Its count may be no count in a loader's own block.
    if (good) next = end - 1;
  }
  if (out.length === 0) return image;
  copyTo(bits);
  return Uint8Array.from(out);
}

/** The leader each ROM writes before a block. */
const LEADER = { mo: { byte: 0x01, count: 16 }, to: { byte: 0xFF, count: 10 } } as const;

/**
 * The bytes from one place to another, cut where the tape should pause.
 *
 * Each sound block gets a full leader. The ROMs write 16 or 10 bytes of it, but
 * some images keep only one, and BASIC is still busy with the last block when so
 * short a leader goes by. In the loose bytes, a cut comes before a leader: a
 * loader may stop the motor or clear the screen first, and only a pause gives it
 * the time. Neither machine minds one between bytes. A loader's own equal blocks
 * in a row have none: there can be over a thousand, and pauses would take longer
 * than the tape.
 */
function tapeRuns(
  image: Uint8Array, blocks: readonly K7Block[], from: number, to: number, family: K7Family,
): Uint8Array[] {
  const { byte, count } = LEADER[family];
  const out: number[][] = [[]];
  let at = from;
  const leaderAt = (i: number): number => {
    let n = 0;
    while (image[i + n] === byte) n++;
    return n;
  };
  // Where a block follows one of the same type and length.
  const inRow = new Set<number>();
  for (let i = 1; i < blocks.length; i++) {
    const last = blocks[i - 1], next = blocks[i];
    if (next.start - last.end < LOOSE_LEADER && last.type === next.type && last.data.length === next.data.length) inRow.add(next.start);
  }
  const loose = (end: number): void => {
    while (at < end) {
      const leader = leaderAt(at);
      const synced = family === 'mo' || image[at + leader] === 0x01;
      if (leader >= LOOSE_LEADER && synced && !inRow.has(at) && out[out.length - 1].length > 0) out.push([]);
      for (let n = Math.min(end - at, Math.max(1, leader)); n > 0; n--) out[out.length - 1].push(image[at++]);
    }
  };
  for (const block of blocks) {
    if (block.start < from || block.end > to || !block.checksumOk) continue;
    loose(block.start);
    const run = out[out.length - 1];
    for (let n = leaderAt(at); n < count; n++) run.push(byte);
    while (at < block.end) run.push(image[at++]);
  }
  loose(to);
  return out.map((run) => Uint8Array.from(run));
}

/** An image as deck blocks: a file's name, then its contents. */
export function parseK7(raw: Uint8Array, family: K7Family): TapeBlock[] {
  if (raw.length === 0) return [];
  const image = alignK7(raw, family);
  const encode = family === 'mo' ? encodeMoBytes : encodeToBytes;
  const gap = (length = GAP): CswBlock => {
    const block: CswBlock = {
      kind: 'csw', pulses: Uint32Array.of(length), role: 'tone', label: 'Silence',
    };
    // The TO data line rests high. On the MO only the changes count, so its
    // blocks carry on from each other's level and lose none.
    if (family === 'to') block.startLevel = 1;
    return block;
  };
  const out: TapeBlock[] = [gap()];
  const blocks = splitK7(image, family);
  const play = (from: number, to: number, label: string, detail?: string): void => {
    if (to <= from) return;
    const runs = tapeRuns(image, blocks, from, to, family).map(encode);
    // A byte ends at rest on the TO, and the MO only waits for the next change.
    for (const run of runs.slice(0, -1)) run[run.length - 1] += GAP;
    const pulses = new Uint32Array(runs.reduce((n, run) => n + run.length, 0));
    let at = 0;
    for (const run of runs) { pulses.set(run, at); at += run.length; }
    const block: CswBlock = { kind: 'csw', pulses, role: 'data', label };
    if (family === 'to') block.startLevel = 0;
    if (detail !== undefined) block.detail = detail;
    out.push(block);
  };

  let from = 0;
  for (let b = 0; b < blocks.length;) {
    const file = k7File(blocks[b]);
    if (!file) { b++; continue; }
    // Bytes before the first name block play first.
    if (blocks[b].start > from) {
      play(from, blocks[b].start, 'Data');
      out.push(gap());
    }
    play(blocks[b].start, blocks[b].end, `${FILE_KIND[file.type] ?? 'File'} "${file.name}"`, k7LoadCommand(file));
    out.push(gap());
    from = blocks[b].end;
    let next = b + 1;
    let ended = false;
    while (next < blocks.length && !ended && !k7File(blocks[next])) {
      ended = blocks[next].type === K7_END && blocks[next].checksumOk;
      if (file.gaps) {
        play(from, blocks[next].end, ended ? 'End of file' : `Block ${next - b}`, `"${file.name}"`);
        out.push(gap(ended && file.type === 0 ? BASIC_GAP : GAP));
        from = blocks[next].end;
      }
      next++;
    }
    const to = ended ? blocks[next - 1].end : next < blocks.length ? blocks[next].start : image.length;
    if (to > from) {
      play(from, to, file.gaps ? 'Data' : `${next - b - 1} ${next - b === 2 ? 'block' : 'blocks'}`, `"${file.name}" contents`);
      out.push(gap(file.type === 0 ? BASIC_GAP : GAP));
      from = to;
    }
    b = next;
  }
  play(from, image.length, 'Data');
  return out;
}

/** Listens to a machine's tape output and makes an image of it. Times are the
 *  machine's clock, with `unit` reference units to a tick. */
export interface K7Recorder {
  /** The output changed level at `t`. */
  edge(t: number): void;
  reset(): void;
  /** What has been written, or null when no standard block has. */
  image(): Uint8Array | null;
}

/** Changes kept of an MO recording: over an hour of tape. */
const MAX_CHANGES = 8_000_000;

export class MoRecorder implements K7Recorder {
  private readonly changes: number[] = [];
  constructor(private readonly unit: number) {}
  edge(t: number): void { if (this.changes.length < MAX_CHANGES) this.changes.push(t); }
  reset(): void { this.changes.length = 0; }

  image(): Uint8Array | null {
    const out: number[] = [];
    for (const bits of decodeMoChanges(this.changes, this.unit)) {
      if (bits.length < 8) continue;
      for (let i = 0; i + 8 <= bits.length; i += 8) {
        out.push(bits.subarray(i, i + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
      }
    }
    // A stray change before a block puts it out of step.
    const image = alignK7(Uint8Array.from(out), 'mo');
    return splitK7(image, 'mo').length > 0 ? image : null;
  }
}

export class ToRecorder implements K7Recorder {
  private readonly line: ToneDemodulator;
  constructor(unit: number) { this.line = new ToneDemodulator(unit); }
  edge(t: number): void { this.line.edge(t); }
  reset(): void { this.line.reset(); }

  image(): Uint8Array | null {
    const image = decodeToLine(this.line.line());
    return splitK7(image, 'to').length > 0 ? image : null;
  }
}

/** A name for a recording: its first file's. */
export function k7Filename(image: Uint8Array, family: K7Family, fallback: string): string {
  const file = splitK7(image, family).map(k7File).find((f) => f !== null);
  const name = file?.name.split('.')[0].replace(/[^A-Za-z0-9_-]/g, '');
  return `${name || fallback}.k7`;
}
