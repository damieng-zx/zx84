/**
 * The Apple II's add-ons, as the Peripherals pane lists them: the expansion
 * cards and the game-port paddles. Pure data; a card is fitted at build time
 * (its ROM is loaded then, and the slot map changes), so each change rebuilds
 * the machine and mounted disks carry over. The //c has no slots: only its
 * game port is offered.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { apple2ModelInfo } from './models.ts';

export function apple2AddOns(model: MachineModel): PeripheralInfo[] {
  const info = apple2ModelInfo(model);
  const slots = !info.iic;
  const list: PeripheralInfo[] = [];
  if (slots) {
    list.push({
      id: 'disk2', label: 'Disk ][ controller', category: 'storage', setting: 'apple2-disk2', fit: 'rebuild',
      title: 'Fit the Disk ][ controller card in slot 6, with its drives',
    });
  }
  if (slots && !info.iie) {
    list.push({
      id: 'langcard', label: 'Language card (16K)', category: 'memory', setting: 'apple2-langcard', fit: 'rebuild',
      title: 'Fit the 16K language card in slot 0 — RAM that replaces the ROM at $D000-$FFFF, '
        + 'needed by Apple Pascal and many later programs',
    });
    list.push({
      id: 'videx', label: 'Videx 80-column card (slot 3)', category: 'video', setting: 'apple2-80col', fit: 'rebuild',
      title: "Fit a Videx Videoterm 80-column card in slot 3. Its output replaces the Apple's own once PR#3 has switched it on.",
    });
  }
  if (slots && info.iie) {
    list.push({
      id: 'ext80col', label: 'Extended 80-column card (64K)', category: 'video', setting: 'apple2e-80col', fit: 'rebuild',
      title: "Fit the extended 80-column card: 64K of auxiliary RAM, which the //e's 80-column text, "
        + 'double hi-res and most 128K software need',
    });
  }
  if (slots) {
    list.push({
      id: 'mockingboard', label: 'Mockingboard (slot 4)', category: 'sound', setting: 'apple2-mockingboard', fit: 'rebuild',
      title: 'Fit a Mockingboard sound card in slot 4: two AY-3-8910 sound chips (left and right) behind two 6522 VIAs',
    });
  }
  list.push({
    id: 'paddles', label: 'Paddles / joystick', category: 'input', setting: 'apple2-joystick', fit: 'rebuild',
    title: 'Plug a joystick or paddles into the game port. Without it paddle reads time out at full scale and the buttons never close.',
  });
  return list;
}
