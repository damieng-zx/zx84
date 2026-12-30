/**
 * Commodore PET motherboard.
 *
 * A 6502 at 1 MHz, RAM and ROM (`memory.ts`), the video (`video.ts`) and three
 * I/O chips, all of which interrupt on IRQ:
 *
 *   PIA 1 ($E810)
 *     port A  PA0-3 keyboard row; PA4, PA5 a button down on cassette 1, 2;
 *             PA6 EOI in; PA7 the diagnostic pin of the user port
 *     port B  the keys on that row
 *     CA1     cassette 1 read; CA2 EOI out (and, on the first PETs, low turns
 *             the picture off)
 *     CB1     the retrace, for the 50 or 60 Hz interrupt; CB2 cassette 1 motor,
 *             on while low
 *   PIA 2 ($E820)
 *     port A  IEEE-488 data in; port B data out
 *     CA1     ATN in; CA2 NDAC out; CB1 SRQ in; CB2 DAV out
 *   VIA ($E840)
 *     port A  the user port
 *     port B  PB0 NDAC in; PB1 NRFD out; PB2 ATN out; PB3 cassette write; PB4
 *             cassette 2 motor; PB5 the retrace; PB6 NRFD in; PB7 DAV in
 *     CA2     the character set; CB1 cassette 2 read; CB2 the sound
 *
 * and on the later boards a 6845 at $E880. The decoding is loose: address bits
 * 4 to 7 each select a chip, so an address with two of them set reads both.
 *
 * The IEEE-488 lines are low when they are true. The PET reads the bus itself, so
 * it sees what the drives pull and what it pulls. The drives (2031s, see
 * `drive-2031.ts`) are brought up to the PET's clock at every access to a
 * register with bus lines on it, and at the end of the frame.
 *
 * The frame loop runs instruction by instruction, with the VIA and the picture
 * caught up to the cycle of each access that they could show in.
 */

import { Crtc6845 } from '@/cores/crtc-6845.ts';
import { M6522 } from '@/cores/m6522.ts';
import { M6820 } from '@/cores/m6820.ts';
import type { BeamInfo } from '@/debug/beam-log.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import { accessTime } from '@/debug/m6502/bus-cycles.ts';
import { M6502Trace } from '@/debug/m6502/trace.ts';
import type { HardwareColors } from '@/display/recolor.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  AuxRomRequest, BorderMode, Machine, MachineDescriptor, MachineKind, SettingsView,
} from '@/machines/machine.ts';
import { CbmMachineBase, type CbmTiming } from '@/machines/shared/cbm/cbm-machine.ts';
import type { CbmBasicLayout } from '@/machines/shared/cbm/program-start.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import type { C64Program } from '@/media/tape/t64.ts';
import type { C64OcrResult } from '@/ocr/c64.ts';
import { petOcrGrid } from '@/ocr/pet.ts';
import { petChips } from './chip-dump.ts';
import { PET_GREEN_PHOSPHOR, PET_WHITE_PHOSPHOR, petTiming } from './constants.ts';
import { petDescriptor } from './descriptor.ts';
import { IeeeBus } from './ieee-bus.ts';
import { IEEE_ATN, IEEE_DATA_SHIFT, IEEE_DAV, IEEE_EOI, IEEE_NDAC, IEEE_NRFD } from './ieee-lines.ts';
import { PetKeyboard } from './keyboard.ts';
import { PetMemory } from './memory.ts';
import { PET_BOARDS, PET_NAMES, PET_ROMS, type PetBoard, type PetModel } from './models.ts';
import { readPet64K, readPetRam } from './options.ts';
import { petScreenText } from './screen-text.ts';
import { createPetServices, type PetServices } from './services/index.ts';
import { PetSound } from './sound.ts';
import { PetVideo } from './video.ts';

/** Where BASIC 1 keeps its pointers, and where 2 and 4 do. A program is saved
 *  from $0401, or by the machine code monitor from the zero before it. */
const BASIC1: CbmBasicLayout = {
  txttab: 0x7A, vartab: 0x7C, arytab: 0x7E, strend: 0x80, keyBuf: 0x020F, keyCount: 0x020D, starts: [0x0400, 0x0401],
};
const BASIC2: CbmBasicLayout = {
  txttab: 0x28, vartab: 0x2A, arytab: 0x2C, strend: 0x2E, keyBuf: 0x026F, keyCount: 0x9E, starts: [0x0400, 0x0401],
};

