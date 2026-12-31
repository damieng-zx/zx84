/**
 * Texas Instruments TI-99/4A.
 *
 * A TMS9900 with 256 bytes of RAM to itself. Everything else sits behind ports:
 * 16K belongs to the video chip, and the operating system is mostly in GROMs,
 * which the console ROM reads a byte at a time and interprets.
 *
 * It takes cartridges, two joysticks, a cassette recorder, the speech
 * synthesizer, the 32K memory expansion and TI's disk controller with three
 * drives.
 *
 * Address decoding is in `ti99-bus.ts`. Every interrupt reaches the CPU as
 * level 1, whatever level the TMS9901 gives it: the console ties the level
 * inputs. Only the video chip's frame interrupt and the TMS9901's own timer
 * can ask for one here.
 */

import type { HardwareColors } from '@/display/recolor.ts';
import { TMS9900 } from '@/cores/tms9900.ts';
import { Tms9901 } from '@/cores/tms9901.ts';
import { Tms9918a, MSX_PALETTES } from '@/cores/tms9918a.ts';
import { Sn76489, type Sn76489AntialiasMode, type Sn76489StereoMode } from '@/cores/sn76489.ts';
import { Audio } from '@/audio.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { Tms9900MachineBase } from '@/machines/shared/tms9900-machine-base.ts';
import { Tms9900Trace } from '@/debug/tms9900/trace.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import type { TiCartridge } from '@/media/cartridge/ti-cartridge.ts';
import { resolveDriveCount, restoreWriteProtect } from '@/machines/shared/drive-count.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import { Tms9918ScreenText, tms9918TextGrid } from '@/ocr/tms9918.ts';
import type { OcrGridName, OcrResult } from '@/ocr/ocr.ts';
import type {
  AuxRomRequest, BorderMode, Machine, MachineDescriptor, MachineHost, MachineKind, SettingsView,
} from '@/machines/machine.ts';
import { ti99Chips } from './chip-dump.ts';
import {
  TI99_ACTIVE_LINES, TI99_BORDER_LEFT, TI99_BORDER_TOP, TI99_CLOCKS_PER_LINE, TI99_CPU_CLOCK,
  TI99_NTSC_LINES, TI99_PAL_LINES, TI99_SCREEN_HEIGHT, TI99_SCREEN_WIDTH, TI99_SOUND_CLOCK,
} from './constants.ts';
import { ti99Descriptor } from './descriptor.ts';
import { Ti99DiskCard, TI99_DRIVES } from './disk-card.ts';
import { ti99DiskRom } from './disk-rom.ts';
import type { Ti99Model } from './models.ts';
import { createTi99Services, type Ti99Services } from './services/index.ts';
import { DiskAutostart } from './disk-autostart.ts';
import { identifyDiskCartridge } from './disk-cartridges.ts';
import { CARTRIDGE_GROM } from './grom.ts';
import { ti99CruLabel, ti99IoLabel, wireTi99Bus } from './ti99-bus.ts';
import { Ti99Cassette } from './ti99-cassette.ts';
import { Ti99Keyboard } from './ti99-keyboard.ts';
import { Ti99Memory } from './ti99-memory.ts';
import { Ti99Speech, ti99SpeechRom } from './ti99-speech.ts';

/** The TMS9901 pins the console uses: the video chip on INT2, the keyboard rows
 *  from INT3 up, and the tape on INT11, which is also P11. */
const INT_VDP = 1 << 2;
const FIRST_ROW_INT = 3;
const INT_TAPE = 1 << 11;
/** Its ports: the keyboard column on P2-P4, ALPHA LOCK's own line, the motor of
 *  the first recorder, and the sound to record. */
const PORT_COLUMN = 2;
const PORT_ALPHA_LOCK = 5;
const PORT_MOTOR = 6;
const PORT_TAPE_OUT = 9;
/** Where the host keeps Mini Memory's battery-backed RAM, and the frames between
 *  looks for a change in it (2s at 50Hz). */
const BATTERY_KEY = 'ti99-minimem';
const BATTERY_FRAMES = 100;
/** What BASIC adds to a character's code on the screen. */
const BASIC_OFFSET = 0x60;

