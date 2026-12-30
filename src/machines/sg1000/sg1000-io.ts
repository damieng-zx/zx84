/**
 * SG-1000 and SC-3000 port decode, and the CPU's memory hooks.
 *
 * SC-3000: each chip answers whenever one address line is low, whatever the
 * others say (MacDonald), so one access can reach several:
 *
 *   A7 low   SN76489AN, write only              (7F)
 *   A6 low   VDP, A0 = data or control          (BE, BF)
 *   A5 low   8255, A1-A0 = port A, B, C, control (DC-DF)
 *
 * Where a read reaches the VDP and the 8255 together, the 8255's byte is the one
 * seen, slightly corrupted on the real machine. The 8255's control port always
 * reads FF. A read that reaches nothing returns the byte left on the data bus.
 *
 * With all three high none of them answers, which is where the SF-7000 has its
 * ports (sf7000.ts) and the Survivors cartridges their latch (cartridge.ts).
 *
 * SG-1000: a decoder on A7 and A6 gives each device a quarter of the space:
 *
 *   40-7F    SN76489AN, write only
 *   80-BF    VDP, A0 = data or control
 *   C0-FF    the joysticks, A0 = the low or the high eight lines
 */

import { SG_PSG_WAITS } from './constants.ts';
import { isSc3000 } from './models.ts';
import type { Sg1000Machine } from './sg1000-machine.ts';

/** Port B with nothing plugged in: /CONT, the printer's FAULT and BUSY read 1. */
const PORT_B_IDLE = 0x70;

/** Install the CPU's memory hooks. Neither machine has contention or waits. */
export function installSg1000MemoryHooks(m: Sg1000Machine): void {
  const memory = m.memory;
  const cpu = m.cpu;

  cpu.read8 = (addr: number): number => {
    addr &= 0xFFFF;
    const val = memory.readByte(addr);
    if (m.memWatchpoints.length > 0 && m.memWatchHit === null) m.recordMemWatch(addr, val, 'read');
    return val;
  };

  cpu.write8 = (addr: number, val: number): void => {
    addr &= 0xFFFF;
    memory.writeByte(addr, val);
    if (m.memWatchpoints.length > 0 && m.memWatchHit === null) m.recordMemWatch(addr, val & 0xFF, 'write');
  };

  cpu._contendAccurate = () => {};
  cpu.contend = () => {};
}

/** Wire the CPU's port-in/out to the model's devices. */
export function wireSg1000PortIO(m: Sg1000Machine): void {
  const cpu = m.cpu;
  const vdp = m.vdp;
  const read = isSc3000(m.model) ? readSc3000 : readSg1000;
  const write = isSc3000(m.model) ? writeSc3000 : writeSg1000;

  cpu.portOut = (port: number, val: number): void => {
    port &= 0xFFFF;
    val &= 0xFF;
    if (m.portWatchpoints.size > 0) m.recordPortWatch(port, val, 'out');
    write(port & 0xFF, val);
  };

  cpu.portIn = (port: number): number => {
    port &= 0xFFFF;
    const val = read(port & 0xFF);
    if (m.portWatchpoints.size > 0) m.recordPortWatch(port, val, 'in');
    return val;
  };

  function writePsg(val: number): void {
    m.psg.write(val);
    m.activity.psgWrites++;
    // The chip's READY line holds the CPU while it takes the byte.
    cpu.tStates += SG_PSG_WAITS;
  }

  function writeVdp(low: number, val: number): void {
    if ((low & 1) === 0) vdp.writeData(val);
    else vdp.writeControl(val);
  }

  function readVdp(low: number): number {
    return (low & 1) === 0 ? vdp.readData() : vdp.readStatus();
  }

  // ── SG-1000 ──────────────────────────────────────────────────────────────

  function writeSg1000(low: number, val: number): void {
    switch (low & 0xC0) {
      case 0x40: writePsg(val); break;
      case 0x80: writeVdp(low, val); break;
    }
    if (low >= 0xE0) m.memory.writeCartridgePort(val, false);
  }

  function readSg1000(low: number): number {
    switch (low & 0xC0) {
      case 0x80: return readVdp(low);
      case 0xC0: {
        m.activity.joyReads++;
        const lines = m.keyboard.readJoysticks();
        return (low & 1) === 0 ? lines & 0xFF : 0xF0 | (lines >> 8);
      }
    }
    return 0xFF;
  }

  // ── SC-3000 ──────────────────────────────────────────────────────────────

  function writeSc3000(low: number, val: number): void {
    if ((low & 0x20) === 0) m.ppi.write(low & 3, val);
    if ((low & 0x40) === 0) writeVdp(low, val);
    if ((low & 0x80) === 0) writePsg(val);
    if (low >= 0xE0) {
      if (m.sf7000.fitted) m.sf7000.write(low, val);
      else m.memory.writeCartridgePort(val, true);
    }
  }

  function readSc3000(low: number): number {
    const video = (low & 0x40) === 0 ? readVdp(low) : -1;
    if ((low & 0x20) === 0) return readPpi(low & 3);
    if (video >= 0) return video;
    const disk = low >= 0xE0 && m.sf7000.fitted ? m.sf7000.read(low) : -1;
    return disk >= 0 ? disk : busByte(low);
  }

  function readPpi(reg: number): number {
    const row = m.keyboardRow;
    switch (reg) {
      case 0:
        if (row === 7) m.activity.joyReads++; else m.activity.kbdReads++;
        m.cassette.keyboardScanned();
        m.ppi.portAInput = m.keyboard.readRow(row) & 0xFF;
        return m.ppi.read(0);
      case 1:
        m.ppi.portBInput = PORT_B_IDLE | (m.keyboard.readRow(row) >> 8) | (m.cassette.read(cpu.tStates) << 7);
        return m.ppi.read(1);
      case 2: return m.ppi.read(2);
      default: return 0xFF;
    }
  }

  /** The last byte the CPU fetched. IN A,(n) reads its operand last; an IN by
   *  register is a two-byte opcode, and the refresh cycle after it leaves the
   *  byte at I:R behind. */
  function busByte(low: number): number {
    const pc = cpu.pc;
    if (m.memory.readByte((pc - 2) & 0xFFFF) === 0xDB && m.memory.readByte((pc - 1) & 0xFFFF) === low) return low;
    return m.memory.readByte(cpu.refreshAddress);
  }
}
