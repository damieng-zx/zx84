/**
 * RZX parser tests. Every file here is laid out by hand from the RZX 0.13
 * spec (worldofspectrum.net/RZXformat.html): a 10-byte "RZX!" header, then
 * blocks of `id(1) length(4)` whose length counts the 5-byte header, all
 * little-endian. Compressed payloads are zlib streams made by Node's zlib, not
 * by the codec under test.
 */
import { describe, it, expect } from 'vitest';
import { deflateSync } from 'node:zlib';
import { parseRzx, isRzx } from '@/machines/spectrum/snapshots/rzx.ts';

const le16 = (v: number) => [v & 0xFF, (v >> 8) & 0xFF];
const le32 = (v: number) => [v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF, (v >>> 24) & 0xFF];

function header(): number[] {
  return [0x52, 0x5A, 0x58, 0x21, 0x00, 0x0D, ...le32(0)];
}

function block(id: number, body: number[]): number[] {
  return [id, ...le32(body.length + 5), ...body];
}

function creator(name: string, major: number, minor: number): number[] {
  const id = new Array(20).fill(0);
  for (let i = 0; i < name.length; i++) id[i] = name.charCodeAt(i);
  return block(0x10, [...id, ...le16(major), ...le16(minor)]);
}

function snapshot(ext: string, data: number[], compress = false): number[] {
  const e = [0, 0, 0, 0];
  for (let i = 0; i < ext.length; i++) e[i] = ext.charCodeAt(i);
  const payload = compress ? [...deflateSync(Uint8Array.from(data))] : data;
  return block(0x30, [...le32(compress ? 2 : 0), ...e, ...le32(data.length), ...payload]);
}

/** A frame: [fetches, values] or [fetches, 'repeat']. */
type Frame = [number, number[] | 'repeat'];

function frameBytes(frames: Frame[]): number[] {
  const out: number[] = [];
  for (const [fetches, ins] of frames) {
    out.push(...le16(fetches));
    if (ins === 'repeat') out.push(...le16(0xFFFF));
    else out.push(...le16(ins.length), ...ins);
  }
  return out;
}

function input(frames: Frame[], tStates: number, opts: { compress?: boolean; protect?: boolean } = {}): number[] {
  const raw = frameBytes(frames);
  const payload = opts.compress ? [...deflateSync(Uint8Array.from(raw))] : raw;
  const flags = (opts.protect ? 1 : 0) | (opts.compress ? 2 : 0);
  return block(0x80, [...le32(frames.length), 0, ...le32(tStates), ...le32(flags), ...payload]);
}

const file = (...parts: number[][]) => Uint8Array.from([...header(), ...parts.flat()]);

/** The values the parser holds for frame `f`. */
function values(inp: { inStarts: Uint32Array; inCounts: Uint16Array; inValues: Uint8Array }, f: number): number[] {
  return [...inp.inValues.subarray(inp.inStarts[f], inp.inStarts[f] + inp.inCounts[f])];
}

