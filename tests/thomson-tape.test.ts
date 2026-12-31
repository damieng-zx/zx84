/**
 * Thomson tapes: the two layouts, their signals, and the recorder on each board.
 * The layouts and the signals are those both ROMs read and write (the tables in
 * docs/plans/thomson.md). Expected bytes and pulse lengths are worked out here by
 * hand. No Thomson ROM is needed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineHost } from '@/machines/machine.ts';
import { Mo5Machine } from '@/machines/thomson/mo5-machine.ts';
import { To770Machine } from '@/machines/thomson/to770-machine.ts';
import type { CswBlock, TapeBlock } from '@/media/tape/tap.ts';
import {
  alignK7, k7Family, k7File, MoRecorder, parseK7, splitK7, ToRecorder,
} from '@/media/tape/thomson-k7.ts';
import {
  encodeMoBytes, encodeToBytes, readMoBlock, readToByte, toWavBlocks,
} from '@/media/tape/thomson-signal.ts';
import { encodeWav16 } from '@/media/tape/wav-writer.ts';

const HZ = 3_500_000;
const bytes = (hex: string) => Uint8Array.from(hex.replace(/\s/g, '').match(/../g) ?? [], (h) => parseInt(h, 16));
const hex = (data: Iterable<number>) => [...data].map((b) => b.toString(16).padStart(2, '0')).join(' ');
const join = (...parts: (Uint8Array | string)[]) =>
  Uint8Array.from(parts.flatMap((p) => [...(typeof p === 'string' ? bytes(p) : p)]));
const times = (n: number, byte: string) => byte.repeat(n);

/** An MO block: the count takes in itself and the checksum, which brings the sum to 0. */
function mo(type: number, data: string | Uint8Array, leader = 16): Uint8Array {
  const d = join(data);
  const sum = d.reduce((a, b) => a + b, 0);
  return join(times(leader, '01'), '3C5A', Uint8Array.of(type, d.length + 2), d, Uint8Array.of(-sum));
}
/** A TO block: the count is the data's, and the checksum adds up type, count and data. */
function to(type: number, data: string | Uint8Array, leader = 10): Uint8Array {
  const d = join(data);
  const sum = d.reduce((a, b) => a + b, type + d.length);
  return join(times(leader, 'FF'), '013C', Uint8Array.of(type, d.length), d, Uint8Array.of(sum));
}
/** `A.BAS`, saved as tokens; `gap` is the flag for a pause after each block. */
const name = (fileType = 0, gap = 0) => join(
  '41 20 20 20 20 20 20 20 42 41 53', Uint8Array.of(fileType, 0, gap));

/** The bits an MO5 would get: a level change begins each, and a 1 has another in
 *  its middle, 1458 units on. `|` marks a pause longer than a second. */
function moBits(blocks: readonly TapeBlock[]): string {
  let out = '';
  for (const block of blocks as CswBlock[]) {
    if (block.label === 'Silence') { out += '|'; continue; }
    for (let i = 0; i < block.pulses.length; i++) {
      const one = block.pulses[i] < 2200;
      out += one ? '1' : '0';
      if (block.pulses[one ? ++i : i] > HZ) out += '|';
    }
  }
  return out;
}
const moBytes = (blocks: readonly TapeBlock[]) => moBits(blocks).split('|').filter(Boolean)
  .map((run) => hex(run.match(/.{8}/g)!.map((b) => parseInt(b, 2))));
const seconds = (block: TapeBlock) => (block as CswBlock).pulses.reduce((a, b) => a + b, 0) / HZ;

/** `data` with its bits moved `n` places on, and 0s where they were. */
function shifted(data: Uint8Array, n: number): Uint8Array {
  const bits = '0'.repeat(n) + [...data].map((b) => b.toString(2).padStart(8, '0')).join('');
  return Uint8Array.from(bits.padEnd(Math.ceil(bits.length / 8) * 8, '0').match(/.{8}/g)!, (b) => parseInt(b, 2));
}

