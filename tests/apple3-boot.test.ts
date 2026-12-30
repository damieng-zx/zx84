/**
 * Headless boots of the Apple III with the real boot ROM (Apple 341-0031).
 *
 * The ROM is not in the tree. It is looked for as apple3/apple3.rom in
 * ZX84_ROM_DIR, else mcp/.cache, and the tests are skipped without it.
 *
 * What to expect comes from the ROM listing: it tests the machine, tries to
 * boot the internal drive and, when it cannot, shows RETRY and waits. CONTROL
 * and RESET with the open Apple key held goes to its Monitor instead, whose
 * `F000.F00F` command dumps memory as the Apple II's does.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Apple3Machine } from '@/machines/apple3/apple3-machine.ts';
import { crc32 } from '@/utils/crc32.ts';

const ROM = resolve(process.env.ZX84_ROM_DIR ?? resolve(__dirname, '../mcp/.cache'), 'apple3/apple3.rom');

function boot(ram: 128 | 256 | 512): Apple3Machine {
  const m = new Apple3Machine('apple3', null);
  m.fit({ ram, drives: 4 });
  m.loadROM(new Uint8Array(readFileSync(ROM)));
  m.reset();
  return m;
}

function frames(m: Apple3Machine, n: number): void {
  const end = m.frameNumber + n;
  while (m.frameNumber < end) m.stepInstruction();
}

function type(m: Apple3Machine, text: string): void {
  for (const ch of text) {
    expect(m.keyboard.typeChar(ch, true)).toBe(true);
    frames(m, 3);
    m.keyboard.typeChar(ch, false);
    frames(m, 3);
  }
}

describe.skipIf(!existsSync(ROM))('Apple III boot ROM', () => {
  it('is the known dump', () => {
    expect(crc32(new Uint8Array(readFileSync(ROM)))).toBe(0x1AF7EC42);
  });

  it.each([128, 256, 512] as const)('passes its tests with %dK and asks for a disk', (ram) => {
    const m = boot(ram);
    frames(m, 700);
    expect(m.ocrScreenForMcp().trim()).toBe('RETRY');
  });

  it('goes to the Monitor when the open Apple key is held', () => {
    const m = boot(256);
    frames(m, 100);
    m.keyboard.press('ControlLeft', true);
    m.keyboard.press('AltLeft', true);
    m.pressResetKey();
    frames(m, 200);
    m.keyboard.release();
    type(m, 'f000.f007\r');
    frames(m, 30);
    const bytes = Array.from(readFileSync(ROM).subarray(0, 8), b => b.toString(16).toUpperCase().padStart(2, '0'));
    expect(m.ocrScreenForMcp()).toContain(`F000:${bytes.join(' ')}`);
  });
});