/** Levels of a port's pins as its chip drives them: inputs are high. */
function driven(or: number, ddr: number): number { return (or | ~ddr) & 0xFF; }

/** There is no cartridge port. */
type NoCartridge = never;

export class PetMachine extends CbmMachineBase<CbmTiming, NoCartridge, IeeeBus> implements Machine {
  readonly kind: MachineKind = 'pet';
  readonly services: PetServices;
  readonly board: PetBoard;

  readonly memory: PetMemory;
  readonly crtc: Crtc6845 | null;
  readonly video: PetVideo;
  readonly pia1 = new M6820();
  readonly pia2 = new M6820();
  readonly via = new M6522();
  readonly sound: PetSound;
  readonly keyboard: PetKeyboard;
  readonly pixels: Uint8Array;
  protected get audioChip(): PetSound { return this.sound; }

  protected readonly basicLayout: CbmBasicLayout;
  /** (32K takes the longest: BASIC tries every byte of it.) */
  protected readonly bootFrames = 300;

  constructor(readonly model: PetModel, display: IScreenRenderer | null = null) {
    const board = PET_BOARDS[model];
    super(display, petTiming(board), (lines) => new IeeeBus(lines));
    this.board = board;
    this.basicLayout = board.basic === 1 ? BASIC1 : BASIC2;
    this.memory = new PetMemory(board.columns);
    this.crtc = board.crtc ? new Crtc6845(0) : null;
    this.video = new PetVideo(board, this.memory, this.crtc, board.white ? PET_WHITE_PHOSPHOR : PET_GREEN_PHOSPHOR);
    this.pixels = this.video.pixels;
    this.sound = new PetSound(this.via);
    this.keyboard = new PetKeyboard(board.business);
    this.memory.ramSize = model === 'pet2001' ? 0x2000 : 0x8000;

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
    this.services = createPetServices(this);
  }

  // ── Wiring ───────────────────────────────────────────────────────────────

  /** The cycle an access of the instruction in progress lands on. */
  private accessT(addr: number, write: boolean): number {
    return this.insnActive ? accessTime(this.insnStart, this.insnOp, this.insnPc, addr, write, false) : this.cpu.tStates;
  }

  /** The IEEE-488 lines the PET holds low (`IEEE_*`, data above them). */
  get serialOut(): number {
    const { via, pia1, pia2 } = this;
    const pb = driven(via.orb, via.ddrb);
    return ((pb & 0x02) === 0 ? IEEE_NRFD : 0) | ((pb & 0x04) === 0 ? IEEE_ATN : 0)
      | (pia2.ca2 ? 0 : IEEE_NDAC) | (pia2.cb2 ? 0 : IEEE_DAV) | (pia1.ca2 ? 0 : IEEE_EOI)
      | ((~driven(pia2.orb, pia2.ddrb) & 0xFF) << IEEE_DATA_SHIFT);
  }

  /** Put on the chips' pins what is there now. */
  private updatePins(): void {
    const { pia1, pia2, via } = this;
    const low = this.iec.low;
    pia1.portAInput = 0xFF & ~(this.tapeSense ? 0x10 : 0) & ~((low & IEEE_EOI) !== 0 ? 0x40 : 0);
    pia1.portBInput = this.keyboard.rowKeys(driven(pia1.ora, pia1.ddra) & 0x0F);
    pia2.portAInput = this.iec.data;
    pia2.setCA1((low & IEEE_ATN) === 0);
    via.portBInput = 0xFF & ~((low & IEEE_NDAC) !== 0 ? 0x01 : 0) & ~(this.video.retrace ? 0 : 0x20)
      & ~((low & IEEE_NRFD) !== 0 ? 0x40 : 0) & ~((low & IEEE_DAV) !== 0 ? 0x80 : 0);
  }

