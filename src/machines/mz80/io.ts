/**
 * MZ-80K bus wiring. The machine decodes no I/O ports at all: IN reads the
 * undriven bus and OUT goes nowhere. Everything is in the memory map
 * (memory.ts, board.ts), and the CPU is never made to wait for video RAM.
 */

import type { Mz80Machine } from './mz80-machine.ts';
import { MZ80_IO_BASE, MZ80_IO_END } from './constants.ts';

/** Install the CPU memory read/write hooks. */
export function installMz80MemoryHooks(m: Mz80Machine): void {
  const { memory, cpu } = m;

  cpu.read8 = (addr: number): number => {
    addr &= 0xFFFF;
    if (addr >= MZ80_IO_BASE && addr < MZ80_IO_END) {
      m.syncBoard();
      if (addr === MZ80_IO_BASE + 1) m.activity.keyboardReads++;
    }
    const val = memory.readByte(addr);
    if (m.memWatchpoints.length > 0 && m.memWatchHit === null) m.recordMemWatch(addr, val, 'read');
    return val;
  };

  cpu.write8 = (addr: number, val: number): void => {
    addr &= 0xFFFF;
    if (addr >= MZ80_IO_BASE && addr < MZ80_IO_END) m.syncBoard();
    memory.writeByte(addr, val);
    if (m.memWatchpoints.length > 0 && m.memWatchHit === null) m.recordMemWatch(addr, val & 0xFF, 'write');
  };

  cpu._contendAccurate = () => {};
  cpu.contend = () => {};
}

/** Wire CPU port I/O: nothing answers, but port watchpoints still see it. */
export function wireMz80PortIO(m: Mz80Machine): void {
  m.cpu.portOutHandler = (port: number, val: number): void => {
    if (m.portWatchpoints.size > 0) m.recordPortWatch(port & 0xFFFF, val & 0xFF, 'out');
  };
  m.cpu.portInHandler = (port: number): number => {
    if (m.portWatchpoints.size > 0) m.recordPortWatch(port & 0xFFFF, 0xFF, 'in');
    return 0xFF;
  };
}
