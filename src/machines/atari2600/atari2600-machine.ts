/**
 * Atari 2600 motherboard: a 6507 (a 6502 with 13 address lines and no interrupt
 * pins), a 6532 with the only RAM, and the TIA. See docs/plans/atari-2600.md.
 *
 * The program makes the picture. It waits for each line with WSYNC, which holds
 * the CPU to the line's end, and turns the vertical sync on when it wants a new
 * frame. So a frame here is opened longer than any should be, and cut short at
 * the start of the line the sync came on; that line is line 0 of the next. A
 * program that makes no sync gets standard frames.
 *
 * The CPU core adds an instruction's cycles after its body, but it makes an
 * access on every one, so `busT` counts them to time each, and the chips catch
 * up to that.
 */

import { M6507 } from '@/cores/m6507.ts';
import { M6532 } from '@/cores/m6532.ts';
import { Audio } from '@/audio.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import { M6502Trace } from '@/debug/m6502/trace.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { ColourCarrier } from '@/display/look.ts';
import type { HardwareColors } from '@/display/recolor.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { M6502MachineBase } from '@/machines/shared/m6502-machine-base.ts';
import type {
  BorderMode, Machine, MachineDescriptor, MachineHost, MachineKind, SettingsView,
} from '@/machines/machine.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import { isBoardId, boardInfo, type BoardId } from './boards.ts';
import {
  CLOCKS_PER_CYCLE, CLOCKS_PER_LINE, CYCLES_PER_LINE, LONGEST_FRAME_LINES, PICTURE_WIDTH,
  SHORTEST_FRAME_LINES, TV_TIMING, type TvStandard, type TvTiming,
} from './constants.ts';
import { Controls } from './controls.ts';
import { atari2600Descriptor } from './descriptor.ts';
import { atari2600Chips } from './chip-dump.ts';
import { chosenBoard, detectBoard, standardOf, STEADY_WITHIN, type Trial } from './detect.ts';
import { Atari2600Memory } from './memory.ts';
import type { Atari2600Model } from './models.ts';
import { tiaColors } from './palette.ts';
import { createAtari2600Services, type Atari2600Services } from './services/index.ts';
import { Tia } from './tia.ts';

const LONGEST_FRAME = LONGEST_FRAME_LINES * CYCLES_PER_LINE;
const SHORTEST_FRAME = SHORTEST_FRAME_LINES * CYCLES_PER_LINE;

/** Sound is made in lumps of about a line, not on every instruction. */
const SOUND_CYCLES = CYCLES_PER_LINE;
/** How long a cartridge is tried for: long enough for a title to settle. */
const TRIAL_FRAMES = 70;

/** How a cartridge is best run. */
interface Fitting {
  readonly board: BoardId;
  readonly startBank: number;
  readonly standard: TvStandard;
}

export class Atari2600Machine extends M6502MachineBase implements Machine {
  readonly kind: MachineKind = 'atari2600';
  host: MachineHost | null = null;
  readonly services: Atari2600Services;

  readonly cpu = new M6507();
  readonly riot = new M6532();
  /** The console is made for this TV standard. */
  timing: TvTiming = TV_TIMING.ntsc;
  readonly tia = new Tia(this.timing, tiaColors('ntsc'));
  readonly controls = new Controls(() => this.wireControls());
  readonly memory = new Atari2600Memory(this.riot);
  readonly mixer = new AudioMixer(this.timing.clockHz / CLOCKS_PER_CYCLE);
  readonly audio = new Audio();
  pixels = new Uint8Array(this.tia.picture.buffer);

  /** The user's TV standard, or that of the program for 'auto'. */
  private wantedStandard: TvStandard | 'auto' = 'auto';
  private programStandard: TvStandard = 'ntsc';
  /** Why there are paddles in the ports, if there are. */
  private wantPaddles = false;
  private mouseHasPaddles = false;
  /** The boards the user has chosen by hand (see detect.ts). */
  private boardChoices = '';
  /** What was found out about the cartridge fitted. */
  private detected: Fitting | null = null;
  /** The user's choice of board for it, when it was fitted. */
  private chosen: BoardId | undefined;
  private checksum = '';

