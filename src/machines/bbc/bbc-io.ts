/**
 * BBC Micro memory-mapped IO ("sheila") decode.
 *
 * Wires the System/User 6522 VIAs, the 6845 CRTC, the Video ULA, the ROM-select
 * latch and the IC32 addressable latch (driven by the System VIA's port B). The
 * machine installs `readBbcIo`/`writeBbcIo` on its memory bus.
 *
 * Address map (from the MOS Memory Mapped IO chapter):
 *   0xFE00/0xFE01  CRTC address/data
 *   0xFE08-0xFE0F  ACIA 6850 status/data (A0 selects; mirrored)
 *   0xFE10-0xFE1F  serial ULA
 *   0xFE20/0xFE21  Video ULA control / palette
 *   0xFE30-0xFE3F  ROM select latch (write-only; the low nibble is the bank).
 *                  On the B+ A2 splits the block: 0xFE30 (A2 low) is the ROM
 *                  select latch, whose bit 7 pages in the 12K paged RAM, and
 *                  0xFE34 (A2 high) the shadow mode latch (bit 7)
 *   0xFE40-0xFE5F  System VIA
 *   0xFE60-0xFE7F  User VIA (not on the Model A)
 *   0xFE80-0xFE9F  floppy controller (8271 or WD1770, whichever is fitted)
 *   0xFEA0-0xFEBF  Econet
 *   0xFEC0-0xFEDF  uPD7002 ADC
 *   0xFEE0-0xFEFF  Tube ULA, when a second processor is fitted; its eight
 *                  registers repeat. A Master has two, picked by ACCCON's ITU
 *                  bit: one inside it (1) and one on the connector (0)
 * Everything else in 0xFC00-0xFEFF floats high (0xFF).
 *
 * The Master 128 lays part of it out differently (`readMasterIo`):
 *   0xFE18-0xFE1F  uPD7002 ADC
 *   0xFE20-0xFE23  Video ULA
 *   0xFE24-0xFE27  drive-control latch
 *   0xFE28-0xFE2F  WD1770
 *   0xFE30-0xFE33  ROMSEL, and 0xFE34-0xFE37 ACCCON: both can be read back
 *   0xFE80-0xFEDF  nothing but Econet, when it is fitted
 * and has its clock chip on the System VIA (see peripherals/master-clock.ts).
 *
 * The Master Compact is a Master 128 without the ACIA, the serial ULA, the ADC
 * and the clock: those addresses float. In place of the last two it has an EEPROM
 * on System VIA PB4 and PB5 (peripherals/compact-eeprom.ts) and a digital
 * joystick on User VIA PB0-PB4.
 *
 * The Model A does not fit the User VIA or the ADC: those windows float too.
 * The machine holds the CPU for an access to a 1 MHz device (see bus-timing.ts)
 * before it gets here.
 */

import type { BbcMachine } from './bbc-machine.ts';
import { ACCCON_ITU } from './bbc-memory.ts';
import type { TubeBoard } from './second-processor/tube-board.ts';
import { EEPROM_SCL, EEPROM_SDA } from './peripherals/compact-eeprom.ts';

/** The floppy window. The B+ decodes all of 0xFE80-0xFE9F for it, and of the
 *  address only A0-A2, so its eight registers repeat (Service Manual 5.5.1). */
function floppyRegister(m: BbcMachine, a: number): number {
  if (a < 0xFE80 || a > (m.memory.plus ? 0xFE9F : 0xFE87)) return -1;
  return 0xFE80 | (a & 7);
}

/** Decode the System VIA port B write into the IC32 74LS259 addressable latch.
 *  Bits 0-2 select the latch output, bit 3 is the data. */
export function writeIc32(m: BbcMachine, value: number, ddr: number): void {
  const v = value & ddr & 0x0F;
  const latch = v & 7;
  const data = (v >> 3) & 1;
  switch (latch) {
    case 0: {
      // /WE of the SN76489 (active low). The MOS puts the byte on the slow
      // data bus (System VIA port A) first, then pulses this line low: the
      // chip latches whatever port A is driving on the falling edge.
      const enable = data === 0;
      if (enable && !m.ic32.soundEnabled) writeSound(m, slowBusValue(m));
      m.ic32.soundEnabled = enable;
      break;
    }
    // The Master's clock chip (on the others, the speech processor).
    case 1: m.clock?.setRead(data === 1); break;
    case 2: m.clock?.setDataStrobe(data === 1, slowBusValue(m)); break;
    case 3: m.ic32.keyboardScan = data === 1; break;
    case 4: m.ic32.c0 = data; break;
    case 5: m.ic32.c1 = data; break;
    case 6: m.ic32.capsLock = data === 0; break;
    case 7: m.ic32.shiftLock = data === 0; break;
  }
}

