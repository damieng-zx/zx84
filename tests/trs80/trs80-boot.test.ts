/**
 * The TRS-80 Model I boots its real Level II ROM to READY and takes typed
 * input. Needs the 12K Level II ROM at mcp/.cache/trs80/level2.rom (where the
 * MCP server caches it) or TRS80_ROM; skipped without it.
 *
 * What Level II prints is fixed by the ROM, not by this emulator: MEMORY SIZE?
 * first, then the banner and READY once ENTER accepts all of memory.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Trs80Machine } from '@/machines/trs80/trs80-machine.ts';
import { trs80ScreenText } from '@/ocr/trs80.ts';

const ROM_PATH = process.env.TRS80_ROM ?? join(import.meta.dirname, '../../mcp/.cache/trs80/level2.rom');

function boot(): Trs80Machine {
  const m = new Trs80Machine('trs80m1', null);
  m.loadROM(new Uint8Array(readFileSync(ROM_PATH)));
  m.reset();
  return m;
}

const screen = (m: Trs80Machine) => trs80ScreenText(m.memory.getVram(), m.wideMode);

/** Hold a key for a few frames, as a typist would, then let it go. */
function typeChar(m: Trs80Machine, ch: string): void {
  expect(m.keyboard.charDown(ch), `no key types ${JSON.stringify(ch)}`).toBe(true);
  m.runUntil(3);
  m.keyboard.charUp(ch);
  m.runUntil(3);
}

function typeText(m: Trs80Machine, text: string): void {
  for (const ch of text) typeChar(m, ch);
}

describe.skipIf(!existsSync(ROM_PATH))('TRS-80 Model I boots Level II BASIC', () => {
  it('asks MEMORY SIZE? at power-up', () => {
    const m = boot();
    m.runUntil(60);
    expect(screen(m)).toContain('MEMORY SIZE?');
  });

  it('reaches READY after ENTER and runs a typed PRINT', () => {
    const m = boot();
    m.runUntil(60);
    typeChar(m, '\n');
    m.runUntil(60);
    const banner = screen(m);
    expect(banner).toContain('RADIO SHACK LEVEL II BASIC');
    expect(banner).toContain('READY');

    typeText(m, 'PRINT 6*7\n');
    m.runUntil(30);
    expect(screen(m)).toMatch(/^ 42\s*$/m);
  });
});
