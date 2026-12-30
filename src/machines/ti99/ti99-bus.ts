/**
 * The TI-99/4A's address decoding: memory, the chips that sit among it, and
 * the CRU.
 *
 *   0000-1FFF  console ROM                        16 bits wide, no wait states
 *   2000-3FFF  memory expansion, low 8K           an option
 *   4000-5FFF  peripheral card ROM, and its ports the disk controller, an option
 *   6000-7FFF  cartridge ROM, or RAM
 *   8000-83FF  scratch-pad RAM                    16 bits wide, no wait states
 *   8400-87FF  sound chip (write)
 *   8800-8BFF  video chip read: data, or status where address bit 1 is set
 *   8C00-8FFF  video chip write: data, or control
 *   9000-93FF  speech synthesizer read            an option
 *   9400-97FF  speech synthesizer write
 *   9800-9BFF  GROM read: data, or address
 *   9C00-9FFF  GROM write: data, or address
 *   A000-FFFF  memory expansion, high 24K         an option
 *
 * The chips are on the high half of the data bus, so a program reaches them at
 * even addresses. The CPU has no byte writes: it reads the word it is about to
 * change, which is why reading and writing have ports of their own.
 */

import type { Ti99Machine } from './ti99-machine.ts';
import { DISK_CRU } from './disk-card.ts';
import { TI99_BUS_WAIT, TI99_GROM_WAIT, TI99_SOUND_WAIT } from './constants.ts';
import { FIRST_STICK_COLUMN } from './ti99-joysticks.ts';
import { isCard, isCartridge, isExpansion, isPad, isRom } from './ti99-memory.ts';

/** The TMS9901's 32 bits repeat up to here, below the peripheral cards'.
 *  UNVERIFIED how far; the console's own programs use only the first 32. */
const PSI_END = 0x200;
/** Where the console reads the tape: P11. */
const TAPE_IN = 27;

export function wireTi99Bus(m: Ti99Machine): void {
  const { cpu, memory, vdp, psg, psi, speech, cassette, disk, activity } = m;
  const { cartridge, grom } = memory;
  const isDiskCru = (bit: number): boolean => (bit & ~7) === DISK_CRU && disk.present;

  const read = (addr: number): number => {
    if (isRom(addr)) return memory.readRomWord(addr);
    if (isPad(addr)) return memory.readPadWord(addr);
    cpu.tStates += TI99_BUS_WAIT;
    if (isCartridge(addr)) return cartridge.readWord(addr);
    if (isExpansion(addr)) return memory.readExpansionWord(addr);
    if (isCard(addr)) return disk.paged ? disk.readWord(addr) : 0;
    const second = (addr & 2) !== 0;
    switch (addr & 0xFC00) {
      case 0x8800: return (second ? vdp.readStatus() : vdp.readData()) << 8;
      case 0x9000: return speech.read() << 8;
      case 0x9800:
        cpu.tStates += TI99_GROM_WAIT;
        return (second ? grom.readAddressByte() : grom.readData()) << 8;
      default: return 0;
    }
  };

  const write = (addr: number, value: number): void => {
    if (isRom(addr)) return;
    if (isPad(addr)) { memory.writePadWord(addr, value); return; }
    cpu.tStates += TI99_BUS_WAIT;
    if (isCartridge(addr)) { cartridge.writeWord(addr, value); return; }
    if (isExpansion(addr)) { memory.writeExpansionWord(addr, value); return; }
    if (isCard(addr)) {
      if (disk.paged) disk.write(addr, value >> 8);
      return;
    }
    const second = (addr & 2) !== 0;
    const byte = value >> 8;
    switch (addr & 0xFC00) {
      case 0x8400:
        cpu.tStates += TI99_SOUND_WAIT;
        activity.psgWrites++;
        psg.write(byte);
        break;
      case 0x8C00:
        if (second) vdp.writeControl(byte);
        else vdp.writeData(byte);
        break;
      case 0x9400: speech.write(byte); break;
      case 0x9C00:
        cpu.tStates += TI99_GROM_WAIT;
        if (second) grom.writeAddressByte(byte);
        else grom.writeData();
        break;
    }
  };

  // A watchpoint takes byte addresses, and a word access touches two.
  const watching = (): boolean => m.memWatchpoints.length > 0 && m.memWatchHit === null;
  const watch = (addr: number, value: number, dir: 'read' | 'write'): void => {
    m.recordMemWatch(addr, value >> 8, dir);
    if (m.memWatchHit === null) m.recordMemWatch(addr | 1, value & 0xFF, dir);
  };

  cpu.readWord = (addr) => {
    const value = read(addr);
    if (watching()) watch(addr, value, 'read');
    return value;
  };
  cpu.writeWord = (addr, value) => {
    if (watching()) watch(addr, value, 'write');
    write(addr, value);
  };

  cpu.cruIn = (bit) => {
    if (bit >= 3 && bit <= 10) {
      if (m.keyColumn >= FIRST_STICK_COLUMN) activity.joystickReads++;
      else activity.kbdReads++;
    } else if (bit === TAPE_IN) {
      cassette.input(cpu.tStates);
      cassette.reads++;
    }
    const value = bit < PSI_END ? psi.read(bit & 31) : isDiskCru(bit) ? disk.cruIn(bit - DISK_CRU) : 1;
    if (m.portWatchpoints.size > 0) m.recordPortWatch(bit, value, 'in');
    return value;
  };
  cpu.cruOut = (bit, value) => {
    if (m.portWatchpoints.size > 0) m.recordPortWatch(bit, value, 'out');
    if (bit < PSI_END) psi.write(bit & 31, value);
    else if (isDiskCru(bit)) disk.cruOut(bit - DISK_CRU, value);
  };
}

