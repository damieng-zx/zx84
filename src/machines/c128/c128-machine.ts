/**
 * Commodore 128 motherboard, C128 mode (PAL or NTSC).
 *
 * Two CPUs share the bus and only one runs at a time: the Z80 starts the
 * machine and runs the BIOS in the system ROM, which sets up the MMU and hands
 * over to the 8502 (an 8502 at 1 MHz here: a 6502 with the same on-chip port
 * as the 6510) by setting the MMU mode register's bit 0; the 8502 then starts
 * as if it had been reset. The rest is the 64's board with a bigger memory
 * map: a VIC-IIe (the 64's VIC-II with two extra registers), the SID, two 6526
 * CIAs (CIA 1 scans the keyboard, with three more lines than the 64's), and
 * the VDC (the 80-column chip, drawn by `vdc-display.ts`). The one canvas shows
 * either video chip: see `showing80`. See `memory.ts` for the map and `mmu.ts`
 * for the registers that move it.
 *
 * The frame loop is the 64's: it runs line by line, stopping at the cycles
 * where the VIC-II does its per-line work, with the CPU held off the bus for
 * the cycles the VIC-II takes. The 8502's cycle counter is the master clock;
 * while the Z80 runs, its T-states (two to a phi2 cycle) advance it.
 */

import { Z80 } from '@/cores/z80.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import { m6502ReturnAddress, z80ReturnAddress, type BeamInfo } from '@/debug/beam-log.ts';
import { baseCycles, instructionLength, isReadModifyWrite } from '@/debug/m6502/bus-cycles.ts';
import { M6502Trace } from '@/debug/m6502/trace.ts';
import { Z80Trace } from '@/debug/z80/trace.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  AuxRomRequest, BorderMode, Machine, MachineDescriptor, SettingsView,
} from '@/machines/machine.ts';
import { parseCrt, type C64Cartridge } from '@/machines/shared/cbm/cartridge.ts';
import type { CbmDriveModel } from '@/machines/shared/cbm/drive/drive-unit.ts';
import { C64_BASIC, type CbmBasicLayout } from '@/machines/shared/cbm/program-start.ts';
import { VicIIMachineBase } from '@/machines/shared/cbm/vic-ii-machine.ts';
import type { C64Program } from '@/media/tape/t64.ts';
import type { C64OcrResult } from '@/ocr/c64.ts';
import { C128_ROM_CHIP_SIZES, type C128Model } from './models.ts';
import { C128Trace } from './trace.ts';
import { busByte, layOut } from './fast-clock.ts';
import { C128Memory } from './memory.ts';
import { C128FunctionRom } from './function-rom.ts';
import { C128Keyboard } from './keyboard.ts';
import { Vdc, VDC_RAM_16K, VDC_RAM_64K } from './vdc.ts';
import { vdcScreenText } from './screen-text.ts';
import {
  renderVdc, vdcGeometry, VDC_FRAME_HEIGHT, VDC_FRAME_WIDTH, VDC_PIXEL_ASPECT_X, VDC_PALETTE,
} from './vdc-display.ts';
import { vdcOcrGrid } from './vdc-ocr.ts';
import { C128_CHARGEN_128_OFFSET, C128_SCREEN_WIDTH } from './constants.ts';
import { c128Descriptor } from './descriptor.ts';
import { c128Chips } from './chip-dump.ts';
import { createC128Services, type C128Services } from './services/index.ts';

/** The Z80 runs at two T-states to the 8502's phi2 cycle. */
const Z80_TSTATES_PER_CYCLE = 2;
/** What the 8502's reset sequence costs once it has been handed the bus. */
const CPU_RESET_CYCLES = 7;

/** Which of the two video chips the one canvas shows: the 40/80 DISPLAY key's
 *  choice (`auto`), or one of them whatever the key says. */
export type C128DisplayMode = 'auto' | '40' | '80';

/** What goes on the expansion port: a 64 cartridge (the 64's boards; the BIOS
 *  starts the machine in C64 mode for it) or a 128 function ROM (the MMU maps it
 *  as the external function ROM). */
export type C128CartridgeItem = C64Cartridge | C128FunctionRom;

/** Frames the C= key is held for a start in C64 mode (the BIOS reads it at once). */
const C64_KEY_HOLD_FRAMES = 30;

/** BASIC 7.0 (C128 mode), program text at $1C01 in RAM block 0. C64 mode has
 *  the 64's own BASIC V2. */
const C128_BASIC: CbmBasicLayout = {
  txttab: 0x2D, vartab: 0x2F, arytab: 0x31, strend: 0x33, keyBuf: 0x034A, keyCount: 0xD0, starts: [0x1C01],
};

export class C128Machine extends VicIIMachineBase<C128Memory, C128Keyboard, C128CartridgeItem> implements Machine {
  readonly kind = 'c128' as const;
  readonly model: C128Model = 'c128';
  readonly services: C128Services;

  readonly z80 = new Z80();
  readonly vdc = new Vdc();
  /** The character ROM's 128-mode glyph set (the VDC's font comes from it), for reading text off the VDC by shape. */
  private readonly vdcGlyphs = this.memory.chargen.subarray(C128_CHARGEN_128_OFFSET, C128_CHARGEN_128_OFFSET + 0x1000);
  private readonly vdcPixels32 = new Uint32Array(VDC_FRAME_WIDTH * VDC_FRAME_HEIGHT);
  private readonly vdcPixels = new Uint8Array(this.vdcPixels32.buffer);
  private displayMode: C128DisplayMode = 'auto';
  /** Which chip's frame the canvas was last told about. */
  private announced80 = false;
  private borderMode: BorderMode = 2;
  /** Frames left of C= held for a start in C64 mode. */
  private c64KeyFrames = 0;