describe('Thomson tape signals', () => {
  it('writes an MO byte with a change at every bit and another inside a 1', () => {
    // A bit is 2916.67 units. A5 is 1 0 1 0 0 1 0 1, highest bit first.
    expect([...encodeMoBytes(bytes('A5'))]).toEqual(
      [1458, 1459, 2916, 1459, 1458, 2917, 2916, 1459, 1458, 2917, 1458, 1458]);
  });

  it('writes a TO byte as a start bit, eight bits from the lowest, and two stop bits', () => {
    // A bit is 3888.89 units. 01 is low 1, high 1, low 7, high 2.
    expect([...encodeToBytes(bytes('01'))]).toEqual([3889, 3889, 27222, 7778]);
  });

  it('finds an MO block after noise that is not whole bytes', () => {
    const pulses = [...encodeMoBytes(bytes('5A')), 2917, 2917, 2917, ...encodeMoBytes(mo(1, '10 20'))];
    const read = readMoBlock([{ kind: 'csw', pulses: Uint32Array.from([9000, ...pulses]) }], { block: 0, pulse: 0 });
    expect([read?.type, hex(read?.bytes ?? [])]).toEqual([1, '04 10 20 d0']);
  });

  it('takes a count of 0 as 256 when it reads a block at once', () => {
    const block = join(times(16, '01'), '3C5A 01 00', new Uint8Array(254), 'C0');
    const read = readMoBlock([{ kind: 'csw', pulses: encodeMoBytes(block) }], { block: 0, pulse: 0 });
    expect([read?.bytes.length, read?.bytes[255]]).toEqual([256, 0xC0]);
  });

  it('gives no MO block when the tape ends one byte short', () => {
    const pulses = encodeMoBytes(mo(1, '10 20').slice(0, -1));
    expect(readMoBlock([{ kind: 'csw', pulses }], { block: 0, pulse: 0 })).toBeNull();
  });

  it('reads a TO byte through a pause and past a click on the line', () => {
    // High, low for a fifth of a bit, high, then the byte.
    const line: TapeBlock = {
      kind: 'csw', startLevel: 1, pulses: Uint32Array.from([9000, 700, HZ, ...encodeToBytes(bytes('C3'))]),
    };
    expect(readToByte([line], { block: 0, pulse: 0 })?.byte).toBe(0xC3);
  });
});

describe('Thomson .k7 blocks', () => {
  it('checks an MO block: data and checksum add up to 0', () => {
    const [good] = splitK7(bytes('01 3C5A 01 04 10 20 D0'), 'mo');
    expect([good.type, hex(good.data), good.checksumOk, good.start, good.end]).toEqual([1, '10 20', true, 0, 8]);
    expect(splitK7(bytes('01 3C5A 01 04 10 20 D1'), 'mo')[0].checksumOk).toBe(false);
  });

  it('checks a TO block: the checksum takes in the type and count', () => {
    const [good] = splitK7(bytes('FF 013C 01 02 10 20 33'), 'to');
    expect([good.type, hex(good.data), good.checksumOk]).toEqual([1, '10 20', true]);
    expect(splitK7(bytes('FF 013C 01 02 10 20 30'), 'to')[0].checksumOk).toBe(false);
  });

  it('takes a count of 0 as 256 on the MO, and as no data on the TO', () => {
    const full = join('01 3C5A 01 00', new Uint8Array(253), '40 C0');
    const [first, next] = splitK7(join(full, mo(0xFF, '')), 'mo');
    expect([first.data.length, first.checksumOk, next.type]).toEqual([254, true, 0xFF]);
    expect(splitK7(bytes('FF 013C FF 00 FF'), 'to')[0]).toMatchObject({ type: 0xFF, checksumOk: true, end: 6 });
  });

  it('finds the blocks around an emulator\'s name left between them', () => {
    const image = join(mo(0, name()), '44434D4F35', mo(1, '10'), '44434D4F544F', mo(0xFF, ''));
    expect(splitK7(image, 'mo').map((b) => b.type)).toEqual([0, 1, 0xFF]);
  });

  it('tells the families apart, and neither from bytes with no block', () => {
    expect([mo(1, '10 20'), to(1, '10 20'), bytes('01 01 01 01 FF FF FF')].map(k7Family)).toEqual(['mo', 'to', null]);
  });

  it('reads a name block, but not one with a wrong checksum', () => {
    const block = mo(0, name(2, 1));
    expect(k7File(splitK7(block, 'mo')[0])).toEqual({ name: 'A.BAS', type: 2, text: false, gaps: true });
    block[block.length - 1] ^= 1;
    expect(k7File(splitK7(block, 'mo')[0])).toBeNull();
  });
});

