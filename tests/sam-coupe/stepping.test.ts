import { describe, expect, it } from 'vitest';
import { BEAM_IRQ, BeamLog } from '@/debug/beam-log.ts';
import { writePort } from '@/machines/sam-coupe/io.ts';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';

// ROM HALT fetches give an exact four-T grid independent of picture waits.
function haltedAt(t: number, program: number[] = []) {
  const m = new SamCoupeMachine('sam-coupe', null, 256);
  const rom = new Uint8Array(32768);
  rom.set([0x76, ...program]);
  rom.set([0x14, 0xc9], 0x38); // INC D / RET
  m.loadROM(rom);
  m.reset();
  m.cpu.sp = 0xc000;
  m.cpu.im = 1;
  m.cpu.d = 0;
  writePort(m, 0xfc, 0x40, 0);
  writePort(m, 0xf8, 0x7f, 0);
  writePort(m, 0xf9, 0, 0);
  m.beamTarget = { frame: 0, t };
  m.runUntil(1);
  expect(m.beam()).toEqual({ frame: 0, t });
  return m;
}

describe('SAM debugger stepping', () => {
  it('advances the first eight dots and leaves later dots alone', () => {
    const m = haltedAt(26244);
    const row = new Uint32Array(m.pixels.buffer, (48 * 624 + 56) * 4, 512);
    const next = row[8];
    m.services.debug.stepOne();
    expect(m.beam()).toEqual({ frame: 0, t: 26248 });
    expect([...row.slice(0, 8)]).toEqual(Array(8).fill(0xffffffff));
    expect(row[8]).toBe(next);
    writePort(m, 0xf8, 0x22, 26248);
    m.runUntil(1);
    expect([row[7], row[8]]).toEqual([0xffffffff, 0xff0000db]);
    m.destroy();
  });

  it('spends one HALT fetch per raw step, then accepts LINE at the boundary', () => {
    const m = haltedAt(26108);
    m.cpu.iff1 = true;
    m.beamLog = new BeamLog(8);
    m.interruptLogging = true;
    m.services.debug.stepOne();
    expect(m.cpu.halted).toBe(true);
    expect(m.beam()).toEqual({ frame: 0, t: 26112 });
    m.services.debug.stepOne();
    expect(m.cpu.pc).toBe(0x38);
    expect(m.cpu.d).toBe(0);
    expect(m.beamLog.get(0)).toMatchObject({ kind: BEAM_IRQ, pc: 1, t: 26127 });
    m.services.debug.stepOut();
    expect(m.cpu.d).toBe(1);
    expect(m.cpu.pc).toBe(1);
    expect(m.beamLog.get(1)).toMatchObject({ kind: BEAM_IRQ, flags: 2, t: 26143 });
    m.destroy();
  });

  it.each(['stepInto', 'stepOver'] as const)('%s waits for LINE instead of injecting an early INT', action => {
    const m = haltedAt(26000);
    m.cpu.iff1 = true;
    m.services.debug[action]();
    expect(m.beam()).toEqual({ frame: 0, t: 26127 });
    expect(m.cpu.pc).toBe(0x38);
    expect(m.cpu.d).toBe(0);
    m.destroy();
  });

  it('shows the next bus action and skips the PC trap when LINE preempts it', () => {
    const m = haltedAt(26108);
    m.cpu.iff1 = true;
    expect(m.services.debug.stepLine()).toContain('HALT');
    m.services.debug.stepOne();
    expect(m.services.debug.stepLine()).toContain('INT (LINE)');
    m.onTrap = () => true;
    m.runUntil(1);
    expect(m.stopReason).toMatchObject({ kind: 'trap', pc: 0x38 });
    m.destroy();
  });

  it('wakes a masked HALT only on BREAK, ahead of a pending FRAME', () => {
    const m = haltedAt(119804);
    m.services.debug.stepOver();
    expect(m.cpu.halted).toBe(true);
    expect(m.beam()).toEqual({ frame: 1, t: 0 });
    m.keyboard.breakPending = true;
    expect(m.services.debug.stepLine()).toContain('NMI (BREAK)');
    m.services.debug.stepInto();
    expect(m.cpu.pc).toBe(0x66);
    expect(m.beam()).toEqual({ frame: 1, t: 15 });
    m.destroy();
  });

  it('advances through the bottom border to the real FRAME pulse', () => {
    const m = haltedAt(99840);
    m.cpu.iff1 = true;
    m.services.debug.stepInto();
    expect(m.beam()).toEqual({ frame: 1, t: 15 });
    expect(m.cpu.pc).toBe(0x38);
    m.destroy();
  });

  it('honours EI delay when the following instruction reaches the end of LINE', () => {
    const m = haltedAt(26232, [0xfb, 0x76]);
    m.cpu.halted = false;
    for (let i = 0; i < 3; i++) m.services.debug.stepOne();
    expect(m.cpu.halted).toBe(true);
    expect(m.cpu.pc).toBe(3);
    expect(m.beam()).toEqual({ frame: 0, t: 26244 });
    m.destroy();
  });

  it('carries a straddling instruction into FRAME and accepts it on the next step', () => {
    const m = haltedAt(119804, [0xdb, 0xf9]);
    m.cpu.halted = false;
    m.cpu.iff1 = true;
    m.services.debug.stepOne();
    expect(m.cpu.a).toBe(0xf7);
    expect(m.frameNumber).toBe(1);
    expect(m.beam()).toEqual({ frame: 1, t: 8 });
    expect(m.services.debug.stepLine()).toContain('INT (FRAME)');
    m.services.debug.stepOne();
    expect(m.beam()).toEqual({ frame: 1, t: 23 });
    expect(m.cpu.pc).toBe(0x38);
    m.destroy();
  });

  it('steps an instruction even if a watchpoint left the previous frame open past INT', () => {
    const m = haltedAt(119804, [0xdb, 0xf9, 0x14]);
    m.cpu.halted = false;
    m.cpu.a = 0xff;
    m.portWatchpoints.add(0xfff9);
    m.runUntil(1);
    expect(m.stopReason?.kind).toBe('port');
    m.services.debug.stepOne();
    expect(m.stopReason).toBeNull();
    expect(m.cpu.d).toBe(1);
    expect(m.beam()).toEqual({ frame: 1, t: 12 });
    m.destroy();
  });

  it('keeps charging display waits when stepping from between frames', () => {
    const m = haltedAt(119804);
    m.runUntil(1);
    m.memory.page(0x20, 0);
    m.memory.ram[0][1] = 0x76;
    // T26240 is a display slot. RAM HALT gets T26244, ending at T26248.
    for (let i = 0; i < 6561; i++) m.services.debug.stepOne();
    expect(m.beam()).toEqual({ frame: 1, t: 26248 });
    m.destroy();
  });
});
