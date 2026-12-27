/**
 * Commodore 64 motherboard (PAL).
 *
 * A 6510 (a 6502 with an I/O port at $00/$01) at 985 kHz, 64K of RAM, the
 * BASIC, KERNAL and character ROMs, the PLA that banks them (see
 * `memory.ts`), the 6569 VIC-II (`src/cores/vic-ii.ts`), the 6581 SID, and two 6526
 * CIAs: CIA 1 scans the keyboard and joysticks, reads the cassette (its FLAG
 * input) and interrupts the CPU on IRQ; CIA 2 picks the VIC-II's bank, talks
 * to the serial bus and interrupts on NMI, wired-OR with the RESTORE key.
 *
 * The frame loop runs line by line, stopping at the cycles where the VIC-II
 * does its per-line work (`EV_*` in cores/vic-ii.ts). Before each instruction the
 * CPU waits out any cycles the VIC-II holds the bus for (bad lines, sprite
 * DMA); an instruction overtaken by a hold part-way is stretched by it.
 * Register accesses to the VIC-II, SID and CIAs are made at the cycle of the
 * instruction they fall on (`accessTime`), so timers read and the picture
 * changes where the beam is.
 *
 * The Datasette: the port's bit 5 drives the motor (low = on), bit 4 senses
 * PLAY and bit 3 is the write line. A mounted tape counts as PLAY pressed;
 * the motor moves it. Its read line's falling edges set CIA 1's FLAG.
 */

import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import type { BeamInfo } from '@/debug/beam-log.ts';
import { isReadModifyWrite } from '@/debug/m6502/bus-cycles.ts';
import { M6502Trace } from '@/debug/m6502/trace.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { BorderMode, Machine, MachineDescriptor, MachineKind } from '@/machines/machine.ts';
import { C64_BASIC } from '@/machines/shared/cbm/program-start.ts';
import { splitBasicKernalChars } from '@/machines/shared/cbm/system-rom.ts';
import { VicIIMachineBase } from '@/machines/shared/cbm/vic-ii-machine.ts';
import type { C64OcrResult } from '@/ocr/c64.ts';
import type { C64Model } from './models.ts';
import { C64Memory } from './memory.ts';
import { C64Keyboard } from './keyboard.ts';
import { c64Descriptor } from './descriptor.ts';
import { c64Chips } from './chip-dump.ts';
import { parseCrt, type C64Cartridge } from './cartridge.ts';
import { createC64Services, type C64Services } from './services/index.ts';
import { C64_BORDER_LEFT, C64_SCREEN_WIDTH } from './constants.ts';

/** The KERNAL's wait for a key in BASIC's direct mode (901227-02 and -03):
 *  reaching it means the machine has finished starting and is at READY. */
const KERNAL_KEY_WAIT_START = 0xE5CD;
const KERNAL_KEY_WAIT_END = 0xE5D5;

export class C64Machine extends VicIIMachineBase<C64Memory, C64Keyboard, C64Cartridge> implements Machine {
  readonly kind: MachineKind = 'c64';
  readonly services: C64Services;
  readonly pixels: Uint8Array;
  protected readonly basicLayout = C64_BASIC;
  protected readonly bootFrames = 200;

