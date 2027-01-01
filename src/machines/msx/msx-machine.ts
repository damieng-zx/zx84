/**
 * MsxMachine — MSX orchestrator (MSX1: Toshiba HX-10, Sony HB-55 and HB-55P;
 * MSX2: Philips NMS 8245).
 *
 * The MSX counterpart to `Spectrum` / `CpcMachine` / `EinsteinMachine`: it owns
 * the Z80, AY-3-8910 PSG and TMS9929A VDP (all reused unchanged) plus MSX-
 * specific parts — the 8255 PPI (keyboard scan + primary-slot select), the slot-
 * paged memory and the keyboard — and drives its own field loop (313 PAL lines at
 * 50 Hz or 262 NTSC lines at 60 Hz, per the model's {@link MsxConfig}). Implements
 * the shared `Machine` interface so `emulator.ts`, the UI and the MCP server
 * treat it like any other machine.
 *
 * Unlike the Einstein, the MSX wires the VDP's end-of-active-display interrupt
 * straight to the Z80 /INT and services it in interrupt mode 1 (RST 38h); and
 * because MSX BASIC lives in the 32KB internal ROM, the machine boots straight
 * to the BASIC "Ok" prompt with no disk.
 *
 * An MSX2 has a V9938 in place of the TMS9918A, whose software picks a 313- or
 * 262-line field as it runs, and a battery-backed clock.
 *
 * Snapshots are zx84's own `.msxstate` (see snapshots/msx-state.ts).
 */

