/**
 * ZX Spectrum machine orchestrator.
 *
 * Wires together Z80 CPU, AY sound chip, ULA, memory, display, audio, and keyboard.
 * Runs the frame loop at 50.08 Hz (69,888 T-states/frame, Z80 at 3.5 MHz).
 *
 * Timing: audio buffer fill level governs speed. Each rAF tick runs 0-2 frames
 * depending on how many audio samples the callback has consumed. This keeps the
 * emulator locked to real-time without drift.
 */

import type { HardwareColors } from '@/display/recolor.ts';
import { Z80 } from '@/cores/z80.ts';
import type { DisasmLine } from '@/debug/z80/disasm.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import { AY3891x } from '@/cores/ay-3-8910.ts';
import { SpectrumMemory } from '@/machines/spectrum/memory.ts';
import { ULA, PALETTES, type BorderMode } from '@/machines/spectrum/ula.ts';
import { SpectrumKeyboard } from '@/machines/spectrum/keyboard.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import { Audio } from '@/audio.ts';
import { TapeDeck } from '@/media/tape/tap.ts';
import { UPD765A } from '@/cores/upd765a.ts';
import { CF2_40, DD35_80 } from '@/cores/floppy-drive.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import type { ColourCarrier } from '@/display/look.ts';
import { COLOUR_CARRIER_128K, Contention } from '@/machines/spectrum/contention.ts';
import { ScreenText, OCR_GRIDS, HIRES_GRID_KEYS, detectGrid } from '@/ocr/spectrum.ts';
import type { FontSource, OcrResult, OcrGridName, SpectrumOcrGrid } from '@/ocr/ocr.ts';
import { tapeBytesRead, trapTapeLoad } from '@/machines/spectrum/tape-loader.ts';
import { EdgeLoader } from '@/machines/spectrum/edge-loader.ts';
import { LoaderDetector } from '@/media/tape/loader-detector.ts';
import { PulseRecorder } from '@/media/tape/pulse-recorder.ts';
import { installMemoryHooks, wirePortIO } from '@/machines/spectrum/io.ts';
import { KempstonJoystick, TimexJoystick } from '@/machines/spectrum/peripherals/joysticks.ts';
import { KempstonMouse } from '@/machines/shared/kempston-mouse.ts';
import { AmxMouse } from '@/machines/spectrum/peripherals/amx-mouse.ts';
import { LightSensor, lightSensorWiring } from '@/machines/spectrum/peripherals/light-sensor.ts';
import { SENSOR_LUMA } from '@/machines/shared/pointed-sensor.ts';
import { Z80MachineBase } from '@/machines/shared/z80-machine-base.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { Multiface } from '@/machines/spectrum/peripherals/multiface.ts';
import { VTX5000 } from '@/machines/spectrum/peripherals/vtx5000.ts';
import { SpecDrum } from '@/machines/spectrum/peripherals/specdrum.ts';
import { SaaCard } from '@/machines/spectrum/peripherals/saa-card.ts';
import { Interface2 } from '@/machines/spectrum/peripherals/interface2.ts';
import { MgtPlusD } from '@/machines/spectrum/peripherals/mgt-plusd.ts';
import { Interface1 } from '@/machines/spectrum/peripherals/interface1.ts';
import { BetaDisk } from '@/machines/spectrum/peripherals/beta-disk.ts';
import { CurrahUSpeech } from '@/machines/spectrum/peripherals/currah-uspeech.ts';
import { DISPLAY_WIDTH, DISPLAY_HEIGHT } from '@/machines/spectrum/ula.ts';
import { createVariant, type MachineVariant } from '@/machines/spectrum/variants/index.ts';
import type { Machine, MachineKind, MachineHost, MachineDescriptor, MachineLocale, SettingsView, AuxRomRequest } from '@/machines/machine.ts';
import { soundDeviceGains } from '@/machines/machine.ts';
import { applyAySettings } from '@/machines/shared/ay-settings.ts';
import { spectrumDescriptor } from '@/machines/spectrum/descriptor.ts';
import { resolveDriveCount } from '@/machines/shared/drive-count.ts';
import { buildSpectrumAuxRoms } from '@/machines/spectrum/aux-roms.ts';
import { createSpectrumServices, type SpectrumServices } from '@/machines/spectrum/services/index.ts';
import { SpectrumTrace } from '@/machines/spectrum/trace.ts';
import { bootWaitPc, findEditorWait } from '@/machines/spectrum/boot-trap.ts';
import type { RzxPlayer } from '@/machines/spectrum/rzx-player.ts';

// Re-export model type and helpers from their canonical home (models.ts)
// so existing imports from '@/machines/spectrum/spectrum.ts' continue to work.
export { type SpectrumModel, is128kClass, isPlus2AClass, isPlus3 } from '@/models.ts';
export type { MachineVariant } from '@/machines/spectrum/variants/index.ts';

const AY_CLOCK = 1773400;        // ~1.77 MHz

/** No-op contend installed on cpu while UI turbo is engaged. Module-scope so
 *  every Spectrum instance shares the same identity (helps SpiderMonkey's
 *  inline-cache stability across instances). */
const NOOP_CONTEND = (_addr: number): void => {};

/** ULA reads in a frame, with the tape moving, that show a loader is sampling it.
 *  One polls over a thousand times a frame; the ROM keyboard scan reads 8. */
const SAMPLING_POLLS = 200;

/** Models whose first-pixel offset (`displayOrigin`) is a best-known figure,
 *  not a measurement: see their notes in contention.ts. */
const UNVERIFIED_DISPLAY_START: ReadonlySet<string> = new Set([
  'pentagon128', 'pentagon512', 'pentagon1024', 'scorpion256',
]);

import type { SpectrumModel } from '@/models.ts';
import { betaRomInSystemRom, canEdgeLoad, hasBoardIssueOption, isPentagonClass, isPlus2AClass, isSaaCardCapable, isScorpionClass, isSingleCrystal, isTimex2068Class, isTimexClass, timex2068IsNtsc } from '@/machines/spectrum/models.ts';
import { withTrdosMenuEntry } from '@/machines/spectrum/pentagon-menu.ts';
import { ScorpionBoard } from '@/machines/spectrum/scorpion.ts';
import { Scld } from '@/machines/spectrum/scld.ts';
import { UlaPlus } from '@/machines/spectrum/ulaplus.ts';
import { spectrumChips } from '@/machines/spectrum/chip-dump.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import { encodeMlt, encodeScr, hiResLinear, type ScreenState } from '@/machines/spectrum/screen-formats.ts';
import { IOActivity } from '@/machines/spectrum/activity.ts';

// Re-export IOActivity from its neutral home so existing imports from
// '@/machines/spectrum/spectrum.ts' keep working.
export { IOActivity };

/** Auto-boot keystroke step: hold this set of (row, bit) matrix keys for
 *  `frames` frames. An empty key set is a release gap between presses. */
type BootKeyStep = { keys: ReadonlyArray<readonly [number, number]>; frames: number };

// ZX keyboard matrix positions used by the auto-boot loader (see keyboard.ts).
const K_ENTER: readonly [number, number] = [6, 0];
const K_J: readonly [number, number] = [6, 3];     // LOAD keyword in K-mode
const K_SYM: readonly [number, number] = [7, 1];   // SYMBOL SHIFT
const K_P: readonly [number, number] = [5, 0];     // P (with SYM = ")
const K_CAPS: readonly [number, number] = [0, 0];  // CAPS SHIFT (with SYM = extended mode)
const K_R: readonly [number, number] = [2, 3];     // RUN keyword in K-mode
const K_L: readonly [number, number] = [6, 1];
const K_O: readonly [number, number] = [5, 1];
const K_A: readonly [number, number] = [1, 0];
const K_D: readonly [number, number] = [1, 2];
const K_6: readonly [number, number] = [4, 4];     // 6 (with CAPS = cursor down)

/** 128K/+2/+2A/+3 boot menu: ENTER on the default "Loader" option. The trap
 *  fires with the menu already waiting, so a short press is enough. It must be
 *  short: a tape can load in a few frames, and a program that quits or skips
 *  its title on a keypress would see ENTER still down. */
function menuEnterSequence(): BootKeyStep[] {
  return [{ keys: [K_ENTER], frames: 5 }];
}

/** 48K editor: type `LOAD ""` then ENTER. `"` is SYMBOL SHIFT + P. Each key is
 *  held, then released for a gap so the ROM's key-scan registers it as distinct.
 *  Repeating the SAME key (`"` twice) needs a longer release gap: the ROM only
 *  accepts the second press after KSTATE has cleared and re-debounced, so a short
 *  gap drops it. REPGAP gives that margin before the repeat. */
function load48kSequence(): BootKeyStep[] {
  const HOLD = 5, GAP = 5;
  return [
    { keys: [K_J], frames: HOLD },          // LOAD
    { keys: [], frames: GAP },
    ...quotesEnterSequence(),
  ];
}

/** 128 BASIC editor: `LOAD ""` then ENTER. It has no keyword entry, so LOAD is
 *  spelled out. The Spanish 128K starts here instead of in a boot menu. */
function load128Sequence(): BootKeyStep[] {
  const HOLD = 5, GAP = 5;
  return [
    ...[K_L, K_O, K_A, K_D].flatMap((k): BootKeyStep[] =>
      [{ keys: [k], frames: HOLD }, { keys: [], frames: GAP }]),
    ...quotesEnterSequence(),
  ];
}

/** `""` then ENTER, at either editor. ENTER is a short press for the reason given
 *  at menuEnterSequence: the ROM takes it on the first frame, and the loader is
 *  running within two. */
function quotesEnterSequence(): BootKeyStep[] {
  const HOLD = 5, GAP = 5, REPGAP = 12, ENTER = 2;
  return [
    { keys: [K_SYM, K_P], frames: HOLD },   // "
    { keys: [], frames: REPGAP },           // longer gap before the repeated key
    { keys: [K_SYM, K_P], frames: HOLD },   // "
    { keys: [], frames: GAP },
    { keys: [K_ENTER], frames: ENTER },     // ENTER → run LOAD
  ];
}

/** 128K menu: cursor down (CAPS + 6) three times from "Tape Loader" past "128
 *  BASIC" and "Calculator" to "48 BASIC", then ENTER. That pages the 48K ROM and
 *  shows its editor; TR-DOS only traps in while that ROM is live. */
function menu48BasicSequence(): BootKeyStep[] {
  const HOLD = 5, GAP = 15;
  const down: BootKeyStep[] = [{ keys: [K_CAPS, K_6], frames: HOLD }, { keys: [], frames: GAP }];
  return [{ keys: [], frames: 30 }, ...down, ...down, ...down, { keys: [K_ENTER], frames: HOLD }];
}

/** At the 48K editor with a disk interface ready: `RUN` + ENTER. Under TR-DOS
 *  it runs the disk's boot file; on the +D it boots G+DOS and the AUTO file.
 *  RUN is key R in K-mode. */
function runSequence(): BootKeyStep[] {
  const HOLD = 5, GAP = 5;
  return [{ keys: [K_R], frames: HOLD }, { keys: [], frames: GAP }, { keys: [K_ENTER], frames: HOLD }];
}

/** 0x3D00 is TR-DOS's entry point: `RANDOMIZE USR 15616` calls it. */
const TRDOS_ENTRY = 0x3D00;
/** The 48K ROM's key-wait loop: the editor idling for a keypress. */
const EDITOR_KEY_WAIT = 0x15DE;

/** Scorpion menu: ENTER takes the default "128 TR-DOS" entry, which starts
 *  TR-DOS under 128 BASIC; once it is up, `RUN` + ENTER boots the disk. */
function scorpionTrdosSequence(): BootKeyStep[] {
  const HOLD = 5, GAP = 5, TRDOS_INIT = 150;
  return [
    { keys: [], frames: 30 },
    { keys: [K_ENTER], frames: HOLD },
    { keys: [], frames: TRDOS_INIT },
    { keys: [K_R], frames: HOLD }, { keys: [], frames: GAP }, { keys: [K_ENTER], frames: HOLD },
  ];
}

