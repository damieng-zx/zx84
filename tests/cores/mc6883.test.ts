/**
 * MC6883 SAM: the set/clear register window, the display start, the
 * display counter's row geometry for every V mode, the map type and the
 * CPU rate. Expectations come from the MC6883 datasheet's register and mode
 * tables, and from Color BASIC's own reset code (it clears all sixteen bits
 * by writing $FFC0, $FFC2 ... $FFDE, then writes $FFC9 to put the text
 * screen at $0400).
 */

import { describe, expect, it } from 'vitest';
import { MC6883_FAST_TICKS, MC6883_SLOW_TICKS, Mc6883 } from '@/cores/mc6883.ts';

/** Program V2-V0 through the register window, as software does. */
function setV(sam: Mc6883, v: number): void {
  for (let bit = 0; bit < 3; bit++) sam.write(0xFFC0 + bit * 2 + ((v >> bit) & 1));
}

/** Program F6-F0. */
function setF(sam: Mc6883, f: number): void {
  for (let bit = 0; bit < 7; bit++) sam.write(0xFFC6 + bit * 2 + ((f >> bit) & 1));
}

/** Show `lines` lines and return each line's fetch address. */
function lineAddresses(sam: Mc6883, lines: number): number[] {
  const out: number[] = [];
  sam.startField();
  for (let i = 0; i < lines; i++) {
    out.push(sam.lineAddress);
    sam.endLine();
  }
  return out;
}

describe('MC6883 register window', () => {
  it('sets a bit on the odd address and clears it on the even one', () => {
    const sam = new Mc6883();
    sam.write(0xFFC1);
    expect(sam.v).toBe(1);
    sam.write(0xFFC0);
    expect(sam.v).toBe(0);
  });

  it('maps each address pair to its own bit, $FFC0 V0 through $FFDE TY', () => {
    const sam = new Mc6883();
    for (let bit = 0; bit < 16; bit++) {
      sam.reset();
      sam.write(0xFFC1 + bit * 2);
      expect(sam.reg).toBe(1 << bit);
    }
  });

  it('ignores writes outside $FFC0-$FFDF', () => {
    const sam = new Mc6883();
    sam.write(0xFFBF);
    sam.write(0xFFE1);
    sam.write(0xFF21);
    expect(sam.reg).toBe(0);
  });

  it('decodes the fields: V, F, P1, R, M and TY', () => {
    const sam = new Mc6883();
    sam.write(0xFFC5);           // V2
    sam.write(0xFFD3);           // F6
    sam.write(0xFFD5);           // P1
    sam.write(0xFFD9);           // R1
    sam.write(0xFFDB);           // M0
    sam.write(0xFFDF);           // TY
    expect(sam.v).toBe(4);
    expect(sam.f).toBe(64);
    expect(sam.p1).toBe(true);
    expect(sam.r).toBe(2);
    expect(sam.m).toBe(1);
    expect(sam.ty).toBe(true);
  });

  it("puts Color BASIC's text screen at $0400 after its reset sequence", () => {
    const sam = new Mc6883();
    sam.reg = 0xFFFF;
    for (let a = 0xFFC0; a <= 0xFFDE; a += 2) sam.write(a);
    expect(sam.reg).toBe(0);
    sam.write(0xFFC9);
    expect(sam.displayBase).toBe(0x0400);
  });

  it('places the display start at F x 512, up to $FE00', () => {
    const sam = new Mc6883();
    setF(sam, 7);
    expect(sam.displayBase).toBe(0x0E00);
    setF(sam, 127);
    expect(sam.displayBase).toBe(0xFE00);
  });
});

