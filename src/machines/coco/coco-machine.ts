/**
 * Tandy TRS-80 Color Computer 2 motherboard.
 *
 * An MC6809E clocked by an MC6883 SAM, 64K of dynamic RAM, an MC6847 VDG and
 * two MC6821 PIAs. See docs/plans/coco.md.
 *
 * PIA 0 ($FF00) joins the keyboard matrix (rows on port A, columns on port B)
 * and takes the VDG's HS on CA1 and FS on CB1; its interrupt line is the
 * CPU's IRQ, which Color BASIC's 60 Hz TIMER runs off. PIA 1 ($FF20) holds
 * the DAC and cassette lines on port A and the VDG mode pins on port B
 * (PB3 CSS, PB4 GM0 and INT/EXT, PB5 GM1, PB6 GM2, PB7 A/G); its interrupt
 * line is FIRQ. Each display byte's bit 7 drives the VDG's A/S pin and bit 6
 * its INV pin.
 *
 * The frame loop runs the 262-line NTSC field on a clock of SAM half-cycles
 * (8 master ticks, 114 a line). Each CPU bus cycle adds 2 at the slow rate
 * and 1 at the fast one, as the SAM's rate bits and the address decide, so
 * the POKE 65495 (address-dependent) and POKE 65497 (fast) speed-ups run
 * more instructions in the same field. At each line start HS falls (rising
 * again 8 half-cycles later), an active line is drawn from the SAM's display
 * counter, and FS falls after the last active line. UNVERIFIED: in the fast
 * rate a real CoCo 2's SAM stops feeding the VDG and refreshing RAM; here the
 * picture and RAM carry on.
 *
 * Sound and the joysticks go through the analogue board (analog.ts): the
 * multiplexer's output (the DAC for SOUND and PLAY) gated by SNDEN plays on the
 * mixer's DAC channel, the single-bit sound (PIA 1 PB1) on its beeper channel,
 * and PIA 0 PA7 compares the selected joystick axis with the DAC.
 *
 * The cassette (cassette.ts) runs off PIA 1: CA2 is the motor relay, PA0 the
 * tape input, and the DAC its output, which CSAVE writes a sine wave through.
 *
 * A Program Pak plugs into the cartridge port: its ROM fills $C000-$FEFF,
 * and an autostart pak ties the CART line (PIA 1 CB1) to the Q clock. Color
 * BASIC enables that edge as FIRQ at reset ($A00F) and its FIRQ handler
 * ($A0F6) restarts into the cartridge, so here CART rises once a line while
 * an autostart pak is in.
 *
 * The FD-500 disk controller (fd500.ts) is a cartridge too: fitted, it fills
 * the port, Disk BASIC sits in the $C000 window, and its WD1793 and drive latch
 * answer in the port's I/O space ($FF40-$FF5F). Extended BASIC's cold start
 * finds Disk BASIC by the "DK" at $C000 ($80A9), so it has no CART line.
 */

import { MC6809 } from '@/cores/mc6809.ts';
import { M6820 } from '@/cores/m6820.ts';
import {
  MC6847_PIN_AS, MC6847_PIN_INTEXT, MC6847_PIN_INV, Mc6847, mc6847Colour,
} from '@/cores/mc6847.ts';
import { Mc6883 } from '@/cores/mc6883.ts';
import { Audio } from '@/audio.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { M6809MachineBase } from '@/machines/shared/m6809-machine-base.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import { M6809Trace } from '@/debug/m6809/trace.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  AuxRomRequest, BorderMode, Machine, MachineDescriptor, MachineHost, MachineKind, SettingsView,
} from '@/machines/machine.ts';
import { resolveDriveCount } from '@/machines/shared/drive-count.ts';
import { cocoModelInfo, type CocoModel } from './models.ts';
import {
  COCO_ACTIVE_LINES, COCO_BORDER_LEFT, COCO_BORDER_TOP, COCO_CLOCK_HZ,
  COCO_CLOCK_PER_LINE, COCO_CPU_CLOCK, COCO_FRAME_HZ,
  COCO_FS_HIGH_LINE, COCO_FS_LOW_LINE, COCO_HS_LOW_CLOCKS, COCO_LINES_PER_FRAME,
  COCO_SCREEN_HEIGHT, COCO_SCREEN_WIDTH, COCO_TEXT_COLS,
  COCO_TSTATES_PER_FRAME,
} from './constants.ts';
import { CocoMemory } from './memory.ts';
import { cocoOcrResult, cocoScreenCells, cocoScreenText } from '@/ocr/coco.ts';
import type { OcrResult } from '@/ocr/ocr.ts';
import { COCO_CHAR_KEYS, COCO_ENTER, CocoKeyboard } from './keyboard.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import { cocoChips } from './chip-dump.ts';
import { CocoVideo } from './video.ts';
import { CocoAnalog, cocoMuxLevel } from './analog.ts';
import { CocoCassette } from './cassette.ts';
import { cocoBlkinAddress, cocoFastBlkin } from './fast-load.ts';
import { COCO_DRIVES, CocoFd500 } from './fd500.ts';
import { cocoDiskAuxRom } from './aux-roms.ts';
import { cocoDescriptor } from './meta.ts';
import { createCocoServices, type CocoServices } from './services/index.ts';