/** The +3's built-in drives, and the +D / Beta Disk interfaces, each have two. */
export const SPECTRUM_MAX_DRIVES = 2;

export class Spectrum extends Z80MachineBase implements Machine {
  protected get audioChip(): AY3891x { return this.ay; }
  readonly kind: MachineKind = 'spectrum';
  /** Operator's panel (shell / MCP) — null when running headless. */
  host: MachineHost | null = null;
  /** The service surface (§3.3): the only way shell/UI/MCP reach internals. */
  readonly services: SpectrumServices;
  model: SpectrumModel;
  variant: MachineVariant;
  memory: SpectrumMemory;
  cpu: Z80;
  ay: AY3891x;
  ula: ULA;
  keyboard: SpectrumKeyboard;
  display: IScreenRenderer | null;
  audio: Audio;
  tape: TapeDeck;
  fdc: UPD765A;
  /** How many drives of the active disk subsystem are fitted (1..2): the +3's
   *  built-in pair, or the +D / Beta Disk pair. Set from the settings in prepare(). */
  driveCount = SPECTRUM_MAX_DRIVES;
  contention: Contention;
  screenText = new ScreenText();
  readonly trace: SpectrumTrace;

  /** Per-frame I/O activity counters */
  activity = new IOActivity();

  /** Kempston joystick peripheral */
  joystick = new KempstonJoystick();
  /** The Timex 2068's two joystick ports, read through the AY (port 0xF6). */
  timexJoystick = new TimexJoystick();

  /** Kempston mouse peripheral */
  kempstonMouse = new KempstonMouse();

  /** AMX mouse peripheral */
  amxMouse = new AmxMouse();

  /** Light gun or pen (Magnum, Cheetah Defender, Gunstick, dk'tronics) */
  readonly lightSensor = new LightSensor();

  /** Cheetah SpecDrum 8-bit DAC (port 0xDF, write-only) */
  specdrum = new SpecDrum();

  /** SAA1099 sound card (ports 0x00FF / 0x01FF, switched through 0xFFFD). */
  readonly saaCard = new SaaCard();

  /** Audio mixer peripheral (beeper + AY mixing, DC filter) */
  mixer!: AudioMixer;

  /** Multiface peripheral (MF1/MF128/MF3) */
  multiface = new Multiface();

  /** VTX-5000 viewdata modem peripheral (48K only) */
  vtx5000 = new VTX5000();

  /** ZX Interface 2 ROM cartridge slot (16K/48K only) */
  interface2 = new Interface2();

  /** MGT +D disk interface (48K/128K/+2) — WD1772 FDC + shadow ROM/RAM. */
  mgtPlusD = new MgtPlusD();

  /** ZX Interface 1 (48K/128K/+2) — shadow ROM + 8 microdrives. */
  interface1 = new Interface1();

  /** Beta Disk interface (48K/128K/+2) — WD1793 FDC + 16KB TR-DOS ROM. */
  betaDisk = new BetaDisk();

  /** Currah µSpeech (16K/48K/128K/+2) — SP0256-AL2 speech synthesiser + 2KB ROM. */
  currah = new CurrahUSpeech();

  /** ULAplus 64-colour palette (ports 0xBF3B / 0xFF3B), fitted from settings. */
  readonly ulaplus = new UlaPlus();

  /** Hand the ULA the ULAplus palette while its palette mode is on. Called
   *  after anything that can turn the mode on or off. */
  syncUlaPlus(): void {
    this.ula.plus = this.ulaplus.paletteOn ? this.ulaplus.rgba : null;
  }

  /** Fit or remove ULAplus live (Hardware pane, settings, a snapshot that used
   *  one). Removing it turns its palette off; the entries are kept. */
  setUlaPlusFitted(on: boolean): void {
    if (on === this.ulaplus.fitted) return;
    this.ulaplus.fitted = on;
    if (!on) this.ulaplus.reset();
    this.syncUlaPlus();
    this.needsDisplay = true;
  }

  /** Set by installMemoryHooks: how many bytes from the start of the displayed
   *  bank a CPU write must flush the beam for (bitmap + attributes). */
  setVramFlushLen: (len: number) => void = () => {};

  /** Follow the Pentagon 1024's EFF7 bit 5 (hardware multicolour: one
   *  attribute per bitmap byte, at 0x6000-0x77FF). EFF7 is 0 on every other
   *  model, so this is a no-op there. Called on an EFF7 write, at reset and at
   *  each frame start (a snapshot load sets EFF7 directly). */
  syncPentagonVideo(): void {
    const perByte = (this.memory.portEFF7 & 0x20) !== 0;
    if (perByte === this.ula.attrPerByte) return;
    this.ula.attrPerByte = perByte;
    this.setVramFlushLen(perByte ? 0x3800 : 0x1B00);
  }

  /** Scorpion ZS-256 board logic (even-M1 wait, Turbo+ clock, #FF port, Magic
   *  button); null on every other model. See scorpion.ts. */
  readonly scorpion: ScorpionBoard | null;

  /** Timex SCLD (port 0xFF) state on the TC2048; null on every other model. */
  readonly timex: Scld | null;

  /** The ULA changed the width of its buffer (a Timex hi-res mode came or went):
   *  resize the display to it and tell the shell the screen's geometry changed. */
  private applyUlaGeometry(): void {
    this.display?.resize(this.ula.screenWidth, this.ula.screenHeight);
    this.display?.setPixelAspectX(this.ula.xScale === 2 ? 0.5 : 1);
    this.onScreenChange?.();
    this.needsDisplay = true;
  }

  get tStatesPerFrame(): number { return this.contention.timing.tStatesPerFrame; }

  // The `turbo` flag plus running/starting/rafId/needsDisplay and the wall-clock
  // frame-pacing state are inherited from BaseMachine. The Spectrum-specific
  // turbo fields below handle its one-time fast-timing setup (see runTurboBurst).
  // Turbo cadence is controlled by BaseMachine's MessageChannel pump, which
  // passes a fixed per-burst budget — no rAF-interval adaptation here.

  /** Tracks turbo-state transitions so we can save/restore the user's
   *  scanlineAccuracy choice (turbo forces 'low' for throughput). */
  private _turboActive = false;
  private _savedScanAcc: 'high' | 'mid' | 'low' | null = null;

  /** When true, runFrame() skips its bulk renderFrame() call. Used to
   *  short-circuit pixel work for intermediate frames in a turbo batch —
   *  only the final frame in the batch actually produces displayed pixels. */
  private _skipRender = false;

  /** Scanline accuracy:
   *  'high' = partial scanlines at display changes and beam observations (multicolour/rainbow)
   *  'mid'  = per-instruction but only completed lines (per-scanline border, no mid-line)
   *  'low'  = single bulk render at frame end (one border color, fastest)
   *
   *  Writes are intercepted while turbo is active so the user's choice is
   *  remembered (and restored on turbo-off) without overriding the forced
   *  'low' value. This matters when settings are reapplied mid-turbo —
   *  e.g. after a renderer swap calls applyDisplaySettings(). */
  private _scanlineAccuracy: 'high' | 'mid' | 'low' = 'high';
  get scanlineAccuracy(): 'high' | 'mid' | 'low' { return this._scanlineAccuracy; }
  set scanlineAccuracy(v: 'high' | 'mid' | 'low') {
    if (this._turboActive) {
      this._savedScanAcc = v;
    } else {
      this._scanlineAccuracy = v;
    }
  }

  /** Numeric cache of scanlineAccuracy for zero-cost hot-path checks.
   *  2 = high, 1 = mid, 0 = low.  Updated at frame start. */
  private _scanAcc = 2;

  /** Scanline rendering state */
  private nextRenderLine = 0;
  private nextRenderT = 0;
  private nextPixelX = 0;
  private nextDisplayCol = 0;  // next unrendered display cell (0..32) on current line
  private totalRenderLines = 0;
  /** Tape auto play/stop detector — decides when the tape runs and exposes
   *  `loaderActive` to engage tape turbo. Never touches CPU/tape data. */
  loaderDetector = new LoaderDetector();
  /** Jumps over a loader's waits for the next edge while turbo runs the tape. */
  readonly edgeLoader = new EdgeLoader(this);
  /** Times the MIC line (port 0xFE bit 3) — what SAVE writes to tape. Read
   *  back as a .tzx by the tape service (see tape-save.ts). */
  readonly micRecorder = new PulseRecorder();

  /** T-state at which the tape was last advanced (for sub-instruction accuracy) */
  tapeLastAdvanceT = 0;

  /** Fast ROM loading: intercept LD-BYTES at 0x0556 and copy block
   *  data directly into memory.  Works for standard TAP/TZX data blocks. */
  tapeFastRom = true;

  /** Tape turbo: auto-engage maximum emulation speed while a custom
   *  loader is actively reading the EAR port.  Disengages after a cooldown
   *  when EAR reads stop (loading finished). */
  tapeTurbo = true;

  /** Whether tape loading sounds are mixed into audio output */
  tapeSoundEnabled = true;

  /** Auto-rewind the tape to the start when it runs out (frame probe applies
   *  it once per UI frame, matching the old frame-bridge behaviour). */
  tapeAutoRewind = false;

  /** Internal: whether tape turbo is currently engaged */
  private _tapeTurboActive = false;
  /** Frames remaining before tape turbo disengages (cooldown) */
  private _tapeTurboCooldown = 0;


  /** One-shot auto-boot trap for the software library's one-click play: when PC
   *  reaches `bootTrapPc`, inject the loader keystrokes and disarm. 'menu' holds
   *  Enter (the 128K/+2/+2A/+3 boot menu's default Loader option); 'rom48k' types
   *  `LOAD ""` + Enter on the 48K editor. Armed after a reset, fires once the ROM
   *  reaches its menu/editor key-wait loop — deterministic, not a wall-clock race.
   *  (A cold jump to LD-BYTES doesn't work: it loads one block to undefined
   *  IX/DE/A' and never runs the BASIC loader, so we drive the real keyboard.) */
  bootTrapPc = -1;

  /** RZX playback in progress, or null. While set, every port read returns the
   *  recording's next value (io.ts) and each frame runs to the recording's
   *  opcode-fetch count, where its interrupt falls, instead of a fixed
   *  T-state length. See rzx-player.ts. */
  rzx: RzxPlayer | null = null;
  /** Told when playback needs the next session's snapshot loaded ('snapshot')
   *  or has ended ('end', with the player's endReason). Set by the snapshot
   *  service that started it. */
  onRzxEvent: ((player: RzxPlayer, event: 'snapshot' | 'end') => void) | null = null;

  bootTrapKind: 'menu' | 'rom48k' | 'trdos-menu' | 'trdos-run' | 'trdos-ready' | 'plusd-menu' | 'plusd-run' = 'menu';
  /** Remaining auto-boot keystroke steps; each holds a key set for `frames`
   *  frames (an empty key set is a release gap so the ROM sees distinct keys). */
  private bootKeySteps: BootKeyStep[] = [];
  private bootStepKeys: ReadonlyArray<readonly [number, number]> = [];
  private bootStepFrames = 0;

