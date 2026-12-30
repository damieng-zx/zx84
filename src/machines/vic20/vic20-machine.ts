/**
 * Commodore VIC-20 motherboard.
 *
 * A 6502 at 1.108 MHz (PAL) or 1.023 MHz (NTSC), 5K of RAM, BASIC V2, the
 * KERNAL and the character ROM (see `memory.ts`), the 6561/6560 VIC
 * (`vic.ts`) and two 6522 VIAs:
 *
 *   VIA 1 ($9110), its interrupt on NMI
 *     port A  PA0 serial CLK in, PA1 serial DATA in, PA2-PA4 joystick up,
 *             down and left, PA5 fire, PA6 cassette sense, PA7 serial ATN out
 *     port B  the user port
 *     CA1     the RESTORE key; CA2 the cassette motor
 *   VIA 2 ($9120), its interrupt on IRQ (the KERNAL's 60 Hz jiffy from timer 1)
 *     port A  keyboard rows (in)
 *     port B  keyboard columns (out); PB3 cassette write; PB7 joystick right
 *     CA1     cassette read; CA2 serial CLK out; CB1 serial SRQ in;
 *             CB2 serial DATA out
 *
 * The serial outputs go through inverters, so ATN, CLK or DATA is pulled low
 * while its output is high. The inputs read the lines as they are: low while
 * the VIC-20 or any drive pulls them. The drives (the shared 1541, 1571 and
 * 1581, `shared/cbm/`) are brought up to the VIC-20's clock at every access
 * to the VIAs' serial pins and at frame end.
 *
 * The Datasette: a mounted tape counts as PLAY pressed (PA6 low), the motor
 * runs while VIA 1 holds CA2 low and moves the tape, the read line's level
 * goes to VIA 2's CA1 (the KERNAL picks the edge), and SAVE drives PB3.
 *
 * The frame loop runs instruction by instruction. The VIAs are brought up to
 * the cycle of each register access (`accessTime`) and to the end of each
 * instruction, and the VIC draws the picture up to each of its register
 * writes and to the end of the frame. The VIC never holds the CPU.
 */

import type { HardwareColors } from '@/display/recolor.ts';
import { M6522 } from '@/cores/m6522.ts';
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
import { VIC20_BASIC } from '@/machines/shared/cbm/program-start.ts';
import { CbmSerialBus, IEC_ATN, IEC_CLK, IEC_DATA } from '@/machines/shared/cbm/serial-bus.ts';
import { splitBasicKernalChars } from '@/machines/shared/cbm/system-rom.ts';
import { readVic20Expansion, vic20BasicStart } from './options.ts';
import type { Vic20Model } from './models.ts';
import { Vic20Memory, type Vic20RamExpansion } from './memory.ts';
import { Vic20Keyboard } from './keyboard.ts';
import { Vic } from './vic.ts';
import { VicSound } from './vic-sound.ts';
import { vic20Descriptor } from './descriptor.ts';
import { vic20Chips } from './chip-dump.ts';
import { createVic20Services, type Vic20Services } from './services/index.ts';
import { vic20ScreenText } from './screen-text.ts';
import { vic20OcrGrid } from '@/ocr/vic20.ts';
import type { C64OcrResult } from '@/ocr/c64.ts';
import { vic20Palette } from './palette.ts';
import { loadCartridge, saveCartridge, type Vic20Cartridge } from './cartridge.ts';
import { VIC20_PIXEL_DOUBLE, vic20Screen, vic20Timing, type Vic20Timing } from './constants.ts';

/** Joystick directions as port bits (active low on the pins): up, down, left
 *  and fire on VIA 1 port A, right on VIA 2 port B. */
const JOY_VIA1: Readonly<Record<string, number>> = { up: 0x04, down: 0x08, left: 0x10, fire: 0x20 };
const JOY_RIGHT = 0x80;

/** The VIA's CA2/CB2 is an output held high (PCR mode 7) — through the
 *  inverter, its serial line is pulled low. */
function ca2High(via: M6522): boolean { return ((via.pcr >> 1) & 7) === 7; }
function cb2High(via: M6522): boolean { return ((via.pcr >> 5) & 7) === 7; }

/** A port's pins as the chip drives them: outputs as latched, inputs high. */
function drivenA(via: M6522): number { return ((via.ora & via.ddra) | (~via.ddra & 0xFF)) & 0xFF; }
function drivenB(via: M6522): number { return ((via.orb & via.ddrb) | (~via.ddrb & 0xFF)) & 0xFF; }