  /** VIC-IIe registers $D02F (the keyboard lines it selects, bits 0-2) and
   *  $D030 (bit 0 is the 2 MHz mode). */
  private kbdLines = 0x07;
  private vicClockReg = 0;
  get keyboardLinesSelected(): number { return this.kbdLines; }
  get vicClockRegister(): number { return this.vicClockReg; }

  /**
   * The 8502 runs at 2 MHz while $D030 bit 0 is set, in C64 mode as in C128
   * mode (the register is the VIC-IIe's). The master clock stays the 1 MHz one
   * the chips keep time by, so an instruction costs half the cycles it takes,
   * except for the five refresh cycles of a line and the accesses to the I/O
   * page, which run at 1 MHz (fast-clock.ts). A half cycle left over is
   * carried to the next instruction. The VIC-IIe runs on and never holds the
   * CPU, but reads the CPU's data bus instead of memory (`VicII.fast`).
   */
  get fast2MHz(): boolean { return (this.vicClockReg & 1) !== 0; }
  /** Whether the instruction in progress runs fast, and the half cycle carried
   *  from the last one. */
  private fastNow = false;
  /** The 1-based cycles of the instruction in progress that touch the I/O page. */
  private readonly fastIoCycles: number[] = [];
  /** The last byte the 8502 read or wrote: what its data bus carried. */
  private lastBus = 0xFF;
  private fastCarry = 0;
  /** The T-state left over from the Z80's last instruction (half a master cycle). */
  private z80Half = 0;

  /** Which CPU is running now; the MMU's mode register says which should be. */
  private running8502 = false;
  /** The 8502 has run since power-on: a later hand-over resumes it rather than resetting it. */
  private cpu8502Started = false;
  private irqLine = false;

