/**
 * Osborne 1 bus wiring: the chips at 2000-3FFF, the bank ports and the CPU's
 * memory hooks (sheets 3 and 8 of the schematic).
 *
 * The chips are memory-mapped and only decoded in ROM mode. A11 and one of
 * A8-A10 pick a device, so one address can pick several; every one picked takes
 * a write, and on a read their outputs meet on the bus, where a 0 wins.
 *
 *   A11 = 0   A8   disk controller (2100-2103)
 *             A9   keyboard, a row for each of A0-A7 (2201-2280)
 *             A10  SCREEN-PAC, not fitted
 *   A11 = 1   A8   IEEE-488 PIA (2900-2903)
 *             A9   ACIA (2A00-2A01)
 *             A10  video PIA (2C00-2C03)
 *
 * Every OUT sets a bank flip-flop picked by A1-A0; the data is ignored:
 *
 *   0  ROM mode      1  RAM mode      2  BIT 9 on      3  BIT 9 off
 *
 * No device answers an IN, which reads FF.
 *
 * Wait states (waits.ts) are added to `tStates` when an access starts, which is
 * when the core calls `read8` and `write8`. A read does not say whether it is an
 * opcode fetch, but the core adds `m1WaitStates` after one and after nothing
 * else, so the difference between the two waits goes there.
 */

import { OSB_IO_BASE, OSB_IO_END } from './constants.ts';
import type { OsborneIoSpace } from './memory.ts';
import type { OsborneMachine } from './osborne-machine.ts';
import { FETCH_WAITS, IO_WAITS, RAM_WAITS } from './waits.ts';

export function createOsborneIoSpace(m: OsborneMachine): OsborneIoSpace {
  return {
    read(addr: number): number {
      let v = 0xFF;
      if ((addr & 0x800) === 0) {
        if (addr & 0x100) {
          m.activity.fdcAccesses++;
          switch (addr & 3) {
            case 0: v &= m.fdc.readStatus(); break;
            case 1: v &= m.fdc.trackReg; break;
            case 2: v &= m.fdc.sectorReg; break;
            default: v &= m.fdc.readData();
          }
        }
        if (addr & 0x200) { m.activity.keyboardReads++; v &= m.keyboard.read(addr & 0xFF); }
      } else {
        if (addr & 0x100) v &= m.ieeePia.read(addr & 3);
        if (addr & 0x200) v &= m.acia.read(addr & 1);
        if (addr & 0x400) v &= m.videoPia.read(addr & 3);
      }
      return v;
    },

    peek(addr: number): number {
      let v = 0xFF;
      if ((addr & 0x800) === 0) {
        if (addr & 0x100) {
          const fdc = m.fdc.debugState();
          v &= [fdc.status, fdc.track, fdc.sector, fdc.data][addr & 3];
        }
        if (addr & 0x200) v &= m.keyboard.read(addr & 0xFF);
      } else {
        if (addr & 0x100) v &= m.ieeePia.peek(addr & 3);
        // The ACIA has no side-effect-free read, so it is left out.
        if (addr & 0x400) v &= m.videoPia.peek(addr & 3);
      }
      return v;
    },

    write(addr: number, val: number): void {
      if ((addr & 0x800) === 0) {
        if (addr & 0x100) {
          m.activity.fdcAccesses++;
          switch (addr & 3) {
            case 0: m.fdc.writeCommand(val); break;
            case 1: m.fdc.writeTrack(val); break;
            case 2: m.fdc.writeSectorReg(val); break;
            default: m.fdc.writeData(val);
          }
        }
        return;
      }
      if (addr & 0x100) m.ieeePia.write(addr & 3, val);
      if (addr & 0x200) {
        m.acia.write(addr & 1, val);
        if ((addr & 1) === 0) m.setSerialRate();
      }
      if (addr & 0x400) m.videoPia.write(addr & 3, val);
    },
  };
}

/** Install the CPU's memory hooks and its bank ports. */
export function wireOsborneBus(m: OsborneMachine): void {
  const { memory, cpu } = m;

  cpu.read8 = (addr: number): number => {
    addr &= 0xFFFF;
    const phase = cpu.tStates & 3;
    if (!memory.romMode || addr >= OSB_IO_END) {
      const wait = RAM_WAITS[phase];
      cpu.tStates += wait;
      cpu.m1WaitStates = FETCH_WAITS[phase] - wait;
    } else {
      if (addr >= OSB_IO_BASE) cpu.tStates += IO_WAITS[phase];
      cpu.m1WaitStates = 0;
    }
    const val = memory.readByte(addr);
    if (m.memWatchpoints.length > 0 && m.memWatchHit === null) m.recordMemWatch(addr, val, 'read');
    return val;
  };
  cpu.write8 = (addr: number, val: number): void => {
    addr &= 0xFFFF;
    if (!memory.romMode || addr >= OSB_IO_END) cpu.tStates += RAM_WAITS[cpu.tStates & 3];
    else if (addr >= OSB_IO_BASE) cpu.tStates += IO_WAITS[cpu.tStates & 3];
    memory.writeByte(addr, val);
    if (m.memWatchpoints.length > 0 && m.memWatchHit === null) m.recordMemWatch(addr, val & 0xFF, 'write');
  };
  cpu._contendAccurate = () => {};
  cpu.contend = () => {};

  cpu.portOutHandler = (port: number, val: number): void => {
    if (m.portWatchpoints.size > 0) m.recordPortWatch(port & 0xFFFF, val & 0xFF, 'out');
    switch (port & 3) {
      case 0: memory.romMode = true; break;
      case 1: memory.romMode = false; break;
      case 2: memory.bit9 = true; break;
      default: memory.bit9 = false;
    }
  };
  cpu.portInHandler = (port: number): number => {
    if (m.portWatchpoints.size > 0) m.recordPortWatch(port & 0xFFFF, 0xFF, 'in');
    return 0xFF;
  };
}