describe('MO images out of step', () => {
  it('moves a block one bit along back onto its bytes', () => {
    // 0101 3C5A FF 02 00 behind one 0 bit.
    expect(hex(alignK7(bytes('00 80 9E 2D 7F 81 00 00'), 'mo'))).toBe('00 01 01 3c 5a ff 02 00 00');
  });

  it.each([1, 2, 3, 4, 5, 6, 7])('finds every block when each is %i bits further out', (n) => {
    const image = join(shifted(join(mo(0, name()), mo(1, '10 20')), n), shifted(mo(0xFF, ''), (n * 3) % 8));
    const found = splitK7(image, 'mo').filter((b) => b.checksumOk);
    expect(found.map((b) => [b.type, b.data.length])).toEqual([[0, 14], [1, 2], [0xFF, 0]]);
    expect(k7Family(image)).toBe('mo');
  });

  it('leaves alone a block out of step whose checksum is wrong, and any TO image', () => {
    const bad = shifted(bytes('0101 3C5A 01 04 10 20 D1'), 1);
    expect(alignK7(bad, 'mo')).toBe(bad);
    const tape = to(1, '10');
    expect(alignK7(tape, 'to')).toBe(tape);
  });

  it("puts a loader's own block in step by its leader, whatever its checksum", () => {
    const own = (leader: number) => join(times(leader, '01'), '3C5A 00 04 41 42 99');
    expect(hex(alignK7(shifted(own(8), 3), 'mo')).startsWith(hex(join('00', own(8))))).toBe(true);
    const short = shifted(own(7), 3);
    expect(alignK7(short, 'mo')).toBe(short);
  });

  it("does not step over a block because a loader's own one counts it in", () => {
    // Its count says 40 bytes, and a sound block starts after four, further out of step.
    const own = join(times(8, '01'), '3C5A 01 28 41 42 43 44');
    const image = join(shifted(own, 3), shifted(join(mo(1, '10 20'), times(40, '55')), 6));
    expect(hex(alignK7(image, 'mo'))).toContain(hex(mo(1, '10 20')));
  });
});