export class Vic20Machine extends CbmMachineBase<Vic20Timing, Vic20Cartridge> implements Machine {
  readonly kind: MachineKind = 'vic20';
  readonly services: Vic20Services;

  readonly memory = new Vic20Memory();
  readonly vic: Vic;
  /** The VIC's voices, run from its registers. */
  readonly sound: VicSound;
  readonly via1 = new M6522();
  readonly via2 = new M6522();
  readonly keyboard = new Vic20Keyboard();
  readonly pixels: Uint8Array;
  protected get audioChip(): VicSound { return this.sound; }

  protected readonly basicLayout = VIC20_BASIC;
  /** (The real KERNAL gets there in under two seconds.) */
  protected readonly bootFrames = 300;

  /** Joystick directions held: `up`/`down`/`left`/`fire` bits for VIA 1 and
   *  the right bit for VIA 2, active high here. */
  private joyVia1 = 0;
  private joyRight = false;
  /** Paddles in the control port (the host mouse turning them), and their
   *  fire buttons: X's on the joystick-left line, Y's on joystick-right. */
  private paddles = false;
  private paddleButtons = 0;

  /** NMI is edge-triggered: VIA 1's interrupt output, last seen. */
  private nmiLevel = false;
  /** The cycle the VIAs have been brought up to. */
  private viaT = 0;

  constructor(readonly model: Vic20Model, display: IScreenRenderer | null = null, ntsc = false) {
    super(display, vic20Timing(ntsc), (lines) => new CbmSerialBus(lines));
    this.vic = new Vic(this.memory, this.timing);
    this.sound = new VicSound(this.vic.regs, this.timing.clockHz);
    this.pixels = new Uint8Array(this.vic.pixels.buffer);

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
    this.services = createVic20Services(this);
  }

  // ── Wiring ───────────────────────────────────────────────────────────────

  /** The cycle a register access of the instruction in progress lands on. */
  private accessT(addr: number, write: boolean): number {
    return this.insnActive ? accessTime(this.insnStart, this.insnOp, this.insnPc, addr, write, false) : this.cpu.tStates;
  }

  /** Bring both VIAs' timers up to cycle `t`. */
  private syncVias(t: number): void {
    const n = t - this.viaT;
    if (n <= 0) return;
    this.via1.addCycles(n);
    this.via2.addCycles(n);
    this.viaT = t;
  }

  get serialOut(): number {
    return ((drivenA(this.via1) & 0x80) !== 0 ? IEC_ATN : 0)
      | (ca2High(this.via2) ? IEC_CLK : 0)
      | (cb2High(this.via2) ? IEC_DATA : 0);
  }

  /** Set the VIA port inputs to what the keyboard, joystick and serial bus
   *  put on the pins now. */
  private updatePins(): void {
    const { via1, via2, keyboard } = this;
    // VIA 1 port A: serial CLK/DATA in (high unless pulled), joystick, PLAY
    // sense (low while a button is down), ATN out reads as driven.
    const out = this.serialOut;
    let a1 = this.tapeSense ? 0xBF : 0xFF;
    if ((out & IEC_CLK) !== 0 || this.iec.clkLow) a1 &= ~0x01;
    if ((out & IEC_DATA) !== 0 || this.iec.dataLow) a1 &= ~0x02;
    a1 &= ~(this.joyVia1 | ((this.paddleButtons & 1) !== 0 ? JOY_VIA1.left : 0));
    via1.portAInput = a1;
    via1.portBInput = 0xFF;
    // VIA 2: the matrix between port B (columns) and port A (rows). The
    // joystick's right switch pulls PB7 low, which the keyboard sees as
    // column 7 driven.
    const right = this.joyRight || (this.paddleButtons & 2) !== 0 ? JOY_RIGHT : 0;
    const columns = drivenB(via2) & ~right;
    via2.portAInput = keyboard.rowsFor(columns);
    via2.portBInput = keyboard.columnsFor(drivenA(via2)) & ~right;
  }