  constructor(display: IScreenRenderer | null = null, ntsc = false) {
    super(display, ntsc, new C128Memory(), new C128Keyboard());

    this.cpu.onInterrupt = (vector) => this.noteInterrupt(this.cpu.pc, vector === 0xFFFA);
    // The Z80's interrupts (it has the IRQ only) go in the same log.
    this.z80.onInterrupt = (handler, nmi) => this.noteInterrupt(handler, nmi);
    this.cpu.read = (addr) => {
      const value = this.memory.readByte(addr);
      this.lastBus = value;
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, value, 'read');
      return value;
    };
    this.cpu.write = (addr, val) => {
      this.lastBus = val & 0xFF;
      this.memory.writeByte(addr, val);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, val & 0xFF, 'write');
    };
    this.z80.read8 = (addr) => {
      const value = this.memory.z80Read(addr);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, value, 'read');
      return value;
    };
    this.z80.write8 = (addr, val) => {
      this.memory.z80Write(addr, val);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, val & 0xFF, 'write');
    };
    // The Z80's port is the $Dxxx I/O address the MMU maps (its 16-bit port address).
    this.z80.portInHandler = (port) => {
      const value = this.memory.z80In(port);
      if (this.portWatchpoints.size > 0) this.recordPortWatch(port & 0xFFFF, value, 'in');
      return value;
    };
    this.z80.portOutHandler = (port, val) => {
      this.memory.z80Out(port, val);
      if (this.portWatchpoints.size > 0) this.recordPortWatch(port & 0xFFFF, val & 0xFF, 'out');
    };
    this.wireIo();
    this.iec.driveModels = ['1571'];
    this.iec.attachFastSerial(this.cia1, this.timing.clockHz);
    this.memory.mmu.onFastSerialDir = (out) => { this.iec.fastHostTransmits = out; };
    // CAPS LOCK and the 40/80 key latch: a host key or the on-screen keyboard flips them.
    this.keyboard.isC64Mode = () => this.memory.mmu.c64Mode;
    this.keyboard.onLatchChange = () => {
      this.setCapsLock(this.keyboard.capsLock);
      this.setDisplay80(this.keyboard.display80);
    };
    this.services = createC128Services(this);
  }

  // ── Wiring ───────────────────────────────────────────────────────────────

  /** The cycle a register access of the instruction in progress lands on. */
  protected override accessT(addr: number, write: boolean): number {
    if (!this.running8502) return this.cpu.tStates;
    // As if its cycles were 1 MHz ones, then halved when they are not.
    const t = super.accessT(addr, write);
    return this.fastNow ? this.insnStart + ((t - this.insnStart) >> 1) : t;
  }

  /** The instruction in progress touches the I/O page on this access: note the
   *  cycle (1-based), which the 2 MHz clock stretches. A read-modify-write also
   *  writes the old value back on the cycle after its read. */
  private noteFastIo(addr: number, write: boolean): void {
    if (!this.fastNow || !this.running8502) return;
    const cycle = this.insnOp < 0
      ? 1
      : super.accessT(addr, write) - this.insnStart + 1;
    this.fastIoCycles.push(cycle);
    if (!write && this.insnRmw && !this.extraRead) this.fastIoCycles.push(cycle + 1);
  }

  /** The keyboard has three more lines than the 64's: the ones $D02F selects. */
  protected override rowsFor(columns: number): number { return this.keyboard.rowsForLines(columns, this.kbdLines); }

  private wireIo(): void {
    const { memory, vic, sid, cia1, cia2, keyboard, vdc } = this;
    const mmu = memory.mmu;

    // The 40/80 key is read through the MMU's mode register.
    mmu.displayKeyUp = !keyboard.display80;

    // Where nothing answers a read the CPU gets what the VIC-IIe left on the
    // data bus.
    const openBus = (addr: number): number => vic.phi1(this.accessT(addr, false));
    const ioRead = (addr: number): number => {
      switch ((addr >> 8) & 0x0F) {
        case 0x0: case 0x1: case 0x2: case 0x3: {
          const r = addr & 0x3F;
          if (r === 0x2F) return 0xF8 | this.kbdLines;
          if (r === 0x30) return 0xFC | this.vicClockReg;
          const t = this.accessT(addr, false);
          if (r === 0x1E || r === 0x1F) vic.drawTo(t);
          return vic.read(addr, t);
        }
        case 0x4:
          sid.advanceTo(this.accessT(addr, false));
          return sid.read(addr);
        case 0x5:
          // C64 mode hides the MMU: the way back to 128 mode is a reset.
          if (mmu.c64Mode) return 0xFF;
          mmu.displayKeyUp = !keyboard.display80;
          return mmu.read(addr & 0xFF);
        case 0x6:
          return vdc.read(addr & 1);
        case 0x8: case 0x9: case 0xA: case 0xB:
          return (memory.colorRead(addr) & 0x0F) | (openBus(addr) & 0xF0);
        case 0xC: {
          const t = this.accessT(addr, false);
          cia1.advanceTo(t);
          if ((addr & 0x0F) === 0x0D) this.flagReads++;
          // The fast serial port's bits arrive from the drive as it runs.
          if (this.iec.fitted && ((addr & 0x0F) === 0x0C || (addr & 0x0F) === 0x0D)) this.syncDrives(t);
          return cia1.read(addr);
        }
        case 0xD: {
          const t = this.accessT(addr, false);
          cia2.advanceTo(t);
          if (this.iec.fitted && (addr & 0x0F) === 0) this.syncDrives(t);
          return cia2.read(addr);
        }
        // The expansion port's two I/O areas, where a 64 cartridge keeps its registers.
        case 0xE: return mmu.c64Mode ? (memory.cart ? memory.cart.io1Read(addr, openBus(addr)) : openBus(addr)) : (memory.extRom ? memory.extRom.ioRead(addr) : openBus(addr));
        case 0xF: return mmu.c64Mode ? (memory.cart ? memory.cart.io2Read(addr, openBus(addr)) : openBus(addr)) : (memory.extRom ? memory.extRom.ioRead(addr) : openBus(addr));
        default: return 0xFF;
      }
    };
    // The extra read of an indexed instruction reaches the chips like any
    // other: STA $DD00,X on the interrupt control register reads it, and so
    // clears it, before the write.
    this.cpu.onExtraRead = (addr) => {
      if ((addr >> 12) !== 0xD || !memory.ioIn) return;
      this.extraRead = true;
      this.noteFastIo(addr, false);
      ioRead(addr);
      this.extraRead = false;
    };
    memory.ioRead = (addr) => {
      this.noteFastIo(addr, false);
      const value = ioRead(addr);
      if (this.insnRmw) { this.rmwAddr = addr; this.rmwValue = value; }
      return value;
    };
    memory.ioPeek = (addr) => {
      switch ((addr >> 8) & 0x0F) {
        case 0x0: case 0x1: case 0x2: case 0x3: {
          const r = addr & 0x3F;
          if (r === 0x2F) return 0xF8 | this.kbdLines;
          if (r === 0x30) return 0xFC | this.vicClockReg;
          return vic.peek(addr);
        }
        case 0x4: return sid.peek(addr);
        case 0x5: return mmu.c64Mode ? 0xFF : mmu.read(addr & 0xFF);
        case 0x6: return vdc.peek(addr & 1);
        case 0x8: case 0x9: case 0xA: case 0xB: return memory.colorRead(addr) & 0x0F;
        case 0xC: return cia1.peek(addr);
        case 0xD: return cia2.peek(addr);
        default: return 0xFF;
      }
    };
    const ioWrite = (addr: number, value: number, t: number): void => {
      switch ((addr >> 8) & 0x0F) {
        case 0x0: case 0x1: case 0x2: case 0x3: {
          const r = addr & 0x3F;
          if (r === 0x2F) { this.kbdLines = value & 0x07; break; }
          if (r === 0x30) { this.vicClockReg = value & 0x03; break; }
          vic.write(addr, value, t);
          break;
        }
        case 0x4:
          sid.advanceTo(t);
          sid.write(addr, value);
          this.activity.soundWrites++;
          break;
        case 0x5:
          if (!mmu.c64Mode) mmu.write(addr & 0xFF, value);
          break;
        case 0x6:
          vdc.write(addr & 1, value);
          break;
        case 0x8: case 0x9: case 0xA: case 0xB:
          memory.colorWrite(addr, value);
          break;
        case 0xC: {
          cia1.advanceTo(t);
          // The shift register and its control: the drive's end must be as
          // far on as ours when a byte is sent or the direction changes.
          const fast = this.iec.fitted && ((addr & 0x0F) === 0x0C || (addr & 0x0F) === 0x0E);
          if (fast) this.syncDrives(t);
          cia1.write(addr, value);
          break;
        }
        case 0xD: {
          cia2.advanceTo(t);
          const bus = this.iec.fitted && ((addr & 0x0F) === 0 || (addr & 0x0F) === 2);
          if (bus) { this.iec.syncToWrite(t, this.timing.clockHz); this.iecWrites++; }
          cia2.write(addr, value);
          if (bus) this.iec.update();
          break;
        }
        case 0xE: if (mmu.c64Mode) memory.cart?.io1Write(addr, value); else memory.extRom?.ioWrite(addr, value); break;
        case 0xF: if (mmu.c64Mode) memory.cart?.io2Write(addr, value); else memory.extRom?.ioWrite(addr, value); break;
        default: break;
      }
    };
    memory.ioWrite = (addr, value) => {
      this.noteFastIo(addr, true);
      const t = this.accessT(addr, true);
      // An NMOS read-modify-write writes the byte it read straight back, a
      // cycle before the new one (INC $D019 acknowledges the VIC-II with the
      // first write).
      if (this.running8502 && this.insnRmw && addr === this.rmwAddr) ioWrite(addr, this.rmwValue, t - 1);
      ioWrite(addr, value, t);
    };
  }

  // ── Reset ────────────────────────────────────────────────────────────────

  /**
   * Install the system ROM as the ROM host serves it: the six images end to
   * end (BASIC low, BASIC high, the system ROM, the character ROM, 64 BASIC,
   * 64 KERNAL; see `C128_ROM_CHIP_SIZES`). A shorter image fills the sockets it
   * reaches and leaves the others as they are.
   */
  loadROM(data: Uint8Array): void {
    let at = 0;
    const chips = C128_ROM_CHIP_SIZES.map((size): Uint8Array | null => {
      const chip = at + size <= data.length ? data.subarray(at, at + size) : null;
      at += size;
      return chip;
    });
    this.loadRoms(chips[0], chips[1], chips[2], chips[3], chips[4], chips[5]);
    this.setStatus(`C128 ROMs loaded (${data.length} bytes)`);
  }

  /**
   * Install the system ROMs, one image per socket (a null keeps what is
   * there): BASIC 7.0 low and high, the system ROM and the character ROM, and
   * for C64 mode the 64's BASIC and KERNAL.
   */
  loadRoms(
    basicLo: Uint8Array | null, basicHi: Uint8Array | null,
    kernal: Uint8Array | null, chargen: Uint8Array | null,
    basic64: Uint8Array | null = null, kernal64: Uint8Array | null = null,
  ): void {
    this.memory.loadRoms(basicLo, basicHi, kernal, chargen, basic64, kernal64);
  }

  /** The machine is in C64 mode (the MMU's mode register bit 6). */
  get c64Mode(): boolean { return this.memory.mmu.c64Mode; }

  /** Power on: the Z80 is the CPU, with the MMU cleared, and starts at $0000. */
  protected resetHardware(): void {
    this.memory.reset();
    this.vdc.reset();
    this.kbdLines = 0x07;
    this.vicClockReg = 0;
    this.settleClock();
    this.z80Half = 0;
    this.resetChips();
    this.memory.capsLockDown = this.keyboard.capsLock;
    this.memory.mmu.displayKeyUp = !this.keyboard.display80;
    this.cpu.reset();
    this.z80.powerOn();
    // The cartridge starts over with the clock it keeps time by.
    this.memory.resetCartridge();
    this.c64KeyFrames = 0;
    this.running8502 = false;
    this.cpu8502Started = false;
    this.irqLine = false;
    this.resetShared();
  }

  /** No fast instruction is part-way through. */
  private settleClock(): void {
    this.fastNow = false;
    this.fastIoCycles.length = 0;
    this.fastCarry = 0;
  }

  /** The MMU's mode register handed the bus to the other CPU. Each carries on
   *  where it stopped: CP/M's Z80 code calls the stub at $FFE0, which gives the
   *  bus to the 8502 at the instruction after the one that started the Z80, and
   *  takes it back when the 8502's handler writes the mode register. Only the
   *  first time, out of power-on, the 8502 starts as if it had been reset,
   *  reading its vector from whatever the map shows at the top of memory. */
  private switchCpu(): void {
    const to8502 = this.memory.mmu.cpu8502;
    this.running8502 = to8502;
    if (!to8502 || this.cpu8502Started) return;
    this.cpu8502Started = true;
    const t = this.cpu.tStates;
    this.cpu.reset();
    this.cpu.tStates = t + CPU_RESET_CYCLES;
    this.cpu.setIRQ(this.irqLine);
  }

  // ── Cartridge ────────────────────────────────────────────────────────────

  get cartridge(): C128CartridgeItem | null { return this.memory.cart ?? this.memory.extRom; }

  /** Take whatever is on the port off, and fit `item` (or nothing). */
  setCartridge(item: C128CartridgeItem | null): void {
    const rom = item instanceof C128FunctionRom ? item : null;
    this.memory.extRom = rom;
    this.memory.setCartridge(item instanceof C128FunctionRom ? null : item, () => this.cpu.tStates);
    if (item === null) this.cartridgeFile = '';
  }

  // ── Datasette ────────────────────────────────────────────────────────────

  /** The sense line is an input of the 8502's port, which the map follows. */
  protected override tapeSenseChanged(): void {
    super.tapeSenseChanged();
    this.memory.pinsChanged();
  }

  // ── Frame ────────────────────────────────────────────────────────────────

  /** Whether the canvas is showing the VDC (80 columns) rather than the VIC-IIe.
   *  In C64 mode Auto shows the VIC-II: the 64's software never uses the VDC. */
  get showing80(): boolean {
    return this.displayMode === 'auto' ? this.keyboard.display80 && !this.c64Mode : this.displayMode === '80';
  }

  get pixels(): Uint8Array { return this.showing80 ? this.vdcPixels : this.vicPixels; }
  get frameWidth(): number { return this.showing80 ? VDC_FRAME_WIDTH : C128_SCREEN_WIDTH; }
  get frameHeight(): number { return this.showing80 ? VDC_FRAME_HEIGHT : this.timing.screenHeight; }
  protected override get drawnInMappedColors(): boolean { return !this.showing80; }
  protected override interruptEntryPending(): boolean {
    if (this.running8502) return this.cpu.interruptPending();
    return this.irqLine && this.z80.iff1 && !this.z80.eiDelay;
  }
  protected override stackPointer(): number { return this.running8502 ? this.cpu.sp : this.z80.sp; }
  protected override cpuPc(): number { return this.running8502 ? this.cpu.pc : this.z80.pc; }

  /** Which CPU is running: the 8502 once the BIOS has handed over. */
  get cpuIs8502(): boolean { return this.running8502; }

  protected override lineStarted(line: number): void { this.vdc.setBeam(line / this.timing.linesPerFrame); }

  protected override fieldEnded(): void {
    if (this.c64KeyFrames > 0 && --this.c64KeyFrames === 0) this.keyboard.setKey('cbm', false);
    this.vdc.tickFrame();
    this.drawVdc();
  }

  /** Draw the VDC's frame when the canvas shows it, and tell the canvas when
   *  the chip it shows (so its size and the shape of a pixel) has changed. */
  private drawVdc(): void {
    const is80 = this.showing80;
    if (is80) renderVdc(this.vdc, this.vdcPixels32);
    if (is80 === this.announced80) return;
    this.announced80 = is80;
    this.display?.resize(this.frameWidth, this.frameHeight);
    this.display?.setPixelAspectX(is80 ? VDC_PIXEL_ASPECT_X : 1);
    this.applyViewport();
    this.onScreenChange?.();
  }

  /** Run the CPU in charge to cycle `target`. False when a stop left it part-way. */
  protected runCpuTo(target: number): boolean {
    const cpu = this.cpu;
    const vic = this.vic;
    while (cpu.tStates < target) {
      // Wait out a hold the VIC-II has on the bus.
      const free = vic.stealEnd(cpu.tStates);
      if (free !== cpu.tStates) { cpu.tStates = free; continue; }
      if (this.running8502 !== this.memory.mmu.cpu8502) this.switchCpu();
      if (this.runInstruction(true)) return false;
    }
    return true;
  }

  /** One instruction of the CPU in charge, as the frame loop runs it (chips
   *  clocked, the VIC-IIe's holds taken). `stops` is whether a breakpoint or
   *  beam target at its address stops the run first. True when a stop was
   *  raised, before the instruction (a breakpoint) or after it (a watchpoint). */
  private runInstruction(stops: boolean): boolean {
    const cpu = this.cpu;
    const vic = this.vic;
    if (!this.running8502) {
      const zpc = this.z80.pc;
      if (stops && this.checkStops(zpc)) return true;
      this.beforeInsn(zpc);
      // The Z80's accesses are stamped as they happen; only the 8502's wait for its instruction's end.
      this.deferAccessStamps = false;
      this.stepZ80();
      this.deferAccessStamps = true;
      return this.afterInsn();
    }
    if (stops && this.checkStops(cpu.pc)) return true;
    const fast = this.fast2MHz;
    if (fast !== vic.fast) vic.setFast(fast, cpu.tStates);
    this.fastNow = fast;
    this.fastIoCycles.length = 0;
    const start = cpu.tStates;
    const pc = cpu.pc;
    this.beforeInsn(pc);
    this.insnStart = start;
    this.insnOp = cpu.interruptPending() ? -1 : this.memory.peekByte(pc);
    this.insnRmw = this.insnOp >= 0 && isReadModifyWrite(this.insnOp);
    this.rmwAddr = -1;
    // What is on the data bus while the instruction runs: the VIC-IIe reads it in
    // place of memory. The bytes of the instruction are known before it runs, so
    // a register write part-way through it already finds them; the layout is
    // done again when the I/O accesses are known.
    const op = this.insnOp;
    const fetched = fast && op >= 0 ? [this.memory.peekByte(pc), this.memory.peekByte(pc + 1), this.memory.peekByte(pc + 2)] : null;
    const length = op >= 0 ? instructionLength(op) : 1;
    if (fetched) this.layOutFast(start, baseCycles(op, false), fetched, length);
    cpu.step();
    if (fast) {
      // The cycles of the 2 MHz clock are halves of the master's, stretched by refresh and I/O.
      const end = this.layOutFast(start, cpu.tStates - start, fetched ?? [0xFF, 0xFF, 0xFF], length);
      cpu.tStates = end >> 1;
      this.fastCarry = end & 1;
    }
    cpu.tStates += vic.stretch(start, cpu.tStates);
    this.lastInsnStart = start;
    const stopped = this.afterInsn();
    this.afterStep();
    return stopped;
  }

  /** Put the instruction that began at master cycle `start` on the half-cycle
   *  clock (see fast-clock.ts), feed the VIC-IIe the bytes its bus carried, and
   *  give the half cycle it ends on. */
  private layOutFast(start: number, cycles: number, fetched: ArrayLike<number>, length: number): number {
    const vic = this.vic;
    return layOut(
      2 * start + this.fastCarry, cycles, this.fastIoCycles,
      vic.lineStart, this.timing.cyclesPerLine,
      (i) => busByte(i, length, fetched, this.lastBus),
      (half, byte) => vic.putBus(half, byte),
    );
  }

  /** Execute exactly one instruction of the CPU in charge, the debugger's step:
   *  the Z80 until the BIOS hands over, then the 8502. The VIC-IIe's line
   *  events (bad lines, sprite fetches) are the frame loop's and catch up
   *  when it runs again. */
  stepInstruction(): void {
    if (this.running8502 !== this.memory.mmu.cpu8502) this.switchCpu();
    this.runInstruction(false);
    // A step that hands the machine over leaves the new CPU at its start, to be seen there.
    if (this.running8502 !== this.memory.mmu.cpu8502) this.switchCpu();
  }

  /** One Z80 instruction (or interrupt), its T-states charged to the master clock. */
  private stepZ80(): void {
    const z80 = this.z80;
    const before = z80.tStates;
    if (this.irqLine && z80.iff1 && !z80.eiDelay) z80.interrupt();
    else z80.step();
    // Two T-states to the 1 MHz cycle (the VIC makes the Z80's clock from AEC low); the odd one carries on.
    const dT = z80.tStates - before + this.z80Half;
    this.z80Half = dT % Z80_TSTATES_PER_CYCLE;
    this.cpu.tStates += Math.floor(dT / Z80_TSTATES_PER_CYCLE);
    this.afterStep();
  }

  /** The poll comes half as long before the end of a 2 MHz instruction. */
  protected override missedPoll(at: number): boolean {
    return at > this.insnEnd - (this.fastNow ? this.cpu.pollLead / 2 : this.cpu.pollLead);
  }

  protected override updateInterrupts(): void {
    const { cpu, cia1, cia2, vic } = this;
    this.irqLine = cia1.irq || vic.irq;
    const nmi = cia2.irq || this.keyboard.seenRestore;
    if (this.running8502) {
      cpu.setIRQ(this.irqLine, this.irqLine && !cpu.irqLine
        && this.missedPoll(Math.min(cia1.irq ? cia1.irqAt : Infinity, vic.irq ? vic.irqAt : Infinity)));
      if (nmi && !this.nmiLevel) cpu.nmi(cia2.irq && this.missedPoll(cia2.irqAt));
    }
    // The Z80 has no NMI: the line is not connected to it.
    this.nmiLevel = nmi;
  }

  // ── Input ────────────────────────────────────────────────────────────────

  /** CAPS LOCK went down or up: its port bit follows. */
  setCapsLock(down: boolean): void {
    this.keyboard.capsLock = down;
    this.memory.capsLockDown = down;
    this.memory.pinsChanged();
  }

  /** The 40/80 DISPLAY key went down (80 columns) or up (40). */
  setDisplay80(down: boolean): void {
    this.keyboard.display80 = down;
    this.memory.mmu.displayKeyUp = !down;
    this.drawVdc();
    this.needsDisplay = true;
  }

  /** Show the 40-column chip, the 80-column chip, or whichever the 40/80 key
   *  says (the Display menu). */
  setDisplayMode(mode: C128DisplayMode): void {
    this.displayMode = mode;
    this.drawVdc();
    this.needsDisplay = true;
  }

  // ── Programs (.prg / .t64) ───────────────────────────────────────────────

  protected readonly bootFrames = 260;
  protected get basicLayout(): CbmBasicLayout { return this.c64Mode ? C64_BASIC : C128_BASIC; }
  protected override get programMode(): string { return this.c64Mode ? ' (C64 mode)' : ' (C128 mode)'; }

  /**
   * A BASIC program says which machine it is for by where it starts: $1C01 is
   * BASIC 7.0's (C128 mode), $0801 the 64's, for which the machine starts in C64
   * mode, as it does with C= held. Machine code stays in the mode the machine is
   * in.
   */
  override injectProgram(prog: C64Program, run: boolean): void {
    const want64 = C64_BASIC.starts.includes(prog.start)
      || (!C128_BASIC.starts.includes(prog.start) && this.c64Mode);
    super.injectProgram(prog, run);
    if (!want64) return;
    this.keyboard.setKey('cbm', true);
    this.syncInput();
    this.c64KeyFrames = C64_KEY_HOLD_FRAMES;
  }

  /** BASIC is ready once the 8502 has had the time to finish starting. */
  protected override basicReady(): boolean {
    return this.running8502 && this.framesSinceReset >= this.bootFrames;
  }

  // ── Settings and options ─────────────────────────────────────────────────

  get descriptor(): MachineDescriptor {
    return c128Descriptor(this.model, this.timing.ntsc ? 'us' : 'uk', this.showing80);
  }

  override applySettings(view: SettingsView): void {
    super.applySettings(view);
    const mode = view.get<string>('c128-display', 'auto');
    this.setDisplayMode(mode === '40' || mode === '80' ? mode : 'auto');
  }

  /** The 128's own drive is a 1571. */
  protected override get defaultDrives(): readonly CbmDriveModel[] { return ['1571']; }

  /** The VDC's RAM is sized with the power off, as the drives are fitted. */
  override prepare(view: SettingsView): AuxRomRequest[] {
    this.vdc.setRamBytes(view.get<string>('c128-vdc-ram', '16k') === '64k' ? VDC_RAM_64K : VDC_RAM_16K);
    const chip = view.get<string>('c128-vdc-chip', 'r8');
    this.vdc.version = chip === 'r7a' ? 0 : chip === '8568' ? 2 : 1;
    return super.prepare(view);
  }

  /** Both frames are cropped to the borders their descriptor reports, which is
   *  what the TEXT overlay measures from, so the overlay stays on the
   *  characters whatever the setting. */
  setBorderSize(mode: BorderMode): void {
    this.borderMode = mode;
    this.applyViewport();
  }

  private applyViewport(): void { this.cropBorder(this.borderMode, this.descriptor.screen); }

  // ── Beam / debug ─────────────────────────────────────────────────────────

  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: this.timing.cyclesPerLine,
      linesPerFrame: this.timing.linesPerFrame,
      displayStart: 0,
      note: `line 0 is raster line 0 and cycle 0 of a line is the ${this.timing.ntsc ? '8564' : '8566'}'s cycle 1, where the raster counter moves on and the raster interrupt is raised; bad lines hold the CPU from cycle 11 to 54 and sprite DMA from cycle 54 on. The display window is lines 51-250. The picture is drawn as the beam goes, caught up before every VIC-IIe and CIA 2 write. The 8502 runs at 1 MHz, or at 2 MHz with the VIC-IIe blank, against the same master clock the beam counts in. The Z80 is stepped at two T-states to a cycle; its accesses are stamped when its instruction runs, and its interrupts are not in the interrupt log`,
    };
  }
  protected override interruptedPc(): number {
    return this.running8502
      ? m6502ReturnAddress(this.cpu.sp, a => this.memory.peekByte(a))
      : z80ReturnAddress(this.z80.sp, a => this.memory.z80Read(a));
  }
  /** No opcode is fetched from I/O, where a read has side effects. */
  protected override peekOpcode(addr: number): number {
    return (addr >> 12) === 0xD && this.memory.ioIn ? -1 : this.memory.peekByte(addr);
  }

  /** One trace over both CPUs: the Z80 (the BIOS, in its own address space) and the 8502. */
  protected override tracer = new C128Trace(
    new Z80Trace({
      cpu: this.z80,
      memory: { readByte: a => this.memory.z80Read(a), peekByte: a => this.memory.z80Read(a) },
    }),
    new M6502Trace(this, { io: [[0xD000, 0xDFFF]], ioLabel: c128IoLabel }),
    () => this.running8502,
  );

  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.ram.slice(), filename: `${this.model}-ram-128k.bin` };
  }

  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    switch (value) {
      case 'rom-basic-lo': return { data: this.memory.basicLo, baseAddr: 0x4000 };
      case 'rom-basic-hi': return { data: this.memory.basicHi, baseAddr: 0x8000 };
      case 'rom-system': return { data: this.memory.kernal, baseAddr: 0xC000 };
      case 'rom-chargen': return { data: this.memory.chargen, baseAddr: 0xD000 };
      case 'rom-basic64': return { data: this.memory.basic64, baseAddr: 0xA000 };
      case 'rom-kernal64': return { data: this.memory.kernal64, baseAddr: 0xE000 };
      case 'color-ram': return { data: this.memory.colorBanks[0], baseAddr: 0xD800 };
      case 'vdc-ram': return { data: this.vdc.ram, baseAddr: 0 };
      default: return null;
    }
  }

  /** The custom chips (and the drives), for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return c128Chips(this); }

  /** The text screen the canvas shows, as text: 80 columns from the VDC's
   *  RAM, or 40 from the VIC-IIe's matrix. */
  override ocrScreenForMcp(mode?: string): string {
    return this.showing80 ? vdcScreenText(this.vdc, this.vdcGlyphs) : super.ocrScreenForMcp(mode);
  }

  // ── TEXT overlay ─────────────────────────────────────────────────────────

  /**
   * Styled OCR (text, coloured HTML, match mask) for the chip on screen. The
   * VIC-IIe's grid is read the way the 64's is, against the 4K set the chip is
   * copying from: the 128's own (the second half of the character ROM) in C128
   * mode, the 64's in 64 mode.
   */
  ocrScreenStyled(): C64OcrResult {
    if (this.showing80) return vdcOcrGrid(this.vdc, this.vdcGlyphs);
    const from = this.c64Mode ? 0x0000 : C128_CHARGEN_128_OFFSET;
    return this.vicOcrGrid(this.memory.chargen.subarray(from, from + 0x1000));
  }

  /** The 40-column screen sits where the 64's does; the 80-column one is the
   *  VDC's own grid, which the register-derived geometry places and sizes. */
  override get textField(): { x: number; y: number; width: number; height: number } {
    if (!this.showing80) return super.textField;
    const g = vdcGeometry(this.vdc);
    // The smooth scrolls move the picture (right with the horizontal, up with
    // the vertical), and the grid goes with it.
    return {
      x: g.x0 + g.shiftX, y: g.y0 - g.vScroll,
      width: g.cols * g.cellTotalW, height: g.rows * g.rowTotal,
    };
  }

  /** Paint the overlay's matched cells out of the frame, each in its `paper`. */
  override blankCells(mask: readonly boolean[], paper: readonly number[]): void {
    if (this.showing80) this.blankVdcCells(mask, paper);
    else super.blankCells(mask, paper);
    this.needsDisplay = true;
  }

  private blankVdcCells(mask: readonly boolean[], paper: readonly number[]): void {
    const g = vdcGeometry(this.vdc);
    if (!g.ok) return;
    const field = this.textField;
    const px = this.vdcPixels32;
    for (let row = 0; row < g.rows; row++) {
      const top = field.y + row * g.rowTotal;
      if (top < 0 || top >= VDC_FRAME_HEIGHT) continue;
      for (let col = 0; col < g.cols; col++) {
        const i = row * g.cols + col;
        if (!mask[i]) continue;
        const left = field.x + col * g.cellTotalW;
        const colour = VDC_PALETTE[paper[i] & 0x0F];
        for (let y = 0; y < g.rowShown; y++) {
          const line = top + y;
          if (line < 0 || line >= VDC_FRAME_HEIGHT) continue;
          const base = line * VDC_FRAME_WIDTH;
          for (let x = 0; x < g.cellW; x++) {
            const at = left + x;
            if (at >= 0 && at < VDC_FRAME_WIDTH) px[base + at] = colour;
          }
        }
      }
    }
  }

  // ── Snapshots (.c128state) ───────────────────────────────────────────────

  /** CRC-32s of the six ROMs: BASIC low and high, the system ROM, the character
   *  ROM, 64 BASIC and 64 KERNAL. */
  stateRomCrcs(): number[] {
    const m = this.memory;
    return [m.basicLo, m.basicHi, m.kernal, m.chargen, m.basic64, m.kernal64].map(rom => crc32(rom));
  }

  /** The machine between frames. The tape is not part of it. */
  saveState(w: StateWriter, withMedia: boolean): void {
    this.completeFrame();
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('Z80 ', () => this.z80.saveState(w));
    w.section('MACH', () => {
      this.saveFrameClock(w);
      w.bool(this.nmiLevel); w.bool(this.running8502);
      w.u8(this.kbdLines); w.u8(this.vicClockReg);
      w.bool(this.keyboard.capsLock); w.bool(this.keyboard.display80);
    });
    w.section('TV  ', () => w.bool(this.timing.ntsc));
    w.section('CART', () => {
      const cart = this.memory.cart;
      const rom = this.memory.extRom;
      w.u8(cart ? 1 : rom ? 2 : 0);
      if (cart) { w.bytes(cart.image); cart.saveState(w); }
      else if (rom) rom.saveState(w);
    });
    w.section('MEM ', () => this.memory.saveState(w));
    w.section('VDC ', () => this.vdc.saveState(w));
    this.saveChips(w);
    w.section('SERI', () => {
      this.cia1.saveSerial(w);
      for (const d of this.drives.filter(x => x.hasRom)) {
        const cia = d.fastCia;
        w.bool(cia !== undefined);
        if (cia) cia.saveSerial(w);
      }
    });
    this.iec.saveState(w, withMedia);
  }

  loadState(r: StateReader): void {
    this.cpu.loadState(r.section('CPU '));
    this.z80.loadState(r.section('Z80 '));
    {
      const s = r.section('MACH');
      this.loadFrameClock(s);
      this.nmiLevel = s.bool(); this.running8502 = s.bool(); this.cpu8502Started = true;
      this.kbdLines = s.u8(); this.vicClockReg = s.u8();
      this.keyboard.capsLock = s.bool(); this.keyboard.display80 = s.bool();
    }
    this.checkTv(r.section('TV  ').bool(), 'Commodore 128');
    // States from before cartridges carry no CART section: nothing was fitted.
    {
      const kind = r.peekSection('CART') ? r.section('CART') : null;
      const what = kind ? kind.u8() : 0;
      if (what === 1 && kind) {
        const parsed = parseCrt(kind.bytes());
        if ('error' in parsed) throw new Error(`The snapshot's cartridge: ${parsed.error}`);
        this.setCartridge(parsed.cart);
        parsed.cart.loadState(kind);
      } else if (what === 2 && kind) {
        this.setCartridge(C128FunctionRom.loadState(kind));
      } else if (this.cartridge) {
        this.setCartridge(null);
      }
      if (what !== 0) this.cartridgeFile = '';
    }
    this.memory.loadState(r.section('MEM '));
    this.vdc.loadState(r.section('VDC '));
    this.loadChips(r);
    const serial = r.section('SERI');
    this.cia1.loadSerial(serial);
    const withMedia = this.iec.loadState(r);
    for (const d of this.drives.filter(x => x.hasRom)) {
      if (serial.bool()) {
        const cia = d.fastCia;
        if (cia) cia.loadSerial(serial);
      }
    }
    this.iec.fastHostTransmits = this.memory.mmu.fastSerialOut;
    this.memory.capsLockDown = this.keyboard.capsLock;
    this.memory.mmu.displayKeyUp = !this.keyboard.display80;
    this.settleClock();
    this.followVicBank();
    this.irqLine = false;
    this.c64KeyFrames = 0;
    this.settleLoaded(withMedia);
    this.drawVdc();
  }
}

/** Trace labels for the I/O page. */
function c128IoLabel(addr: number): string {
  switch ((addr >> 8) & 0x0F) {
    case 0x0: case 0x1: case 0x2: case 0x3: return 'VIC';
    case 0x4: return 'SID';
    case 0x5: return 'MMU';
    case 0x6: return 'VDC';
    case 0x8: case 0x9: case 0xA: case 0xB: return 'COLOR';
    case 0xC: return 'CIA1';
    case 0xD: return 'CIA2';
    default: return 'IO';
  }
}
