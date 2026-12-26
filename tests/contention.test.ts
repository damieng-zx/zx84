/**
 * ULA contention / floating bus tests, built from documented external behaviour.
 *
 * References:
 *  - Sinclair Wiki, "Contended Memory": https://sinclair.wiki.zxnet.co.uk/wiki/Contended_memory
 *  - Sinclair Wiki, "Contended I/O": https://sinclair.wiki.zxnet.co.uk/wiki/Contended_I/O
 *  - FUSE tests/contention.c reference output (Phil Kendall)
 *  - Chris Smith, "The ZX Spectrum ULA" (2010)
 *  - Ramsoft "Spectrum 128K Technical Notes"
 *
 * The expectations here come from the docs first; if the implementation
 * disagrees, the failure is the news. Where our model returns the *extra*
 * T-states only (the base 4T of an IORQ is accounted for in the instruction
 * itself), the test computes the same quantity by hand from the documented
 * pattern.
 */

import { describe, it, expect } from 'vitest';
import { Contention, TIMING_48K, TIMING_128K, TIMING_PLUS2A } from '@/machines/spectrum/contention.ts';
import { SpectrumMemory } from '@/machines/spectrum/memory.ts';
import { spectrum48K } from '@/machines/spectrum/variants/spectrum-48k.ts';
import { spectrum16K } from '@/machines/spectrum/variants/spectrum-16k.ts';
import { createFerranti128K } from '@/machines/spectrum/variants/spectrum-ferranti.ts';
import { createAmstrad } from '@/machines/spectrum/variants/spectrum-amstrad.ts';
import { vramBitmapAddr, vramAttrAddr } from '@/machines/spectrum/ula.ts';

// ─────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────

function newContention(model: 'zx48k' | 'zx128k' | 'zx128kplus2' | 'zx128kplus2a' | 'zx128kplus3'): {
  c: Contention; mem: SpectrumMemory; bank: (n: number) => Uint8Array;
} {
  const variant = model === 'zx48k'
    ? spectrum48K
    : model === 'zx128k' || model === 'zx128kplus2'
      ? createFerranti128K(model)
      : createAmstrad(model);
  const mem = new SpectrumMemory(
    model as any,
    { hasBanking: variant.hasBanking, romPageCount: variant.romPageCount, is16K: false },
  );
  // Give it a tiny ROM stand-in so updateSlots populates slot 0 cleanly.
  const rom = new Uint8Array(64 * 1024);
  mem.loadROM(rom);
  const c = new Contention(variant, mem);
  c.frameStartTStates = 0;
  return {
    c,
    mem,
    bank: (n: number) => mem.getRamBank(n),
  };
}

/** Apply I/O contention to a "fake" CPU and return the extra T-states added. */
function ioDelta(c: Contention, port: number, beam: number): number {
  const fake = { tStates: beam };
  c.applyIOContention(port, fake);
  return fake.tStates - beam;
}

// ─────────────────────────────────────────────────────────────────────────
// Timing constants — sanity-check against documented values
// ─────────────────────────────────────────────────────────────────────────