  /** The cycle of the bus access in progress, counted from power on. */
  private busT = 0;
  /** When the last vertical sync that began a frame came on. */
  private lastSyncT = -Infinity;
  /** The program is making vertical syncs, so frames wait for them. */
  private synced = false;
  /** The frame in progress has been ended by one. */
  private syncEndsFrame = false;
  /** Length of the last whole frame, in cycles. */
  private frameCycles = this.nominalFrame;
  /** Cycles run since sound was last made. */
  private unheard = 0;

  constructor(readonly model: Atari2600Model, public display: IScreenRenderer | null = null) {
    super();
    const { cpu, memory } = this;
    cpu.read = (addr) => {
      const value = memory.readByte(addr);
      memory.lastBus = value;
      this.busT++;
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, value, 'read');
      return value;
    };
    cpu.write = (addr, val) => {
      memory.lastBus = val & 0xFF;
      memory.writeByte(addr, val);
      this.busT++;
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, val & 0xFF, 'write');
    };
    cpu.onInterrupt = (vector) => this.noteInterrupt(cpu.pc, vector === 0xFFFA);
    this.wireChips();
    this.services = createAtari2600Services(this);
  }

  private wireChips(): void {
    const { memory, riot, tia } = this;
    tia.reset(0);
    // The TIA sees a write, and gives up a read's bits, as the cycle ends.
    memory.tiaRead = (addr) => {
      tia.advance((this.busT + 1) * CLOCKS_PER_CYCLE);
      return tia.read(addr);
    };
    memory.tiaPeek = (addr) => tia.read(addr);
    memory.tiaWrite = (addr, value) => tia.write(addr, value, (this.busT + 1) * CLOCKS_PER_CYCLE);
    memory.riotRead = (addr) => riot.read(addr & 0x1F, this.busT);
    memory.riotWrite = (addr, value) => riot.write(addr & 0x1F, value, this.busT);
    memory.cart.seconds = () => this.busT / this.cpuClockHz;
    memory.riotPeek = (addr) => riot.peek(addr & 0x1F, this.cpu.tStates);
    this.wireControls();
  }

  /** Put the controllers and switches on the chips' pins. */
  private wireControls(): void {
    const { controls, riot, tia } = this;
    if (controls === undefined) return;     // while the fields are being made
    riot.portAInput = controls.portA;
    riot.portBInput = controls.portB;
    tia.setTriggers(controls.triggers);
    for (let n = 0; n < 4; n++) tia.chargeClocks[n] = controls.chargeClocks(n);
  }

  // ── Machine ──────────────────────────────────────────────────────────────

  protected get audioChip(): { setSampleRate(rate: number): void } { return this.tia.sound; }

  get descriptor(): MachineDescriptor { return atari2600Descriptor(this.model, this.timing); }
  override get hardwareColors(): HardwareColors { return tiaColors(this.timing.standard); }
  get frameWidth(): number { return PICTURE_WIDTH; }
  get frameHeight(): number { return this.timing.height; }
  private get nominalFrame(): number { return this.timing.lines * CYCLES_PER_LINE; }
  get tStatesPerFrame(): number { return this.nominalFrame; }
  get cpuClockHz(): number { return this.timing.clockHz / CLOCKS_PER_CYCLE; }
  /** The rate the program is really making frames at. */
  protected override get frameHz(): number { return this.cpuClockHz / this.frameCycles; }
  /** The TV standard's rate, by which the display settings tell NTSC from PAL. */
  override get refreshHz(): number { return this.cpuClockHz / this.nominalFrame; }
  /** The colour clock and the subcarrier come from one crystal. */
  get colourCarrier(): ColourCarrier {
    const { carrierPerPixel } = this.timing;
    const perLine = carrierPerPixel * CLOCKS_PER_LINE;
    return { perPixel: carrierPerPixel, perLine, perFrame: (perLine * this.frameCycles) / CYCLES_PER_LINE };
  }
  /** Lines in the last whole frame the program made. */
  get linesPerFrame(): number { return Math.round(this.frameCycles / CYCLES_PER_LINE); }

  attachHost(host: MachineHost): void { this.host = host; }

  /** There is no system ROM: the cartridge has the whole program. */
  loadROM(_data: Uint8Array): void {}

  applySettings(view: SettingsView): void {
    this.audio.setVolume(view.get('volume', 70) / 100);
    const { controls } = this;
    this.wantPaddles = view.get<string>('atari2600-controllers', 'joysticks') === 'paddles';
    this.plugControllers();
    controls.setSwitch('leftA', view.get('atari2600-left-a', false));
    controls.setSwitch('rightA', view.get('atari2600-right-a', false));
    controls.setSwitch('color', !view.get('atari2600-bw', false));
    const tv = view.get<string>('atari2600-tv', 'auto');
    this.wantedStandard = tv === 'ntsc' || tv === 'pal' ? tv : 'auto';
    this.applyStandard();
    this.boardChoices = view.get('atari2600-boards', '');
    this.applyBoardChoice();
  }

  /** Paddles stay in the ports for as long as the mouse is turning them. */
  set mousePaddles(on: boolean) {
    this.mouseHasPaddles = on;
    this.plugControllers();
  }

  private plugControllers(): void {
    this.controls.setKind(this.wantPaddles || this.mouseHasPaddles ? 'paddles' : 'joysticks');
  }

  /** Be a console for the standard the user wants, or the program needs. */
  private applyStandard(): void {
    const standard = this.wantedStandard === 'auto' ? this.programStandard : this.wantedStandard;
    if (standard === this.timing.standard) return;
    const { tia, display } = this;
    this.timing = TV_TIMING[standard];
    tia.setStandard(this.timing, tiaColors(standard));
    this.pixels = new Uint8Array(tia.picture.buffer);
    this.mixer.setClock(this.cpuClockHz);
    this.frameCycles = this.nominalFrame;
    if (display) {
      display.resize(PICTURE_WIDTH, this.timing.height);
      display.setPixelAspectX(this.timing.pixelAspect);
      this.setBorderSize(2);
    }
    this.onScreenChange?.();
    this.pictureChanged();
  }

  setBorderSize(_mode: BorderMode): void {
    this.display?.setViewport(0, 0, PICTURE_WIDTH, this.timing.height);
  }

  /** Switch off and on. (The console's own RESET switch is only read by the
   *  program.) */
  reset(): void {
    this.stop();
    this.memory.reset();
    this.riot.powerOn();
    this.cpu.reset();
    this.tia.reset(this.cpu.tStates * CLOCKS_PER_CYCLE);
    this.mixer.reset();
    this.synced = false;
    this.syncEndsFrame = false;
    this.lastSyncT = -Infinity;
    this.frameCycles = this.nominalFrame;
    this.unheard = 0;
    this.wireControls();
    this.resetFrameCount();
    this.needsDisplay = true;
    this.setStatus(this.memory.cart.fitted ? 'Reset' : 'Load a cartridge to begin');
  }

  // ── Frame loop ───────────────────────────────────────────────────────────

  protected framePixels(): Uint8Array { return this.pixels; }
  protected inTurbo(): boolean { return this.turbo; }

  /** Run one instruction, then hold the CPU or end the frame if it asked for
   *  either. Returns true when a watchpoint wants the run stopped. */
  private stepCpu(): boolean {
    const { cpu, tia } = this;
    this.beforeInsn(cpu.pc);
    this.busT = cpu.tStates;
    cpu.step();
    const stopped = this.afterInsn();
    if (tia.cpuHeldUntil >= 0) {
      cpu.tStates = Math.max(cpu.tStates, tia.cpuHeldUntil / CLOCKS_PER_CYCLE);
      tia.cpuHeldUntil = -1;
    }
    if (tia.syncLineStart >= 0) {
      this.verticalSync(tia.syncLineStart / CLOCKS_PER_CYCLE);
      tia.syncLineStart = -1;
    }
    return stopped;
  }

  /** The debugger's single step, through the same path as the frame loop. */
  stepInstruction(): void { this.stepCpu(); }

  /** The vertical sync came on, in the line that began at cycle `t`. */
  private verticalSync(t: number): void {
    if (t - this.lastSyncT < SHORTEST_FRAME) return;
    this.lastSyncT = t;
    this.synced = true;
    if (t > this.frameStartT) {
      this.frameEndT = t;
      this.syncEndsFrame = true;
    }
  }

  protected runFrame(): void {
    const { cpu, tia } = this;
    tia.sound.audible = this.speedMultiplier === 1;
    tia.advance(cpu.tStates * CLOCKS_PER_CYCLE);
    const length = this.synced ? LONGEST_FRAME : this.nominalFrame;
    if (!this.openFrame(length, tia.lineStartClock / CLOCKS_PER_CYCLE)) {
      this.syncEndsFrame = false;
      tia.beginFrame();
      this.controls.frame();
    }
    this.memWatchHit = null;

    // A vertical sync moves the frame's end, so it is looked up each time.
    while (cpu.tStates < this.frameEndT) {
      let stopped = this.checkStops(cpu.pc);
      if (!stopped) {
        const before = cpu.tStates;
        stopped = this.stepCpu();
        this.unheard += cpu.tStates - before;
        if (this.unheard >= SOUND_CYCLES) this.makeSound();
      }
      if (stopped) {
        this.midFrame = true;
        tia.advance(cpu.tStates * CLOCKS_PER_CYCLE);
        this.needsDisplay = true;
        return;
      }
    }
    tia.advance(this.frameEndT * CLOCKS_PER_CYCLE);
    tia.endFrame();
    const cycles = this.frameEndT - this.frameStartT;
    if (cycles >= SHORTEST_FRAME) this.frameCycles = cycles;
    this.synced = this.syncEndsFrame;
    this.needsDisplay = true;
  }

  /** Run the sound up to the CPU, and give the mixer the samples it is due. */
  private makeSound(): void {
    const { cpu, mixer, tia } = this;
    tia.sound.advanceTo(cpu.tStates * CLOCKS_PER_CYCLE);
    if (tia.sound.audible) {
      mixer.accumulate(0, this.unheard);
      mixer.generateSamples(this.audio, tia.sound, true);
    }
    this.unheard = 0;
  }

  // ── Cartridge ────────────────────────────────────────────────────────────

  /** Work out an image's board and TV standard, and switch on with it in. */
  fitCartridge(data: Uint8Array, name: string): void {
    this.checksum = crc32(data).toString(16).padStart(8, '0');
    this.detected = this.workOut(data);
    this.plugIn(data, name);
  }

  ejectCartridge(): void {
    this.detected = null;
    this.checksum = '';
    this.swapCartridge(() => this.memory.cart.eject());
  }

  /** The board of the cartridge fitted, as found out and as in use, and the
   *  checksum a choice of another is kept under. Null with the slot empty. */
  get cartridgeInfo(): { size: number; checksum: string; detected: BoardId; board: BoardId } | null {
    const { data, board } = this.memory.cart;
    if (data === null || this.detected === null) return null;
    return { size: data.length, checksum: this.checksum, detected: this.detected.board, board };
  }

  /** The user's choice of board for the image `data`, if it could be on that. */
  private chosenFor(data: Uint8Array): BoardId | undefined {
    const id = chosenBoard(this.boardChoices, this.checksum);
    return id !== null && isBoardId(id) && boardInfo(id).sizes.includes(data.length) ? id : undefined;
  }

  /** Find out how to run `data`, on any board or on `only`. */
  private workOut(data: Uint8Array, only?: BoardId): Fitting {
    const { board, startBank, trial } = detectBoard(data, (id, bank) => this.tryBoard(data, id, bank), only);
    return { board, startBank, standard: standardOf(trial) };
  }

  /** Switch on with `data`, whose board has been found out, on the board the
   *  user chose for it or else that one. */
  private plugIn(data: Uint8Array, name: string): void {
    const chosen = this.chosen = this.chosenFor(data);
    const { board, startBank, standard } = chosen === undefined || chosen === this.detected!.board
      ? this.detected! : this.workOut(data, chosen);
    this.swapCartridge(() => {
      this.programStandard = standard;
      this.applyStandard();
      this.memory.cart.insert(data, name, board, startBank);
    });
  }

  /** The user may have chosen another board for the cartridge that is in. */
  private applyBoardChoice(): void {
    const { cart } = this.memory;
    if (cart.data === null || this.detected === null) return;
    if (this.chosenFor(cart.data) !== this.chosen) this.plugIn(cart.data, cart.name);
  }

  /** Switch a console of its own on with `data` on `board`, and watch. */
  private tryBoard(data: Uint8Array, board: BoardId, startBank: number): Trial {
    const m = new Atari2600Machine(this.model);
    m.setSpeedMultiplier(null);
    m.memory.cart.insert(data, '', board, startBank);
    m.reset();
    return m.runTrial(TRIAL_FRAMES);
  }

  /** Run `frames` frames, seeing what the program does. */
  runTrial(frames: number): Trial {
    const { cpu } = this;
    let crashed = false, storedLow = false, storedCv = false;
    const write = cpu.write;
    cpu.write = (addr, value) => {
      const at = addr & 0x1FFF;
      if (at >= 0x1000 && at < 0x1080) storedLow = true;
      if (at >= 0x1400 && at < 0x1800) storedCv = true;
      write(addr, value);
    };
    this.onTrap = (pc) => {
      // Neither the TIA's addresses nor the 6532's registers hold a program.
      const nowhere = (pc & 0x1000) === 0 && ((pc & 0x80) === 0 || (pc & 0x200) !== 0);
      if (nowhere || cpu.jammed) crashed = true;
      return crashed;
    };
    let lines = 0, steadyFrames = 0;
    for (let n = 0; n < frames && !crashed; n++) {
      this.tick();
      const steady = this.synced && Math.abs(this.linesPerFrame - lines) <= STEADY_WITHIN;
      steadyFrames = steady ? steadyFrames + 1 : 0;
      lines = this.linesPerFrame;
    }
    this.onTrap = null;
    cpu.write = write;
    const colors = new Set(this.tia.picture).size;
    return { crashed, steadyFrames, lines, colors, storedLow, storedCv };
  }

  /** Change the cartridge with the power off, then switch on. The slot is the
   *  only thing that can start the console, so this always does. */
  swapCartridge(change: () => void): void {
    this.stop();
    change();
    this.reset();
    void this.start();
  }

  // ── Snapshots ────────────────────────────────────────────────────────────

  /** There is no firmware to tell apart. */
  stateRomCrcs(): number[] { return []; }

  saveState(w: StateWriter): void {
    this.completeFrame();
    const { cart } = this.memory;
    w.section('CART', () => {
      w.bytes(cart.data ?? new Uint8Array(0));
      w.str(cart.name); w.str(cart.board); w.u8(cart.startBank);
      w.str(this.detected?.board ?? cart.board); w.u8(this.detected?.startBank === 0 ? 0 : 1);
      w.str(this.programStandard);
      cart.saveState(w);
    });
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('RIOT', () => this.riot.saveState(w));
    w.section('TIA ', () => this.tia.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameNumber); w.f64(this.frameStartT); w.f64(this.frameEndT);
      w.f64(this.lastSyncT); w.f64(this.frameCycles); w.f64(this.unheard);
      w.bool(this.synced); w.bool(this.syncEndsFrame);
      w.u8(this.memory.lastBus);
    });
  }

  /** Read a state back. It brings its own cartridge. The frame loop must be
   *  stopped. */
  loadState(r: StateReader): void {
    this.midFrame = false;
    {
      const s = r.section('CART');
      const { cart } = this.memory;
      const data = s.bytes(), name = s.str(), board = s.str(), startBank = s.u8();
      const detected = s.str(), detectedBank = s.u8() === 0 ? 0 : -1;
      const standard = s.str() === 'pal' ? 'pal' : 'ntsc';
      if (data.length === 0) {
        cart.eject();
        this.detected = null;
        this.checksum = '';
      } else {
        if (!isBoardId(board) || !isBoardId(detected) || !boardInfo(board).sizes.includes(data.length)) {
          throw new Error('Snapshot is corrupt (cartridge)');
        }
        cart.insert(data, name, board, startBank);
        this.detected = { board: detected, startBank: detectedBank, standard };
        this.checksum = crc32(data).toString(16).padStart(8, '0');
        // A choice made before the snapshot was loaded is not a change of it.
        this.chosen = this.chosenFor(data);
      }
      cart.loadState(s);
      this.programStandard = standard;
      this.applyStandard();
    }
    this.cpu.loadState(r.section('CPU '));
    this.riot.loadState(r.section('RIOT'));
    this.tia.loadState(r.section('TIA '));
    {
      const s = r.section('MACH');
      this.frameNumber = s.f64(); this.frameStartT = s.f64(); this.frameEndT = s.f64();
      this.lastSyncT = s.f64(); this.frameCycles = s.f64(); this.unheard = s.f64();
      this.synced = s.bool(); this.syncEndsFrame = s.bool();
      this.memory.lastBus = s.u8();
    }
    this.busT = this.cpu.tStates;
    this.mixer.reset();
    this.wireControls();
    this.needsDisplay = true;
  }

  // ── Debug surface ────────────────────────────────────────────────────────

  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: CYCLES_PER_LINE,
      linesPerFrame: this.linesPerFrame,
      displayStart: this.timing.firstLine * CYCLES_PER_LINE,
      note: 'line 0 is the line the program turned the vertical sync on, and cycle 0 of a line is the start of its horizontal blanking, where WSYNC lets the CPU go on; the first pixel is 22 2/3 cycles in. The program sets the length of the frame, and linesPerFrame is that of the last one',
    };
  }

  protected override tracer = new M6502Trace(this, {
    io: [[0x0000, 0x007F], [0x0280, 0x029F]],
    ioLabel: (addr) => (addr < 0x40 ? TIA_NAMES[addr] ?? '' : RIOT_NAMES[addr] ?? ''),
  });

  /** The chips, for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return atari2600Chips(this); }

  /** There is no text to read: every character is drawn by hand. */
  ocrScreenForMcp(_mode?: string): string { return ''; }

  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.riot.ram.slice(), filename: `${this.model}-ram.bin` };
  }
}