export class Ti99Machine extends Tms9900MachineBase implements Machine {
  readonly kind: MachineKind = 'ti99';
  readonly model: Ti99Model;
  host: MachineHost | null = null;
  readonly services: Ti99Services;

  readonly cpu = new TMS9900();
  /** The disk controller card, and how many drives it has. */
  readonly disk = new Ti99DiskCard(this.cpu);
  driveCount = TI99_DRIVES;
  readonly memory = new Ti99Memory(this.disk);
  readonly psi = new Tms9901();
  readonly vdp = new Tms9918a();
  readonly psg = new Sn76489(TI99_SOUND_CLOCK, 48_000, 'ti-15bit');
  readonly keyboard = new Ti99Keyboard();
  readonly mixer = new AudioMixer(TI99_CPU_CLOCK);
  readonly speech = new Ti99Speech(this.cpu, this.mixer);
  readonly cassette = new Ti99Cassette();
  readonly audio = new Audio();
  display: IScreenRenderer | null;

  readonly screenText = new Tms9918ScreenText();
  readonly activity = { kbdReads: 0, joystickReads: 0, psgWrites: 0, tapeReads: 0 };
  /** The keyboard column picked, and whether ALPHA LOCK is being read. */
  keyColumn = 7;
  private alphaLockRead = false;

  private readonly linesPerFrame: number;
  private readonly clocksPerFrame: number;

  readonly pixels = new Uint8Array(TI99_SCREEN_WIDTH * TI99_SCREEN_HEIGHT * 4);
  private readonly pixels32 = new Uint32Array(this.pixels.buffer);
  readonly frameWidth = TI99_SCREEN_WIDTH;
  readonly frameHeight = TI99_SCREEN_HEIGHT;

  constructor(model: Ti99Model, display: IScreenRenderer | null = null, readonly ntsc = false) {
    super();
    this.model = model;
    this.display = display;
    this.linesPerFrame = ntsc ? TI99_NTSC_LINES : TI99_PAL_LINES;
    this.clocksPerFrame = TI99_CLOCKS_PER_LINE * this.linesPerFrame;

    this.cpu.onInterrupt = (level) => this.noteInterrupt(this.cpu.pc, level < 0);
    this.psi.lowPins = () => (this.vdp.interruptPending() ? INT_VDP : 0)
      | (this.keyboard.lowRows(this.keyColumn, this.alphaLockRead) << FIRST_ROW_INT)
      | (this.cassette.deck.inputBit === 0 ? INT_TAPE : 0);
    this.psi.onPorts = () => {
      const { psi } = this;
      this.keyColumn = psi.portLevel(PORT_COLUMN) | (psi.portLevel(PORT_COLUMN + 1) << 1) | (psi.portLevel(PORT_COLUMN + 2) << 2);
      this.alphaLockRead = psi.portLevel(PORT_ALPHA_LOCK) === 0;
      // UNVERIFIED: a motor line the program has never driven is pulled high,
      // and the motor runs.
      this.cassette.setMotor(psi.portLevel(PORT_MOTOR) === 1, this.cpu.tStates);
      if (psi.directions & (1 << PORT_TAPE_OUT)) {
        this.cassette.recorder.observe(psi.portLevel(PORT_TAPE_OUT), this.cpu.tStates);
      }
    };
    wireTi99Bus(this);
    this.mixer.beeperGain = 0;
    this.mixer.psgGain = 1;
    this.services = createTi99Services(this);
  }

  protected get audioChip(): Sn76489 { return this.psg; }
  get descriptor(): MachineDescriptor { return ti99Descriptor(this.model, this.ntsc ? 'us' : 'uk'); }
  chips(): readonly ChipSection[] { return ti99Chips(this); }
  get tStatesPerFrame(): number { return Math.round(this.clocksPerFrame); }
  get cpuClockHz(): number { return TI99_CPU_CLOCK; }
  protected override get frameHz(): number { return TI99_CPU_CLOCK / this.clocksPerFrame; }

  attachHost(host: MachineHost): void { this.host = host; }

  loadROM(data: Uint8Array): void {
    this.memory.loadFirmware(data);
    this.setStatus(`TI-99/4A firmware loaded (${data.length} bytes)`);
  }

  // ── Cartridge and memory expansion ─────────────────────────────────────

