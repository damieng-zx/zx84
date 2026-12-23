/** Dragon and Color Computer reference circuit. The two boards supply
 * their address decode, field timing, RAM sensing and expansion hardware.
 * Raster, audio and tape run on the same 8-master-tick clock. */
import type { HardwareColors } from '@/display/recolor.ts';
import { MC6809 } from '@/cores/mc6809.ts';
import { M6820 } from '@/cores/m6820.ts';
import {
  MC6847_PIN_AS, MC6847_PIN_INTEXT, MC6847_PIN_INV, Mc6847, mc6847Colour,
} from '@/cores/mc6847.ts';
import { Mc6883 } from '@/cores/mc6883.ts';
import { Audio } from '@/audio.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { M6809MachineBase } from '@/machines/shared/m6809-machine-base.ts';
import type { BeamPos } from '@/debug/beam-log.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  BorderMode, MachineHost, SettingsView,
} from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import type { SamMemory } from './memory.ts';
import { ENTER, type SamKeyboard } from './keyboard.ts';
import { SamVideo, type SamArtifact } from './video.ts';
import { SamAnalog, samMuxLevel } from './analog.ts';
import { SamCassette } from './cassette.ts';
import {
  SAM_ACTIVE_LINES, SAM_BORDER_LEFT, SAM_BORDER_TOP, SAM_CLOCK_HZ,
  SAM_CLOCK_PER_LINE, SAM_CPU_CLOCK, SAM_HS_LOW_CLOCKS,
  SAM_SCREEN_HEIGHT, SAM_SCREEN_WIDTH, SAM_TEXT_COLS, SAM_CYCLES_PER_LINE,
} from './constants.ts';
import { cocoOcrResult, cocoScreenCells, cocoScreenText } from '@/ocr/coco.ts';
import type { OcrResult } from '@/ocr/ocr.ts';

/** The VDG's colours with the board's dark text paper: the Motorola table's
 *  slot 12 (dark green) and 14 (dark orange) as a television shows them. */
const SAM_PALETTE = Uint32Array.from([
  mc6847Colour(0x30, 0xd2, 0x00), mc6847Colour(0xc1, 0xe5, 0x00),
  mc6847Colour(0x4c, 0x3a, 0xb4), mc6847Colour(0x9a, 0x32, 0x36),
  mc6847Colour(0xbf, 0xc8, 0xad), mc6847Colour(0x41, 0xaf, 0x71),
  mc6847Colour(0xc8, 0x4e, 0xf0), mc6847Colour(0xd4, 0x7f, 0x00),
  mc6847Colour(0x26, 0x30, 0x16), mc6847Colour(0x30, 0xd2, 0x00),
  mc6847Colour(0x26, 0x30, 0x16), mc6847Colour(0xbf, 0xc8, 0xad),
  mc6847Colour(0x00, 0x40, 0x00), mc6847Colour(0x30, 0xd2, 0x00),
  mc6847Colour(0x40, 0x14, 0x00), mc6847Colour(0xff, 0xb7, 0x00),
]);

/** Frames a typed key is held, and the gap before the next one. Color BASIC
 *  ignores a key until it has seen it released. */
const PASTE_HOLD_FRAMES = 3;
const PASTE_GAP_FRAMES = 3;
/** After ENTER, BASIC tokenises and stores (or runs) the line before it polls
 *  the keyboard again: a key pressed sooner is lost. */
const PASTE_ENTER_GAP_FRAMES = 15;
/** A long line full of keywords takes Super Extended BASIC longer than that
 *  to tokenise at 0.89 MHz: after the gap the next key also waits for a frame
 *  in which BASIC read the keyboard (it does not while it tokenises), for up
 *  to this many frames. */
const PASTE_ENTER_WAIT_FRAMES = 300;

/** Audio comes directly from the PIAs. There is no separate PSG to configure. */
class NoSound {
  setSampleRate(_rate: number): void {}
}

