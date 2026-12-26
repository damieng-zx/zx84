/**
 * Library auto-boot trap PC — the ROM key-wait loop the one-shot trap fires on.
 *
 * The +2A/+3 boot menu waits in ROM 0 on
 *   E5 21 3B 5C CB 6E 28 FC   PUSH HL; LD HL,FLAGS; BIT 5,(HL); JR Z,-4
 * spinning on BIT 5,(HL), whose address differs per ROM revision:
 *   plus3-0.rom    (v4.0)          0x1871 → 0x1875
 *   plus3-41-0.rom (v4.1)          0x1876 → 0x187A
 *   plus3-0-es.rom (Spanish, also loaded by '+2A-es')  0x188D → 0x1891
 * The Sinclair 128K and +2 menus use the same loop (0x3683 and 0x36A9).
 * The Spanish 128K has no menu. It starts in the 128 BASIC editor, which waits on
 *   21 08 5C 3E FF 77 BE 28 FD   LD HL,LAST_K; LD A,FF; LD (HL),A; CP (HL); JR Z,-3
 * spinning on CP (HL) at 0x259F.
 * The ROM-backed cases need the images under mcp/.cache/sinclair/ (not
 * redistributable) and are skipped per file when absent.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';
import { blankTrdDisk } from '@/media/floppy/trd-image.ts';
import { bootWaitPc, findMenuWait } from '@/machines/spectrum/boot-trap.ts';

const CACHE = resolve(__dirname, '../../../mcp/.cache/sinclair');
const have = (names: string[]): boolean => names.every((n) => existsSync(resolve(CACHE, n)));
const romSet = (names: string[]): Uint8Array => {
  const out = new Uint8Array(names.length * 0x4000);
  names.forEach((n, i) => out.set(readFileSync(resolve(CACHE, n)), i * 0x4000));
  return out;
};

const MENU_WAIT = [0xE5, 0x21, 0x3B, 0x5C, 0xCB, 0x6E, 0x28, 0xFC];
/** LD HL,0x5C08; LD A,0xFF; LD (HL),A; CP (HL); JR Z,-3 */
const EDITOR_WAIT = [0x21, 0x08, 0x5C, 0x3E, 0xFF, 0x77, 0xBE, 0x28, 0xFD];


describe('findMenuWait', () => {
  it('returns the BIT 5,(HL) the loop jumps back to', () => {
    const rom0 = new Uint8Array(0x4000);
    rom0.set(MENU_WAIT, 0x1234);
    expect(findMenuWait(rom0)).toBe(0x1238);
  });

  it('returns -1 for a ROM 0 without the sequence', () => {
    expect(findMenuWait(new Uint8Array(0x4000))).toBe(-1);
  });
});

describe('bootWaitPc', () => {
  const blank = new Uint8Array(0x4000);

  it('falls back to the v4.1 address on a +2A/+3 ROM 0 without the loop', () => {
    expect(bootWaitPc('zx128kplus2a', blank)).toBe(0x187A);
    expect(bootWaitPc('zx128kplus3', blank)).toBe(0x187A);
  });

  it('finds the 128K and +2 menu waits in their ROM 0', () => {
    const rom0 = new Uint8Array(0x4000);
    rom0.set(MENU_WAIT, 0x36A5);
    expect(bootWaitPc('zx128kplus2', rom0)).toBe(0x36A9);
    expect(bootWaitPc('zx128k', rom0)).toBe(0x36A9);
  });

  it('finds the editor wait of a 128K ROM 0 without a menu, and prefers the menu', () => {
    const rom0 = new Uint8Array(0x4000);
    rom0.set(EDITOR_WAIT, 0x2599);
    expect(bootWaitPc('zx128k', rom0)).toBe(0x259F);
    rom0.set(MENU_WAIT, 0x367F);
    expect(bootWaitPc('zx128k', rom0)).toBe(0x3683);
  });

  it('falls back to the English 128K menu wait, and keeps the 48K WAIT-KEY', () => {
    expect(bootWaitPc('zx128k', blank)).toBe(0x3683);
    expect(bootWaitPc('zx128kplus2', blank)).toBe(0x3683);
    expect(bootWaitPc('zx48k', blank)).toBe(0x15DE);
    expect(bootWaitPc('zx16k', blank)).toBe(0x15DE);
    expect(bootWaitPc('pentagon128', blank)).toBe(0x3683);
  });

  it('finds the Scorpion menu wait by its byte pattern, and falls back to the v2.5c address', () => {
    // The ZS-256 menu spins on the same PUSH HL / BIT 5,(HL) loop as the +3.
    const rom0 = new Uint8Array(0x4000);
    rom0.set(MENU_WAIT, 0x367F);
    expect(bootWaitPc('scorpion256', rom0)).toBe(0x3683);
    rom0.fill(0);
    rom0.set(MENU_WAIT, 0x2000);
    expect(bootWaitPc('scorpion256', rom0)).toBe(0x2004);
    expect(bootWaitPc('scorpion256', blank)).toBe(0x3683);
  });

  it('follows a Pentagon-branded ROM, whose menu waits in the same loop', () => {
    const rom0 = new Uint8Array(0x4000);
    rom0.set(MENU_WAIT, 0x2000);
    expect(bootWaitPc('pentagon128', rom0)).toBe(0x2004);
    expect(bootWaitPc('pentagon512', rom0)).toBe(0x2004);
    expect(bootWaitPc('pentagon1024', blank)).toBe(0x3683);
  });
});