  private wireIo(): void {
    const { memory, vic, via1, via2 } = this;

    memory.openBus = () => {
      vic.drawTo(this.accessT(0, false));
      return vic.busValue;
    };

    memory.ioRead = (addr) => {
      const t = this.accessT(addr, false);
      if ((addr & 0x0300) === 0) return vic.read(addr, t);
      const sel1 = (addr & 0x10) !== 0, sel2 = (addr & 0x20) !== 0;
      if (!sel1 && !sel2) { vic.drawTo(t); return vic.busValue; }
      this.syncVias(t);
      const reg = addr & 0x0F;
      // VIA 1's port A reads the serial bus: the drives first catch up.
      if (sel1 && (reg === 1 || reg === 15)) this.syncDrives(t);
      this.updatePins();
      let v = 0xFF;
      if (sel1) {
        if (reg === 1 || reg === 15) { this.activity.joyReads++; this.senseReads++; }
        v &= via1.read(reg);
      }
      if (sel2) {
        if (reg === 1 || reg === 15) { this.activity.kbdReads++; this.keyboard.reads++; }
        if (reg === 13) this.flagReads++;
        v &= via2.read(reg);
      }
      this.updateInterrupts();
      return v;
    };

    memory.ioWrite = (addr, value) => {
      const t = this.accessT(addr, true);
      if ((addr & 0x0300) === 0) {
        const reg = addr & 0x0F;
        if (reg >= 10 && reg <= 14) {
          this.sound.advanceTo(t);
          this.activity.soundWrites++;
        }
        vic.write(addr, value, t);
        return;
      }
      this.syncVias(t);
      const reg = addr & 0x0F;
      // ATN is VIA 1's PA7 (ORA, DDRA); CLK and DATA out VIA 2's CA2 and CB2 (PCR).
      const bus = this.iec.fitted && ((addr & 0x10) !== 0 && (reg === 1 || reg === 3 || reg === 15)
        || (addr & 0x20) !== 0 && reg === 12);
      if (bus) { this.syncDrives(t); this.iecWrites++; }
      if (addr & 0x10) via1.write(reg, value);
      if (addr & 0x20) via2.write(reg, value);
      if (bus) this.iec.update();
      this.datasette.portsChanged(t);
      this.updateInterrupts();
    };

    memory.ioPeek = (addr) => {
      if ((addr & 0x0300) === 0) return vic.peek(addr, this.cpu.tStates);
      const reg = addr & 0x0F;
      let v = 0xFF;
      if (addr & 0x10) v &= peekVia(via1, reg);
      if (addr & 0x20) v &= peekVia(via2, reg);
      return v;
    };
  }

  // ── Datasette ────────────────────────────────────────────────────────────

  /** The motor runs while VIA 1 holds CA2 low (PCR mode 6). */
  get motorOn(): boolean { return ((this.via1.pcr >> 1) & 7) === 6; }
  /** The cassette write line: VIA 2 PB3 as driven. */
  get cassetteWrite(): boolean { return (drivenB(this.via2) & 0x08) !== 0; }
  protected override tapeLevel(level: 0 | 1): void { this.via2.setCA1(level !== 0); }

  /** Raise or drop the interrupt lines from the VIAs. */
  private updateInterrupts(): void {
    this.via1.setCA1(!this.keyboard.restore);
    this.cpu.setIRQ(this.via2.irq);
    const nmi = this.via1.irq;
    if (nmi && !this.nmiLevel) this.cpu.nmi();
    this.nmiLevel = nmi;
  }

  // ── Machine SPI ──────────────────────────────────────────────────────────

  get descriptor(): MachineDescriptor { return vic20Descriptor(this.model, this.timing.ntsc ? 'us' : 'uk'); }
  get hardwareColors(): HardwareColors | undefined { return this.vic.palette; }
  get frameWidth(): number { return this.vic.width; }
  get frameHeight(): number { return this.vic.height; }

  override applySettings(view: SettingsView): void {
    super.applySettings(view);
    this.vic.palette = vic20Palette(view);
  }

  /** The border is fully rendered; the setting crops it: Normal shows it
   *  all, Small half, None just the KERNAL's text area. */
  setBorderSize(mode: BorderMode): void {
    const s = vic20Screen(this.timing);
    const frac = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(s.borderLeft * (1 - frac) / VIC20_PIXEL_DOUBLE) * VIC20_PIXEL_DOUBLE;
    const cropY = Math.round(s.borderTop * (1 - frac));
    const right = s.width - s.borderLeft - s.activeWidth;
    const bottom = s.height - s.borderTop - s.activeHeight;
    const cropR = Math.round(right * (1 - frac) / VIC20_PIXEL_DOUBLE) * VIC20_PIXEL_DOUBLE;
    const cropB = Math.round(bottom * (1 - frac));
    this.display?.setViewport(cropX, cropY, s.width - cropX - cropR, s.height - cropY - cropB);
  }