export abstract class SamMachine<M extends SamMemory> extends M6809MachineBase {
  abstract readonly model: MachineModel;
  host: MachineHost | null = null;
  protected abstract get fieldLines(): number;
  protected abstract get fsHighLine(): number;
  protected abstract createMemory(): M;
  protected abstract drivePia1Pins(): void;

  readonly cpu = new MC6809();
  readonly sam = new Mc6883();
  readonly pia0 = new M6820();
  readonly pia1 = new M6820();
  readonly memory: M = this.createMemory();
  readonly vdg = new Mc6847();
  readonly video = new SamVideo();
  readonly analog = new SamAnalog();
  readonly cassette = new SamCassette(SAM_CLOCK_HZ);
  readonly mixer = new AudioMixer(SAM_CLOCK_HZ);
  readonly audio = new Audio();
  display: IScreenRenderer | null;

  /** The sound output's two parts, recomputed when a PIA write moves one of
   *  their lines: the single-bit sound and the multiplexer's signed level. */
  private soundBit = 0;
  private muxLevel = 0;
  /** The multiplexer routes the tape to the speaker (channel 1 with SNDEN),
   *  so its level is followed every instruction rather than on writes. */
  private tapeAudible = false;

  /** Name of the fitted cartridge, or '' when empty. */
  cartridgeName = '';
  /** Run flat out while a tape is read ('tape-turbo-load'). */
  private tapeTurboEnabled = true;
  /** Pulse CART to start a fitted cartridge. */
  protected cartAutostart = false;

  /** Per-frame activity for the frame probe. */
  readonly activity = { keyboardReads: 0 };

  /** SAM half-cycles (8 master ticks) since power-on: the frame loop's
   *  clock. Each CPU bus cycle adds 2 (slow) or 1 (fast). */
  clock = 0;

  /** The next line of this frame whose start has not been processed, and
   *  the clock HS rises again at (-1 when it is already high). */
  private nextLine = 0;
  private hsRiseT = -1;

  /** A listing being typed at the keyboard, one key at a time. */
  private paste: string[] = [];
  private pasteAt = 0;
  private setupPending = false;
  private pasteHold = 0;
  private pasteGap = 0;
  private pasteHeldEnter = false;
  /** Frames the next key has waited for BASIC to read the keyboard. */
  private pasteWait = 0;
  /** Keyboard reads in the last whole frame. */
  private lastKeyboardReads = 0;

  protected readonly audioChip = new NoSound();
  protected override get frameHz(): number { return SAM_CPU_CLOCK / this.tStatesPerFrame; }
  protected get maxCartridgeBytes(): number { return 0x4000; }
  protected get cartridgeBusy(): boolean { return false; }

  get pixels(): Uint8Array { return this.video.pixels; }
  get frameWidth(): number { return SAM_SCREEN_WIDTH; }
  get frameHeight(): number { return SAM_SCREEN_HEIGHT; }
  get tStatesPerFrame(): number { return this.fieldLines * SAM_CYCLES_PER_LINE; }
  get cpuClockHz(): number { return SAM_CPU_CLOCK; }

