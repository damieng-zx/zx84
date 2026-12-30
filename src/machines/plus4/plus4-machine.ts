/**
 * Commodore Plus/4 motherboard (and, by omission, the Commodore 16).
 *
 * A MOS 7501 at 1.77 MHz (PAL) — a 6502 with an I/O port at `$00`/`$01` —
 * 64K of RAM (a C16 has 16K, mirrored), the KERNAL and BASIC 3.5 in two 16K
 * ROMs, the 7360 TED (`ted.ts`) which is both the video chip and the sound chip
 * and also the bus master, two 6529B PIOs (the user port and the keyboard
 * rows) and, on the Plus/4, a 6551A ACIA on the RS-232 socket.
 *
 * The frame loop runs instruction by instruction. On the first cycle of every
 * raster line the TED takes its fetches (and, on a bad line, holds the CPU off
 * the bus for 88 of the 114 cycles); the picture is drawn a line at a time.
 * Register accesses to the TED, the PIOs and the ACIA are made at the cycle of
 * the instruction they fall on, so timers and interrupt flags land where the
 * beam is.
 *
 * The 7501's port (`$01`) carries the serial bus (DATA, CLK and ATN out on
 * bits 0, 1 and 2, through inverters, so a set bit pulls the line low; CLK and
 * DATA back in on bits 6 and 7 as they are) and the Datasette (bit 4 the read
 * line, bit 3 the motor, bit 1 the write line, which it shares with CLK). PIO 1
 * bit 2 reads the cassette's PLAY line.
 *
 * Two ROM banks the TED selects (`$FDD0-$FDDF`) supply `$8000-$BFFF` and
 * `$C000-$FFFF`: BASIC and the KERNAL, or the Plus/4's "3+1" function ROMs, or
 * a cartridge. `$FF3F` banks the ROMs out altogether, which is how BASIC gets
 * 60K of RAM.
 *
 * A 1551 disk drive (`drive-1551.ts`) plugs into the expansion port, and the
 * chip in its plug answers at `$FEE0` (device 8) or `$FEC0` (device 9). The
 * KERNAL looks for one there before it tries the serial bus, so a 1551 comes
 * before a serial drive of the same number, and the rest stay in reach.
 */

import type { HardwareColors } from '@/display/recolor.ts';
import { M6529B } from '@/cores/m6529b.ts';
import { Mc6551 } from '@/cores/mc6551.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import type { BeamInfo } from '@/debug/beam-log.ts';
import { accessTime } from '@/debug/m6502/bus-cycles.ts';
import { M6502Trace } from '@/debug/m6502/trace.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import type { C64Program } from '@/media/tape/t64.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  AuxRomRequest, BorderMode, Machine, MachineDescriptor, MachineKind, SettingsView,
} from '@/machines/machine.ts';
import { CbmMachineBase } from '@/machines/shared/cbm/cbm-machine.ts';
import { CbmJoysticks, type ControlPort } from '@/machines/shared/cbm/control-ports.ts';
import type { CbmBasicLayout } from '@/machines/shared/cbm/program-start.ts';
import { CbmSerialBus, IEC_ATN, IEC_CLK, IEC_DATA } from '@/machines/shared/cbm/serial-bus.ts';
import { plus4RomChipSizes, plus4RomSize, type Plus4Model } from './models.ts';
import { Drive1551 } from './drive-1551.ts';
import { Plus4Memory, type Plus4Expansion } from './memory.ts';
import { Plus4Keyboard } from './keyboard.ts';
import { Ted, type TedBus } from './ted.ts';
import { TedSound } from './ted-sound.ts';
import { plus4Descriptor } from './descriptor.ts';
import { plus4Chips } from './chip-dump.ts';
import { createPlus4Services, type Plus4Services } from './services/index.ts';
import { plus4ScreenText } from './screen-text.ts';
import { plus4OcrGrid } from '@/ocr/plus4.ts';
import type { C64OcrResult } from '@/ocr/c64.ts';
import { PLUS4_PALETTE } from './palette.ts';
import { saveCartridge, loadCartridge, type Plus4Cartridge } from './cartridge.ts';
import { plus4Screen, plus4Timing, type Plus4Timing } from './constants.ts';

