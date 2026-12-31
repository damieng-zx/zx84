/**
 * What the Thomson 8-bit machines share: a 6809E at 1 MHz, the gate array and
 * its raster, a system MC6821, the keyboard matrix and a cartridge slot. A
 * machine adds its memory map, its device decode and what its ports are wired to.
 *
 * What is known, inferred and open is in docs/plans/thomson.md.
 */

import type { HardwareColors } from '@/display/recolor.ts';
import { MC6809 } from '@/cores/mc6809.ts';
import { M6820 } from '@/cores/m6820.ts';
import { Audio } from '@/audio.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  AuxRomRequest, BorderMode, Machine, MachineDescriptor, MachineHost, MemoryMapSnapshot, SettingsView,
} from '@/machines/machine.ts';
import { trimmedText } from '@/ocr/acorn-bitmap.ts';
import { ocrThomsonScreen, THOMSON_FONT_BYTES, ThomsonFont, type ThomsonOcrResult } from '@/ocr/thomson.ts';
import { soundDeviceGains } from '@/machines/machine.ts';
import { resolveDriveCount, restoreWriteProtect } from '@/machines/shared/drive-count.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { M6809MachineBase } from '@/machines/shared/m6809-machine-base.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import { readTapeBlocks, writeTapeBlocks } from '@/media/tape/tape-block-state.ts';
import {
  BORDER_BOTTOM, BORDER_LEFT, BORDER_RIGHT, BORDER_TOP, CYCLES_PER_FRAME, CYCLES_PER_LINE,
  FIRST_ACTIVE_LINE, LINES_PER_FRAME, SCREEN_HEIGHT, SCREEN_WIDTH, THOMSON_CPU_CLOCK,
} from './constants.ts';
import { THOMSON_PALETTE, ThomsonGateArray, type ColourByte } from './gate-array.ts';
import { diskRomRequest, DiskInterface, DISK_DRIVES, DISK_ROM_KEY, DISK_ROM_SIZE } from './cd90-640.ts';
import type { ThomsonCassette } from './cassette.ts';
import { GameExtension } from './game-extension.ts';
import { ThomsonKeyboard } from './keyboard.ts';
import { LightPen, THOMSON_PEN } from './light-pen.ts';
import type { ThomsonMemory } from './memory.ts';
import { DISK_SETTING, GAME_EXTENSION_SETTING, RAM_EXTENSION_SETTING } from './meta.ts';
import { createThomsonServices, type ThomsonServices } from './services/index.ts';

/** Frames a typed key is held, and the gap before the next one, both from when
 *  the machine first looks at it: BASIC does not while it is busy. */
const PASTE_HOLD_FRAMES = 3;
const PASTE_GAP_FRAMES = 3;
/** BASIC stores or runs the line after ENTER before it reads the keyboard again. */
const PASTE_ENTER_GAP_FRAMES = 15;
/** Frames to wait for that look. A program may never read the keyboard. */
const PASTE_PATIENCE_FRAMES = 100;

/** The buzzer and the game extension's DAC are port lines, not sound chips. */
class NoSound {
  setSampleRate(_rate: number): void {}
}

/** How one model differs from the next in what the shared code does. */
export interface ThomsonModel<Mem extends ThomsonMemory> {
  readonly descriptor: MachineDescriptor;
  /** The model's name in messages. */
  readonly name: string;
  readonly memory: Mem;
  readonly colourByte: ColourByte;
  readonly keyboard: ThomsonKeyboard;
  readonly cassette: ThomsonCassette;
  /** Where its ROM reads the tape (`readTape`). */
  readonly tapeReader: number;
  /** Where its monitor keeps the address of the characters it draws with, and
   *  that of the ROM's own. */
  readonly fontPointer: number;
  readonly fontAddress: number;
  /** How late its light pen is, in pixels: what its ROM takes off again. */
  readonly penDelay: number;
}