/** The VDG's colours with the CoCo's dark text paper: the Motorola table's
 *  slot 12 (dark green) and 14 (dark orange) as a television shows them. */
const COCO_PALETTE = Uint32Array.from([
  mc6847Colour(0x30, 0xd2, 0x00), mc6847Colour(0xc1, 0xe5, 0x00),
  mc6847Colour(0x4c, 0x3a, 0xb4), mc6847Colour(0x9a, 0x32, 0x36),
  mc6847Colour(0xbf, 0xc8, 0xad), mc6847Colour(0x41, 0xaf, 0x71),
  mc6847Colour(0xc8, 0x4e, 0xf0), mc6847Colour(0xd4, 0x7f, 0x00),
  mc6847Colour(0x26, 0x30, 0x16), mc6847Colour(0x30, 0xd2, 0x00),
  mc6847Colour(0x26, 0x30, 0x16), mc6847Colour(0xbf, 0xc8, 0xad),
  mc6847Colour(0x00, 0x40, 0x00), mc6847Colour(0x30, 0xd2, 0x00),
  mc6847Colour(0x40, 0x14, 0x00), mc6847Colour(0xff, 0xb7, 0x00),
]);

/** PIA 1 PB2 senses the RAM chips; on a 64K board it follows PIA 0 PB6
 *  (Color BASIC's reset code reads it with PIA 0 PB at $F8, then at $00, and
 *  sets the SAM to 64K when it reads 1 then 0). */
const PB6 = 0x40;
const PB2 = 0x04;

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

/** No sound chip yet; this gives the frame loop a chip to size. */
class NoSound {
  setSampleRate(_rate: number): void {}
}

export class CocoMachine extends M6809MachineBase implements Machine {
  readonly kind: MachineKind = 'coco';
  readonly model: CocoModel;
  host: MachineHost | null = null;
  readonly services: CocoServices;

  readonly cpu = new MC6809();
  readonly sam = new Mc6883();
  readonly memory: CocoMemory = this.createMemory();
  readonly pia0 = new M6820();
  readonly pia1 = new M6820();
  readonly vdg = new Mc6847();
  readonly keyboard = new CocoKeyboard();
  readonly video = new CocoVideo();
  readonly analog = new CocoAnalog();
  readonly cassette = new CocoCassette(COCO_CLOCK_HZ);
  readonly fd500 = new CocoFd500(this.cpu);
  readonly mixer = new AudioMixer(COCO_CLOCK_HZ);
  readonly audio = new Audio();
  display: IScreenRenderer | null;

  /** The sound output's two parts, recomputed when a PIA write moves one of
   *  their lines: the single-bit sound and the multiplexer's signed level. */
  private soundBit = 0;
  private muxLevel = 0;
  /** The multiplexer routes the tape to the speaker (channel 1 with SNDEN),
   *  so its level is followed every instruction rather than on writes. */
  private tapeAudible = false;

  /** The Program Pak in the cartridge port ('' with none), and whether it
   *  pulses CART to start itself. */
  cartridgeName = '';
  /** Run flat out while a tape is read ('tape-turbo-load'). */
  private tapeTurboEnabled = true;
  /** Read cassette blocks at once ('tape-instant-rom', fast-load.ts). */
  private tapeFastRom = true;
  /** Color BASIC's block reader (BLKIN), or -1 for a ROM we do not know. */
  private blkinAddr = -1;
  protected cartAutostart = false;