  /** Arm the software library's one-click auto-boot trap after a reset. The
   *  trap PC is the ROM's menu/editor key-wait loop — a Spectrum-family address
   *  (see boot-trap.ts; the +2A/+3 one is found in the installed ROM 0), so it
   *  lives here, not the shell.
   *  'menu' holds Enter on the 128K boot menu, or types LOAD "" where the ROM
   *  starts in 128 BASIC; 'rom48k' types LOAD "" on 48K;
   *  'trdos' boots the Beta Disk in drive A: the Scorpion's menu starts TR-DOS
   *  itself and RUN is typed. Elsewhere 48 BASIC is selected (by hardware state
   *  where 7FFD bit 4 picks the ROM, else from the menu), TR-DOS is entered with
   *  the CALL that RANDOMIZE USR 15616 makes, and RUN is typed once it is back at
   *  the editor.
   *  'plusd' boots the +D disk in drive 1 as a power-on would: the +D's RAM is
   *  cleared (so no G+DOS system is left from an earlier disk, and RUN does the
   *  full boot), 48 BASIC is selected on the 128K/+2, and RUN is typed at the
   *  editor. G+DOS then loads the disk's system file (or the supplied one) and
   *  its AUTO file.
   *  With a µSpeech fitted the 128K/+2 menu is never usable: the unit's ROM
   *  drops into the 48K ROM's editor as the menu comes up, with the 128 editor's
   *  flags still set, where LOAD "" types wrongly or crashes. The machine is
   *  then started in 48 BASIC, paging unlocked, and every kind goes on from there
   *  as on a 48K. Call right after reset(). */
  armBootTrap(kind: 'menu' | 'rom48k' | 'trdos' | 'plusd'): void {
    const skipMenu = !this.variant.is48K && this.currah.fitted;
    const hasMenu = !this.variant.is48K && !skipMenu;
    if (kind === 'plusd') {
      if (!this.mgtPlusD.enabled) return;
      this.mgtPlusD.clearRam(this.memory);
      if (skipMenu) this.coldStart48Basic();
      this.bootTrapKind = hasMenu ? 'plusd-menu' : 'plusd-run';
      this.bootTrapPc = hasMenu ? bootWaitPc(this.model, this.memory.romPages[0]) : EDITOR_KEY_WAIT;
      return;
    }
    if (skipMenu) this.coldStart48Basic();
    if (kind === 'trdos') {
      this.bootTrapKind = hasMenu ? 'trdos-menu' : 'trdos-run';
      this.bootTrapPc = hasMenu ? bootWaitPc(this.model, this.memory.romPages[0]) : EDITOR_KEY_WAIT;
      return;
    }
    if (skipMenu) {
      this.bootTrapKind = 'rom48k';
      this.bootTrapPc = EDITOR_KEY_WAIT;
      return;
    }
    this.bootTrapKind = kind;
    this.bootTrapPc = bootWaitPc(this.model, this.memory.romPages[0]);
  }

  // The debug surface (breakpoints / port + memory watchpoints / onTrap /
  // onStatus / onFrame) is inherited from BaseMachine, shared with the CPC.

  /** The locale the machine was built for: its ROM language, or on the Timex 2068
   *  its TV standard ('us' is NTSC). */
  readonly locale: MachineLocale;

  constructor(model: SpectrumModel, display?: IScreenRenderer | null, locale: MachineLocale = 'uk') {
    super();
    this.model = model;
    this.locale = locale;
    this.variant = createVariant(model, timex2068IsNtsc(locale));

    this.memory = new SpectrumMemory(model, {
      hasBanking: this.variant.hasBanking,
      romPageCount: this.variant.romPageCount,
      is16K: model === 'zx16k',
    });
    this.cpu = new Z80();
    this.cpu.onInterrupt = (handler, nmi) => this.noteInterrupt(handler, nmi);
    this.cpu.onReti = () => this.amxMouse.reti();
    this.keyboard = new SpectrumKeyboard();
    this.ula = new ULA(this.keyboard);
    this.timex = isTimexClass(model) ? new Scld() : null;
    this.ula.timexEnabled = this.timex !== null;
    this.ula.onGeometryChange = () => this.applyUlaGeometry();
    this.setBoardIssue2(false);
    this.display = display ?? null;
    this.audio = new Audio();
    // Initial AY rate tracks the Audio default; start() updates it once the
    // AudioContext reports its real platform rate.
    this.ay = new AY3891x(this.variant.ayClock ?? AY_CLOCK, this.audio.sampleRate, 'ABC');
    this.contention = new Contention(this.variant, this.memory);
    // The Scorpion's service ROM (page 2) talks to the FDC itself, so the Beta
    // ports are live whenever it is selected, not only while TR-DOS is trapped in.
    if (isScorpionClass(model)) this.betaDisk.portGate = () => this.memory.currentROM === 2;
    this.mixer = new AudioMixer(this.contention.timing.cpuClock);
    this.tape = new TapeDeck(this.variant.timing.cpuClock);
    // TZX/TAP pulse lengths are 3.5MHz T-states; the 128K-class clock is
    // 3.5469MHz, so scale them to keep real-time pulse durations (1 on 48K).
    this.tape.is48K = this.variant.is48K;
    this.fdc = new UPD765A();
    this.trace = new SpectrumTrace(this);
    this.tracer = this.trace;
    installMemoryHooks(this);
    wirePortIO(this);
    this.scorpion = isScorpionClass(model) ? new ScorpionBoard(this) : null;
    // Both Timex screens (0x4000-0x5AFF and 0x6000-0x7AFF) are drawn from, so a
    // write anywhere in the first 0x3B00 bytes of the bank must flush the beam.
    if (this.timex !== null) this.setVramFlushLen(0x3B00);

    this.tape.onPlayStateChange = () => {
      this.loaderDetector.onTapePlayStateChange();
      // runFrame's hot loop only calls advanceTapeTo (which would clear
      // ula.tapeActive on stop) when tape.playing && !tape.paused, so we
      // synchronously clear here on any stop/pause transition to avoid a
      // stale tapeEarBit being mixed into the ULA EAR read.
      if (!this.tape.playing || this.tape.paused) this.ula.tapeActive = false;
    };

    this.services = createSpectrumServices(this);

    // VTX-5000: wire ROM paging callback driven by the 8251's RTS output.
    // When RTS changes, swap slot 0 between VTX ROM+RAM and Spectrum ROM.
    this.vtx5000.onRomPage = (rts: boolean) => {
      if (!this.vtx5000.enabled || !this.vtx5000.romLoaded) return;
      if (rts && this.vtx5000.vtxRomPaged) {
        // RTS=1 → page in Spectrum ROM. No state to save: VTX cartridge has
        // no RAM of its own; runtime state lives in Spectrum RAM ($4000+).
        this.vtx5000.vtxRomPaged = false;
        this.memory.externalRomPaged = false;
        this.memory.restoreSlot0();
      } else if (!rts && !this.vtx5000.vtxRomPaged) {
        // RTS=0 → page in VTX ROM (Spectrum ROM upper half stays at $2000-$3FFF)
        this.vtx5000.applyROM(this.memory);
        this.memory.externalRomPaged = true;
      }
    };
  }

  attachHost(host: MachineHost): void { this.host = host; }

  get descriptor(): MachineDescriptor { return spectrumDescriptor(this.model, this.locale, this.ula.xScale); }

  /** Current frame-buffer geometry (shrinks with the border-size setting). */
  get frameWidth(): number { return this.ula.screenWidth; }
  get frameHeight(): number { return this.ula.screenHeight; }

  /** Nominal CPU clock (48K 3.5 MHz, 128K family 3.5469 MHz). */
  get cpuClockHz(): number { return this.tape.cpuClock; }

  get colourCarrier(): ColourCarrier | undefined { return isSingleCrystal(this.model) ? COLOUR_CARRIER_128K : undefined; }

  /**
   * The screen on show as a file. `scr` is the 6912-byte dump, or the Timex /
   * multicolour size that holds the whole picture: 12288 bytes for an attribute
   * per 8x1 line (Timex hi-colour, the Pentagon 1024's multicolour), 12289 for
   * Timex hi-res. While the ULAplus palette is on, its 64 entries follow (6976,
   * 12352 and 12353 bytes). `mlt` is the multicolour format (bitmap, then an attribute per
   * line in plain order) and is null in hi-res, which has no attributes.
   */
  screenExportBytes(format: 'scr' | 'mlt' = 'scr'): Uint8Array | null {
    const state: ScreenState = {
      timexMode: this.ula.timexEnabled ? this.ula.timexMode : 0,
      hiResInk: this.ula.hiResInk,
      perByteAttributes: this.ula.attrPerByte,
      ulaPlusPalette: this.ulaplus.paletteOn ? this.ulaplus.entries : null,
    };
    const bank = this.memory.screenBank;
    return format === 'mlt' ? encodeMlt(bank, state) : encodeScr(bank, state);
  }

  /**
   * The displayed screen as the text readers see it. Normally a view whose first
   * 6912 bytes are the bitmap and attributes in the usual layout: the screen bank
   * itself, except on a Timex showing screen 1 (modes 1 and 3), where it starts
   * 0x2000 in. In a Timex hi-res mode it is the 512-pixel bitmap as 64 bytes a row
   * (see hiResLinear), which the hi-res grids read; there are no attributes.
   */
  get textScreen(): Uint8Array {
    const bank = this.memory.screenBank;
    if (this.timex === null) return bank;
    if (this.ula.isHiRes) return hiResLinear(bank, this.ula.timexMode);
    return (this.ula.timexMode & 1) !== 0 ? bank.subarray(0x2000) : bank;
  }

  /** The OCR grid to read with: `grid` if it suits the picture on show (a hi-res
   *  grid for a hi-res picture, a standard one otherwise), else that picture's usual. */
  private ocrGridFor(grid: SpectrumOcrGrid): SpectrumOcrGrid {
    const hires = this.ula.isHiRes;
    return (OCR_GRIDS[grid].linear === true) === hires ? grid : hires ? '64x24h' : '32x24';
  }

  /** The ULA (and ULAplus, when fitted) for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return spectrumChips(this); }

  /** RAM export: 0x4000-0xFFFF, or all 64K under +2A/+3 special paging. */
  ramExportBytes(): { data: Uint8Array; filename: string } {
    const startAddr = this.memory.specialPaging ? 0 : 0x4000;
    return {
      data: this.memory.readBlock(startAddr, 0x10000 - startAddr),
      filename: startAddr === 0 ? 'ram-64k.bin' : 'ram-48k.bin',
    };
  }

  /**
   * Apply the Spectrum-specific settings from the shell's read-only view: the
   * ULA colour map, master volume, beeper/AY balance, tape loader flags, and
   * scanline accuracy. The shell owns the display/renderer settings; everything
   * here reads keys the Spectrum alone cares about.
   */
  applySettings(view: SettingsView): void {
    // A saved name that is no longer offered shows as the first in the list.
    this.ula.palette = PALETTES[view.get('color-map', 'measured') as keyof typeof PALETTES] ?? PALETTES.basic;
    this.audio.setVolume(view.get('volume', 70) / 100);
    // One volume per sound device, from the descriptor's soundDevices.
    const gains = soundDeviceGains(this.descriptor.ui.soundDevices, view);
    this.mixer.beeperGain = gains.beeper;
    this.mixer.ayGain = gains.psg ?? 1;
    this.mixer.auxGain = gains.specdrum;
    this.mixer.monoGain = gains.uspeech ?? 1;
    this.mixer.boardGain = gains.saa1099 ?? 1;
    // The SpecDrum needs no ROM, so it is fitted/removed live here (and read once
    // at build by prepare()).
    this.setSpecdrumFitted(view.get('specdrum', false));
    this.setSaaCardFitted(view.get('saa1099', false));
    this.setUlaPlusFitted(view.get('ulaplus', false));
    this.tapeFastRom = view.get('tape-instant-rom', true);
    this.tapeTurbo = view.get('tape-turbo-load', true);
    this.edgeLoader.enabled = view.get('tape-edge-load', false) && canEdgeLoad(this.model);
    this.tapeSoundEnabled = view.get('tape-sound', true);
    this.tapeAutoRewind = view.get('tape-auto-rewind', false);
    this.scanlineAccuracy = view.get('scanline-accuracy', 'high') as 'high' | 'mid' | 'low';
    this.setBoardIssue2(view.get('spectrum-issue2', false));
    applyAySettings(this.ay, view);
    // The 2068 sums its three AY channels to one speaker.
    if (isTimex2068Class(this.model)) this.ay.setStereoMode('MONO');
    this.joystick.enabled = view.get<string>('joy-p1', 'kempston') === 'kempston'
      || view.get<string>('joy-p2', 'sinclair2') === 'kempston';
    this.lightSensor.wiring = lightSensorWiring(view.get('light-sensor', 'none'), this.model);
    // Live-disable only: enabling needs a ROM load, which prepare() owns.
    if (!view.get('multiface', false)) this.multiface.enabled = false;
    if (!view.get('uspeech', false) && this.currah.enabled) {
      this.currah.pageOut(this.memory);
      this.currah.enabled = false;
    }
  }

