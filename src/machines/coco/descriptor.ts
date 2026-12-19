/**
 * TRS-80 Color Computer registry entry: the descriptors (meta.ts) plus the
 * machine factory.
 *
 * Imported only by `registry.ts`; stays headless-safe (no solid-js, no reactive
 * state).
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type { MachineEntry } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { cocoModelInfo, type CocoModel } from './models.ts';
import { CocoMachine } from './coco-machine.ts';
import { Coco3Machine } from './coco3-machine.ts';
import { cocoDescriptor } from './meta.ts';
import { COCO_ROM_CHIP_SIZE } from './constants.ts';
import { COCO3_ROM_SIZE } from './coco3-memory.ts';

export { cocoDescriptor } from './meta.ts';

/** Color BASIC's reset vector ($BFFE in the chip) points into its own ROM. */
function basicResetInRom(data: Uint8Array, offset: number): boolean {
  const vec = (data[offset + 0x1FFE] << 8) | data[offset + 0x1FFF];
  return vec >= 0xA000 && vec < 0xC000;
}

export const cocoEntry = {
  kind: 'coco',
  models: ['coco2', 'coco2b', 'coco3'] as const,
  descriptor: cocoDescriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    if (model === 'coco3') return new Coco3Machine(display);
    return new CocoMachine(model as CocoModel, display);
  },
  romSources(model: MachineModel) {
    return [...cocoModelInfo(model).romSources];
  },
  /** Extended Color BASIC (its "EX" signature at $8000) followed by Color
   *  BASIC, or Color BASIC alone; either way the 6809 reset vector at the
   *  top of Color BASIC points into it. The CoCo 3's ROM is 32K. */
  detectModelForRom(data: Uint8Array, current: MachineModel): MachineModel | null {
    // The CoCo 3's 32K ROM: its reset vector ($FFFE) is $8C1B, in the ROM.
    if (data.length === COCO3_ROM_SIZE) {
      const vec = (data[0x7FFE] << 8) | data[0x7FFF];
      return vec >= 0x8000 && vec < 0xFE00 ? 'coco3' : null;
    }
    const chip = COCO_ROM_CHIP_SIZE;
    const keep = current === 'coco2' || current === 'coco2b' ? current : 'coco2';
    if (data.length === chip * 2 && data[0] === 0x45 && data[1] === 0x58 && basicResetInRom(data, chip)) return keep;
    if (data.length === chip && basicResetInRom(data, 0) && data[0] === 0xA1) return keep;
    return null;
  },
} satisfies MachineEntry;
