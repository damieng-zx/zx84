/**
 * Fitting a second processor to the Model B and B+, and the 6502 one through
 * Acorn's own OS, DFS and boot ROMs. The ROMs are not in the repo: put them under
 * mcp/.cache/bbc (os12.rom, os20.rom, basic2.rom, dfs-2.26.rom,
 * tube-6502-1.10.rom), or that part is skipped.
 *
 * What to expect is from the 6502 Second Processor User Guide (the start-up
 * message, PAGE at &800, HIMEM at &8000, a program kept through BREAK) and from
 * the DFS disc format.
 */

import { describe, it, expect } from 'vitest';
import { bbcDescriptor } from '@/machines/bbc/descriptor.ts';
import type { BbcModel } from '@/machines/bbc/models.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { parseAcornDisc, serializeAcornDisc } from '@/media/floppy/acorn-disc.ts';
import {
  boot, build, EMPTY_ROM, FITTED, haveFiles, pressBreak, run, screen, type, until, Z80, type Settings,
} from './bbc-tube-harness.ts';

describe('fitting a second processor', () => {
  const fitted = (model: BbcModel, settings: Settings): [boolean, boolean] => {
    const { m, asked } = build(model, settings, () => EMPTY_ROM);
    const out: [boolean, boolean] = [m.secondProcessor !== null, asked.includes('bbc-tube')];
    m.destroy();
    return out;
  };

  it('fits one to the Model B and the B+ when it is chosen', () => {
    for (const model of ['bbc-b', 'bbc-b-plus'] as const) {
      expect(fitted(model, FITTED), model).toEqual([true, true]);
      expect(fitted(model, Z80), model).toEqual([true, true]);
      expect(fitted(model, {}), model).toEqual([false, false]);
    }
  });

  it('needs a disc interface, whose ROM has the BBC\'s half of the software', () => {
    expect(fitted('bbc-b', { ...FITTED, 'bbc-disk-system': 'none' })).toEqual([false, false]);
    expect(fitted('bbc-b', { ...FITTED, 'bbc-disk-system': 'acorn' })).toEqual([true, true]);
  });

  it('leaves the models that do not offer one alone, whatever the setting says', () => {
    for (const model of ['bbc-a', 'bbc-master', 'bbc-compact'] as const) {
      expect(fitted(model, FITTED), model).toEqual([false, false]);
      expect(bbcDescriptor(model).ui.peripherals?.some(p => p.setting === 'bbc-second-processor'), model).toBeFalsy();
    }
    for (const model of ['bbc-b', 'bbc-b-plus'] as const) {
      expect(bbcDescriptor(model).ui.peripherals?.some(p => p.setting === 'bbc-second-processor'), model).toBe(true);
    }
  });

  it('puts the chip at &FEE0, where there was nothing before', () => {
    for (const [settings, idle, afterQ] of [[{}, 0x00, 0x00], [FITTED, 0x40, 0x41]] as const) {
      const { m } = build('bbc-b', settings, () => EMPTY_ROM);
      m.reset();
      expect(m.memory.readByte(0xFEE0)).toBe(idle);
      m.memory.writeByte(0xFEE0, 0x81);          // what OS 1.20 writes to look for a Tube
      expect(m.memory.readByte(0xFEE0)).toBe(afterQ);
      m.destroy();
    }
  });

  it('repeats its eight addresses up to &FEFF, as only A0 to A2 reach the chip', () => {
    const { m } = build('bbc-b', FITTED, () => EMPTY_ROM);
    for (const at of [0xFEE8, 0xFEF0, 0xFEF8]) {
      m.cpu.write(at, 0x81);                     // R1's status: set Q
      expect(m.cpu.read(0xFEE0) & 0x3F).toBe(1);
      expect(m.cpu.read(at) & 0x3F).toBe(1);
      m.cpu.write(0xFEE0, 0x01);
      expect(m.cpu.read(at) & 0x3F).toBe(0);
    }
  });

  it('refuses a snapshot from a BBC with a different one, with nothing changed', () => {
    const a = build('bbc-b', FITTED, () => EMPTY_ROM).m;
    const b = build('bbc-b', {}, () => EMPTY_ROM).m;
    a.memory.ram[0x2000] = 0x12;
    const w = new StateWriter();
    a.saveState(w, false);
    expect(() => b.loadState(new StateReader(w.finish()))).toThrow(/with a 6502 second processor and this BBC has no second processor/);
    expect(b.memory.ram[0x2000]).toBe(0);
    a.destroy();
    b.destroy();
  });

  it('refuses a snapshot from a Z80 one in a BBC with a 6502 one', () => {
    const a = build('bbc-b', Z80, () => EMPTY_ROM).m;
    const b = build('bbc-b', FITTED, () => EMPTY_ROM).m;
    const w = new StateWriter();
    a.saveState(w, false);
    expect(() => b.loadState(new StateReader(w.finish()))).toThrow(/with a Z80 second processor and this BBC has a 6502 second processor/);
    a.destroy();
    b.destroy();
  });
});