  /** Change what is plugged in, with the power off while it is done. */
  private withPowerOff(change: () => void): void {
    const wasActive = this.running || this.starting;
    this.stop();
    change();
    this.reset();
    if (wasActive) void this.start();
  }

  insertCartridge(cartridge: TiCartridge, name: string): void {
    this.withPowerOff(() => {
      const port = this.memory.cartridge;
      port.insert(cartridge, name);
      if (port.board === 'minimem') {
        if (this.battery) port.ram.set(this.battery);
        else this.battery = port.ram.slice();
      }
      this.memory.connectCartridge();
    });
  }

  ejectCartridge(): void {
    this.withPowerOff(() => {
      this.memory.cartridge.eject();
      this.memory.connectCartridge();
    });
  }

  /** Fit or remove the 32K memory expansion. */
  setExpansion(fitted: boolean): void {
    if (fitted === this.memory.expansionFitted) return;
    this.withPowerOff(() => { this.memory.expansionFitted = fitted; });
  }

  /** Fit or remove the speech synthesizer. */
  setSpeech(fitted: boolean): void {
    if (fitted === this.speech.fitted) return;
    this.withPowerOff(() => { this.speech.fitted = fitted; });
  }

  /** What goes in the cartridge port while the user has nothing there: one of
   *  `disk-cartridges.ts` by its id, or 'none'. */
  defaultCartridge = 'extended-basic';
  readonly autostart = new DiskAutostart(this.keyboard);

  /** After a reset: carry on through the title screen and the menu to the
   *  cartridge the disk is for, and type to it what it is to run. Extended BASIC
   *  runs the disk's LOAD program by itself. */
  armBootTrap(kind: string, typed = ''): void {
    const { cartridge } = this.memory;
    const inside = cartridge.fitted ? identifyDiskCartridge(cartridge.grom) : null;
    if (kind === 'disk' && inside) this.autostart.start(inside.key, typed);
  }

  /** The screen is not all one character, or there is sound or speech. */
  private showsAnything(): boolean {
    if (this.activity.psgWrites > 0 || (this.speech.fitted && this.speech.chip.talking)) return true;
    const { vram, regs } = this.vdp;
    const names = (regs[2] & 0x0F) << 10;
    for (let i = 1; i < 0x300; i++) if (vram[names + i] !== vram[names]) return true;
    return false;
  }

  get fdcPresent(): boolean { return this.disk.present; }

  /** Fit or remove the disk controller. The console looks for its ROM as it
   *  starts. */
  setDisk(fitted: boolean): void {
    if (fitted === this.disk.fitted) return;
    this.withPowerOff(() => { this.disk.fitted = fitted; });
  }

  /** The host is being told what a snapshot has fitted. */
  private reportingHardware = false;

  /** Else the next push of the settings would take it out again. The host pushes
   *  them all back at each one it is told, the ones it has yet to hear about at
   *  their old values, so what they say of the hardware waits until the end. */
  private reportHardware(): void {
    this.reportingHardware = true;
    this.host?.setFlagSetting?.('ti99-32k', this.memory.expansionFitted);
    this.host?.setFlagSetting?.('ti99-speech', this.speech.fitted);
    this.host?.setFlagSetting?.('ti99-disk', this.disk.fitted);
    const { fitted, name, grom } = this.memory.cartridge;
    const inside = fitted && name === '' ? identifyDiskCartridge(grom) : null;
    if (inside) this.host?.setTextSetting?.('ti99-cartridge', inside.cartridge.id);
    this.reportingHardware = false;
  }

  /** Set the drives up, and ask for the ROMs of what is fitted: the
   *  synthesizer's vocabulary and the disk controller's programs. */
  prepare(view: SettingsView): AuxRomRequest[] {
    this.driveCount = resolveDriveCount(view, 'ti99', TI99_DRIVES);
    for (let unit = 0; unit < 4; unit++) this.disk.fdc.connected[unit] = unit < this.driveCount;
    restoreWriteProtect(this.services.disks, view, 4);
    const roms: AuxRomRequest[] = [];
    if (view.get('ti99-speech', true) && !this.speech.vocabulary) roms.push(ti99SpeechRom(this.speech));
    if (view.get('ti99-disk', false) && !this.disk.romLoaded) roms.push(ti99DiskRom((data) => this.disk.loadRom(data)));
    return roms;
  }