  /** Install the system ROM: BASIC, KERNAL and the character ROM end to end,
   *  as the ROM host serves them, or just a KERNAL. */
  loadROM(data: Uint8Array): void {
    const { basic, kernal, chars } = splitBasicKernalChars(data);
    this.memory.loadRoms(basic, kernal, chars);
    this.setStatus(`VIC-20 ROMs loaded (${data.length} bytes)`);
  }

  /** Fit expansion RAM. Done with the power off: the next reset starts the
   *  KERNAL over, and it sizes the RAM afresh. */
  setRamExpansion(exp: Vic20RamExpansion): void {
    this.memory.setExpansion(exp);
  }

  /** The expansion RAM is fitted with the power off, as the drives are. */
  override prepare(view: SettingsView): AuxRomRequest[] {
    this.setRamExpansion(readVic20Expansion(view));
    return super.prepare(view);
  }

  /** The cartridge on the expansion port, or null. */
  get cartridge(): Vic20Cartridge | null { return this.memory.cart; }

  /** Fit a cartridge (null takes it off). */
  setCartridge(cart: Vic20Cartridge | null): void {
    this.memory.setCartridge(cart);
    if (cart === null) this.cartridgeFile = '';
  }

  protected resetHardware(): void {
    this.memory.reset();
    this.vic.reset();
    this.via1.reset();
    this.via2.reset();
    this.keyboard.reset();
    this.releaseJoysticks();
    this.cpu.reset();
    this.sound.reset();
    this.sound.syncClocks(this.cpu.tStates);
    this.viaT = this.cpu.tStates;
    this.nmiLevel = false;
    this.resetShared();
    this.updatePins();
  }

  // ── Programs (.prg / .t64) ───────────────────────────────────────────────

  /** Where BASIC starts with the RAM fitted: $1201 with BLK1 (the screen
   *  moves to $1000 and the 3K, if fitted, is left out), $0401 with the 3K
   *  alone, else $1001. */
  get basicStart(): number { return vic20BasicStart(this.memory.expansion); }

  /** Bytes that fall where no RAM is fitted are dropped, as the bus would drop
   *  them. */
  protected override storeProgram(prog: C64Program, end: number): void {
    const mem = this.memory;
    for (let a = prog.start; a < end; a++) {
      if (mem.isRam(a)) mem.ram[a] = prog.data[a - prog.start];
    }
  }

  // ── Input ────────────────────────────────────────────────────────────────

  /** A joystick direction or fire on the control port. */
  joystickPress(dir: string, pressed: boolean): void {
    if (dir === 'right') { this.joyRight = pressed; return; }
    const bit = JOY_VIA1[dir];
    if (!bit) return;
    this.joyVia1 = pressed ? this.joyVia1 | bit : this.joyVia1 & ~bit;
  }

  releaseJoysticks(): void { this.joyVia1 = 0; this.joyRight = false; }

  // ── Paddles ──────────────────────────────────────────────────────────────

  /** Plug a pair of paddles into the control port, or take them out. With
   *  none, the VIC's POT inputs float up and read $FF. */
  setPaddles(on: boolean): void {
    this.paddles = on;
    this.paddleButtons = 0;
    this.vic.potX = this.vic.potY = on ? 0x80 : 0xFF;
  }

  /** Turn the paddles: X with the mouse's left-right, Y with its up-down. A
   *  paddle turned clockwise (the mouse moved right or down) reads lower, as
   *  its resistance falls and the VIC's count with it. */
  turnPaddles(dx: number, dy: number): void {
    if (!this.paddles) return;
    const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    this.vic.potX = clamp(this.vic.potX - dx);
    this.vic.potY = clamp(this.vic.potY - dy);
  }

  /** A paddle's fire button: 0 for X's, 1 for Y's. */
  setPaddleButton(index: 0 | 1, pressed: boolean): void {
    if (!this.paddles) return;
    const bit = 1 << index;
    this.paddleButtons = pressed ? this.paddleButtons | bit : this.paddleButtons & ~bit;
  }

  // ── Frame ────────────────────────────────────────────────────────────────