describe('Thomson .k7 as a tape', () => {
  it('pauses before a file and after its name and its end, and not between its blocks', () => {
    const file = join(mo(0, name()), mo(1, '10'), mo(1, '20'), mo(0xFF, ''));
    const blocks = parseK7(join(file, file), 'mo');
    const contents = hex(join(mo(1, '10'), mo(1, '20'), mo(0xFF, '')));
    expect(moBytes(blocks)).toEqual([hex(mo(0, name())), contents, hex(mo(0, name())), contents]);
    expect(blocks.map((b) => b.kind === 'csw' && b.label)).toEqual([
      'Silence', 'BASIC "A.BAS"', 'Silence', '3 blocks', 'Silence', 'BASIC "A.BAS"', 'Silence', '3 blocks', 'Silence']);
  });

  it('leaves longer after BASIC, which links its lines before it stops the motor', () => {
    const pause = (type: number) => seconds(parseK7(join(mo(0, name(type)), mo(1, '10'), mo(0xFF, '')), 'mo')[4]);
    // 1.2 s for 10K, so 4 s for 32K, and 0.9 s for the motor to stop and start.
    expect(pause(0)).toBeGreaterThanOrEqual(4.9);
    expect(pause(2)).toBeGreaterThan(0.93);
  });

  it('pauses after every block of a file flagged for it', () => {
    const blocks = parseK7(join(mo(0, name(0, 1)), mo(1, '10'), mo(1, '20'), mo(0xFF, '')), 'mo');
    expect(moBytes(blocks)).toEqual([mo(0, name(0, 1)), mo(1, '10'), mo(1, '20'), mo(0xFF, '')].map(hex));
  });

  it('gives a sound block with a short leader the one the ROM writes', () => {
    const image = join(mo(0, name(), 1), mo(1, '10', 1), mo(0xFF, '', 3));
    expect(moBytes(parseK7(image, 'mo')))
      .toEqual([hex(mo(0, name())), hex(join(mo(1, '10'), mo(0xFF, '')))]);
  });

  it('plays what is hidden after the end, with a pause before each leader there', () => {
    const own = join(times(9, '01'), '57 49 00 03', times(3, '01'), '3C');
    const image = join(mo(0, name(2)), mo(1, '10'), mo(0xFF, ''), own, own);
    expect(moBytes(parseK7(image, 'mo')).slice(2)).toEqual([hex(own), hex(own)]);
  });

  it('does not pause between a loader\'s own equal blocks, but does where they change', () => {
    // SoftBook's loader: a name of its own, then 32 bytes at a time with a checksum
    // that is not the ROM's.
    const own = (type: string, data: string) => join(times(16, '01'), '3C5A', type, data, '99');
    const image = join(mo(0, name(2)), mo(1, '10'), mo(0xFF, ''),
      own('00 04', '4142'), own('01 04', '1111'), own('01 04', '2222'), own('01 04', '3333'), own('01 03', '44'));
    expect(moBytes(parseK7(image, 'mo')).slice(2)).toEqual([
      hex(own('00 04', '4142')), hex(join(own('01 04', '1111'), own('01 04', '2222'), own('01 04', '3333'))), hex(own('01 03', '44'))]);
  });

  it("pauses before a loader's own name block when it is out of step with the last", () => {
    // Pour 20 Millions de Dollars: the ROM lets 0.3 s of tape go by as the motor
    // starts, and without a pause this name went by with it.
    const own = (type: string, data: string) => join(times(15, '01'), '3C5A', type, data, '99');
    const image = join(mo(0, name(2)), mo(1, '10'), mo(0xFF, ''), shifted(own('01 04', '1111'), 5), shifted(own('00 04', '4142'), 2));
    // The bits between the two blocks are the end of the first one's run.
    const runs = moBytes(parseK7(image, 'mo'));
    expect(runs[runs.length - 1].startsWith(hex(own('00 04', '4142')))).toBe(true);
  });

  it('keeps the TO line at rest through a pause', () => {
    const own = join(times(10, 'FF'), '01 57 49');
    const blocks = parseK7(join(to(0, name(2)), to(1, '10'), to(0xFF, ''), '55', own), 'to');
    const read: number[] = [];
    for (let r = readToByte(blocks, { block: 0, pulse: 0 }); r; r = readToByte(blocks, r.spot)) read.push(r.byte);
    expect(hex(read)).toBe(hex(join(to(0, name(2)), to(1, '10'), to(0xFF, ''), '55', own)));
    // Every level change of a pause of over a second ends one spent high.
    for (const b of blocks as CswBlock[]) {
      b.pulses.forEach((p, i) => { if (p > HZ) expect(b.startLevel! ^ (i & 1)).toBe(1); });
    }
  });

  it('makes nothing of an empty image', () => { expect(parseK7(new Uint8Array(0), 'mo')).toEqual([]); });
});

