import type { MachineModel } from '@/models.ts';
import { TI99_GROM_SIZE, TI99_ROM_SIZE } from './constants.ts';

export type Ti99Model = 'ti99-4a';

export function isTi99Model(model: MachineModel | string): model is Ti99Model {
  return model === 'ti99-4a';
}

export interface Ti99Rom {
  readonly label: string;
  readonly size: number;
  /** Where it starts in the system ROM image. */
  readonly offset: number;
  readonly source: string;
}

/** The console's firmware in the order it lies in the system ROM image. The
 *  files on the ROM host are Libre99's, not TI's (see THIRD_PARTY.md). */
export const TI99_ROMS: readonly Ti99Rom[] = [
  { label: 'Console ROM', size: TI99_ROM_SIZE, offset: 0, source: 'ti99/libre99-console-rom.bin' },
  { label: 'Console GROMs', size: TI99_GROM_SIZE, offset: TI99_ROM_SIZE, source: 'ti99/libre99-console-grom.bin' },
];
