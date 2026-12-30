/**
 * Colecovision port I/O dispatch + memory hooks.
 *
 * The Colecovision analogue of `einstein/einstein-io.ts`. Devices decode on
 * the top three bits of the low port byte, so each owns a 32-port range:
 *
 *   0x50–0x53  Super Game Module, when fitted: AY register (0x50), AY data
 *              (0x51 write, 0x52 read), RAM switch (0x53)
 *   0x7F       write  Super Game Module, when fitted: BIOS switch
 *   0x80–0x9F  write  controllers → keypad mode
 *   0xA0–0xBF  r/w    TMS99x8 VDP — even = VRAM data, odd = control/status
 *                     (the BIOS and all games use 0xBE/0xBF)
 *   0xC0–0xDF  write  controllers → joystick mode
 *   0xE0–0xFF  write  SN76489AN PSG
 *              read   controllers — A1 clear = player 1 (0xFC),
 *                     A1 set = player 2 (0xFF)
 *
 * Everything else floats (reads 0xFF).
 */

import {
  CV_PSG_WAITS, SGM_AY_DATA, SGM_AY_READ, SGM_AY_REGISTER, SGM_BIOS_SWITCH, SGM_RAM_SWITCH,
} from '@/machines/colecovision/constants.ts';
import type { ColecovisionMachine } from '@/machines/colecovision/colecovision-machine.ts';

/** Install CPU memory read/write hooks (no contention; the one wait per opcode
 *  fetch is the CPU's own `m1WaitStates`). */
export function installColecovisionMemoryHooks(m: ColecovisionMachine): void {
  const memory = m.memory;
  const cpu = m.cpu;

  cpu.read8 = (addr: number): number => {
    addr &= 0xFFFF;
    const val = memory.cpuRead(addr);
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

/** Wire CPU port-in/out to the VDP, PSG and controllers. */
export function wireColecovisionPortIO(m: ColecovisionMachine): void {
  const cpu = m.cpu;
  const psg = m.psg;
  const vdp = m.vdp;
  const pads = m.controllers;
  const memory = m.memory;

  cpu.portOut = (port: number, val: number): void => {
    port &= 0xFFFF;
    val &= 0xFF;
    if (m.portWatchpoints.size > 0) m.recordPortWatch(port, val, 'out');
    const low = port & 0xFF;
    switch (low & 0xE0) {
      case 0x80:
        pads.setMode(false);
        break;
      case 0xA0:
        if ((low & 1) === 0) vdp.writeData(val);
        else vdp.writeControl(val);
        break;
      case 0xC0:
        pads.setMode(true);
        break;
      case 0xE0:
        psg.write(val);
        m.activity.psgWrites++;
        // The chip's READY line holds the CPU while it takes the byte.
        cpu.tStates += CV_PSG_WAITS;
        break;
      default:
        if (memory.expansion === 'sgm') superGameOut(low, val);
    }
  };

  function superGameOut(low: number, val: number): void {
    switch (low) {
      case SGM_AY_REGISTER: m.ay.selectRegister(val); break;
      case SGM_AY_DATA:
        m.ay.writeRegister(m.ay.selectedReg, val);
        m.activity.psgWrites++;
        break;
      case SGM_RAM_SWITCH: memory.writeRamSwitch(val); break;
      case SGM_BIOS_SWITCH: memory.writeBiosSwitch(val); break;
    }
  }

  cpu.portIn = (port: number): number => {
    port &= 0xFFFF;
    const val = dispatchIn(port & 0xFF);
    if (m.portWatchpoints.size > 0) m.recordPortWatch(port, val, 'in');
    return val;
  };

  function dispatchIn(low: number): number {
    switch (low & 0xE0) {
      case 0xA0:
        return (low & 1) === 0 ? vdp.readData() : vdp.readStatus();
      case 0xE0:
        m.activity.joyReads++;
        return pads.cpuRead((low >> 1) & 1);
    }
    if (low === SGM_AY_READ && memory.expansion === 'sgm') return m.ay.readRegister(m.ay.selectedReg);
    return 0xFF;
  }
}