  private wireIo(): void {
    const { memory, video, pia1, pia2, via, crtc } = this;

    memory.beforeScreenWrite = () => video.drawTo(this.accessT(0x8000, true));
    video.onRetrace = (level) => pia1.setCB1(level);

    memory.ioRead = (addr) => {
      const t = this.accessT(addr, false);
      this.sound.advanceTo(t);
      video.runTo(t);
      this.syncDrives(t);
      this.updatePins();
      let v = 0xFF, answered = false;
      if ((addr & 0x10) !== 0) {
        const reg = addr & 3;
        if (reg === 0) { this.senseReads++; this.flagReads++; }
        if (reg === 2) { this.activity.kbdReads++; this.keyboard.reads++; }
        v &= pia1.read(reg);
        answered = true;
      }
      if ((addr & 0x20) !== 0) { v &= pia2.read(addr & 3); answered = true; }
      if ((addr & 0x40) !== 0) { v &= via.read(addr & 0x0F); answered = true; }
      if ((addr & 0x80) !== 0 && crtc) {
        if ((addr & 1) !== 0) v &= crtc.readRegister();
        answered = true;
      }
      this.updateInterrupts();
      return answered ? v : addr >> 8;
    };

    memory.ioWrite = (addr, value) => {
      const t = this.accessT(addr, true);
      this.sound.advanceTo(t);
      video.runTo(t);
      const bus = this.iec.fitted && (addr & 0x70) !== 0;
      if (bus) { this.syncDrives(t); if ((addr & 0x20) !== 0) this.iecWrites++; }
      this.updatePins();
      if ((addr & 0x10) !== 0) {
        pia1.write(addr & 3, value);
        if (this.board.blanks && video.blanked === pia1.ca2) { video.drawTo(t); video.blanked = !pia1.ca2; }
      }
      if ((addr & 0x20) !== 0) pia2.write(addr & 3, value);
      if ((addr & 0x40) !== 0) {
        const reg = addr & 0x0F;
        via.write(reg, value);
        if (reg === 10 || reg === 12) this.activity.soundWrites++;
        if (video.lowerCase !== via.ca2Out) { video.drawTo(t); video.lowerCase = via.ca2Out; }
      }
      if ((addr & 0x80) !== 0 && crtc) {
        video.drawTo(t);
        if ((addr & 1) === 0) crtc.selectRegister(value); else crtc.writeRegister(value);
      }
      if (bus) this.iec.update();
      this.datasette.portsChanged(t);
      this.updateInterrupts();
    };

    memory.ioPeek = (addr) => {
      this.updatePins();
      let v = 0xFF;
      if ((addr & 0x10) !== 0) v &= pia1.peek(addr & 3);
      if ((addr & 0x20) !== 0) v &= pia2.peek(addr & 3);
      if ((addr & 0x40) !== 0) v &= via.peek(addr & 0x0F);
      if ((addr & 0x80) !== 0 && crtc && (addr & 1) !== 0) v &= crtc.readRegister();
      return (addr & 0xF0) !== 0 ? v : addr >> 8;
    };
  }

  private updateInterrupts(): void { this.cpu.setIRQ(this.pia1.irq || this.pia2.irq || this.via.irq); }

  // ── Datasette ────────────────────────────────────────────────────────────

  get motorOn(): boolean { return !this.pia1.cb2; }
  get cassetteWrite(): boolean { return (driven(this.via.orb, this.via.ddrb) & 0x08) !== 0; }
  protected override tapeLevel(level: 0 | 1): void { this.pia1.setCA1(level !== 0); }

  // ── Machine SPI ──────────────────────────────────────────────────────────

  get descriptor(): MachineDescriptor { return petDescriptor(this.model); }
  get frameWidth(): number { return this.video.screen.width; }
  get frameHeight(): number { return this.video.screen.height; }
  /** The frame is as long as the 6845 is set up to make it. */
  override get tStatesPerFrame(): number { return this.video.cyclesPerLine * this.video.lines; }
  protected override get frameHz(): number { return this.timing.clockHz / this.tStatesPerFrame; }
  get hardwareColors(): HardwareColors { return [this.video.paper, this.video.ink]; }

  setFlatPanel(on: boolean): boolean {
    const was = this.video.paper;
    this.video.setFlatPanel(on);
    return this.video.paper !== was;
  }

  setBorderSize(mode: BorderMode): void { this.cropBorder(mode, this.video.screen); }

  loadROM(data: Uint8Array): void {
    this.memory.loadRoms(PET_ROMS[this.model], data);
    if (this.board.swappedCase) this.memory.swapCase();
    this.setStatus(`${PET_NAMES[this.model]} ROMs loaded (${data.length} bytes)`);
  }

  /** RAM is fitted with the power off, as the drives are. */
  override prepare(view: SettingsView): AuxRomRequest[] {
    this.memory.fit(readPetRam(view, this.model), readPet64K(view, this.model));
    if (this.descriptor.ui.builtinDisk) return super.prepare(view);
    this.iec.unplug();
    return [];
  }

