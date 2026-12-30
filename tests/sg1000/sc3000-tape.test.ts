/**
 * The SC-3000's cassette signal and port. The format is SMS Power's "Tape
 * Format": 1200 baud, a 0 is one cycle of 1200 Hz and a 1 two of 2400 Hz; a byte
 * is a 0, eight bits and two 1s; a header is key 16 or 26, a 16-character name
 * and a length, with a check byte that brings the sum to nothing.
 */

import { describe, expect, it } from 'vitest';
import type { CswBlock } from '@/media/tape/tap.ts';
import {
  decodeSc3000Pulses, parseSc3000Bit, sc3000BlockPulses, sc3000CheckGood,
} from '@/media/tape/sc3000-tape.ts';
import type { Sg1000Machine } from '@/machines/sg1000/sg1000-machine.ts';
import { machineWith, rom } from './helpers.ts';

const ascii = (s: string): Uint8Array => Uint8Array.from(s, c => c.charCodeAt(0));
/** One byte as the `.bit` characters of its frame. */
const frame = (v: number): string =>
  '0' + Array.from({ length: 8 }, (_, b) => (v >> b) & 1).join('') + '11';

const NAME = 'STAR JACKER     ';
/** A header for a program of 0x0102 bytes. */
const HEADER = [...ascii(NAME), 0x01, 0x02];
const check = (bytes: readonly number[]): number => (256 - (bytes.reduce((a, b) => a + b, 0) & 0xFF)) & 0xFF;
const bitFile = (leader: number, key: number, bytes: readonly number[]): string =>
  '1'.repeat(leader) + [key, ...bytes, check(bytes)].map(frame).join('');

describe('SC-3000 .bit files', () => {
  it('turns 1, 0 and space into the documented lengths', () => {
    const [block] = parseSc3000Bit(ascii('1' + '0' + '1')) as CswBlock[];
    // 3.5 MHz / 4800 = 729 1/6 and / 2400 = 1458 1/3, each edge rounded from the
    // exact time since the start: 729.2, 1458.3, 2187.5, 2916.7, 4375, 5833.3,
    // 6562.5, 7291.7, 8020.8, 8750.
    expect(Array.from(block.pulses)).toEqual([729, 729, 730, 729, 1458, 1458, 730, 729, 729, 729]);
  });

  it('keeps exact time over a long run', () => {
    const [block] = parseSc3000Bit(ascii('1'.repeat(12_000))) as CswBlock[];
    expect(block.pulses.reduce((a, b) => a + b, 0)).toBe(35_000_000);   // 10 seconds
  });

  it('starts a block after a silence, and puts the silence in front of it', () => {
    const blocks = parseSc3000Bit(ascii('11' + ' '.repeat(1200) + '11')) as CswBlock[];
    expect(blocks).toHaveLength(2);
    expect(blocks[0].pulses).toHaveLength(8);
    expect(blocks[1].pulses).toHaveLength(9);
    expect(blocks[1].pulses[0]).toBe(3_500_000);   // a second
  });

  it('names a header by its file and a program by its size', () => {
    const text = bitFile(3600, 0x16, HEADER) + ' '.repeat(1200) + bitFile(3600, 0x17, [1, 2, 3, 4, 5]);
    const blocks = parseSc3000Bit(ascii(text)) as CswBlock[];
    expect(blocks.map(b => [b.label, b.detail])).toEqual([
      ['"STAR JACKER"', 'BASIC'], ['Program (5 bytes)', 'BASIC'],
    ]);
  });

  it('refuses text that is not a .bit file', () => {
    expect(() => parseSc3000Bit(ascii('1010 hello'))).toThrow();
    expect(() => parseSc3000Bit(ascii('     '))).toThrow();
  });
});

