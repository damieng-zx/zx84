/**
 * The LDOS option: LDOS 5.3.1 as a hidden system disk in drive :0, so a data
 * disk with no DOS on it can go in :1 and still be read.
 *
 * What it must do follows from the ROMs (see trs80-disk.test.ts and
 * trs80-model3.test.ts for each one's power-up disk check): with the drives
 * fitted and :0 empty, a Model I hangs on its first sector read (06C0, a DRQ
 * loop with no time-out) and a Model III asks Diskette? and polls. The shell
 * fetches the system disk while the machine is already running, so the disk
 * may arrive after the drives were fitted by a data disk in :1; it must still
 * be booted. A system disk put back after the user's own :0 disk comes out
 * must not reset the machine, as on a real one.
 *
 * The tests mount the boot disk as the shell's applyBootDisk does: through
 * the service's bootDisk request, into drive 'a', with an empty name. They
 * need the ROMs and LDOS disks in mcp/.cache/trs80/ and are skipped without.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Trs80Machine } from '@/machines/trs80/trs80-machine.ts';
import type { Trs80Model } from '@/machines/trs80/models.ts';
import { trs80ScreenText } from '@/ocr/trs80.ts';

const CACHE = join(import.meta.dirname, '../../mcp/.cache/trs80');
const FILES = {
  trs80m1: { rom: ['level2.rom', 'mcm6670p.rom'], ldos: 'dl-ldos/ld1-531.dsk', data: 'dl-ldos/ld1x-531.dsk' },
  trs80m3: { rom: ['model3.rom', '8044316a.rom'], ldos: 'dl-ldos/ld3-531.dsk', data: 'dl-ldos/ld3-531.dsk' },
} as const;
const have = (model: Trs80Model) => {
  const f = FILES[model];
  return [...f.rom, f.ldos, f.data].every(n => existsSync(join(CACHE, n)));
};
const read = (name: string) => new Uint8Array(readFileSync(join(CACHE, name)));

const screen = (m: Trs80Machine) => trs80ScreenText(m.memory.getVram(), m.wideMode);

function boot(model: Trs80Model, ldosOption: boolean): Trs80Machine {
  const m = new Trs80Machine(model, null);
  const parts = FILES[model].rom.map(read);
  const rom = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { rom.set(p, o); o += p.length; }
  m.loadROM(rom);
  m.services.disks.setBootDiskEnabled!(ldosOption);
  m.reset();
  return m;
}

/** What the shell's applyBootDisk does once it has the bytes. */
function mountBootDisk(m: Trs80Machine): void {
  const req = m.services.disks.bootDisk;
  expect(req).not.toBeNull();
  m.services.disks.insert('a', req!.parse(read(FILES[m.variant.model].ldos)), '');
}

async function mountData(m: Trs80Machine): Promise<void> {
  const r = await m.services.media.mount(read(FILES[m.variant.model].data), 'data.dsk', 'b');
  expect(r.ok, r.message).toBe(true);
}

/** LDOS's sign-on asks for the date (DATE ? on the Model I, Date ? on the III). */
const LDOS_DATE = /L D O S[\s\S]*Date \?/i;

describe('the LDOS boot-disk request', () => {
  it('is off until the option is set', () => {
    const m = new Trs80Machine('trs80m1', null);
    expect(m.services.disks.bootDisk).toBeNull();
  });

  it('names the Model I build for a Model I and the Model III build for a III', () => {
    const m1 = new Trs80Machine('trs80m1', null);
    const m3 = new Trs80Machine('trs80m3', null);
    m1.services.disks.setBootDiskEnabled!(true);
    m3.services.disks.setBootDiskEnabled!(true);
    expect(m1.services.disks.bootDisk?.source).toBe('trs80/ld1-531.dsk');
    expect(m3.services.disks.bootDisk?.source).toBe('trs80/ld3-531.dsk');
    expect(m1.services.disks.bootDisk?.cacheKey).not.toBe(m3.services.disks.bootDisk?.cacheKey);
  });

  it('refuses bytes that are not a TRS-80 disk image', () => {
    const m = new Trs80Machine('trs80m3', null);
    m.services.disks.setBootDiskEnabled!(true);
    expect(() => m.services.disks.bootDisk!.parse(new Uint8Array(1000))).toThrow(/LDOS disk/);
  });
});

