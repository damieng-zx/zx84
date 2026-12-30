/**
 * BBC Micro motherboard: the Models A, B and B+, and the Master 128.
 *
 * A 2 MHz 6502 with 32K RAM (16K on the Model A; 64K on the B+ and the Master,
 * whose second 32K is a shadow screen and paged RAM), the MOS OS + BASIC ROMs
 * and sixteen sideways ROM numbers, two 6522 VIAs, the 6845 CRTC and the Video
 * ULA / SAA5050 pair. The Master has a 65C12, 64K of sideways RAM, its filing
 * systems and languages in one 128K ROM, and a clock chip whose battery keeps
 * its configuration. The
 * frame loop interleaves CPU execution with the 1 MHz CRTC/VIA bus: the CRTC's
 * VSYNC drives the System VIA's CA1 (the 50 Hz event) and Timer 1 free-runs as
 * the 100 Hz system clock, both feeding the CPU's IRQ line.
 */

import type { HardwareColors } from '@/display/recolor.ts';
import { M6502 } from '@/cores/m6502.ts';
import { M6522 } from '@/cores/m6522.ts';
import { M65C02 } from '@/cores/m65c02.ts';
import { Crtc6845 } from '@/cores/crtc-6845.ts';
import { I2cEeprom } from '@/cores/i2c-eeprom.ts';
import { Sn76489, type Sn76489AntialiasMode, type Sn76489StereoMode } from '@/cores/sn76489.ts';
import { Mc6850 } from '@/cores/mc6850.ts';
import {
  ACORN_CPU_CLOCK, AcornMachineBase, acornRomRequest, VIDEO_HIGH, VIDEO_LOW,
} from '@/machines/shared/acorn/acorn-machine.ts';
import type { AcornTextLayout } from '@/machines/shared/acorn/text-layout.ts';
import type { BeamInfo } from '@/debug/beam-log.ts';
import { accessTime } from '@/debug/m6502/bus-cycles.ts';
import { isaOf, type M6502Isa } from '@/debug/m6502/disasm.ts';
import { M6502Trace } from '@/debug/m6502/trace.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  AuxRomRequest, Machine, MachineDescriptor, MachineKind, SettingsView,
} from '@/machines/machine.ts';
import { acornFilingSystem } from '@/media/floppy/acorn-disc.ts';
import { trimmedText } from '@/ocr/acorn-bitmap.ts';
import type { OcrResult } from '@/ocr/ocr.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import {
  BbcScreenText, BBC_FONT_BYTES, BBC_MODE7_CELL_H, BBC_MODE7_CELL_W, BBC_MODE7_COLS,
  BBC_MODE7_ORIGIN_X, BBC_MODE7_ROWS, bbcBitmapCols, ocrBbcBitmap,
  type BbcBitmapOcrInput,
} from '@/ocr/bbc.ts';
import {
  BBC_MASTER_SWR, BBC_PLUS_128_SWR, bbcBoard, bbcRamSize, isBbcCompact, isBbcMaster,
  type BbcBoard, type BbcModel, type BbcPlusRam, type BbcDiskSystem, type BbcSecondProcessor,
} from './models.ts';
import { ACCCON_IRR, BbcMemory } from './bbc-memory.ts';
import { BbcKeyboard } from './bbc-keyboard.ts';
import { BBC_CHAR_KEYS, BBC_COMPACT_CHAR_KEYS, BBC_KEY_MATRIX } from './bbc-keyboard-matrix.ts';
import { BbcVideo, bitmapMode, wrapSubtract } from './bbc-video.ts';
import { BbcDfs1770 } from './peripherals/wd1770-dfs.ts';
import { BbcAcornDfs } from './peripherals/acorn-8271-dfs.ts';
import { compactConfiguration, EEPROM_WRITE_CYCLES } from './peripherals/compact-eeprom.ts';
import { AMX_WIRING, BbcMouse, COMPACT_WIRING } from './peripherals/bbc-mouse.ts';
import { configureTube, MasterClock } from './peripherals/master-clock.ts';
import { BbcMasterDisc } from './peripherals/master-disc.ts';
import { Upd7002 } from './peripherals/upd7002.ts';
import {
  hasDummyAccess, inHardware, instructionCycle, instructionCycles, onSlowBus, stretchAt,
} from './bus-timing.ts';
import type { BbcDiscController } from './peripherals/disc-controller.ts';
import { Tube6502, TUBE_6502_ROM_SIZE } from './second-processor/tube-6502.ts';
import { TubeZ80, TUBE_Z80_ROM_SIZE } from './second-processor/tube-z80.ts';
import { wireBbcIo } from './bbc-io.ts';
import { bbcChips } from './chip-dump.ts';
import { bbcDescriptor } from './descriptor.ts';
import { createBbcServices, type BbcServices } from './services/index.ts';
import {
  BBC_ACTIVE_WIDTH, BBC_BORDER_LEFT, bbcLayoutForScale,
  BBC_SCREEN_WIDTH, BBC_SOUND_CLOCK,
  BBC_TSTATES_PER_FRAME,
} from './constants.ts';
import { crc32, StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** Serial ULA baud-rate codes (bits 0-2 transmit, 3-5 receive). The cassette
 *  runs at 1200 or 300 baud; RS423 defaults to 9600 (code 4, hence 0x64). */
const SERIAL_BAUD = [19200, 1200, 4800, 150, 9600, 300, 2400, 75] as const;

/** Where the Master's OS keeps its character set: bank 15, at &B900. The others
 *  have it at the start of the OS ROM. */
const MASTER_FONT_BANK = 15;
const MASTER_FONT = 0x3900;
/** The Compact's joystick switches, from User VIA PB0 up. */
const COMPACT_STICK: readonly string[] = ['fire', 'left', 'down', 'up', 'right'];
/** Frames between checks for a changed configuration (2 s). */
const CONFIGURATION_CHECK_FRAMES = 100;
/** Longest a stored clock is wound on, in seconds: ten years. */
const CLOCK_CATCH_UP_LIMIT = 10 * 366 * 86400;
/** Frames to hold SHIFT for on the Master, whose OS has more to do before it
 *  starts a filing system. */
const MASTER_BOOT_SHIFT_FRAMES = 60;
/** The keys that pick a filing system with BREAK: D for the DFS, A for the ADFS. */
const DFS_KEY = BBC_KEY_MATRIX.KeyD;
const ADFS_KEY = BBC_KEY_MATRIX.KeyA;

/** PAL scanlines per frame. */
const LINES_PER_FRAME = 312;
/** What each accuracy means for reading a beam position against the picture. */
const VIDEO_NOTES: Readonly<Record<'high' | 'mid' | 'low', string>> = {
  high: 'At High accuracy the picture is drawn as the beam goes, to the character, so a write shows from the character the beam had reached',
  mid: 'At Mid accuracy each scanline is drawn whole when the beam reaches its end, with the state as it is then',
  low: 'At Low accuracy the picture is drawn at the end of the frame, so a mid-frame change shows for the whole frame',
};
/** IC32 addressable-latch outputs (active levels per the MOS docs). */
export interface BbcIc32 {
  soundEnabled: boolean;
  keyboardScan: boolean;
  c0: number;
  c1: number;
  capsLock: boolean;
  shiftLock: boolean;
}

/** What each second processor takes: its boot ROM, and the board that goes with it. */
const SECOND_PROCESSORS: Record<Exclude<BbcSecondProcessor, 'none'>, {
  cacheKey: string; source: string; name: string; bytes: number;
  fit(rom: Uint8Array): Tube6502 | TubeZ80;
}> = {
  '6502': {
    cacheKey: 'bbc-tube-6502-110', source: 'bbc/tube-6502-1.10.rom', name: '6502 Second Processor',
    bytes: TUBE_6502_ROM_SIZE, fit: (rom) => new Tube6502(rom),
  },
  '65c102': {
    cacheKey: 'bbc-tube-65c102-120', source: 'bbc/tube-65c102-1.20.rom', name: '65C102 Co-Processor',
    bytes: TUBE_6502_ROM_SIZE, fit: (rom) => new Tube6502(rom, '65c102'),
  },
  z80: {
    cacheKey: 'bbc-tube-z80-120', source: 'bbc/tube-z80-1.20.rom', name: 'Z80 Second Processor',
    bytes: TUBE_Z80_ROM_SIZE, fit: (rom) => new TubeZ80(rom),
  },
};

export class BbcMachine extends AcornMachineBase implements Machine {
  readonly kind: MachineKind = 'bbc';
  readonly model: BbcModel;
  readonly services: BbcServices;

  readonly memory: BbcMemory;
  /** The ROM number the disc interface's ROM is fitted at. */
  readonly discSocket: number;
  /** The Model B has the User VIA and the analogue port; the Model A leaves
   *  them unfitted, so those addresses float. */
  readonly hasUserPort: boolean;
  /** The Compact has the first without the second, and no cassette. */
  readonly compact: boolean;
  readonly keyboard: BbcKeyboard;
  readonly sysVia = new M6522();
  readonly userVia = new M6522();
  readonly crtc = new Crtc6845(0);
  readonly video = new BbcVideo();
  /** The 1770 interface: the Models A, B and B+'s, or the Master's own. */
  readonly fdc1770: BbcDfs1770 | BbcMasterDisc;
  readonly acorn8271 = new BbcAcornDfs(() => this.cpu.nmi());
  /** The Master 128's clock chip and its configuration RAM; null on the others. */
  readonly clock: MasterClock | null;
  /** The Master Compact's configuration EEPROM; null on the others. */
  readonly eeprom: I2cEeprom | null;
  /** The analogue port's uPD7002 ADC (&FEC0-&FEDF; &FE18 on the Master); end of
   *  conversion is System VIA CB1. */
  readonly adc = new Upd7002();
  /** The Compact's joystick, as User VIA port B sees it. */
  private stickPins = 0xFF;
  /** The mouse: Acorn's on the Compact's joystick port, an AMX on the others' user
   *  port; null on the Model A, which has neither. At rest it holds no line low, so
   *  a program that does not use it cannot tell it is there. */
  readonly mouse: BbcMouse | null;
  /** Joystick fire buttons, System VIA PB4 (joystick 1) and PB5 (joystick 2). */
  private readonly fire = [false, false];
  /** The 6850 ACIA behind the serial ULA, serving the cassette port (nothing is
   *  attached to its RS423 side). */
  readonly acia = new Mc6850();
  readonly psg = new Sn76489(BBC_SOUND_CLOCK, 48_000, 'ti-15bit');

  // Hardware register state.
  ic32: BbcIc32 = { soundEnabled: false, keyboardScan: false, c0: 0, c1: 0, capsLock: false, shiftLock: false };
  videoUlaControl = 0;
  videoPaletteRegister = 0;
  serialUlaControl = 0;
  /** Logical -> physical colour map (identity until the OS writes the palette). */
  readonly palette = Uint8Array.from({ length: 16 }, (_, i) => i);
  /** Mode 7 teletext OCR engine, driven by the TEXT status-icon overlay. */
  readonly screenText = new BbcScreenText();

  /** Per-frame activity counters for the frame probe. */
  readonly activity = { psgWrites: 0 };

  /** Which disc interface (if any) is fitted. */
  diskSystem: BbcDiskSystem = '1770';

  /** The fitted disc controller, or null when no disc interface is present. */
  get disc(): BbcDiscController | null {
    if (this.diskSystem === 'none') return null;
    return this.diskSystem === 'acorn' ? this.acorn8271 : this.fdc1770;
  }

  /** The second processor on the Tube, or null when none is fitted. */
  secondProcessor: Tube6502 | TubeZ80 | null = null;

  private viaAccum = 0;
  private prevVsync = false;
  /** Which instruction set the CPU has. */
  private readonly isa: M6502Isa;

  protected readonly shiftCell = [0, 0] as const;
  protected get stickInputs() { return { channels: this.adc.inputs, max: 0xFFF }; }
  protected get physicalColours(): Uint32Array { return this.video.activePalette(); }
  protected get audioChip(): Sn76489 { return this.psg; }

  get descriptor(): MachineDescriptor {
    return bbcDescriptor(this.model, 'uk', this.video.layout);
  }
  get pixels(): Uint8Array { return this.video.pixels; }
  get frameWidth(): number { return BBC_SCREEN_WIDTH; }
  get frameHeight(): number { return this.video.layout.screenHeight; }
  get tStatesPerFrame(): number { return BBC_TSTATES_PER_FRAME; }

  constructor(model: BbcModel, display?: IScreenRenderer | null) {
    super(display, isBbcMaster(model) ? new M65C02() : new M6502());
    this.model = model;
    this.isa = isaOf(this.cpu);
    this.memory = new BbcMemory(bbcBoard(model));
    const { master } = this.memory;
    const onDisc = (asserted: boolean): void => { if (asserted) this.cpu.nmi(); };
    this.fdc1770 = master ? new BbcMasterDisc(onDisc) : new BbcDfs1770(onDisc);
    this.compact = isBbcCompact(model);
    this.clock = master && !this.compact ? new MasterClock() : null;
    this.eeprom = this.compact ? new I2cEeprom(() => this.cpu.tStates, EEPROM_WRITE_CYCLES) : null;
    this.eeprom?.data.set(compactConfiguration());
    this.keyboard = new BbcKeyboard(master, this.compact ? BBC_COMPACT_CHAR_KEYS : BBC_CHAR_KEYS);
    if (master) this.memory.setRamBanks(BBC_MASTER_SWR);
    if (this.clock) this.setClockToHostTime();
    // IC88 on the Model B; the B+'s IC68, the highest socket the user has; part
    // of a Master's one ROM.
    this.discSocket = master ? this.memory.firstRom : this.memory.plus ? 11 : 13;
    this.hasUserPort = model !== 'bbc-a';
    this.mouse = this.hasUserPort
      ? new BbcMouse(this.userVia, this.compact ? COMPACT_WIRING : AMX_WIRING, () => this.updateUserPort())
      : null;
    this.memory.mirror16k = bbcRamSize(model) === 0x4000;
    this.cpu.read = (addr) => {
      if (inHardware(addr)) this.holdForHardware(addr, false);
      const { memory } = this;
      const value = memory.shadowOn && memory.seesShadow(addr, this.insnPc) ? memory.aux[addr] : memory.readByte(addr);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, value, 'read');
      this.lastRead = value;
      return value;
    };
    this.cpu.write = (addr, val) => {
      if (inHardware(addr)) this.holdForHardware(addr, true);
      // High accuracy: draw up to the beam with things as they were, so a
      // write to the screen, the palette, the ULA or the CRTC shows from the
      // character the beam has reached.
      if (this.frameVideo === VIDEO_HIGH) this.catchUpVideo(addr);
      const { memory } = this;
      if (memory.shadowOn && memory.seesShadow(addr, this.insnPc)) memory.aux[addr] = val;
      else memory.writeByte(addr, val);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, val & 0xFF, 'write');
    };
    // PSG-only machine: no beeper to balance against the SN76489.
    this.mixer.beeperGain = 0;
    this.mixer.psgGain = 1;
    wireBbcIo(this);
    this.acia.onTxByte = (value, startCycle) => {
      // With RS423 selected (bit 6) the byte goes to a connector with nothing on it.
      if ((this.serialUlaControl & 0x40) === 0 && this.cassette.motor) {
        this.cassette.recorder.setBaud(Math.round(this.acia.txBaud(ACORN_CPU_CLOCK)));
        this.cassette.recorder.byte(value, startCycle);
      }
    };
    this.services = createBbcServices(this);
  }

  loadROM(data: Uint8Array): void {
    this.memory.loadRom(data);
    this.setStatus(`BBC ROM loaded (${Math.min(data.length, this.memory.master ? 0x20000 : 0x8000)} bytes)`);
  }

  /** Install a 16K sideways ROM (DFS) into a socket. */
  loadSidewaysRom(socket: number, data: Uint8Array): void {
    this.memory.loadSidewaysRom(socket, data);
  }

  /** Fit the selected disc interface's ROM into its socket before reset.
   *  The 8271 interface uses the DNFS ROM (Acorn DFS 1.20 + NFS 3.60), which
   *  falls back to DFS when no Econet hardware is present. */
  prepare(view: SettingsView): AuxRomRequest[] {
    this.setDiskSystem(this.diskSystemFrom(view));
    this.prepareDrives(view);
    // The Master's RAM and ROMs are all on its board, the BBC's half of the Tube's
    // software among them. The Compact has nowhere to connect a second processor.
    if (this.memory.master) {
      return this.compact ? [] : this.secondProcessorRoms(view.get<BbcSecondProcessor>('bbc-master-second-processor', 'none'));
    }
    // The Model B takes RAM boards in its sockets; the B+ is a 64K or a 128K.
    this.memory.setRamBanks(!this.memory.plus ? Number(view.get<string>('bbc-swr', '0')) || 0
      : view.get<BbcPlusRam>('bbc-plus-ram', '128') === '128' ? BBC_PLUS_128_SWR : 0);
    if (this.diskSystem === 'none') return [];
    const acorn = this.diskSystem === 'acorn';
    const roms = [acornRomRequest({
      cacheKey: acorn ? 'bbc-dnfs-120' : 'bbc-dfs-226',
      source: acorn ? 'bbc/dnfs.rom' : 'bbc/dfs-2.26.rom',
      name: acorn ? 'BBC DNFS' : 'BBC 1770 DFS',
      loadedName: acorn ? 'BBC DNFS (DFS 1.20 + NFS)' : undefined,
      failId: 'bbc-dfs',
      apply: (data) => this.loadSidewaysRom(this.discSocket, data),
    })];
    // The BBC's half of the Tube's software is in the DFS ROM, so this needs a
    // disc interface. The Model A has no connector for one.
    if (this.hasUserPort) roms.push(...this.secondProcessorRoms(view.get<BbcSecondProcessor>('bbc-second-processor', 'none')));
    return roms;
  }

  /** The boot ROM of a second processor, which fits its board once it is here. */
  private secondProcessorRoms(kind: BbcSecondProcessor): AuxRomRequest[] {
    if (kind === 'none') return [];
    const { cacheKey, source, name, bytes, fit } = SECOND_PROCESSORS[kind];
    return [{
      ...acornRomRequest({ cacheKey, source, name, failId: 'bbc-tube', apply: (data) => { this.secondProcessor = fit(data); } }),
      expectedBytes: bytes,
    }];
  }

  /** The disc interface chosen; the Master has its own, whatever that says. */
  private diskSystemFrom(view: SettingsView): BbcDiskSystem {
    return this.memory.master ? '1770' : view.get<BbcDiskSystem>('bbc-disk-system', '1770');
  }

  /** Fit or remove a disc interface. The ROM is loaded at build time, so a
   *  change takes effect on the next rebuild (the hardware pane does this). */
  setDiskSystem(system: BbcDiskSystem): void {
    if (system !== this.diskSystem) {
      // A different interface is being fitted: drop the old one's media.
      this.fdc1770.ejectDisk(0);
      this.fdc1770.ejectDisk(1);
      this.acorn8271.ejectDisk(0);
      this.acorn8271.ejectDisk(1);
    }
    this.diskSystem = system;
  }

  /** Fit the first `count` drives. Applied to both controllers so the count
   *  holds whichever interface is (or is later) fitted. */
  setDriveCount(count: number): void {
    this.driveCount = count;
    this.fdc1770.setDriveCount(count);
    this.acorn8271.setDriveCount(count);
  }

  applySettings(view: SettingsView): void {
    this.applyShared(view);
    // The SN76489 shares the Sound panel's anti-alias strategy control with the
    // AY-family PSGs; the strategies are equivalent (see Sn76489AntialiasMode).
    this.psg.antialias = view.get<Sn76489AntialiasMode>('ay-antialias', 'bandlimited');
    this.psg.setStereoMode(view.get<Sn76489StereoMode>('sn-stereo', 'MONO'));
    this.video.paletteMode = view.get<'pal' | 'measured'>('bbc-color-map', 'pal');
    this.diskSystem = this.diskSystemFrom(view);
    // A scale change while paused has no frame to pick it up.
    if (this.syncLayoutToScale()) this.video.render(this);
  }

  /** Use the hi-res layout (full-detail Mode 7, doubled scanlines, 4:3, shown
   *  at half the display scale) at even scales from 2x and the one-line-per-
   *  scanline layout otherwise. Resizes the display and tells the shell its
   *  screen geometry changed. Returns whether the layout changed. */
  private syncLayoutToScale(): boolean {
    const want = bbcLayoutForScale(this.display?.scale ?? 1);
    if (want === this.video.layout) return false;
    this.video.setLayout(want);
    this.display?.resize(this.frameWidth, this.frameHeight);
    this.display?.setPixelAspectX(want.pixelAspectX);
    this.display?.setOversample(want.vscale);
    this.recropBorder();
    this.onScreenChange?.();
    this.needsDisplay = true;
    return true;
  }

  /** The Compact's joystick is switches on the User VIA's port B, which are low
   *  while they are held: fire, left, down, up and right on PB0 to PB4. */
  override joystickPress(dir: string, pressed: boolean, player: number): void {
    if (!this.compact) { super.joystickPress(dir, pressed, player); return; }
    const bit = COMPACT_STICK.indexOf(dir);
    if (player !== 0 || bit < 0) return;
    if (pressed) this.stickPins &= ~(1 << bit); else this.stickPins |= 1 << bit;
    this.updateUserPort();
  }

  /** Port B of the User VIA: the Compact's joystick port, or the others' user port. */
  private updateUserPort(): void {
    this.userVia.portBInput = this.stickPins & (this.mouse?.pins ?? 0xFF);
  }

  override releaseJoysticks(): void {
    this.mouse?.release();
    if (!this.compact) { super.releaseJoysticks(); return; }
    this.stickPins = 0xFF;
    this.updateUserPort();
  }

  /** A joystick's fire button: System VIA PB4 (joystick 1) or PB5 (joystick 2). */
  protected setFire(player: number, pressed: boolean): void {
    this.fire[player] = pressed;
    this.updateFireInputs();
  }

  /** PB4/PB5 are inputs pulled high; a pressed fire button grounds its bit.
   *  PB6/PB7 (the speech system's lines) stay high. */
  private updateFireInputs(): void {
    this.sysVia.portBInput = 0xFF & ~(this.fire[0] ? 0x10 : 0) & ~(this.fire[1] ? 0x20 : 0);
  }

  /** A key changed: pulse CA2 (keyboard) when auto-scan is enabled. */
  keyboardActivity(): void {
    if (!this.ic32.keyboardScan) return;
    this.sysVia.setCA2(false);
    this.sysVia.setCA2(true);
  }

  protected override bootHoldFrames(): number {
    return this.memory.master ? MASTER_BOOT_SHIFT_FRAMES : super.bootHoldFrames();
  }

  /** The disc in drive 0 says which of the Master's filing systems it needs, and
   *  its user would hold that one's key with BREAK. */
  protected override bootFilingSystemKey(): readonly [number, number] | null {
    if (!this.memory.master || this.compact) return null;
    const image = this.fdc1770.getDiskImage(0);
    const fs = image ? acornFilingSystem(image) : null;
    return fs === 'adfs' ? ADFS_KEY : fs === 'dfs' ? DFS_KEY : null;
  }

  protected resetHardware(): void {
    this.resetShared();
    this.memory.reset();
    this.clock?.reset();
    this.configureForSecondProcessor();
    this.eeprom?.reset();
    this.crtc.reset();
    this.video.reset();
    this.fdc1770.reset();
    this.acorn8271.reset();
    this.sysVia.reset();
    this.userVia.reset();
    // Nothing is attached to CA1 (the printer acknowledge): it is pulled high.
    this.userVia.setCA1(true);
    this.mouse?.reset();
    this.updateUserPort();
    this.busExtra = 0;
    this.secondProcessor?.reset();
    // Park the active-low handshake lines high so their active edge is a
    // genuine transition (VSYNC on CA1, ADC EOC on CB1).
    this.sysVia.setCA1(true);
    this.sysVia.setCB1(true);
    this.adc.reset();
    this.updateFireInputs();
    this.ic32 = { soundEnabled: false, keyboardScan: false, c0: 0, c1: 0, capsLock: false, shiftLock: false };
    this.videoUlaControl = 0;
    this.videoPaletteRegister = 0;
    this.acia.reset();
    this.writeSerialUla(0);
    this.palette.fill(0);
    for (let i = 0; i < 16; i++) this.palette[i] = i;
    this.viaAccum = 0;
    this.prevVsync = false;
    this.activity.psgWrites = 0;
    this.psg.reset();
  }

  get hardwareColors(): HardwareColors | undefined { return this.video.hardwareColors; }

  /** Serial ULA (0xFE10): bits 0-2 transmit and 3-5 receive baud rate, bit 6
   *  selects RS423 (1) or cassette (0), bit 7 is the cassette motor relay. */
  writeSerialUla(value: number): void {
    this.serialUlaControl = value & 0xFF;
    this.cassette.setMotor((value & 0x80) !== 0, this.cpu.tStates);
    this.updateAciaClock();
    this.updateSerialInputs();
  }

  /** The serial ULA divides its 1.2288 MHz-derived clock into 64× the chosen
   *  baud rate for the ACIA; the ACIA's own ÷1/16/64 setting then picks the
   *  real bit rate from that. */
  updateAciaClock(): void {
    const div = this.acia.clockDivide / 64;
    const v = this.serialUlaControl;
    const tx = SERIAL_BAUD[v & 7];
    // On RS423 the receive rate has its own field; on the cassette port the
    // MOS leaves it at 19200 and the ACIA takes both clocks from the transmit
    // rate (it writes &85 — 300 baud ×4 from the ACIA's ÷16 — for 1200 baud).
    const rx = (v & 0x40) === 0 ? tx : SERIAL_BAUD[(v >> 3) & 7];
    this.acia.txBitCycles = (ACORN_CPU_CLOCK / tx) * div;
    this.acia.rxBitCycles = (ACORN_CPU_CLOCK / rx) * div;
  }

  /** Point the ACIA's receive line and carrier-detect pin at the cassette
   *  demodulator (cassette mode) or leave them idle (RS423, nothing attached). */
  private updateSerialInputs(): void {
    if ((this.serialUlaControl & 0x40) === 0) {
      const f = this.cassette.fsk;
      this.acia.setRxLine(f.level, f.levelSince, f.startLevel);
      this.acia.setDcd(f.carrier);
    } else {
      this.acia.setRxLine(1, 0);
      this.acia.setDcd(false);
    }
  }

  // ── The 1 MHz bus ──────────────────────────────────────────────────────

  /** 2 MHz cycles the instruction in progress has been held so far by accesses
   *  to the 1 MHz bus; added to the CPU's cycle count when it completes (the
   *  6502 core counts an instruction's cycles after its bus accesses). */
  private busExtra = 0;
  /** The byte the last read returned, for the dummy write of a
   *  read-modify-write. */
  private lastRead = 0;

  /** The CPU is making an access to &FC00-&FEFF: if the device is on the 1 MHz
   *  bus, hold the CPU until that clock catches up (see `bus-timing.ts`),
   *  counting the extra cycles in `busExtra`. The access falls on a cycle of
   *  the instruction worked out from its opcode; a read-modify-write also
   *  writes the old value back first (or, on the Master's 65C12, reads it
   *  again), and that is a second access to the device. */
  private holdForHardware(addr: number, write: boolean): void {
    const pc = this.insnPc;
    const op = this.peekOpcode(pc);
    const { isa } = this;
    const dummyAccess = write && op >= 0 && hasDummyAccess(op, isa);
    if (!onSlowBus(addr, this.memory.master)) {
      if (dummyAccess) this.repeatAccess(addr);
      return;
    }
    if (op < 0) {
      // An instruction run from the hardware window itself: the access is
      // charged where the instruction ends.
      this.busExtra += stretchAt(this.cpu.tStates + this.busExtra);
      return;
    }
    const peek = (a: number): number => this.memory.readByte(a);
    const start = this.cpu.tStates;
    if (dummyAccess) {
      const dummy = start + instructionCycles(op, isa) - 2 + this.busExtra;
      this.busExtra += stretchAt(dummy);
      this.repeatAccess(addr);
    }
    const at = start + instructionCycle(op, pc, addr, write, peek, isa) - 1 + this.busExtra;
    this.busExtra += stretchAt(at);
  }

  /** The access a read-modify-write makes between its read and its write: the
   *  chip sees the unmodified byte and then the new one, or is read twice. */
  private repeatAccess(addr: number): void {
    if (this.cpu.cmos) this.memory.readByte(addr);
    else this.memory.writeByte(addr, this.lastRead);
  }

  /** Run the CPU for one instruction (or interrupt entry), holding it for
   *  the 1 MHz bus accesses it made. */
  protected execCpu(): void {
    this.busExtra = 0;
    this.cpu.step();
    if (this.busExtra !== 0) {
      this.cpu.tStates += this.busExtra;
      this.busExtra = 0;
    }
  }

  /** The chips, for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return bbcChips(this); }

  /** Advance the 1 MHz devices (VIAs) by the CPU cycles just executed and
   *  propagate their interrupt line to the CPU. */
  protected tickChips(elapsed: number): void {
    this.viaAccum += elapsed;
    const viaCycles = this.viaAccum >> 1;
    this.viaAccum &= 1;
    if (viaCycles > 0) {
      this.sysVia.addCycles(viaCycles);
      this.userVia.addCycles(viaCycles);
      this.disc?.tick(viaCycles);   // 1 MHz disc controller clock
    }
    const now = this.cpu.tStates;
    if (this.adc.doneAt >= 0 && now >= this.adc.doneAt) this.adc.tick(now);
    this.cassette.step(elapsed, now);
    this.updateSerialInputs();
    this.acia.tick(now);
    if (this.mouse !== null && this.mouse.moving) this.mouse.tick(now);
    this.cpu.setIRQ(this.sysVia.irq || (this.hasUserPort && this.userVia.irq) || this.acia.irq
      || (this.memory.acccon & ACCCON_IRR) !== 0);
    if (this.secondProcessor !== null) this.secondProcessor.run(elapsed);
  }

  // ── Beam ───────────────────────────────────────────────────────────────

  /** Frame line 0 is the CRTC's first character row, which `beginFrame`
   *  restarts at the top of each frame; VSYNC (System VIA CA1, the 50 Hz
   *  interrupt) starts on the first line of row R7. The frame is 20 ms split
   *  evenly into 312 lines, so a line is 40000/312 cycles, not 128. */
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: BBC_TSTATES_PER_FRAME / LINES_PER_FRAME,
      linesPerFrame: LINES_PER_FRAME,
      displayStart: 0,
      note: 'line 0 is the first line of CRTC character row 0, which is restarted each frame; VSYNC, the frame interrupt (System VIA CA1), starts on the first line of row R7 (line 272 in modes 0-2, 4 and 5, 270 in 3, 6 and 7). The 40000-cycle frame is split evenly into 312 lines of about 128.2 cycles, not the 6845’s 128. '
        + VIDEO_NOTES[this.videoAccuracy],
    };
  }
  /** An opcode is never read from the hardware pages, where reads have side effects. */
  protected override peekOpcode(addr: number): number {
    return addr >= 0xFC00 && addr < 0xFF00 ? -1 : this.memory.readByte(addr);
  }

  // ── Frame ──────────────────────────────────────────────────────────────

  /** How many cycles into its instruction the CPU makes the access to `addr` it is
   *  making now, with the time it has been held for the 1 MHz bus. */
  busCycle(addr: number, write: boolean): number {
    const pc = this.insnPc;
    return accessTime(0, this.peekOpcode(pc), pc, addr, write, this.isa) + this.busExtra;
  }

  /** Draw the scanline in progress up to where the beam is for an access the
   *  CPU is making to `addr` now (the 6502 core calls its bus before it counts
   *  the instruction's cycles, so the access's own cycle is worked out). */
  private catchUpVideo(addr: number): void {
    if (!this.frameOpen) return;
    const t = this.cpu.tStates + this.busCycle(addr, true);
    const lineStart = this.frameStartT + (this.fLine * BBC_TSTATES_PER_FRAME) / LINES_PER_FRAME;
    // A character a cycle in the 2MHz modes, every other cycle in the 1MHz ones.
    const perChar = (this.videoUlaControl & 0x10) !== 0 ? 1 : 2;
    this.video.drawLine(this, this.fLine, Math.floor((t - lineStart) / perChar));
  }

  protected runFrame(): void {
    const skipAudio = this.speedMultiplier !== 1 || this.cassette.turboActive;
    // A frame a stop left part-way carries on from the line it was in.
    if (!this.openFrame(BBC_TSTATES_PER_FRAME)) {
      this.activity.psgWrites = 0;
      if (this.mouse !== null) this.mouse.turned = 0;
      this.syncClock();
      this.checkConfiguration();
      this.crtc.beginFrame();
      this.fLine = 0;
      this.frameVideo = this.chosenVideo();
      if (this.frameVideo !== VIDEO_LOW) {
        this.syncLayoutToScale();
        this.video.beginFrame(this);
      }
    }
    this.memWatchHit = null;
    let lastAudioT = this.cpu.tStates;

    for (; this.fLine < LINES_PER_FRAME; this.fLine++) {
      const lineEnd = this.frameStartT + ((this.fLine + 1) * BBC_TSTATES_PER_FRAME) / LINES_PER_FRAME;
      while (this.cpu.tStates < lineEnd) {
        if (this.checkStops(this.cpu.pc)) { this.leaveFrameOpen(); return; }
        const before = this.cpu.tStates;
        this.beforeInsn(this.cpu.pc);
        this.execCpu();
        const stopped = this.afterInsn();
        this.tickChips(this.cpu.tStates - before);

        if (!skipAudio) {
          const audioElapsed = this.cpu.tStates - lastAudioT;
          if (audioElapsed > 0) {
            this.mixer.accumulate(0, audioElapsed);
            this.mixer.generateSamples(this.audio, this.psg, true);
            lastAudioT = this.cpu.tStates;
          }
        }
        // Stop on the instruction that tripped a memory watchpoint, with the
        // frame open.
        if (stopped) { this.leaveFrameOpen(); return; }
      }
      // Mid and High: the scanline is drawn (the rest of it, at High) before
      // the CRTC moves on.
      if (this.frameVideo !== VIDEO_LOW) {
        this.video.drawLine(this, this.fLine, Infinity);
        this.video.endLine();
      }
      this.crtc.advanceLine();
      if (this.crtc.vsyncStart) {
        this.sysVia.setCA1(false);                       // VSYNC negative edge
      } else if (this.prevVsync && !this.crtc.vsyncActive) {
        this.sysVia.setCA1(true);                        // VSYNC ended
      }
      this.prevVsync = this.crtc.vsyncActive;
    }

    if (this.frameVideo === VIDEO_LOW) {
      this.syncLayoutToScale();
      this.video.render(this);
    }
    this.finishFrame();
  }

  ramExportBytes(): { data: Uint8Array; filename: string } {
    // The low RAM, the second 32K of a B+ or a Master, then any sideways RAM in
    // bank order.
    const { ram, aux, roms, ramBanks } = this.memory;
    const parts = [ram.subarray(0, bbcRamSize(this.model)), aux];
    if (aux.length > 0) parts.push(...roms.filter((_, n) => (ramBanks >> n) & 1));
    const data = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { data.set(p, at); at += p.length; }
    return { data, filename: `${this.model}-ram-${data.length >> 10}k.bin` };
  }

  /** Execution trace: BaseMachine's startTrace/stopTrace drive it and
   *  beforeInsn feeds it (debug/m6502/trace.ts). */
  protected override tracer = new M6502Trace(this, { io: [[0xFC00, 0xFEFF]], ioLabel: (addr) => bbcIoLabel(addr, bbcBoard(this.model)) });

  /** True while the Video ULA is in teletext (Mode 7). */
  private isMode7(): boolean { return (this.videoUlaControl & 0x02) !== 0; }

  /** Where the current mode's character grid sits in the frame buffer. In the
   *  bitmap modes a character is 8 pixels of the mode across the 640-pixel
   *  picture, and its 8 glyph lines sit in a row pitch of R9+1 scanlines (10
   *  in the gapped modes 3 and 6). */
  textLayout(): AcornTextLayout {
    const { vscale, borderTop, activeHeight } = this.video.layout;
    if (this.isMode7()) {
      const cellH = BBC_MODE7_CELL_H * vscale;
      return {
        cols: BBC_MODE7_COLS, rows: BBC_MODE7_ROWS,
        x: BBC_BORDER_LEFT + BBC_MODE7_ORIGIN_X,
        y: borderTop + ((activeHeight - BBC_MODE7_ROWS * cellH) >> 1),
        cellW: BBC_MODE7_CELL_W, cellH, glyphH: cellH,
      };
    }
    const { bpp } = bitmapMode(this.video.screenMode(this));
    const cols = Math.max(1, bbcBitmapCols(this.crtc.regs[1], bpp));
    const rows = this.crtc.regs[6];
    const cellH = ((this.crtc.regs[9] & 0x1F) + 1) * vscale;
    return {
      cols, rows,
      x: BBC_BORDER_LEFT,
      y: borderTop + ((activeHeight - rows * cellH) >> 1),
      cellW: BBC_ACTIVE_WIDTH / cols, cellH, glyphH: 8 * vscale,
    };
  }

  /** Bitmap-mode OCR input: the display plus the MOS font from the OS ROM. */
  private bitmapOcrInput(): BbcBitmapOcrInput {
    return {
      ram: this.memory.screen,
      displayStart: this.crtc.displayStart,
      stride: this.crtc.regs[1],
      rows: this.crtc.regs[6],
      bpp: bitmapMode(this.video.screenMode(this)).bpp,
      wrapSubtract: wrapSubtract(this.ic32.c0, this.ic32.c1),
      font: this.memory.master
        ? this.memory.roms[MASTER_FONT_BANK].subarray(MASTER_FONT, MASTER_FONT + BBC_FONT_BYTES)
        : this.memory.osRom.subarray(0, BBC_FONT_BYTES),
      logicalToPhysical: this.palette,
      palette: this.video.activePalette(),
    };
  }

  /** Screen text for the MCP `ocr` tool: Mode 7 is read from the teletext
   *  bytes, the bitmap modes are matched against the MOS font. */
  ocrScreenForMcp(_mode?: string): string {
    if (!this.isMode7()) return trimmedText(ocrBbcBitmap(this.bitmapOcrInput()).text);
    return this.screenText.ocr({
      ram: this.memory.screen,
      displayStart: this.crtc.displayStart,
      stride: this.crtc.regs[1],
      palette: this.video.activePalette(),
    });
  }

  /** Styled OCR (text + coloured HTML + match mask + paper) for the TEXT overlay. */
  ocrScreenStyled(): OcrResult {
    if (!this.isMode7()) return ocrBbcBitmap(this.bitmapOcrInput());
    return this.screenText.ocrStyled({
      ram: this.memory.screen,
      displayStart: this.crtc.displayStart,
      stride: this.crtc.regs[1],
      palette: this.video.activePalette(),
    });
  }

  // ── The Masters' configuration ─────────────────────────────────────────
  //
  // The 128's clock chip has RAM on its battery and the Compact has an EEPROM.
  // Either holds what `*CONFIGURE` sets, and the host keeps it. The time is kept as the host's own local time with whatever the user has set
  // it apart by, so summer time comes and goes with the host's.

  /** Injectable for tests: the host's local time, in milliseconds. */
  hostTime: () => number = () => { const now = new Date(); return now.getTime() - now.getTimezoneOffset() * 60_000; };
  /** The host time the clock was last wound on to. */
  private lastHostTime = 0;
  /** The configuration the host holds; null until it has been asked for one. */
  private savedConfiguration: Uint8Array | null = null;
  /** The second processor the configuration was last set up for. */
  private configuredFor = 'none';
  private configurationFrames = 0;

  /** What the machine remembers while it is off; null for one that does not. */
  private get configuration(): Uint8Array | null {
    return this.clock?.ram ?? this.eeprom?.data ?? null;
  }

  private get batteryKey(): string { return `${this.model}-cmos`; }

  async restorePersisted(): Promise<void> {
    const { clock, configuration, host } = this;
    if (!configuration || !host?.restoreMedia) return;
    try {
      const saved = await host.restoreMedia(this.batteryKey);
      if (saved) {
        const r = new StateReader(saved.data);
        if (clock) {
          this.lastHostTime = r.f64();
          clock.chip.loadState(r);
          // Kept since second processors were added.
          this.configuredFor = r.remaining > 0 ? r.str() : 'none';
          this.syncClock();
        } else {
          r.rawInto(configuration);
        }
      }
    } catch { /* unreadable storage: as it left the factory */ }
    this.savedConfiguration = configuration.slice();
  }

  /** Hand the configuration, and the clock, to the host, if the configuration has
   *  changed or `force` says to anyway. */
  private keepConfiguration(force: boolean): void {
    const { clock, configuration, host, savedConfiguration: saved } = this;
    if (!configuration || !host || !saved) return;
    if (!force && configuration.every((byte, n) => byte === saved[n])) return;
    const w = new StateWriter();
    if (clock) {
      w.f64(this.lastHostTime);
      clock.chip.saveState(w);
      w.str(this.configuredFor);
    } else {
      w.raw(configuration);
    }
    host.persistMedia(this.batteryKey, w.finish(), 'configuration');
    this.savedConfiguration = configuration.slice();
  }

  /** Put a Master's configuration back to what it was sold with. It takes
   *  effect at the next reset, as `*CONFIGURE` does. */
  restoreConfiguration(): void {
    this.clock?.restoreConfiguration();
    this.configuredFor = 'none';                 // set again for what is fitted at the reset
    this.eeprom?.data.set(compactConfiguration());
    this.keepConfiguration(true);
    this.setStatus('Configuration restored; it takes effect at the next reset');
  }

  /** The Master's OS looks for a second processor only when it is configured to.
   *  Its owner had to `*CONFIGURE` it after fitting one; here fitting or removing
   *  one does that, once, so what the user configures afterwards stands. */
  private configureForSecondProcessor(): void {
    if (this.clock === null || this.configuredFor === this.secondProcessorKind) return;
    this.configuredFor = this.secondProcessorKind;
    const board = this.secondProcessor;
    configureTube(this.clock.ram, board === null ? 'none' : board.internal ? 'internal' : 'external');
  }

  private setClockToHostTime(): void {
    this.lastHostTime = this.hostTime();
    const now = new Date(this.lastHostTime);
    this.clock?.setTime({
      year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, day: now.getUTCDate(),
      weekday: now.getUTCDay(), hour: now.getUTCHours(), min: now.getUTCMinutes(), sec: now.getUTCSeconds(),
    });
  }

  /** Let the clock catch up with real time, not emulated time: turbo does not
   *  make it race. */
  private syncClock(): void {
    if (!this.clock) return;
    const now = this.hostTime();
    const seconds = (now - this.lastHostTime) / 1000;
    this.lastHostTime = now;
    if (seconds > 0) this.clock.chip.advance(Math.min(seconds, CLOCK_CATCH_UP_LIMIT));
  }

  /** Once a frame: hand the host a configuration the program has changed. */
  private checkConfiguration(): void {
    if (this.savedConfiguration === null) return;
    if (++this.configurationFrames >= CONFIGURATION_CHECK_FRAMES) {
      this.configurationFrames = 0;
      this.keepConfiguration(false);
    }
  }

  override stop(): void {
    this.keepConfiguration(true);
    super.stop();
  }

  override destroy(): void {
    this.keepConfiguration(true);
    super.destroy();
  }

  // ── Snapshots (.bbcstate; see shared/native-state.ts for the container) ──

  /** CRC-32s of the OS ROM and the sixteen sideways sockets (an empty socket
   *  reads as zeros), for the snapshot header. */
  stateRomCrcs(): number[] {
    // A socket fitted with RAM holds whatever the program put there, not
    // firmware: it counts as empty (the state carries its contents).
    const empty = crc32(new Uint8Array(this.memory.osRom.length));
    return [
      crc32(this.memory.osRom),
      ...this.memory.roms.map((rom, n) => ((this.memory.ramBanks >> n) & 1 ? empty : crc32(rom))),
    ];
  }

  /** Sideways RAM, as the Hardware pane names it. */
  private static swrName(mask: number): string {
    const banks: number[] = [];
    for (let n = 0; n < 16; n++) if ((mask >> n) & 1) banks.push(n);
    return banks.length === 0 ? 'none' : `banks ${banks.join(', ')}`;
  }

  /** A disc interface, as the Hardware pane names it. */
  private static discName(system: string): string {
    return system === 'acorn' ? 'the 8271 interface' : system === '1770' ? 'the 1770 interface' : 'no disc interface';
  }

  private get secondProcessorKind(): BbcSecondProcessor { return this.secondProcessor?.kind ?? 'none'; }

  /** A second processor, as the Peripherals pane names it. */
  private static secondProcessorName(kind: string): string {
    return kind === 'none' ? 'no second processor' : `a ${kind.toUpperCase()} second processor`;
  }

  /**
   * Write the machine's state between frames. The video ULA's line drawing,
   * the SAA5050's attributes and the frame's accuracy are all started afresh
   * at the top of every frame, so nothing of them is carried. `withMedia`
   * adds the discs and the tape; the refresh path leaves them to the shell.
   * Host input (held keys) is live state, not machine state.
   */
  saveState(w: StateWriter, withMedia: boolean): void {
    this.completeFrame();
    // The disc interface first, so a restore can refuse a mismatch before it
    // changes anything.
    w.section('CONF', () => { w.str(this.diskSystem); w.u8(this.driveCount); w.u8(this.memory.basicSocket); w.str(this.secondProcessorKind); });
    // Sideways RAM: which sockets are RAM, then their contents. Early in the
    // file so a restore can refuse a mismatch before it changes anything.
    w.section('SWR ', () => {
      w.u16(this.memory.ramBanks);
      for (let n = 0; n < 16; n++) if ((this.memory.ramBanks >> n) & 1) w.raw(this.memory.roms[n]);
    });
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameNumber); w.f64(this.frameStartT); w.f64(this.frameEndT);
      w.u8(this.viaAccum); w.bool(this.prevVsync); w.u32(this.bootShiftFrames);
      const ic = this.ic32;
      w.bool(ic.soundEnabled); w.bool(ic.keyboardScan); w.u8(ic.c0); w.u8(ic.c1);
      w.bool(ic.capsLock); w.bool(ic.shiftLock);
      w.u8(this.videoUlaControl); w.u8(this.videoPaletteRegister); w.u8(this.serialUlaControl);
      w.raw(this.palette);
    });
    w.section('MEM ', () => {
      w.raw(this.memory.ram);
      w.u8(this.memory.romsel);
    });
    if (this.memory.plus) {
      w.section('PLUS', () => {
        w.raw(this.memory.aux);
        w.bool(this.memory.pagedRamOn); w.bool(this.memory.shadowOn);
      });
    }
    if (this.memory.master) {
      w.section('MAST', () => {
        w.raw(this.memory.aux);
        w.bool(this.memory.pagedRamOn); w.u8(this.memory.acccon);
        this.clock?.saveState(w);
        this.eeprom?.saveState(w);
      });
    }
    w.section('CRTC', () => this.crtc.saveState(w));
    w.section('SVIA', () => this.sysVia.saveState(w));
    w.section('UVIA', () => this.userVia.saveState(w));
    w.section('PSG ', () => this.psg.saveState(w));
    w.section('ACIA', () => this.acia.saveState(w));
    w.section('ADC ', () => {
      this.adc.saveState(w);
      this.sticks.saveState(w);
      w.bool(this.fire[0]); w.bool(this.fire[1]);
    });
    w.section('TAPE', () => this.cassette.saveState(w, withMedia));
    this.saveMedia(w, withMedia);
    w.section('DISC', () => this.disc?.saveState(w));
    const second = this.secondProcessor;
    if (second !== null) w.section('TUBE', () => second.saveState(w));
  }

  /**
   * Restore a state written by `saveState` into this machine, which has the
   * same model; one saved with another disc interface or drive count is
   * refused before anything changes. The frame loop must be stopped. The ROMs, settings and, for a state without media, the
   * drives and tape stay as they are.
   */
  loadState(r: StateReader): void {
    let basicSocket: number;
    {
      const s = r.section('CONF');
      const disc = s.str();
      const drives = s.u8();
      if (disc !== this.diskSystem) {
        throw new Error(`This snapshot was saved with ${BbcMachine.discName(disc)} and this BBC has ${BbcMachine.discName(this.diskSystem)}; change it in the Hardware pane and load it again`);
      }
      if (disc !== 'none') this.checkDriveCount(drives, 'BBC');
      // A state from 0.14.0 or before does not say: BASIC was in 15.
      basicSocket = s.remaining > 0 ? s.u8() : 15;
      const second = s.remaining > 0 ? s.str() : 'none';
      if (second !== this.secondProcessorKind) {
        throw new Error(`This snapshot was saved with ${BbcMachine.secondProcessorName(second)} and this BBC has ${BbcMachine.secondProcessorName(this.secondProcessorKind)}; change it in the Peripherals pane and load it again`);
      }
    }
    // A state from before sideways RAM existed has none.
    let swr: StateReader | null = null;
    let swrMask = 0;
    if (r.peekSection('SWR ')) {
      swr = r.section('SWR ');
      swrMask = swr.u16();
    }
    if (swrMask !== this.memory.ramBanks) {
      if (this.memory.plus) {
        const size = (mask: number): string => (mask === 0 ? '64K' : '128K');
        throw new Error(`This snapshot was saved on a B+ with ${size(swrMask)} and this one has ${size(this.memory.ramBanks)}; change Memory in the Hardware pane and load it again`);
      }
      throw new Error(`This snapshot was saved with sideways RAM in ${BbcMachine.swrName(swrMask)} and this BBC has ${BbcMachine.swrName(this.memory.ramBanks)}; change it in the Hardware pane and load it again`);
    }
    this.abandonFrame();
    this.memory.seatBasic(basicSocket);
    if (swr !== null) {
      for (let n = 0; n < 16; n++) if ((swrMask >> n) & 1) swr.rawInto(this.memory.roms[n]);
    }
    this.cpu.loadState(r.section('CPU '));
    {
      const s = r.section('MACH');
      this.frameNumber = s.f64(); this.frameStartT = s.f64(); this.frameEndT = s.f64();
      this.viaAccum = s.u8(); this.prevVsync = s.bool(); this.bootShiftFrames = s.u32();
      this.ic32 = {
        soundEnabled: s.bool(), keyboardScan: s.bool(), c0: s.u8(), c1: s.u8(),
        capsLock: s.bool(), shiftLock: s.bool(),
      };
      this.videoUlaControl = s.u8(); this.videoPaletteRegister = s.u8(); this.serialUlaControl = s.u8();
      s.rawInto(this.palette);
    }
    {
      const s = r.section('MEM ');
      s.rawInto(this.memory.ram);
      this.memory.selectRom(s.u8());
    }
    if (this.memory.plus) {
      const s = r.section('PLUS');
      s.rawInto(this.memory.aux);
      this.memory.pagedRamOn = s.bool(); this.memory.setShadow(s.bool());
    }
    if (this.memory.master) {
      const s = r.section('MAST');
      s.rawInto(this.memory.aux);
      this.memory.pagedRamOn = s.bool(); this.memory.setAcccon(s.u8());
      this.clock?.loadState(s);
      this.eeprom?.loadState(s);
    }
    this.crtc.loadState(r.section('CRTC'));
    this.sysVia.loadState(r.section('SVIA'));
    this.userVia.loadState(r.section('UVIA'));
    if (this.mouse !== null) { this.mouse.reset(); this.updateUserPort(); }   // as the host holds them
    this.psg.loadState(r.section('PSG '));
    this.acia.loadState(r.section('ACIA'));
    {
      const s = r.section('ADC ');
      this.adc.loadState(s);
      this.sticks.loadState(s);
      this.fire[0] = s.bool(); this.fire[1] = s.bool();
    }
    this.cassette.loadState(r.section('TAPE'));
    const withMedia = this.loadMedia(r);
    {
      const s = r.section('DISC');
      this.disc?.loadState(s);
    }
    this.secondProcessor?.loadState(r.section('TUBE'));
    // States from 0.13.0 end with 'PRNT' and 'RS42' sections, for printer and
    // RS423 ports that are no longer emulated; they are left unread.

    this.settleAfterLoad(withMedia);
    this.activity.psgWrites = 0;
    this.video.render(this);
    this.needsDisplay = true;
  }
}