describe('reading SC-3000 blocks from a signal', () => {
  it.each([0.88, 1, 1.12])('reads a tape running at %f of its speed', speed => {
    const pulses = Array.from(sc3000BlockPulses(0x26, Uint8Array.from(HEADER)), p => Math.round(p / speed));
    const [block] = decodeSc3000Pulses(pulses);
    expect(block).toMatchObject({ key: 0x26, header: true, type: 'Machine code', name: 'STAR JACKER' });
    expect(sc3000CheckGood(block)).toBe(true);
  });

  it('sees a damaged byte by its check', () => {
    const [block] = decodeSc3000Pulses(sc3000BlockPulses(0x17, Uint8Array.of(1, 2, 3)));
    expect(sc3000CheckGood(block)).toBe(true);
    block.data[1] ^= 0x10;
    expect(sc3000CheckGood(block)).toBe(false);
  });

  it('finds both blocks of a recording with no silence between them', () => {
    const joined = [...sc3000BlockPulses(0x16, Uint8Array.from(HEADER)), ...sc3000BlockPulses(0x17, Uint8Array.of(9))];
    expect(decodeSc3000Pulses(joined).map(b => b.key)).toEqual([0x16, 0x17]);
  });

  it('finds nothing in noise', () => {
    expect(decodeSc3000Pulses(Array.from({ length: 5000 }, (_, i) => 200 + (i * 7919) % 3000))).toEqual([]);
  });
});

// ── The port ───────────────────────────────────────────────────────────────

type Item = number | { rel: string } | { abs: string } | { label: string };

/** Lay out Z80 code with labels. */
function assemble(items: readonly Item[]): number[] {
  const labels = new Map<string, number>();
  let at = 0;
  for (const i of items) {
    if (typeof i === 'number' || 'rel' in i) at++;
    else if ('abs' in i) at += 2;
    else labels.set(i.label, at);
  }
  const out: number[] = [];
  for (const i of items) {
    if (typeof i === 'number') out.push(i);
    else if ('rel' in i) out.push((labels.get(i.rel)! - out.length - 1) & 0xFF);
    else if ('abs' in i) out.push(labels.get(i.abs)! & 0xFF, labels.get(i.abs)! >> 8);
  }
  return out;
}

const call = (abs: string): Item[] => [0xCD, { abs }];
const jr = (op: number, rel: string): Item[] => [op, { rel }];
const JR = 0x18, NZ = 0x20, Z = 0x28, NC = 0x30, C = 0x38;

/**
 * A loader that times half cycles as a tape routine must, reading port DD with
 * the row left alone, and stores `count` bytes at C100. It waits for a leader,
 * so it finds the tape wherever it starts.
 */
function loader(count: number): Uint8Array {
  return rom(0x2000, { 0: assemble([
    0xF3, 0x31, 0x00, 0xC8,                      // DI : LD SP,C800
    0x3E, 0x92, 0xD3, 0xDF, 0x3E, 0x07, 0xD3, 0xDE,   // the 8255 as usual, row 7
    0x21, 0x00, 0xC1, 0x0E, 0x00,                // LD HL,C100 : LD C,0
    { label: 'leader' }, 0x16, 0x00,             // 256 short half cycles in a row
    { label: 'more' }, ...call('edge'), ...jr(NC, 'leader'), 0x15, ...jr(NZ, 'more'),
    { label: 'start' }, ...call('edge'), ...jr(C, 'start'), ...call('edge'),
    { label: 'byte' }, 0x16, 0x08,
    { label: 'bits' }, ...call('bit'), 0xCB, 0x1B, 0x15, ...jr(NZ, 'bits'),   // RR E
    ...call('bit'), ...call('bit'),
    0x73, 0x23, 0x7D, 0xFE, count,               // LD (HL),E : INC HL : LD A,L : CP count
    ...jr(Z, 'done'), ...call('bit'), ...jr(JR, 'byte'),
    { label: 'done' }, ...jr(JR, 'done'),
    { label: 'bit' }, ...call('edge'), ...jr(NC, 'zero'),
    ...call('edge'), ...call('edge'), ...call('edge'), 0x37, 0xC9,
    { label: 'zero' }, ...call('edge'), 0xA7, 0xC9,
    // Count passes to the next edge; carry set for a short half cycle.
    { label: 'edge' }, 0x06, 0x00,
    { label: 'wait' }, 0x04, 0xDB, 0xDD, 0xA9, 0xE6, 0x80, ...jr(Z, 'wait'),
    0x79, 0xEE, 0x80, 0x4F, 0x78, 0xFE, 0x1C, 0xC9,
  ]) });
}

const PROGRAM = [0x00, 0xFF, 0x55, 0xAA, 0x01, 0x80, 0x7E, 0x3C];