export abstract class ThomsonMachine<Mem extends ThomsonMemory = ThomsonMemory>
  extends M6809MachineBase implements Machine {
  readonly kind = 'thomson';
  readonly model: MachineDescriptor['model'];
  readonly descriptor: MachineDescriptor;
  readonly name: string;
  host: MachineHost | null = null;

  readonly cpu = new MC6809();
  readonly pia = new M6820();
  readonly memory: Mem;
  readonly gate: ThomsonGateArray;
  readonly keyboard: ThomsonKeyboard;
  readonly cassette: ThomsonCassette;
  readonly game = new GameExtension();
  /** The game extension is plugged in. */
  gameFitted = true;
  readonly disk = new DiskInterface();
  /** What the screen's text is drawn with, and reading it back. */
  private readonly characters: Pick<ThomsonModel<Mem>, 'colourByte' | 'fontPointer' | 'fontAddress'>;
  private readonly screenFont = new ThomsonFont();
  /** Physical drives plugged into the controller. */
  driveCount = DISK_DRIVES;
  readonly pen: LightPen;
  readonly mixer = new AudioMixer(THOMSON_CPU_CLOCK);
  readonly audio = new Audio();
  display: IScreenRenderer | null;

  protected readonly audioChip = new NoSound();

  /** Per-frame activity for the frame probe. */
  readonly activity = { keyboardReads: 0, joystickReads: 0, buzzerEdges: 0, fastTapeReads: 0 };

  /** The BASIC cartridge that comes with the machine is wanted in its slot. */
  basicFitted = false;

  private buzzer = 0;

  private readonly tapeReader: number;
  /** Take what the ROM reads off the tape at once ('tape-instant-rom'). */
  private tapeFastRom = true;
  /** Run flat out while the tape moves ('tape-turbo-load'). */
  private tapeTurbo = true;

  /** When the frame's next timing signal is due (`frameSignal`). */
  protected signalT = Infinity;
  /** When the light pen's detector next fires. */
  private penT = Infinity;

  /** The part of the frame buffer that is shown. */
  private viewport = { x: 0, y: 0, width: SCREEN_WIDTH, height: SCREEN_HEIGHT };

  /** Text being typed at the keyboard, one key at a time. */
  private paste: string[] = [];
  private pasteAt = 0;
  private pasteHold = 0;
  private pasteGap = 0;
  /** Frames the machine has gone without looking at the key being typed. */
  private pasteWait = 0;

  readonly services: ThomsonServices;

  /** The subclass wires its devices and then calls `resetHardware`. */
  protected constructor(model: ThomsonModel<Mem>, display?: IScreenRenderer | null) {
    super();
    this.descriptor = model.descriptor;
    this.model = model.descriptor.model;
    this.name = model.name;
    this.memory = model.memory;
    this.keyboard = model.keyboard;
    this.cassette = model.cassette;
    this.tapeReader = model.tapeReader;
    this.characters = model;
    this.pen = new LightPen(model.penDelay);
    this.display = display ?? null;
    const { cpu, memory } = this;
    this.gate = new ThomsonGateArray(memory.colours, memory.shapes, model.colourByte);
    memory.beforeVideoWrite = () => this.gate.catchUp(this.frameCycle);
    cpu.read = (addr) => {
      const value = memory.readByte(addr);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, value, 'read');
      return value;
    };
    cpu.write = (addr, value) => {
      memory.writeByte(addr, value);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, value, 'write');
    };
    cpu.onInterrupt = (vector) => this.noteInterrupt(cpu.pc, vector === 0xFFFC);
    this.mixer.psgGain = 0;
    this.services = createThomsonServices(this);
  }

  get pixels(): Uint8Array { return this.gate.pixels; }
  get frameWidth(): number { return SCREEN_WIDTH; }
  get frameHeight(): number { return SCREEN_HEIGHT; }
  get tStatesPerFrame(): number { return CYCLES_PER_FRAME; }
  get cpuClockHz(): number { return THOMSON_CPU_CLOCK; }
  protected override get frameHz(): number { return THOMSON_CPU_CLOCK / CYCLES_PER_FRAME; }
  get hardwareColors(): HardwareColors { return THOMSON_PALETTE; }
  protected framePixels(): Uint8Array { return this.gate.pixels; }
  protected inTurbo(): boolean { return this.turbo || this.cassette.turboActive; }
  protected override exitTurbo(): void { this.mixer.reset(); }

  // ── What the machine's board does ─────────────────────────────────────

  /** Reset the machine's own devices; the CPU's cycle counter is back at 0. */
  protected abstract resetBoard(): void;
  /** Follow the lines the ports drive (`setLines`). */
  protected abstract portsChanged(): void;
  protected abstract updateInterrupts(): void;
  /** The light pen's detector fires. */
  protected abstract penPulse(): void;
  /** A frame opens: make its first timing signal and set `signalT` for the next. */
  protected abstract startFrameSignal(): void;
  /** `signalT` has come. */
  protected abstract frameSignal(): void;
  /** Do the ROM's tape reading at once, with the CPU at `tapeReader`. False:
   *  leave it to the ROM. */
  protected abstract readTape(): boolean;
  /** What is in each part of the address space, for the Memory map pane. */
  abstract memoryMap(): MemoryMapSnapshot;
  abstract chips(): ChipSection[];

  /** The cycle of the frame the CPU is in. The grid only moves on when a frame
   *  opens, so an instruction past the end counts on into the next one. */
  protected get frameCycle(): number { return Math.max(0, this.cpu.tStates - this.frameStartT); }

  /** The video plane, border colour and buzzer level the ports ask for. */
  protected setLines(pixelPlane: boolean, border: number, buzzer: number): void {
    const { gate } = this;
    this.memory.pixelPlane = pixelPlane;
    if (border !== gate.border) {
      gate.catchUp(this.frameCycle);
      gate.border = border;
    }
    if (buzzer !== this.buzzer) {
      this.buzzer = buzzer;
      this.activity.buzzerEdges++;
    }
  }

  /** The tape motor, which runs while the PIA holds CA2 low. */
  protected followMotor(): void { this.cassette.setMotor(!this.pia.ca2, this.cpu.tStates); }

  /** The tape input now. */
  protected get tapeInput(): boolean {
    this.cassette.advanceTo(this.cpu.tStates);
    return this.cassette.level;
  }

  /** The ROM is about to read the tape, and it can be done at once. */
  private tapeTaken(): boolean {
    const { cpu, cassette } = this;
    if (!this.tapeFastRom || !cassette.running || cpu.halted || cpu.interruptPending()) return false;
    cassette.advanceTo(cpu.tStates);
    if (!this.readTape()) return false;
    this.activity.fastTapeReads++;
    return true;
  }

  protected stepCpu(): void {
    if (this.cpu.pc === this.tapeReader && this.tapeTaken()) return;
    this.cpu.step();
    if (this.cpu.tStates >= this.signalT) this.frameSignal();
    if (this.cpu.tStates >= this.penT) this.penSees();
  }

  /** The beam passes the light pen. */
  private penSees(): void {
    this.penT += this.pen.fire((x, row) => this.gate.latchPen(x, row));
    this.penPulse();
  }

  /** The game extension's registers, 0 to 3; nothing answers without it. */
  protected readGame(at: number): number {
    if (!this.gameFitted) return 0xFF;
    this.activity.joystickReads++;
    return this.game.read(at);
  }
  protected peekGame(at: number): number { return this.gameFitted ? this.game.peek(at) : 0xFF; }
  protected writeGame(at: number, value: number): void { if (this.gameFitted) this.game.write(at, value); }
  protected get gameIrq(): boolean { return this.gameFitted && this.game.pia.irq; }

  /** The disk controller's registers, by their offset in the I/O page. */
  protected readDisk(at: number): number { return this.disk.present ? this.disk.read(at, this.cpu.tStates) : 0xFF; }
  protected peekDisk(at: number): number { return this.disk.present ? this.disk.peek(at) : 0xFF; }
  protected writeDisk(at: number, value: number): void {
    if (this.disk.present) this.disk.write(at, value, this.cpu.tStates);
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────

  prepare(view: SettingsView): AuxRomRequest[] {
    this.driveCount = resolveDriveCount(view, this.kind, DISK_DRIVES);
    this.connectDrives();
    restoreWriteProtect(this.services.disks, view, DISK_DRIVES);
    return this.disk.wanted && !this.disk.rom ? [diskRomRequest((data) => this.loadDiskRom(data))] : [];
  }

  /** The controller's ROM, if the user has loaded it. */
  async restorePersisted(): Promise<void> {
    if (this.disk.rom) return;
    const kept = await this.host?.restoreMedia?.(DISK_ROM_KEY);
    if (kept?.data.length === DISK_ROM_SIZE) this.loadDiskRom(kept.data);
  }

  attachHost(host: MachineHost): void { this.host = host; }

  applySettings(view: SettingsView): void {
    this.audio.setVolume(view.get('volume', 70) / 100);
    this.tapeFastRom = view.get('tape-instant-rom', true);
    this.tapeTurbo = view.get('tape-turbo-load', true);
    this.setGameExtension(view.get(GAME_EXTENSION_SETTING, true));
    this.setRamExtension(view.get(RAM_EXTENSION_SETTING, false));
    this.setDiskInterface(view.get(DISK_SETTING, false));
    if (view.get('light-sensor', 'none') !== THOMSON_PEN.id) this.pen.unplug();
    const gains = soundDeviceGains(this.descriptor.ui.soundDevices, view);
    this.mixer.beeperGain = gains.beeper;
    this.mixer.auxGain = gains.dac;
  }

  /** Plug the game extension in, or pull it out. */
  setGameExtension(on: boolean): void {
    if (on === this.gameFitted) return;
    this.gameFitted = on;
    this.game.reset();
    this.updateInterrupts();
  }

  /** Fit the 64K RAM extension, or take it out, with the machine switched off. */
  setRamExtension(on: boolean): void {
    if (on === this.memory.extension.fitted) return;
    this.powerCycle(() => { this.memory.extension.fit(on); return true; });
  }

  /** Plug the disk controller in, or pull it out, with the machine switched off.
   *  Until it has its ROM it is as if it were not there. */
  setDiskInterface(on: boolean): void {
    if (on !== this.disk.wanted) this.changeDisk(() => { this.disk.wanted = on; });
  }

  loadDiskRom(data: Uint8Array): void {
    if (data.length !== DISK_ROM_SIZE) throw new Error(`The disk controller's ROM is ${DISK_ROM_SIZE} bytes`);
    this.changeDisk(() => { this.disk.rom = data.slice(); });
  }

  private changeDisk(change: () => void): void {
    const { disk, memory } = this;
    const before = memory.diskRom;
    change();
    const after = disk.present ? disk.rom : null;
    if (after !== before) this.powerCycle(() => { memory.diskRom = after; return true; });
  }

  private connectDrives(): void {
    for (let unit = 0; unit < DISK_DRIVES; unit++) this.disk.fdc.connected[unit] = unit < this.driveCount;
  }

  setBorderSize(mode: BorderMode): void {
    const frac = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const crop = (border: number) => Math.round(border * (1 - frac));
    const x = crop(BORDER_LEFT), y = crop(BORDER_TOP);
    const width = SCREEN_WIDTH - x - crop(BORDER_RIGHT), height = SCREEN_HEIGHT - y - crop(BORDER_BOTTOM);
    this.viewport = { x, y, width, height };
    this.display?.setViewport(x, y, width, height);
  }

  /** Point the light pen at a place on the picture shown, as fractions from its
   *  top left, or away from the screen. */
  aimPen(point: { readonly x: number; readonly y: number } | null): void {
    const { x, y, width, height } = this.viewport;
    this.pen.at = point && {
      x: Math.floor(x + point.x * width) - BORDER_LEFT,
      y: Math.floor(y + point.y * height) - BORDER_TOP,
    };
  }

  get romSizeError(): string { return `The ${this.name} needs a ${this.memory.rom.length / 1024}K ROM image`; }

  /** Fit a system ROM. An image of the wrong size is refused: the machine keeps
   *  the one it has. */
  loadROM(data: Uint8Array): void {
    if (!this.memory.loadRom(data)) this.setStatus(this.romSizeError);
  }

  stateRomCrcs(): number[] { return [crc32(this.memory.rom)]; }

  /** The reset button. RAM keeps its contents. */
  reset(): void {
    this.stop();
    this.resetHardware();
    this.resetFrameCount();
    this.setStatus('Reset');
  }

  protected resetHardware(): void {
    this.cancelPaste();
    this.pia.reset();
    this.memory.reset();
    this.gate.reset();
    this.cpu.reset();
    // The CPU's cycle counter starts again from 0, and the frame with it.
    this.frameStartT = 0;
    this.signalT = Infinity;
    this.gate.startFrame();
    this.cassette.reset();
    this.cassette.rebase(0);
    this.penT = Infinity;
    this.game.reset();
    this.disk.reset();
    this.resetBoard();
    this.portsChanged();
    this.keyboard.releaseAll();
    this.midFrame = false;
    this.updateInterrupts();
    this.activity.keyboardReads = 0;
    this.activity.joystickReads = 0;
    this.activity.buzzerEdges = 0;
    this.activity.fastTapeReads = 0;
    this.mixer.reset();
    this.audio.reset();
    this.needsDisplay = true;
  }

  // ── Cartridge and RAM extension ───────────────────────────────────────

  /** Change what is plugged in with the machine switched off. */
  private powerCycle(change: () => boolean): boolean {
    const wasActive = this.running || this.starting;
    this.stop();
    const changed = change();
    if (changed) {
      this.memory.powerOn();
      this.reset();
    }
    if (wasActive) void this.start();
    return changed;
  }

  /** False, with the slot as it was, for a size no cartridge has. */
  insertCartridge(data: Uint8Array, name: string): boolean {
    return this.powerCycle(() => this.memory.cartridge.fit(data, name));
  }

  ejectCartridge(): void {
    this.powerCycle(() => { this.memory.cartridge.remove(); return true; });
  }

  // ── Frame loop ────────────────────────────────────────────────────────

  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: CYCLES_PER_LINE,
      linesPerFrame: LINES_PER_FRAME,
      displayStart: FIRST_ACTIVE_LINE * CYCLES_PER_LINE,
      note: `The frame starts at the 50 Hz interrupt, ${FIRST_ACTIVE_LINE} lines before the picture.`,
    };
  }

  stepInstruction(): void {
    this.beforeInsn(this.cpu.pc);
    this.stepCpu();
    this.afterInsn();
    this.needsDisplay = true;
  }

  protected runFrame(): void {
    const { cpu, gate, mixer, game } = this;
    if (!this.openFrame(CYCLES_PER_FRAME)) {
      this.activity.keyboardReads = 0;
      this.activity.joystickReads = 0;
      this.activity.buzzerEdges = 0;
      this.activity.fastTapeReads = 0;
      this.disk.accesses = 0;
      this.cassette.frameTick(this.tapeTurbo);
      this.feedPaste();
      gate.startFrame();
      this.startFrameSignal();
      this.penT = this.frameStartT + this.pen.startFrame();
    }
    this.memWatchHit = null;
    const skipAudio = this.speedMultiplier !== 1 || this.cassette.turboActive;
    const endT = this.frameEndT;
    while (cpu.tStates < endT) {
      if (this.checkStops(cpu.pc)) {
        this.stopMidFrame();
        return;
      }
      const before = cpu.tStates;
      this.beforeInsn(cpu.pc);
      this.stepCpu();
      const stopped = this.afterInsn();
      if (!skipAudio) {
        const elapsed = cpu.tStates - before;
        mixer.accumulate(this.buzzer, elapsed);
        if (this.gameFitted) mixer.accumulateAux(game.soundLevel, elapsed);
        mixer.generateSamples(this.audio, null, false);
      }
      if (stopped) {
        this.stopMidFrame();
        return;
      }
    }
    gate.catchUp(CYCLES_PER_FRAME);
    this.cassette.advanceTo(cpu.tStates);
    if (this.disk.present) this.disk.fdc.advanceTo(cpu.tStates);
    this.needsDisplay = true;
  }

  private stopMidFrame(): void {
    this.gate.catchUp(this.frameCycle);
    this.midFrame = true;
    this.needsDisplay = true;
  }

  // ── Snapshots ─────────────────────────────────────────────────────────

  saveState(w: StateWriter, withMedia: boolean): void {
    this.completeFrame();
    // First, so that they are in place before what is in them.
    w.section('EXTS', () => { w.bool(this.gameFitted); w.bool(this.memory.extension.fitted); w.bool(this.disk.present); });
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => { w.f64(this.frameStartT); w.f64(this.frameEndT); w.f64(this.frameNumber); });
    w.section('PIA ', () => this.pia.saveState(w));
    w.section('GATE', () => this.gate.saveState(w));
    w.section('MEM ', () => this.memory.saveState(w));
    w.section('GAME', () => this.game.saveState(w));
    w.section('CART', () => this.memory.cartridge.saveState(w));
    this.saveBoard(w);
    if (this.disk.present) w.section('DISK', () => {
      w.u32(crc32(this.disk.rom!));
      w.u8(this.driveCount);
      w.u8(this.disk.control);
      w.bool(withMedia);
      if (withMedia) this.services.disks.saveState(w);
      this.disk.fdc.saveState(w);
    });
    if (withMedia) w.section('TAPE', () => {
      const { deck, userOverride } = this.cassette;
      w.str(this.services.tape.name);
      w.bool(userOverride);
      writeTapeBlocks(w, deck.blocks);
      deck.saveState(w);
    });
  }

  loadState(r: StateReader): void {
    this.cancelPaste();
    this.fitExtensions(r.section('EXTS'));
    this.cpu.loadState(r.section('CPU '));
    const s = r.section('MACH');
    this.frameStartT = s.f64(); this.frameEndT = s.f64(); this.frameNumber = s.f64();
    this.pia.loadState(r.section('PIA '));
    this.signalT = Infinity;
    this.penT = Infinity;
    this.gate.loadState(r.section('GATE'));
    this.memory.loadState(r.section('MEM '));
    this.game.loadState(r.section('GAME'));
    this.memory.cartridge.loadState(r.section('CART'));
    this.loadBoard(r);
    if (this.disk.present) this.loadDisk(r.section('DISK'));
    this.loadTape(r);
    this.portsChanged();
    this.updateInterrupts();
    this.midFrame = false;
    this.clearInterrupts();
    this.keyboard.releaseAll();
    this.audio.reset();
    this.mixer.reset();
    this.needsDisplay = true;
  }

  /** Plug in what a saved state had, and record it: the next settings change would
   *  put things back as they were. Recording one setting applies them all, so both
   *  come before anything else is restored. */
  private fitExtensions(s: StateReader): void {
    const game = s.bool(), ram = s.bool(), disk = s.bool();
    if (disk && !this.disk.rom) throw new Error('it was saved with the disk drives fitted: load cd90-640.rom first');
    if (game !== this.gameFitted) this.host?.setFlagSetting?.(GAME_EXTENSION_SETTING, game);
    if (ram !== this.memory.extension.fitted) this.host?.setFlagSetting?.(RAM_EXTENSION_SETTING, ram);
    if (disk !== this.disk.present) this.host?.setFlagSetting?.(DISK_SETTING, disk);
    this.setGameExtension(game);
    this.setRamExtension(ram);
    this.setDiskInterface(disk);
  }

  private loadDisk(s: StateReader): void {
    const { disk } = this;
    if (s.u32() !== crc32(disk.rom!)) throw new Error('it was saved with another disk controller ROM');
    const drives = s.u8();
    if (drives !== this.driveCount) {
      this.driveCount = Math.min(DISK_DRIVES, Math.max(1, drives));
      this.connectDrives();
      this.host?.setDriveCount?.(this.driveCount);
    }
    const control = s.u8();
    if (s.bool()) this.services.disks.loadState(s);
    disk.fdc.loadState(s);
    disk.setControl(control);
  }

  /** The tape and where it is; without one, the tape in the deck stays. */
  private loadTape(r: StateReader): void {
    const { cassette, services: { tape } } = this;
    if (r.peekSection('TAPE')) {
      const s = r.section('TAPE');
      const name = s.str();
      const userOverride = s.bool();
      const blocks = readTapeBlocks(s);
      if (blocks.length > 0) tape.mountBlocks(blocks, name); else tape.eject();
      cassette.userOverride = userOverride;
      cassette.deck.loadState(s);
    }
    cassette.motor = !this.pia.ca2;
    cassette.forget();
    cassette.rebase(this.cpu.tStates);
  }

  /** Sections for devices only this machine has. */
  protected saveBoard(_w: StateWriter): void {}
  protected loadBoard(_r: StateReader): void {}

  // ── Typed text ────────────────────────────────────────────────────────

  /** Type `text` at the keyboard, a new line being ENTER. Returns how many keys
   *  it takes; characters the machine has no key for are left out. */
  typeText(text: string): number {
    this.cancelPaste();
    this.paste = [...text.replace(/\r\n?/g, '\n')].flatMap(ThomsonKeyboard.keysFor);
    this.pasteGap = PASTE_GAP_FRAMES;
    return this.paste.length;
  }

  get pasteRemaining(): number { return this.paste.length - this.pasteAt; }

  cancelPaste(): void {
    if (this.pasteHold > 0) this.keyboard.releaseAll();
    this.paste = [];
    this.pasteAt = 0;
    this.pasteHold = 0;
    this.pasteGap = 0;
    this.pasteWait = 0;
  }

  private feedPaste(): void {
    if (this.pasteAt > 0 && !this.keyboard.typedSeen && this.pasteWait < PASTE_PATIENCE_FRAMES) {
      this.pasteWait++;
      return;
    }
    if (this.pasteHold > 0) {
      if (--this.pasteHold === 0) {
        this.keyboard.releaseAll();
        this.pasteWait = 0;
        this.pasteGap = this.paste[this.pasteAt - 1] === '\n' ? PASTE_ENTER_GAP_FRAMES : PASTE_GAP_FRAMES;
      }
      return;
    }
    if (this.pasteGap > 0) { this.pasteGap--; return; }
    if (this.pasteAt >= this.paste.length) return;
    this.keyboard.pressChar(this.paste[this.pasteAt++]);
    this.pasteWait = 0;
    this.pasteHold = PASTE_HOLD_FRAMES;
  }

  // ── Debugger ──────────────────────────────────────────────────────────

  ocrScreenForMcp(_mode?: string): string { return trimmedText(this.ocrScreenStyled().text); }

  /** Read the screen's text: in the characters the monitor is drawing with,
   *  which a program can change, and in the ROM's. */
  ocrScreenStyled(): ThomsonOcrResult {
    const { memory, characters: { colourByte, fontPointer, fontAddress } } = this;
    const rom = memory.rom.subarray(fontAddress - memory.romBase, fontAddress - memory.romBase + THOMSON_FONT_BYTES);
    const current = memory.peekByte(fontPointer) << 8 | memory.peekByte(fontPointer + 1);
    if (current === fontAddress) this.screenFont.use(rom);
    else this.screenFont.use(memory.readBlock(current, THOMSON_FONT_BYTES), rom);
    return ocrThomsonScreen(
      { shapes: memory.shapes, colours: memory.colours, ink: colourByte.ink, paper: colourByte.paper }, this.screenFont);
  }

  blankCells(result: ThomsonOcrResult): void { this.gate.blankCells(result.mask, result.paper); }

  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    const { memory } = this;
    switch (value) {
      case 'video-colours': return { data: memory.colours, baseAddr: 0 };
      case 'video-pixels': return { data: memory.shapes, baseAddr: 0 };
      case 'rom': return { data: memory.rom, baseAddr: memory.romBase };
      case 'cartridge': return { data: memory.cartridge.image ?? new Uint8Array(0), baseAddr: 0 };
      case 'disk-rom': return { data: memory.diskRom ?? new Uint8Array(0), baseAddr: memory.diskRomBase };
      default: return null;
    }
  }

  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.allRam(), filename: `${this.model}-ram.bin` };
  }

  protected override peekOpcode(addr: number): number { return this.memory.peekByte(addr); }
}