/** Where BASIC starts with no graphics area, and with one. */
const BASIC_START = 0x1001;
const BASIC_GRAPHICS_START = 0x4001;

/** BASIC 3.5 keeps its pointers where the 64's does, and its keyboard queue in
 *  a place of its own. */
const PLUS4_BASIC: CbmBasicLayout = {
  txttab: 0x2B, vartab: 0x2D, arytab: 0x2F, strend: 0x31, keyBuf: 0x0527, keyCount: 0xEF,
  starts: [BASIC_START, BASIC_GRAPHICS_START],
};

export class Plus4Machine extends CbmMachineBase<Plus4Timing, Plus4Cartridge> implements Machine {
  readonly kind: MachineKind = 'plus4';
  readonly services: Plus4Services;

  readonly memory: Plus4Memory;
  readonly ted: Ted;
  readonly sound: TedSound;
  /** The user port (Plus/4 only) and the keyboard rows. */
  readonly pio1 = new M6529B();
  readonly pio2 = new M6529B();
  /** The RS-232 interface (Plus/4 only; nothing answers on a C16). */
  readonly acia = new Mc6551();
  readonly keyboard = new Plus4Keyboard();
  readonly pixels: Uint8Array;
  protected get audioChip(): TedSound { return this.sound; }

  protected readonly basicLayout = PLUS4_BASIC;
  protected readonly bootFrames = 250;

  private readonly sticks = new CbmJoysticks();

  /** The cycle the chips have been run to. */
  private chipT = 0;
  /** Whether the instruction in progress runs on the halted clock ($FF13 bit 1). */
  private slowNow = false;

  /** Fit (or remove) the 256K expansion; the pane rebuilds the machine. */
  setMemoryExpansion(type: Plus4Expansion): void { this.memory.setExpansion(type); }

  get memoryExpansion(): Plus4Expansion { return this.memory.expansion; }

  /** A 1551 among the drives is reached through its registers, not the serial
   *  bus (the 7501's port bits). */
  constructor(readonly model: Plus4Model, display: IScreenRenderer | null = null, ntsc = false) {
    super(display, plus4Timing(ntsc), (lines) => new CbmSerialBus(lines, () => new Drive1551()));
    this.memory = new Plus4Memory(model);
    this.ted = new Ted(this.tedBus(), ntsc);
    this.sound = new TedSound(this.ted.regs, this.timing.clockHz);
    this.pixels = new Uint8Array(this.ted.pixels.buffer);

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
    this.services = createPlus4Services(this);
  }

  /** What the TED needs of this board. */
  private tedBus(): TedBus {
    return {
      read: (addr) => this.memory.readTedByte(addr),
      keyboardColumns: () => {
        // PIO 2's latch selects the lines the TED scans: a set bit is a line
        // being read, and a key down on it pulls its column's bit low.
        return this.keyboard.columnsForSelectedLines(this.pio2.latch);
      },
      joystickBits: () => this.sticks,
    };
  }

  // ── Wiring ───────────────────────────────────────────────────────────────

  /** The cycle a register access of the instruction in progress lands on. */
  private accessT(addr: number, write: boolean): number {
    const t = accessTime(this.insnStart, this.insnOp, this.insnPc, addr, write, false);
    // In 1 MHz mode a CPU cycle is two TED cycles, so an access stamped in CPU
    // cycles lands twice as far from the instruction's start on the master
    // (TED) clock the chips count in.
    return this.slowNow ? this.insnStart + (t - this.insnStart) * 2 : t;
  }

  /** Bring the chips' clocks to cycle `t`. */
  private syncChips(t: number): void {
    if (t <= this.chipT) return;
    this.ted.advanceTo(t);
    this.sound.advanceTo(t);
    this.acia.tick(t);
    this.chipT = t;
  }

  /** What the 7501's port drives: its outputs as latched, its inputs high. */
  private get portDriven(): number { return (this.memory.portData & this.memory.portDir) | ~this.memory.portDir; }

  /** The port's outputs go through inverters: an output held high pulls the
   *  line low. */
  get serialOut(): number {
    const driven = this.portDriven;
    return ((driven & 0x04) !== 0 ? IEC_ATN : 0)
      | ((driven & 0x02) !== 0 ? IEC_CLK : 0)
      | ((driven & 0x01) !== 0 ? IEC_DATA : 0);
  }

