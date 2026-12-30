/**
 * The Apple III's I/O page ($C000-$C0FF) and its two VIAs ($FFD0-$FFEF).
 *
 * Nearly everything in the I/O page is a switch thrown by the address alone,
 * by a read or a write. An address with nothing to say reads $FF.
 */

import type { Apple3Io } from './apple3-memory.ts';
import type { Apple3Machine } from './apple3-machine.ts';

const OPEN = 0xFF;
const bit7 = (on: boolean): number => (on ? 0xFF : 0x7F);

export function createApple3Io(m: Apple3Machine): Apple3Io {
  /** Throw whatever switch is at `addr`; the byte a read of it gives. */
  const access = (addr: number, write: boolean): number => {
    const low = addr & 0xFF;
    switch (low >> 4) {
      case 0x0:
        if (write) return OPEN;
        if (low >= 8) return m.keyboard.readModifiers();
        m.activity.kbdReads++;
        return m.keyboard.readData();
      case 0x1: m.keyboard.clearStrobe(); return OPEN;
      case 0x3: m.toggleSpeaker(); return OPEN;
      case 0x4: if (low < 0x4E) m.beep(); return OPEN;
      case 0x5:
        if (low < 0x58) m.video.setSwitch((low >> 1) & 3, (low & 1) !== 0);
        else m.joysticks.access(low & 7, m.accessTick(addr, write));
        return OPEN;
      case 0x6: return peek(addr);
      case 0x7:
        // The clock chip's address lines are the zero-page register's.
        m.syncClock();
        return m.clock.read(m.memory.zeroPage);
      case 0xD:
        if (low < 0xD8) m.disk.selectSwitch(low & 7, write);
        else if (low < 0xDA) m.video.smoothScroll = (low & 1) !== 0;
        else if (low < 0xDC) m.video.download = (low & 1) !== 0;
        return OPEN;
      case 0xE:
        // The stepper's first three phases are the smooth scroll as well.
        if (low < 0xE6) {
          const bit = 1 << ((low >> 1) & 3);
          m.video.scroll = low & 1 ? m.video.scroll | bit : m.video.scroll & ~bit;
        }
        return write ? OPEN : m.disk.read(low);
      case 0xF:
        m.acia.tick(m.cpu.tStates);
        return write ? OPEN : m.acia.read(low);
      default: return OPEN;
    }
  };

  const peek = (addr: number): number => {
    const low = addr & 0xFF;
    switch (low >> 4) {
      case 0x0: return low >= 8 ? m.keyboard.readModifiers() : m.keyboard.readData();
      case 0x6:
        switch (low & 7) {
          case 0: return bit7(m.joysticks.button(0, 0));
          case 1: return bit7(m.joysticks.button(1, 0));
          case 2: return bit7(m.joysticks.button(0, 1));
          case 3: return bit7(m.joysticks.button(1, 1));
          // Slot 2's and slot 1's interrupt lines, which nothing pulls down.
          case 6: return bit7(m.joysticks.timing(m.accessTick(addr, false)));
          default: return OPEN;
        }
      case 0x7: return m.clock.peek(m.memory.zeroPage);
      case 0xF: return m.acia.peek(low);
      default: return OPEN;
    }
  };

  return {
    read: (addr) => access(addr, false),
    write(addr, value) {
      const low = addr & 0xFF;
      if (low >= 0x70 && low < 0x80) {
        m.syncClock();
        m.clock.write(m.memory.zeroPage, value);
        return;
      }
      access(addr, true);
      if (low >= 0xF0) m.acia.write(low, value);
      else if (low >= 0xE0) m.disk.write(low, value);
    },
    peek,
    readVia: (addr) => (addr < 0xFFE0 ? m.dVia : m.eVia).read(addr),
    writeVia(addr, value) {
      (addr < 0xFFE0 ? m.dVia : m.eVia).write(addr, value);
      const reg = addr & 0x0F;
      // The two ports and their directions are what the memory map is made of.
      if (reg < 4 || reg === 15) m.portsChanged();
    },
    peekVia: (addr) => (addr < 0xFFE0 ? m.dVia : m.eVia).peek(addr),
  };
}

const IO_NAMES: Readonly<Record<number, string>> = {
  0x00: 'keyboard', 0x08: 'modifiers', 0x10: 'keyboard strobe', 0x20: 'slot ROM off', 0x30: 'speaker', 0x40: 'beep',
  0x50: 'VM0 off', 0x51: 'VM0 on', 0x52: 'VM1 off', 0x53: 'VM1 on', 0x54: 'page 1', 0x55: 'page 2',
  0x56: 'text', 0x57: 'graphics', 0x5C: 'charge converter', 0x5D: 'time converter', 0x66: 'converter', 0x70: 'clock chip',
  0xD8: 'smooth scroll off', 0xD9: 'smooth scroll on', 0xDA: 'font download off', 0xDB: 'font download on',
  0xE8: 'motor off', 0xE9: 'motor on', 0xEA: 'internal drive', 0xEB: 'external drives', 0xEC: 'disk data',
  0xF0: 'serial data', 0xF1: 'serial status', 0xF2: 'serial command', 0xF3: 'serial control',
};

export function apple3IoLabel(addr: number): string {
  if ((addr & 0xFF00) === 0xC000) return IO_NAMES[addr & 0xFF] ?? '';
  if (addr >= 0xFFD0 && addr < 0xFFE0) {
    return addr === 0xFFD0 ? 'zero page' : addr === 0xFFDF ? 'environment' : `VIA D register ${addr & 15}`;
  }
  if (addr >= 0xFFE0 && addr < 0xFFF0) return addr === 0xFFEF ? 'bank' : `VIA E register ${addr & 15}`;
  return '';
}
