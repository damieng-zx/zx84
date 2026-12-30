/**
 * Second processors on the Master 128: which of its two Tubes ACCCON's ITU bit
 * picks, the `*CONFIGURE` options that make its OS look for one, and each board
 * through the real MOS 3.20.
 *
 * ITU is from Acorn's Master Series Service Manual. What the options put in the
 * battery-backed RAM is taken from MOS 3.20 itself, by typing the commands. The
 * ROMs are not in the repo: put them under mcp/.cache/bbc (mos320.rom,
 * tube-6502-1.10.rom, tube-65c102-1.20.rom, tube-z80-1.20.rom, and Acorn's CP/M
 * disc as cpm-2.2.dsd),
 * or those parts are skipped.
 */

import { describe, it, expect } from 'vitest';
import { bbcDescriptor } from '@/machines/bbc/descriptor.ts';
import type { BbcMachine } from '@/machines/bbc/bbc-machine.ts';
import type { MachineHost } from '@/machines/machine.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { parseAcornDisc } from '@/media/floppy/acorn-disc.ts';
import { boot, build, EMPTY_ROM, file, haveFiles, master, run, screen, type, until, type Settings } from './bbc-tube-harness.ts';

const ACCCON = 0xFE34;
const ITU = 0x10;
const TUBE = 0xFEE0;

function bare(settings: Settings, host?: MachineHost): BbcMachine {
  const { m } = build('bbc-master', settings, () => EMPTY_ROM);
  if (host) m.host = host;
  return m;
}
/** Bytes 15 and 16 of the configuration: whether to look for a Tube, and where first. */
const configured = (m: BbcMachine): [boolean, boolean] => [(m.clock!.ram[15] & 1) !== 0, (m.clock!.ram[16] & 4) !== 0];

describe('the two Tubes of a Master', () => {
  /** Whether the chip answers at &FEE0 with ITU as given: what it sets reads back. */
  function answers(m: BbcMachine, itu: number): boolean {
    m.memory.writeByte(ACCCON, itu);
    m.memory.writeByte(TUBE, 0x81);
    const seen = m.memory.readByte(TUBE) & 1;
    m.memory.writeByte(TUBE, 0x01);
    return seen === 1 && (m.memory.readByte(TUBE) & 1) === 0;
  }

  it.each([['65c102', [false, true]], ['6502', [true, false]], ['z80', [true, false]], ['none', [false, false]]] as const)(
    'finds the %s where it is fitted, and nothing at the other', (kind, [external, internal]) => {
      const m = bare(master(kind));
      m.reset();
      expect([answers(m, 0), answers(m, ITU)]).toEqual([external, internal]);
      m.destroy();
    });

  it('has a setting of its own, and leaves the Model B\'s and the Compact alone', () => {
    expect(bare({ 'bbc-second-processor': '6502' }).secondProcessor).toBeNull();
    expect(build('bbc-b', master('6502'), () => EMPTY_ROM).m.secondProcessor).toBeNull();
    expect(build('bbc-compact', master('6502'), () => EMPTY_ROM).asked).toEqual([]);
    expect(bbcDescriptor('bbc-compact').ui.peripherals).toEqual([]);
    expect(bbcDescriptor('bbc-master').ui.peripherals?.[0].choices?.map(c => c.value)).toEqual(['none', '65c102', '6502', 'z80']);
  });
});

