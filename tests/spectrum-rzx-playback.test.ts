/**
 * RZX playback on the Spectrum. Each test runs a tiny program against a
 * recording built by hand, where the right fetch counts follow from the RZX
 * spec (a frame is the number of opcode fetches — R increments, the interrupt
 * acknowledge excluded — from one interrupt to the next) and the program's
 * own instruction bytes: an unprefixed instruction is one fetch, a prefixed
 * one two.
 */
import { describe, it, expect } from 'vitest';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';
import { RzxPlayer } from '@/machines/spectrum/rzx-player.ts';
import type { RzxFile, RzxInput, RzxSession } from '@/machines/spectrum/snapshots/rzx.ts';

type Frame = [fetches: number, ins: number[]];

function input(frames: Frame[], tStates = 0): RzxInput {
  const values = frames.flatMap(([, v]) => v);
  const inStarts = new Uint32Array(frames.length);
  let o = 0;
  frames.forEach(([, v], i) => { inStarts[i] = o; o += v.length; });
  return {
    tStates, frameCount: frames.length,
    fetches: Uint16Array.from(frames.map(([f]) => f)),
    inCounts: Uint16Array.from(frames.map(([, v]) => v.length)),
    inStarts, inValues: Uint8Array.from(values),
  };
}

function recording(...sessions: Frame[][]): RzxFile {
  const s: RzxSession[] = sessions.map((frames, i) => ({
    snapshot: i === 0 ? { ext: 'z80', data: new Uint8Array(0) } : null,
    input: input(frames),
  }));
  return { major: 0, minor: 13, creator: null, sessions: s };
}

/**
 * $8000: IN A,(254) ; LD (HL),A ; INC HL ; JR $8000 — four fetches and one
 * port read a pass, each value stored at HL, so memory records what the
 * reads returned.
 */
const STORE_LOOP = [0xDB, 0xFE, 0x77, 0x23, 0x18, 0xFA];
/** $A000: INC B ; EI ; RETI — four fetches (RETI is ED 4D). */
const COUNT_ISR = [0x04, 0xFB, 0xED, 0x4D];

function boot(): Spectrum {
  const s = new Spectrum('zx48k', null);
  s.loadROM(new Uint8Array(16384));
  STORE_LOOP.forEach((b, i) => s.memory.writeByte(0x8000 + i, b));
  s.cpu.pc = 0x8000;
  s.cpu.h = 0x90; s.cpu.l = 0x00;
  s.cpu.iff1 = s.cpu.iff2 = false;
  return s;
}

/** IM 2 through a vector at $C0FF to the counting ISR, interrupts on. */
function withCountingIsr(s: Spectrum): void {
  COUNT_ISR.forEach((b, i) => s.memory.writeByte(0xA000 + i, b));
  s.memory.writeByte(0xC0FF, 0x00);
  s.memory.writeByte(0xC100, 0xA0);
  s.cpu.i = 0xC0;
  s.cpu.im = 2;
  s.cpu.iff1 = s.cpu.iff2 = true;
}

function stored(s: Spectrum, n: number): number[] {
  return Array.from({ length: n }, (_, i) => s.memory.readByte(0x9000 + i));
}

function play(s: Spectrum, file: RzxFile): { player: RzxPlayer; events: string[] } {
  const player = new RzxPlayer(file);
  const events: string[] = [];
  s.onRzxEvent = (p, e) => events.push(e === 'end' ? `end:${p.endReason}` : e);
  s.startRzx(player);
  return { player, events };
}

