/**
 * CP/M on the Z80 Second Processor, on the Model B and B+, through Acorn's own
 * ROMs and system disc. They are not in the repo: put them under mcp/.cache/bbc
 * (os12.rom, os20.rom, basic2.rom, dfs-2.26.rom, tube-z80-1.20.rom, and the disc as
 * cpm-2.2.dsd), or this file is skipped.
 *
 * What to expect is CP/M 2.2's own: its prompt, DIR, PIP and STAT, and the CRC
 * program on the disc, which checks a copy without our help.
 */

import { describe, it, expect } from 'vitest';
import type { BbcMachine } from '@/machines/bbc/bbc-machine.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { parseAcornDisc } from '@/media/floppy/acorn-disc.ts';
import { boot, file, haveFiles, screen, type, until, Z80 } from './bbc-tube-harness.ts';

const ROMS = ['os12.rom', 'os20.rom', 'basic2.rom', 'dfs-2.26.rom', 'tube-z80-1.20.rom', 'cpm-2.2.dsd'];

describe.skipIf(!haveFiles(...ROMS))('CP/M on the Z80 one', { timeout: 60_000 }, () => {
  function cpm(model: 'bbc-b' | 'bbc-b-plus', system = '1770'): BbcMachine {
    const m = boot(model, { ...Z80, 'bbc-disk-system': system });
    m.disc!.insertDisk(parseAcornDisc(file('cpm-2.2.dsd'), 'cpm-2.2.dsd').image, 0);
    m.reset();
    until(m, 'A>', 600);
    return m;
  }

  it('asks for the disc when there is none', () => {
    const m = boot('bbc-b', Z80);
    expect(screen(m)).toContain('Acorn TUBE Z80 64K 1.20');
    expect(screen(m)).toContain('Insert CP/M System disc in drive A');
    m.destroy();
  });

  it.each([['bbc-b', '1770'], ['bbc-b', 'acorn'], ['bbc-b-plus', '1770']] as const)('starts on the %s with the %s disc interface', (model, system) => {
    if (system === 'acorn' && !haveFiles('dnfs.rom')) return;
    const m = cpm(model, system);
    expect(screen(m)).toMatch(/Acorn CP\/M 2\.2/);
    expect(screen(m)).toMatch(/^A>/m);
    type(m, 'DIR *.COM\n');
    until(m, 'A>', 150);
    expect(screen(m)).toMatch(/STAT +COM/);
    m.destroy();
  });

  it('copies a program with PIP, and the copy is the same after a restart', () => {
    const m = cpm('bbc-b');
    type(m, 'PIP COPY1.COM=DDT.COM\n');
    until(m, 'A>', 500);
    m.reset();
    until(m, 'A>', 600);
    const crc = (name: string): string | undefined => {
      type(m, `CRC ${name}\n`);
      until(m, 'A>', 400);
      return [...screen(m).matchAll(/CRC = (\w\w \w\w)/g)].at(-1)?.[1];
    };
    const original = crc('DDT.COM');
    expect(original).toBeDefined();
    type(m, 'DIR *.PRL\n');                       // something between the two answers
    until(m, 'A>', 150);
    expect(crc('COPY1.COM')).toBe(original);
    expect(screen(m)).toMatch(/COPY1 +\.COM +CRC/);
    m.destroy();
  });

  it('carries on from a snapshot at the CP/M prompt', () => {
    const a = cpm('bbc-b');
    const w = new StateWriter();
    a.saveState(w, false);
    const b = boot('bbc-b', Z80);
    b.loadState(new StateReader(w.finish()));
    b.disc!.insertDisk(parseAcornDisc(file('cpm-2.2.dsd'), 'cpm-2.2.dsd').image, 0);
    type(b, 'STAT\n');
    until(b, 'A>', 300);
    expect(screen(b)).toMatch(/A: R\/W, Space: +\d+k/);
    a.destroy();
    b.destroy();
  });
});