describe('the Master\'s configuration for a second processor', () => {
  function battery(): MachineHost {
    const saved = new Map<string, Uint8Array>();
    return {
      persistMedia(kind: string, data: Uint8Array | null) { if (data) saved.set(kind, data); else saved.delete(kind); },
      async restoreMedia(kind: string) { const data = saved.get(kind); return data ? { data, name: '' } : null; },
    } as unknown as MachineHost;
  }
  /** A session, as the shell runs one: the battery is read, then the machine is reset. */
  async function session(host: MachineHost, kind: string, during: (m: BbcMachine) => void = () => {}): Promise<[boolean, boolean]> {
    const m = bare(master(kind), host);
    await m.restorePersisted();
    m.reset();
    const at = configured(m);
    during(m);
    m.destroy();
    return at;
  }

  it('is set when one is fitted, and set back when it is taken out', async () => {
    const host = battery();
    expect(await session(host, 'none')).toEqual([false, true]);
    expect(await session(host, 'z80')).toEqual([true, true]);
    expect(await session(host, '65c102')).toEqual([true, false]);
    expect((await session(host, 'none'))[0]).toBe(false);
  });

  it('is then the user\'s to change, until a different one is fitted', async () => {
    const host = battery();
    await session(host, '6502', (m) => { m.clock!.ram[15] &= ~1; });   // *CONFIGURE NOTUBE
    expect((await session(host, '6502'))[0]).toBe(false);
    expect((await session(host, 'z80'))[0]).toBe(true);
  });

  it('is set again after the configuration is restored', () => {
    const m = bare(master('65c102'));
    m.reset();
    m.restoreConfiguration();
    expect(configured(m)).toEqual([false, true]);
    m.reset();
    expect(configured(m)).toEqual([true, false]);
    m.destroy();
  });

  it('reads a battery from before second processors, and changes nothing with none fitted', async () => {
    const kept = new StateWriter();
    const old = bare(master('none'));
    old.clock!.ram[15] |= 1;                       // the user's own *CONFIGURE TUBE
    kept.f64(old.hostTime());
    old.clock!.chip.saveState(kept);
    const host = battery();
    host.persistMedia('bbc-master-cmos', kept.finish(), '');
    expect(await session(host, 'none')).toEqual([true, true]);
  });
});

describe.skipIf(!haveFiles('mos320.rom', 'tube-6502-1.10.rom', 'tube-65c102-1.20.rom', 'tube-z80-1.20.rom'))('through the real MOS 3.20', { timeout: 60_000 }, () => {
  it.each([['6502', 'Acorn TUBE 6502 64K'], ['65c102', 'Acorn TUBE 65C102 Co-Processor']])('starts BASIC on the %s', (kind, banner) => {
    const m = boot('bbc-master', master(kind));
    expect(screen(m)).toContain(banner);
    type(m, 'PRINT~PAGE,~HIMEM\n');
    expect(screen(m)).toMatch(/ 800 +8000/);
    m.destroy();
  });

  it('starts as before with none', () => {
    const m = boot('bbc-master', master('none'));
    expect(screen(m)).toContain('Acorn MOS');
    m.destroy();
  });

  it('has its options where the OS puts them, and finds a second processor at either Tube', () => {
    const m = boot('bbc-master', master('65c102'));
    const ours = configured(m);
    type(m, '*CONFIGURE NOTUBE\n');
    expect(configured(m)[0]).toBe(false);
    m.reset();
    run(m, 200);
    expect(screen(m)).toContain('Acorn MOS');
    type(m, '*CONFIGURE TUBE\n*CONFIGURE EXTUBE\n');
    expect(configured(m)).toEqual([true, true]);
    m.reset();                                     // it looks outside first, then inside
    run(m, 200);
    expect(screen(m)).toContain('Acorn TUBE');
    type(m, '*CONFIGURE INTUBE\n');
    expect(configured(m)).toEqual(ours);
    m.destroy();
  });

  it('carries on from a snapshot, and refuses one from another board', () => {
    const a = boot('bbc-master', master('65c102'));
    type(a, 'A%=1234\n');
    const w = new StateWriter();
    a.saveState(w, false);
    const state = w.finish();
    const b = boot('bbc-master', master('65c102'));
    b.loadState(new StateReader(state));
    type(b, 'PRINT A%\n');
    expect(screen(b)).toMatch(/^ +1234/m);
    const c = boot('bbc-master', master('6502'));
    expect(() => c.loadState(new StateReader(state))).toThrow(/with a 65C102 second processor and this BBC has a 6502 second processor/);
    for (const m of [a, b, c]) m.destroy();
  });

  it.skipIf(!haveFiles('cpm-2.2.dsd'))('starts CP/M on the Z80', () => {
    const m = boot('bbc-master', master('z80'));
    m.disc!.insertDisk(parseAcornDisc(file('cpm-2.2.dsd'), 'cpm-2.2.dsd').image, 0);
    m.reset();
    until(m, 'A>', 700);
    type(m, 'STAT\n');
    until(m, 'A>', 300);
    expect(screen(m)).toMatch(/A: R\/W, Space: +\d+k/);
    m.destroy();
  });
});
