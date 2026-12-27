/**
 * Amstrad NC100 port decode.
 *
 * The gate array decodes A7-A4 only, so each block answers across its sixteen
 * ports; within a block the low bits pick a register where there is more than
 * one (paging and beeper use A1-A0, the keyboard and clock A3-A0, the UART A0).
 * Only the low byte of the port address is looked at.
 */

import {
  PORT_BEEPER, PORT_CARD_STATUS, PORT_CARD_WAIT, PORT_CONTROL, PORT_DISPLAY, PORT_IRQ_MASK,
  PORT_IRQ_STATUS, PORT_KEYBOARD, PORT_PAGE, PORT_PARALLEL, PORT_POWER, PORT_RTC, PORT_UART,
} from './constants.ts';
import { NC100_KEY_ROWS } from './nc100-keyboard.ts';
import type { Nc100Machine } from './nc100-machine.ts';

/** Wire the machine's port handlers onto its CPU. Hot path: direct closures. */
export function wireNc100PortIO(m: Nc100Machine): void {
  m.cpu.portInHandler = (port: number): number => {
    const value = nc100PortIn(m, port & 0xff);
    if (m.portWatchpoints.size > 0) m.recordPortWatch(port & 0xffff, value, 'in');
    return value;
  };
  m.cpu.portOutHandler = (port: number, value: number): void => {
    if (m.portWatchpoints.size > 0) m.recordPortWatch(port & 0xffff, value & 0xff, 'out');
    nc100PortOut(m, port & 0xff, value & 0xff);
  };
}

/** The read decode, without the debugger's watch. */
export function nc100PortIn(m: Nc100Machine, port: number): number {
  switch (port & 0xf0) {
    case PORT_PAGE:
      return m.memory.readPort(port & 3);

    case PORT_IRQ_STATUS:
      return m.asic.readStatus();

    case PORT_CARD_STATUS:
      return m.asic.cardStatus(m.memory.card !== null, m.memory.cardWriteProtected);

    case PORT_KEYBOARD: {
      const row = port & 0x0f;
      if (row >= NC100_KEY_ROWS) return 0xff;
      m.activity.kbdReads++;
      const keys = m.keyboard.read(row);
      // The last byte of a scan acknowledges its interrupt.
      if (row === NC100_KEY_ROWS - 1) {
        m.asic.acknowledgeKeyScan();
        m.keyboard.matrixRead();
      }
      return keys;
    }

    case PORT_UART:
      m.uart.tick(m.cpu.tStates);
      return (port & 1) === 0 ? m.uart.readData() : m.uart.readStatus();

    case PORT_RTC:
      // The clock drives the low four bits of the bus only.
      return 0xf0 | m.rtc.read(port & 0x0f);

    default:
      return 0xff;
  }
}

/** The write decode, without the debugger's watch. */
export function nc100PortOut(m: Nc100Machine, port: number, v: number): void {
  switch (port & 0xf0) {
    case PORT_DISPLAY:
      m.asic.displayPort = v;
      return;

    case PORT_PAGE:
      m.memory.setPort(port & 3, v);
      return;

    case PORT_CARD_WAIT:
      m.asic.cardWait = v;
      return;

    case PORT_CONTROL:
      m.asic.writeControl(v);
      return;

    case PORT_PARALLEL:
      m.asic.parallelData = v;
      return;

    case PORT_BEEPER:
      m.asic.beeper.write(port & 3, v);
      m.activity.beeps++;
      return;

    case PORT_IRQ_MASK:
      m.asic.irqMask = v;
      return;

    case PORT_POWER:
      m.asic.writePower(v);
      return;

    case PORT_IRQ_STATUS:
      m.asic.writeStatus(v);
      return;

    case PORT_UART:
      m.uart.tick(m.cpu.tStates);
      if ((port & 1) === 0) m.uart.writeData(v);
      else m.uart.writeControl(v);
      return;

    case PORT_RTC:
      m.rtc.write(port & 0x0f, v);
      return;

    default:
      // Unclaimed on this bus.
  }
}