  /** The cassette write line: bit 1 of the 7501's port as driven. */
  get cassetteWrite(): boolean { return (this.portDriven & 0x02) !== 0; }
  /** The cassette motor: bit 3 of the 7501's port, low = on. */
  get motorOn(): boolean { return (this.portDriven & 0x08) === 0; }
  /** PLAY is PIO 1 bit 2 — not the 7501 port's read bit, which carries the
   *  tape signal itself. */
  protected override tapeSenseChanged(): void { this.pio1.pins = this.tapeSense ? 0xFB : 0xFF; }

  private wireIo(): void {
    const { memory, ted, pio1, pio2, keyboard } = this;

    this.pio2.onWrite = () => {
      // A row line changed: the TED's keyboard register follows at once.
      ted.refreshKeyboard();
    };

    // The 7501's port: the serial bus and the cassette.
    const portValue = (): number => {
      // The port's input bits: CLK and DATA from the bus (low while anyone
      // pulls them, this machine included), the cassette read line on bit 4.
      let input = 0x1F;
      const own = this.serialOut;
      if (!this.iec.clkLow && !(own & IEC_CLK)) input |= 0x40;
      if (!this.iec.dataLow && !(own & IEC_DATA)) input |= 0x80;
      // Bit 4 is the Datasette's read line — the tape's own signal, which the
      // KERNAL's reader waits on for its edges. The PLAY sense is a *steady*
      // deck-button level and lives on PIO 1 bit 2 (see updatePins): putting it
      // here instead left the read line stuck, so every LD-BYTES wait spun.
      // With the motor stopped (or no tape on the deck) there is no signal to
      // read and the port reads it low, as the hardware does.
      const signal = this.tape.playing && !this.tape.paused && this.tape.earBit;
      input = signal ? (input | 0x10) : (input & ~0x10);
      return ((input & ~memory.portDir) | (memory.portData & memory.portDir)) & 0xDF;
    };
    memory.onPortPeek = portValue;
    memory.onPortRead = () => {
      this.syncDrives(this.accessT(1, false));
      // A port read is what the KERNAL's tape loop spins on: count it.
      this.senseReads++;
      return portValue();
    };
    memory.beforePortWrite = (addr) => {
      // The drives see the old levels until now.
      if (this.iec.fitted) { this.syncDrives(this.accessT(addr, true)); this.iecWrites++; }
    };
    memory.onPortWrite = () => {
      this.datasette.portsChanged(this.cpu.tStates);
      if (this.iec.fitted) this.iec.update();
    };

    memory.ioRead = (addr) => {
      const t = this.accessT(addr, false);
      this.syncChips(t);
      if (addr >= 0xFF00) {
        const reg = addr & 0x3F;
        // The TED's interrupt flags: a tape loader waits on its timer in them.
        if (reg === 0x09) this.flagReads++;
        return ted.read(reg, t);
      }
      if (addr >= 0xFEC0) {
        this.syncDrives(t);
        return this.read1551(addr);
      }
      switch (addr & 0xFFF0) {
        case 0xFD00: {
          // The 6551A, four registers, mirrored through the page.
          if ((addr & 0x0F) < 4 && this.aciaFitted) return this.acia.read(addr & 3);
          return 0xFF;
        }
        case 0xFD10:
          // A PIO 1 read is what a program polling the keyboard joystick or the
          // cassette's PLAY line does.
          this.senseReads++;
          this.activity.joyReads++;
          return pio1.read(0);
        case 0xFD30: {
          this.activity.kbdReads++;
          keyboard.reads++;
          if ((addr & 0x0F) === 0) this.senseReads++;
          return pio2.read(0);
        }
        case 0xFDD0:
          return 0xFF;      // the bank select is write only
        default:
          return 0xFF;
      }
    };

    memory.ioWrite = (addr, value) => {
      const t = this.accessT(addr, true);
      this.syncChips(t);
      if (addr >= 0xFF00) {
        const reg = addr & 0x3F;
        if (reg >= 0x0E && reg <= 0x12) this.activity.soundWrites++;
        ted.write(reg, value, t);
        if (reg === 0x3E) memory.setRomVisible(true);
        if (reg === 0x3F) memory.setRomVisible(false);
        return;
      }
      // A banked cartridge answers at its own register before the board's I/O.
      if (this._cart?.mapper.writeRegister(addr, value)) return;
      if (addr >= 0xFEC0) {
        if (!this.iec.fitted) return;
        this.syncDrives(t);
        this.iecWrites++;
        for (const d of this.drives1551(addr >= 0xFEE0 ? 8 : 9)) d.writePaddle(addr, value);
        return;
      }
      switch (addr & 0xFFF0) {
        case 0xFD00:
          if ((addr & 0x0F) < 4 && this.aciaFitted) this.acia.write(addr & 3, value);
          return;
        case 0xFD10: {
          const bus = this.iec.fitted;
          if (bus) { this.syncDrives(t); this.iecWrites++; }
          pio1.write(0, value);
          this.datasette.portsChanged(t);
          if (bus) this.iec.update();
          return;
        }
        case 0xFD30: {
          const bus = this.iec.fitted;
          if (bus) { this.syncDrives(t); this.iecWrites++; }
          pio2.write(0, value);
          ted.refreshKeyboard();
          if (bus) this.iec.update();
          return;
        }
        case 0xFDD0:
          memory.setBank(addr & 0x0F);
          return;
        default:
          return;
      }
    };

    memory.ioPeek = (addr) => {
      if (addr >= 0xFF00) return ted.peek(addr & 0x3F, this.cpu.tStates);
      if (addr >= 0xFEC0) return this.read1551(addr);
      switch (addr & 0xFFF0) {
        case 0xFD00: return (addr & 0x0F) < 4 && this.aciaFitted ? this.acia.peek(addr & 3) : 0xFF;
        case 0xFD10: return pio1.peek(0);
        case 0xFD30: return pio2.peek(0);
        default: return 0xFF;
      }
    };
  }