describe('Spectrum RZX playback', () => {
  it('returns the recorded values to port reads and ends each frame on its fetch count', () => {
    const s = boot();
    try {
      const { player, events } = play(s, recording([[40, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]], [8, [0x55, 0xAA]]]));
      const f0 = s.cpu.fetches;
      s.tick();
      expect(s.cpu.fetches - f0).toBe(40);
      expect(s.cpu.pc).toBe(0x8000);            // ten whole passes
      expect(stored(s, 10)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(player.framesPlayed).toBe(1);
      // The next frame starts where this one's fetch count ran out.
      const tEnd = s.cpu.tStates;
      s.tick();
      expect(s.contention.frameStartTStates).toBe(tEnd);
      expect(stored(s, 12).slice(10)).toEqual([0x55, 0xAA]);
      expect(events).toEqual(['end:finished']);
      expect(s.rzx).toBeNull();
    } finally { s.destroy(); }
  });

  it('takes the interrupt at the start of every recorded frame but the first', () => {
    const s = boot();
    withCountingIsr(s);
    s.cpu.b = 0;
    try {
      // Frame 0 starts where the recording began (no interrupt): two passes.
      // Frames 1 and 2 each open with the ISR (4 fetches) then two passes.
      const { events } = play(s, recording([[8, [1, 2]], [12, [3, 4]], [12, [5, 6]]]));
      s.tick();
      expect(s.cpu.b).toBe(0);
      s.tick();
      s.tick();
      expect(s.cpu.b).toBe(2);
      expect(stored(s, 6)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(events).toEqual(['end:finished']);
    } finally { s.destroy(); }
  });

  it('takes the interrupt at a frame start that falls straight after EI', () => {
    const s = boot();
    withCountingIsr(s);
    s.cpu.b = 0;
    // $8000: DI ; EI ; JR $8000. Frame 0 is DI, EI (2 fetches), so it ends with
    // the EI's delay still pending. The recorder took the interrupt there:
    // frame 1 is the ISR alone (INC B, EI, RETI: 4 fetches). Refusing it would
    // run JR, DI, EI, JR instead and leave B at 0.
    [0xF3, 0xFB, 0x18, 0xFC].forEach((b, i) => s.memory.writeByte(0x8000 + i, b));
    try {
      const { events } = play(s, recording([[2, []], [4, []]]));
      s.tick();
      expect(s.cpu.eiDelay).toBe(true);
      s.tick();
      expect(s.cpu.b).toBe(1);
      expect(s.cpu.pc).toBe(0x8002);           // RETI back to the JR after EI
      expect(events).toEqual(['end:finished']);
    } finally { s.destroy(); }
  });

  it('ends playback as a desync when a frame reads fewer ports than recorded', () => {
    const s = boot();
    try {
      const { player, events } = play(s, recording([[8, [1, 2, 3]], [8, [4, 5]]]));
      s.tick();
      expect(events).toEqual(['end:desync']);
      expect(player.detail).toMatch(/read 2 ports where the recording has 3/);
      expect(s.rzx).toBeNull();
    } finally { s.destroy(); }
  });

  it('ends playback as a desync when a frame reads more ports than recorded', () => {
    const s = boot();
    try {
      const { player, events } = play(s, recording([[8, [1]]]));
      s.tick();
      expect(events).toEqual(['end:desync']);
      expect(player.detail).toMatch(/more than 1/);
    } finally { s.destroy(); }
  });

  it('stops a HALT exactly on the fetch count, in uncontended and contended memory', () => {
    for (const at of [0x8000, 0x6000]) {
      const s = boot();
      try {
        s.memory.writeByte(at, 0x76);             // HALT, interrupts off
        s.cpu.pc = at;
        const { events } = play(s, recording([[1000, []], [333, []]]));
        const f0 = s.cpu.fetches;
        s.tick();
        expect(s.cpu.fetches - f0).toBe(1000);
        s.tick();
        expect(s.cpu.fetches - f0).toBe(1333);
        expect(events).toEqual(['end:finished']);
      } finally { s.destroy(); }
    }
  });

  it('plays a later session that carries on without a snapshot, its first frame opening with the interrupt', () => {
    const s = boot();
    withCountingIsr(s);
    s.cpu.b = 0;
    try {
      // Session 2's frame: the ISR (4 fetches) then two passes.
      const { player, events } = play(s, recording([[4, [7]]], [[12, [8, 9]]]));
      s.tick();
      expect(s.rzx).toBe(player);
      s.tick();
      expect(s.cpu.b).toBe(1);
      expect(stored(s, 3)).toEqual([7, 8, 9]);
      expect(events).toEqual(['end:finished']);
      expect(player.framesPlayed).toBe(2);
    } finally { s.destroy(); }
  });

  it('hands port reads back to the hardware when stopped, and on reset', () => {
    const s = boot();
    try {
      const { events } = play(s, recording([[4, [0x12]], [4, [0x34]]]));
      s.tick();
      s.stopRzx();
      expect(events).toEqual(['end:stopped']);
      expect(s.rzx).toBeNull();
      expect(s.cpu.portIn(0xFFFE)).not.toBe(0x34);  // the ULA, not the recording

      const second = play(s, recording([[4, [1]]]));
      s.reset();
      expect(second.events).toEqual(['end:stopped']);
      expect(s.rzx).toBeNull();
    } finally { s.destroy(); }
  });
});

describe('Spectrum .rzx loading', () => {
  const le16 = (v: number) => [v & 0xFF, (v >> 8) & 0xFF];
  const le32 = (v: number) => [v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF, (v >>> 24) & 0xFF];
  const block = (id: number, body: number[]) => [id, ...le32(body.length + 5), ...body];
  const snapBlock = (z80: Uint8Array) =>
    block(0x30, [...le32(0), 0x7A, 0x38, 0x30, 0, ...le32(z80.length), ...z80]);
  const inputBlock = (frames: Frame[]) =>
    block(0x80, [...le32(frames.length), 0, ...le32(0), ...le32(0),
      ...frames.flatMap(([f, v]) => [...le16(f), ...le16(v.length), ...v])]);

  it('loads the embedded snapshot, plays, and reloads a later session\'s snapshot', async () => {
    const s = boot();
    try {
      // Two starting states that differ only in where the loop stores.
      const snapA = await s.services.snapshots.save('z80');
      s.cpu.h = 0x91;
      const snapB = await s.services.snapshots.save('z80');
      const rzx = Uint8Array.from([
        0x52, 0x5A, 0x58, 0x21, 0, 13, ...le32(0),
        ...snapBlock(snapA), ...inputBlock([[8, [0x11, 0x22]]]),
        ...snapBlock(snapB), ...inputBlock([[4, [0x33]]]),
      ]);
      s.cpu.h = 0x00;
      const r = await s.services.snapshots.apply(rzx, 'test.rzx');
      expect(r.ok).toBe(true);
      expect(r.message).toMatch(/Playing RZX: test\.rzx \(2 frames/);
      expect(s.cpu.h).toBe(0x90);
      s.tick();
      expect(stored(s, 2)).toEqual([0x11, 0x22]);
      // The second part waits for its snapshot, which loads off the frame loop.
      const player = s.rzx!;
      expect(player.awaitingSnapshot).toBe(true);
      s.tick();
      await new Promise(resolve => setTimeout(resolve, 0));
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(s.rzx).toBe(player);
      expect(s.cpu.h).toBe(0x91);
      s.tick();
      expect(s.memory.readByte(0x9100)).toBe(0x33);
      expect(s.rzx).toBeNull();
      expect(player.endReason).toBe('finished');
    } finally { s.destroy(); }
  });

  it('reports a recording it cannot play', async () => {
    const s = boot();
    try {
      const r = await s.services.snapshots.apply(Uint8Array.from([0x52, 0x5A, 0x58, 0x21, 0, 13, 0, 0, 0, 0]), 'empty.rzx');
      expect(r.ok).toBe(false);
      expect(r.message).toMatch(/no input recording/);
    } finally { s.destroy(); }
  });
});