  protected constructor(readonly keyboard: SamKeyboard, display?: IScreenRenderer | null) {
    super();
    this.display = display ?? null;
    const { cpu, memory, sam, vdg } = this;
    vdg.palette.set(SAM_PALETTE);
    // D7 is A/S and D6 is INV; INT/EXT is tied to GM0.
    vdg.dataPins = (byte) => (byte & 0x80 ? MC6847_PIN_AS : 0)
      | (byte & 0x40 ? MC6847_PIN_INV : 0) | (vdg.gm0 ? MC6847_PIN_INTEXT : 0);

    cpu.read = (addr) => {
      const value = memory.readByte(addr);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, value, 'read');
      this.clock += sam.cycleTicks(addr) >> 3;
      return value;
    };
    cpu.write = (addr, val) => {
      memory.writeByte(addr, val);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, val & 0xFF, 'write');
      this.clock += sam.cycleTicks(addr) >> 3;
    };
    cpu.onInterrupt = (vector) => this.noteInterrupt(cpu.pc, vector === 0xFFFC);
    this.wirePias();

    this.mixer.beeperGain = 1;
    this.mixer.psgGain = 0;
    this.mixer.auxGain = 1;
  }

  private wirePias(): void {
    const { memory, pia0, pia1 } = this;
    memory.pia0Read = (reg) => {
      this.drivePia0Pins();
      if ((reg & 2) === 0) this.activity.keyboardReads++;
      return pia0.read(reg);
    };
    memory.pia0Peek = (reg) => { this.drivePia0Pins(); return pia0.peek(reg); };
    memory.pia0Write = (reg, value) => {
      pia0.write(reg, value);
      this.updateSound();
    };
    memory.pia1Read = (reg) => {
      this.cassette.advanceTo(this.clock);
      this.drivePia1Pins();
      return pia1.read(reg);
    };
    memory.pia1Peek = (reg) => { this.drivePia1Pins(); return pia1.peek(reg); };
    memory.pia1Write = (reg, value) => {
      pia1.write(reg, value);
      this.updateVdgPins();
      this.updateSound();
      if ((reg & 3) === 0) this.cassette.dacWritten(this.dacCode, this.clock);
      else if ((reg & 3) === 1) this.cassette.setMotor(pia1.ca2, this.clock);
    };
  }

  /** The keyboard matrix between PIA 0's ports, both ways: the rows see the
   *  columns PB drives, the columns see the rows PA drives. An undriven
   *  port A line floats high on the chip's pull-up. The fire buttons pull
   *  PA0 and PA1 low; PA7 is the joystick comparator. */
  private drivePia0Pins(): void {
    const { pia0, keyboard, analog } = this;
    const pa = (pia0.ora & pia0.ddra) | (~pia0.ddra & 0xFF);
    const pb = (pia0.orb & pia0.ddrb) | (~pia0.ddrb & 0xFF);
    const rows = keyboard.rowsFor(pb) & ~analog.fireRows & 0x7F;
    pia0.portAInput = rows | (analog.comparator(this.muxSelect, this.dacCode) ? 0x80 : 0);
    pia0.portBInput = keyboard.columnsFor(pa);
  }

  /** SEL1 (PIA 0 CA2) and SEL2 (PIA 0 CB2) as the multiplexer's channel. */
  get muxSelect(): number {
    return (this.pia0.ca2 ? 1 : 0) | (this.pia0.cb2 ? 2 : 0);
  }

  /** The 6-bit DAC: PIA 1 PA2-PA7. */
  get dacCode(): number {
    return (this.pia1.outputPins(0) >> 2) & 0x3F;
  }

  /** Recompute the sound output after a write that may have moved the DAC,
   *  the select lines, SNDEN (PIA 1 CB2) or the single-bit sound (PB1). */
  private updateSound(): void {
    this.soundBit = (this.pia1.outputPins(1) >> 1) & 1;
    const sel = this.muxSelect, snden = this.pia1.cb2;
    this.tapeAudible = sel === 1 && snden;
    this.muxLevel = samMuxLevel(sel, snden, this.dacCode, this.cassette.level ? 1 : 0, 0);
  }

  /** PIA 1 port B onto the VDG's mode pins. An undriven line reads low. */
  private updateVdgPins(): void {
    const pb = this.pia1.outputPins(1);
    const vdg = this.vdg;
    vdg.css = (pb & 0x08) !== 0;
    vdg.gm0 = (pb & 0x10) !== 0;
    vdg.gm1 = (pb & 0x20) !== 0;
    vdg.gm2 = (pb & 0x40) !== 0;
    vdg.ag = (pb & 0x80) !== 0;
  }

  /** Choose the television's artifact colours, on the picture shown too. */
  protected setArtifact(artifact: SamArtifact): void {
    if (this.video.setArtifact(artifact, this.vdg)) this.pictureChanged();
  }

  protected updateInterrupts(): void {
    this.cpu.setIRQ(this.pia0.irq);
    this.cpu.setFIRQ(this.pia1.irq);
  }

  attachHost(host: MachineHost): void { this.host = host; }

  // ── Cartridge port ────────────────────────────────────────────────────
  /** Plug in a cartridge and power-cycle. Returns false for an image the
   *  port cannot take (empty, or over 16K), or while the disk controller
   *  fills the port. */
  insertCartridge(data: Uint8Array, name: string, autostart = true): boolean {
    if (data.length === 0 || data.length > this.maxCartridgeBytes) return false;
    if (this.cartridgeBusy) return false;
    this.powerCycle(() => {
      this.memory.insertCartridge(data);
      this.cartridgeName = name;
      this.cartAutostart = autostart;
    });
    this.setStatus(`Cartridge: ${name}`);
    return true;
  }

  ejectCartridge(): void {
    if (this.cartridgeBusy) return;
    this.powerCycle(() => {
      this.memory.ejectCartridge();
      this.cartridgeName = '';
      this.cartAutostart = false;
    });
    this.setStatus('Cartridge ejected');
  }

  /** Switch off, make `change`, switch on: RAM loses its contents, so Color
   *  BASIC cold-starts. */
  protected powerCycle(change: () => void): void {
    const wasActive = this.running || this.starting;
    this.stop();
    change();
    this.memory.ram.fill(0);
    this.reset();
    if (wasActive) void this.start();
  }

  // ── Joysticks ─────────────────────────────────────────────────────────
  /** A direction or fire button: player 0 is the right joystick, 1 the left. */
  joystickPress(dir: string, pressed: boolean, player: number): void {
    if (dir === 'fire') { this.analog.setFire(player, pressed); return; }
    this.analog.sticks.press(dir, pressed, player);
  }

  /** A gamepad's proportional axis (-1 left/up … +1 right/down). */
  joystickAnalog(axis: 'x' | 'y', value: number, player: number): void {
    this.analog.sticks.analog(axis, value, player);
  }

  releaseJoysticks(): void { this.analog.reset(); }

  applySettings(view: SettingsView): void {
    this.audio.setVolume(view.get('volume', 70) / 100);
    this.tapeTurboEnabled = view.get('tape-turbo-load', true);
  }

  setBorderSize(mode: BorderMode): void {
    const frac = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(SAM_BORDER_LEFT * (1 - frac));
    const cropY = Math.round(SAM_BORDER_TOP * (1 - frac));
    this.display?.setViewport(
      cropX, cropY, SAM_SCREEN_WIDTH - cropX * 2, SAM_SCREEN_HEIGHT - cropY * 2,
    );
  }

  reset(): void {
    this.stop();
    this.resetHardware();
    this.resetFrameCount();
    this.setStatus('Reset');
  }

  /** The reset button: the CPU, PIAs and SAM restart; RAM is kept, so Color
   *  BASIC warm-starts when its reset flag survives. */
  protected resetHardware(): void {
    this.cancelPaste();
    this.cassette.reset();
    this.sam.reset();
    this.pia0.reset();
    this.pia1.reset();
    this.vdg.reset();
    this.updateVdgPins();
    this.updateSound();
    this.cpu.reset();
    this.keyboard.releaseAll();
    this.nextLine = 0;
    this.hsRiseT = -1;
    this.midFrame = false;
    // HS and FS idle high: prime the PIA inputs (no flag while CR is clear).
    this.pia0.setCA1(true);
    this.pia0.setCB1(true);
    this.updateInterrupts();
    this.activity.keyboardReads = 0;
    this.mixer.reset();
    this.audio.reset();
    this.needsDisplay = true;
  }

  /** The frame grid, the beam and the interrupt log measure time on the
   *  half-cycle clock, not in CPU cycles. */
  protected override cpuCycles(): number { return this.clock; }

  get hardwareColors(): HardwareColors | undefined { return [...new Set(SAM_PALETTE)]; }
  protected framePixels(): Uint8Array { return this.video.pixels; }
  protected inTurbo(): boolean { return this.turbo || this.cassette.turboActive; }
  protected override exitTurbo(): void { this.mixer.reset(); }

  // ── Beam ──────────────────────────────────────────────────────────────
  beam(): BeamPos { return this.gridBeam(); }
  /** Process the line starts (HS, the active line, FS) and HS rises the CPU
   *  has reached. */
  protected runLineEvents(): void {
    const now = this.clock;
    const base = this.frameStartT;
    for (;;) {
      if (this.hsRiseT >= 0 && this.hsRiseT <= now) {
        this.hsRiseT = -1;
        this.pia0.setCA1(true);
        continue;
      }
      if (this.nextLine >= this.fieldLines) break;
      const t = base + this.nextLine * SAM_CLOCK_PER_LINE;
      if (t > now) break;
      this.lineStart(this.nextLine++);
      this.hsRiseT = t + SAM_HS_LOW_CLOCKS;
    }
    this.updateInterrupts();
  }

  protected lineStart(line: number): void {
    this.pia0.setCA1(false);
    if (this.cartAutostart) {
      this.pia1.setCB1(false);
      this.pia1.setCB1(true);
    }
    if (line === 0) this.sam.startField();
    if (line < SAM_ACTIVE_LINES) {
      this.video.activeLine(line, this.vdg, this.sam, this.memory.ram);
    } else if (line === SAM_ACTIVE_LINES) {
      this.pia0.setCB1(false);
    } else if (line === this.fsHighLine) {
      this.pia0.setCB1(true);
    }
  }

  protected stepCpu(): void {
    this.cpu.step();
    this.runLineEvents();
  }

  protected beginField(): void {}

  stepInstruction(): void {
    this.beforeInsn(this.cpu.pc);
    this.stepCpu();
    this.afterInsn();
    this.needsDisplay = true;
  }

  /** Counts the frames run, so the TEXT overlay can tell a fresh picture
   *  from the one it has already blanked. */
  framesDrawn = 0;

  protected runFrame(): void {
    this.framesDrawn++;
    const skipAudio = this.speedMultiplier !== 1 || this.cassette.turboActive;
    if (!this.openFrame(SAM_CLOCK_PER_LINE * this.fieldLines)) {
      this.cassette.frameTick(this.tapeTurboEnabled);
      this.nextLine = 0;
      this.lastKeyboardReads = this.activity.keyboardReads;
      this.activity.keyboardReads = 0;
      this.beginField();
      this.feedPaste();
    }
    this.memWatchHit = null;
    const endT = this.frameEndT;
    this.runLineEvents();

    while (this.clock < endT) {
      if (this.checkStops(this.cpu.pc)) {
        this.midFrame = true;
        this.needsDisplay = true;
        return;
      }
      const before = this.clock;
      this.beforeInsn(this.cpu.pc);
      this.stepCpu();
      const stopped = this.afterInsn();
      if (!skipAudio) {
        const elapsed = this.clock - before;
        if (this.tapeAudible) {
          this.cassette.advanceTo(this.clock);
          this.muxLevel = this.cassette.level ? 0.5 : -0.5;
        }
        this.mixer.accumulate(this.soundBit, elapsed);
        this.mixer.accumulateAux(this.muxLevel, elapsed);
        this.mixer.generateSamples(this.audio, null, false);
      }
      if (stopped) {
        this.midFrame = true;
        this.needsDisplay = true;
        return;
      }
    }
    this.cassette.advanceTo(this.clock);
    this.needsDisplay = true;
  }

  // Native snapshots. Boards append their own peripheral sections.
  /** Write the machine's sections. */
  saveState(w: StateWriter, _withMedia: boolean): void {
    this.completeFrame();
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameStartT); w.f64(this.frameEndT); w.f64(this.frameNumber);
      w.f64(this.clock); w.u16(this.nextLine); w.f64(this.hsRiseT);
    });
    w.section('SAM ', () => this.sam.saveState(w));
    w.section('PIA0', () => this.pia0.saveState(w));
    w.section('PIA1', () => this.pia1.saveState(w));
    w.section('VDG ', () => this.vdg.saveState(w));
    w.section('MEM ', () => w.raw(this.memory.ram));
    w.section('CART', () => {
      const fitted = this.cartridgeName !== '';
      w.bool(fitted);
      if (fitted) {
        w.str(this.cartridgeName);
        w.bool(this.cartAutostart);
        w.raw(this.memory.cartRom);
      }
    });
    w.section('JOY ', () => this.analog.saveState(w));
  }

  /** Restore a state written by {@link saveState}. The frame loop must be stopped. */
  loadState(r: StateReader): void {
    this.cancelPaste();
    this.cpu.loadState(r.section('CPU '));
    {
      const s = r.section('MACH');
      this.frameStartT = s.f64(); this.frameEndT = s.f64(); this.frameNumber = s.f64();
      this.clock = s.f64(); this.nextLine = s.u16(); this.hsRiseT = s.f64();
    }
    this.sam.loadState(r.section('SAM '));
    this.pia0.loadState(r.section('PIA0'));
    this.pia1.loadState(r.section('PIA1'));
    this.vdg.loadState(r.section('VDG '));
    r.section('MEM ').rawInto(this.memory.ram);
    {
      const s = r.section('CART');
      if (s.bool()) {
        this.cartridgeName = s.str();
        this.cartAutostart = s.bool();
        s.rawInto(this.memory.cartRom);
      } else {
        this.cartridgeName = '';
        this.cartAutostart = false;
        this.memory.ejectCartridge();
      }
    }
    this.analog.loadState(r.section('JOY '));
    this.updateVdgPins();
    this.updateSound();
    this.cassette.motor = this.pia1.ca2;
    this.cassette.rebase(this.clock);
    this.updateInterrupts();
    this.midFrame = false;
    this.clearInterrupts();
    this.keyboard.releaseAll();
    this.audio.reset();
    this.mixer.reset();
    this.needsDisplay = true;
  }

  // ── Paste (typed listings) ────────────────────────────────────────────
  /** Allow a following paste (e.g. CLOAD) to follow a media setup
   * command even when both are submitted before the next frame. */
  protected queueSetupCommand(command: string): void {
    this.typeText(command + '\n');
    this.setupPending = true;
  }

  /** Queue `text` at the keyboard, one key at a time. Newlines are ENTER. */
  typeText(text: string): number {
    const keys = [...text.replace(/\r\n?/g, '\n')]
      .filter((ch) => ch === '\n' || this.keyboardTypes(ch));
    if (this.setupPending && this.pasteRemaining) {
      this.paste = this.paste.concat(keys);
      this.setupPending = false;
      return keys.length;
    }
    this.cancelPaste();
    this.paste = keys;
    this.pasteAt = 0;
    this.pasteHold = 0;
    this.pasteGap = 4;
    return keys.length;
  }

  private keyboardTypes(ch: string): boolean {
    return this.keyboard.characters[ch] !== undefined || this.keyboard.characters[ch.toUpperCase()] !== undefined;
  }

  get pasteRemaining(): number { return this.paste.length - this.pasteAt; }

  cancelPaste(): void {
    this.setupPending = false;
    if (this.pasteHold > 0) this.keyboard.releaseAll();
    this.paste = [];
    this.pasteAt = 0;
    this.pasteHold = 0;
    this.pasteGap = 0;
    this.pasteWait = 0;
    this.pasteHeldEnter = false;
  }

  private feedPaste(): void {
    if (this.pasteHold > 0) {
      if (--this.pasteHold === 0) {
        this.keyboard.releaseAll();
        this.pasteGap = this.pasteHeldEnter ? PASTE_ENTER_GAP_FRAMES : PASTE_GAP_FRAMES;
      }
      return;
    }
    if (this.pasteGap > 0) {
      if (--this.pasteGap === 0) this.pasteWait = this.pasteHeldEnter ? PASTE_ENTER_WAIT_FRAMES : 0;
      return;
    }
    if (this.pasteWait > 0 && this.lastKeyboardReads === 0) { this.pasteWait--; return; }
    this.pasteWait = 0;
    if (this.pasteAt >= this.paste.length) return;
    const ch = this.paste[this.pasteAt++];
    this.pasteHeldEnter = ch === '\n';
    if (ch === '\n') this.keyboard.setCell(ENTER[0], ENTER[1], true);
    else this.keyboard.pressChar(ch);
    this.pasteHold = PASTE_HOLD_FRAMES;
  }

  // ── Debug / OCR surface ───────────────────────────────────────────────
  /** The 32x16 text screen the SAM is showing, as ASCII. Empty while the VDG
   *  is in a graphics mode. */
  ocrScreenForMcp(_mode?: string): string {
    if (this.vdg.graphics || this.vdg.gm0 || this.sam.bytesPerRow !== 32) return '';
    return cocoScreenText(this.memory.ram, this.sam.displayBase, this.sam.linesPerRow);
  }

  /** The text screen for the TEXT overlay, each cell's ink read off the
   *  picture (the VDG's colour set and INV decide it). Nothing in graphics
   *  modes. */
  ocrScreenStyled(): OcrResult {
    const cells = cocoScreenCells(this.memory.ram, this.sam.displayBase, this.sam.linesPerRow);
    if (this.vdg.graphics || this.vdg.gm0 || this.sam.bytesPerRow !== 32) {
      cells.mask.fill(false);
      cells.chars.fill(' ');
    }
    const px = this.video.pixels32;
    const ink = (i: number): string => {
      const x0 = SAM_BORDER_LEFT + (i % SAM_TEXT_COLS) * 8;
      const y0 = SAM_BORDER_TOP + Math.floor(i / SAM_TEXT_COLS) * 12;
      const paper = px[y0 * SAM_SCREEN_WIDTH + x0];
      for (let y = 0; y < 12; y++) {
        for (let x = 0; x < 8; x++) {
          const c = px[(y0 + y) * SAM_SCREEN_WIDTH + x0 + x];
          if (c !== paper) return cssColour(c);
        }
      }
      return cssColour(paper ^ 0x00FFFFFF);
    };
    return cocoOcrResult(cells, ink);
  }

  /** Paint the cells the TEXT overlay has taken over in their own paper. */
  blankTextCells(result: OcrResult): void {
    const px = this.video.pixels32;
    for (let i = 0; i < result.mask.length; i++) {
      if (!result.mask[i]) continue;
      const x0 = SAM_BORDER_LEFT + (i % SAM_TEXT_COLS) * 8;
      const y0 = SAM_BORDER_TOP + Math.floor(i / SAM_TEXT_COLS) * 12;
      const paper = px[y0 * SAM_SCREEN_WIDTH + x0];
      for (let y = 0; y < 12; y++) {
        const at = (y0 + y) * SAM_SCREEN_WIDTH + x0;
        px.fill(paper, at, at + 8);
      }
    }
    this.display?.updateTexture(this.video.pixels);
  }

  /** Where the TEXT overlay's grid sits in the frame, when it does not fill
   *  the descriptor's active area; the 6847's always does. */
  get textField(): SamTextField | undefined { return undefined; }

  /** BASIC workspace in CPU address order. */
  basicRam(): Uint8Array { return this.memory.ram; }

  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.ram.slice(), filename: `${this.model}-ram.bin` };
  }

  protected override peekOpcode(addr: number): number { return this.memory.peekByte(addr); }
}

/** A text grid's place in the frame buffer, in buffer pixels. */
export interface SamTextField { x: number; y: number; width: number; height: number }

export function cssColour(c: number): string {
  return `#${[c & 0xFF, (c >>> 8) & 0xFF, (c >>> 16) & 0xFF].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