  /** Whether the ACIA answers (the Plus/4 has one, the C16 does not). */
  get aciaFitted(): boolean { return this.model !== 'c16'; }

  // ── Disk drives ─────────────────────────────────────────────────────────

  /** The 1551s answering as `device` now (the drive itself says which). */
  drives1551(device: 8 | 9): Drive1551[] {
    return this.drives.filter((d): d is Drive1551 => d instanceof Drive1551 && d.deviceNumber === device);
  }

  /** The chip in a 1551's plug, or the open bus with no such drive. Two drives
   *  set to one number both answer, and a low wins. */
  private read1551(addr: number): number {
    return this.drives1551(addr >= 0xFEE0 ? 8 : 9).reduce((v, d) => v & d.readPaddle(addr), 0xFF);
  }

  /** Raise or drop the TED's interrupt line. */
  private updateInterrupts(t: number): void {
    this.syncChips(t);
    this.cpu.setIRQ(this.ted.irq);
  }

  // ── Machine SPI ──────────────────────────────────────────────────────────

  get descriptor(): MachineDescriptor { return plus4Descriptor(this.model, this.timing.ntsc ? 'us' : 'uk'); }
  get hardwareColors(): HardwareColors | undefined { return PLUS4_PALETTE; }
  get frameWidth(): number { return this.ted.width; }
  get frameHeight(): number { return this.ted.height; }
  override get cpuClockHz(): number { return this.oneMhzMode ? this.timing.clockHz / 2 : this.timing.clockHz; }

  /** The TED's $FF13 bit 1 halves the CPU clock; video keeps its own clock. */
  get oneMhzMode(): boolean { return (this.ted.regs[0x13] & 0x02) !== 0; }

  override applySettings(view: SettingsView): void {
    super.applySettings(view);
    const expansion = view.get<string>('plus4-expansion', 'none');
    this.setMemoryExpansion(expansion === 'hannes' || expansion === 'csory' ? expansion : 'none');
  }

  setBorderSize(mode: BorderMode): void { this.cropBorder(mode, plus4Screen(this.timing)); }