const PORTS: Readonly<Record<number, readonly [data: string, second: string]>> = {
  0x8400: ['sound', 'sound'],
  0x8800: ['VDP data read', 'VDP status'],
  0x8C00: ['VDP data write', 'VDP control'],
  0x9000: ['speech read', 'speech read'],
  0x9400: ['speech write', 'speech write'],
  0x9800: ['GROM data read', 'GROM address read'],
  0x9C00: ['GROM data write', 'GROM address write'],
};

const DISK_PORTS = ['status', 'track read', 'sector read', 'data read', 'command', 'track write', 'sector write', 'data write'];

/** What the trace calls a hardware address. */
export function ti99IoLabel(addr: number): string {
  if ((addr & 0xFFF0) === 0x5FF0) return `disk ${DISK_PORTS[(addr >> 1) & 7]}`;
  return PORTS[addr & 0xFC00]?.[(addr >> 1) & 1] ?? '';
}

/** What the console connects to each TMS9901 bit. Sources differ on whether the
 *  tape is read on bit 26 or 27; the console ROM's own routine reads 27. */
const CRU: Readonly<Record<number, string>> = {
  0: '9901 mode', 1: 'peripheral interrupt', 2: 'VDP interrupt',
  3: 'key row 0', 4: 'key row 1', 5: 'key row 2', 6: 'key row 3',
  7: 'key row 4 / ALPHA LOCK', 8: 'key row 5', 9: 'key row 6', 10: 'key row 7',
  18: 'key column bit 0', 19: 'key column bit 1', 20: 'key column bit 2', 21: 'ALPHA LOCK select',
  22: 'cassette 1 motor', 23: 'cassette 2 motor', 24: 'audio gate', 25: 'cassette output', 27: 'cassette input',
  [DISK_CRU]: 'disk ROM / head load', [DISK_CRU + 1]: 'disk motor', [DISK_CRU + 2]: 'disk waits', [DISK_CRU + 3]: 'disk head',
  [DISK_CRU + 4]: 'DSK1', [DISK_CRU + 5]: 'DSK2', [DISK_CRU + 6]: 'DSK3', [DISK_CRU + 7]: 'disk side',
};

export function ti99CruLabel(bit: number): string { return CRU[bit] ?? ''; }
