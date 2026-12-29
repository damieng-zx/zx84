import { describe, expect, it } from 'vitest';
import { BeamLog } from '@/debug/beam-log.ts';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import { writePort } from '@/machines/sam-coupe/io.ts';
import { beamHeader, lineCycle } from '../../mcp/beam.ts';

// Repeated four-T HALT fetches from ROM allow an exact start without
// bypassing the machine's frame loop or its watched bus transactions.
function at(t: number, program: number[]) {
  const m = new SamCoupeMachine('sam-coupe', null, 256);
  const rom = new Uint8Array(32768);
  rom.set([0x76, ...program, 0x76]);
  m.loadROM(rom);
  m.reset();
  writePort(m, 0xfc, 0x40, 0);
  m.beamTarget = { frame: 0, t };
  m.runUntil(1);
  expect(m.beam()).toEqual({ frame: 0, t });
  m.cpu.halted = false;
  m.beamLog = new BeamLog(16);
  return m;
}

describe('SAM beam log timing', () => {
  it('counts display-relative cycles from the first output dot', () => {
    const m = new SamCoupeMachine('sam-coupe', null, 512);
    // Interval 68, first fetch at T128, output at T132.
    const info = m.beamInfo();
    expect(lineCycle(26244, info, true)).toEqual({ line: 0, cycle: 0 });
    expect(lineCycle(99840, info, true)).toEqual({ line: 191, cycle: 252 });
    const header = beamHeader(m, new BeamLog(1), { relDisplay: true });
    expect(header).toContain('t=26244 (line 68, cycle 132)');
    expect(header).toContain('write completion');
    m.destroy();
  });

  it('captures a palette write at line wrap while the previous row is still visible', () => {
    const m = at(26484, [0xed, 0x51]); // OUT (C),D
    m.cpu.bc = 0xf8;
    m.cpu.d = 0x7f;
    m.portLogPorts.add(0xf8);
    const log = m.beamLog!;
    log.setFilter(null, { min: 69, max: 69 }, 384);
    m.runUntil(1);
    expect(log.length).toBe(1);
    expect(log.get(0)).toMatchObject({ frame: 0, t: 26496, pc: 1, addr: 0xf8, value: 127, flags: 3 });
    const row = new Uint32Array(m.pixels.buffer, (48 * 624 + 56) * 4, 512);
    expect(row.findIndex(dot => dot === 0xffffffff)).toBe(504);
    m.destroy();
  });

  it('reports a screen write one T before fetch and preserves the watch value filter', () => {
    const m = at(26232, [0x77, 0x70]); // LD (HL),A / LD (HL),B
    m.cpu.hl = 0x8000;
    m.cpu.a = 0x55;
    m.cpu.b = 0;
    m.memWatchpoints = [{ start: 0x8000, end: 0x8000, mode: 'write', action: 'log', values: [0x55] }];
    writePort(m, 0x1f8, 0x7f, 26232);
    m.runUntil(1);
    const log = m.beamLog!;
    expect(log.length).toBe(1);
    expect(log.get(0)).toMatchObject({ t: 26239, pc: 1, addr: 0x8000, value: 0x55, flags: 1 });
    expect(m.memory.ram[0][0]).toBe(0);
    expect(new Uint32Array(m.pixels.buffer)[48 * 624 + 56]).toBe(0xffffffff);
    m.destroy();
  });

  it('places a port write ending exactly at frame INT at T0 of the new frame', () => {
    const m = at(119796, [0xed, 0x51]); // OUT (C),D
    m.cpu.bc = 0xf8;
    m.cpu.d = 0x22;
    m.portLogPorts.add(0xf8);
    m.runUntil(1);
    expect(m.beamLog!.get(0)).toMatchObject({ frame: 1, t: 0, value: 0x22 });
    expect(new Uint32Array(m.pixels.buffer).at(-1)).toBe(0xff000000);
    m.runUntil(1);
    expect(new Uint32Array(m.pixels.buffer)[0]).toBe(0xff0000db);
    m.destroy();
  });

  it('keeps the same beam position when resuming a watchpoint across frame INT', () => {
    const m = at(119804, [0xdb, 0xf9]);
    m.cpu.a = 0xff;
    m.portWatchpoints.add(0xfff9);
    m.runUntil(1);
    expect(m.stopReason?.kind).toBe('port');
    expect(m.beam()).toEqual({ frame: 1, t: 8 });
    m.runUntil(1); // close the previous frame without executing another instruction
    expect(m.beam()).toEqual({ frame: 1, t: 8 });
    m.destroy();
  });

  it('logs memory reads at the RAM grant and wraps a following write into the next frame', () => {
    const m = at(119800, [0x34]); // INC (HL)
    m.cpu.hl = 0x8000;
    m.memWatchpoints = [{ start: 0x8000, end: 0x8000, mode: 'rw', action: 'log' }];
    m.runUntil(1);
    const log = m.beamLog!;
    expect(log.length).toBe(2);
    expect(log.get(0)).toMatchObject({ frame: 0, t: 119804, pc: 1, flags: 0, value: 0 });
    expect(log.get(1)).toMatchObject({ frame: 1, t: 3, pc: 1, flags: 1, value: 1 });
    m.destroy();
  });

  it('filters a STATUS read by the frame in which the CPU samples it', () => {
    const m = at(119804, [0xdb, 0xf9]); // IN A,(F9)
    m.cpu.a = 0xf7;
    m.portLogPorts.add(0xf7f9);
    const log = m.beamLog!;
    log.setFilter({ min: 1, max: 1 }, { min: 0, max: 0 }, 384);
    m.runUntil(1);
    expect(log.length).toBe(1);
    expect(log.get(0)).toMatchObject({ frame: 1, t: 7, pc: 1, addr: 0xf7f9, value: 0xf7, flags: 2 });
    expect(m.beam()).toEqual({ frame: 1, t: 8 });
    m.destroy();
  });
});

