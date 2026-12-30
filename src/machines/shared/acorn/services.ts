/** The services a BBC Micro and an Electron both have. */

import type { MachineServices } from '@/machines/machine.ts';
import type { AcornTapeService } from '@/machines/shared/acorn-tape-service.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import type { AcornDiskService } from './disk-service.ts';

export interface AcornServices extends MachineServices {
  /** Null on the Master Compact, which has no cassette port. */
  readonly tape: AcornTapeService | null;
  readonly disks: AcornDiskService;
  readonly snapshots: NativeSnapshotService;
}