/** The byte System VIA port A drives onto the slow data bus (undriven bits
 *  are pulled high). */
function slowBusValue(m: BbcMachine): number {
  return (m.sysVia.ora & m.sysVia.ddra) | (~m.sysVia.ddra & 0xFF);
}

function writeSound(m: BbcMachine, value: number): void {
  m.psg.write(value);
  m.activity.psgWrites++;
}

/** System VIA port A bit 7 as seen by the keyboard interrogate routine: high
 *  (1) when the selected key is pressed, low (0) when up. */
export function keyboardPortAInput(m: BbcMachine): number {
  const sel = m.sysVia.ora & 0x7F;
  const drive = sel & 0x0F;
  const sense = (sel >> 4) & 0x07;
  const pressed = m.keyboard.isDown(drive, sense);
  return pressed ? 0x80 : 0x00;
}

/** The second processor at 0xFEE0, or null when none is fitted there. Only a Master can
 *  have ACCCON's ITU bit set, or a second processor inside it. */
function tubeBoard(m: BbcMachine): TubeBoard | null {
  const board = m.secondProcessor;
  if (board === null || board.internal !== ((m.memory.acccon & ACCCON_ITU) !== 0)) return null;
  return board;
}

export function readBbcIo(m: BbcMachine, addr: number): number {
  const a = addr & 0xFFFF;
  switch (a & 0xFFF0) {
    case 0xFE00: return (a & 8) ? m.acia.read(a & 1) : m.crtc.readStatus();
    case 0xFE40:
    case 0xFE50: {
      const reg = a & 0x0F;
      m.sysVia.portAInput = keyboardPortAInput(m);
      // Port A (with handshake or without) asks for the key it has selected
      // while the hardware's own scan is off and PA7 is an input.
      if ((reg === 1 || reg === 15) && !m.ic32.keyboardScan && (m.sysVia.ddra & 0x80) === 0) {
        m.keyboard.reads++;
      }
      return m.sysVia.read(reg);
    }
    case 0xFE60:
    case 0xFE70:
      return m.hasUserPort ? m.userVia.read(a & 0x0F) : 0xFF;
    default: break;
  }
  if ((a & 0xFFF0) === 0xFE10) return 0x00;      // serial ULA (write-only)
  if (a >= 0xFEC0 && a <= 0xFEDF) return m.hasUserPort ? m.adc.read(a & 3) : 0xFF;   // uPD7002 ADC
  // Video ULA: A0 selects control (0) / palette (1); the whole 0xFE20-0xFE2F
  // block aliases to those two registers (Acorn DFS 1.20 probes 0xFE29).
  if ((a & 0xFFF0) === 0xFE20) return (a & 1) ? m.videoPaletteRegister : m.videoUlaControl;
  if (a === 0xFE30 && !m.memory.plus) return m.memory.romsel;
  // The floppy window hosts either controller (8271: FE80-FE84; WD1770: FE80
  // + FE84-FE87); each claims its own registers and floats the rest high.
  const floppy = floppyRegister(m, a);
  if (floppy >= 0) return m.disc ? m.disc.read(floppy) : 0xFF;
  // With no Tube ULA the MOS's presence test ($DB3D) reads 0xFEE0 and requires
  // bit 0 clear, so a no-Tube bus reads 0x00 rather than 0xFF.
  if (a >= 0xFEE0) return tubeBoard(m)?.hostRead(a & 7, m.busCycle(a, false)) ?? 0x00;
  return 0xFF;                                   // unclaimed bus
}