/** Portio-trace names for the BBC Micro's FRED, JIM and SHEILA pages. */
function bbcIoLabel(addr: number, board: BbcBoard): string {
  if (addr < 0xFD00) return 'FRED';
  if (addr < 0xFE00) return 'JIM';
  const o = addr & 0xFF;
  if (o < 0x08) return 'CRTC';
  if (board === 'compact' && o < 0x20) return 'SHEILA';
  if (o < 0x10) return 'ACIA';
  if (board === 'master' || board === 'compact') {
    if (o < 0x18) return 'SERULA';
    if (o < 0x20) return 'ADC';
    if (o < 0x24) return 'VIDULA';
    if (o < 0x30) return 'FDC';
    if (o < 0x40) return ['ROMSEL', 'ACCCON', 'ECONET', 'ECONET'][(o - 0x30) >> 2];
    if (o >= 0x80 && o < 0xE0) return o >= 0xA0 && o < 0xC0 ? 'ECONET' : 'SHEILA';
  }
  if (o < 0x20) return 'SERULA';
  if (o < 0x30) return 'VIDULA';
  if (o < 0x40) return board === 'plus' && (o & 4) !== 0 ? 'SHADOW' : 'ROMSEL';
  return ['SYSVIA', 'USRVIA', 'FDC', 'ECONET', 'ADC', 'TUBE'][(o - 0x40) >> 5];
}