describe('Thomson recording', () => {
  it('reads back what an MO wrote, with a pause and a stray change before it', () => {
    const recorder = new MoRecorder(3.5);
    let t = 1000;
    recorder.edge(t);
    recorder.edge(t += 833);
    for (const block of [mo(0, name()), mo(1, 'A5 00 FF 01')]) {
      t += 700_000;
      recorder.edge(t);
      // The ROM's own bit is 830 cycles and not 833.
      for (const byte of block) for (let b = 7; b >= 0; b--) {
        if ((byte >> b) & 1) recorder.edge(t + 415);
        recorder.edge(t += 830);
      }
    }
    const found = splitK7(recorder.image()!, 'mo');
    expect(found.map((b) => [b.type, b.checksumOk])).toEqual([[0, true], [1, true]]);
    expect(hex(found[1].data)).toBe('a5 00 ff 01');
  });

  /** When a TO's tones change level: a 0 is 5 cycles at 4500 Hz, a 1 is 7 at 6300. */
  function tones(data: Uint8Array, start: number, clock: number): number[] {
    const out: number[] = [];
    let t = start;
    const bit = (one: number) => {
      const cycles = one ? 7 : 5, half = clock / (one ? 6300 : 4500) / 2;
      for (let i = 0; i < cycles * 2; i++) out.push(t += half);
    };
    for (const byte of data) {
      bit(0);
      for (let b = 0; b < 8; b++) bit((byte >> b) & 1);
      bit(1); bit(1);
    }
    return out;
  }

  it('reads back a TO\'s tones, to a last byte of FF', () => {
    const recorder = new ToRecorder(3.5);
    const data = join(to(1, 'A5 00 FF 01'), to(0xFF, ''));
    for (const t of tones(data, 1000, 1e6)) recorder.edge(Math.round(t));
    expect(hex(recorder.image()!)).toBe(hex(data));
  });

  it('has nothing to save when nothing written makes a block', () => {
    const recorder = new MoRecorder(3.5);
    for (let t = 0; t < 100_000; t += 830) recorder.edge(t);
    expect(recorder.image()).toBeNull();
    expect(new ToRecorder(3.5).image()).toBeNull();
  });

  it('makes a data line of a recording of a TO tape', () => {
    const rate = 44100;
    const data = to(1, 'A5 3C');
    const edges = tones(data, rate / 10, rate);
    const samples = new Int16Array(Math.ceil(edges[edges.length - 1]) + rate / 10);
    let edge = 0, sign = 1;
    for (let i = 0; i < samples.length; i++) {
      while (edge < edges.length && edges[edge] <= i) { edge++; sign = -sign; }
      samples[i] = edge === 0 || edge === edges.length ? 0 : sign * 12000;
    }
    const line = toWavBlocks(encodeWav16(samples, rate));
    const read: number[] = [];
    for (let r = readToByte(line, { block: 0, pulse: 0 }); r; r = readToByte(line, r.spot)) read.push(r.byte);
    // The first tone may be taken for part of the silence, but the leader is long.
    expect(hex(read)).toContain('ff ff ff 01 3c 01 02 a5 3c e4');
  });
});

/** Both boards with a stand-in ROM that jumps to a loop. */
const BOARDS = {
  mo5: {
    make: () => new Mo5Machine(), rom: 0x4000, control: 0xA7C2, other: 'to770', otherName: 'TO7/70',
    tape: to(1, '10 20'),
    /** The tape input, bit 7 of PIA port A. */
    input: (m: Mo5Machine | To770Machine) => { m.memory.writeByte(0xA7C2, m.memory.peekByte(0xA7C2) | 4); return m.memory.readByte(0xA7C0) & 0x80; },
  },
  to770: {
    make: () => new To770Machine(), rom: 0x1800, control: 0xE7CA, other: 'mo5', otherName: 'MO5',
    tape: mo(1, '10 20'),
    /** Bit 7 of the MC6846's port. */
    input: (m: Mo5Machine | To770Machine) => m.memory.readByte(0xE7C3) & 0x80,
  },
};
/** PIA control words that hold CA2 low (motor on) and high. */
const ON = 0x34, OFF = 0x3C;