for (const model of ['trs80m1', 'trs80m3'] as const) {
  describe.skipIf(!have(model))(`the LDOS option on the ${model === 'trs80m1' ? 'Model I' : 'Model III'}`, () => {
    it('boots LDOS when the system disk is the first disk in', () => {
      const m = boot(model, true);
      m.runUntil(20);
      mountBootDisk(m);
      m.runUntil(150);
      expect(screen(m)).toMatch(LDOS_DATE);
      expect(m.services.disks.drives[0].mediaName).toBe('');
    });

    it('boots LDOS when the system disk arrives after a data disk fitted the drives', async () => {
      const m = boot(model, true);
      m.runUntil(20);
      await mountData(m);
      // Fitting the drives powered up again with :0 still empty: the ROM is
      // waiting for a system disk, not in BASIC.
      m.runUntil(100);
      expect(screen(m)).not.toMatch(/MEMORY SIZE|Cass\?/i);
      mountBootDisk(m);
      m.runUntil(150);
      expect(screen(m)).toMatch(LDOS_DATE);
      expect(m.services.disks.drives[1].mediaName).toBe('data.dsk');
    });

    it('does not reset when the system disk goes back in after the user\'s :0 disk comes out', async () => {
      const m = boot(model, true);
      m.runUntil(20);
      const r = await m.services.media.mount(read(FILES[model].ldos), 'mine.dsk', 'a');
      expect(r.ok, r.message).toBe(true);
      m.runUntil(150);
      expect(screen(m)).toMatch(LDOS_DATE);
      const before = screen(m);
      m.services.disks.eject('a');
      mountBootDisk(m);
      m.runUntil(30);
      // A reset clears the screen; still asking for the date means it was not.
      expect(screen(m)).toBe(before);
    });

    it('leaves the ROM to reach BASIC with only :1 filled when the option is off', async () => {
      const m = boot(model, false);
      m.runUntil(20);
      await mountData(m);
      m.runUntil(60);
      expect(screen(m)).toMatch(model === 'trs80m1' ? /MEMORY SIZE/ : /Cass\?/);
    });
  });
}

describe.skipIf(!have('trs80m1'))('which drive a loaded disk goes in', () => {
  const disk = () => read(FILES.trs80m1.data);

  it('goes in the drive the drives pane names as unit:N', async () => {
    const m = new Trs80Machine('trs80m1', null);
    for (const [unit, id] of [[1, 'b'], [3, 'd'], [0, 'a']] as const) {
      const r = await m.services.media.mount(disk(), 'data.dsk', `unit:${unit}`);
      expect(r.ok, r.message).toBe(true);
      expect(r.target).toBe(id);
    }
    expect(m.services.disks.drives.map(d => d.loaded)).toEqual([true, true, false, true]);
  });

  it('goes in :0 when no drive is named and the LDOS option is off', async () => {
    const m = new Trs80Machine('trs80m1', null);
    const r = await m.services.media.mount(disk(), 'data.dsk');
    expect(r.target).toBe('a');
  });

  it('leaves :0 to LDOS when the option is on: the first empty drive from :1, then :1', async () => {
    const m = boot('trs80m1', true);
    mountBootDisk(m);
    const targets: (string | undefined)[] = [];
    for (let i = 0; i < 4; i++) targets.push((await m.services.media.mount(disk(), `d${i}.dsk`)).target);
    expect(targets).toEqual(['b', 'c', 'd', 'b']);
    expect(m.services.disks.drives[0].mediaName).toBe('');
  });

  it('boots LDOS with the loaded data disk in :1', async () => {
    const m = boot('trs80m1', true);
    m.runUntil(20);
    mountBootDisk(m);
    await m.services.media.mount(disk(), 'data.dsk');
    m.runUntil(150);
    expect(screen(m)).toMatch(LDOS_DATE);
    expect(screen(m)).not.toContain('NO SYS');
  });
});