describe('RZX parser', () => {
  it('recognises the signature', () => {
    expect(isRzx(file())).toBe(true);
    expect(isRzx(Uint8Array.from([0x52, 0x5A, 0x58, 0x20, 0, 0x0D, 0, 0, 0, 0]))).toBe(false);
    expect(() => parseRzx(new Uint8Array(20))).toThrow(/Not an RZX/);
  });

  it('reads creator, snapshot and an uncompressed input block', () => {
    const rzx = parseRzx(file(
      creator('Fuse', 1, 6),
      snapshot('Z80', [1, 2, 3, 4]),
      input([[1234, [0xBF, 0xFF]], [7, []]], 12345),
    ));
    expect(rzx.major).toBe(0);
    expect(rzx.minor).toBe(0x0D);
    expect(rzx.creator).toEqual({ name: 'Fuse', major: 1, minor: 6 });
    expect(rzx.sessions).toHaveLength(1);
    const s = rzx.sessions[0];
    expect(s.snapshot).toEqual({ ext: 'z80', data: Uint8Array.from([1, 2, 3, 4]) });
    expect(s.input.tStates).toBe(12345);
    expect(s.input.frameCount).toBe(2);
    expect([...s.input.fetches]).toEqual([1234, 7]);
    expect(values(s.input, 0)).toEqual([0xBF, 0xFF]);
    expect(values(s.input, 1)).toEqual([]);
  });

  it('inflates compressed snapshot and input blocks', () => {
    const snap = Array.from({ length: 300 }, (_, i) => i & 0xFF);
    const rzx = parseRzx(file(
      snapshot('szx', snap, true),
      input([[60000, [1, 2, 3]], [65535, [9]]], 0, { compress: true }),
    ));
    const s = rzx.sessions[0];
    expect(s.snapshot!.ext).toBe('szx');
    expect([...s.snapshot!.data]).toEqual(snap);
    expect([...s.input.fetches]).toEqual([60000, 65535]);
    expect(values(s.input, 0)).toEqual([1, 2, 3]);
    expect(values(s.input, 1)).toEqual([9]);
  });

  it('resolves an IN count of 0xFFFF to a copy of the previous frame, chained', () => {
    const rzx = parseRzx(file(
      snapshot('z80', [0]),
      input([[10, [0x1F, 0xFE]], [11, 'repeat'], [12, 'repeat'], [13, [0x42]], [14, 'repeat']], 0),
    ));
    const inp = rzx.sessions[0].input;
    expect([...inp.inCounts]).toEqual([2, 2, 2, 1, 1]);
    expect(values(inp, 1)).toEqual([0x1F, 0xFE]);
    expect(values(inp, 2)).toEqual([0x1F, 0xFE]);
    expect(values(inp, 4)).toEqual([0x42]);
    expect([...inp.fetches]).toEqual([10, 11, 12, 13, 14]);
  });

  it('a repeat frame that opens a block copies the last frame of the block before', () => {
    const rzx = parseRzx(file(
      snapshot('z80', [0]),
      input([[10, [0xAA, 0xBB, 0xCC]]], 0),
      input([[20, 'repeat']], 0),
    ));
    expect(rzx.sessions).toHaveLength(2);
    expect(rzx.sessions[1].snapshot).toBeNull();
    expect(values(rzx.sessions[1].input, 0)).toEqual([0xAA, 0xBB, 0xCC]);
  });

  it('pairs each snapshot with the input block after it', () => {
    const rzx = parseRzx(file(
      snapshot('z80', [1]), input([[5, []]], 100),
      snapshot('sna', [2]), input([[6, []]], 200),
    ));
    expect(rzx.sessions.map(s => [s.snapshot!.ext, s.input.tStates])).toEqual([['z80', 100], ['sna', 200]]);
  });

  it('drops an input block with no frames, keeping its snapshot for the next block', () => {
    const rzx = parseRzx(file(
      snapshot('z80', [1]), input([[5, [7]]], 0),
      snapshot('szx', [2]), input([], 0),
      input([[6, [8]]], 0),
    ));
    expect(rzx.sessions).toHaveLength(2);
    expect(rzx.sessions[1].snapshot!.ext).toBe('szx');
    expect(values(rzx.sessions[1].input, 0)).toEqual([8]);
  });

  it('skips security blocks and unknown blocks', () => {
    const rzx = parseRzx(file(
      block(0x20, [...le32(0x1234), ...le32(0)]),
      block(0x99, [1, 2, 3]),
      snapshot('z80', [0]),
      input([[5, [7]]], 0),
      block(0x21, [0, 0]),
    ));
    expect(values(rzx.sessions[0].input, 0)).toEqual([7]);
  });

  it('refuses a protected recording, an external snapshot and a missing snapshot', () => {
    expect(() => parseRzx(file(snapshot('z80', [0]), input([[5, []]], 0, { protect: true })))).toThrow(/protected/);
    const ext = block(0x30, [...le32(1), 0x7A, 0x38, 0x30, 0, ...le32(0), ...le32(0), 0x61, 0]);
    expect(() => parseRzx(file(ext, input([[5, []]], 0)))).toThrow(/external/);
    expect(() => parseRzx(file(input([[5, []]], 0)))).toThrow(/no snapshot/);
    expect(() => parseRzx(file(snapshot('z80', [0])))).toThrow(/no input/);
  });

  it('refuses a block that overruns the file or a frame list that runs out', () => {
    const bytes = file(snapshot('z80', [0]), input([[5, [1, 2]]], 0));
    expect(() => parseRzx(bytes.subarray(0, bytes.length - 1))).toThrow(/overruns/);
    // A block that claims two frames but holds one.
    const short = block(0x80, [...le32(2), 0, ...le32(0), ...le32(0), ...frameBytes([[5, [1]]])]);
    expect(() => parseRzx(file(snapshot('z80', [0]), short))).toThrow(/ends at frame 1/);
  });
});