describe('Documented timing constants', () => {
  it('48K: 224 T-states/line × 312 lines = 69888 T/frame, contention starts at 14335', () => {
    expect(TIMING_48K.tStatesPerLine).toBe(224);
    expect(TIMING_48K.tStatesPerFrame).toBe(69888);
    expect(TIMING_48K.tStatesPerLine * 312).toBe(TIMING_48K.tStatesPerFrame);
    expect(TIMING_48K.contentionStart).toBe(14335);
    expect(TIMING_48K.intLength).toBe(32);
  });

  it('128K Ferranti: 228 T-states/line × 311 lines = 70908, contention starts 14361', () => {
    expect(TIMING_128K.tStatesPerLine).toBe(228);
    expect(TIMING_128K.tStatesPerLine * 311).toBe(TIMING_128K.tStatesPerFrame);
    expect(TIMING_128K.contentionStart).toBe(14361);
    expect(TIMING_128K.intLength).toBe(36);
  });

  it('+2A/+3 Amstrad: same 228×311 frame as 128K, contention starts 14361', () => {
    expect(TIMING_PLUS2A.tStatesPerLine).toBe(228);
    expect(TIMING_PLUS2A.tStatesPerFrame).toBe(70908);
    expect(TIMING_PLUS2A.contentionStart).toBe(14361);
  });

  it('CPU clocks: 48K = 3.5 MHz, 128K/+2A/+3 = 3.546900 MHz', () => {
    expect(TIMING_48K.cpuClock).toBe(3_500_000);
    expect(TIMING_128K.cpuClock).toBe(3_546_900);
    expect(TIMING_PLUS2A.cpuClock).toBe(3_546_900);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Contention patterns — documented per-model values
// ─────────────────────────────────────────────────────────────────────────

describe('Contention pattern arrays — documented values', () => {
  it('48K / 128K Ferranti pattern is [6, 5, 4, 3, 2, 1, 0, 0]', () => {
    expect(Array.from(spectrum48K.contentionPattern))
      .toEqual([6, 5, 4, 3, 2, 1, 0, 0]);
    expect(Array.from(createFerranti128K('zx128k').contentionPattern))
      .toEqual([6, 5, 4, 3, 2, 1, 0, 0]);
  });

  it('+2A/+3 Amstrad pattern is [1, 0, 7, 6, 5, 4, 3, 2] (shifted by 1 from Ferranti)', () => {
    expect(Array.from(createAmstrad('zx128kplus2a').contentionPattern))
      .toEqual([1, 0, 7, 6, 5, 4, 3, 2]);
  });

  it('16K uses the same Ferranti pattern as the 48K', () => {
    expect(Array.from(spectrum16K.contentionPattern))
      .toEqual([6, 5, 4, 3, 2, 1, 0, 0]);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// isContended — documented memory map per model
// ─────────────────────────────────────────────────────────────────────────

describe('isContended (memory map) — 48K', () => {
  it('only 0x4000-0x7FFF is contended; ROM and 0x8000-0xFFFF are not', () => {
    const { c } = newContention('zx48k');
    expect(c.isContended(0x0000)).toBe(false); // ROM
    expect(c.isContended(0x3FFF)).toBe(false);
    expect(c.isContended(0x4000)).toBe(true);
    expect(c.isContended(0x5800)).toBe(true);  // attr file
    expect(c.isContended(0x7FFF)).toBe(true);
    expect(c.isContended(0x8000)).toBe(false);
    expect(c.isContended(0xFFFF)).toBe(false);
  });
});

describe('isContended — 128K Ferranti (odd RAM banks 1,3,5,7)', () => {
  const { c, mem } = newContention('zx128k');

  it('slot 0 (ROM) is never contended', () => {
    expect(c.isContended(0x0000)).toBe(false);
  });

  it('slot 1 always shows bank 5 — contended', () => {
    expect(c.isContended(0x4000)).toBe(true);
  });

  it('slot 2 always shows bank 2 — NOT contended', () => {
    expect(c.isContended(0x8000)).toBe(false);
  });

  it('slot 3 is contended only when an odd bank is paged in', () => {
    mem.bankSwitch(0); // bank 0 → uncontended
    expect(c.isContended(0xC000)).toBe(false);
    mem.bankSwitch(1); // odd
    expect(c.isContended(0xC000)).toBe(true);
    mem.bankSwitch(4); // even
    expect(c.isContended(0xC000)).toBe(false);
    mem.bankSwitch(7); // odd
    expect(c.isContended(0xC000)).toBe(true);
  });
});

describe('isContended — +2A/+3 Amstrad (banks 4-7 are contended, by physical RAM chip)', () => {
  const { c, mem } = newContention('zx128kplus2a');

  it('ROM is uncontended', () => {
    expect(c.isContended(0x0000)).toBe(false);
  });

  it('bank 5 in slot 1 is contended', () => {
    expect(c.isContended(0x4000)).toBe(true);
  });

  it('bank 2 in slot 2 is NOT contended (bank < 4)', () => {
    expect(c.isContended(0x8000)).toBe(false);
  });

  it('paging banks 0..7 in slot 3: banks 4-7 contended, 0-3 not', () => {
    for (let b = 0; b < 8; b++) {
      mem.bankSwitch(b);
      expect(c.isContended(0xC000)).toBe(b >= 4);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────
// contentionDelay — documented per-T pattern application
// ─────────────────────────────────────────────────────────────────────────

describe('contentionDelay — Ferranti 48K', () => {
  it('returns 0 before contentionStart (no display fetch yet)', () => {
    const { c } = newContention('zx48k');
    expect(c.contentionDelay(0)).toBe(0);
    expect(c.contentionDelay(14334)).toBe(0);
  });

  it('at T=14335 (first contended T), delay = pattern[0] = 6', () => {
    const { c } = newContention('zx48k');
    expect(c.contentionDelay(14335)).toBe(6);
  });

  it('walks the pattern across the first 8 T-states of line 0', () => {
    const { c } = newContention('zx48k');
    const expected = [6, 5, 4, 3, 2, 1, 0, 0];
    for (let i = 0; i < 8; i++) {
      expect(c.contentionDelay(14335 + i)).toBe(expected[i]);
    }
  });

  it('pattern repeats every 8 T-states for the 128 fetch T-states of the line', () => {
    const { c } = newContention('zx48k');
    for (let cell = 0; cell < 16; cell++) {
      expect(c.contentionDelay(14335 + cell * 8 + 0)).toBe(6);
      expect(c.contentionDelay(14335 + cell * 8 + 7)).toBe(0);
    }
  });

  it('returns 0 once the line passes col 128 (border/blanking)', () => {
    const { c } = newContention('zx48k');
    expect(c.contentionDelay(14335 + 128)).toBe(0);
    expect(c.contentionDelay(14335 + 223)).toBe(0);
  });

  it('line 1 starts at T = 14335 + 224', () => {
    const { c } = newContention('zx48k');
    expect(c.contentionDelay(14335 + 224)).toBe(6);
  });

  it('after line 191 (last display line) — no further contention', () => {
    const { c } = newContention('zx48k');
    const lastLineStart = 14335 + 191 * 224;
    expect(c.contentionDelay(lastLineStart)).toBe(6); // last contended line
    expect(c.contentionDelay(lastLineStart + 224)).toBe(0); // next line is border
  });
});

describe('contentionDelay — +2A/+3 Amstrad', () => {
  it('pattern starts with 1 not 6 at the first contended T', () => {
    const { c } = newContention('zx128kplus2a');
    expect(c.contentionDelay(14361)).toBe(1);
  });

  it('full pattern at the first cell is [1, 0, 7, 6, 5, 4, 3, 2]', () => {
    const { c } = newContention('zx128kplus2a');
    const expected = [1, 0, 7, 6, 5, 4, 3, 2];
    for (let i = 0; i < 8; i++) {
      expect(c.contentionDelay(14361 + i)).toBe(expected[i]);
    }
  });

  it('next line (228T later) restarts the pattern', () => {
    const { c } = newContention('zx128kplus2a');
    expect(c.contentionDelay(14361 + 228)).toBe(1);
  });

  // Sinclair Wiki: the +2A/+3 pattern repeats until T14490, then nothing until
  // T14589. That is 129 T-states, one more than the Ferranti ULA, and the +3
  // reference screen for Rak's Timing Test shows the last one as a 5T NOP.
  it.each([0, 191])('display line %i: the last contended T-state is the 129th', (line) => {
    const { c } = newContention('zx128kplus2a');
    const at = (t: number) => c.contentionDelay(t + line * 228);
    expect([14486, 14487, 14488, 14489, 14490, 14491, 14588].map(at)).toEqual([4, 3, 2, 1, 0, 0, 0]);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// I/O contention 4-case rule — Ferranti
// ─────────────────────────────────────────────────────────────────────────

describe('I/O contention — Ferranti 4-case rule at beam where pattern[col0]=6', () => {
  // Test all four documented combinations at T = contentionStart, where the
  // pattern is at its strongest. The "extra" T-states added are computed
  // straight from the docs:
  //
  //   [C:1][C:3]      → δ(T) + δ(T + 1 + δ(T))             (no extra base T)
  //   [C:1][C:1][C:1][C:1] → 4 samples, each "C:1"
  //   [N:1][C:3]      → 1 normal, 1 sample
  //   [N:4]           → 0
  //
  // (Our applyIOContention does not advance by the base 4T of the IO cycle —
  // that's accounted for in the instruction. It only adds the contention extras.)

  it('Case 1 (contended addr + ULA port, A0=0): adds 6 T-states at beam 14335', () => {
    // δ(14335)=6, then advance 1; δ(14335+6+1=14342)=pattern[col 7]=0
    // total extra = 6 + 0 = 6
    const { c } = newContention('zx48k');
    expect(ioDelta(c, 0x4000, 14335)).toBe(6);
  });

  it('Case 2 (contended addr + non-ULA port, A0=1): adds 12 T-states at beam 14335', () => {
    // δ(14335)=6, advance 1 → 14342; δ=0, advance 1 → 14343
    // δ(14343)=pattern[col 8 → col 0]=6, advance 1 → 14350; δ=0; advance ‑3
    // Net extras: 6 + 0 + 6 + 0 = 12
    const { c } = newContention('zx48k');
    expect(ioDelta(c, 0x4001, 14335)).toBe(12);
  });

  it('Case 3 (non-contended addr + ULA port): adds 5 T-states at beam 14335', () => {
    // N:1 → advance 1, then C:3 samples at 14336 → δ=5; net extra = 5
    const { c } = newContention('zx48k');
    expect(ioDelta(c, 0x0000, 14335)).toBe(5);
  });

  it('Case 4 (non-contended addr + non-ULA port): adds 0 T-states', () => {
    const { c } = newContention('zx48k');
    expect(ioDelta(c, 0x0001, 14335)).toBe(0);
  });

  it('128K: contended IO applies to 0xC0xx ports only while a contended bank is paged at 0xC000', () => {
    // Sinclair Wiki, "Contended I/O": "Contended IO does apply to ports in
    // the range 0xc000 to 0xffff if a contended memory page is currently
    // paged in." At beam 14361 (col 0, δ=6) a contended non-ULA port adds
    // 6+0+6+0 = 12; with an uncontended bank paged it must add 0.
    const { c, mem } = newContention('zx128k');
    mem.bankSwitch(1); // odd bank 1 → 0xC000 contended
    expect(ioDelta(c, 0xC001, 14361)).toBe(12); // non-ULA: C:1 ×4
    expect(ioDelta(c, 0xC0FE, 14361)).toBe(6);  // ULA (A0=0): C:1, C:3
    mem.bankSwitch(0); // even bank 0 → uncontended
    expect(ioDelta(c, 0xC001, 14361)).toBe(0);
    expect(ioDelta(c, 0xC0FE, 14361)).toBe(5);  // N:1, C:3 — δ(14362)=5
  });

  it('offsetIntoCycle anchors the probes at the IORQ cycle start', () => {
    // INs invoke the port handler 3T into the IORQ cycle (late sample point),
    // but the contention probes are defined from the cycle START. An IN whose
    // cycle began at 14335, calling at 14338 with offset 3, must add exactly
    // what an OUT calling at 14335 adds: δ(14335)=6. Without the anchor the
    // probe would land on pattern[3]=3 — so this fails if the offset is lost.
    const { c } = newContention('zx48k');
    expect(ioDelta(c, 0x4000, 14335)).toBe(6);
    const fake = { tStates: 14338 };
    c.applyIOContention(0x4000, fake, 3);
    expect(fake.tStates - 14338).toBe(6);
  });

  it('all four cases add 0 outside contention window (before frame T=14335)', () => {
    const { c } = newContention('zx48k');
    expect(ioDelta(c, 0x4000, 0)).toBe(0);
    expect(ioDelta(c, 0x4001, 0)).toBe(0);
    expect(ioDelta(c, 0x0000, 0)).toBe(0);
    expect(ioDelta(c, 0x0001, 0)).toBe(0);
  });
});

describe('I/O contention — +2A/+3 Amstrad has NO IO contention', () => {
  // Documented: the Amstrad gate array only applies contention while MREQ is
  // active. IO cycles (IORQ) do not assert MREQ, so contention does not apply.
  // Every port access takes a flat 4T regardless of the beam position.
  it('contended-class address + ULA port still adds 0 at the heaviest beam', () => {
    const { c } = newContention('zx128kplus2a');
    expect(ioDelta(c, 0x4000, 14361)).toBe(0);
    expect(ioDelta(c, 0x4001, 14361)).toBe(0);
    expect(ioDelta(c, 0x0000, 14361)).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Floating bus reads
//
// First pixel byte on the bus, in T-states from INT, sampled where an IN reads
// the data bus (the end of its I/O cycle):
//
//   48K 14338   128K/+2 14364   +2A/+3 14367
//
// Source: the table published with Hikaru's +2A/+3 Floating Bus Test (ZX
// Spectrum wiki). It agrees with Mark Woodmass's HALT2INT, which expects the
// first attribute byte at 14339 on a 48K and 14365 on a 128K, and with a photo
// of Hikaru's test on a real +2A.
// ─────────────────────────────────────────────────────────────────────────

/** Different bytes for every fetch on the first and last display lines. */
function fillLine(screen: Uint8Array, line: number): void {
  for (let col = 0; col < 32; col++) {
    screen[vramBitmapAddr(line) - 0x4000 + col] = 0x80 | (col << 1);
    screen[vramAttrAddr(line, col) - 0x4000] = 0x40 | col;
  }
}

describe('Floating bus — Ferranti ULA (48K, 128K, +2)', () => {
  const FIRST = [
    { model: 'zx48k', first: 14338, line: 224 },
    { model: 'zx128k', first: 14364, line: 228 },
    { model: 'zx128kplus2', first: 14364, line: 228 },
  ] as const;

  for (const { model, first, line } of FIRST) {
    it(`${model}: pixel n, attr n, pixel n+1, attr n+1 from T${first}, then four idle T-states`, () => {
      const { c, bank } = newContention(model);
      const screen = bank(5);
      fillLine(screen, 0);
      const seen = Array.from({ length: 10 }, (_, i) => c.floatingBusRead(first - 1 + i, screen));
      expect(seen).toEqual([0xFF, 0x80, 0x40, 0x82, 0x41, 0xFF, 0xFF, 0xFF, 0xFF, 0x84]);
    });

    it(`${model}: the last fetch of a line is attribute 31, then the bus idles until the next line`, () => {
      const { c, bank } = newContention(model);
      const screen = bank(5);
      fillLine(screen, 0);
      fillLine(screen, 1);
      // Sixteen 8T blocks: the last one starts 120T in and fetches for 4T.
      expect(c.floatingBusRead(first + 123, screen)).toBe(0x5F);
      expect(c.floatingBusRead(first + 124, screen)).toBe(0xFF);
      expect(c.floatingBusRead(first + 128, screen)).toBe(0xFF);
      expect(c.floatingBusRead(first + line - 1, screen)).toBe(0xFF);
      expect(c.floatingBusRead(first + line, screen)).toBe(0x80);
    });

    it(`${model}: reads 0xFF above and below the picture`, () => {
      const { c, bank } = newContention(model);
      const screen = bank(5).fill(0xAA);
      expect(c.floatingBusRead(0, screen)).toBe(0xFF);
      expect(c.floatingBusRead(first + 191 * line, screen)).toBe(0xAA);
      expect(c.floatingBusRead(first + 192 * line, screen)).toBe(0xFF);
      expect(c.floatingBusRead(first + 192 * line + 4, screen)).toBe(0xFF);
    });
  }
});

describe('Floating bus — Amstrad gate array (+2A, +3)', () => {
  // The gate array latches what it last fetched and always drives bit 0 high.
  const FIRST = 14367;

  it('starts at T14367 with bit 0 set, and holds the last attribute through the idle half', () => {
    const { c, bank } = newContention('zx128kplus3');
    const screen = bank(5);
    fillLine(screen, 0);
    const seen = Array.from({ length: 9 }, (_, i) => c.floatingBusRead(FIRST + i, screen, true));
    expect(seen).toEqual([0x81, 0x41, 0x83, 0x41, 0x41, 0x41, 0x41, 0x41, 0x85]);
  });

  it('gives way to a CPU access in the idle half, until the next fetch', () => {
    // Fetches are on the bus at T14367-14370 and T14375-14378. The gate array
    // lets the CPU in at T14362 and T14370, so those bytes cross in the gaps.
    const { c, bank } = newContention('zx128kplus3');
    const screen = bank(5);
    fillLine(screen, 0);
    c.holdCpuByte(14362, 0x10);
    expect(c.floatingBusRead(FIRST - 1, screen, true)).toBe(0x11);
    expect(c.floatingBusRead(FIRST, screen, true)).toBe(0x81);
    c.holdCpuByte(14370, 0x20);
    expect(c.floatingBusRead(FIRST + 7, screen, true)).toBe(0x21);
    expect(c.floatingBusRead(FIRST + 8, screen, true)).toBe(0x85);
  });

  it("keeps a CPU byte from the bottom border into the next frame's top border", () => {
    const { c, bank } = newContention('zx128kplus3');
    const screen = bank(5);
    screen[0x1AFF] = 0x38;                     // the picture's last fetch
    c.holdCpuByte(14361 + 191 * 228 + 60, 0x10); // during the last line: overtaken
    c.frameStartTStates = 70908;
    expect(c.floatingBusRead(70908 + 100, screen, true)).toBe(0x39);
    c.holdCpuByte(70000, 0x20);                // in the bottom border: still there
    expect(c.floatingBusRead(70908 + 100, screen, true)).toBe(0x21);
  });

  it('holds the last attribute of a line until the next line starts', () => {
    // On the real +2A the test reads 0x41 for as long as it looks past the
    // line's end, where a Ferranti ULA would read 0xFF.
    const { c, bank } = newContention('zx128kplus3');
    const screen = bank(5);
    fillLine(screen, 0);
    screen[vramAttrAddr(0, 31) - 0x4000] = 0x46;
    expect(c.floatingBusRead(FIRST + 124, screen, true)).toBe(0x47);
    expect(c.floatingBusRead(FIRST + 128, screen, true)).toBe(0x47);
    expect(c.floatingBusRead(FIRST + 227, screen, true)).toBe(0x47);
  });

  it('holds the last attribute of the picture through the vertical border', () => {
    const { c, bank } = newContention('zx128kplus3');
    const screen = bank(5);
    screen[vramAttrAddr(191, 31) - 0x4000] = 0x38;
    expect(c.floatingBusRead(FIRST + 192 * 228, screen, true)).toBe(0x39);
    expect(c.floatingBusRead(70907, screen, true)).toBe(0x39);
    expect(c.floatingBusRead(0, screen, true)).toBe(0x39);
    expect(c.floatingBusRead(FIRST - 1, screen, true)).toBe(0x39);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Cross-frame behaviour
// ─────────────────────────────────────────────────────────────────────────

describe('frameStartTStates anchors all relative timing', () => {
  it('shifting frameStartTStates moves the contention window with it', () => {
    const { c } = newContention('zx48k');
    c.frameStartTStates = 1_000_000;
    // Same relative T = 14335 from the new frame start
    expect(c.contentionDelay(1_000_000 + 14335)).toBe(6);
    // Absolute T below new frame start is in the previous frame → 0
    expect(c.contentionDelay(999_999)).toBe(0);
  });
});