describe('MC6883 display counter', () => {
  const MODES: readonly [number, number, number][] = [
    // V, bytes per row, lines per row
    [0, 32, 12], [1, 16, 3], [2, 32, 3], [3, 16, 2],
    [4, 32, 2], [5, 16, 1], [6, 32, 1],
  ];

  for (const [v, bytes, lines] of MODES) {
    it(`V=${v}: ${bytes} bytes a row, each row shown ${lines} times`, () => {
      const sam = new Mc6883();
      setV(sam, v);
      setF(sam, 2);
      expect(sam.bytesPerRow).toBe(bytes);
      expect(sam.linesPerRow).toBe(lines);
      const addrs = lineAddresses(sam, lines * 2 + 1);
      for (let i = 0; i < lines; i++) expect(addrs[i]).toBe(0x0400);
      for (let i = lines; i < lines * 2; i++) expect(addrs[i]).toBe(0x0400 + bytes);
      expect(addrs[lines * 2]).toBe(0x0400 + bytes * 2);
    });
  }

  it('covers 512 bytes over a 192-line alphanumeric field', () => {
    const sam = new Mc6883();
    setF(sam, 2);
    const addrs = lineAddresses(sam, 192);
    expect(addrs[191]).toBe(0x0400 + 15 * 32);
    expect(sam.lineAddress).toBe(0x0600);
  });

  it('covers 6144 bytes over a 192-line V=6 field (PMODE 4)', () => {
    const sam = new Mc6883();
    setV(sam, 6);
    setF(sam, 7);
    lineAddresses(sam, 192);
    expect(sam.lineAddress).toBe(0x0E00 + 6144);
  });

  it('reloads the start at each field, picking up a new F', () => {
    const sam = new Mc6883();
    setF(sam, 2);
    lineAddresses(sam, 50);
    setF(sam, 3);
    sam.startField();
    expect(sam.lineAddress).toBe(0x0600);
  });

  it('wraps the counter from $FFFF to $0000', () => {
    const sam = new Mc6883();
    setV(sam, 6);
    setF(sam, 127);
    const addrs = lineAddresses(sam, 17);
    expect(addrs[15]).toBe(0xFFE0);
    expect(addrs[16]).toBe(0x0000);
  });

  it('applies a V change written mid-row from the next row step', () => {
    const sam = new Mc6883();
    setF(sam, 2);
    sam.startField();
    sam.endLine();               // 1 of 12 alpha lines shown
    setV(sam, 6);                // now one line per row
    sam.endLine();               // the row is complete under the new mode
    expect(sam.lineAddress).toBe(0x0400 + 32);
  });
});

describe('MC6883 map type', () => {
  it('map type 0: RAM below $8000 only', () => {
    const sam = new Mc6883();
    expect(sam.isRam(0x0000)).toBe(true);
    expect(sam.isRam(0x7FFF)).toBe(true);
    expect(sam.isRam(0x8000)).toBe(false);
    expect(sam.isRam(0xFEFF)).toBe(false);
  });

  it('map type 1: RAM up to $FEFF, never the $FFxx page', () => {
    const sam = new Mc6883();
    sam.write(0xFFDF);
    expect(sam.isRam(0x8000)).toBe(true);
    expect(sam.isRam(0xFEFF)).toBe(true);
    expect(sam.isRam(0xFF00)).toBe(false);
    expect(sam.isRam(0xFFFE)).toBe(false);
  });
});

describe('MC6883 CPU rate', () => {
  it('R=00 runs every cycle at the slow rate (master clock / 16)', () => {
    const sam = new Mc6883();
    expect(sam.cycleTicks(0x0000)).toBe(MC6883_SLOW_TICKS);
    expect(sam.cycleTicks(0xA000)).toBe(MC6883_SLOW_TICKS);
    expect(MC6883_SLOW_TICKS).toBe(16);
  });

  it('R=1x runs every cycle at the fast rate (master clock / 8)', () => {
    const sam = new Mc6883();
    sam.write(0xFFD9);
    expect(sam.cycleTicks(0x0000)).toBe(MC6883_FAST_TICKS);
    expect(sam.cycleTicks(0xA000)).toBe(MC6883_FAST_TICKS);
    expect(MC6883_FAST_TICKS).toBe(8);
  });

  it('R=01 (address-dependent): RAM slow, ROM fast', () => {
    const sam = new Mc6883();
    sam.write(0xFFD7);
    expect(sam.r).toBe(1);
    expect(sam.cycleTicks(0x7FFF)).toBe(MC6883_SLOW_TICKS);
    expect(sam.cycleTicks(0x8000)).toBe(MC6883_FAST_TICKS);
    expect(sam.cycleTicks(0xBFFF)).toBe(MC6883_FAST_TICKS);
  });
});