describe('armBootTrap("trdos")', () => {
  it('waits at the 128K menu first on a Pentagon, then at the 48K editor', () => {
    const spec = new Spectrum('pentagon128', null);
    spec.armBootTrap('trdos');
    expect(spec.bootTrapKind).toBe('trdos-menu');
    expect(spec.bootTrapPc).toBe(0x3683);
  });

  it('goes straight to the editor on a machine with no menu', () => {
    const spec = new Spectrum('zx48k', null);
    spec.armBootTrap('trdos');
    expect(spec.bootTrapKind).toBe('trdos-run');
    expect(spec.bootTrapPc).toBe(0x15DE);
  });

  it('is cleared by reset', () => {
    const spec = new Spectrum('pentagon128', null);
    spec.armBootTrap('trdos');
    spec.reset();
    expect(spec.bootTrapPc).toBe(-1);
    expect(spec.bootTrapKind).toBe('menu');
  });
});

/** Whether the ENTER key (half-row 6, bit 0) reads as pressed. */
const enterDown = (spec: Spectrum): boolean => (spec.cpu.portIn(0xBFFE) & 1) === 0;

describe('armBootTrap("menu")', () => {
  it('ignores the same address in the 48K ROM, and lets go of ENTER once pressed', () => {
    // The 128K ROMs run plenty of 48K ROM code before their menu is up, so the
    // address alone does not say the menu is waiting.
    const roms = new Uint8Array(0x8000);
    roms.set(MENU_WAIT, 0x367F);                              // ROM 0: the menu's wait
    roms.set([0x18, 0xFE], 0x4000 + 0x3683);                  // ROM 1: JR -2 at that address
    const spec = new Spectrum('zx128k', null);
    spec.loadROM(roms);
    spec.reset();
    spec.armBootTrap('menu');
    spec.cpu.iff1 = false;

    spec.cpu.portOut(0x7FFD, 0x10);                           // 48K ROM in
    spec.cpu.pc = 0x3683;
    spec.runUntil(2);
    expect(spec.bootTrapPc).toBe(0x3683);
    expect(enterDown(spec)).toBe(false);

    spec.cpu.portOut(0x7FFD, 0x00);                           // menu ROM in
    spec.cpu.pc = 0x3683;
    spec.runUntil(1);
    expect(spec.bootTrapPc).toBe(-1);
    expect(enterDown(spec)).toBe(true);
    spec.runUntil(10);
    expect(enterDown(spec)).toBe(false);
  });
});