  /**
   * Install the system ROM: KERNAL, BASIC and (on the Plus/4) the two 3+1
   * function ROMs, in the order the ROM host serves them. An image of just the
   * KERNAL or just BASIC is taken by its size.
   */
  loadROM(data: Uint8Array): void {
    const sizes = plus4RomChipSizes(this.model);
    const whole = plus4RomSize(this.model);
    if (data.length === sizes[0] && sizes.length === 2) {
      // A C16's KERNAL on its own.
      this.memory.loadRoms(data, null, null, null);
    } else if (data.length === sizes[0]) {
      this.memory.loadRoms(data, null, null, null);
    } else {
      let at = 0;
      const part = (i: number): Uint8Array | null => {
        if (at + sizes[i] > data.length) return null;
        const out = data.subarray(at, at + sizes[i]);
        at += sizes[i];
        return out;
      };
      const kernal = part(0);
      const basic = part(1);
      const funcLow = part(2);
      const funcHigh = part(3);
      this.memory.loadRoms(kernal, basic, funcLow, funcHigh);
    }
    this.setStatus(`Plus/4 ROMs loaded (${data.length} of ${whole} bytes)`);
  }

  override prepare(view: SettingsView): AuxRomRequest[] {
    this.settlePins();
    return super.prepare(view);
  }

  /** Both PIOs' input pins with nothing pulling on them but the deck: PIO 1's
   *  are high except the PLAY line, and PIO 2 drives the keyboard rows. */
  private settlePins(): void {
    this.tapeSenseChanged();
    this.pio2.pins = 0xFF;
  }

  protected resetHardware(): void {
    this.memory.reset();
    this.ted.reset();
    this.sound.reset();
    this.pio1.reset();
    this.pio2.reset();
    // The board wires PIO 2's direction lines as outputs (its eight lines drive
    // the keyboard rows), so the chip is a plain latch there: what the KERNAL
    // writes is what the TED's scan sees. PIO 1's data lines are the user port's,
    // read as pins.
    this.pio2.ddr = 0xFF;
    this.acia.reset();
    this.keyboard.reset();
    this.sticks.release();
    this.cpu.reset();
    this.chipT = this.cpu.tStates;
    this.ted.syncClocks(this.cpu.tStates);
    this.sound.reset();
    this.resetShared();
    this.settlePins();
  }

  // ── Cartridge ────────────────────────────────────────────────────────────

  /** The cartridge on the expansion port, or null. */
  get cartridge(): Plus4Cartridge | null { return this._cart; }
  private _cart: Plus4Cartridge | null = null;

  /** Fit a cartridge's banks, or take it out (null). */
  setCartridge(cart: Plus4Cartridge | null): void {
    this._cart = cart;
    cart?.mapper.reset();
    this.memory.setCartridgeMapper(cart?.mapper ?? null, cart?.low ?? null, cart?.high ?? null);
    if (cart === null) this.cartridgeFile = '';
  }

  // ── Programs (.prg / .t64) ───────────────────────────────────────────────

  /** Where BASIC starts: `$1001` with no graphics area, `$4001` with one. */
  get basicStart(): number {
    return this.memory.readByte(MEMSIZ_GRAPHICS) !== 0 ? BASIC_GRAPHICS_START : BASIC_START;
  }

  /** A 16K machine's RAM repeats up the map. */
  protected override storeProgram(prog: C64Program, end: number): void {
    const mem = this.memory;
    for (let a = prog.start; a < end; a++) mem.ram[a & (mem.ramSize - 1)] = prog.data[a - prog.start];
  }

  // ── Input ────────────────────────────────────────────────────────────────

  /** A joystick direction or fire on control port 1 or 2. */
  joystickPress(dir: string, pressed: boolean, port: ControlPort): void {
    if (this.sticks.press(dir, pressed, port) && pressed) this.activity.joyReads++;
  }

  releaseJoysticks(): void { this.sticks.release(); }

  // ── Frame ────────────────────────────────────────────────────────────────

