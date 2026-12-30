import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import { setMachine, setRomData } from '@/shell/context.ts';
import { writePort } from '@/machines/sam-coupe/io.ts';
import { captureBuiltinDisks, restoreBuiltinDisks, loadFile, restoreMedia } from '@/shell/media.ts';
import { currentDiskName } from '@/state/disk-state.ts';
import { statusText } from '@/state/machine-state.ts';
import { rasterDisk } from '../sam-coupe/raster-disk.ts';

vi.mock('@/store/persistence.ts', async (original) => ({
  ...(await original<typeof import('@/store/persistence.ts')>()),
  persistDisk: vi.fn(),
  persistLastFile: vi.fn(),
  restoreDisk: async (unit: number) => ({ data: rasterDisk(), name: unit ? 'second.mgt' : 'restored.mgt' }),
  restoreTape: async () => null,
}));

const rom = process.env.SAM_ROM ?? join(import.meta.dirname, '../../mcp/.cache/mgt/sam30-plc.rom');

describe.each([256, 512] as const)('SAM %iK disk loading', ramKb => {
  let m: SamCoupeMachine;
  beforeEach(() => {
    m = new SamCoupeMachine('sam-coupe', null, ramKb);
    setMachine(m);
    setRomData(new Uint8Array(1));
    m.reset();
  });
  afterEach(() => {
    m.destroy();
    setMachine(null);
  });

  it.skipIf(!existsSync(rom))('starts a disk opened with Load or drop through the ROM boot vector', async () => {
    m.loadROM(new Uint8Array(readFileSync(rom)));
    m.runUntil(200);
    const disk = rasterDisk();
    await loadFile(disk, 'raster.mgt', undefined, { autoBoot: true });
    expect(m.frameNumber).toBe(0);
    m.breakpoints.add(0x8009);
    m.runUntil(400);
    expect(m.cpu.pc).toBe(0x8009);
    expect(m.memory.readBlock(0x8000, 512)).toEqual(disk.slice(40960, 41472));
    expect(m.keyboard.scan(0x7f) & 1).toBe(1); // Space
    expect(m.keyboard.scan(0xfb) & 128).toBe(128); // F9
  });

  it('retains edits through a rebuild followed by refresh from the original disk', async () => {
    await loadFile(rasterDisk(), 'original.mgt', 0);
    writePort(m, 0xe2, 1, 0);
    writePort(m, 0xe0, 0xa8, 0);
    writePort(m, 0xe3, 0x5a, 192);
    writePort(m, 0xe0, 0xd0, 200);
    const carried = captureBuiltinDisks();
    m.destroy();
    m = new SamCoupeMachine('sam-coupe', null, ramKb === 256 ? 512 : 256);
    setMachine(m);
    m.reset();
    restoreBuiltinDisks(carried);
    expect(m.drives[0].dirty).toBe(true);
    const refresh = m.services.snapshots!.saveSync!()!;
    await restoreMedia();
    expect(m.drives[0].dirty).toBe(false);
    expect(await m.services.snapshots!.restoreSync!(refresh)).toBe(true);
    expect(m.services.disks!.save('a')!.data[0]).toBe(0x5a);
  });

  it('releases physical keys on blur without cancelling Space or F9 during boot', async () => {
    await loadFile(rasterDisk(), 'first.mgt', undefined, { autoBoot: true });
    const k = m.keyboard;
    for (let frame = 1; frame <= 28; frame++) {
      k.advanceDiskBoot(true);
      if ([1, 5, 14, 26].includes(frame)) {
        k.charDown('a');
        k.releaseAll();
        expect(k.scan(0xfd) & 1).toBe(1);
      }
      expect(k.scan(0x7f) & 1).toBe(frame >= 4 && frame < 8 ? 0 : 1);
      expect(k.scan(0xfb) & 128).toBe(frame >= 24 && frame < 28 ? 0 : 128);
    }
  });

  it('cancels pending boot keys when a disk is swapped or ejected', async () => {
    for (const action of ['swap', 'eject']) {
      await loadFile(rasterDisk(), 'first.mgt', undefined, { autoBoot: true });
      const keyboard = m.keyboard;
      for (let i = 0; i < 4; i++) keyboard.advanceDiskBoot(true);
      expect(keyboard.scan(0x7f) & 1).toBe(0);
      if (action === 'swap') await loadFile(rasterDisk(), 'replacement.mgt', 0);
      else m.services.disks!.eject('a');
      expect(keyboard.scan(0x7f) & 1).toBe(1);
      for (let i = 0; i < 30; i++) {
        keyboard.advanceDiskBoot(true);
        expect(keyboard.scan(0xfb) & 128).toBe(128);
      }
    }
  });

  it('leaves the running program alone for manual inserts, drive 2 and failed loads', async () => {
    m.runUntil(3);
    await loadFile(rasterDisk(), 'swap.mgt', 0);
    expect(statusText()).toContain('Page Up');
    expect(statusText()).toContain('BOOT');
    await loadFile(rasterDisk(), 'data.mgt', 1, { autoBoot: true });
    expect(statusText()).toContain('d2:');
    await loadFile(new Uint8Array(12), 'bad.mgt', undefined, { autoBoot: true });
    expect(currentDiskName()).toBe('swap.mgt');
    expect(m.frameNumber).toBe(3);
  });

  it('prefers the boot tip when both disks return without resetting the machine', async () => {
    m.runUntil(3);
    await restoreMedia();
    expect(currentDiskName()).toBe('restored.mgt');
    expect(statusText()).toContain('Space');
    expect(m.frameNumber).toBe(3);
  });
});
