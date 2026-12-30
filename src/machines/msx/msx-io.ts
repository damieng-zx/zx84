/**
 * MSX port I/O dispatch + memory hooks.
 *
 * The MSX analogue of `src/io-ports.ts` / `einstein/einstein-io.ts`. On-board
 * devices decode on the low byte of the port:
 *
 *   0x98/0x99  TMS9929A VDP   (0x98 VRAM data, 0x99 control/status)
 *   0xA0/0xA1  AY-3-8910 PSG  (0xA0 address latch, 0xA1 data write)
 *   0xA2       AY-3-8910 PSG  data read
 *   0xA8–0xAB  Intel 8255 PPI (A8 port A = slot select, A9 port B = keyboard
 *              columns, AA port C = keyboard row + LEDs, AB control)
 *
 * An MSX2 adds:
 *
 *   0x9A/0x9B  V9938 palette and indirect-register ports (write only)
 *   0xB4/0xB5  RP-5C01 clock   (B4 register number, B5 data)
 *   0xFC–0xFF  RAM mapper      (the 16KB segment pages 0–3 show)
 *
 * The keyboard is scanned through the 8255 (port C low nibble selects the row,
 * port B reads its columns) — not through the AY as on the Einstein/CPC.
 */

import { V9938 } from '@/cores/v9938.ts';
import type { MsxMachine } from '@/machines/msx/msx-machine.ts';
import type { MsxMemory } from '@/machines/msx/msx-memory.ts';
import type { MsxKeyboard } from '@/machines/msx/msx-keyboard.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/**
 * MsxPpi — the Intel 8255 as wired on the MSX.
 *
 * Port A (output) is the primary-slot select register, fed straight to the
 * memory pager. Port C (output) carries the keyboard row select in its low
 * nibble; the high nibble drives the cassette motor/output, the CAPS LED and
 * the key click (bit 7 — fed to the sound output, see keyClick).
 * Port B (input) returns the selected keyboard row's columns. The control port
 * does standard 8255 mode-set / bit-set-reset (BSR) on port C.
 */
export class MsxPpi {
  private portA = 0;
  private portC = 0;

  constructor(
    private readonly memory: MsxMemory,
    private readonly keyboard: MsxKeyboard,
  ) {}

  /** Port A write (0xA8): primary-slot select. */
  writeA(val: number): void {
    this.portA = val & 0xFF;
    this.memory.setPrimarySlots(this.portA);
  }

  /** Port A read: mode-0 output latch reads back. */
  readA(): number { return this.portA; }

  /** Port B read (0xA9): the selected keyboard row's columns (active-low). */
  readB(): number { return this.keyboard.readColumns(); }

  /** Port C write (0xAA): low nibble = keyboard row; high nibble = LEDs/motor. */
  writeC(val: number): void {
    this.portC = val & 0xFF;
    this.keyboard.selectRow(this.portC & 0x0F);
  }

  /** Port C read: output latch reads back. */
  readC(): number { return this.portC; }

  /** Port C bit 7: the key-click output, summed into the sound output as a
   *  1-bit level (the BIOS toggles it on each key press). */
  get keyClick(): number { return this.portC >> 7; }

  /** Control port write (0xAB): mode-set (bit7=1) or bit-set-reset on port C. */
  writeControl(val: number): void {
    val &= 0xFF;
    if (val & 0x80) {
      // Mode-set: the MSX always uses the same port directions, so there is
      // nothing to reconfigure — but on the 8255 any mode write clears every
      // output latch (Intel 8255A datasheet), so slots and row go to 0.
      this.portA = 0;
      this.portC = 0;
      this.memory.setPrimarySlots(0);
      this.keyboard.selectRow(0);
    } else {
      // BSR: bit3–1 select a port-C bit, bit0 sets (1) or resets (0) it.
      const bit = (val >> 1) & 7;
      if (val & 1) this.portC |= (1 << bit);
      else this.portC &= ~(1 << bit) & 0xFF;
      this.keyboard.selectRow(this.portC & 0x0F);
    }
  }