  protected runFrame(): void {
    const skipAudio = this.audioSkipped;
    this.sound.audible = !skipAudio;
    if (!this.openFrame(this.timing.cyclesPerFrame)) {
      this.clearActivity();
      this.ted.beginFrame(this.frameStartT);
    }
    this.memWatchHit = null;
    const cpu = this.cpu;
    const endT = this.frameEndT;

    while (cpu.tStates < endT) {
      // The chip catches up to the CPU: it fetches and draws the lines passed,
      // and a bad line holds the CPU off the bus for 88 of its 114 cycles.
      const free = this.ted.drawTo(cpu.tStates);
      if (free > cpu.tStates) cpu.tStates = free;
      if (this.checkStops(cpu.pc)) {
        this.midFrame = true;
        this.ted.drawTo(cpu.tStates);
        this.needsDisplay = true;
        return;
      }
      const before = cpu.tStates;
      const pc = cpu.pc;
      this.beforeInsn(pc);
      this.insnStart = before;
      this.insnOp = cpu.interruptPending() ? -1 : this.memory.peekByte(pc);
      this.slowNow = this.oneMhzMode;
      cpu.step();
      // The TED keeps the 1.77 MHz clock; with $FF13 bit 1 the CPU's cycles are
      // half as long, so charge each one twice on the master clock.
      if (this.slowNow) cpu.tStates = before + (cpu.tStates - before) * 2;
      const stopped = this.afterInsn();
      this.datasette.step(cpu.tStates);
      this.updateInterrupts(cpu.tStates);
      if (!skipAudio) {
        this.mixer.accumulateLevel(this.datasette.audioLevel(), cpu.tStates - before);
        this.mixer.generateSamples(this.audio, this.sound, true);
      }
      if (stopped) {
        this.midFrame = true;
        this.ted.drawTo(cpu.tStates);
        this.needsDisplay = true;
        return;
      }
    }

    this.ted.drawTo(endT);
    this.syncChips(cpu.tStates);
    this.syncDrives(cpu.tStates);
    this.finishFrame();
  }