function withTape(m: Sg1000Machine, bytes: readonly number[]): void {
  const pulses = sc3000BlockPulses(0x17, Uint8Array.from(bytes));
  m.services.tape!.mountBlocks([{ kind: 'csw', pulses }], 'test');
}

const loaded = (m: Sg1000Machine, n: number): number[] => Array.from(m.memory.readBlock(0xC100, n));

describe('the SC-3000 cassette port', () => {
  it('releases a waiting tape to a loader, reads it, and holds it afterwards', () => {
    const m = machineWith(loader(10), 'sc3000');
    withTape(m, PROGRAM);
    // Silence after the program, so there is tape left to hold.
    m.tape.blocks.push({ kind: 'csw', pulses: Uint32Array.of(35_000_000) });
    expect(m.tape.paused).toBe(true);
    m.tick();
    expect(m.cassette.running).toBe(true);
    expect(m.cassette.turboActive).toBe(true);
    for (let i = 0; i < 300; i++) m.tick();
    // The key, the program and the check byte.
    expect(loaded(m, 10)).toEqual([0x17, ...PROGRAM, (256 - (0x339 & 0xFF)) & 0xFF]);
    expect(m.tape.paused).toBe(true);
    expect(m.cassette.turboActive).toBe(false);
    expect(m.tape.finished).toBe(false);
  });

  it('does not take a keyboard scan for a loader', () => {
    // Every row in turn, port A then port B, as fast as the CPU can.
    const m = machineWith(rom(0x2000, { 0: assemble([
      0xF3, 0x3E, 0x92, 0xD3, 0xDF,
      { label: 'scan' }, 0x0E, 0x07,
      { label: 'row' }, 0x79, 0xD3, 0xDE, 0xDB, 0xDC, 0xDB, 0xDD, 0x0D, ...jr(NZ, 'row'), ...jr(JR, 'scan'),
    ]) }), 'sc3000');
    withTape(m, PROGRAM);
    for (let i = 0; i < 120; i++) m.tick();
    expect(m.tape.paused).toBe(true);
  });

  it('leaves the tape alone after the user stops it, until they play it again', () => {
    const m = machineWith(loader(10), 'sc3000');
    withTape(m, PROGRAM);
    m.tick();
    m.services.tape!.pause();
    for (let i = 0; i < 10; i++) m.tick();
    expect(m.cassette.running).toBe(false);
    m.services.tape!.play();
    m.tick();
    expect(m.cassette.running).toBe(true);
  });

  it('never holds a tape the user started', () => {
    const m = machineWith(rom(0x2000, { 0: [0xF3, 0x18, 0xFE] }), 'sc3000');
    withTape(m, PROGRAM);
    m.services.tape!.play();
    for (let i = 0; i < 90; i++) m.tick();
    expect(m.cassette.running).toBe(true);
    expect(m.cassette.turboActive).toBe(false);
  });

  it('saves what port C bit 4 wrote as a recording that loads again', async () => {
    const m = machineWith(rom(0x2000, { 0: [0xF3, 0x18, 0xFE] }), 'sc3000');
    m.cpu.portOut(0xDF, 0x92);
    expect(m.services.tape!.recordedBytes()).toBeNull();
    let level = 0;
    const write = (pulses: Uint32Array): void => {
      for (const p of pulses) {
        level ^= 1;
        // As BASIC Level III does it: the 8255's own set and reset of bit 4.
        m.cpu.portOut(0xDF, 4 << 1 | level);
        m.cpu.tStates += Math.round(p * 3_579_545 / 3_500_000);
      }
    };
    write(sc3000BlockPulses(0x16, Uint8Array.from(HEADER)));
    m.cpu.tStates += 3_579_545;
    write(sc3000BlockPulses(0x17, Uint8Array.from(PROGRAM)));
    const saved = m.services.tape!.recordedBytes()!;
    expect(saved.filename).toBe('STAR-JACKER.wav');

    const other = machineWith(loader(10), 'sc3000');
    const r = await other.services.media.mount(saved.data, saved.filename);
    expect(r).toMatchObject({ ok: true, target: 'tape' });
    expect(other.services.tape!.blocks.some(b => b.label === '"STAR JACKER"')).toBe(true);
    // The first block it finds is the header.
    for (let i = 0; i < 400; i++) other.tick();
    expect(loaded(other, 10)).toEqual([0x16, ...ascii('STAR JACK')]);
  });
});