  /** What Mini Memory's battery last kept, or null before there was one. */
  private battery: Uint8Array | null = null;

  async restorePersisted(): Promise<void> {
    const saved = await this.host?.restoreMedia?.(BATTERY_KEY);
    if (saved?.data.length === 0x1000) this.battery = saved.data.slice();
  }

  /** Hand Mini Memory's RAM to the host if the program has changed it. */
  private keepBattery(): void {
    const { board, ram } = this.memory.cartridge;
    const { battery } = this;
    if (board !== 'minimem' || (battery && ram.every((b, i) => b === battery[i]))) return;
    this.battery = ram.slice();
    this.host?.persistMedia(BATTERY_KEY, this.battery, 'Mini Memory');
  }

  override stop(): void {
    super.stop();
    this.keepBattery();
  }

  screenExportBytes(): Uint8Array { return this.vdp.vram.slice(); }

  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.vdp.vram.slice(), filename: `${this.model}-vram-16k.bin` };
  }

  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    switch (value) {
      case 'rom': return { data: this.memory.rom, baseAddr: 0 };
      case 'grom': return { data: this.memory.grom.contents, baseAddr: 0 };
      case 'cart-rom': return this.memory.cartridge.fitted ? { data: this.memory.cartridge.rom, baseAddr: 0 } : null;
      case 'cart-grom': return this.memory.cartridge.grom.length > 0 ? { data: this.memory.cartridge.grom, baseAddr: CARTRIDGE_GROM } : null;
      case 'disk-rom': return this.disk.present ? { data: this.disk.rom, baseAddr: 0x4000 } : null;
      case 'vram': return { data: this.vdp.vram, baseAddr: 0 };
      default: return null;
    }
  }

  applySettings(view: SettingsView): void {
    this.vdp.palette = MSX_PALETTES[view.get('msx-color-map', 'pal') as keyof typeof MSX_PALETTES];
    this.audio.setVolume(view.get('volume', 70) / 100);
    this.psg.antialias = view.get<Sn76489AntialiasMode>('ay-antialias', 'bandlimited');
    this.psg.setStereoMode(view.get<Sn76489StereoMode>('sn-stereo', 'MONO'));
    if (!this.reportingHardware) {
      this.setExpansion(view.get('ti99-32k', true));
      this.setSpeech(view.get('ti99-speech', true));
      this.setDisk(view.get('ti99-disk', false));
    }
    this.defaultCartridge = view.get('ti99-cartridge', 'extended-basic');
    this.cassette.turboEnabled = this.disk.turboEnabled = view.get('tape-turbo-load', true);
  }

  setBorderSize(mode: BorderMode): void {
    const shown = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(TI99_BORDER_LEFT * (1 - shown));
    const cropY = Math.round(TI99_BORDER_TOP * (1 - shown));
    this.display?.setViewport(cropX, cropY, TI99_SCREEN_WIDTH - cropX * 2, TI99_SCREEN_HEIGHT - cropY * 2);
  }

  reset(): void {
    this.stop();
    this.autostart.cancel();
    // The CPU fetches its reset vector as it comes out of reset, so the ROM and
    // the chips come first.
    this.memory.reset();
    this.vdp.reset();
    this.psi.reset();
    this.psg.reset();
    this.keyboard.releaseAll();
    this.cpu.reset();
    this.speech.reset();
    this.disk.reset();
    this.cassette.reset();
    this.audio.reset();
    this.mixer.reset();
    this.resetFrameCount();
    this.needsDisplay = true;
    this.setStatus('Reset');
  }

  get hardwareColors(): HardwareColors | undefined { return this.vdp.visiblePalette; }
  protected framePixels(): Uint8Array { return this.pixels; }
  /** Running flat out for a tape or a disk, or on the way to one from the title. */
  get loadingTurbo(): boolean {
    return this.cassette.turbo || this.disk.turbo || (this.disk.turboEnabled && this.autostart.active);
  }
  protected inTurbo(): boolean { return this.turbo || this.loadingTurbo; }

  // ── Frame loop ─────────────────────────────────────────────────────────

  /** The next line of the frame in progress to run (it carries over a stop). */
  private fLine = 0;

  /** Frame line 0 is the video chip's first active line. */
  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: TI99_CLOCKS_PER_LINE,
      linesPerFrame: this.linesPerFrame,
      displayStart: 0,
      note: 'line 0 is the first active line of the VDP; a line is 342 of its pixels, a fractional ~191.09 CPU clocks; each line is drawn whole when the CPU reaches its end, so a VDP write shows from the line it is made in; the frame flag rises as line 191 ends and reaches the CPU as a level 1 interrupt through the TMS9901',
    };
  }

  private setInterruptLine(): void {
    this.cpu.setInterrupt(this.psi.interruptRequested ? 1 : -1);
  }

  /** One instruction, or an interrupt entry, with the TMS9901 kept in time. */
  private stepCpu(): number {
    const start = this.cpu.tStates;
    this.cpu.step();
    const elapsed = this.cpu.tStates - start;
    this.psi.tick(elapsed);
    if (this.speech.fitted) this.speech.sync();
    if (this.disk.fitted) this.disk.sync();
    this.setInterruptLine();
    return elapsed;
  }

  /** The debugger's single step, through the same path as the frame loop. */
  stepInstruction(): void { this.stepCpu(); }

  protected runFrame(): void {
    const skipAudio = this.speedMultiplier !== 1 || this.loadingTurbo;
    const speech = this.speech.fitted ? this.speech : null;
    // A frame a stop left part-way carries on from the line it was in.
    if (!this.openFrame(this.clocksPerFrame)) {
      if (this.autostart.active) this.autostart.frame(this.activity.kbdReads > 0, this.showsAnything());
      this.activity.kbdReads = this.activity.joystickReads = this.activity.psgWrites = 0;
      this.activity.tapeReads = this.cassette.reads;
      this.disk.frame();
      this.cassette.frame(this.cpu.tStates);
      if (skipAudio) speech?.discard();
      if (this.frameNumber % BATTERY_FRAMES === 0) this.keepBattery();
      this.pixels32.fill(this.vdp.backdrop());
      this.keyboard.frame();
      this.fLine = 0;
    }
    this.portWatchHit = null;
    this.memWatchHit = null;
    // A key or the debugger may have moved the pins since the last step.
    this.setInterruptLine();

    for (; this.fLine < this.linesPerFrame; this.fLine++) {
      const lineEnd = this.frameStartT + (this.fLine + 1) * TI99_CLOCKS_PER_LINE;
      while (this.cpu.tStates < lineEnd) {
        let stopped = this.checkStops(this.cpu.pc);
        if (!stopped) {
          this.beforeInsn(this.cpu.pc);
          const elapsed = this.stepCpu();
          stopped = this.afterInsn();
          if (!skipAudio) {
            this.mixer.accumulate(0, elapsed);
            this.mixer.generateSamples(this.audio, this.psg, true, speech);
            speech?.settle();
          }
        }
        if (stopped) {
          // The frame stays open; the next call carries on in this line.
          this.midFrame = true;
          this.needsDisplay = true;
          return;
        }
      }
      if (this.fLine < TI99_ACTIVE_LINES) {
        this.vdp.renderScanline(this.pixels32, (TI99_BORDER_TOP + this.fLine) * TI99_SCREEN_WIDTH + TI99_BORDER_LEFT, this.fLine);
      }
      if (this.fLine === TI99_ACTIVE_LINES - 1) {
        this.vdp.raiseFrameInterrupt();
        this.setInterruptLine();
      }
    }
    this.needsDisplay = true;
  }

  // ── State ──────────────────────────────────────────────────────────────

  stateRomCrcs(): number[] { return [crc32(this.memory.rom), crc32(this.memory.grom.contents)]; }

  /** The sections `snapshots/ti99-state.ts` lists. */
  saveState(w: StateWriter, withMedia: boolean): void {
    this.completeFrame();
    const { memory } = this;
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameStartT); w.f64(this.frameEndT); w.f64(this.frameNumber);
      w.bool(this.keyboard.alphaLock);
    });
    w.section('PSI ', () => this.psi.saveState(w));
    w.section('VDP ', () => this.vdp.saveState(w));
    w.section('PSG ', () => this.psg.saveState(w));
    w.section('MEM ', () => {
      w.raw(memory.pad);
      w.bool(memory.expansionFitted);
      if (memory.expansionFitted) w.raw(memory.expansion);
    });
    w.section('CART', () => memory.cartridge.saveState(w));
    w.section('GROM', () => memory.grom.saveState(w));
    w.section('SPCH', () => this.speech.saveState(w));
    w.section('DISK', () => {
      w.bool(this.disk.present);
      if (!this.disk.present) return;
      this.services.disks.saveState(w);
      this.disk.saveState(w);
    });
    w.section('TAPE', () => this.cassette.saveState(w, withMedia));
  }

  /** Restore a state written by {@link saveState}. The frame loop must be stopped. */
  loadState(r: StateReader): void {
    const { memory } = this;
    this.cpu.loadState(r.section('CPU '));
    const mach = r.section('MACH');
    this.frameStartT = mach.f64(); this.frameEndT = mach.f64(); this.frameNumber = mach.f64();
    this.autostart.cancel();
    this.keyboard.releaseAll();
    this.keyboard.alphaLock = mach.bool();
    this.psi.loadState(r.section('PSI '));
    this.vdp.loadState(r.section('VDP '));
    this.psg.loadState(r.section('PSG '));
    const mem = r.section('MEM ');
    mem.rawInto(memory.pad);
    memory.expansionFitted = mem.bool();
    memory.expansion.fill(0);
    if (memory.expansionFitted) mem.rawInto(memory.expansion);
    memory.cartridge.loadState(r.section('CART'));
    memory.connectCartridge();
    memory.grom.loadState(r.section('GROM'));
    this.speech.loadState(r.section('SPCH'));
    const drives = r.section('DISK');
    this.disk.reset();
    this.disk.fitted = drives.bool();
    if (this.disk.fitted) {
      this.services.disks.loadState(drives);
      this.disk.loadState(drives);
    }
    this.cassette.loadState(r.section('TAPE'));
    this.midFrame = false;
    this.fLine = 0;
    this.needsDisplay = true;
    this.reportHardware();
  }

  protected override tracer = new Tms9900Trace(this, {
    io: [[0x5FF0, 0x5FFF], [0x8400, 0x9FFF]], ioLabel: ti99IoLabel, cruLabel: ti99CruLabel,
  });

  // ── Screen text ────────────────────────────────────────────────────────

  /** BASIC's screens hold ASCII plus >60, the menus' plain ASCII. Which one is
   *  showing is told by its blanks, >80 or >20. */
  private findCodeOffset(): void {
    const { vram, regs } = this.vdp;
    const base = (regs[2] & 0x0F) << 10;
    let basic = 0;
    for (let i = 0; i < 0x300; i++) {
      const code = vram[(base + i) & 0x3FFF];
      if (code === 0x20 + BASIC_OFFSET) basic++;
      else if (code === 0x20) basic--;
    }
    this.screenText.codeOffset = basic > 0 ? BASIC_OFFSET : 0;
  }

  ocrScreenForMcp(_mode: OcrGridName | 'auto' = 'auto'): string {
    this.findCodeOffset();
    return this.screenText.ocr(this.vdp.vram, this.vdp.regs, this.vdp.mode());
  }

  ocrScreenStyled(): OcrResult {
    this.findCodeOffset();
    return this.screenText.ocrStyled(this.vdp.vram, this.vdp.regs, this.vdp.mode(), this.vdp.palette);
  }

  /** Blank the matched character cells to their paper colour, so the overlay's
   *  crisp glyphs replace the picture's own. */
  blankCells(mask: boolean[], cols: number, rows: number, paper?: number[]): void {
    const grid = tms9918TextGrid(this.vdp.mode());
    if (!grid) return;
    const { palette } = this.vdp;
    const x0 = TI99_BORDER_LEFT + (grid.xOffset ?? 0);
    for (let cell = 0; cell < cols * rows; cell++) {
      if (!mask[cell]) continue;
      const x = x0 + (cell % cols) * grid.cellWidth;
      const y = TI99_BORDER_TOP + Math.floor(cell / cols) * 8;
      const fill = palette[(paper?.[cell] ?? 0) & 0x0F];
      for (let line = 0; line < 8; line++) {
        const at = (y + line) * TI99_SCREEN_WIDTH + x;
        this.pixels32.fill(fill, at, at + grid.cellWidth);
      }
    }
  }
}
