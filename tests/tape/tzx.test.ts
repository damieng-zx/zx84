import { describe, it, expect } from 'vitest';
import { deflateSync } from 'node:zlib';
import { parseTZX } from '@/media/tape/tzx.ts';
import type {
  TapeBlock,
  DataBlock,
  ToneBlock,
  PulsesBlock,
  PauseBlock,
  DirectBlock,
  SetLevelBlock,
  GroupStartBlock,
  TextBlock,
  ArchiveInfoBlock,
  CswBlock,
} from '@/media/tape/tap.ts';

// ── Builder helpers ────────────────────────────────────────────────────────

const TZX_MAGIC = [0x5A, 0x58, 0x54, 0x61, 0x70, 0x65, 0x21, 0x1A];

function header(major = 1, minor = 20): number[] {
  return [...TZX_MAGIC, major, minor];
}

function w16(v: number): number[] {
  return [v & 0xFF, (v >> 8) & 0xFF];
}
function w24(v: number): number[] {
  return [v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF];
}
function w32(v: number): number[] {
  return [v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF, (v >>> 24) & 0xFF];
}

function bytesOf(s: string): number[] {
  return [...s].map((c) => c.charCodeAt(0));
}

function tzx(...parts: number[][]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

/** Build a standard-speed data block (0x10): pause + length + flag+payload+checksum. */
function block10(pauseMs: number, flag: number, payload: number[]): number[] {
  let cs = flag;
  for (const b of payload) cs ^= b;
  return [
    0x10,
    ...w16(pauseMs),
    ...w16(1 + payload.length + 1),
    flag,
    ...payload,
    cs & 0xFF,
  ];
}

/** Build a turbo-speed data block (0x11) with all timings explicit. */
function block11(opts: {
  pilotPulse?: number;
  syncPulse1?: number;
  syncPulse2?: number;
  bit0Pulse?: number;
  bit1Pulse?: number;
  pilotCount?: number;
  usedBits?: number;
  pause?: number;
  flag: number;
  payload: number[];
}): number[] {
  const {
    pilotPulse = 2168, syncPulse1 = 667, syncPulse2 = 735,
    bit0Pulse = 855, bit1Pulse = 1710, pilotCount = 3223,
    usedBits = 8, pause = 1000, flag, payload,
  } = opts;
  let cs = flag;
  for (const b of payload) cs ^= b;
  const raw = [flag, ...payload, cs & 0xFF];
  return [
    0x11,
    ...w16(pilotPulse), ...w16(syncPulse1), ...w16(syncPulse2),
    ...w16(bit0Pulse), ...w16(bit1Pulse), ...w16(pilotCount),
    usedBits,
    ...w16(pause),
    ...w24(raw.length),
    ...raw,
  ];
}

function block12(pulseLen: number, count: number): number[] {
  return [0x12, ...w16(pulseLen), ...w16(count)];
}

function block13(lengths: number[]): number[] {
  return [0x13, lengths.length, ...lengths.flatMap(w16)];
}

function block14(bit0: number, bit1: number, usedBits: number, pause: number, data: number[]): number[] {
  return [
    0x14, ...w16(bit0), ...w16(bit1), usedBits, ...w16(pause),
    ...w24(data.length), ...data,
  ];
}

function block15(tStatesPerSample: number, pause: number, usedBits: number, data: number[]): number[] {
  return [
    0x15, ...w16(tStatesPerSample), ...w16(pause), usedBits,
    ...w24(data.length), ...data,
  ];
}

function block20(duration: number): number[] {
  return [0x20, ...w16(duration)];
}

function block21(name: string): number[] {
  const n = bytesOf(name);
  return [0x21, n.length, ...n];
}

function block22(): number[] { return [0x22]; }

function block23(relativeOffset: number): number[] {
  // Encode signed 16-bit relative offset
  const v = relativeOffset < 0 ? 0x10000 + relativeOffset : relativeOffset;
  return [0x23, ...w16(v)];
}

function block24(repetitions: number): number[] {
  return [0x24, ...w16(repetitions)];
}
function block25(): number[] { return [0x25]; }

function block26(offsets: number[]): number[] {
  return [0x26, ...w16(offsets.length), ...offsets.flatMap(w16)];
}
function block27(): number[] { return [0x27]; }

function block2A(): number[] { return [0x2A, ...w32(0)]; }

function block2B(level: number): number[] {
  return [0x2B, ...w32(1), level & 1];
}

function block30(text: string): number[] {
  const t = bytesOf(text);
  return [0x30, t.length, ...t];
}

function block31(time: number, text: string): number[] {
  const t = bytesOf(text);
  return [0x31, time & 0xFF, t.length, ...t];
}

function block32(entries: { id: number; text: string }[]): number[] {
  const inner: number[] = [];
  for (const e of entries) {
    const t = bytesOf(e.text);
    inner.push(e.id, t.length, ...t);
  }
  // totalLength includes everything after the totalLength word itself —
  // numStrings byte + entries.
  const totalLen = 1 + inner.length;
  return [0x32, ...w16(totalLen), entries.length, ...inner];
}

function block33(hwEntries: [number, number, number][]): number[] {
  const flat: number[] = [];
  for (const [a, b, c] of hwEntries) flat.push(a, b, c);
  return [0x33, hwEntries.length, ...flat];
}

function block35(id: string, data: number[]): number[] {
  const idBytes = new Array(16).fill(0);
  const s = bytesOf(id);
  for (let i = 0; i < Math.min(16, s.length); i++) idBytes[i] = s[i];
  return [0x35, ...idBytes, ...w32(data.length), ...data];
}

function block5A(): number[] {
  return [0x5A, ...new Array(9).fill(0)];
}

/** 0x18 CSW Recording — block length excludes the ID and length itself.
 *  Layout: pause WORD, sample rate BYTE[3], compression BYTE, pulse count
 *  DWORD, then RLE data. */
function block18(pulses: number[], pause = 100): number[] {
  const body = [
    ...w16(pause),
    ...w24(3_500_000),
    1,
    ...w32(pulses.length),
    ...pulses,
  ];
  return [0x18, ...w32(body.length), ...body];
}

function block28Select(offsets: number[]): number[] {
  const entries = [offsets.length, ...offsets.flatMap((offset) => [...w16(offset), 0])];
  return [0x28, ...w16(entries.length), ...entries];
}

// ── Header / magic ─────────────────────────────────────────────────────────

describe('TZX — header and magic', () => {
  it('rejects a file with wrong magic', () => {
    const bad = new Uint8Array([0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 1, 20]);
    expect(() => parseTZX(bad)).toThrow('Not a valid TZX file');
  });

  it('accepts ZXTape!\\x1A magic with major/minor 1.20 and an empty body', () => {
    const data = tzx(header(1, 20));
    expect(parseTZX(data)).toEqual([]);
  });

  it('ignores major/minor version values (forward-compatible)', () => {
    const data = tzx(header(2, 0));
    expect(parseTZX(data)).toEqual([]);
  });

  it('rejects a file shorter than the 10-byte header', () => {
    expect(() => parseTZX(new Uint8Array(5))).toThrow();
  });
});

// ── Block 0x10 (Standard Speed Data) ───────────────────────────────────────

describe('TZX — 0x10 Standard Speed Data', () => {
  it('parses pause, length, flag, payload, and checksum', () => {
    const data = tzx(header(), block10(1500, 0xFF, [0x11, 0x22, 0x33]));
    const blocks = parseTZX(data);
    expect(blocks.length).toBe(1);
    const b = blocks[0] as DataBlock;
    expect(b.kind).toBe('data');
    expect(b.flag).toBe(0xFF);
    expect(Array.from(b.data)).toEqual([0x11, 0x22, 0x33]);
    expect(b.pause).toBe(1500);
    expect(b.source).toBe('standard');
  });

  it('uses the standard Spectrum pulse timings', () => {
    const data = tzx(header(), block10(1000, 0x00, [0x00]));
    const b = parseTZX(data)[0] as DataBlock;
    expect(b.pilotPulse).toBe(2168);
    expect(b.syncPulse1).toBe(667);
    expect(b.syncPulse2).toBe(735);
    expect(b.bit0Pulse).toBe(855);
    expect(b.bit1Pulse).toBe(1710);
    expect(b.usedBits).toBe(8);
  });

  it.each([
    [0x00, 8063, 'header'],
    [0x01, 8063, 'unusual low flag'],
    [0x55, 8063, 'mid low flag'],
    [0x7F, 8063, 'highest header-pilot flag'],
    [0x80, 3223, 'lowest data-pilot flag'],
    [0xAA, 3223, 'mid high flag'],
    [0xFF, 3223, 'standard data'],
  ])('flag 0x%s selects pilotCount=%i (%s)', (flag, expected) => {
    const data = tzx(header(), block10(0, flag, [0x42]));
    const b = parseTZX(data)[0] as DataBlock;
    expect(b.pilotCount).toBe(expected);
  });

  it('keeps a one-byte block, which plays its flag, and drops an empty one', () => {
    const [b, ...rest] = parseTZX(tzx(
      header(),
      [0x10, ...w16(0), ...w16(1), 0xFF],
      [0x10, ...w16(0), ...w16(0)],
    )) as DataBlock[];
    expect(rest).toEqual([]);
    expect([b.flag, b.data.length, Array.from(b.rawBytes!)]).toEqual([0xFF, 0, [0xFF]]);
  });
});

// ── Block 0x11 (Turbo Speed Data) ──────────────────────────────────────────

describe('TZX — 0x11 Turbo Speed Data', () => {
  it('preserves all custom timings and metadata', () => {
    const data = tzx(header(), block11({
      pilotPulse: 1000, syncPulse1: 100, syncPulse2: 200,
      bit0Pulse: 300, bit1Pulse: 600, pilotCount: 1234,
      usedBits: 5, pause: 250, flag: 0xAB, payload: [1, 2, 3],
    }));
    const b = parseTZX(data)[0] as DataBlock;
    expect(b.source).toBe('turbo');
    expect(b.flag).toBe(0xAB);
    expect(Array.from(b.data)).toEqual([1, 2, 3]);
    expect(b.pilotPulse).toBe(1000);
    expect(b.syncPulse1).toBe(100);
    expect(b.syncPulse2).toBe(200);
    expect(b.bit0Pulse).toBe(300);
    expect(b.bit1Pulse).toBe(600);
    expect(b.pilotCount).toBe(1234);
    expect(b.usedBits).toBe(5);
    expect(b.pause).toBe(250);
  });

  it('reads the 3-byte (24-bit) length field correctly', () => {
    // Build a turbo block with a 70000-byte payload — length is 70002,
    // which needs more than 16 bits to encode.
    const payload = new Array(70000).fill(0).map((_, i) => i & 0xFF);
    const data = tzx(header(), block11({ flag: 0xFF, payload }));
    const b = parseTZX(data)[0] as DataBlock;
    expect(b.data.length).toBe(70000);
    expect(b.data[0]).toBe(0);
    expect(b.data[69999]).toBe(69999 & 0xFF);
  });

  it('does not apply bit-7 pilot selection (pilotCount is explicit)', () => {
    // Even with flag=0x00, the turbo block's explicit pilotCount must win.
    const data = tzx(header(), block11({
      flag: 0x00, pilotCount: 42, payload: [1, 2],
    }));
    const b = parseTZX(data)[0] as DataBlock;
    expect(b.pilotCount).toBe(42);
  });
});

// ── Block 0x12 / 0x13 (Pure Tone / Pulse Sequence) ─────────────────────────

describe('TZX — 0x12 Pure Tone', () => {
  it('captures pulse length and count', () => {
    const data = tzx(header(), block12(2000, 50));
    const b = parseTZX(data)[0] as ToneBlock;
    expect(b.kind).toBe('tone');
    expect(b.pulseLen).toBe(2000);
    expect(b.count).toBe(50);
  });
});

describe('TZX — 0x13 Pulse Sequence', () => {
  it('captures all pulse lengths', () => {
    const lens = [100, 200, 300, 400, 500];
    const data = tzx(header(), block13(lens));
    const b = parseTZX(data)[0] as PulsesBlock;
    expect(b.kind).toBe('pulses');
    expect(b.lengths).toEqual(lens);
  });

  it('handles count=0 (empty pulses block)', () => {
    const data = tzx(header(), block13([]));
    const b = parseTZX(data)[0] as PulsesBlock;
    expect(b.kind).toBe('pulses');
    expect(b.lengths).toEqual([]);
  });
});

// ── Block 0x14 (Pure Data) ─────────────────────────────────────────────────

describe('TZX — 0x14 Pure Data', () => {
  it('produces a pure-data DataBlock with no pilot and raw bytes (no flag/checksum stripping)', () => {
    const payload = [0xDE, 0xAD, 0xBE, 0xEF];
    const data = tzx(header(), block14(/* bit0 */ 500, /* bit1 */ 1000, /* usedBits */ 7, /* pause */ 250, payload));
    const b = parseTZX(data)[0] as DataBlock;
    expect(b.source).toBe('pure-data');
    expect(b.pilotCount).toBe(0);
    expect(b.pilotPulse).toBe(0);
    expect(b.syncPulse1).toBe(0);
    expect(b.syncPulse2).toBe(0);
    expect(b.bit0Pulse).toBe(500);
    expect(b.bit1Pulse).toBe(1000);
    expect(b.usedBits).toBe(7);
    expect(b.pause).toBe(250);
    // Pure-data stores ALL bytes verbatim — no flag/checksum split.
    expect(Array.from(b.data)).toEqual(payload);
  });

  it('omits a pure-data block when its length is zero', () => {
    const data = tzx(header(), block14(500, 1000, 8, 0, []));
    expect(parseTZX(data)).toEqual([]);
  });
});

// ── Block 0x15 (Direct Recording) ──────────────────────────────────────────

describe('TZX — 0x15 Direct Recording', () => {
  it('captures sample rate, pause, used bits, and raw data', () => {
    const samples = [0x80, 0x7F, 0xFF, 0x00];
    const data = tzx(header(), block15(/* tStatesPerSample */ 79, /* pause */ 50, /* usedBits */ 4, samples));
    const b = parseTZX(data)[0] as DirectBlock;
    expect(b.kind).toBe('direct');
    expect(b.tStatesPerSample).toBe(79);
    expect(b.pause).toBe(50);
    expect(b.usedBits).toBe(4);
    expect(Array.from(b.data)).toEqual(samples);
  });
});

// ── Zero pulse lengths are clamped at parse time ────────────────────────────

describe('TZX — zero pulse lengths are clamped to 1 T-state', () => {
  // A pulse length of 0 is non-physical: the playback loop burns through
  // every remaining pulse in a single advance() (a Pure Tone with count
  // 65535 does all 65535 toggles in one frame), and a Direct Recording
  // with a zero sample period never terminates at all.
  it('0x12 Pure Tone with pulseLen=0', () => {
    const data = tzx(header(), block12(0, 65535));
    const b = parseTZX(data)[0] as ToneBlock;
    expect(b.pulseLen).toBe(1);
  });

  it('0x13 Pulse Sequence zeroes become 1, real lengths untouched', () => {
    const data = tzx(header(), block13([0, 667, 0]));
    const b = parseTZX(data)[0] as PulsesBlock;
    expect(b.lengths).toEqual([1, 667, 1]);
  });

  it('0x11 Turbo with all-zero timing fields', () => {
    const data = tzx(header(), block11({
      pilotPulse: 0, syncPulse1: 0, syncPulse2: 0, bit0Pulse: 0, bit1Pulse: 0,
      flag: 0xFF, payload: [0x01],
    }));
    const b = parseTZX(data)[0] as DataBlock;
    expect(b.pilotPulse).toBe(1);
    expect(b.syncPulse1).toBe(1);
    expect(b.syncPulse2).toBe(1);
    expect(b.bit0Pulse).toBe(1);
    expect(b.bit1Pulse).toBe(1);
  });

  it('0x14 Pure Data with zero bit pulses', () => {
    const data = tzx(header(), block14(0, 0, 8, 0, [0xAA]));
    const b = parseTZX(data)[0] as DataBlock;
    expect(b.bit0Pulse).toBe(1);
    expect(b.bit1Pulse).toBe(1);
  });

  it('0x15 Direct Recording with zero sample period (would never terminate)', () => {
    const data = tzx(header(), block15(0, 0, 8, [0xF0]));
    const b = parseTZX(data)[0] as DirectBlock;
    expect(b.tStatesPerSample).toBe(1);
  });
});

// ── Block 0x18 / 0x19 (CSW and Generalized) ────────────────────────────────

describe('TZX — 0x18 CSW Recording', () => {
  it('decodes an embedded CSW recording and continues parsing', () => {
    const data = tzx(header(), block18([10, 20], 0), block20(100));
    const blocks = parseTZX(data);
    expect(blocks.length).toBe(2);
    expect((blocks[0] as CswBlock).kind).toBe('csw');
    expect(Array.from((blocks[0] as CswBlock).pulses)).toEqual([10, 20]);
    expect(blocks[1].kind).toBe('pause');
  });

  it('rejects a pulse count larger than the RLE data can ever yield', () => {
    // Each RLE byte produces at most one pulse; a header claiming more is
    // corrupt and must be rejected — not used to size the allocation.
    const body = [...w16(100), ...w24(3_500_000), 1, ...w32(0xFFFFFFFF), 10, 20];
    const bomb = tzx(header(), [0x18, ...w32(body.length), ...body]);
    expect(() => parseTZX(bomb)).toThrow('Truncated embedded TZX CSW');
  });

  it('rejects a zero sample rate', () => {
    const body = [...w16(100), ...w24(0), 1, ...w32(2), 10, 20];
    const bad = tzx(header(), [0x18, ...w32(body.length), ...body]);
    expect(() => parseTZX(bad)).toThrow('zero sample rate');
  });

  it('decodes a Z-RLE (compression 2) embedded CSW recording', () => {
    // RLE stream: 10 samples, 200 samples, then an escaped 1000-sample pulse.
    // At 44.1kHz a sample is 3.5e6/44100 T-states, so the expected pulses are
    // round(10*79.365…)=794, round(200*79.365…)=15873, round(1000*79.365…)=79365.
    const rle = [10, 200, 0, ...w32(1000)];
    const z = Array.from(deflateSync(new Uint8Array(rle)));
    const body = [...w16(0), ...w24(44100), 2, ...w32(3), ...z];
    const blocks = parseTZX(tzx(header(), [0x18, ...w32(body.length), ...body]));
    expect(blocks.length).toBe(1);
    expect(Array.from((blocks[0] as CswBlock).pulses)).toEqual([794, 15873, 79365]);
  });

  it('rejects an unknown embedded CSW compression type', () => {
    const body = [...w16(0), ...w24(44100), 3, ...w32(1), 10];
    expect(() => parseTZX(tzx(header(), [0x18, ...w32(body.length), ...body])))
      .toThrow('Unsupported embedded TZX CSW compression type 3');
  });
});

// ── Block 0x19 (Generalized Data) ──────────────────────────────────────────

/** A symbol definition: flag byte + maxPulses WORDs (zero-padded). */
function symdef(flags: number, pulses: number[], maxPulses: number): number[] {
  const out = [flags];
  for (let i = 0; i < maxPulses; i++) out.push(...w16(pulses[i] ?? 0));
  return out;
}

/** Build a 0x19 block from its parts. Tables/streams are omitted when the
 *  corresponding total is zero, as the spec requires. */
function gdb(opts: {
  pause?: number;
  npp?: number; pilotTable?: number[][]; prle?: [number, number][];
  npd?: number; asd?: number; dataTable?: number[][]; totd?: number; stream?: number[];
}): number[] {
  const { pause = 0, npp = 0, pilotTable = [], prle = [], npd = 0, dataTable = [], totd = 0, stream = [] } = opts;
  const asd = opts.asd ?? dataTable.length;
  const body = [
    ...w16(pause),
    ...w32(prle.length), npp, pilotTable.length & 0xFF,
    ...w32(totd), npd, asd & 0xFF,
    ...pilotTable.flat(),
    ...prle.flatMap(([sym, reps]) => [sym, ...w16(reps)]),
    ...dataTable.flat(),
    ...stream,
  ];
  return [0x19, ...w32(body.length), ...body];
}

describe('TZX — 0x19 Generalized Data Block', () => {
  it('expands a ROM-style pilot/sync + data block into one edge-per-pulse sequence', () => {
    // Pilot table: s0 = one 2168T pulse, s1 = the 667T+735T sync pair.
    // PRLE: 3 × s0, 1 × s1. Data table (2 symbols, 1 bit each): bit 0 =
    // 855T+855T, bit 1 = 1710T+1710T. Data byte 0b0110_0000, 4 symbols →
    // bits 0,1,1,0. Every symbol flag is 0 (start with an edge).
    const data = tzx(header(), gdb({
      pause: 1000,
      npp: 2, pilotTable: [symdef(0, [2168], 2), symdef(0, [667, 735], 2)], prle: [[0, 3], [1, 1]],
      npd: 2, dataTable: [symdef(0, [855, 855], 2), symdef(0, [1710, 1710], 2)], totd: 4, stream: [0b0110_0000],
    }), block20(50));
    const blocks = parseTZX(data);
    expect(blocks).toEqual([
      { kind: 'pulses', lengths: [2168, 2168, 2168, 667, 735, 855, 855, 1710, 1710, 1710, 1710, 855, 855] },
      { kind: 'pause', duration: 1000 },
      { kind: 'pause', duration: 50 },
    ]);
  });

  it('folds a no-edge (flag 1) symbol into the previous pulse', () => {
    const data = tzx(header(), gdb({
      npp: 1, pilotTable: [symdef(0, [1000], 1), symdef(1, [500], 1)], prle: [[0, 2], [1, 1]],
    }));
    expect(parseTZX(data)).toEqual([{ kind: 'pulses', lengths: [1000, 1500] }]);
  });

  it('pins the first forced level, then resolves later forced levels against it', () => {
    // Symbols: s0 = edge,100 · s1 = force high,200,300 · s2 = force high,400 ·
    // s3 = force low,50. Sequence s0 s1 s2 s0 s3:
    //   100 (level unknown) | force high → 200 high, edge → 300 low |
    //   force high from low → edge, 400 high | edge → 100 low |
    //   force low while already low → no edge, folds into the 100 → 150.
    const data = tzx(header(), gdb({
      npp: 2,
      pilotTable: [symdef(0, [100], 2), symdef(3, [200, 300], 2), symdef(3, [400], 2), symdef(2, [50], 2)],
      prle: [[0, 1], [1, 1], [2, 1], [0, 1], [3, 1]],
    }));
    expect(parseTZX(data)).toEqual([
      { kind: 'pulses', lengths: [100] },
      { kind: 'set-level', level: 1 },
      { kind: 'pulses', lengths: [200, 300, 400, 150] },
    ]);
  });

  it('unpacks multi-bit data symbols MSB-first across byte boundaries', () => {
    // ASD=5 → ceil(log2 5) = 3 bits per symbol. Symbols 4,1,2 pack as
    // 100 001 010 → 0b10000101, 0b0_0000000.
    const table = [0, 1, 2, 3, 4].map((i) => symdef(0, [(i + 1) * 100], 1));
    const data = tzx(header(), gdb({ npd: 1, dataTable: table, totd: 3, stream: [0x85, 0x00] }));
    expect(parseTZX(data)).toEqual([{ kind: 'pulses', lengths: [500, 200, 300] }]);
  });

  it('treats ASD=0 as a 256-symbol alphabet (8 bits per symbol)', () => {
    const table = Array.from({ length: 256 }, (_, i) => symdef(0, [i + 1], 1));
    const data = tzx(header(), gdb({ npd: 1, asd: 0, dataTable: table, totd: 2, stream: [0xFF, 0x07] }));
    expect(parseTZX(data)).toEqual([{ kind: 'pulses', lengths: [256, 8] }]);
  });

  it('ends a symbol at its first zero-length pulse', () => {
    const data = tzx(header(), gdb({ npp: 3, pilotTable: [symdef(0, [700, 0, 999], 3)], prle: [[0, 2]] }));
    expect(parseTZX(data)).toEqual([{ kind: 'pulses', lengths: [700, 700] }]);
  });

  it('rejects a data symbol index outside the alphabet', () => {
    // ASD=3 → 2 bits; index 3 (0b11) is out of range.
    const table = [0, 1, 2].map(() => symdef(0, [100], 1));
    const data = tzx(header(), gdb({ npd: 1, dataTable: table, totd: 1, stream: [0xC0] }));
    expect(() => parseTZX(data)).toThrow(/data symbol out of range/);
  });

  it('rejects a data stream shorter than TOTD symbols need', () => {
    const table = [symdef(0, [100], 1), symdef(0, [200], 1)];
    const data = tzx(header(), gdb({ npd: 1, dataTable: table, totd: 9, stream: [0xFF] }));
    expect(() => parseTZX(data)).toThrow(/Truncated TZX generalized data block/);
  });
});

// ── Block 0x20 (Pause / Stop) ──────────────────────────────────────────────

describe('TZX — 0x20 Pause / Stop the tape', () => {
  it('captures a normal pause duration', () => {
    const data = tzx(header(), block20(2000));
    const b = parseTZX(data)[0] as PauseBlock;
    expect(b.kind).toBe('pause');
    expect(b.duration).toBe(2000);
  });

  it('represents "stop the tape" as duration=0', () => {
    const data = tzx(header(), block20(0));
    const b = parseTZX(data)[0] as PauseBlock;
    expect(b.duration).toBe(0);
  });
});

// ── Block 0x21 / 0x22 (Group Start/End) ────────────────────────────────────

describe('TZX — 0x21 Group Start / 0x22 Group End', () => {
  it('captures the group name', () => {
    const data = tzx(header(), block21('Side A'), block22());
    const blocks = parseTZX(data);
    expect(blocks.length).toBe(2);
    expect((blocks[0] as GroupStartBlock).kind).toBe('group-start');
    expect((blocks[0] as GroupStartBlock).name).toBe('Side A');
    expect(blocks[1].kind).toBe('group-end');
  });

  it('handles an empty group name', () => {
    const data = tzx(header(), block21(''));
    const b = parseTZX(data)[0] as GroupStartBlock;
    expect(b.name).toBe('');
  });
});

// ── Block 0x23 (Jump) ───────────────────────────────────────────────────────

describe('TZX — 0x23 Jump to Block', () => {
  it('offset 1 is the jump block\'s own next block (no-op jump)', () => {
    const data = tzx(header(), block20(1), block23(1), block20(2), block20(3));
    const blocks = parseTZX(data);
    expect(blocks.map((b) => (b as PauseBlock).duration)).toEqual([1, 2, 3]);
  });

  it('offset 2 skips the block immediately after the jump', () => {
    const data = tzx(header(), block20(1), block23(2), block20(2), block20(3));
    const blocks = parseTZX(data);
    expect(blocks.map((b) => (b as PauseBlock).duration)).toEqual([1, 3]);
  });

  it('rejects a cyclic jump instead of looping forever', () => {
    // Offset 0 makes the jump target the jump block itself (spec: 0 = loop
    // forever). Since loops are expanded at parse time this can never
    // terminate; the parser must reject the tape rather than spin.
    const cyclic = tzx(header(), block23(0));
    expect(() => parseTZX(cyclic)).toThrow(/does not terminate/);
  });


  it('keeps a jump back that plays part of the tape for ever', () => {
    // Tai-Pan: the game, then a stop and a level twice over, then back to the
    // first stop. Jump offsets count blocks from the jump itself: -4 from block
    // 5 is block 1.
    const data = tzx(header(), block20(9), block20(0), block12(100, 5), block20(0), block12(200, 5), block23(-4), block20(77));
    expect(parseTZX(data)).toEqual([
      { kind: 'pause', duration: 9 },
      { kind: 'pause', duration: 0 },
      { kind: 'tone', pulseLen: 100, count: 5 },
      { kind: 'pause', duration: 0 },
      { kind: 'tone', pulseLen: 200, count: 5 },
      { kind: 'repeat', target: 1 },
    ]);
  });

  it('points the repeat at the block as played, when a loop before it was expanded', () => {
    // The loop is three blocks in the file and four pauses on the tape, so the
    // tone the jump goes back to is block 3 in one and block 4 in the other.
    const data = tzx(header(), block24(4), block20(1), block25(), block12(100, 5), block23(-1));
    const blocks = parseTZX(data);
    expect(blocks.map(b => b.kind)).toEqual(['pause', 'pause', 'pause', 'pause', 'tone', 'repeat']);
    expect(blocks[5]).toEqual({ kind: 'repeat', target: 4 });
  });

  it('does not take a sequence called twice for a repeat', () => {
    // Blocks 0 and 1 both call block 3, which returns.
    const data = tzx(header(), block26([3]), block26([2]), block23(3), block20(5), block27(), block20(8));
    expect(parseTZX(data).map((b) => (b as PauseBlock).duration)).toEqual([5, 5, 8]);
  });

  it('rejects a jump back over nothing that plays', () => {
    expect(() => parseTZX(tzx(header(), block20(5), block22(), block23(-1)))).toThrow(/does not terminate/);
  });

  it('rejects a block whose declared payload is truncated', () => {
    const corrupt = tzx(header(), [0x10, ...w16(0), ...w16(4), 0xFF, 0x01]);
    expect(() => parseTZX(corrupt)).toThrow('Truncated TZX block');
  });

  it.each([
    ['turbo', [0x11, ...new Array(15).fill(0), 0x04, 0x00, 0x01]],
    ['pure-data', [0x14, ...new Array(7).fill(0), 0x04, 0x00, 0x01]],
    ['direct', [0x15, ...new Array(5).fill(0), 0x04, 0x00, 0x01]],
  ])('rejects a truncated %s payload', (_name, body) => {
    expect(() => parseTZX(tzx(header(), body))).toThrow('Truncated TZX block');
  });
});

// ── Block 0x24 / 0x25 (Loop expansion) ─────────────────────────────────────

describe('TZX — 0x24 Loop Start / 0x25 Loop End', () => {
  it('count=2 emits the loop body twice', () => {
    const data = tzx(
      header(),
      block24(2),
      block20(100),
      block25(),
    );
    const blocks = parseTZX(data);
    expect(blocks.length).toBe(2);
    expect(blocks.every((b) => b.kind === 'pause')).toBe(true);
  });

  it('count=3 emits the loop body three times', () => {
    const data = tzx(
      header(),
      block24(3),
      block20(7),
      block25(),
    );
    const blocks = parseTZX(data);
    expect(blocks.length).toBe(3);
    expect((blocks[0] as PauseBlock).duration).toBe(7);
    expect((blocks[2] as PauseBlock).duration).toBe(7);
  });

  it('count=1 does not duplicate (single iteration)', () => {
    const data = tzx(
      header(),
      block24(1),
      block20(50),
      block25(),
    );
    const blocks = parseTZX(data);
    expect(blocks.length).toBe(1);
  });

  it('expands a 3-block loop body correctly', () => {
    const data = tzx(
      header(),
      block24(2),
      block20(10), block20(20), block20(30),
      block25(),
    );
    const blocks = parseTZX(data) as PauseBlock[];
    expect(blocks.length).toBe(6);
    expect(blocks.map((b) => b.duration)).toEqual([10, 20, 30, 10, 20, 30]);
  });

  it('expands nested loops correctly (outer=3, inner=2, 1 block → 6 copies)', () => {
    // Outer 3 × inner 2 × [pause] = 6 total pauses.
    const data = tzx(
      header(),
      block24(3),
        block24(2),
          block20(1),
        block25(),
      block25(),
    );
    const blocks = parseTZX(data);
    expect(blocks.length).toBe(6);
    expect(blocks.every((b) => b.kind === 'pause')).toBe(true);
  });

  it('rejects a nested-loop bomb whose expansion exceeds the block budget', () => {
    // Two nested loops of 60000 multiply to 3.6 billion expanded blocks —
    // the parser must reject this instead of allocating until OOM. The
    // inner loop alone (60000 pauses) is under budget; only the product
    // trips the limit.
    const bomb = tzx(
      header(),
      block24(60000),
        block24(60000),
          block20(1),
        block25(),
      block25(),
    );
    expect(() => parseTZX(bomb)).toThrow(/expansion too large/);
  });

  it('still expands a single large-but-legitimate loop under the budget', () => {
    const data = tzx(header(), block24(50000), block20(2), block25());
    const blocks = parseTZX(data);
    expect(blocks.length).toBe(50000);
    expect((blocks[49999] as PauseBlock).duration).toBe(2);
  });
});

// ── Block 0x26 / 0x27 (Call / Return) ───────────────────────────────────────

describe('TZX — 0x26 Call Sequence / 0x27 Return', () => {
  it('executes a called sequence before continuing after the call', () => {
    // index0 Call(offset 2 -> index2); index1 is a Jump used only as the
    // return landing pad, forwarding past the dead zone to index4.
    const data = tzx(header(), block26([2]), block23(3), block20(99), block27(), block20(7));
    const blocks = parseTZX(data);
    expect(blocks.map((b) => (b as PauseBlock).duration)).toEqual([99, 7]);
  });

  it('visits every destination in the call list, not just the first', () => {
    // index0 Call([2, 4]) -> targets index2 and index4. index1 is the
    // return landing pad (a Jump to index6, the tail). Each target ends in
    // its own Return: the first Return finds a queued destination left and
    // continues to it instead of returning; only the second (list now
    // empty) returns to the landing pad.
    const data = tzx(
      header(),
      block26([2, 4]),  // index0
      block23(5),        // index1
      block20(10),        // index2 (target A)
      block27(),          // index3
      block20(20),        // index4 (target B)
      block27(),          // index5
      block20(7),         // index6 (tail)
    );
    const blocks = parseTZX(data);
    expect(blocks.map((b) => (b as PauseBlock).duration)).toEqual([10, 20, 7]);
  });

  it('rejects a return without a call sequence', () => {
    expect(() => parseTZX(tzx(header(), block27(), block20(11)))).toThrow('return without call');
  });
});

// ── Block 0x28 (Select Block) ───────────────────────────────────────────────

describe('TZX — 0x28 Select Block', () => {
  it('chooses the first selected destination', () => {
    const data = tzx(header(), block28Select([2]), block20(11), block20(22));
    const blocks = parseTZX(data);
    expect(blocks.length).toBe(1);
    expect((blocks[0] as PauseBlock).duration).toBe(22);
  });
});

// ── Block 0x2A (Stop tape if in 48K mode) ──────────────────────────────────

describe('TZX — 0x2A Stop tape if in 48K mode', () => {
  it('produces a stop-if-48k block and consumes the 4-byte length', () => {
    const data = tzx(header(), block2A(), block20(50));
    const blocks = parseTZX(data);
    expect(blocks.length).toBe(2);
    expect(blocks[0].kind).toBe('stop-if-48k');
    expect(blocks[1].kind).toBe('pause');
  });
});

// ── Block 0x2B (Set Signal Level) ──────────────────────────────────────────

describe('TZX — 0x2B Set Signal Level', () => {
  it('captures a set-level block with the level bit (0 or 1)', () => {
    const data = tzx(header(), block2B(1));
    const b = parseTZX(data)[0] as SetLevelBlock;
    expect(b.kind).toBe('set-level');
    expect(b.level).toBe(1);
  });

  it('captures level=0', () => {
    const data = tzx(header(), block2B(0));
    const b = parseTZX(data)[0] as SetLevelBlock;
    expect(b.level).toBe(0);
  });
});

// ── Block 0x30 (Text Description) ──────────────────────────────────────────

describe('TZX — 0x30 Text Description', () => {
  it('captures a text block', () => {
    const data = tzx(header(), block30('Hello, World!'));
    const b = parseTZX(data)[0] as TextBlock;
    expect(b.kind).toBe('text');
    expect(b.text).toBe('Hello, World!');
  });

  it('handles an empty text block', () => {
    const data = tzx(header(), block30(''));
    const b = parseTZX(data)[0] as TextBlock;
    expect(b.text).toBe('');
  });
});

// ── Block 0x31 (Message) — skipped ─────────────────────────────────────────

describe('TZX — 0x31 Message Block', () => {
  it('skips a message block without producing a TapeBlock', () => {
    const data = tzx(header(), block31(5, 'Insert next tape'), block20(123));
    const blocks = parseTZX(data);
    expect(blocks.length).toBe(1);
    expect(blocks[0].kind).toBe('pause');
  });
});

// ── Block 0x32 (Archive Info) ──────────────────────────────────────────────

describe('TZX — 0x32 Archive Info', () => {
  it('captures all entries in order', () => {
    const data = tzx(header(), block32([
      { id: 0x00, text: 'Manic Miner' },
      { id: 0x02, text: 'Matthew Smith' },
      { id: 0x04, text: '1983' },
    ]));
    const b = parseTZX(data)[0] as ArchiveInfoBlock;
    expect(b.kind).toBe('archive-info');
    expect(b.entries).toEqual([
      { id: 0x00, text: 'Manic Miner' },
      { id: 0x02, text: 'Matthew Smith' },
      { id: 0x04, text: '1983' },
    ]);
  });

  it('handles a single-entry archive info block', () => {
    const data = tzx(header(), block32([{ id: 0xFF, text: 'X' }]));
    const b = parseTZX(data)[0] as ArchiveInfoBlock;
    expect(b.entries).toEqual([{ id: 0xFF, text: 'X' }]);
  });
});

// ── Block 0x33 / 0x35 / 0x5A (skipped) ─────────────────────────────────────

describe('TZX — 0x33 Hardware Type / 0x35 Custom Info / 0x5A Glue', () => {
  it('skips a 0x33 hardware-type block by count * 3 bytes', () => {
    const data = tzx(
      header(),
      block33([[1, 2, 3], [4, 5, 6], [7, 8, 9]]),
      block20(7),
    );
    const blocks = parseTZX(data);
    expect(blocks.length).toBe(1);
    expect((blocks[0] as PauseBlock).duration).toBe(7);
  });

  it('skips a 0x35 custom info block with its 16-byte ID + 4-byte length', () => {
    const customData = new Array(100).fill(0x42);
    const data = tzx(header(), block35('POKES   ', customData), block20(8));
    const blocks = parseTZX(data);
    expect(blocks.length).toBe(1);
    expect((blocks[0] as PauseBlock).duration).toBe(8);
  });

  it('skips a 0x5A glue block (9 bytes)', () => {
    const data = tzx(header(), block5A(), block20(9));
    const blocks = parseTZX(data);
    expect(blocks.length).toBe(1);
    expect((blocks[0] as PauseBlock).duration).toBe(9);
  });
});

// ── Unknown block IDs ──────────────────────────────────────────────────────

describe('TZX — unknown and deprecated block IDs', () => {
  it('skips an unrecognised block id via the DWORD length that follows it (TZX 1.10+)', () => {
    // Body bytes include 0x20 so a parser that failed to honour the length
    // would misread them as a Pause block.
    const data = tzx(header(), [0xEE, ...w32(3), 0x20, 0x34, 0x12], block20(42));
    const blocks = parseTZX(data);
    expect(blocks).toEqual([{ kind: 'pause', duration: 42 }]);
  });

  it('rejects an unknown block whose DWORD length runs past the end of the file', () => {
    const data = tzx(header(), [0xEE, ...w32(100), 1, 2, 3]);
    expect(() => parseTZX(data)).toThrow('Truncated TZX block');
  });

  it('skips deprecated 0x16 / 0x17 C64 blocks via their DWORD length', () => {
    const data = tzx(header(), [0x16, ...w32(2), 0x20, 0x20], [0x17, ...w32(1), 0x20], block20(5));
    expect(parseTZX(data)).toEqual([{ kind: 'pause', duration: 5 }]);
  });

  it('skips a deprecated 0x34 Emulation Info block (fixed 8 bytes)', () => {
    const data = tzx(header(), [0x34, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20], block20(6));
    expect(parseTZX(data)).toEqual([{ kind: 'pause', duration: 6 }]);
  });

  it('skips a deprecated 0x40 Snapshot block (type byte + 24-bit length)', () => {
    const data = tzx(header(), [0x40, 0x00, ...w24(4), 0x20, 0x20, 0x20, 0x20], block20(7));
    expect(parseTZX(data)).toEqual([{ kind: 'pause', duration: 7 }]);
  });
});

// ── Realistic multi-block TZX ──────────────────────────────────────────────

describe('TZX — realistic multi-block sequence', () => {
  it('parses a canonical header/data pair surrounded by metadata blocks', () => {
    const data = tzx(
      header(),
      block30('Loader'),
      block32([{ id: 0x00, text: 'Game' }]),
      block21('Header'),
      block10(1000, 0x00, [/* type */ 3, ...bytesOf('GAME      '), ...w16(10), ...w16(0x8000), ...w16(0x8000)]),
      block22(),
      block21('Data'),
      block10(1000, 0xFF, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]),
      block22(),
    );
    const blocks: TapeBlock[] = parseTZX(data);
    const kinds = blocks.map((b) => b.kind);
    expect(kinds).toEqual([
      'text', 'archive-info',
      'group-start', 'data', 'group-end',
      'group-start', 'data', 'group-end',
    ]);
    const header_block = blocks[3] as DataBlock;
    const data_block = blocks[6] as DataBlock;
    expect(header_block.flag).toBe(0x00);
    expect(header_block.pilotCount).toBe(8063);
    expect(data_block.flag).toBe(0xFF);
    expect(data_block.pilotCount).toBe(3223);
  });
});