  /** The Peripherals pane's disk controller switch. The controller is in the
   *  port once its ROM is in too (see fdcPresent). */
  fdcFitted = false;
  /** Drives on the controller's cable (the Drives pane's count). */
  driveCount = COCO_DRIVES;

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
  private pasteHold = 0;
  private pasteGap = 0;
  private pasteHeldEnter = false;
  /** Frames the next key has waited for BASIC to read the keyboard. */
  private pasteWait = 0;
  /** Keyboard reads in the last whole frame. */
  private lastKeyboardReads = 0;

  protected readonly audioChip = new NoSound();
  protected override get frameHz(): number { return COCO_FRAME_HZ; }
  /** The field's length in lines (the CoCo 3's GIME has one more). */
  protected get fieldLines(): number { return COCO_LINES_PER_FRAME; }

  /** The board's address decode. Called while the fields are set up, before
   *  the constructor runs: it may use `sam` and nothing else. */
  protected createMemory(): CocoMemory { return new CocoMemory(this.sam); }
  /** The largest Program Pak the cartridge port can show. */
  protected get maxCartridgeBytes(): number { return 0x4000; }

  get descriptor(): MachineDescriptor { return cocoDescriptor(this.model); }
  get pixels(): Uint8Array { return this.video.pixels; }
  get frameWidth(): number { return COCO_SCREEN_WIDTH; }
  get frameHeight(): number { return COCO_SCREEN_HEIGHT; }
  get tStatesPerFrame(): number { return COCO_TSTATES_PER_FRAME; }
  get cpuClockHz(): number { return COCO_CPU_CLOCK; }

  constructor(model: CocoModel, display?: IScreenRenderer | null) {
    super();
    this.model = model;
    this.display = display ?? null;
    const { cpu, memory, sam, vdg } = this;
    vdg.palette.set(COCO_PALETTE);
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
    this.services = createCocoServices(this);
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
    memory.scsRead = (addr) => (this.fdcPresent ? this.fd500.read(addr, this.clock) : 0xFF);
    memory.scsPeek = (addr) => (this.fdcPresent ? this.fd500.peek(addr) : 0xFF);
    memory.scsWrite = (addr, value) => { if (this.fdcPresent) this.fd500.write(addr, value, this.clock); };
    memory.pia1Read = (reg) => { this.drivePia1Pins(); return pia1.read(reg); };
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
    this.muxLevel = cocoMuxLevel(sel, snden, this.dacCode, this.cassette.level ? 1 : 0, 0);
  }

