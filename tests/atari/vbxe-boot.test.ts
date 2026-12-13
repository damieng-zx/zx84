/**
 * Optional user-supplied fixture. The intro is only reached after both the
 * MEMAC-A uploads and the program's MEMAC-B memory test have succeeded.
 * Set ATARI_DUNGEON_WALKER to the local 1.1 XEX. No game data is bundled.
 */
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AtariMachine } from '@/machines/atari/atari-machine.ts';

const file = process.env.ATARI_DUNGEON_WALKER;
const dir = process.env.ATARI_ROM_DIR ?? resolve(__dirname, '../../mcp/.cache');

it.skipIf(!file)('boots Dungeon Walker 1.1 through its hardware checks', { timeout: 30000 }, async () => {
  const m = new AtariMachine('atari800xl', null);
  try {
    m.prepare({ get: <T>(key: string, fallback: T) => key === 'atari-vbxe' ? 'd640' as T : fallback });
    const os = readFileSync(resolve(dir, 'altirraos-xl.rom'));
    const basic = readFileSync(resolve(dir, 'altirra-basic.rom'));
    m.services.roms.installSystemRom(Buffer.concat([os, basic]));
    m.setSpeedMultiplier(0);
    await m.services.media.mount(readFileSync(file!), 'dungeon_walker_1.1.xex');
    for (let i = 0; i < 300; i++) m.tick();
    const english = { key: 'e', code: 'KeyE', alt: false, ctrl: false, shift: false };
    m.keyDown(english);
    for (let i = 0; i < 4; i++) m.tick();
    m.keyUp(english);
    for (let i = 0; i < 220; i++) m.tick();
    expect(m.ocrScreenForMcp()).toContain('A small note before you enter');
  } finally {
    m.destroy();
  }
});