  constructor(readonly model: C64Model, display: IScreenRenderer | null = null, ntsc = false) {
    super(display, ntsc, new C64Memory(), new C64Keyboard());
    this.pixels = this.vicPixels;

    this.cpu.onInterrupt = (vector) => this.noteInterrupt(this.cpu.pc, vector === 0xFFFA);
    this.cpu.read = (addr) => {
      const value = this.memory.readByte(addr);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, value, 'read');
      return value;
    };
    this.cpu.write = (addr, val) => {
      this.memory.writeByte(addr, val);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, val & 0xFF, 'write');
    };
    this.wireIo();
    this.services = createC64Services(this);
  }

  // ── Wiring ───────────────────────────────────────────────────────────────

  private wireIo(): void {
    const { memory, vic, sid, cia1, cia2 } = this;

    // Where nothing answers a read (the expansion port's I/O areas, the high
    // half of colour RAM) the CPU gets what the VIC-II left on the data bus.
    const openBus = (addr: number): number => vic.phi1(this.accessT(addr, false));
    const ioRead = (addr: number): number => {
      switch ((addr >> 8) & 0x0F) {
        case 0x0: case 0x1: case 0x2: case 0x3: {
          const r = addr & 0x3F;
          const t = this.accessT(addr, false);
          if (r === 0x1E || r === 0x1F) vic.drawTo(t);
          return vic.read(addr, t);
        }
        case 0x4: case 0x5: case 0x6: case 0x7:
          sid.advanceTo(this.accessT(addr, false));
          return sid.read(addr);
        case 0x8: case 0x9: case 0xA: case 0xB:
          return (memory.colorRam[addr & 0x3FF] & 0x0F) | (openBus(addr) & 0xF0);
        case 0xC:
          cia1.advanceTo(this.accessT(addr, false));
          if ((addr & 0x0F) === 0x0D) this.flagReads++;
          return cia1.read(addr);
        case 0xD: {
          const t = this.accessT(addr, false);
          cia2.advanceTo(t);
          if (this.iec.fitted && (addr & 0x0F) === 0) this.syncDrives(t);
          return cia2.read(addr);
        }
        case 0xE: return memory.cart ? memory.cart.io1Read(addr, openBus(addr)) : openBus(addr);
        default: return memory.cart ? memory.cart.io2Read(addr, openBus(addr)) : openBus(addr);
      }
    };
    // The extra read of an indexed instruction reaches the chips like any
    // other: STA $DD00,X on the interrupt control register reads it, and so
    // clears it, before the write.
    this.cpu.onExtraRead = (addr) => {
      if ((addr >> 12) !== 0xD || !memory.ioIn) return;
      this.extraRead = true;
      ioRead(addr);
      this.extraRead = false;
    };
    memory.ioRead = (addr) => {
      const value = ioRead(addr);
      if (this.insnRmw) { this.rmwAddr = addr; this.rmwValue = value; }
      return value;
    };
    memory.ioPeek = (addr) => {
      switch ((addr >> 8) & 0x0F) {
        case 0x0: case 0x1: case 0x2: case 0x3: return vic.peek(addr);
        case 0x4: case 0x5: case 0x6: case 0x7: return sid.peek(addr);
        case 0x8: case 0x9: case 0xA: case 0xB: return memory.colorRam[addr & 0x3FF] & 0x0F;
        case 0xC: return cia1.peek(addr);
        case 0xD: return cia2.peek(addr);
        default: return 0xFF;      // the cartridge's registers are not looked at
      }
    };
    const ioWrite = (addr: number, value: number, t: number): void => {
      switch ((addr >> 8) & 0x0F) {
        case 0x0: case 0x1: case 0x2: case 0x3:
          vic.write(addr, value, t);
          break;
        case 0x4: case 0x5: case 0x6: case 0x7:
          sid.advanceTo(t);
          sid.write(addr, value);
          this.activity.soundWrites++;
          break;
        case 0x8: case 0x9: case 0xA: case 0xB:
          memory.colorRam[addr & 0x3FF] = value & 0x0F;
          break;
        case 0xC:
          cia1.advanceTo(t);
          cia1.write(addr, value);
          break;
        case 0xD: {
          cia2.advanceTo(t);
          const bus = this.iec.fitted && ((addr & 0x0F) === 0 || (addr & 0x0F) === 2);
          if (bus) { this.iec.syncToWrite(t, this.timing.clockHz); this.iecWrites++; }
          cia2.write(addr, value);
          if (bus) this.iec.update();
          break;
        }
        case 0xE: memory.cart?.io1Write(addr, value); break;
        default: memory.cart?.io2Write(addr, value); break;
      }
    };
    memory.ioWrite = (addr, value) => {
      const t = this.accessT(addr, true);
      // An NMOS read-modify-write writes the byte it read straight back, a
      // cycle before the new one. Programs lean on it: INC/ASL $D019 clears
      // the VIC-II's interrupt flags with that first write, not the second.
      if (this.insnRmw && addr === this.rmwAddr) ioWrite(addr, this.rmwValue, t - 1);
      ioWrite(addr, value, t);
    };
  }

  // ── Machine SPI ──────────────────────────────────────────────────────────

  get descriptor(): MachineDescriptor { return c64Descriptor(this.model, this.timing.ntsc ? 'us' : 'uk'); }
  get frameWidth(): number { return C64_SCREEN_WIDTH; }
  get frameHeight(): number { return this.timing.screenHeight; }

  setBorderSize(mode: BorderMode): void {
    this.cropBorder(mode, {
      width: C64_SCREEN_WIDTH, height: this.timing.screenHeight,
      borderLeft: C64_BORDER_LEFT, borderTop: this.timing.borderTop,
    });
  }

  /** Install the system ROM: BASIC, KERNAL and the character ROM end to end,
   *  as the ROM host serves them, or just a KERNAL (JiffyDOS and the like). */
  loadROM(data: Uint8Array): void {
    const { basic, kernal, chars } = splitBasicKernalChars(data);
    this.memory.loadRoms(basic, kernal, chars);
    this.setStatus(`C64 ROMs loaded (${data.length} bytes)`);
  }

  protected resetHardware(): void {
    this.memory.reset();
    this.resetChips();
    this.cpu.reset();
    // The cartridge starts over with the clock it keeps time by.
    this.memory.resetCartridge();
    this.resetShared();
  }

  /** The cartridge on the expansion port, or null. */
  get cartridge(): C64Cartridge | null { return this.memory.cart; }

  /** Fit a cartridge (null takes it off). */
  setCartridge(cart: C64Cartridge | null): void {
    this.memory.setCartridge(cart, () => this.cpu.tStates);
    if (cart === null) this.cartridgeFile = '';
  }

  /** BASIC waits for a key, or has had long enough to get there. */
  protected override basicReady(): boolean {
    const pc = this.cpu.pc;
    return (pc >= KERNAL_KEY_WAIT_START && pc < KERNAL_KEY_WAIT_END) || this.framesSinceReset >= this.bootFrames;
  }

  // ── Frame ────────────────────────────────────────────────────────────────

  protected runCpuTo(target: number): boolean {
    const cpu = this.cpu;
    const vic = this.vic;
    while (cpu.tStates < target) {
      // Wait out a hold the VIC-II has on the bus.
      const free = vic.stealEnd(cpu.tStates);
      if (free !== cpu.tStates) { cpu.tStates = free; continue; }
      if (this.checkStops(cpu.pc)) return false;
      const start = cpu.tStates;
      const pc = cpu.pc;
      this.beforeInsn(pc);
      this.insnStart = start;
      this.insnOp = cpu.interruptPending() ? -1 : this.memory.peekByte(pc);
      this.insnRmw = this.insnOp >= 0 && isReadModifyWrite(this.insnOp);
      this.rmwAddr = -1;
      cpu.step();
      cpu.tStates += vic.stretch(start, cpu.tStates);
      this.lastInsnStart = start;
      const stopped = this.afterInsn();
      this.afterStep();
      if (stopped) return false;
    }
    return true;
  }

  // ── Beam / debug ─────────────────────────────────────────────────────────

  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: this.timing.cyclesPerLine,
      linesPerFrame: this.timing.linesPerFrame,
      displayStart: 0,
      note: `line 0 is raster line 0 and cycle 0 of a line is the ${this.timing.ntsc ? '6567' : '6569'}'s cycle 1, where the raster counter moves on and the raster interrupt is raised; bad lines hold the CPU from cycle 11 to 54 and sprite DMA from cycle 54 on. The display window is lines 51-250. The picture is drawn as the beam goes, caught up before every VIC-II and CIA 2 write`,
    };
  }
  /** No opcode is fetched from I/O, where a read has side effects. */
  protected override peekOpcode(addr: number): number {
    return (addr >> 12) === 0xD && this.memory.ioIn ? -1 : this.memory.peekByte(addr);
  }

  protected override tracer = new M6502Trace(this, { io: [[0xD000, 0xDFFF]], ioLabel: c64IoLabel });

  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    switch (value) {
      case 'rom-basic': return { data: this.memory.basic, baseAddr: 0xA000 };
      case 'rom-kernal': return { data: this.memory.kernal, baseAddr: 0xE000 };
      case 'rom-chargen': return { data: this.memory.chargen, baseAddr: 0xD000 };
      case 'color-ram': return { data: this.memory.colorRam, baseAddr: 0xD800 };
      default: return null;
    }
  }

  // ── Chip state ───────────────────────────────────────────────────────────

  /** The custom chips (and the drive), for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return c64Chips(this); }

  /** The 40x25 TEXT-overlay grid over the character screen. */
  ocrScreenStyled(): C64OcrResult { return this.vicOcrGrid(this.memory.chargen); }

  // ── Snapshots (.c64state) ────────────────────────────────────────────────

  /** CRC-32s of BASIC, the KERNAL and the character ROM. */
  stateRomCrcs(): number[] {
    return [crc32(this.memory.basic), crc32(this.memory.kernal), crc32(this.memory.chargen)];
  }

  /** The machine's state between frames. The tape is not part of it. */
  saveState(w: StateWriter, withMedia: boolean): void {
    this.completeFrame();
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => { this.saveFrameClock(w); w.bool(this.nmiLevel); });
    w.section('TV  ', () => w.bool(this.timing.ntsc));
    w.section('CART', () => {
      const cart = this.memory.cart;
      w.bool(cart !== null);
      if (cart) { w.bytes(cart.image); cart.saveState(w); }
    });
    w.section('MEM ', () => this.memory.saveState(w));
    this.saveChips(w);
    this.iec.saveState(w, withMedia);
  }

  loadState(r: StateReader): void {
    this.cpu.loadState(r.section('CPU '));
    {
      const s = r.section('MACH');
      this.loadFrameClock(s);
      this.nmiLevel = s.bool();
    }
    // States from before NTSC existed carry no TV section: they are PAL.
    this.checkTv(r.peekSection('TV  ') ? r.section('TV  ').bool() : false, 'Commodore 64');
    // States from before cartridges carry no CART section: nothing was fitted.
    if (r.peekSection('CART')) {
      const c = r.section('CART');
      if (c.bool()) {
        const parsed = parseCrt(c.bytes());
        if ('error' in parsed) throw new Error(`The snapshot's cartridge: ${parsed.error}`);
        this.setCartridge(parsed.cart);
        this.cartridgeFile = '';
        parsed.cart.loadState(c);
      } else if (this.memory.cart) {
        this.setCartridge(null);
      }
    } else if (this.memory.cart) {
      this.setCartridge(null);
    }
    this.memory.loadState(r.section('MEM '));
    this.loadChips(r);
    // One DRVM (the model; absent before the 1581 existed: a 1541), DRV and
    // MEDA section for each drive, device 8 first.
    this.settleLoaded(this.iec.loadState(r));
  }
}

/** Trace labels for the I/O page. */
function c64IoLabel(addr: number): string {
  switch ((addr >> 8) & 0x0F) {
    case 0x0: case 0x1: case 0x2: case 0x3: return 'VIC';
    case 0x4: case 0x5: case 0x6: case 0x7: return 'SID';
    case 0x8: case 0x9: case 0xA: case 0xB: return 'COLOR';
    case 0xC: return 'CIA1';
    case 0xD: return 'CIA2';
    default: return 'IO';
  }
}