describe.each(['mo5', 'to770'] as const)('the tape recorder on the %s', (model) => {
  const board = BOARDS[model];
  let m: Mo5Machine | To770Machine;
  const motor = (on: boolean) => m.memory.writeByte(board.control, on ? ON : OFF);
  const settings = (o: Record<string, boolean>) =>
    m.applySettings({ get: <T>(key: string, d: T) => (key in o ? o[key] as T : d) } as never);
  /** Low for a second, then high for one. */
  const tape = (): TapeBlock[] => [{ kind: 'csw', startLevel: 0, pulses: Uint32Array.of(HZ, HZ) }];

  beforeEach(() => {
    m = board.make();
    const rom = new Uint8Array(board.rom).fill(0x12);
    rom.set([0x61, 0x00], board.rom - 2);
    m.loadROM(rom);
    m.reset();
    // ORCC #$50 / BRA to itself.
    [0x1A, 0x50, 0x20, 0xFE].forEach((b, i) => m.memory.writeByte(0x6100 + i, b));
    if (model === 'to770') { m.memory.writeByte(0xE7C1, 0x30); m.memory.writeByte(0xE7C2, 0x7D); }
    motor(false);
  });
  afterEach(() => m.destroy());

  it('has its input high with the motor off, and on with no tape', () => {
    expect(board.input(m)).toBe(0x80);
    motor(true);
    expect(board.input(m)).toBe(0x80);
  });

  it('moves only while the motor runs, and rests high when it stops', () => {
    m.services.tape!.mountBlocks(tape(), 'a.k7');
    m.runUntil(75);
    expect(board.input(m)).toBe(0x80);
    motor(true);
    m.runUntil(25);
    expect(board.input(m)).toBe(0);
    motor(false);
    expect(board.input(m)).toBe(0x80);
    m.runUntil(50);
    motor(true);
    m.runUntil(20);
    // 45 frames of 20 ms into the low second, then 55.
    expect(board.input(m)).toBe(0);
    m.runUntil(10);
    expect(board.input(m)).toBe(0x80);
    expect(m.cassette.deck.finished).toBe(false);
  });

  it('holds still when the user pauses it, whatever the motor does', () => {
    m.services.tape!.mountBlocks(tape(), 'a.k7');
    motor(true);
    m.runUntil(10);
    m.services.tape!.pause();
    motor(false); motor(true);
    m.runUntil(75);
    expect(board.input(m)).toBe(0x80);
    m.services.tape!.resume();
    m.runUntil(10);
    expect(board.input(m)).toBe(0);
  });

  it('runs flat out while the tape moves, unless that is turned off', () => {
    m.services.tape!.mountBlocks(tape(), 'a.k7');
    motor(true);
    m.runUntil(2);
    expect(m.cassette.turboActive).toBe(true);
    settings({ 'tape-turbo-load': false });
    m.runUntil(2);
    expect(m.cassette.turboActive).toBe(false);
  });

  it('keeps the tape and its place in a snapshot', async () => {
    m.services.tape!.mountBlocks(tape(), 'a.k7');
    motor(true);
    m.runUntil(40);
    const { snapshots } = m.services;
    const { ext } = snapshots!.formats()[0];
    const saved = await snapshots!.save(ext);
    m.runUntil(30);
    m.services.tape!.eject();
    await snapshots!.apply(saved, `a${ext}`);
    expect(m.services.tape!.name).toBe('a.k7');
    expect(board.input(m)).toBe(0);
    m.runUntil(15);
    expect(board.input(m)).toBe(0x80);
    expect(m.cassette.deck.finished).toBe(false);
  });

  it.each([false, true])('goes on in another machine from a snapshot (paused by the user: %s)', async (paused) => {
    m.services.tape!.mountBlocks(tape(), 'a.k7');
    motor(true);
    m.runUntil(40);
    if (paused) m.services.tape!.pause();
    const { ext } = m.services.snapshots!.formats()[0];
    const saved = await m.services.snapshots!.save(ext);
    const rom = m.memory.rom;
    m.destroy();
    m = board.make();
    m.loadROM(rom);
    m.reset();
    await m.services.snapshots!.apply(saved, `a${ext}`);
    // Paused, the tape stays where it is even when the motor starts again.
    if (paused) { motor(false); motor(true); }
    expect(board.input(m)).toBe(paused ? 0x80 : 0);
    m.runUntil(20);
    expect(board.input(m)).toBe(0x80);
    m.services.tape!.resume();
    m.runUntil(1);
    expect(board.input(m)).toBe(paused ? 0 : 0x80);
  });

  it('asks for the other Thomson when the tape is one of its', async () => {
    const reason = expect.stringContaining(`tape for the ${board.otherName}`);
    expect(await m.services.media.mount(board.tape, 'b.k7')).toMatchObject({ ok: false, message: reason });
    const requestModel = vi.fn(async () => true);
    m.attachHost({ requestModel, setStatus: () => {} } as unknown as MachineHost);
    expect(await m.services.media.mount(board.tape, 'b.k7')).toMatchObject({ ok: true, replay: true });
    expect(requestModel).toHaveBeenCalledWith(board.other, reason);
    expect(m.cassette.deck.loaded).toBe(false);
  });

  it('refuses a .wav that is not one and an empty image, and keeps the tape in the deck', async () => {
    m.services.tape!.mountBlocks(tape(), 'a.k7');
    expect(await m.services.media.mount(bytes('01 02 03'), 'b.wav')).toMatchObject({ ok: false });
    expect(await m.services.media.mount(new Uint8Array(0), 'b.k7')).toMatchObject({ ok: false });
    expect(m.services.tape!.name).toBe('a.k7');
  });

  it('has nothing to save until something is written', () => {
    expect(m.services.tape!.recordedBytes?.() ?? null).toBeNull();
  });
});

