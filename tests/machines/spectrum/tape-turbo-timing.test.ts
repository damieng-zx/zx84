/**
 * Turbo while a tape loads must not move the loader about from where it would
 * be at normal speed: what it does between blocks can depend on when in the
 * frame the interrupt comes (Haxpoc-Lock has its stack at the bottom of RAM for
 * a few instructions before it disables interrupts). So the ULA's contention
 * stays on in every frame that does not sample the tape.
 */

import { describe, expect, it } from 'vitest';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';

const FRAMES = 10;

/** Passes of a loop in contended RAM over ten frames, a long gap on the tape
 *  going by. `code` is the loop's body; HL counts the passes. */
function passes(code: number[], turbo: boolean): number {
  const s = new Spectrum('zx48k', null);
  try {
    s.loadROM(new Uint8Array(16384));
    // DI ; loop: <code> ; INC HL ; JR loop
    [0xF3, ...code, 0x23, 0x18, (-3 - code.length) & 0xFF].forEach((b, i) => s.memory.writeByte(0x6000 + i, b));
    s.cpu.pc = 0x6000;
    s.cpu.hl = 0;
    s.tape.blocks = [{ kind: 'pause', duration: 60_000 }];
    s.tape.startPlayback();
    s.resetTapeAdvance();
    s.tapeTurbo = true;
    const inside = s as unknown as { _tapeTurboActive: boolean; runTurboBurst(ms: number): void; stepFrame(): void };
    for (let i = 0; i < FRAMES; i++) {
      if (turbo) {
        inside._tapeTurboActive = true;
        inside.runTurboBurst(0);          // no time to spare: exactly one frame
      } else {
        inside.stepFrame();
      }
    }
    return s.cpu.hl;
  } finally { s.destroy(); }
}

describe('Spectrum tape turbo timing', () => {
  it('runs a loader\'s own code in contended RAM exactly as fast as at normal speed', () => {
    const normal = passes([], false);
    // INC HL (6T) and JR (12T) are 18T a pass with no contention, so 38,827
    // passes in ten frames of 69,888T. Contention has to have cost some of them.
    expect(normal).toBeLessThan(38_000);
    expect(passes([], true)).toBe(normal);
  });

  it('still drops contention while the tape is being sampled', () => {
    const poll = [0xDB, 0xFE];            // IN A,(0xFE)
    expect(passes(poll, true)).toBeGreaterThan(passes(poll, false));
  });
});
