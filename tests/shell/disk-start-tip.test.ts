/**
 * The tip shown when a disk goes in. A machine that boots its first drive only
 * as it comes out of reset has no command to type, so the tip says to reset it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EinsteinMachine } from '@/machines/einstein/einstein-machine.ts';
import { MsxMachine } from '@/machines/msx/msx-machine.ts';
import { PcwMachine } from '@/machines/pcw/pcw-machine.ts';
import type { Machine } from '@/machines/machine.ts';
import { createBlankDisk, DISK_FORMATS, serializeDSK } from '@/media/floppy/dsk.ts';
import { blankMsxDisk, serializeMsxRaw } from '@/media/floppy/msx-disk.ts';
import { setMachine, setRomData } from '@/shell/context.ts';
import { loadFile } from '@/shell/media.ts';
import { statusText } from '@/state/machine-state.ts';

vi.mock('@/store/persistence.ts', async (original) => ({
  ...(await original<typeof import('@/store/persistence.ts')>()),
  persistDisk: vi.fn(),
  persistLastFile: vi.fn(),
}));

const TIP = /to start it, reset the machine$/;
const dsk = () => serializeDSK(createBlankDisk(DISK_FORMATS[0]));

let machine: Machine | null = null;
function use<T extends Machine>(m: T): T { machine = m; setMachine(m); setRomData(new Uint8Array(1)); return m; }
afterEach(() => { machine?.destroy(); machine = null; setMachine(null); setRomData(null); });

describe('the tip for a disk that starts on a reset', () => {
  it('is shown for the MSX boot drive and not for its second drive', async () => {
    const m = use(new MsxMachine('hx-10'));
    m.loadDiskRom(new Uint8Array(0x4000));
    m.setFloppyEnabled(true);
    const disk = serializeMsxRaw(blankMsxDisk(0xF9));
    await loadFile(disk, 'game.dsk', 0);
    expect(statusText()).toMatch(TIP);
    expect(statusText()).toContain('game.dsk');
    await loadFile(disk, 'data.dsk', 1);
    expect(statusText()).toContain('data.dsk');
    expect(statusText()).not.toMatch(/reset/i);
  });

  it('is shown for the Einstein boot drive', async () => {
    use(new EinsteinMachine('einstein-tc01', null));
    await loadFile(dsk(), 'game.dsk', 0);
    expect(statusText()).toMatch(TIP);
  });

  it('is shown on a PCW only once it has booted, as until then the disc starts by itself', async () => {
    const m = use(new PcwMachine('pcw8256', null));
    vi.spyOn(m, 'boot').mockImplementation(() => (m.booted = true));
    await loadFile(dsk(), 'first.dsk', 0);
    expect(statusText()).toContain('first.dsk');
    expect(statusText()).not.toMatch(/reset/i);
    await loadFile(dsk(), 'second.dsk', 0);
    expect(statusText()).toMatch(TIP);
  });
});