  reset(): void {
    this.portA = 0;
    this.portC = 0;
    this.memory.setPrimarySlots(0);
    this.keyboard.selectRow(0);
  }

  /** The port A and C output latches (slot select; keyboard row, cassette
   *  motor/out, CAPS LED, key click). */
  saveState(w: StateWriter): void {
    w.u8(this.portA);
    w.u8(this.portC);
  }

  /** Restore the latches. The memory's slot register is restored with the
   *  memory itself, so it is not written again here. */
  loadState(r: StateReader): void {
    this.portA = r.u8();
    this.portC = r.u8();
    this.keyboard.selectRow(this.portC & 0x0F);
  }
}

/** Install CPU memory read/write hooks (no contention on the MSX). */
export function installMsxMemoryHooks(m: MsxMachine): void {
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

/** Wire CPU port-in/out to the VDP, PSG and PPI, and the MSX2's extra parts. */
export function wireMsxPortIO(m: MsxMachine): void {
  const cpu = m.cpu;
  const ay = m.ay;
  const vdp = m.vdp;
  const ppi = m.ppi;
  const joy = m.joystick;
  const memory = m.memory;
  const v9938 = vdp instanceof V9938 ? vdp : null;
  const clock = m.clock;

  /** PSG register 14 = I/O port A: the selected joystick's directions/triggers. */
  const AY_PORT_A = 14;
  /** PSG register 15 = I/O port B: bit 6 selects the joystick port to read. */
  const AY_PORT_B = 15;

  cpu.portOut = (port: number, val: number): void => {
    port &= 0xFFFF;
    val &= 0xFF;
    if (m.portWatchpoints.size > 0) m.recordPortWatch(port, val, 'out');
    switch (port & 0xFF) {
      case 0x98: vdp.writeData(val); break;
      case 0x99: vdp.writeControl(val); break;
      case 0x9A: v9938?.writePalette(val); break;
      case 0x9B: v9938?.writeRegister(val); break;
      case 0xA0: ay.selectRegister(val); break;
      case 0xA1:
        ay.writeRegister(ay.selectedReg, val);
        if (ay.selectedReg < 14) m.activity.ayWrites++;
        // PSG port B (reg 15) bit 6 selects which joystick port reg 14 reads.
        else if (ay.selectedReg === AY_PORT_B) {
          joy.setSelect(val);
          m.kanaLed = (val & 0x80) === 0;
        }
        break;
      case 0xA8: ppi.writeA(val); break;
      // Port C bit 4 is the cassette motor relay: bring the tape up to now
      // before it changes.
      case 0xAA: m.syncTape(); ppi.writeC(val); break;
      case 0xAB: m.syncTape(); ppi.writeControl(val); break;
      // 0xA9 (port B) is input-only.
      case 0xB4: clock?.select(val); break;
      case 0xB5: clock?.write(val); break;
      case 0xFC: case 0xFD: case 0xFE: case 0xFF: memory.setMapper(port & 3, val); break;
    }
  };

  cpu.portIn = (port: number): number => {
    port &= 0xFFFF;
    const val = dispatchIn(port);
    if (m.portWatchpoints.size > 0) m.recordPortWatch(port, val, 'in');
    return val;
  };

  function dispatchIn(port: number): number {
    switch (port & 0xFF) {
      case 0x98: return vdp.readData();
      case 0x99: return vdp.readStatus();
      case 0xA2:
        // PSG port A (reg 14): the joystick in bits 0-5, the cassette input
        // (CASRD) in bit 7.
        return ay.selectedReg === AY_PORT_A
          ? (joy.read() & 0x7F) | (m.cassetteInput() << 7)
          : ay.readRegister(ay.selectedReg);
      case 0xA8: return ppi.readA();
      case 0xA9: m.activity.kbdReads++; return ppi.readB();
      case 0xAA: return ppi.readC();
      case 0xB5: return clock ? clock.read() : 0xFF;
      case 0xFC: case 0xFD: case 0xFE: case 0xFF: return memory.getMapper(port & 3);
      default: return 0xFF;
    }
  }
}