  /** True when the 16K/48K is fitted as an Issue 1/2 board (see setBoardIssue2). */
  get boardIssue2(): boolean { return this.issue2Board; }
  private issue2Board = false;

  /**
   * Choose the board's EAR/MIC network, which decides what port 0xFE bit 6
   * reads back after an OUT with no tape signal: Issue 1/2 boards read bit 3
   * OR bit 4, Issue 3 boards (and the 128K/+2) bit 4 alone, and the +2A/+3
   * gate array never feeds the output back. Only the 16K and 48K offer the
   * choice; elsewhere `on` is ignored. Takes effect at once (a board fact, not
   * something software sets), so a reset is not needed.
   */
  setBoardIssue2(on: boolean): void {
    this.issue2Board = on && hasBoardIssueOption(this.model);
    this.ula.setEarFeedback(this.issue2Board ? 'issue2' : isPlus2AClass(this.model) ? 'none' : 'issue3');
  }

  /**
   * Fit or remove the SpecDrum live (Hardware pane, settings, MCP). The DAC feeds the
   * mixer as a signed level centred on its idle code, so fitting or removing it at
   * idle can't step the output. Removing it parks the latch back at idle so a later
   * re-fit starts clean.
   */
  setSpecdrumFitted(on: boolean): void {
    if (on === this.specdrum.enabled) return;
    this.specdrum.enabled = on;
    if (!on) this.specdrum.reset();
  }

  /** Fit or remove the SAA1099 card live. A Timex board has the SCLD at port
   *  0xFF, so the card cannot be fitted there. */
  setSaaCardFitted(on: boolean): void {
    const fit = on && isSaaCardCapable(this.model);
    if (fit === this.saaCard.fitted) return;
    this.saaCard.fitted = fit;
    if (!fit) this.saaCard.reset();
  }

  /** Configure fitted peripherals from settings (VTX-5000, Multiface, +D, IF1,
   *  Beta Disk) and return the peripheral-ROM loads the shell must fulfil before
   *  the system ROM is loaded and the machine reset. */
  prepare(view: SettingsView): AuxRomRequest[] {
    // Built-in uPD765A drive settings (+3): write-protect tabs + the drive-B
    // force-ready override. Applied here (once per build) — DrivePane live
    // toggles poke the drives via services and must not be clobbered by the
    // settings pump.
    if (this.variant.hasFDC) {
      this.fdc.writeProtect[0] = view.get('write-protect-a', false);
      this.fdc.writeProtect[1] = view.get('write-protect-b', false);
      this.fdc.forceReady[1] = view.get('drive-b-force-ready', false);
      this.fdc.clockHz = this.contention.timing.cpuClock;
      this.fdc.timing = view.get('disk-real-timing', false) ? 'real' : 'instant';
    }
    this.specdrum.enabled = view.get('specdrum', false);
    this.setSaaCardFitted(view.get('saa1099', false));
    this.setUlaPlusFitted(view.get('ulaplus', false));
    const reqs = buildSpectrumAuxRoms(this, view);
    // How many drives of the active disk subsystem (the +3's built-in pair, or
    // the +D / Beta Disk pair) are fitted. The unfitted select lines get no
    // drive: the uPD765A fails RECALIBRATE/SEEK and reports not-ready for them,
    // the WD179x ends Type I commands in a seek error.
    this.driveCount = resolveDriveCount(view, 'spectrum', SPECTRUM_MAX_DRIVES);
    this.applyDriveCount();
    return reqs;
  }

  /** Wire only the first `driveCount` drives to each controller's select lines. */
  private applyDriveCount(): void {
    for (let u = 0; u < 2; u++) {
      const fitted = u < this.driveCount;
      this.fdc.connected[u] = fitted;
      this.mgtPlusD.fdc.connected[u] = fitted;
      this.betaDisk.fdc.connected[u] = fitted;
    }
  }

  /** Trace state accessors for io.ts */
  get tracing(): boolean { return this.trace.active; }
  get traceMode(): 'full' | 'portio' | 'zxtl' { return this.trace.mode; }
  get traceBuffer(): readonly string[] { return this.trace.buffer; }

  /** True when slot 0 is overlaid by an external ROM (Multiface, VTX-5000 or
   *  an Interface 2 cartridge). Bank-switching paths use this to skip writing
   *  slot 0 so the overlay stays mapped. */
  get hasSlot0Overlay(): boolean {
    return this.multiface.pagedIn || this.mgtPlusD.pagedIn || this.interface1.pagedIn
      || this.betaDisk.pagedIn || this.currah.pagedIn
      || (this.vtx5000.enabled && this.vtx5000.vtxRomPaged)
      || this.interface2.inserted;
  }

  /** Flush pending pixels up to the current beam position.
   *  Called from the port handler BEFORE updating borderColor so that
   *  pixels between the last render and the port write keep the old color,
   *  and from the write8 hook before VRAM writes so completed scanlines
   *  see the old data. */
  flushBeam(): void {
    const sa = this._scanAcc;
    if (sa === 0) return;
    if (sa === 1) { this.renderCompletedScanlines(); return; }
    this.renderPendingScanlines();
  }

  /** The T-state at which the beam starts the first line of the frame buffer.
   *  displayOrigin is that of the first display pixel (varies by model); the left
   *  border starts borderLeft/2 T-states before it on each line. On the Ferranti
   *  ULAs the whole grid runs borderLatchLead early. */
  private get beamOriginT(): number {
    const timing = this.contention.timing;
    return this.contention.frameStartTStates + timing.displayOrigin
      - this.ula.borderTop * timing.tStatesPerLine - timing.borderLatchLead
      - (this.ula.borderLeft >> 1);
  }