  protected runFrame(): void {
    const skipAudio = this.audioSkipped;
    if (this.sound.audible === skipAudio) {
      // Turbo on or off: what was queued no longer lines up with the mixer.
      this.sound.audible = !skipAudio;
      this.sound.flush();
    }
    if (!this.openFrame(this.timing.cyclesPerFrame)) {
      this.clearActivity();
      this.vic.beginFrame(this.frameStartT);
    }
    this.memWatchHit = null;
    const cpu = this.cpu;
    const endT = this.frameEndT;
    while (cpu.tStates < endT) {
      if (this.checkStops(cpu.pc)) {
        this.midFrame = true;
        this.vic.drawTo(cpu.tStates);
        this.needsDisplay = true;
        return;
      }
      const before = cpu.tStates;
      const pc = cpu.pc;
      this.beforeInsn(pc);
      this.insnStart = before;
      this.insnOp = cpu.interruptPending() ? -1 : this.memory.peekByte(pc);
      cpu.step();
      const stopped = this.afterInsn();
      this.syncVias(cpu.tStates);
      this.datasette.step(cpu.tStates);
      this.updateInterrupts();
      this.sound.advanceTo(cpu.tStates);
      if (!skipAudio) {
        this.mixer.accumulateLevel(this.datasette.audioLevel(), cpu.tStates - before);
        this.mixer.generateSamples(this.audio, this.sound, true);
      }
      if (stopped) {
        this.midFrame = true;
        this.vic.drawTo(cpu.tStates);
        this.needsDisplay = true;
        return;
      }
    }
    this.vic.drawTo(endT);
    this.syncDrives(cpu.tStates);
    this.finishFrame();
  }