describe('armBootTrap("menu") on a 128K that starts in the BASIC editor', () => {
  it('types LOAD "" letter by letter, then ENTER, with every key let go in between', () => {
    // 128 BASIC has no keyword entry: LOAD is spelled out. A stand-in ROM 0 that
    // only runs the editor's wait loop shows what reaches the keyboard matrix.
    const roms = new Uint8Array(0x8000);
    roms.set(EDITOR_WAIT, 0x2599);
    const spec = new Spectrum('zx128k', null);
    spec.loadROM(roms);
    spec.reset();
    spec.armBootTrap('menu');
    spec.cpu.iff1 = false;
    spec.cpu.pc = 0x2599;

    const LAYOUT = [
      ['caps', 'Z', 'X', 'C', 'V'], ['A', 'S', 'D', 'F', 'G'], ['Q', 'W', 'E', 'R', 'T'], ['1', '2', '3', '4', '5'],
      ['0', '9', '8', '7', '6'], ['P', 'O', 'I', 'U', 'Y'], ['enter', 'L', 'K', 'J', 'H'], ['space', 'sym', 'M', 'N', 'B'],
    ];
    const typed: string[] = [];
    let last = '';
    for (let f = 0; f < 200; f++) {
      spec.runUntil(1);
      const down: string[] = [];
      LAYOUT.forEach((row, r) => {
        const bits = spec.cpu.portIn(((0xFF ^ (1 << r)) << 8) | 0xFE);
        row.forEach((key, b) => { if (!((bits >> b) & 1)) down.push(key); });
      });
      const now = down.join('+');
      if (now !== last) typed.push(now || '-');
      last = now;
    }
    // SYMBOL SHIFT + P is the quote.
    expect(typed.join(' ')).toBe('L - O - A - D - P+sym - P+sym - enter -');
  });
});

describe.skipIf(!have(['128-0-es.rom', '128-1-es.rom', 'trdos.rom']))('TR-DOS auto-boot on the Spanish 128K ROMs', () => {
  it('leaves the 128 BASIC editor for 48 BASIC and reaches TR-DOS', () => {
    const spec = new Spectrum('zx128k', null);
    spec.loadROM(romSet(['128-0-es.rom', '128-1-es.rom']));
    spec.betaDisk.loadROM(new Uint8Array(readFileSync(resolve(CACHE, 'trdos.rom'))));
    spec.betaDisk.enabled = true;
    spec.loadBetaDiskDisk(blankTrdDisk(80, 2), 0);
    spec.reset();
    spec.armBootTrap('trdos');
    for (let f = 0; f < 600; f++) spec.runUntil(1);
    expect(spec.bootTrapKind).toBe('trdos-ready');
    expect(spec.bootTrapPc).toBe(-1);
  });
});

describe.skipIf(!have(['128-0.rom', '128-1.rom', 'trdos.rom']))('TR-DOS auto-boot against the real ROMs', () => {
  it('Pentagon: selects 48 BASIC unlocked, calls TR-DOS at 0x3D00 and types RUN', () => {
    const spec = new Spectrum('pentagon128', null);
    spec.loadROM(romSet(['128-0.rom', '128-1.rom']));
    spec.betaDisk.loadROM(new Uint8Array(readFileSync(resolve(CACHE, 'trdos.rom'))));
    spec.betaDisk.enabled = true;
    spec.loadBetaDiskDisk(blankTrdDisk(80, 2), 0);
    spec.reset();
    let pageIns = 0;
    const pageIn = spec.betaDisk.pageIn.bind(spec.betaDisk);
    spec.betaDisk.pageIn = (m) => { if (!spec.betaDisk.pagedIn) pageIns++; pageIn(m); };
    spec.armBootTrap('trdos');
    // The sequence arrives in two stages: the menu trap hands over to the editor trap.
    for (let f = 0; f < 150 && spec.bootTrapKind === 'trdos-menu'; f++) spec.runUntil(1);
    expect(spec.bootTrapKind).toBe('trdos-run');
    for (let f = 0; f < 600; f++) spec.runUntil(1);
    expect(spec.bootTrapPc).toBe(-1);                       // the editor trap fired
    expect(spec.memory.currentROM).toBe(1);                 // 48 BASIC was chosen
    expect(spec.memory.pagingLocked).toBe(false);           // unlike the menu, which locks it
    expect(spec.bootTrapKind).toBe('trdos-ready');          // the CALL got TR-DOS back to the editor
    expect(pageIns).toBeGreaterThanOrEqual(2);              // the CALL, then RUN
  });

  it('a 48K Spectrum with no Beta Disk fitted never jumps into ROM at 0x3D00', () => {
    const spec = new Spectrum('zx48k', null);
    spec.loadROM(new Uint8Array(readFileSync(resolve(CACHE, '128-1.rom'))));
    spec.reset();
    spec.armBootTrap('trdos');
    for (let f = 0; f < 400; f++) spec.runUntil(1);
    expect(spec.bootTrapPc).toBe(-1);                       // the editor trap fired…
    expect(spec.bootTrapKind).toBe('trdos-run');            // …but found nothing to call
  });
});

