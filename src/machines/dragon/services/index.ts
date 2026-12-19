import { M6809DebugService } from '@/debug/m6809/service.ts';
import type { CartridgeSlot, MachineServices } from '@/machines/machine.ts';
import { NativeSnapshotService, type NativeStateSpec } from '@/machines/shared/native-state.ts';
import { SamDiskProbe } from '@/machines/shared/sam/disk-probe.ts';
import { SamDiskService } from '@/machines/shared/sam/disks.ts';
import { DRAGON_DRIVE_LABELS } from '../meta.ts';
import { SamInputService } from '@/machines/shared/sam/input.ts';
import { samTapeService } from '@/machines/shared/sam/tape.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';
import { parseCocoCas } from '@/media/tape/coco-cas.ts';
import { restoreDragonLeaders } from '@/media/tape/dragon-cas.ts';
import type { DragonMachine } from '../dragon-machine.ts';
import { DragonInspection } from './inspect.ts';
import { DragonMedia } from './media.ts';

const STATE: NativeStateSpec = {
  magic: 'ZXDR', version: 1, ext: '.dragonstate', machineName: 'Dragon 32',
  maxBody: 1 << 27,
  modelName: (model) => model === 'dragon32' ? 'Dragon 32' : null,
};

class DragonRoms extends SingleRomService<DragonMachine> {
  override get cartridge(): CartridgeSlot | null {
    if (this.machine.fdcPresent) return null;
    const m = this.machine;
    return {
      get name() { return m.cartridgeName; },
      insert(data, name) {
        if (!m.insertCartridge(data, name)) m.onStatus?.('Dragon cartridges must be 1 to 16384 bytes');
      },
      eject() { m.ejectCartridge(); },
    };
  }

  override async setSystemRom(data: Uint8Array, label: string): Promise<void> {
    if (data.length !== 0x4000) throw new Error('Dragon 32 BASIC requires a 16 KiB ROM');
    await super.setSystemRom(data, label);
  }
}

export interface DragonServices extends MachineServices {
  readonly tape: ReturnType<typeof samTapeService>;
  readonly snapshots: NativeSnapshotService;
  readonly inspect: DragonInspection;
  readonly disks: SamDiskService;
  readonly probe: SamDiskProbe<DragonMachine>;
}

export function createDragonServices(m: DragonMachine): DragonServices {
  const tape = samTapeService(m, 'dragon', data => parseCocoCas(restoreDragonLeaders(data)));
  const disks = new SamDiskService(m, m.dos, DRAGON_DRIVE_LABELS, 'vdk');
  const snapshots = new NativeSnapshotService(STATE, m, () => m.host);
  return {
    media: new DragonMedia(m, tape, snapshots),
    roms: new DragonRoms(m, () => m.host),
    tape, disks, snapshots,
    debug: new M6809DebugService(m),
    input: new SamInputService(m),
    probe: new SamDiskProbe(m, m.dos),
    inspect: new DragonInspection(m),
  };
}