describe('TZX — verbatim rawBytes on data blocks (always attached)', () => {
  it('attaches verbatim rawBytes to 0x10 and 0x11 data blocks', () => {
    const data = tzx(
      header(),
      block10(1000, 0x16, [0xAA, 0xBB, 0xCC]),
      block11({ flag: 0x2C, payload: [0x01, 0x02, 0x03] }),
    );
    const blocks = parseTZX(data);
    const b10 = blocks[0] as DataBlock;
    const b11 = blocks[1] as DataBlock;
    // rawBytes is the full on-tape frame (flag/sync first, checksum last) — not
    // the flag/payload split the Spectrum model stores in .flag/.data.
    expect(Array.from(b10.rawBytes!)).toEqual([0x16, 0xAA, 0xBB, 0xCC, 0x16 ^ 0xAA ^ 0xBB ^ 0xCC]);
    expect(Array.from(b11.rawBytes!)).toEqual([0x2C, 0x01, 0x02, 0x03, 0x2C ^ 0x01 ^ 0x02 ^ 0x03]);
  });

  it('preserves a deliberately-bad checksum verbatim (protection schemes rely on this)', () => {
    const data = tzx(header(), block10(1000, 0xFF, [0x11, 0x22]));
    // The true XOR checksum for flag=0xFF, payload=[0x11,0x22] is what block10
    // wrote; corrupt it on the wire to simulate a protection scheme's
    // deliberately-bad checksum, the way it would appear on a real tape.
    const trueChecksum = 0xFF ^ 0x11 ^ 0x22;
    const lastByteOffset = data.length - 1;
    data[lastByteOffset] = (trueChecksum ^ 0xFF) & 0xFF;

    const blk = parseTZX(data)[0] as DataBlock;
    // Must come back exactly as corrupted — not "fixed" by recomputing it.
    expect(blk.rawBytes![blk.rawBytes!.length - 1]).toBe((trueChecksum ^ 0xFF) & 0xFF);
  });
});