const SETS: { name: string; model: 'zx128k' | 'zx128kplus2' | 'zx128kplus2a' | 'zx128kplus3'; roms: string[]; pc: number }[] = [
  { name: '128K (128-*.rom)', model: 'zx128k', roms: ['128-0.rom', '128-1.rom'], pc: 0x3683 },
  { name: 'Spanish 128K, which has no menu (128-*-es.rom)', model: 'zx128k',
    roms: ['128-0-es.rom', '128-1-es.rom'], pc: 0x259F },
  { name: 'Spanish +2 (plus2-*-es.rom)', model: 'zx128kplus2', roms: ['plus2-0-es.rom', 'plus2-1-es.rom'], pc: 0x36BB },
  { name: 'French +2 (plus2-*-fr.rom)', model: 'zx128kplus2', roms: ['plus2-0-fr.rom', 'plus2-1-fr.rom'], pc: 0x36BE },
  { name: '+2 (plus2-*.rom)', model: 'zx128kplus2', roms: ['plus2-0.rom', 'plus2-1.rom'], pc: 0x36A9 },
  { name: 'v4.0 (plus3-*.rom)', model: 'zx128kplus3',
    roms: ['plus3-0.rom', 'plus3-1.rom', 'plus3-2.rom', 'plus3-3.rom'], pc: 0x1875 },
  { name: 'v4.1 (plus3-41-*.rom)', model: 'zx128kplus2a',
    roms: ['plus3-41-0.rom', 'plus3-41-1.rom', 'plus3-41-2.rom', 'plus3-41-3.rom'], pc: 0x187A },
  { name: 'v4.1 on a +3 (the app aliases +3 ROMs to +2A)', model: 'zx128kplus3',
    roms: ['plus3-41-0.rom', 'plus3-41-1.rom', 'plus3-41-2.rom', 'plus3-41-3.rom'], pc: 0x187A },
  { name: 'Spanish (plus3-*-es.rom)', model: 'zx128kplus2a',
    roms: ['plus3-0-es.rom', 'plus3-1-es.rom', 'plus3-2-es.rom', 'plus3-3-es.rom'], pc: 0x1891 },
];

describe('menu auto-boot trap against real ROMs', () => {
  for (const s of SETS) {
    describe.skipIf(!have(s.roms))(s.name, () => {
      it(`arms at ${s.pc.toString(16)} and the start-up reaches it`, () => {
        const spec = new Spectrum(s.model, null);
        spec.loadROM(romSet(s.roms));
        spec.reset();
        spec.armBootTrap('menu');
        expect(spec.bootTrapPc).toBe(s.pc);
        // The trap is one-shot: it disarms (-1) once the ROM's key-wait runs.
        for (let f = 0; f < 300 && spec.bootTrapPc >= 0; f++) spec.runUntil(1);
        expect(spec.bootTrapPc).toBe(-1);
        expect(spec.memory.currentROM).toBe(0);
      });

      it('starts the tape loader with ENTER already released', () => {
        // A tape can load in a few frames, and a program that quits or skips
        // its title on a keypress must not find ENTER still held.
        const spec = new Spectrum(s.model, null);
        spec.loadROM(romSet(s.roms));
        spec.reset();
        spec.armBootTrap('menu');
        let loading = false;
        for (let f = 0; f < 400 && !loading; f++) {
          spec.runUntil(1);
          loading = spec.activity.tapeLoads > 0;
        }
        expect(loading).toBe(true);
        expect(enterDown(spec)).toBe(false);
      });
    });
  }
});