  get cartridge(): null { return null; }
  setCartridge(): void {}

  override ramExportBytes(): { data: Uint8Array; filename: string } {
    const { ram, ramSize } = this.memory;
    return { data: ram.slice(0, ramSize), filename: `${this.model}-ram-${ramSize >> 10}k.bin` };
  }

  protected resetHardware(): void {
    this.memory.reset();
    this.video.reset();
    this.pia1.reset();
    this.pia2.reset();
    this.via.reset();
    // These idle high; with the chips just reset it raises no flag.
    this.pia1.setCA1(true);
    this.pia1.setCB1(true);
    this.pia2.setCA1(true);
    this.pia2.setCB1(true);
    this.via.setCA1(true);
    this.via.setCB1(true);
    this.video.lowerCase = this.via.ca2Out;
    this.keyboard.reset();
    this.cpu.reset();
    this.sound.syncClocks(this.cpu.tStates);
    this.resetShared();
    this.updatePins();
  }

  // ── Programs (.prg / .t64) ───────────────────────────────────────────────

  /** Bytes past the end of the RAM are lost, as the bus would lose them. */
  protected override storeProgram(prog: C64Program, end: number): void {
    const { memory } = this;
    for (let a = prog.start; a < end; a++) {
      if (a < memory.ramSize) memory.ram[a] = prog.data[a - prog.start];
      else if (a >= 0x8000 && a < 0x9000) memory.screen[a & (memory.screen.length - 1)] = prog.data[a - prog.start];
    }
  }

  // ── Input ────────────────────────────────────────────────────────────────

  /** The PET has no joystick port. */
  joystickPress(): void {}
  releaseJoysticks(): void {}

  // ── Frame ────────────────────────────────────────────────────────────────

  protected runFrame(): void {
    const skipAudio = this.audioSkipped;
    if (this.sound.audible === skipAudio) {
      // Turbo on or off: what was queued no longer lines up with the mixer.
      this.sound.audible = !skipAudio;
      this.sound.flush();
    }
    const { cpu, video } = this;
    if (!this.openFrame(video.nextFrameCycles())) {
      this.clearActivity();
      video.beginFrame(this.frameStartT);
    }
    this.memWatchHit = null;
    const endT = this.frameEndT;
    while (cpu.tStates < endT) {
      if (this.checkStops(cpu.pc)) {
        this.stopHere();
        return;
      }
      const before = cpu.tStates;
      const pc = cpu.pc;
      this.beforeInsn(pc);
      this.insnStart = before;
      this.insnOp = cpu.interruptPending() ? -1 : this.memory.peekByte(pc);
      cpu.step();
      const stopped = this.afterInsn();
      this.sound.advanceTo(cpu.tStates);
      video.runTo(cpu.tStates);
      this.datasette.step(cpu.tStates);
      this.updateInterrupts();
      if (!skipAudio) {
        this.mixer.accumulateLevel(this.datasette.audioLevel(), cpu.tStates - before);
        this.mixer.generateSamples(this.audio, this.sound, true);
      }
      if (stopped) {
        this.stopHere();
        return;
      }
    }
    this.syncDrives(cpu.tStates);
    this.finishFrame();
  }

  /** Leave the frame part-way, with the picture as far as the beam has got. */
  private stopHere(): void {
    this.midFrame = true;
    this.video.drawTo(this.cpu.tStates);
    this.needsDisplay = true;
  }