  // ── Beam / debug ─────────────────────────────────────────────────────────

  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: this.timing.cyclesPerLine,
      linesPerFrame: this.timing.linesPerFrame,
      displayStart: 0,
      note: `line 0 is raster line 0 and cycle 0 of a line is the TED's cycle 1, where the raster counter moves on and the raster compare interrupt is raised; a bad line holds the CPU from cycle 4 to 92 (43 fetches + 3, doubled). The display window is 25 rows of 8 lines from raster line 4`,
    };
  }
  /** No opcode is fetched from I/O, where a read has side effects. */
  protected override peekOpcode(addr: number): number {
    if (addr >= 0xFF00 && addr < 0xFF40) return -1;
    if (addr >= 0xFD00 && addr < 0xFE00) return -1;
    if (addr >= 0xFEC0 && addr < 0xFF00) return -1;
    return this.memory.peekByte(addr);
  }

  protected override tracer = new M6502Trace(this, { io: [[0xFD00, 0xFDFF], [0xFEC0, 0xFF3F]], ioLabel: plus4IoLabel });

  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    switch (value) {
      case 'rom-bottom': return { data: this.memory.basic, baseAddr: 0x8000 };
      case 'rom-top': return { data: this.memory.kernal, baseAddr: 0xC000 };
      case 'rom-func-low': return { data: this.memory.funcLow, baseAddr: 0x8000 };
      case 'rom-func-high': return { data: this.memory.funcHigh, baseAddr: 0xC000 };
      case 'rom-cart-low': return this.memory.cartFitted ? { data: this.memory.cartLow, baseAddr: 0x8000 } : null;
      case 'rom-cart-high': return this.memory.cartFitted ? { data: this.memory.cartHigh, baseAddr: 0xC000 } : null;
      case 'colour-ram': return { data: this.memory.ram.subarray(this.ted.colourAddress, this.ted.colourAddress + 0x400), baseAddr: this.ted.colourAddress };
      default: return null;
    }
  }

  /** The chips, for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return plus4Chips(this); }

  /** The text screen as the TED shows it. */
  ocrScreenForMcp(_mode?: string): string {
    return plus4ScreenText(this.memory, this.ted);
  }

  /** The 40×25 TEXT-overlay grid over the character screen. */
  ocrScreenStyled(): C64OcrResult {
    const mem = this.memory;
    return plus4OcrGrid({
      charAddress: this.ted.charAddress,
      screenAddress: this.ted.screenAddress,
      colourAddress: this.ted.colourAddress,
      bitmapAddress: this.ted.bitmapAddress,
      palette: PLUS4_PALETTE,
      mode: this.ted.videoMode,
      reverse: this.ted.reverseMode,
      background: this.ted.background,
      read: a => mem.readTedByte(a & 0xFFFF),
    });
  }

  /** Where the character screen sits in the frame buffer. */
  get textField(): { x: number; y: number; width: number; height: number } {
    return {
      x: this.ted.fieldX + (this.ted.narrow ? 7 : 0) + this.ted.xscroll,
      y: this.ted.fieldY,
      width: 40 * 8,
      height: 25 * 8,
    };
  }

  /** Paint the overlay's matched cells out of the frame, each in its `paper`. */
  blankCells(mask: readonly boolean[], paper: readonly number[]): void {
    const px = this.ted.pixels;
    const field = this.textField;
    for (let row = 0; row < 25; row++) {
      for (let col = 0; col < 40; col++) {
        const i = row * 40 + col;
        if (!mask[i]) continue;
        const colour = PLUS4_PALETTE[paper[i] & 0x7F];
        for (let y = 0; y < 8; y++) {
          const base = (field.y + row * 8 + y) * this.ted.width + field.x + col * 8;
          px.fill(colour, base, base + 8);
        }
      }
    }
  }

  // ── Snapshots (.plus4state) ──────────────────────────────────────────────

  /** CRC-32s of the KERNAL, BASIC and the 3+1 ROMs. */
  stateRomCrcs(): number[] {
    const out = [crc32(this.memory.kernal), crc32(this.memory.basic)];
    if (this.model !== 'c16') out.push(crc32(this.memory.funcLow), crc32(this.memory.funcHigh));
    return out;
  }

  /** The machine's state between frames. The tape is not part of it. */
  saveState(w: StateWriter, withMedia: boolean): void {
    this.completeFrame();
    w.section('TV  ', () => w.bool(this.timing.ntsc));
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => this.saveFrameClock(w));
    w.section('CART', () => saveCartridge(w, this._cart));
    w.section('MEM ', () => this.memory.saveState(w));
    w.section('TED ', () => this.ted.saveState(w));
    w.section('SND ', () => this.sound.saveState(w));
    w.section('PIO1', () => this.pio1.saveState(w));
    w.section('PIO2', () => this.pio2.saveState(w));
    w.section('ACIA', () => this.acia.saveState(w));
    this.iec.saveState(w, withMedia);
  }

  loadState(r: StateReader): void {
    this.checkTv(r.section('TV  ').bool(), 'machine');
    this.cpu.loadState(r.section('CPU '));
    this.loadFrameClock(r.section('MACH'));
    if (r.peekSection('CART')) {
      const cart = loadCartridge(r.section('CART'));
      const bank = cart?.mapper.bank ?? 0;
      if (cart || this._cart) this.setCartridge(cart);
      cart?.mapper.select(bank);
      this.cartridgeFile = '';
    }
    this.memory.loadState(r.section('MEM '));
    this.ted.loadState(r.section('TED '));
    this.sound.loadState(r.section('SND '));
    this.pio1.loadState(r.section('PIO1'));
    this.pio2.loadState(r.section('PIO2'));
    this.acia.loadState(r.section('ACIA'));
    const withMedia = this.iec.loadState(r);
    this.chipT = this.cpu.tStates;
    this.ted.syncClocks(this.cpu.tStates);
    this.sound.syncClocks(this.cpu.tStates);
    this.settleLoaded(withMedia);
    this.sticks.release();
    // The board the state was saved with is fitted now: record it, or the next
    // settings push would take it out again.
    this.host?.setTextSetting?.('plus4-expansion', this.memory.expansion);
  }
}

/** BASIC's "graphics area reserved" flag: nonzero while a bitmap is set aside. */
const MEMSIZ_GRAPHICS = 0x0075;

/** Trace labels for the I/O pages. */
function plus4IoLabel(addr: number): string {
  if (addr >= 0xFF00) {
    if (addr < 0xFF0E) return 'TED';
    if (addr < 0xFF13) return 'TEDSND';
    if (addr < 0xFF40) return 'TED';
    return 'IO';
  }
  if (addr >= 0xFEC0) return addr >= 0xFEE0 ? '1551#8' : '1551#9';
  switch (addr & 0xFFF0) {
    case 0xFD00: return 'ACIA';
    case 0xFD10: return 'PIO1';
    case 0xFD30: return 'PIO2';
    default: return 'IO';
  }
}