import type { HardwareColors } from '@/display/recolor.ts';
import { Z80 } from '@/cores/z80.ts';
import { AY3891x } from '@/cores/ay-3-8910.ts';
import { WD179x } from '@/cores/wd179x.ts';
import { Tms9918a, MSX_PALETTES } from '@/cores/tms9918a.ts';
import { V9938, V9938_CYCLES_PER_LINE } from '@/cores/v9938.ts';
import { V9938Raster } from '@/cores/v9938-raster.ts';
import { TapeDeck } from '@/media/tape/tap.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { Audio } from '@/audio.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { disasmOne, type DisasmLine } from '@/debug/z80/disasm.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import { Z80Trace } from '@/debug/z80/trace.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import { soundDeviceGains } from '@/machines/machine.ts';
import type { AuxRomRequest, Machine, MachineHost, MachineKind, MachineDescriptor, BorderMode, SettingsView } from '@/machines/machine.ts';
import { applyAySettings } from '@/machines/shared/ay-settings.ts';
import { resolveDriveCount } from '@/machines/shared/drive-count.ts';
import { GUNSTICK_ID, Gunstick } from '@/machines/shared/gunstick.ts';
import { msxDescriptor } from '@/machines/msx/descriptor.ts';
import { createMsxServices, type MsxServices } from '@/machines/msx/services/index.ts';
import type { MsxModel } from '@/models.ts';
import type { OcrGridName, OcrResult } from '@/ocr/ocr.ts';
import { MsxScreenText, msxTextGrid } from '@/ocr/msx.ts';
import { MsxCassette, MSX_TAPION, MSX_TAPIN, MSX_TAPOON, MSX_TAPOUT } from '@/machines/msx/msx-tape.ts';
import { MsxMemory, type MsxMapper } from '@/machines/msx/msx-memory.ts';
import { MsxClock } from '@/machines/msx/msx-clock.ts';
import { MsxKeyboard } from '@/machines/msx/msx-keyboard.ts';
import { MsxJoystick } from '@/machines/msx/msx-joystick.ts';
import { MsxDiskInterface } from '@/machines/msx/peripherals/disk-interface.ts';
import { msxDiskAuxRom, msxFirmwareAuxRom, msxSubRomAuxRom } from '@/machines/msx/aux-roms.ts';
import { MsxPpi, installMsxMemoryHooks, wireMsxPortIO } from '@/machines/msx/msx-io.ts';
import { createMsxConfig, type MsxConfig } from '@/machines/msx/config.ts';
import { Z80MachineBase } from '@/machines/shared/z80-machine-base.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import { msxChips } from '@/machines/msx/chip-dump.ts';
import { crc32, StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { readDskImage, writeDskImage } from '@/media/floppy/disk-state.ts';
import {
  MSX_CPU_CLOCK, MSX_PSG_CLOCK, MSX_MAX_DRIVES,
  MSX_NTSC_LINES, MSX_PAL_LINES, MSX_T_PER_LINE,
} from '@/machines/msx/constants.ts';

/** The key click's level against the AY at full scale, before its Sound-pane volume. */
const KEY_CLICK_GAIN = 0.5;

/** The TMS9918A's active lines (0..191); it raises its vblank as line 191 ends.
 *  The V9938 has 192 or 212. */
const ACTIVE_LINES = 192;

/** V9938 R9 bit 1 (NT): set for a 313-line 50 Hz field, clear for 262 at 60 Hz. */
const R9_NT = 0x02;
/** How often the clock is looked at for something new to store: once a second. */
const CLOCK_CHECK_FRAMES = 50;
/** The V9938's own 128KB of VRAM, below its expansion bank. */
const V9938_MAIN_VRAM = 0x20000;

export class MsxMachine extends Z80MachineBase implements Machine {
  protected get audioChip(): AY3891x { return this.ay; }
  protected override get frameHz(): number { return this._frameHz; }
  readonly kind: MachineKind = 'msx';
  readonly model: MsxModel;
  readonly config: MsxConfig;
  /** Operator's panel (shell / MCP) — null when running headless. */
  host: MachineHost | null = null;
  /** The service surface (§3.3): the only way shell/UI/MCP reach internals. */
  readonly services: MsxServices;

  readonly cpu: Z80;
  readonly memory: MsxMemory;
  readonly ay: AY3891x;
  readonly vdp: Tms9918a | V9938;
  /** The MSX2's clock chip, or null. */
  readonly clock: MsxClock | null;
  readonly keyboard: MsxKeyboard;
  readonly joystick: MsxJoystick;
  readonly ppi: MsxPpi;
  /** The floppy disk interface: WD2793 + Disk BASIC ROM. A card in slot 3 of an
   *  MSX1, on the board in 3-3 of the NMS 8245. */
  readonly diskIf = new MsxDiskInterface();
  /** Its controller, as the shared `Machine.fdc` surface (inert until fitted). */
  readonly fdc: WD179x = this.diskIf.fdc;
  /** Disk interface fitted (needs its Disk BASIC ROM loaded as well). */
  floppyEnabled: boolean;
  /** How many of the interface's two drives are fitted (Drives pane choice). */
  driveCount = MSX_MAX_DRIVES;
  /** The cassette recorder's pulse-level deck: its signal is PSG register 14
   *  bit 7, and it moves only while the motor relay (PPI port C bit 4, low =
   *  on) is closed. */
  readonly tape: TapeDeck;
  /** "Fast ROM loading": the BIOS TAPION/TAPIN traps serve a mounted `.cas`. */
  tapeFastRom = true;
  /** "Turbo while loading": run flat out while the motor turns a playing tape. */
  tapeTurbo = true;
  /** CPU time the deck has been advanced to. */
  private tapeT = 0;
  readonly mixer: AudioMixer;
  readonly audio: Audio;
  display: IScreenRenderer | null;

  /** Per-frame I/O activity for the status-bar LEDs / tape progress. */
  readonly activity = { kbdReads: 0, ayWrites: 0, casReads: 0, fdcAccesses: 0, tapeReads: 0 };

  /** Screen-text OCR engine for the MCP `ocr` tool and the TEXT overlay. */
  readonly screenText = new MsxScreenText();

  /** MHT Gunstick light gun in joystick port 1. */
  readonly gunstick = new Gunstick();

  /** Cassette (.cas) — loaded on demand; served through BIOS traps. */
  readonly cassette = new MsxCassette();

  /** Name of the mounted cartridge (empty if none), for the ROM pane. */
  cartridgeName = '';

  /** Kana-lock LED (PSG port B bit 7, active-low): lit while a Japanese MSX is
   *  in kana input mode. Always false on a machine whose BIOS never drives it. */
  kanaLed = false;

  /** Frame-buffer geometry, from the descriptor. */
  private readonly _screenW: number;
  private readonly _screenH: number;
  private readonly _borderL: number;
  private readonly _borderT: number;
  /** RGBA frame buffer + a Uint32 view for fast VDP writes. */
  private readonly _pixels: Uint8Array;
  private readonly _pixels32: Uint32Array;
  get pixels(): Uint8Array { return this._pixels; }

  /** The field in progress: its scanlines, T-states and rate. Fixed on an MSX1;
   *  a V9938's follow R9 and are latched as each field starts. */
  private _lines: number;
  private _tStatesPerFrame: number;
  private _frameHz: number;
  private _activeLines = ACTIVE_LINES;
  /** Lays the V9938's lines out in the buffer; null with a TMS9918A. */
  private readonly raster: V9938Raster | null;
  /** T-state the scanline in progress started at. */
  private lineStartT = 0;
  get tStatesPerFrame(): number { return this._tStatesPerFrame; }

  constructor(model: MsxModel, display?: IScreenRenderer | null) {
    super();
    this.model = model;
    this.config = createMsxConfig(model);
    this.floppyEnabled = this.config.hasFDC;
    this.cpu = new Z80();
    this.cpu.m1WaitStates = 1; // MSX adds one WAIT clock to each opcode fetch.
    this.cpu.onInterrupt = (handler, nmi) => this.noteInterrupt(handler, nmi);
    this.memory = new MsxMemory(this.config.layout, this.config.ramKB, this.config.ramAtPowerOn);
    this.ay = new AY3891x(MSX_PSG_CLOCK, 48000, 'ABC');
    this.vdp = this.config.vdp === 'v9938' ? new V9938(false) : new Tms9918a();
    this.clock = this.config.clock ? new MsxClock() : null;
    this.keyboard = new MsxKeyboard();
    this.joystick = new MsxJoystick();
    this.joystick.gunstick = this.gunstick;
    this.joystick.gunSeesLight = () => this.gunSeesLight();
    this.ppi = new MsxPpi(this.memory, this.keyboard);
    this.tape = new TapeDeck(MSX_CPU_CLOCK);
    // Tape timings are written in 3.5 MHz T-states; the MSX runs at 3.58 MHz.
    this.audio = new Audio();
    this.mixer = new AudioMixer(MSX_CPU_CLOCK);
    // The 1-bit "beeper" path carries the PPI port C bit 7 key click.
    this.mixer.beeperGain = KEY_CLICK_GAIN;
    this.mixer.ayGain = 1;
    this.display = display ?? null;

    const { screen } = this.descriptor;
    this._screenW = screen.width;
    this._screenH = screen.height;
    this._borderL = screen.borderLeft;
    this._borderT = screen.borderTop;
    this._pixels = new Uint8Array(this._screenW * this._screenH * 4);
    this._pixels32 = new Uint32Array(this._pixels.buffer);
    this._lines = this.config.linesPerFrame;
    this._tStatesPerFrame = this.config.tStatesPerFrame;
    this._frameHz = this.config.frameHz;

    this.raster = null;
    if (this.vdp instanceof V9938) {
      this.vdp.linePosition = () => Math.min(V9938_CYCLES_PER_LINE - 1,
        Math.max(0, (this.cpu.tStates - this.lineStartT) * (V9938_CYCLES_PER_LINE / MSX_T_PER_LINE)));
      this.raster = new V9938Raster(this.vdp, screen.borderLeft, screen.height, screen.activeHeight);
    }

    installMsxMemoryHooks(this);
    wireMsxPortIO(this);

    this.services = createMsxServices(this);
  }

  attachHost(host: MachineHost): void { this.host = host; }

  get descriptor(): MachineDescriptor { return msxDescriptor(this.model); }
  get frameWidth(): number { return this._screenW; }
  get frameHeight(): number { return this._screenH; }
  /** Nominal CPU clock (3.58 MHz). */
  get cpuClockHz(): number { return this.tape.cpuClock; }

  /** `.scr` export: the VDP's VRAM *is* the screen (16KB, or the V9938's 128KB). */
  screenExportBytes(): Uint8Array { return this.vdp.vram.slice(0, V9938_MAIN_VRAM); }

  /** RAM export: the physical RAM image (64K on the HX-10, 16K on the HB-55,
   *  the mapper's segments in order on an MSX2). */
  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.ramBytes(), filename: `ram-${this.config.ramKB}k.bin` };
  }

  /** Apply the MSX-specific settings: the TMS9918A colour map (a V9938's palette
   *  is its software's) and the master volume (AY/PSG-only). */
  applySettings(view: SettingsView): void {
    if (this.vdp instanceof Tms9918a) {
      this.vdp.palette = MSX_PALETTES[view.get('msx-color-map', 'pal') as keyof typeof MSX_PALETTES];
    }
    this.audio.setVolume(view.get('volume', 70) / 100);
    // The key click and the AY each have a volume; 100 % keeps the hardware's levels.
    const gains = soundDeviceGains(this.descriptor.ui.soundDevices, view);
    this.mixer.beeperGain = KEY_CLICK_GAIN * gains.beeper;
    this.mixer.ayGain = gains.psg;
    // A Konami SCC cartridge feeds the mixer's mono line-level input.
    this.mixer.monoGain = gains.scc ?? 1;
    this.tapeFastRom = view.get('tape-instant-rom', true);
    this.tapeTurbo = view.get('tape-turbo-load', true);
    applyAySettings(this.ay, view);
    this.gunstick.fitted = view.get('light-sensor', 'none') === GUNSTICK_ID;
    // The Hardware pane's "reset settings" turns the option off underneath a
    // fitted card: take it out and cold-start, since Disk BASIC's hooks into
    // slot 3 must not outlive it. (Fitting is prepare()'s job — it has the ROM.)
    if (this.floppyEnabled && !this.config.hasFDC && !view.get('msx-floppy', false)) {
      const wasRunning = this.running;
      this.setFloppyEnabled(false);
      this.reset();
      if (wasRunning) void this.start();
    }
  }

  // ── Machine: lifecycle ───────────────────────────────────────────────

  loadROM(data: Uint8Array): void {
    this.memory.loadROM(data);
    this.setStatus('ROM loaded');
  }

  /** Install the model's on-board firmware ROM (HB-55 Personal Data Bank). */
  loadFirmware(data: Uint8Array): void {
    this.memory.loadFirmware(data);
  }

  /** Install the MSX2 sub-ROM. */
  loadSubRom(data: Uint8Array): void {
    this.memory.loadSubRom(data);
  }

  /** Insert a disk into drive `unit` (0 = A:, 1 = B:) of the disk interface. */
  loadDisk(image: DskImage, unit = 0): void {
    this.fdc.insertDisk(image, unit);
  }

  /** Install the Disk BASIC ROM and (re)map slot 3. */
  loadDiskRom(data: Uint8Array): void {
    this.diskIf.loadROM(data);
    this.syncDiskSlot();
  }

  /** Fit or remove an MSX1's floppy disk interface. Removing it ejects both drives. */
  setFloppyEnabled(enabled: boolean): void {
    if (!enabled && this.floppyEnabled) {
      this.fdc.ejectDisk(0);
      this.fdc.ejectDisk(1);
    }
    this.floppyEnabled = enabled;
    this.syncDiskSlot();
  }

  /** The card only appears in slot 3 once it is enabled *and* has its ROM —
   *  without the ROM there is nothing for the BIOS slot scan to find. */
  private syncDiskSlot(): void {
    this.memory.setDiskInterface(this.floppyEnabled && this.diskIf.romLoaded ? this.diskIf : null);
  }

  /** Configure the fitted disk interface from settings; the Disk BASIC ROM it
   *  needs is returned for the shell to fetch before the machine is reset. */
  prepare(view: SettingsView): AuxRomRequest[] {
    this.fdc.writeProtect[0] = view.get('write-protect-a', false);
    this.fdc.writeProtect[1] = view.get('write-protect-b', false);
    this.driveCount = resolveDriveCount(view, 'msx', MSX_MAX_DRIVES, this.descriptor.ui.defaultBuiltinDrives);
    for (let u = 0; u < this.fdc.connected.length; u++) this.fdc.connected[u] = u < this.driveCount;
    if (!this.config.hasFDC) this.setFloppyEnabled(view.get('msx-floppy', false));
    const requests: AuxRomRequest[] = [];
    if (this.config.subRom !== null && !this.memory.hasSubRom) requests.push(msxSubRomAuxRom(this));
    // Optional on-board firmware (HB-55 Data Bank): a missing ROM only costs
    // that feature — the BIOS and BASIC still boot without it.
    if (this.config.firmware !== null && !this.memory.hasFirmware) requests.push(msxFirmwareAuxRom(this));
    if (this.floppyEnabled && !this.diskIf.romLoaded) requests.push(msxDiskAuxRom(this));
    return requests;
  }

  /** Mount a `.cas` cassette image (on the deck, and for the BIOS traps). */
  mountCas(data: Uint8Array, name = 'tape.cas'): void {
    this.services.tape.mount(data, /\.cas$/i.test(name) ? name : `${name}.cas`);
    this.setStatus(`Cassette: ${name || 'loaded'} — type CLOAD or BLOAD"CAS:"`);
  }

  /** Insert a cartridge ROM into slot 1, with `mapper` or (by default) the
   *  guessed one. The caller resets the machine so the BIOS slot scan finds
   *  and auto-runs it. */
  insertCartridge(data: Uint8Array, name = '', mapper?: MsxMapper): void {
    this.memory.insertCartridge(data, mapper);
    this.cartridgeName = name;
  }

  /** Re-insert the mounted cartridge with another mapper (null = the guessed
   *  one) and power-cycle, as swapping the board would. */
  setCartridgeMapper(mapper: MsxMapper | null): void {
    const rom = this.memory.cartridgeRom;
    if (!rom) return;
    this.stop();
    this.memory.insertCartridge(rom, mapper ?? undefined);
    this.reset();
  }

  // ── Cassette ─────────────────────────────────────────────────────────

  /** The motor relay (PPI port C bit 4, active low). */
  get cassetteMotorOn(): boolean { return (this.ppi.readC() & 0x10) === 0; }

  /** Whether the deck is turning a tape that is playing. */
  get tapeMoving(): boolean {
    return this.cassetteMotorOn && this.tape.playing && !this.tape.paused;
  }

  /** Bring the deck up to the current CPU time. Called before anything that
   *  reads the signal or changes the motor, and at the end of every frame. */
  syncTape(): void {
    const now = this.cpu.tStates;
    const dt = now - this.tapeT;
    this.tapeT = now;
    if (dt > 0 && this.tapeMoving) this.tape.advance(dt);
  }

  /** The cassette input (PSG register 14 bit 7) as the CPU reads it now:
   *  the deck's signal while it turns, else the idle high level. */
  cassetteInput(): number {
    this.syncTape();
    if (!this.tapeMoving) return 1;
    this.activity.tapeReads++;
    return this.tape.earBit & 1;
  }

  /** Remove the cartridge from slot 1. */
  ejectCartridge(): void {
    this.memory.removeCartridge();
    this.cartridgeName = '';
  }

  /** Resolve the Memory-pane ROM region: the 32KB internal ROM at &0000. */
  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    if (value === 'rom0') return { data: this.memory.getRom(), baseAddr: 0x0000 };
    const firmware = this.memory.getFirmware();
    if (value === 'rom-firmware' && firmware) return { data: firmware, baseAddr: (this.memory.firmwarePage ?? 0) * 0x4000 };
    const subRom = this.memory.getSubRom();
    if (value === 'rom-sub' && subRom) return { data: subRom, baseAddr: 0x0000 };
    if (value === 'rom-disk' && this.diskIf.romLoaded) return { data: this.diskIf.getRom(), baseAddr: 0x4000 };
    return null;
  }

  /** RET from a trapped BIOS routine: pop the return address into PC. */
  private retFromTrap(): void {
    const sp = this.cpu.sp;
    const lo = this.memory.readByte(sp);
    const hi = this.memory.readByte((sp + 1) & 0xFFFF);
    this.cpu.sp = (sp + 2) & 0xFFFF;
    this.cpu.pc = ((hi << 8) | lo) & 0xFFFF;
    this.cpu.tStates += 11;
  }

  /** TAPION: skip to the next block header; CY set on failure. The deck
   *  moves on to the block after the one being read, so a loader that takes
   *  over from the BIOS hears the rest of the tape. */
  private trapTapion(): void {
    const found = this.cassette.findHeader();
    this.cpu.setFlag(Z80.FLAG_C, !found);
    this.activity.casReads++;
    const deck = this.tape;
    if (found && deck.blocks.length > 0) {
      deck.position = Math.min(this.cassette.currentBlock() + 1, deck.blocks.length);
      if (deck.playing) deck.startPlayback();
    }
    this.retFromTrap();
  }

  /** TAPIN: read one byte into A; CY set at end of stream. */
  private trapTapin(): void {
    this.activity.casReads++;
    const b = this.cassette.readByte();
    if (b < 0) {
      this.cpu.setFlag(Z80.FLAG_C, true);
    } else {
      this.cpu.a = b & 0xFF;
      this.cpu.setFlag(Z80.FLAG_C, false);
    }
    this.retFromTrap();
  }

  /** TAPOON: begin a saved block (sync ID); CY clear = success. */
  private trapTapoon(): void {
    this.cassette.beginRecordBlock();
    this.cpu.setFlag(Z80.FLAG_C, false);
    this.retFromTrap();
  }

  /** TAPOUT: save the byte in A; CY clear = success. */
  private trapTapout(): void {
    this.cassette.recordByte(this.cpu.a);
    this.cpu.setFlag(Z80.FLAG_C, false);
    this.retFromTrap();
  }

  setBorderSize(mode: BorderMode): void {
    // The VDP always renders into the full framebuffer with the active area
    // centred; cropping is a pure display concern.
    const frac = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(this._borderL * (1 - frac));
    const cropY = Math.round(this._borderT * (1 - frac));
    this.gunstick.crop(cropX, cropY, this._screenW, this._screenH);
    if (this.display) {
      this.display.setViewport(
        cropX, cropY,
        this._screenW - cropX * 2,
        this._screenH - cropY * 2,
      );
    }
  }

  // ── The clock's battery ──────────────────────────────────────────────
  //
  // The clock keeps the time and the SET options (screen, title, prompt,
  // password) while the machine is off. The host stores them.

  /** Set once the host has been asked for the stored clock, so that a machine
   *  thrown away before that cannot overwrite it. */
  private clockRestored = false;
  private clockFrames = 0;
  private get clockKey(): string { return `${this.model}-clock`; }

  async restorePersisted(): Promise<void> {
    const { clock, host } = this;
    if (!clock || !host?.restoreMedia) return;
    try {
      const saved = await host.restoreMedia(this.clockKey);
      if (saved) clock.loadState(new StateReader(saved.data));
    } catch { /* unreadable storage: a clock with a flat battery */ }
    clock.changed = false;
    this.clockRestored = true;
  }

  /** Hand the clock to the host. */
  private keepClock(): void {
    const { clock, host } = this;
    if (!clock || !host || !this.clockRestored) return;
    const w = new StateWriter();
    clock.saveState(w);
    clock.changed = false;
    host.persistMedia(this.clockKey, w.finish(), 'clock');
  }

  /** Once a frame: store the clock soon after the program sets something. */
  private checkClock(): void {
    if (++this.clockFrames < CLOCK_CHECK_FRAMES) return;
    this.clockFrames = 0;
    if (this.clock?.changed) this.keepClock();
  }

  override stop(): void {
    this.keepClock();
    super.stop();
  }

  override destroy(): void {
    this.keepClock();
    super.destroy();
  }

  reset(): void {
    this.stop();
    this.cpu.powerOn();
    // The MSX runs in interrupt mode 1 (VDP INT → RST 38h). Z80.reset() already
    // defaults im=1, so — unlike the Einstein — we must NOT force im=2 here.
    this.ay.reset();
    this.vdp.reset();
    this.raster?.reset();
    this.memory.reset();
    // Keys are the host's: one held down stays down through a reset, which is
    // how CTRL gives up the second drive and SHIFT leaves the disks out.
    this.keyboard.selectRow(0);
    this.joystick.reset();
    this.gunstick.reset();
    this.ppi.reset();
    this.diskIf.reset();
    this.kanaLed = false;
    this.cassette.clearRecording();
    this.tapeT = this.cpu.tStates;
    this.audio.reset();
    this.mixer.reset();
    this.resetFrameCount();
    this.needsDisplay = true;
    this.setStatus('Reset');
  }

  // start / stop / destroy / tick / runUntil live on BaseMachine.

  get hardwareColors(): HardwareColors | undefined { return this.vdp instanceof Tms9918a ? this.vdp.visiblePalette : undefined; }
  protected framePixels(): Uint8Array { return this._pixels; }

  protected inTurbo(): boolean { return this.turbo || (this.tapeTurbo && this.tapeMoving); }

  /** Whether the Gunstick sees light now, from the lines drawn so far this frame. */
  gunSeesLight(): boolean {
    const top = this.raster ? this.raster.top(this._activeLines) : this._borderT;
    // The V9938's buffer has two pixels to one of a 256-pixel screen.
    const halfWidth = this.raster ? 6 : 3;
    return this.gunstick.seesLight(this._pixels32, this._screenW, this._screenH, top + this.fLine - 1, halfWidth);
  }

  /**
   * Execute one field (PAL or NTSC). Runs the CPU scanline by scanline; renders the
   * active lines; at the end of the active display raises the VDP vblank, which
   * (with R1 interrupt-enable set) pulls the Z80 /INT — serviced in IM 1.
   */
  /** The next line of the frame in progress to run (it carries over a stop). */
  private fLine = 0;

  /** Frame line 0 is the VDP's first active line; the frame interrupt comes
   *  at the end of the last active line. Each line is drawn when the CPU
   *  reaches its end. */
  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: this._tStatesPerFrame / this._lines,
      linesPerFrame: this._lines,
      displayStart: 0,
      note: 'line 0 is the first active line of the VDP; each line is drawn whole when the CPU reaches its end, so a VDP write shows from the line it is made in; the frame interrupt comes at the end of the last active line (191, or 211 in the V9938\'s 212-line mode)',
    };
  }

  /** Take the length and active height of the next field from the V9938. */
  private latchField(vdp: V9938): void {
    this._lines = (vdp.regs[9] & R9_NT) !== 0 ? MSX_PAL_LINES : MSX_NTSC_LINES;
    this._tStatesPerFrame = this._lines * MSX_T_PER_LINE;
    this._frameHz = MSX_CPU_CLOCK / this._tStatesPerFrame;
    this._activeLines = vdp.visibleHeight;
  }

  protected runFrame(): void {
    const debugStep = this.needsInstructionChecks();
    const skipAudio = this.speedMultiplier !== 1 || (this.tapeTurbo && this.tapeMoving);
    const scc = this.memory.cart.scc;
    if (scc) scc.clocksPerSample = this.mixer.tStatesPerSample;
    const v9938 = this.vdp instanceof V9938 ? this.vdp : null;
    if (v9938 && !this.midFrame) this.latchField(v9938);
    const linesPerFrame = this._lines;
    const tPerLine = this._tStatesPerFrame / linesPerFrame;
    const activeLines = this._activeLines;
    const raster = this.raster;
    const screenW = this._screenW;
    // A frame a stop left part-way carries on in the line it was in, whose
    // start-of-line VDP work is already done.
    let resumed = this.openFrame(this._tStatesPerFrame);
    if (!resumed) {
      this.activity.kbdReads = 0;
      this.activity.ayWrites = 0;
      this.activity.casReads = 0;
      this.activity.tapeReads = 0;
      this.diskIf.accesses = 0;
      v9938?.beginFrame();
      if (raster) raster.beginFrame(this._pixels32, activeLines);
      // Fill the whole buffer (incl. border) with the current backdrop.
      else this._pixels32.fill(this.vdp.backdrop());
      this.fLine = 0;
    }
    this.portWatchHit = null;
    this.memWatchHit = null;

    let lastAudioT = this.cpu.tStates;
    let broke = false;

    for (; this.fLine < linesPerFrame; this.fLine++) {
      const line = this.fLine;
      const lineEnd = this.frameStartT + (line + 1) * tPerLine;
      this.lineStartT = lineEnd - tPerLine;
      if (v9938 && !resumed) v9938.advanceScanline(line, linesPerFrame);
      resumed = false;

      while (this.cpu.tStates < lineEnd) {
        if (debugStep && this.checkStops(this.cpu.pc)) { broke = true; break; }

        // Cassette: intercept the BIOS routines while the BIOS ROM is paged
        // into page 0 — TAPION/TAPIN serve a mounted .cas instantly, and
        // TAPOON/TAPOUT record whatever is saved. All sit in 0x00E0–0x00EF.
        if ((this.cpu.pc & 0xFFF0) === 0x00E0 && (this.memory.getPrimarySlot() & 0x03) === 0) {
          const pc = this.cpu.pc;
          if (this.cassette.loaded && this.tapeFastRom) {
            if (pc === MSX_TAPION) { this.trapTapion(); continue; }
            if (pc === MSX_TAPIN) { this.trapTapin(); continue; }
          }
          if (pc === MSX_TAPOON) { this.trapTapoon(); continue; }
          if (pc === MSX_TAPOUT) { this.trapTapout(); continue; }
        }

        // EI suppresses interrupts for one instruction; step() itself resets
        // and re-arms eiDelay per-instruction (see core.ts), so a plain
        // post-step check is enough here.
        if (debugStep) this.beforeInsn(this.cpu.pc);
        this.cpu.step();
        const stopped = debugStep && this.afterInsn();

        // The VDP INT line is level-sensitive: while its frame flag is set and
        // interrupts are enabled, take a maskable IM 1 interrupt as soon as the
        // CPU allows it. The BIOS ISR clears the flag by reading the status port.
        if (this.vdp.interruptPending() && this.cpu.iff1 && !this.cpu.eiDelay) {
          this.cpu.interrupt();
        }

        if (!skipAudio) {
          const elapsed = this.cpu.tStates - lastAudioT;
          if (elapsed > 0) {
            this.mixer.accumulate(this.ppi.keyClick, elapsed);
            this.mixer.generateSamples(this.audio, this.ay, true, scc);
            lastAudioT = this.cpu.tStates;
          }
        }
        // A watchpoint fired during the instruction: stop after the interrupt
        // check above, so a resume takes a pending interrupt where a run would.
        if (stopped) { broke = true; break; }
      }
      if (broke) {
        // The frame stays open; the next call carries on in this line.
        this.midFrame = true;
        this.needsDisplay = true;
        return;
      }

      // Render active scanlines into the centred active area.
      if (raster) raster.drawLine(this._pixels32, line, activeLines, linesPerFrame);
      else if (line < activeLines) {
        const rowStart = (this._borderT + line) * screenW + this._borderL;
        (this.vdp as Tms9918a).renderScanline(this._pixels32, rowStart, line);
      }
      // F is set at the end of the last active line (TI data manual 2.3.1).
      if (line === activeLines - 1) {
        if (v9938) v9938.endActiveDisplay();
        else (this.vdp as Tms9918a).raiseFrameInterrupt();
      }
    }

    if (this.gunstick.fitted) this.gunstick.endFrame();
    this.activity.fdcAccesses = this.diskIf.accesses;
    this.diskIf.tickFrame();
    this.syncTape();
    if (this.clock) this.checkClock();
    this.needsDisplay = true;
  }

  // ── Snapshot state (.msxstate) ─────────────────────────────────────────

  /** CRC-32s of the BIOS/BASIC ROM, the on-board firmware ROM (or the sub-ROM;
   *  no model has both) and the Disk BASIC ROM (0 for one that is not there),
   *  for the snapshot header. */
  stateRomCrcs(): number[] {
    const firmware = this.memory.getFirmware() ?? this.memory.getSubRom();
    return [
      crc32(this.memory.getRom()),
      firmware ? crc32(firmware) : 0,
      this.diskIf.romLoaded ? crc32(this.diskIf.getRom()) : 0,
    ];
  }

  /** The disk interface is in slot 3 (enabled and with its ROM). */
  private get diskFitted(): boolean { return this.memory.hasDiskInterface; }

  /**
   * Write the machine's sections of a `.msxstate` (see snapshots/msx-state.ts):
   * the configuration first, so a restore can refuse a mismatch before it
   * changes anything, then the CPU, frame grid, memory and cartridge, PPI,
   * VDP, PSG and the disk interface with the disks in its drives. The MSX
   * keeps its disks even without `withMedia` (the browser-refresh state):
   * the shell does not persist MSX disks or cartridges, so the state is the
   * only thing that can bring them back.
   */
  saveState(w: StateWriter, _withMedia: boolean): void {
    const withMedia = true;
    this.completeFrame();
    const fitted = this.diskFitted;
    w.section('CONF', () => {
      w.bool(fitted);
      w.u8(this.driveCount);
    });
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameStartT); w.f64(this.frameEndT); w.f64(this.frameNumber);
      w.bool(this.kanaLed);
    });
    w.section('MEM ', () => {
      this.memory.saveState(w);
      w.str(this.cartridgeName);
      // Appended later: the cartridge's bank registers, SRAM and SCC.
      this.memory.cart.saveExtra(w);
    });
    w.section('PPI ', () => this.ppi.saveState(w));
    w.section('VDP ', () => this.vdp.saveState(w));
    w.section('PSG ', () => this.ay.saveState(w));
    w.section('DISK', () => {
      if (!fitted) return;
      w.bool(withMedia);
      if (withMedia) {
        for (let u = 0; u < this.driveCount; u++) {
          const image = this.fdc.getDiskImage(u);
          w.bool(image !== null);
          if (image) {
            w.str(this.services.disks.nameOf(u === 0 ? 'a' : 'b'));
            writeDskImage(w, image);
          }
        }
      }
      this.diskIf.saveState(w);
    });
    const clock = this.clock;
    if (clock) w.section('RTC ', () => clock.saveState(w));
  }

  /** Restore a state written by {@link saveState}. The frame loop must be
   *  stopped. Throws before changing anything if the disk interface or its
   *  drive count differs from this machine's. */
  loadState(r: StateReader): void {
    {
      const s = r.section('CONF');
      const fitted = s.bool();
      const drives = s.u8();
      if (fitted !== this.diskFitted) {
        throw new Error(fitted
          ? 'This snapshot was saved with the disk interface fitted; fit it in the Peripherals pane and load it again'
          : 'This snapshot was saved without the disk interface; remove it in the Peripherals pane and load it again');
      }
      if (fitted && drives !== this.driveCount) {
        const n = (k: number) => (k === 1 ? 'one drive' : `${k} drives`);
        throw new Error(`This snapshot was saved with ${n(drives)} and this MSX has ${n(this.driveCount)}; change it in the Drives pane and load it again`);
      }
    }
    this.cpu.loadState(r.section('CPU '));
    {
      const s = r.section('MACH');
      this.frameStartT = s.f64(); this.frameEndT = s.f64(); this.frameNumber = s.f64();
      this.kanaLed = s.bool();
    }
    {
      const s = r.section('MEM ');
      this.memory.loadState(s);
      this.cartridgeName = s.str();
      if (s.remaining > 0) {
        this.memory.cart.loadExtra(s);
        this.memory.refreshCartridge();
      }
    }
    this.ppi.loadState(r.section('PPI '));
    this.vdp.loadState(r.section('VDP '));
    if (this.vdp instanceof V9938) this.latchField(this.vdp);
    this.ay.loadState(r.section('PSG '));
    // PSG port B bit 6 picks the joystick port that port A reads.
    this.joystick.setSelect(this.ay.regs[15]);
    {
      const s = r.section('DISK');
      if (this.diskFitted) {
        if (s.bool()) {
          for (let u = 0; u < this.driveCount; u++) {
            const id = u === 0 ? 'a' : 'b';
            if (s.bool()) {
              const name = s.str();
              this.services.disks.insert(id, readDskImage(s), name);
            } else {
              this.services.disks.eject(id);
            }
          }
        }
        this.diskIf.loadState(s);
      }
    }
    this.clock?.loadState(r.section('RTC '));
    // What the state does not hold: the host's keys and sticks are whatever
    // they are now, and nothing is part-way through a frame.
    this.midFrame = false;
    this.clearInterrupts();
    this.keyboard.reset();
    this.keyboard.selectRow(this.ppi.readC() & 0x0F);
    for (const player of [0, 1]) {
      for (const dir of ['up', 'down', 'left', 'right', 'fire', 'fire2']) this.joystick.set(dir, false, player);
    }
    this.tapeT = this.cpu.tStates;
    this.audio.reset();
    this.mixer.reset();
    this.needsDisplay = true;
  }

  // ── Machine: debug helpers ───────────────────────────────────────────

  /** The chips, for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return msxChips(this); }

  disasmAt(pc: number): DisasmLine {
    const buf = new Uint8Array(8);
    for (let i = 0; i < 8; i++) buf[i] = this.memory.peekByte((pc + i) & 0xFFFF);
    return { ...disasmOne(buf, 0), addr: pc };
  }

  /** Execution trace: BaseMachine's startTrace/stopTrace drive it and
   *  beforeInsn/afterInsn feed it (debug/z80/trace.ts). */
  protected override tracer = new Z80Trace(this);

  ocrScreenForMcp(_mode: OcrGridName | 'auto' = 'auto'): string {
    // The VDP name table holds character codes directly (grid fixed by mode).
    return this.screenText.ocr(this.vdp.vram, this.vdp.regs, this.vdp.mode());
  }

  /** Styled OCR (text + coloured HTML + match mask) for the TEXT overlay. */
  ocrScreenStyled(): OcrResult {
    return this.screenText.ocrStyled(this.vdp.vram, this.vdp.regs, this.vdp.mode(),
      this.vdp instanceof V9938 ? this.vdp.pens : this.vdp.palette);
  }

  /**
   * Where the text lands in the framebuffer, in buffer pixels, or null when the
   * VDP is not in a text mode. A V9938's R18 display adjust moves the whole
   * picture, text included.
   */
  ocrFieldBox(): { x: number; y: number; width: number; height: number } | null {
    const vdp = this.vdp;
    const g = msxTextGrid(vdp.mode());
    if (!g) return null;
    const box = { x: this._borderL + g.xOffset, y: this._borderT, width: g.cols * g.cellWidth, height: ACTIVE_LINES };
    if (vdp instanceof V9938) {
      box.x += vdp.displayShiftX;
      box.y = this.raster!.top(vdp.visibleHeight) + vdp.displayShiftY;
    }
    return box;
  }

  /**
   * Blank the matched character cells in the framebuffer to their paper colour
   * so the crisp overlay glyphs replace the underlying bitmap. `mask` is
   * row-major `cols×rows`; the cells fill the box `ocrFieldBox` gives.
   */
  blankCells(mask: boolean[], cols: number, rows: number, paper?: number[]): void {
    const field = this.ocrFieldBox();
    if (!field) return;
    const cellW = field.width / cols, cellH = 8;
    const width = this._screenW;
    const pal = this.vdp instanceof V9938 ? this.vdp.pens : this.vdp.palette;
    for (let row = 0; row < rows; row++) {
      const y0 = field.y + row * cellH;
      if (y0 + cellH > this._screenH) break;
      for (let col = 0; col < cols; col++) {
        if (!mask[row * cols + col]) continue;
        const x0 = field.x + col * cellW;
        if (x0 + cellW > width) continue;
        const fill = pal[(paper ? paper[row * cols + col] : 0) & 0x0F];
        for (let y = 0; y < cellH; y++) {
          const b = (y0 + y) * width + x0;
          this._pixels32.fill(fill, b, b + cellW);
        }
      }
    }
  }
}