  /**
   * What the light gun's or pen's sensor reports now. It sees a small spot round the aim
   * point, and answers a few lines after the beam lights any line of it, for a line
   * or more:
   * Rookie, Robot Attack and Missile Ground Zero look just once a line (every 228
   * or 229 T), so a shorter pulse could fall between two looks. The brightness is
   * that of the frame buffer, drawn up to the beam first. Turbo draws no picture
   * to look at, so the sensor is blind there.
   */
  sensorSeesLight(): boolean {
    const sensor = this.lightSensor;
    if (!sensor.onScreen || this._scanAcc !== 2) return false;
    this.flushBeam();
    const { pixels, screenWidth, screenHeight } = this.ula;
    const { halfWidth, halfHeight, delayLines, holdLines, litShare } = sensor.optics;
    const tpl = this.contention.timing.tStatesPerLine;
    const aimX = Math.floor(sensor.aimX * screenWidth);
    const aimY = Math.floor(sensor.aimY * screenHeight);
    const left = Math.max(0, aimX - halfWidth);
    const right = Math.min(screenWidth - 1, aimX + halfWidth);
    const top = Math.max(0, aimY - halfHeight);
    const bottom = Math.min(screenHeight - 1, aimY + halfHeight);
    // The beam is past the spot on a line once the character it ends in is
    // drawn (2 pixels per T-state, 8 at a time).
    const since = this.cpu.tStates - this.beamOriginT - (((right | 7) + 1) >> 1)
      - delayLines * tpl;
    for (let y = top; y <= bottom; y++) {
      const age = since - y * tpl;
      if (age < 0) break;
      if (age >= holdLines * tpl) continue;
      let lit = 0;
      for (let x = left; x <= right; x++) {
        const i = (y * screenWidth + x) * 4;
        if (0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2] >= SENSOR_LUMA) lit++;
      }
      if (lit > litShare * (right - left + 1)) return true;
    }
    return false;
  }

  /**
   * Advance the tape to the current cpu.tStates and update the ULA EAR bit.
   * Called from the port-in handler (for sub-instruction accuracy) and from
   * the main loop (to catch up after each instruction).
   */
  /** Measure the next tape advance from now. Call when the deck (re)starts
   *  so it isn't handed the T-states that elapsed while it was stopped. */
  resetTapeAdvance(): void { this.tapeLastAdvanceT = this.cpu.tStates; }

  advanceTapeTo(): void {
    if (!this.tape.playing || this.tape.paused) {
      this.ula.tapeActive = false;
      return;
    }
    const delta = this.cpu.tStates - this.tapeLastAdvanceT;
    if (delta > 0) {
      this.tape.advance(delta);
      this.tapeLastAdvanceT = this.cpu.tStates;
    }
    this.ula.tapeActive = true;
    this.ula.tapeEarBit = this.tape.earBit;
  }

  /** Log a port access for trace modes (called from io.ts). */
  logPortAccess(dir: string, port: number, val: number): void {
    this.trace.logPortAccess(dir, port, val);
  }

  loadROM(data: Uint8Array): void {
    // The Pentagons run the Sinclair 128K pair; give its menu the TR-DOS entry.
    this.memory.loadROM(isPentagonClass(this.model) ? withTrdosMenuEntry(data) : data);
    // The Scorpion's TR-DOS is page 3 of its own 64K ROM, not a separate image.
    if (betaRomInSystemRom(this.model) && data.length >= 4 * 16384) {
      this.betaDisk.loadROM(data.subarray(3 * 16384, 4 * 16384));
    }
    if (this.vtx5000.enabled && this.vtx5000.romLoaded) {
      if (this.memory.is128K) {
        this.memory.currentROM = this.memory.basicRomPage;
      }
      this.vtx5000.applyROM(this.memory);
      this.memory.externalRomPaged = true;
    }
    if (this.interface2.inserted) {
      this.interface2.applyROM(this.memory);
    }
    this.setStatus('ROM loaded');
  }

  /** RGBA frame buffer (the ULA's pixel output). */
  get pixels(): Uint8Array { return this.ula.pixels; }

  setBorderSize(mode: BorderMode): void {
    const { pixels } = this.ula;
    this.ula.setBorderMode(mode);
    // Only a new, empty buffer needs drawing. Every settings change comes
    // through here, and drawing a paused picture again would lose what the beam
    // drew part-way through the frame, such as border stripes.
    if (this.ula.pixels !== pixels) this.ula.renderFrame(this.memory.screenBank, 0x4000);
    if (this.display) this.display.resize(this.ula.screenWidth, this.ula.screenHeight);
  }

  reset(): void {
    this.stop();
    this.stopRzx();
    this.bootTrapPc = -1;
    this.bootTrapKind = 'menu';
    this.bootKeySteps = [];
    this.bootStepKeys = [];
    this.bootStepFrames = 0;
    this.cpu.powerOn();
    this.ay.reset();
    this.ula.reset();
    this.micRecorder.reset();
    this.keyboard.reset();
    this.audio.reset();
    this.fdc.reset();
    // The +D's RAM survives reset; while it is mapped its live contents are in
    // slot 0, which memory.reset() wipes, so copy them back first.
    if (this.mgtPlusD.pagedIn) this.mgtPlusD.pageOut(this.memory);
    this.memory.reset();
    this.vtx5000.reset();
    if (this.vtx5000.enabled && this.vtx5000.romLoaded) {
      if (this.memory.is128K) {
        this.memory.currentROM = this.memory.basicRomPage;
      }
      this.vtx5000.applyROM(this.memory);
      this.memory.externalRomPaged = true;
    }
    if (this.interface2.inserted) {
      this.interface2.applyROM(this.memory);
    }
    this.joystick.reset();
    this.timexJoystick.reset();
    this.kempstonMouse.reset();
    this.amxMouse.reset();
    this.lightSensor.reset();
    this.specdrum.reset();
    this.saaCard.reset();
    this.mixer.reset();
    this.multiface.reset();
    // +D shadow ROM boots at 0x0000: page it in at reset so its init runs. Its
    // RAM (and a loaded G+DOS system) is kept, as on hardware.
    this.mgtPlusD.reset();
    if (this.mgtPlusD.enabled && this.mgtPlusD.romLoaded) {
      this.mgtPlusD.pageIn(this.memory);
    }
    // Interface 1 is paged OUT at reset; its ROM maps itself in via the M1
    // fetch traps (0x0008 / 0x1708) once the main ROM starts running.
    this.interface1.reset();
    // Beta Disk is paged OUT at reset; TR-DOS ROM maps itself in via the M1
    // fetch trap (0x3Dxx) once BASIC enters it. See beta-disk.ts.
    this.betaDisk.reset();
    this.scorpion?.reset();
    this.timex?.reset();
    this.ulaplus.reset();
    this.syncUlaPlus();
    this.syncPentagonVideo();
    // The µSpeech drops out on reset and its ROM maps itself in again on the first
    // interrupt (the M1 fetch at 0x0038).
    this.currah.reset();
    this.loaderDetector.reset();
    this.edgeLoader.reset();
    this.contention.frameStartTStates = 0;
    this.contention.clearCpuByte();
    this.resumeSkipPc = -1;
    this.frameLive = false;
    this.resetFrameCount();
    this._resumeFrameOffset = -1;
    this.needsDisplay = true;
    this.setStatus('Reset');
  }

  /** What the 128K menu's "48 BASIC" does, minus its paging lock (a TR-DOS disk
   *  may well want the banks): select the 48K ROM and cold-start it. Only for
   *  machines whose ROM is chosen by 7FFD bit 4 alone, not the +2A/+3. */
  private coldStart48Basic(): void {
    this.memory.bankSwitch(0x10, this.hasSlot0Overlay);   // the +D is paged in at reset
    this.cpu.pc = 0x0000;
  }

  /** Enter TR-DOS the way `RANDOMIZE USR 15616` does: a CALL to its entry point,
   *  returning to where the editor was waiting. The Beta Disk pages its ROM in on
   *  the M1 fetch at 0x3Dxx, which the trap's own step would otherwise miss.
   *  False (and nothing done) when there is no Beta Disk to enter. */
  private callTrdos(): boolean {
    if (!this.betaDisk.enabled) return false;
    const sp = (this.cpu.sp - 2) & 0xFFFF;
    this.memory.writeByte(sp, this.cpu.pc & 0xFF);
    this.memory.writeByte((sp + 1) & 0xFFFF, this.cpu.pc >> 8);
    this.cpu.sp = sp;
    this.cpu.pc = TRDOS_ENTRY;
    this.betaDisk.checkPage(this.cpu.pc, this.memory);
    return true;
  }

  /** The boot trap's PC has been reached; whether the code running there is the
   *  one the trap means. The editor stages wait for the 48K BASIC ROM itself:
   *  the same address in another ROM (128 BASIC, or the +D's own ROM, which
   *  overlays slot 0 when paged in) is a different routine. */
  private bootTrapReady(): boolean {
    // The µSpeech restarts the editor shortly after it first appears, which
    // would wipe what had been typed.
    if (this.bootTrapPc === EDITOR_KEY_WAIT && this.currah.startupPending(this.memory)) return false;
    switch (this.bootTrapKind) {
      case 'trdos-run': case 'trdos-ready': return this.memory.isBasicRomActive();
      case 'rom48k': return !this.memory.is128K || this.memory.isBasicRomActive();
      case 'plusd-run': return this.memory.isBasicRomActive() && !this.mgtPlusD.pagedIn;
      // The 128K ROMs run 48K ROM code before their menu is up, and that ROM
      // has other code at the menu's address.
      default: return !this.memory.is128K || this.memory.currentROM === 0;
    }
  }

  /** Pop the next auto-boot keystroke step and press its keys (held until its
   *  frame counter expires in runFrame). No-op when the sequence is exhausted. */
  private advanceBootStep(): void {
    const step = this.bootKeySteps.shift();
    if (!step) { this.bootStepKeys = []; this.bootStepFrames = 0; return; }
    for (const [row, bit] of step.keys) this.keyboard.setKey(row, bit, true);
    this.bootStepKeys = step.keys;
    this.bootStepFrames = step.frames;
  }

  // start / stop / destroy / tick / runUntil and the rAF frame loop live on
  // BaseMachine. The Spectrum supplies the hooks below; its turbo path overrides
  // the base default with an adaptive, rAF-cadence-aware batch budget.

  /** Whether tape turbo is currently engaged (read by UI for status) */
  get tapeTurboActive(): boolean { return this._tapeTurboActive; }

  /** The RGBA frame buffer the rAF driver uploads to the display. */
  get hardwareColors(): HardwareColors | undefined { return this.ula.palette; }
  protected override get drawnInMappedColors(): boolean { return this.ula.plus === null; }
  protected framePixels(): Uint8Array { return this.ula.pixels; }

  /** Turbo engaged for UI fast-forward, or while a tape is fast-loading. */
  protected inTurbo(): boolean { return this.turbo || this._tapeTurboActive; }

  /**
   * Turbo batch (overrides the base default). On first entry, force scanline
   * accuracy 'low'; fast timing is chosen frame by frame. Then run frames for
   * `budgetMs` of wall-clock; intermediate frames skip rendering (`_skipRender`)
   * and one renderFrame at the end produces the visible state. Cadence
   * is set by BaseMachine's pump, which calls this back-to-back.
   */
  protected override runTurboBurst(budgetMs: number): void {
    if (!this._turboActive) {
      // Bypass the setter so we write the internal field directly —
      // the setter would otherwise route 'low' into _savedScanAcc.
      this._savedScanAcc = this._scanlineAccuracy;
      this._scanlineAccuracy = 'low';
      this._turboActive = true;
    }
    const budgetEnd = performance.now() + budgetMs;
    this._skipRender = true;
    do {
      this.setFastTiming(this.turbo || !this.tape.loaded || this.activity.tapePolls >= SAMPLING_POLLS);
      this.stepFrame();
      if (this.breakpointHit >= 0) break;
    } while (performance.now() < budgetEnd);
    this._skipRender = false;
    // Produce a fresh frame of pixels for the display (intermediate frames
    // skipped renderFrame to save work).
    this.ula.renderFrame(this.memory.screenBank, 0x4000);
    this.needsDisplay = true;
    this.frameTimeAccum = 0;
    this.lastFrameTime = performance.now();
  }

  /**
   * Trade contention for speed, or put it back. Fast timing replaces it with a
   * no-op closure: the hundreds of bare `this.contend(addr)` sites in exec-*
   * then call an empty function the JIT inlines away.
   *
   * While a tape loads, only the frames that sample it are run like that. What
   * a loader does between blocks can depend on where in the frame it happens:
   * Haxpoc-Lock moves its stack to the bottom of RAM a few instructions before
   * it disables interrupts, and an interrupt in that gap sends it back to
   * BASIC. Turbo must not move the program about from where it would be at
   * normal speed.
   */
  private setFastTiming(fast: boolean): void {
    if (this.cpu.accurateTiming !== fast) return;
    this.cpu.accurateTiming = !fast;
    this.cpu.contend = fast ? NOOP_CONTEND : this.cpu._contendAccurate;
  }

  /** Leaving turbo: restore cycle-exact timing and contention. */
  protected override exitTurbo(): void {
    if (this._turboActive) {
      // Clear _turboActive first so the setter writes the internal field.
      this._turboActive = false;
      if (this._savedScanAcc !== null) this._scanlineAccuracy = this._savedScanAcc;
      this._savedScanAcc = null;
      this.setFastTiming(false);
    }
  }

  /** Frame offset (T-states since the last INT) to resume at on the next
   *  runFrame, or -1. Set by snapshot loads that record frame position. */
  private _resumeFrameOffset = -1;

  /** Start playing an RZX recording from the state just loaded (its first
   *  session's snapshot): the first frame picks up `sessionTStates` into a
   *  frame, where the recording began. */
  startRzx(player: RzxPlayer): void {
    this.rzx = player;
    this.resumeAtFrameOffset(player.sessionTStates);
  }

  /** Carry on playing after the next session's snapshot has been loaded: it
   *  was taken where a frame ended, so the next frame (and its interrupt)
   *  starts now. */
  resumeRzx(player: RzxPlayer): void {
    player.snapshotLoaded();
    this.rzx = player;
    this.resumeAtFrameOffset(0);
  }

  /** End RZX playback here and leave the machine running under the user's
   *  control. No-op when nothing is playing. */
  stopRzx(): void {
    const player = this.rzx;
    if (player === null) return;
    this.rzx = null;
    player.stop();
    this.onRzxEvent?.(player, 'end');
  }

  /** A playback frame is over: it reached its fetch count (`reached`) or ran
   *  far past it. Moves the player on, and starts the next frame — whose
   *  interrupt the recording puts here — at the current T-state. */
  private rzxFrameEnd(player: RzxPlayer, reached: boolean): void {
    let outcome: ReturnType<RzxPlayer['finishFrame']>;
    if (reached) outcome = player.finishFrame();
    else { player.overran(); outcome = 'end'; }
    switch (outcome) {
      case 'next':
      case 'session':
        this.resumeAtFrameOffset(0);
        break;
      case 'snapshot':
        this.onRzxEvent?.(player, 'snapshot');
        break;
      case 'end':
        this.rzx = null;
        this.resumeAtFrameOffset(0);
        this.onRzxEvent?.(player, 'end');
        break;
    }
  }

  /** Make the next frame resume mid-frame: `frameOffset` T-states have
   *  already elapsed since the INT, so the frame started in the past and the
   *  next INT comes tpf - frameOffset T-states from now (the INT only fires
   *  at once if the offset is still inside the INT window). */
  resumeAtFrameOffset(frameOffset: number): void {
    const tpf = this.contention.timing.tStatesPerFrame;
    this._resumeFrameOffset = ((frameOffset % tpf) + tpf) % tpf;
    // A loaded state replaces any frame that was stopped part-way.
    this.frameLive = false;
    this.midFrame = false;
  }

  /** The frame in progress and the T-states since the interrupt that started
   *  it. Between frames it is the next frame, mirroring the start `runFrame`
   *  will give it, so `t` is small and never a whole frame. */
  beam(): BeamPos {
    let start = this.contention.frameStartTStates;
    if (!this.frameOpen) {
      const next = start + this.contention.timing.tStatesPerFrame;
      if (next <= this.cpu.tStates) start = next;
    }
    return { frame: this.frameNumber, t: this.cpu.tStates - start };
  }

  beamInfo(): BeamInfo {
    const timing = this.contention.timing;
    return {
      cyclesPerLine: timing.tStatesPerLine,
      linesPerFrame: Math.round(timing.tStatesPerFrame / timing.tStatesPerLine),
      displayStart: timing.displayOrigin,
      // The Pentagon's and Scorpion's first-pixel offsets are the figures
      // emulators converge on (their timing tables say as much), not
      // measurements: say so next to every number the log prints.
      ...(UNVERIFIED_DISPLAY_START.has(this.model)
        ? { note: 'this model\'s display start is the figure emulators use, not hardware-verified' }
        : {}),
    };
  }

  /** A frame is in progress: it started and a stop (a breakpoint, a trap, a
   *  watchpoint or a beam target) left it part-way. The next `runFrame` carries
   *  it on instead of starting another. */
  private frameLive = false;
  /** The INT retry window's state when the frame was stopped. */
  private intPendingF = false;


  protected runFrame(): void {
    // A frame a debugger stopped part-way is carried on, not started again:
    // the work marked "once per frame" below is skipped for it.
    const resuming = this.frameLive;
    // RZX playback waiting on the next session's snapshot: run nothing.
    const rzx = this.rzx;
    if (rzx !== null && rzx.awaitingSnapshot) return;
    if (!resuming) {
      // Apply any deferred combo keys (modifier was pressed last frame).
      this.keyboard.processPending();
      if (this.currah.enabled) this.currah.ensureRates(this.contention.timing.cpuClock, this.audio.sampleRate);
      if (this.saaCard.fitted) this.saaCard.ensureRates(this.contention.timing.cpuClock, this.mixer.sampleRate);
      // Reset activity counters for this frame
      this.activity.reset();
    }
    this.portWatchHit = null;
    this.memWatchHit = null;
    // The ULA's frame boundary occurs at exact tStatesPerFrame intervals,
    // regardless of CPU instruction overshoot from the previous frame.
    // On real hardware the beam resets at fixed intervals; the CPU may still
    // be finishing an instruction from the previous frame, but the ULA doesn't
    // wait.  Using the ideal boundary (not cpu.tStates) keeps scanline timing
    // stable and prevents the overshoot from shifting border effects.
    const tpf = this.contention.timing.tStatesPerFrame;
    const idealStart = this.contention.frameStartTStates + tpf;
    // Use ideal boundary if the CPU has reached it (normal case).
    // If the current frame was stopped by the debugger, retain its boundary.
    // Re-syncing to cpu.tStates here would assert a fresh INT on every resume,
    // even inside an ISR whose page helper has re-enabled interrupts.
    // Reset starts at zero; snapshot loads provide _resumeFrameOffset below.
    const resumeOffset = resuming ? -1 : this._resumeFrameOffset;
    if (resuming) {
      // The frame's boundary stays where it was.
    } else if (resumeOffset >= 0) {
      this._resumeFrameOffset = -1;
      this.contention.frameStartTStates = this.cpu.tStates - resumeOffset;
    } else {
      this.contention.frameStartTStates =
        idealStart <= this.cpu.tStates ? idealStart : this.contention.frameStartTStates;
    }
    const frameStart = this.contention.frameStartTStates;
    if (!resuming) {
      this.tapeLastAdvanceT = this.cpu.tStates;
      this.ula.beginFrame();
    }
    let frameEnd = frameStart + tpf;
    // RZX playback: the frame ends at the recording's opcode-fetch count, not
    // at a T-state; frameEnd becomes a cap that only a desync reaches.
    let rzxTarget = Infinity;
    if (rzx !== null) {
      if (!resuming) rzx.beginFrame(this.cpu.fetches);
      rzxTarget = rzx.fetchTarget;
      frameEnd = frameStart + tpf * 2;
    }
    // Port 0xFF bit 6 (Timex) holds the frame interrupt off: no window at all.
    const intWindowEnd = frameStart + (this.timex?.interruptDisabled ? 0 : this.contention.timing.intLength);

    // Fire interrupt (IM 1 = 13T, IM 2 = 19T — consumed from the frame budget).
    // On real hardware, INT is held LOW for a model-dependent window:
    //   48K: 32T, 128K/+2: 36T, +2A/+3: 32T
    // The ULA times that pulse itself and does not see the CPU accept it. So INT
    // is tried after every instruction until the window closes: under DI it waits
    // for an EI, and a handler short enough to re-enable interrupts and return
    // before the window closes is entered again. After that it's lost until the
    // next frame.
    // A mid-frame resume past the INT window must not take an interrupt now.
    //
    // RZX playback takes the interrupt only where a recorded frame starts: a
    // session's first frame starts mid-frame (no interrupt), and there is no
    // retry window, because the recording ends a frame at every interrupt the
    // CPU accepted, a late (retriggered) one included. Recorders take the
    // interrupt at a frame start even straight after an EI, so the EI's
    // one-instruction delay does not hold it off here (SPIN recordings that
    // hit EI;HALT at a frame boundary need this; frames under DI still pass
    // without one).
    const rzxNoInt = rzx !== null && rzx.firstFrame;
    if (rzx !== null && !rzxNoInt && !resuming) this.cpu.eiDelay = false;
    if (!resuming && !rzxNoInt && this.cpu.tStates < intWindowEnd) this.cpu.interrupt();
    let intPending = resuming ? this.intPendingF : rzx === null && this.cpu.tStates < intWindowEnd;

    // AMX mouse: queued movement steps are PIO interrupts spread across the
    // frame, offered between instructions in the loop below. Null when there is
    // no movement, which is all an idle mouse costs. The queue only grows
    // between frames.
    const amx = rzx === null && this.amxMouse.enabled && this.amxMouse.moving ? this.amxMouse : null;
    if (amx !== null && !resuming) amx.beginFrame(this.cpu.tStates, frameEnd - this.cpu.tStates);

    // Cache accuracy level as integer for zero-cost hot-path checks
    const sa = this._scanlineAccuracy;
    // A light gun or pen looks at the picture as the beam draws it, which only 'high' does.
    const forSensor = this.lightSensor.wiring !== null && !this._turboActive;
    this._scanAcc = sa === 'high' || forSensor ? 2 : sa === 'mid' ? 1 : 0;
    // Cache the audio-skip decision once per frame so the per-instruction
    // loop doesn't re-read two properties on every iteration.
    const skipAudio = this.speedMultiplier !== 1 || this._tapeTurboActive;
    // Cache watchpoint activity: when no watchpoints are configured the
    // post-step null-compare on portWatchHit/memWatchHit is dead weight.
    // Watchpoints are added/removed from the UI between rAFs, so caching
    // at frame start is exact for the duration of one frame.
    const watchActive = this.portWatchpoints.size > 0 || this.memWatchpoints.length > 0;
    // Keep the original instruction boundaries for external traps, watchpoints
    // (which can stop before the post-step render) and RZX snapshot handoffs.
    const hasTrap = this.onTrap !== null;
    const liveBeam = this._scanAcc === 2 && (watchActive || hasTrap || rzx !== null);

    // Recompute on every entry, including a debugger resume. A trap callback
    // can change the configuration mid-frame, so keep the live checks then.
    const m1Hooks = this.mgtPlusD.enabled || this.interface1.enabled || this.betaDisk.enabled
      || this.bootTrapPc >= 0 || hasTrap;
    const debugStep = watchActive || this.breakpoints.size > 0 || hasTrap
      || this.resumeSkipPc >= 0 || this.beamTarget !== null || this.trace.active
      || this.interruptLogging || this.intOpen > 0;
    const extraAudio = this.currah.enabled || this.specdrum.enabled || this.saaCard.fitted || hasTrap;

    // Edge loading needs a pass of a loop to be the same length every time, and
    // nothing but the CPU to be at work between instructions: no contention, no
    // drawing or sound, and nobody looking on.
    const edge = this.edgeLoader.enabled && this._turboActive && skipAudio && this._scanAcc === 0
      && !this.cpu.accurateTiming && rzx === null && amx === null && !debugStep
      && this.bootTrapPc < 0 && !this.currah.enabled ? this.edgeLoader : null;
    this.edgeLoader.watching = edge !== null;
    if (edge !== null) edge.beginFrame();

    // Init scanline rendering state for this frame
    // High and mid modes advance flash here (they render scanlines individually).
    // Low mode skips this — renderFrame() handles flash internally.
    // (A resumed frame keeps the render position it had reached.)
    if (!resuming) {
      this.syncPentagonVideo();
      if (this._scanAcc > 0) this.ula.advanceFlash();
      this.totalRenderLines = this.ula.borderTop * 2 + DISPLAY_HEIGHT;
      this.nextRenderLine = 0;
      this.nextPixelX = 0;
      this.nextDisplayCol = 0;
      this.nextRenderT = this.beamOriginT;
    }

    while (this.cpu.tStates < frameEnd && this.cpu.fetches < rzxTarget) {
      // A beam target: stop at the first instruction boundary at or after it
      // (checked here too, not only in checkStops, so a HALT or a trap fast
      // path below cannot carry the run past it).
      if (this.beamTarget !== null && this.beamReached(this.beamTarget)) {
        this.beamTarget = null;
        this.markStop('beam', this.cpu.pc);
        break;
      }
      const tBefore = this.cpu.tStates;
      // EI delay bookkeeping for the two fast paths below (trapHandled /
      // halted) that bypass core.ts's step() entirely: step() itself resets
      // eiDelay before every instruction and lets EI re-arm it (so a run of
      // EI;EI;... keeps re-suppressing correctly) — but that only happens
      // inside step(), so these step()-skipping paths still need the old
      // "one instruction after EI" clear applied manually below. tookStep
      // tracks whether the normal step() branch ran, so that clear is
      // skipped there — applying it after a real step() would wipe out a
      // fresh EI;EI re-arm and let an interrupt sneak in one instruction early.
      const eiBefore = this.cpu.eiDelay;
      let tookStep = false;

      let if1PageOut = false;
      if (m1Hooks) {
        // MGT +D shadow-ROM paging: M1 opcode-fetch trap. Must run every
        // instruction (before any branch) so the +D maps itself in at its RST/
        // entry-point traps and can intercept G+DOS commands (and supply the
        // system file to a disk booted without one). See mgt-plusd.ts.
        // While the µSpeech has slot 0 the +D waits. Both want the IM 1 routine: the
        // µSpeech from the fetch at 0x0038, the +D at 0x003A, two bytes into the
        // µSpeech's own code. That ends by jumping back to 0x0038 and paging itself
        // out, so the +D then gets its turn. We know of no real pairing to match:
        // both units answering at once would clash on the bus.
        if (this.mgtPlusD.enabled && !this.currah.pagedIn) this.mgtPlusD.checkM1Page(this.cpu, this.memory);

        // Interface 1 shadow-ROM paging: page IN before the instruction at
        // 0x0008 / 0x1708 (so it runs from the IF1 ROM). Page OUT is deferred to
        // AFTER the instruction at 0x0700 executes — that byte is the IF1 ROM's
        // RET exit and must be fetched from the IF1 ROM, not the Spectrum ROM
        // underneath it. if1PageOut records that this instruction is the exit.
        if (this.interface1.enabled) {
          this.interface1.checkM1Page(this.cpu.pc, this.memory);
          if1PageOut = this.interface1.shouldPageOut(this.cpu.pc);
        }

        // Beta Disk (TR-DOS) automatic paging: map the TR-DOS ROM in on an M1
        // fetch in 0x3Dxx (48K BASIC live), out on a fetch at >= 0x4000. See
        // beta-disk.ts.
        if (this.betaDisk.enabled) this.betaDisk.checkPage(this.cpu.pc, this.memory);

        // One-shot auto-boot trap (software-library play): the ROM has reached its
        // menu / 48K editor key-wait loop, so queue the loader keystrokes and
        // disarm. setKey is the same matrix path the joystick uses.
        if (this.bootTrapPc >= 0 && this.cpu.pc === this.bootTrapPc && rzx === null && this.bootTrapReady()) {
          // Some boot actions page memory or write the stack outside the CPU bus.
          if (this._scanAcc === 2) this.renderPendingScanlines();
          this.bootTrapPc = -1;          // one-shot
          switch (this.bootTrapKind) {
            case 'rom48k': this.bootKeySteps = load48kSequence(); break;
            case 'plusd-menu':
              // The +D is only on the 48K/128K/+2: 7FFD bit 4 picks 48 BASIC.
              this.coldStart48Basic();
              this.bootTrapKind = 'plusd-run';
              this.bootTrapPc = EDITOR_KEY_WAIT;
              break;
            case 'plusd-run': this.bootKeySteps = runSequence(); break;
            case 'trdos-menu':
              if (isScorpionClass(this.model)) { this.bootKeySteps = scorpionTrdosSequence(); break; }
              // Second stage: the editor's key-wait once 48 BASIC is paged in.
              if (this.memory.hasPlus2ARoms) this.bootKeySteps = menu48BasicSequence();
              else this.coldStart48Basic();
              this.bootTrapKind = 'trdos-run';
              this.bootTrapPc = EDITOR_KEY_WAIT;
              break;
            case 'trdos-run':
              // The editor is idle: enter TR-DOS as RANDOMIZE USR 15616 would, and
              // come back to the editor's key-wait when it has initialised the drive.
              if (this.callTrdos()) { this.bootTrapKind = 'trdos-ready'; this.bootTrapPc = EDITOR_KEY_WAIT; }
              break;
            case 'trdos-ready': this.bootKeySteps = runSequence(); break;
            default:
              this.bootKeySteps = findEditorWait(this.memory.romPages[0]) >= 0
                ? load128Sequence() : menuEnterSequence();
          }
          this.advanceBootStep();        // press the first step now
        }
      }

      // ROM routine activity detection (LD-BYTES entry)
      if (this.cpu.pc === 0x0556) this.activity.tapeLoads++;
      // ROM trap: intercept LD-BYTES partway through, at LD-START (0x056C),
      // after the routine has done EX AF,AF' and the BREAK check. This is
      // FUSE's trap point — it also catches loaders that CALL 0x056C directly
      // (a few protected loaders do this to reuse part of LD-BYTES).
      //
      // The trap is gated on the 48K BASIC ROM actually being in slot 0
      // (via memory.isBasicRomActive) — a byte-signature check at 0x056C
      // would mis-fire on +2A/+3 when a custom RAM bank happens to have the
      // same opcode there. Custom-speed / non-standard blocks fail the
      // trap's internal length check and fall through to real ROM execution.
      let trapHandled = false;
      if (this.cpu.pc === 0x056C && this.tapeFastRom && this.tape.loaded && rzx === null &&
          this.memory.isBasicRomActive() && this.tape.hasRomBlock()) {
        // Unpause so either path (trap success or real ROM fallback) sees
        // the tape playing. Tape starts paused on mount so the playback
        // engine doesn't race ahead.
        if (!this.tape.playing) {
          this.tape.paused = false;
          this.tape.startPlayback();
        }
        const read = tapeBytesRead(this.cpu.de);
        if (trapTapeLoad(this.cpu, this.tape)) {
          this.tape.skipBlock(read); // play on from what the ROM left unread
          this.resetTapeAdvance();   // from this T-state, not from the last poll
          trapHandled = true;
        }
        // Trap declined → fall through to normal CPU step so the real ROM
        // edge loop runs (custom-speed blocks, length mismatches, etc.).
      }
      if (trapHandled) {
        // no-op — already handled above
      } else if (this.cpu.halted) {
        // HALT repeats NOP-like M1 fetches from PC. When PC is in contended
        // memory each fetch gets a ULA delay; otherwise we fast-skip. The
        // T3-T4 refresh (IR on the bus) is NOT contended — exactly like a
        // normal M1 (see core.ts step() and io-timing.test.ts "M1 refresh
        // cycle is never contended at IR"; azesmbog's ULA128 test depends on
        // it). This path previously also probed contend(ir), over-contending
        // HALT when I:R landed in contended RAM; dropped for parity with the core.
        if (this.contention.isContended(this.cpu.pc)) {
          // Step one NOP at a time so PC contention is applied per cycle.
          this.cpu.read8(this.cpu.pc);  // applies PC (fetch) contention
          this.cpu.tStates += 3;  // M1 fetch cycle
          this.cpu.tStates += 1;  // M1 refresh cycle (refresh never contended)
          this.cpu.r = (this.cpu.r & 0x80) | ((this.cpu.r + 1) & 0x7F);
          this.cpu.fetches++;
        } else {
          const toFrameEnd = frameEnd - this.cpu.tStates;
          const toNextSample = this.mixer.tStatesPerSample - this.mixer.beeperTStatesAccum;
          const skip = Math.min(toFrameEnd, toNextSample);
          // In RZX playback the frame's interrupt falls on a fetch count: stop there.
          const nops = Math.max(1, Math.min(Math.ceil(skip / 4), rzxTarget - this.cpu.fetches));
          this.cpu.tStates += nops * 4;
          this.cpu.r = (this.cpu.r & 0x80) | ((this.cpu.r + nops) & 0x7F);
          this.cpu.fetches += nops;
        }
      } else {
        // Breakpoints and the pre-instruction trap hook (MCP traps: log,
        // respond, break), with the step-over after a stop at this pc.
        let zxtlPC = -1;
        if (debugStep) {
          if (this.checkStops(this.cpu.pc)) break;
          if (this.trace.active && this.trace.mode === 'full' && this.cpu.pc >= 0x4000) this.trace.captureFull();
          if (this.trace.active && this.trace.mode === 'zxtl') zxtlPC = this.cpu.pc;
          this.insnPc = this.cpu.pc;
        }
        this.cpu.step();
        if (debugStep) {
          if (this.intOpen > 0) this.closeInterrupts();
          if (zxtlPC >= 0) this.trace.captureZxtl(zxtlPC);
          // Break mid-frame if a port or memory watchpoint fired during this instruction
          if (watchActive && (this.portWatchHit !== null || this.memWatchHit !== null)) {
            this.markStop(this.portWatchHit !== null ? 'port' : 'watch', this.cpu.pc);
            break;
          }
        }
        tookStep = true;
      }

      // IF1 page-out: now that the RET at 0x0700 has executed (fetched from the
      // IF1 ROM), map the IF1 ROM back out so the return lands in normal memory.
      if (if1PageOut) this.interface1.pageOut(this.memory);

      // Clear EI delay one instruction after EI set it, for the trapHandled /
      // halted fast paths that bypass core.ts's step() (see the comment at
      // eiBefore's declaration above). A real step() already handled this
      // internally, so skip it there.
      if (eiBefore && !tookStep) {
        this.cpu.eiDelay = false;
      }

      // INT is still low until the window closes, whether or not the CPU has
      // already taken it this frame.
      // (While eiDelay is still set — the instruction after EI hasn't run —
      // interrupt() refuses and the INT stays pending for the next retry.)
      if (intPending) {
        if (this.cpu.tStates >= intWindowEnd) {
          intPending = false;
        } else if (this.cpu.iff1) {
          this.cpu.interrupt();
        }
      }
      // After the frame interrupt, which is lost if it is not taken at once; a
      // PIO request is held, and is offered again after the next instruction.
      if (amx !== null) amx.service(this.cpu, this.activity);

      // High accuracy can draw a whole stretch together while its inputs stay
      // unchanged. The bus flushes at the exact T-state before a screen write,
      // page flip, border, palette or video-mode change. Sensors flush on read.
      if (liveBeam) this.renderPendingScanlines();
      else if (this._scanAcc === 1) this.renderCompletedScanlines();

      const elapsed = this.cpu.tStates - tBefore;

      // The speech chip runs on its own clock whether or not the audio is muted
      // (turbo), so software polling its busy bit still sees it make progress.
      if (extraAudio && this.currah.enabled) this.currah.advance(elapsed, this.memory);

      // Advance tape playback and update ULA EAR bit (catches up any
      // T-states not already advanced by the port-in handler mid-instruction).
      // Hoist the playing/paused check inline — saves the method-call frame
      // on every instruction in the common no-tape case.
      if (this.tape.playing && !this.tape.paused) {
        this.advanceTapeTo();
        if (edge !== null) edge.step(frameEnd);
      }

      // Accumulate beeper duty and generate audio samples.
      // In any turbo mode (manual turbo or tape turbo) skip audio entirely:
      // at hundreds of MHz the buffer fills faster than realtime, the sound
      // is unrecognisable, and the per-instruction mixer work is the
      // dominant non-CPU cost. Zero the accumulator so it stays in sync
      // when turbo releases (the pending duty goes with the window, or the first
      // sample after turbo would be normalised against the wrong span and click).
      if (skipAudio) {
        this.mixer.discardPending();
        if (this.saaCard.fitted) this.saaCard.discardPending();
      } else {
        this.mixer.accumulateLevel(this.ula.getAudioLevel(this.tapeSoundEnabled), elapsed);
        if (!extraAudio) {
          this.mixer.generateSamples(this.audio, this.ay, this.variant.hasAY);
        } else {
          // The DAC holds its last code between OUTs.
          if (this.specdrum.enabled) this.mixer.accumulateAux(this.specdrum.signedLevel, elapsed);
          if (this.saaCard.fitted) this.saaCard.advance(elapsed);
          this.mixer.generateSamples(
            this.audio, this.ay, this.variant.hasAY,
            this.currah.enabled ? this.currah : null, this.saaCard.fitted ? this.saaCard : null,
          );
        }
      }
    }

    // A stop (breakpoint, trap, watchpoint or beam target) leaves the loop
    // before the frame is over: the frame stays open and the next call carries
    // it on. The end-of-frame work below belongs to the end of the frame, so a
    // stop skips it (running it here and again at the real end would count the
    // frame's tape, boot-script and loader bookkeeping twice).
    const rzxReached = this.cpu.fetches >= rzxTarget;
    if (!rzxReached && this.cpu.tStates < frameEnd) {
      // The debugger can now see the partial picture. Leave later pixels alone.
      if (this._scanAcc === 2 && !liveBeam) this.renderPendingScanlines();
      this.midFrame = true;
      this.frameLive = true;
      this.intPendingF = intPending;
      this.needsDisplay = true;
      return;
    }
    this.midFrame = false;
    this.frameLive = false;
    if (rzx !== null) this.rzxFrameEnd(rzx, rzxReached);

    // Drive the auto-boot keystroke sequence: when the current step's hold
    // window expires, release its keys and press the next step (an empty key
    // set is a release gap so the ROM registers each press separately).
    if (this.bootStepFrames > 0 && --this.bootStepFrames === 0) {
      for (const [row, bit] of this.bootStepKeys) this.keyboard.setKey(row, bit, false);
      this.bootStepKeys = [];
      this.advanceBootStep();
    }

    // Tape turbo cooldown.
    // earReads only counts ULA reads with high byte 0xFF (no keyboard row
    // selected), so it genuinely reflects tape loading, not keyboard polling.
    // Turbo is also engaged directly when the LoaderDetector fires 'start',
    // ensuring custom loaders get acceleration even before earReads accumulates.
    // Tape auto-pause is handled by LoaderDetector on a microsecond timescale
    // (machines/spectrum/io.ts). This per-frame cooldown ONLY disengages turbo — it
    // does NOT pause the tape. Previous versions auto-paused here as a fallback
    // for the case where port activity stops entirely, but this caused custom
    // loaders to be paused mid-load (their EAR reads used non-0xFF port values,
    // keeping earReads at 0, so the cooldown expired and auto-paused the tape
    // every 25 frames, creating a restart loop on pure-tone blocks).
    // "Loading" signal — used to engage tape turbo and refresh its cooldown.
    // earReads alone is unreliable: custom loaders like Speedlock poll with
    // A=$7F (port high byte $7F, not $FF), so the strict $FF check on earReads
    // misses them. The authoritative signal is the LoaderDetector itself —
    // `loaderActive` stays true between its 'start' and 'stop' events, so the
    // cooldown refreshes every frame for as long as the loader is running.
    // userOverride wins: when the user has manually paused or stopped the
    // tape, turbo must release even if the detector still thinks a loader is
    // running — otherwise the visible MHz readout stays pinned at ~50 and
    // the user's pause feels broken.
    // A paused tape — whether paused by the user, by a TZX "stop tape"
    // block (duration=0), or by auto-rewind hitting end-of-tape — must
    // release tape turbo. `loaderActive` is sticky between §2 start/stop
    // events, so without the `!tape.paused` gate it would hold turbo on
    // long after the tape stopped advancing.
    // tapePolls catches any loader actively reading the tape (custom loaders
    // poll non-0xFF ports that earReads misses, and unrecognised loaders never
    // set loaderActive) — so tape turbo engages whenever the tape is genuinely
    // being consumed, not only when the loader's shape is fingerprinted. A
    // program that has taken over and stopped touching the ULA reads zero, so
    // this doesn't hold turbo on past the load (and a paused tape gates it out).
    const tapeLoading = this.tape.loaded && !this.tape.finished
                     && !this.loaderDetector.userOverride
                     && !this.tape.paused
                     && (this.loaderDetector.loaderActive
                         || this.activity.tapePolls > 0
                         || this.activity.tapeLoads > 0
                         || this.activity.loaderDetected);
    // +3 disk loading: FDC data-port reads mean the drive is being read (a
    // game/level loading off disk). The same "Turbo while loading" setting
    // accelerates it. Status polls/seeks don't read the data port, so an idle
    // game on disk reads zero here and turbo releases.
    // With realistic timing a drive can be busy for frames on end with the
    // CPU only polling status (a seek, a sector coming round), which the
    // data-port count does not see.
    const diskLoading = this.activity.fdcAccesses > 0 || this.fdc.busy;

    if (tapeLoading || diskLoading) {
      if (this.tapeTurbo && !this._tapeTurboActive) {
        this._tapeTurboActive = true;
      }
      this._tapeTurboCooldown = 25;
    } else if (this._tapeTurboCooldown > 0) {
      if (--this._tapeTurboCooldown <= 0) {
        this._tapeTurboActive = false;
        this.mixer.reset();
      }
    } else if (this._tapeTurboActive) {
      // Not loading and the cooldown is already spent, yet turbo is still on
      // (e.g. the tape finished or was ejected mid-load) — release immediately.
      this._tapeTurboActive = false;
      this.mixer.reset();
    }

    // Adjust loader detector T-state tracking across frame boundary, and let
    // it decay loaderActive when polling stops. AY music this frame (same
    // threshold as the AY LED) means the game has taken over from the loader,
    // so turbo should release fast.
    this.loaderDetector.onFrameEnd(this.tStatesPerFrame, this.activity.ayWrites > 5);
    if (this.lightSensor.wiring !== null) this.lightSensor.endFrame();

    // Flush any remaining scanlines (bottom border / frame-end edge).
    // Low (0): bulk renderFrame() — one border color, fastest.
    // Mid/High: flushRemainingLines() — picks up any per-line / partial-line
    // state left by renderCompletedScanlines / renderPendingScanlines.
    if (this._skipRender) {
      // Intermediate frame in a turbo batch — skip pixel work. The frameLoop
      // will produce a single fresh frame at the end of the batch.
    } else if (this._scanAcc === 0) {
      this.ula.renderFrame(this.memory.screenBank, 0x4000);
    } else {
      this.flushRemainingLines();
    }

    // Mark that we have a new frame to display
    this.needsDisplay = true;
  }

  /**
   * Render one scanline segment from xStart..xEnd pixels, drawing display
   * cells colStart..colEnd on display lines.  Border pixels outside the
   * display window are filled with the current border colour.
   *
   * Shared by all three scanline-render paths (pending / completed / flush).
   * Callers handle their own gating, T-state advance, and partial-line state.
   */
  private renderLineSegment(
    i: number, xStart: number, xEnd: number, colStart: number, colEnd: number,
  ): void {
    const ula = this.ula;
    const borderTop = ula.borderTop;
    const borderLeft = ula.borderLeft;
    const dispEnd = borderLeft + DISPLAY_WIDTH;
    const w = ula.logicalWidth;
    const border = ula.effectiveBorder;

    if (i < borderTop || i >= borderTop + DISPLAY_HEIGHT) {
      ula.fillBorder(i, xStart, xEnd, border);
      return;
    }
    if (xStart < borderLeft) {
      ula.fillBorder(i, xStart, Math.min(xEnd, borderLeft), border);
    }
    // `>=` (not `>`): when a chunk ends exactly on the left edge, the
    // +1 cell offset asks for col 0 (colEnd=1). `colStart < colEnd` is the real
    // authority — gating on `xEnd > borderLeft` would skip col 0 here while
    // nextDisplayCol still advanced past it, leaving col 0 stale (a one-scanline
    // flash tear on a column-0 FLASH cell, e.g. the editing cursor).
    if (xEnd >= borderLeft && colStart < colEnd) {
      const dy = i - borderTop;
      // No CPU writes or paging within a segment. A Timex can expose a
      // different HOME backing store for each half of the display.
      const mmu = this.memory.timexMmu;
      const screen = mmu ? mmu.screen0 : this.memory.screenBank;
      const screen1 = mmu ? mmu.screen1 : screen;
      ula.renderDisplayCells(dy, colStart, colEnd, screen, 0x4000, screen1);
    }
    if (xEnd > dispEnd && xStart < w) {
      ula.fillBorder(i, Math.max(xStart, dispEnd), Math.min(xEnd, w), border);
    }
  }

  /**
   * High-accuracy renderer: render pixels up to the current beam position.
   * Border regions are rendered at sub-scanline granularity; display cells
   * are emitted one at a time as the beam passes each 8-pixel column.
   */
  private renderPendingScanlines(): void {
    const ula = this.ula;
    const borderLeft = ula.borderLeft;
    const dispEnd = borderLeft + DISPLAY_WIDTH;
    const w = ula.logicalWidth;
    const tpl = this.contention.timing.tStatesPerLine;
    const t = this.cpu.tStates;

    while (this.nextRenderLine < this.totalRenderLines) {
      const lineRelT = t - this.nextRenderT;
      if (lineRelT < 0) break;

      // 2 pixels per T-state, floored to an 8-pixel (4T) boundary: the ULA
      // / gate array latches the border colour once per 8-pixel character
      // period, so a border OUT takes effect at a character boundary, never
      // mid-character. Line start is displayOrigin - borderLatchLead -
      // borderLeft/2 and borderLeft is a multiple of 8, so these boundaries
      // line up with the display cells. Display-cell emission is unaffected (it uses >> 3).
      const beamX = Math.min(w, (lineRelT << 1) & ~7);
      if (beamX <= this.nextPixelX) break;

      // Display cell range visible up to the beam: a cell is captured as the
      // beam enters it (+1). The ULA / gate array fetches each cell pair's
      // bitmap and attributes inside the 8T block whose contention starts
      // just before the pair is displayed, and the CPU is held off contended
      // memory while it does. So a VRAM write lands either before that block
      // (fetched) or after it (not), and capturing at cell entry puts the cut
      // inside the block on every model. The write8 flush (bitmap+attrs)
      // renders everything already fetched before the write changes it.
      const endCol = Math.min(
        32, ((Math.min(beamX, dispEnd) - borderLeft) >> 3) + 1,
      );
      this.renderLineSegment(
        this.nextRenderLine, this.nextPixelX, beamX,
        this.nextDisplayCol, Math.max(this.nextDisplayCol, endCol),
      );
      if (endCol > this.nextDisplayCol) this.nextDisplayCol = endCol;

      this.nextPixelX = beamX;
      if (this.nextPixelX >= w) {
        this.nextRenderLine++;
        this.nextPixelX = 0;
        this.nextDisplayCol = 0;
        this.nextRenderT += tpl;
      } else {
        break; // beam is mid-line, wait for more T-states
      }
    }
  }

  /**
   * Mid-accuracy renderer: render only fully completed scanlines.
   * Called every instruction but extremely cheap — a single subtract+compare
   * returns immediately most of the time.  Only does real work ~312 times
   * per frame (once per visible line).  Each line gets the current border
   * color, giving per-scanline border effects without mid-line tracking.
   */
  private renderCompletedScanlines(): void {
    const w = this.ula.logicalWidth;
    const tpl = this.contention.timing.tStatesPerLine;
    const t = this.cpu.tStates;

    while (this.nextRenderLine < this.totalRenderLines) {
      // Only render once the beam has fully passed this line
      if (t - this.nextRenderT < tpl) break;
      this.renderLineSegment(this.nextRenderLine, 0, w, 0, 32);
      this.nextRenderLine++;
      this.nextRenderT += tpl;
    }
  }

  /**
   * Flush all remaining unrendered lines at frame end (mid + high modes).
   * Picks up wherever the last beam flush left off — partial-line
   * state (nextPixelX, nextDisplayCol) is zero in mid mode and non-zero in
   * high mode only when the beam stopped inside the last line.
   */
  private flushRemainingLines(): void {
    const w = this.ula.logicalWidth;
    while (this.nextRenderLine < this.totalRenderLines) {
      this.renderLineSegment(
        this.nextRenderLine, this.nextPixelX, w, this.nextDisplayCol, 32,
      );
      this.nextRenderLine++;
      this.nextPixelX = 0;
      this.nextDisplayCol = 0;
    }
  }

  loadTAP(data: Uint8Array): void {
    this.tape.load(data);
  }

  loadDisk(image: DskImage, unit: number = 0): void {
    // The mechanism for realistic timing: the +3's own 3" drive, or the 3.5"
    // 80-track drive a 720K disc needs.
    this.fdc.mechanics[unit & 1] = image.numTracks > 42 ? DD35_80 : CF2_40;
    this.fdc.insertDisk(image, unit);
  }

  /** Insert a +D disk image (.mgt/.img) into the WD1772 (unit 0/1 = drive C/D). */
  loadPlusDDisk(image: DskImage, unit: number = 0): void {
    this.mgtPlusD.fdc.insertDisk(image, unit);
  }

  /** Insert a Beta Disk image (.trd/.scl/.hfe) into the WD1793 (unit 0/1). */
  loadBetaDiskDisk(image: DskImage, unit: number = 0): void {
    this.betaDisk.fdc.insertDisk(image, unit);
  }

  /** Get the 48K ROM font (768 bytes) regardless of current paging. */
  private get romFont(): Uint8Array {
    const pages = this.memory.romPages;
    const basicRom = pages.length === 4 ? pages[3] : pages[1];
    return basicRom.subarray(0x3D00, 0x3D00 + 768);
  }

  ocrScreen(extraFonts?: FontSource[], grid: SpectrumOcrGrid = '32x24'): string {
    return this.screenText.ocr(
      this.textScreen, this.memory.snapshot(), this.allMemBanks(),
      this.romFont, OCR_GRIDS[this.ocrGridFor(grid)], extraFonts,
    );
  }

  ocrScreenStyled(
    extraFonts?: FontSource[],
    grid: SpectrumOcrGrid | 'auto' = 'auto',
  ): OcrResult {
    const screen = this.textScreen;
    const hires = this.ula.isHiRes;
    // Synchronous OCR only reads CHARS from the CPU view. The overlay copies
    // the font bytes it needs, so there is no need to snapshot all 64K.
    const ink = hires ? this.ula.hiResInk + 8 : undefined;
    const inputs = [screen, this.memory.flat, this.allMemBanks(), this.romFont,
      this.ula.palette, this.ula.flashState] as const;
    if (grid === 'auto') {
      const bank = (this.memory.port7FFD & 0x08) ? 7 : 5;
      return this.screenText.ocrOverlay(...inputs, `bank ${bank}`, extraFonts, ink);
    }
    return this.screenText.ocrStyled(...inputs, this.ocrGridFor(grid), extraFonts, ink);
  }

  /** All RAM banks + ROM pages — handed to OCR's heuristic font scan so it
   *  can find fonts that live in ROM (e.g. the +3 boot menu's editor font). */
  private allMemBanks(): readonly Uint8Array[] {
    const banks: Uint8Array[] = [];
    for (let i = 0; i < 8; i++) banks.push(this.memory.getRamBank(i));
    for (const rom of this.memory.romPages) banks.push(rom);
    return banks;
  }

  /** OCR entry point for the MCP server. Detects the cell grid automatically
   *  when `mode` is 'auto', then runs OCR with the chosen grid. The returned
   *  string is prefixed with the grid label (e.g. "[51x24]\n...") so callers
   *  can see which grid was used. */
  ocrScreenForMcp(mode: OcrGridName | 'auto' = 'auto'): string {
    const screenBankIdx = (this.memory.port7FFD & 0x08) ? 7 : 5;
    const screen = this.textScreen;
    // Spectrum callers only ever pass a Spectrum grid (or 'auto'); the wider
    // OcrGridName on the Machine interface also admits the CPC grids.
    const grid: SpectrumOcrGrid = mode === 'auto'
      ? detectGrid(screen, `bank ${screenBankIdx}`, this.ula.isHiRes ? HIRES_GRID_KEYS : undefined)
      : this.ocrGridFor(mode as SpectrumOcrGrid);
    const text = this.ocrScreen(undefined, grid);
    return `[${grid}]\n${text}`;
  }

  /** Resolve a Memory-pane ROM region id to a live 16K ROM-page view. The page
   *  regions are declared in the descriptor (`rom0`..`romN`). */
  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    if (value.startsWith('rom')) {
      const idx = parseInt(value.slice(3), 10);
      return idx < this.memory.romPages.length
        ? { data: this.memory.romPages[idx], baseAddr: 0 }
        : null;
    }
    return null;
  }

  /** Disassemble a single instruction at `pc` without a full memory snapshot. */
  disasmAt(pc: number): DisasmLine {
    return this.trace.disasmAt(pc);
  }

  startTrace(mode: 'full' | 'portio' | 'zxtl' = 'full'): void {
    this.trace.start(mode);
  }

  stopTrace(): string {
    return this.trace.stop();
  }
}