/** The TIA's write registers, in order (it has others when read). */
const TIA_NAMES: readonly string[] = [
  'VSYNC', 'VBLANK', 'WSYNC', 'RSYNC', 'NUSIZ0', 'NUSIZ1', 'COLUP0', 'COLUP1',
  'COLUPF', 'COLUBK', 'CTRLPF', 'REFP0', 'REFP1', 'PF0', 'PF1', 'PF2',
  'RESP0', 'RESP1', 'RESM0', 'RESM1', 'RESBL', 'AUDC0', 'AUDC1', 'AUDF0',
  'AUDF1', 'AUDV0', 'AUDV1', 'GRP0', 'GRP1', 'ENAM0', 'ENAM1', 'ENABL',
  'HMP0', 'HMP1', 'HMM0', 'HMM1', 'HMBL', 'VDELP0', 'VDELP1', 'VDELBL',
  'RESMP0', 'RESMP1', 'HMOVE', 'HMCLR', 'CXCLR',
];
const RIOT_NAMES: Readonly<Record<number, string>> = {
  0x280: 'SWCHA', 0x281: 'SWACNT', 0x282: 'SWCHB', 0x283: 'SWBCNT', 0x284: 'INTIM', 0x285: 'TIMINT',
  0x294: 'TIM1T', 0x295: 'TIM8T', 0x296: 'TIM64T', 0x297: 'T1024T',
};