/** The Master's decode: what differs from the Model B's, then the rest of it. */
export function readMasterIo(m: BbcMachine, addr: number): number {
  const a = addr & 0xFFFF;
  if (a < 0xFE18 || (a >= 0xFE40 && a < 0xFE80) || a >= 0xFEE0) {
    // The clock chip takes the slow bus over while it is being read.
    const driven = m.clock !== null && (a & 0xFFE0) === 0xFE40 ? m.clock.driven : -1;
    if (driven < 0) return readBbcIo(m, addr);
    m.sysVia.portAInput = driven;
    return m.sysVia.read(a & 0x0F);
  }
  if (a >= 0xFE80) return 0xFF;
  switch (a & 0xFFFC) {
    case 0xFE18: case 0xFE1C: return m.adc.read(a & 3);
    case 0xFE20: return readBbcIo(m, addr);
    case 0xFE24: case 0xFE28: case 0xFE2C: return m.fdc1770.read(a);
    case 0xFE30: return m.memory.romselByte;
    case 0xFE34: return m.memory.acccon;
    default: return 0xFF;                        // Econet's interrupt enable
  }
}

export function writeMasterIo(m: BbcMachine, addr: number, val: number): void {
  const a = addr & 0xFFFF;
  if (a < 0xFE18 || (a >= 0xFE40 && a < 0xFE80) || a >= 0xFEE0) { writeBbcIo(m, addr, val); return; }
  switch (a & 0xFFFC) {
    case 0xFE18: case 0xFE1C: m.adc.write(a & 3, val, m.cpu.tStates); return;
    case 0xFE20: writeBbcIo(m, addr, val); return;
    case 0xFE24: case 0xFE28: case 0xFE2C: m.fdc1770.write(a, val); return;
    case 0xFE30:
      m.memory.pagedRamOn = (val & 0x80) !== 0;
      m.memory.romsel = val & 0x0F;
      return;
    case 0xFE34: m.memory.setAcccon(val); return;
    default:                                     // Econet: ignored
  }
}

/** What the Compact leaves out: the ACIA (its RS232 is an option), the serial ULA
 *  that worked the cassette, and the ADC. */
function compactUnfitted(a: number): boolean { return a >= 0xFE08 && a < 0xFE20; }

export function readCompactIo(m: BbcMachine, addr: number): number {
  return compactUnfitted(addr & 0xFFFF) ? 0xFF : readMasterIo(m, addr);
}

export function writeCompactIo(m: BbcMachine, addr: number, val: number): void {
  const a = addr & 0xFFFF;
  if (compactUnfitted(a)) return;
  writeMasterIo(m, a, val);
  // The I2C bus can be worked by the port's data or by its direction.
  const reg = a & 0x0F;
  if ((a & 0xFFE0) === 0xFE40 && (reg === 0 || reg === 2)) driveEeprom(m);
}

/** Put System VIA port B's two I2C lines on the bus, and the bus back on its
 *  pins. A line the VIA is not driving is pulled up. */
function driveEeprom(m: BbcMachine): void {
  const { eeprom, sysVia } = m;
  if (eeprom === null) return;
  const low = ~sysVia.orb & sysVia.ddrb;
  const sda = (low & EEPROM_SDA) === 0;
  eeprom.setLines((low & EEPROM_SCL) === 0, sda);
  sysVia.portBInput = sda && eeprom.sdaOut ? 0xFF : 0xFF & ~EEPROM_SDA;
}