  /** PIA 1's inputs: the cassette comparator on PA0 (high with no tape
   *  moving); PB0 (RS-232 in) idles high; PB2 is the 64K RAM sense. */
  private drivePia1Pins(): void {
    const { pia0, pia1, cassette } = this;
    const pb6 = (pia0.orb & pia0.ddrb & PB6) !== 0 || (pia0.ddrb & PB6) === 0;
    cassette.advanceTo(this.clock);
    pia1.portAInput = !cassette.running || cassette.level ? 0xFF : 0xFE;
    pia1.portBInput = pb6 ? 0xFF : (0xFF & ~PB2);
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

  protected updateInterrupts(): void {
    this.cpu.setIRQ(this.pia0.irq);
    this.cpu.setFIRQ(this.pia1.irq);
  }

  attachHost(host: MachineHost): void { this.host = host; }

  // ── Cartridge port ────────────────────────────────────────────────────
  /** Plug in a Program Pak and power-cycle. Returns false for an image the
   *  port cannot take (empty, or over 16K), or while the disk controller
   *  fills the port. */
  insertCartridge(data: Uint8Array, name: string, autostart = true): boolean {
    if (data.length === 0 || data.length > this.maxCartridgeBytes) return false;
    // The disk controller fills the port (the callers say so).
    if (this.fdcPresent) return false;
    this.powerCycle(() => {
      this.memory.insertCartridge(data);
      this.cartridgeName = name;
      this.cartAutostart = autostart;
    });
    this.setStatus(`Cartridge: ${name}`);
    return true;
  }

  ejectCartridge(): void {
    if (this.fdcPresent) return;
    this.powerCycle(() => {
      this.memory.ejectCartridge();
      this.cartridgeName = '';
      this.cartAutostart = false;
    });
    this.setStatus('Cartridge ejected');
  }

  /** Switch off, make `change`, switch on: RAM loses its contents, so Color
   *  BASIC cold-starts. */
  private powerCycle(change: () => void): void {
    const wasActive = this.running || this.starting;
    this.stop();
    change();
    this.memory.ram.fill(0);
    this.reset();
    if (wasActive) void this.start();
  }

  // ── Disk controller ───────────────────────────────────────────────────
  /** The controller is in the cartridge port: switched on, with its ROM. */
  get fdcPresent(): boolean { return this.fdcFitted && this.fd500.romLoaded; }

  /** Plug the controller in or take it out, with the power off: Extended
   *  BASIC only looks for Disk BASIC at a cold start. Fitting it takes out
   *  any Program Pak. */
  setFdcFitted(on: boolean): void {
    if (on === this.fdcFitted) return;
    this.powerCycle(() => {
      this.fdcFitted = on;
      if (on) { this.cartridgeName = ''; this.cartAutostart = false; }
      this.syncCartridgePort();
    });
  }

  /** Disk BASIC's ROM has arrived. */
  loadDiskRom(data: Uint8Array): void {
    this.fd500.loadRom(data);
    this.syncCartridgePort();
  }

  /** Put Disk BASIC in the $C000 window while the controller is in. */
  private syncCartridgePort(): void {
    if (this.fdcPresent) this.memory.insertCartridge(this.fd500.rom);
    else if (this.cartridgeName === '') this.memory.ejectCartridge();
  }

  /** Configure the controller from settings; its ROM is returned for the
   *  shell to fetch before the machine is reset. */
  prepare(view: SettingsView): AuxRomRequest[] {
    this.driveCount = resolveDriveCount(view, 'coco', COCO_DRIVES);
    const fdc = this.fd500.fdc;
    for (let u = 0; u < COCO_DRIVES; u++) {
      fdc.connected[u] = u < this.driveCount;
      fdc.writeProtect[u] = view.get(`write-protect-${'abcd'[u]}`, false);
    }
    this.fdcFitted = view.get('coco-fdc', false);
    if (this.fdcFitted) { this.cartridgeName = ''; this.cartAutostart = false; }
    this.syncCartridgePort();
    return this.fdcFitted && !this.fd500.romLoaded ? [cocoDiskAuxRom(this)] : [];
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

  loadROM(data: Uint8Array): void {
    if (!this.memory.loadRom(data)) {
      this.setStatus(`CoCo ROM image has an unrecognised size (${data.length} bytes)`);
      return;
    }
    this.blkinAddr = cocoBlkinAddress(this.memory.basicRom);
    this.setStatus(`${cocoModelInfo(this.model).label} ROM loaded (${data.length} bytes)`);
  }

  applySettings(view: SettingsView): void {
    this.audio.setVolume(view.get('volume', 70) / 100);
    const artifact = view.get<string>('coco-artifact', 'red-blue');
    this.video.artifact = artifact === 'off' || artifact === 'blue-red' ? artifact : 'red-blue';
    this.tapeTurboEnabled = view.get('tape-turbo-load', true);
    this.tapeFastRom = view.get('tape-instant-rom', true);
    // The pane's reset turns the switch off under a fitted controller: take it
    // out (fitting is prepare()'s job, as it needs the ROM).
    if (this.fdcFitted && !view.get('coco-fdc', false)) this.setFdcFitted(false);
  }

  setBorderSize(mode: BorderMode): void {
    const frac = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(COCO_BORDER_LEFT * (1 - frac));
    const cropY = Math.round(COCO_BORDER_TOP * (1 - frac));
    this.display?.setViewport(
      cropX, cropY, COCO_SCREEN_WIDTH - cropX * 2, COCO_SCREEN_HEIGHT - cropY * 2,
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
    this.fd500.reset();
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

  protected framePixels(): Uint8Array { return this.video.pixels; }
  protected inTurbo(): boolean { return this.turbo || this.cassette.turboActive; }
  protected override exitTurbo(): void { this.mixer.reset(); }

  // ── Beam ──────────────────────────────────────────────────────────────
  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: COCO_CLOCK_PER_LINE,
      linesPerFrame: COCO_LINES_PER_FRAME,
      displayStart: 0,
      note: 'Time is in SAM half-cycles (8 master ticks, 1.79 MHz): a CPU cycle is 2 at the slow rate and 1 at the fast rate. The 6847 field is 262 lines of 114. Line 0 is the first of the 192 active lines; FS (PIA 0 CB1) is low from line 192 to 223, and HS (PIA 0 CA1) is low for the first 8 half-cycles of each line.',
    };
  }

  /** Process the line starts (HS, the active line, FS) and HS rises the CPU
   *  has reached. */
  private runLineEvents(): void {
    const now = this.clock;
    const base = this.frameStartT;
    for (;;) {
      if (this.hsRiseT >= 0 && this.hsRiseT <= now) {
        this.hsRiseT = -1;
        this.pia0.setCA1(true);
        continue;
      }
      if (this.nextLine >= this.fieldLines) break;
      const t = base + this.nextLine * COCO_CLOCK_PER_LINE;
      if (t > now) break;
      this.lineStart(this.nextLine++);
      this.hsRiseT = t + COCO_HS_LOW_CLOCKS;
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
    if (line < COCO_ACTIVE_LINES) {
      this.video.activeLine(line, this.vdg, this.sam, this.memory.ram);
    } else if (line === COCO_FS_LOW_LINE) {
      this.pia0.setCB1(false);
    } else if (line === COCO_FS_HIGH_LINE) {
      this.pia0.setCB1(true);
    }
  }

  /** One instruction (or interrupt entry, or halted cycle) with the line
   *  events and interrupt lines brought up to date. */
  private stepCpu(): void {
    if (this.cpu.pc === this.blkinAddr && this.tapeFastRom && this.fastBlkin()) {
      this.runLineEvents();
      return;
    }
    this.cpu.step();
    if (this.fdcPresent) this.fd500.tick(this.clock);
    this.runLineEvents();
  }

  /** BLKIN at once, when the CPU is about to run it (not take an interrupt
   *  first) and the code there is still Color BASIC's. */
  private fastBlkin(): boolean {
    if (this.cpu.halted || this.cpu.interruptPending()) return false;
    const at = this.blkinAddr;
    for (let i = 0; i < 3; i++) if (this.memory.peekByte(at + i) !== this.memory.basicRom[at - 0xA000 + i]) return false;
    return cocoFastBlkin(this);
  }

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
    if (!this.openFrame(COCO_CLOCK_PER_LINE * this.fieldLines)) {
      this.cassette.frameTick(this.tapeTurboEnabled);
      this.nextLine = 0;
      this.lastKeyboardReads = this.activity.keyboardReads;
      this.activity.keyboardReads = 0;
      this.fd500.accesses = 0;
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

  // ── Snapshots (snapshots/coco-state.ts) ───────────────────────────────
  stateRomCrcs(): number[] {
    return [crc32(this.memory.extBasicRom), crc32(this.memory.basicRom)];
  }

  /** Write the machine's sections. The cassette is not state; the disks are,
   *  when the controller is in (a disk mid-write must match its controller). */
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
    w.section('FDC ', () => {
      w.bool(this.fdcPresent);
      if (!this.fdcPresent) return;
      w.u32(crc32(this.fd500.rom));
      this.fd500.saveState(w);
      this.services.disks.saveState(w);
    });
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
    {
      const s = r.section('FDC ');
      if (s.bool()) {
        if (!this.fdcPresent) throw new Error('This snapshot has the disk controller in: fit it in the Peripherals pane first');
        s.u32(); // Disk BASIC's CRC: a different ROM is the user's choice, as for the system ROM
        this.fd500.loadState(s);
        this.services.disks.loadState(s);
      } else if (this.fdcPresent) {
        throw new Error('This snapshot was taken without the disk controller: take it out in the Peripherals pane first');
      }
      this.syncCartridgePort();
    }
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
  /** Queue `text` at the keyboard, one key at a time. Newlines are ENTER. */
  typeText(text: string): number {
    const keys = [...text.replace(/\r\n?/g, '\n')]
      .filter((ch) => ch === '\n' || this.keyboardTypes(ch));
    this.paste = keys;
    this.pasteAt = 0;
    this.pasteHold = 0;
    this.pasteGap = 4;
    return keys.length;
  }

  private keyboardTypes(ch: string): boolean {
    return COCO_CHAR_KEYS[ch] !== undefined || COCO_CHAR_KEYS[ch.toUpperCase()] !== undefined;
  }

  get pasteRemaining(): number { return this.paste.length - this.pasteAt; }

  cancelPaste(): void {
    this.paste = [];
    this.pasteAt = 0;
    this.pasteHold = 0;
    this.pasteGap = 0;
    this.pasteWait = 0;
    this.keyboard.releaseAll();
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
    if (ch === '\n') this.keyboard.setCell(COCO_ENTER[0], COCO_ENTER[1], true);
    else this.keyboard.pressChar(ch);
    this.pasteHold = PASTE_HOLD_FRAMES;
  }

  // ── Debug / OCR surface ───────────────────────────────────────────────
  /** The 32x16 text screen the SAM is showing, as ASCII. Empty while the VDG
   *  is in a graphics mode. */
  ocrScreenForMcp(_mode?: string): string {
    if (this.vdg.graphics) return '';
    return cocoScreenText(this.memory.ram, this.sam.displayBase);
  }

  /** The text screen for the TEXT overlay, each cell's ink read off the
   *  picture (the VDG's colour set and INV decide it). Nothing in graphics
   *  modes. */
  ocrScreenStyled(): OcrResult {
    const cells = cocoScreenCells(this.memory.ram, this.sam.displayBase);
    if (this.vdg.graphics) cells.mask.fill(false);
    const px = this.video.pixels32;
    const ink = (i: number): string => {
      const x0 = COCO_BORDER_LEFT + (i % COCO_TEXT_COLS) * 8;
      const y0 = COCO_BORDER_TOP + Math.floor(i / COCO_TEXT_COLS) * 12;
      const paper = px[y0 * COCO_SCREEN_WIDTH + x0];
      for (let y = 0; y < 12; y++) {
        for (let x = 0; x < 8; x++) {
          const c = px[(y0 + y) * COCO_SCREEN_WIDTH + x0 + x];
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
      const x0 = COCO_BORDER_LEFT + (i % COCO_TEXT_COLS) * 8;
      const y0 = COCO_BORDER_TOP + Math.floor(i / COCO_TEXT_COLS) * 12;
      const paper = px[y0 * COCO_SCREEN_WIDTH + x0];
      for (let y = 0; y < 12; y++) {
        const at = (y0 + y) * COCO_SCREEN_WIDTH + x0;
        px.fill(paper, at, at + 8);
      }
    }
    this.display?.updateTexture(this.video.pixels);
  }

  /** The chips, for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return cocoChips(this); }

  /** Where the TEXT overlay's grid sits in the frame, when it does not fill
   *  the descriptor's active area; the CoCo 2's always does. */
  get textField(): CocoTextField | undefined { return undefined; }

  /** The 64K BASIC's program lives in, as the CPU addresses it. */
  basicRam(): Uint8Array { return this.memory.ram; }

  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.ram.slice(), filename: `${this.model}-ram.bin` };
  }

  protected override tracer = new M6809Trace(this, {
    io: [[0xFF00, 0xFFDF]],
    ioLabel: cocoIoLabel,
  });
}

/**
 * A text-screen code as the character it shows. Bit 7 set is a semigraphic
 * block (a space). Otherwise the low six bits pick the VDG glyph ('@'-'_' for
 * $00-$1F, ' '-'?' for $20-$3F) and bit 6 is INV: Color BASIC writes ordinary
 * text with INV set (dark on green), and shows lower-case letters as the
 * upper-case glyph without it, which reads back here as lower case.
 */
/** A framebuffer pixel (RGBA bytes, little-endian) as a CSS colour. */
/** A text grid's place in the frame buffer, in buffer pixels. */
export interface CocoTextField { x: number; y: number; width: number; height: number }

export function cssColour(c: number): string {
  return `#${[c & 0xFF, (c >>> 8) & 0xFF, (c >>> 16) & 0xFF].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

const PIA_REGS = ['DA', 'CRA', 'DB', 'CRB'];
const FDC_REGS = ['STATUS', 'TRACK', 'SECTOR', 'DATA'];

/** Portio-trace names for the CoCo's I/O page. */
function cocoIoLabel(addr: number): string {
  if (addr >= 0xFF00 && addr < 0xFF20) return `PIA0.${PIA_REGS[addr & 3]}`;
  if (addr >= 0xFF20 && addr < 0xFF40) return `PIA1.${PIA_REGS[addr & 3]}`;
  if (addr >= 0xFF40 && addr < 0xFF60) return (addr & 8) === 0 ? 'DSKREG' : `FDC.${FDC_REGS[addr & 3]}`;
  if (addr >= 0xFFC0 && addr < 0xFFE0) return 'SAM';
  return '';
}