describe('typing at a busy Thomson', () => {
  let m: Mo5Machine;
  const A = { row: -1, col: -1 };
  /** The computer looks at the contact, as its ROM does through port B. */
  const look = () => m.keyboard.isPressed(A.row, A.col);
  beforeEach(() => {
    m = new Mo5Machine();
    const rom = new Uint8Array(0x4000).fill(0x12);
    rom.set([0x61, 0x00], 0x3FFE);
    m.loadROM(rom);
    m.reset();
    [0x1A, 0x50, 0x20, 0xFE].forEach((b, i) => m.memory.writeByte(0x6100 + i, b));
    const probe = m.keyboard;
    probe.pressChar('A');
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
      if (probe.isPressed(row, col) && !(probe.releaseAll(), probe.isPressed(row, col))) Object.assign(A, { row, col });
      probe.pressChar('A');
    }
    probe.releaseAll();
  });
  afterEach(() => m.destroy());

  it('holds each key until the computer has looked at it, down and then up', () => {
    m.typeText('AA');
    m.runUntil(50);
    expect(m.pasteRemaining).toBe(1);
    expect(look()).toBe(true);
    m.runUntil(20);
    // Let go, and not pressed again until that has been seen.
    expect(m.pasteRemaining).toBe(1);
    m.keyboard.isPressed(A.row, A.col ^ 1);
    expect(look()).toBe(false);
    m.runUntil(20);
    expect(m.pasteRemaining).toBe(0);
    m.keyboard.isPressed(A.row, A.col ^ 1);
    expect(look()).toBe(true);
  });

  it('gives up waiting for a program that never looks', () => {
    m.typeText('AA');
    m.runUntil(500);
    expect(m.pasteRemaining).toBe(0);
    expect(look()).toBe(false);
  });
});