const ROMS = ['os12.rom', 'os20.rom', 'basic2.rom', 'dfs-2.26.rom', 'tube-6502-1.10.rom'];

describe.skipIf(!haveFiles(...ROMS))('through the real ROMs', { timeout: 60_000 }, () => {
  /** An empty 80-track single-sided DFS disc: 800 sectors, no files. */
  function blankDisc() {
    const bytes = new Uint8Array(200 * 1024);
    bytes[0x106] = 0x03;
    bytes[0x107] = 0x20;
    return parseAcornDisc(bytes, 'blank.ssd').image;
  }

  it.each(['bbc-b', 'bbc-b-plus'] as const)('starts BASIC on the second processor of the %s', (model) => {
    const m = boot(model);
    expect(screen(m)).toContain('Acorn TUBE 6502 64K');
    expect(m.secondProcessor!.romIn).toBe(false);
    type(m, 'PRINT~PAGE,~HIMEM\n');
    expect(screen(m)).toMatch(/ 800 +8000/);
    // The program is in its memory, not in the BBC's.
    type(m, '10REM TUBE\n');
    expect(Array.from(m.secondProcessor!.ram.subarray(0x800, 0x804))).toEqual([0x0D, 0x00, 0x0A, 0x0A]);
    m.destroy();
  });

  it.each(['bbc-b', 'bbc-b-plus'] as const)('starts the %s as before when none is fitted', (model) => {
    const m = boot(model, {});
    expect(screen(m)).not.toContain('TUBE');
    type(m, 'PRINT~PAGE\n');
    expect(screen(m)).toMatch(/1900/);
    m.destroy();
  });

  it('keeps a program through BREAK, and brings it back with OLD', () => {
    const m = boot('bbc-b');
    type(m, '10PRINT"KEPT"\n');
    pressBreak(m);
    expect(screen(m)).toContain('Acorn TUBE 6502 64K');
    type(m, 'OLD\nRUN\n');
    expect(screen(m)).toMatch(/^KEPT/m);
    m.destroy();
  });

  it.each(['1770', 'acorn'])('saves and loads 16K through the Tube without a wrong byte (%s disc interface)', (system) => {
    if (system === 'acorn' && !haveFiles('dnfs.rom')) return;
    const m = boot('bbc-b', { ...FITTED, 'bbc-disk-system': system });
    m.disc!.insertDisk(blankDisc(), 0);
    const { ram } = m.secondProcessor!;
    const pattern = Uint8Array.from({ length: 0x4000 }, (_, i) => (i * 31 + (i >> 8) * 17) & 0xFF);
    ram.set(pattern, 0x2000);
    type(m, '*SAVE DATA 2000 6000\n');
    until(m, '>', 600);
    const disc = serializeAcornDisc(m.disc!.getDiskImage(0)!).data;
    const start = disc[0x10F] | ((disc[0x10E] & 3) << 8);
    const saved = disc.subarray(start * 256, start * 256 + 0x4000);
    expect(pattern.findIndex((v, i) => saved[i] !== v)).toBe(-1);
    ram.fill(0, 0x2000, 0x6000);
    type(m, '*LOAD DATA 2000\n');
    until(m, '>', 600);
    expect(pattern.findIndex((v, i) => ram[0x2000 + i] !== v)).toBe(-1);
    m.destroy();
  });

  it('carries on from a snapshot of a running program', () => {
    const a = boot('bbc-b');
    type(a, '10FORI%=1TO30000:NEXT:PRINT"DONE"\nRUN\n');
    expect(screen(a)).not.toMatch(/^DONE/m);
    const w = new StateWriter();
    a.saveState(w, false);
    const b = boot('bbc-b');
    b.loadState(new StateReader(w.finish()));
    run(a, 400);
    run(b, 400);
    expect(screen(b)).toMatch(/^DONE/m);
    expect(screen(b)).toBe(screen(a));
    expect(b.secondProcessor!.cpu.tStates).toBe(a.secondProcessor!.cpu.tStates);
    a.destroy();
    b.destroy();
  });
});
