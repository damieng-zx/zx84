/**
 * The ZX80/ZX81's add-ons, as the Peripherals pane lists them: the 16K RAM
 * pack, the ZX81's graphics boards, the ZON X-81 sound board, the ZX Printer
 * and Chroma 81. Pure data; every one is fitted by rebuilding the machine. The
 * printer's paper is drawn by `ui/add-ons.tsx`.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { isZx81Class, zx8xTakesRamPack, type Zx8xModel } from './models.ts';

/** The ZX81 graphics boards: each claims the memory around $2000-$3FFF, so
 *  only one can be fitted. */
const GRAPHICS_BOARDS: readonly { id: string; setting: string; label: string; title: string }[] = [
  { id: 'udg', setting: 'zx81-udg-ram', label: 'UDG RAM ($3000)', title: '64-character user-defined graphics RAM mapped at $3000' },
  { id: 'udg128', setting: 'zx81-udg128-ram', label: 'UDG-128 ($3000)', title: '128-character UDG board using the CHR$ 128 scheme at $3000' },
  { id: 'wrx', setting: 'zx81-wrx-hires', label: 'WRX hi-res', title: 'WRX and HRG-ms refresh-readable bitmap RAM at $2000-$3FFF' },
  { id: 'memotech', setting: 'zx81-memotech-hrg', label: 'Memotech HRG', title: 'Memotech 248x192 high-resolution graphics board' },
  { id: 'quicksilva', setting: 'zx81-quicksilva-hrg', label: 'QuickSilva HRG', title: 'QuickSilva 256x192 high-resolution graphics board' },
];

export function zx8xAddOns(model: MachineModel): PeripheralInfo[] {
  const m = model as Zx8xModel;
  const zx81 = isZx81Class(m);
  const list: PeripheralInfo[] = [];
  if (zx8xTakesRamPack(m)) {
    list.push({
      id: 'ram16k', label: '16K RAM pack', category: 'memory', setting: 'zx8x-16k-ram', fit: 'rebuild',
      title: 'Sinclair 16K RAM pack on the edge connector',
    });
  }
  if (zx81) {
    for (const board of GRAPHICS_BOARDS) {
      list.push({
        ...board, category: 'video', fit: 'rebuild',
        excludes: GRAPHICS_BOARDS.filter(b => b !== board).map(b => b.id),
      });
    }
    list.push({
      id: 'chroma81', label: 'Chroma 81 colour', category: 'video', setting: 'zx81-chroma81', fit: 'rebuild',
      title: 'Chroma 81: colour control on port $7FEF, 16K of colour RAM at $C000-$FFFF',
    });
  }
  list.push({
    id: 'zonx', label: 'ZON X-81 sound', category: 'sound', setting: 'zx8x-zonx', fit: 'rebuild',
    title: 'Bi-Pak ZON X-81: an AY-3-8912 on ports $CF (register) and $0F (data)',
  });
  if (zx81) {
    list.push({
      id: 'printer', label: 'ZX Printer', category: 'printer', setting: 'zx81-zx-printer', fit: 'rebuild',
      title: 'Sinclair ZX Printer on port $FB: LPRINT, LLIST and COPY',
    });
  }
  return list;
}