export function writeBbcIo(m: BbcMachine, addr: number, val: number): void {
  const a = addr & 0xFFFF;
  const v = val & 0xFF;
  switch (a & 0xFFF0) {
    case 0xFE00:
      if (a & 8) {
        m.acia.write(a & 1, v);
        if ((a & 1) === 0) m.updateAciaClock();    // ÷1/÷16/÷64 may have changed
      } else if ((a & 1) === 0) m.crtc.selectRegister(v);
      else m.crtc.writeRegister(v);
      return;
    case 0xFE20:
      // Video ULA block: A0 selects control (0) / palette (1); 0xFE20-0xFE2F
      // all alias to the two registers.
      if ((a & 1) === 0) {
        m.videoUlaControl = v;
      } else {
        m.videoPaletteRegister = v;
        // Bottom four bits are the physical colour EOR 7. The logical-colour
        // field depends on the mode's colour count, which follows the chars-per-
        // line bits and the clock: high clock gives 2/4/16 colours for 80/40/20
        // columns; low clock gives 2 colours except 20-column (4 colours).
        const physical = (v & 0x0F) ^ 7;
        const cpl = (m.videoUlaControl >> 2) & 3;   // 3=80, 2=40, 1=20 cols
        const highClock = (m.videoUlaControl & 0x10) !== 0;
        const colours = highClock ? (cpl === 3 ? 2 : cpl === 2 ? 4 : 16)
          : (cpl === 1 ? 4 : 2);
        let logical: number;
        if (colours === 2) logical = (v >> 7) & 1;
        else if (colours === 4) logical = (((v >> 7) & 1) << 1) | ((v >> 5) & 1);
        else logical = (v >> 4) & 0x0F;
        m.palette[logical & 0x0F] = physical;
      }
      return;
    case 0xFE40:
    case 0xFE50:
      m.sysVia.write(a & 0x0F, v);
      return;
    case 0xFE60:
    case 0xFE70:
      if (m.hasUserPort) m.userVia.write(a & 0x0F, v);
      return;
    case 0xFE30:
      if (m.memory.plus) {
        if ((a & 4) !== 0) { m.memory.setShadow((v & 0x80) !== 0); return; }
        m.memory.pagedRamOn = (v & 0x80) !== 0;
      }
      m.memory.selectRom(v);                       // the whole 16-byte block latches it
      return;
    default: break;
  }
  if ((a & 0xFFF0) === 0xFE10) { m.writeSerialUla(v); return; }
  const floppy = floppyRegister(m, a);
  if (floppy >= 0) { m.disc?.write(floppy, v); return; }
  if (a >= 0xFEC0 && a <= 0xFEDF) { if (m.hasUserPort) m.adc.write(a & 3, v, m.cpu.tStates); return; }
  if (a >= 0xFEE0) tubeBoard(m)?.hostWrite(a & 7, v, m.busCycle(a, true));
  // Econet: ignored
}

/** Install the IO hooks and wire the VIA port callbacks. Idempotent. */
export function wireBbcIo(m: BbcMachine): void {
  if (m.eeprom !== null) {
    m.memory.ioRead = (addr) => readCompactIo(m, addr);
    m.memory.ioWrite = (addr, val) => writeCompactIo(m, addr, val);
  } else if (m.memory.master) {
    m.memory.ioRead = (addr) => readMasterIo(m, addr);
    m.memory.ioWrite = (addr, val) => writeMasterIo(m, addr, val);
  } else {
    m.memory.ioRead = (addr) => readBbcIo(m, addr);
    m.memory.ioWrite = (addr, val) => writeBbcIo(m, addr, val);
  }

  // System VIA port A is the slow bus: sound bytes reach the SN76489 when
  // IC32 latch 0 strobes its /WE (see writeIc32). In keyboard mode (DDRA bit 7 clear)
  // writing port A selects a matrix cell, and the keyboard asserts CA2 when
  // that cell is pressed — this is what the MOS's manual scan tests.
  m.sysVia.onPortAWrite = (value, ddr) => {
    // With /WE already held low the chip follows the bus as it changes.
    if (m.ic32.soundEnabled) writeSound(m, (value & ddr) | (~ddr & 0xFF));
    if ((ddr & 0x80) === 0) {
      m.sysVia.setCA2(m.keyboard.anyInColumn(value & 0x0F));
    }
  };
  // Port B drives the addressable latch (DDRB low nibble only) and, on the
  // Master, the clock chip's enable and address strobe.
  m.sysVia.onPortBWrite = (value, ddr) => {
    writeIc32(m, value, ddr);
    if (m.clock !== null) {
      const lines = value & ddr;
      m.clock.setSelect((lines & 0x40) !== 0, (lines & 0x80) !== 0, slowBusValue(m));
    }
  };

  // The ADC's /EOC pin is System VIA CB1: it goes high as a conversion starts
  // and low when it ends, the falling edge the MOS's ADC interrupt waits for.
  m.adc.onEoc = (level) => m.sysVia.setCB1(level);

  // Nothing is attached to the printer port (User VIA port A), so its pins read
  // high; the machine sets port B's from the mouse and the Compact's joystick.
  m.userVia.portAInput = 0xFF;
  m.userVia.portBInput = 0xFF;
}
