import type { SidewaysRomSlot } from '@/machines/machine.ts';
import { AcornRomService } from '@/machines/shared/acorn/rom-service.ts';
import type { BbcMachine } from '../bbc-machine.ts';
import { BBC_ROM_SIZE } from '../models.ts';

/** The sixteenth sideways socket holds the language ROM (BASIC). */
const BASIC_SOCKET = 15;
const SOCKETS = 16;
/** The ROM numbers a B+ user can put a ROM in: its five sockets are 2-11. BASIC
 *  is half of the OS chip and answers to 14 as well as 15; 0, 1, 12 and 13 have
 *  no socket (they are the B+ 128K's RAM). */
const isPlusSocket = (n: number): boolean => n >= 2 && n <= 11;

export class BbcRomService extends AcornRomService<BbcMachine> {
  /** All the sideways banks there are. The disc-interface ROM and BASIC are the
   *  machine-loaded defaults; the rest start empty until a user image is
   *  stored (the shell marks those overridden). The two default ROMs are
   *  listed first so they aren't buried among the empty sockets. */
  get sidewaysSlots(): readonly SidewaysRomSlot[] {
    const disc = this.discLabel();
    const { discSocket, memory } = this.machine;
    // Disc-interface ROM (when fitted) then the language ROM, then the rest
    // in socket order.
    const order: number[] = [];
    if (disc) order.push(discSocket);
    order.push(BASIC_SOCKET);
    for (let index = 0; index < SOCKETS; index++) {
      const there = !memory.plus || isPlusSocket(index) || ((memory.ramBanks >> index) & 1) !== 0;
      if (there && !order.includes(index)) order.push(index);
    }
    return order.map((index): SidewaysRomSlot => {
      if (index === discSocket && disc) {
        return { index, title: 'Disc interface ROM', label: disc, size: BBC_ROM_SIZE, overridden: false };
      }
      if (index === BASIC_SOCKET) {
        return { index, title: 'Language ROM (BASIC)', label: 'BASIC', size: BBC_ROM_SIZE, overridden: false };
      }
      if ((memory.ramBanks >> index) & 1) {
        return { index, title: `Sideways RAM ${index}`, label: 'RAM', size: BBC_ROM_SIZE, overridden: false };
      }
      return { index, title: `ROM socket ${index}`, label: '', size: 0, overridden: false };
    });
  }

  installSidewaysRom(index: number, data: Uint8Array): void {
    this.machine.loadSidewaysRom(index, data);
  }

  private discLabel(): string {
    switch (this.machine.diskSystem) {
      case 'acorn': return 'Acorn DFS (8271)';
      case '1770': return 'Acorn 1770 DFS';
      default: return '';
    }
  }
}