// The return address is the PC at the interrupt boundary. Entry is a
// separate bus sequence, before any instruction in the handler executes.
describe('SAM interrupt entry watchpoints', () => {
  it('attributes the IM 2 stack and vector accesses to the interrupted PC', () => {
    const m = at(26108, [0]); // NOP ends at the row 0 compare with PC = 2
    m.cpu.sp = 0xc000;
    m.cpu.i = 0x84;
    m.cpu.im = 2;
    m.cpu.iff1 = true;
    m.memory.ram[0].set([0x80, 0x80], 0x4ff);
    m.memWatchpoints = [{ start: 0x84ff, end: 0xbfff, mode: 'rw', action: 'log' }];
    m.interruptLogging = true;
    m.breakpoints.add(0x8080);
    writePort(m, 0xf9, 0, 26108);
    m.runUntil(1);
    // Seven T acknowledge. Four internal accesses get border slots
    // 8,12,16,20. Writes complete three T later, reads log the grant.
    const log = m.beamLog!;
    expect(log.length).toBe(5);
    const accesses = Array.from({ length: 4 }, (_, i) => log.get(i));
    expect(accesses.map(e => [e.pc, e.addr, e.value, e.t - 26112])).toEqual([
      [2, 0xbfff, 0, 11], [2, 0xbffe, 2, 15],
      [2, 0x84ff, 0x80, 16], [2, 0x8500, 0x80, 20],
    ]);
    expect(log.get(4)).toMatchObject({ pc: 2, addr: 0x8080, t: 26135 });
    m.destroy();
  });

  it.each([
    { accept: 108, entry: 135, x: 56 },
    { accept: 112, entry: 143, x: 72 },
  ])('stops on the high IM 2 vector byte after accepting LINE at T$accept', ({ accept, entry, x }) => {
    // Start one NOP before the compare. EI and the following NOP
    // put the low vector read either just before or after the T128 fetch.
    const m = at(26108, [...Array(accept / 4 - 1).fill(0), 0xfb, 0]);
    m.cpu.sp = 0xc000;
    m.cpu.i = 0x85;
    m.cpu.im = 2;
    m.cpu.bc = 0xf8;
    m.cpu.d = 0x7f;
    m.memory.ram[0].set([0x20, 0x81], 0x5ff);
    m.memory.ram[0].set([0xed, 0x51, 0x76], 0x120); // OUT (C),D / HALT
    m.memWatchpoints = [{ start: 0x8600, end: 0x8600, mode: 'read' }];
    writePort(m, 0xf9, 0, 26108);
    m.runUntil(1);
    expect(m.stopReason).toMatchObject({ kind: 'watch', pc: 0x8120 });
    expect(m.beam()).toEqual({ frame: 0, t: 26112 + entry });
    m.runUntil(1);
    const row = new Uint32Array(m.pixels.buffer, (48 * 624 + 56) * 4, 512);
    expect(row.findIndex(dot => dot === 0xffffffff)).toBe(x);
    m.destroy();
  });

  it.each([
    { name: 'LINE', nmi: false, handler: 0x38 },
    { name: 'BREAK', nmi: true, handler: 0x66 },
  ])('stops on a $name stack write before the first handler instruction', ({ nmi, handler }) => {
    const m = at(26112, []);
    m.cpu.sp = 0xc000;
    m.cpu.im = 1;
    m.cpu.iff1 = true;
    m.cpu.d = 0;
    m.memory.rom[0].set([0x14, 0xc9], handler); // INC D / RET
    if (nmi) m.keyboard.breakPending = true;
    else writePort(m, 0xf9, 0, 26112);
    m.memWatchpoints = [{ start: 0xbfff, end: 0xbfff, mode: 'write' }];
    m.runUntil(1);
    expect(m.stopReason).toMatchObject({ kind: 'watch', pc: handler });
    expect(m.beam()).toEqual({ frame: 0, t: 26127 });
    expect(m.cpu.d).toBe(0);
    expect(m.cpu.sp).toBe(0xbffe);
    m.breakpoints.add(1);
    m.runUntil(1);
    expect(m.stopReason).toMatchObject({ kind: 'breakpoint', pc: 1 });
    expect(m.cpu.d).toBe(1);
    expect(m.cpu.sp).toBe(0xc000);
    m.destroy();
  });
});