  // ── Beam / debug ─────────────────────────────────────────────────────────

  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: this.timing.cyclesPerLine,
      linesPerFrame: this.timing.linesPerFrame,
      displayStart: 0,
      note: `line 0 is raster line 0 and cycle 0 of a line is where the ${this.timing.ntsc ? '6560' : '6561'}'s raster counter moves on; the text area starts at the vertical origin ($9001, in pairs of lines) and the horizontal origin ($9000, in cycles). The picture is drawn as the beam goes, caught up before every VIC write`,
    };
  }
  /** No opcode is fetched from I/O, where a read has side effects. */
  protected override peekOpcode(addr: number): number {
    return (addr & 0xFC00) === 0x9000 ? -1 : this.memory.peekByte(addr);
  }

  protected override tracer = new M6502Trace(this, { io: [[0x9000, 0x93FF]], ioLabel: vic20IoLabel });

  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    switch (value) {
      case 'rom-basic': return { data: this.memory.basic, baseAddr: 0xC000 };
      case 'rom-kernal': return { data: this.memory.kernal, baseAddr: 0xE000 };
      case 'rom-chargen': return { data: this.memory.chargen, baseAddr: 0x8000 };
      case 'color-ram': return { data: this.memory.colorRam, baseAddr: 0x9400 };
      default: return null;
    }
  }

  /** The VIC and the VIAs, for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return vic20Chips(this); }

  /** The text screen as the VIC shows it. */
  ocrScreenForMcp(_mode?: string): string {
    return vic20ScreenText(this.memory, this.vic);
  }

  /** The TEXT-overlay grid over the VIC's text area. */
  ocrScreenStyled(): C64OcrResult {
    const mem = this.memory;
    return vic20OcrGrid({
      regs: this.vic.regs,
      chargen: mem.chargen,
      palette: this.vic.palette,
      vicRead: a => mem.vicRead(a),
      colour: a => mem.vicColour(a),
    });
  }

  /** Where the text area sits in the frame buffer: from the origins, in
   *  doubled pixels across. */
  get textField(): { x: number; y: number; width: number; height: number } {
    const r = this.vic.regs;
    const t = this.timing;
    return {
      x: ((r[0] & 0x7F) * 4 - t.firstPixel) * VIC20_PIXEL_DOUBLE,
      y: r[1] * 2 - t.firstLine,
      width: (r[2] & 0x7F) * 8 * VIC20_PIXEL_DOUBLE,
      height: ((r[3] >> 1) & 0x3F) * ((r[3] & 1) !== 0 ? 16 : 8),
    };
  }

  /** Paint the overlay's matched cells out of the frame, each in its `paper`. */
  blankCells(mask: readonly boolean[], paper: readonly number[]): void {
    const px = this.vic.pixels;
    const w = this.vic.width, h = this.vic.height;
    const field = this.textField;
    const cols = this.vic.regs[2] & 0x7F;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const left = field.x + (i % cols) * 8 * VIC20_PIXEL_DOUBLE;
      const top = field.y + Math.floor(i / cols) * 8;
      const colour = this.vic.palette[paper[i] & 0x0F];
      for (let y = Math.max(0, top); y < Math.min(h, top + 8); y++) {
        const x0 = Math.max(0, left), x1 = Math.min(w, left + 8 * VIC20_PIXEL_DOUBLE);
        if (x1 > x0) px.fill(colour, y * w + x0, y * w + x1);
      }
    }
  }

  // ── Snapshots (.vic20state) ──────────────────────────────────────────────

  /** CRC-32s of BASIC, the KERNAL and the character ROM. */
  stateRomCrcs(): number[] {
    return [crc32(this.memory.basic), crc32(this.memory.kernal), crc32(this.memory.chargen)];
  }

  /** The fitted expansion, as text for a refusal. */
  private static expansionName(e: Vic20RamExpansion): string {
    const parts = [e.ram123 && '3K', e.blk1 && 'BLK1', e.blk2 && 'BLK2', e.blk3 && 'BLK3', e.blk5 && 'BLK5']
      .filter(Boolean);
    return parts.length > 0 ? `expansion RAM in ${parts.join(', ')}` : 'no expansion RAM';
  }

  /** The machine's state between frames. */
  saveState(w: StateWriter, withMedia: boolean): void {
    this.completeFrame();
    const e = this.memory.expansion;
    // The fitted memory first, so a restore can refuse a mismatch before it
    // changes anything.
    w.section('CONF', () => {
      w.bool(this.timing.ntsc);
      w.bool(e.ram123); w.bool(e.blk1); w.bool(e.blk2); w.bool(e.blk3); w.bool(e.blk5);
    });
    w.section('CART', () => saveCartridge(w, this.memory.cart));
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      this.saveFrameClock(w);
      w.bool(this.nmiLevel);
    });
    w.section('MEM ', () => this.memory.saveState(w));
    w.section('VIC ', () => this.vic.saveState(w));
    w.section('SND ', () => this.sound.saveState(w));
    w.section('VIA1', () => this.via1.saveState(w));
    w.section('VIA2', () => this.via2.saveState(w));
    this.iec.saveState(w, withMedia);
  }

  loadState(r: StateReader): void {
    {
      const s = r.section('CONF');
      this.checkTv(s.bool(), 'VIC-20');
      const exp: Vic20RamExpansion = {
        ram123: s.bool(), blk1: s.bool(), blk2: s.bool(), blk3: s.bool(), blk5: s.bool(),
      };
      const have = this.memory.expansion;
      const same = exp.ram123 === have.ram123 && exp.blk1 === have.blk1 && exp.blk2 === have.blk2
        && exp.blk3 === have.blk3 && exp.blk5 === have.blk5;
      if (!same) {
        throw new Error(`This snapshot was saved with ${Vic20Machine.expansionName(exp)} and this VIC-20 has ${Vic20Machine.expansionName(have)}`);
      }
    }
    {
      const cart = loadCartridge(r.section('CART'));
      if (cart || this.memory.cart) {
        this.memory.setCartridge(cart);
        this.cartridgeFile = '';
      }
    }
    this.cpu.loadState(r.section('CPU '));
    {
      const s = r.section('MACH');
      this.loadFrameClock(s);
      this.nmiLevel = s.bool();
    }
    this.memory.loadState(r.section('MEM '));
    this.vic.loadState(r.section('VIC '));
    this.sound.loadState(r.section('SND '));
    this.via1.loadState(r.section('VIA1'));
    this.via2.loadState(r.section('VIA2'));
    // One DRVM, DRV and MEDA section for each drive, device 8 first.
    const withMedia = this.iec.loadState(r);
    this.viaT = this.cpu.tStates;
    // The VIAs' pin inputs come back with their state; the next access
    // recomputes them. The VIC starts drawing at the next frame.
    this.settleLoaded(withMedia);
    this.releaseJoysticks();
  }
}

/** A VIA register without the side effects of reading it (the interrupt flags
 *  a read of a port or a timer clears stay as they were). */
function peekVia(via: M6522, reg: number): number {
  const ifr = via.ifr;
  const v = via.read(reg);
  via.ifr = ifr;
  return v;
}

/** Trace labels for the I/O block. */
function vic20IoLabel(addr: number): string {
  if ((addr & 0xFC00) !== 0x9000) return 'IO';
  if ((addr & 0x0300) === 0) return 'VIC';
  const parts = [(addr & 0x10) !== 0 && 'VIA1', (addr & 0x20) !== 0 && 'VIA2'].filter(Boolean);
  return parts.length > 0 ? parts.join('+') : 'IO';
}