  // ── Beam / debug ─────────────────────────────────────────────────────────

  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: this.video.cyclesPerLine,
      linesPerFrame: this.video.lines,
      displayStart: 0,
      note: this.crtc
        ? 'line 0 is the first line of characters and cycle 0 of a line its first character. The 6845\'s registers set the length of a line and of the frame'
        : 'line 0 is the first of the 200 lines of characters and cycle 0 of a line its first character; the retrace line is low from line 200 to the end',
    };
  }

  /** No opcode is fetched from I/O, where a read has side effects. */
  protected override peekOpcode(addr: number): number {
    return (addr & 0xFF00) === 0xE800 ? -1 : this.memory.peekByte(addr);
  }

  protected override tracer = new M6502Trace(this, { io: [[0xE800, 0xE8FF]], ioLabel: petIoLabel });

  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    if (value === 'rom-chargen') return { data: this.memory.chargen, baseAddr: 0 };
    if (value === 'screen') return { data: this.memory.screen, baseAddr: 0x8000 };
    if (value === 'ram-64k') return this.memory.board ? { data: this.memory.board, baseAddr: 0 } : null;
    const names = ['rom-basic', 'rom-editor', 'rom-kernal'];
    const rom = PET_ROMS[this.model][names.indexOf(value)];
    return rom && rom.base !== null ? { data: this.memory.romAt(rom.base, rom.size), baseAddr: rom.base } : null;
  }

  chips(): readonly ChipSection[] { return petChips(this); }

  ocrScreenForMcp(_mode?: string): string { return petScreenText(this); }

  ocrScreenStyled(): C64OcrResult {
    const { video, board, memory } = this;
    return petOcrGrid({
      screen: memory.screen,
      start: video.textStart * (board.columns / 40),
      cols: board.columns,
      rows: video.textRows,
      lower: video.lowerCase,
      swappedCase: board.swappedCase,
      reversed: video.reversed,
      palette: Uint32Array.of(video.paper, video.ink),
    });
  }

  get textField(): { x: number; y: number; width: number; height: number } {
    const { video } = this;
    return {
      x: video.screen.borderLeft, y: video.textTop,
      width: video.screen.activeWidth, height: video.textRows * video.rowLines,
    };
  }

  /** Paint the overlay's matched cells out of the frame, each in its `paper`. */
  blankCells(mask: readonly boolean[], paper: readonly number[]): void {
    const { video } = this;
    const { width, height, borderLeft } = video.screen;
    const cols = this.board.columns;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const left = borderLeft + (i % cols) * 8;
      const top = video.textTop + Math.floor(i / cols) * video.rowLines;
      const colour = paper[i] ? video.ink : video.paper;
      for (let y = top; y < Math.min(height, top + 8); y++) video.pixels32.fill(colour, y * width + left, y * width + left + 8);
    }
  }

  // ── Snapshots (.petstate) ────────────────────────────────────────────────

  /** CRC-32s of the ROMs in their sockets' order. */
  stateRomCrcs(): number[] {
    return PET_ROMS[this.model].map(({ base, size }) =>
      crc32(base === null ? this.memory.chargen : this.memory.romAt(base, size)));
  }

  saveState(w: StateWriter, withMedia: boolean): void {
    this.completeFrame();
    // The RAM first, so that a restore can refuse a mismatch with nothing changed.
    w.section('CONF', () => { w.u16(this.memory.ramSize); w.bool(this.memory.board !== null); });
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => { this.saveFrameClock(w); w.f64(this.sound.now); });
    w.section('MEM ', () => this.memory.saveState(w));
    w.section('VID ', () => this.video.saveState(w));
    w.section('PIA1', () => this.pia1.saveState(w));
    w.section('PIA2', () => this.pia2.saveState(w));
    w.section('VIA ', () => { this.via.saveState(w); this.via.saveExtendedState(w); });
    this.iec.saveState(w, withMedia);
  }

  loadState(r: StateReader): void {
    {
      const s = r.section('CONF');
      const ram = s.u16(), board = s.bool();
      if (ram !== this.memory.ramSize || board !== (this.memory.board !== null)) {
        const name = (size: number, extra: boolean): string => `${size >> 10}K of RAM${extra ? ' and the 64K board' : ''}`;
        throw new Error(`This snapshot was saved with ${name(ram, board)} and this PET has ${name(this.memory.ramSize, this.memory.board !== null)}`);
      }
    }
    this.cpu.loadState(r.section('CPU '));
    {
      const s = r.section('MACH');
      this.loadFrameClock(s);
      this.sound.syncClocks(s.f64());
    }
    this.memory.loadState(r.section('MEM '));
    this.video.loadState(r.section('VID '));
    this.pia1.loadState(r.section('PIA1'));
    this.pia2.loadState(r.section('PIA2'));
    {
      const s = r.section('VIA ');
      this.via.loadState(s);
      this.via.loadExtendedState(s);
    }
    this.settleLoaded(this.iec.loadState(r));
  }
}

/** Trace labels for the I/O block. */
function petIoLabel(addr: number): string {
  const parts = [(addr & 0x10) !== 0 && 'PIA1', (addr & 0x20) !== 0 && 'PIA2', (addr & 0x40) !== 0 && 'VIA', (addr & 0x80) !== 0 && 'CRTC'].filter(Boolean);
  return parts.length > 0 ? parts.join('+') : 'IO';
}
