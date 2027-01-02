/**
 * Machine — the common surface shared by every emulated computer.
 *
 * The machine-blind handle the shell, UI, and MCP hold. Everything chip-shaped
 * (CPU, PSG, FDC, tape deck, mixer) and everything CPU-family-shaped (register
 * layout, disassembly, tracing) lives OFF this interface: consumers reach
 * machine internals only through `services` (§3.3) and the per-family debug
 * provider (`services.debug`, backed by `debug/<family>/`).
 *
 * Deliberate exceptions kept on the interface:
 *  - `memory` — the 64KB address-space view is a fundamental machine property
 *    (a 6502 machine has one too), used pervasively by hosts and debug tools.
 *  - breakpoint/watchpoint storage — generic across CPU families, and the
 *    frame loop checks these fields on the hot path; they stay where BaseMachine
 *    declares them.
 */

import type { ChannelNotes } from '@/cores/channel-notes.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import type { EqualizerSettings } from '@/equalizer.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { ColourCarrier } from '@/display/look.ts';
import type { HardwareColors, Recolor } from '@/display/recolor.ts';
import type { BeamInfo, BeamLog, BeamPos } from '@/debug/beam-log.ts';
import type { StopReason } from '@/debug/stop-reason.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import type { TapeBlock } from '@/media/tape/tap.ts';
import type { MachineModel } from '@/models.ts';
import type { OcrGridName, FontSource } from '@/ocr/ocr.ts';
import type { BasicListingLine, BasicVariable } from '@/basic/types.ts';

export type MachineKind = 'spectrum' | 'cpc' | 'einstein' | 'msx' | 'zx8x' | 'mtx' | 'lynx' | 'jupiter-ace' | 'sam-coupe' | 'pcw' | 'bbc' | 'electron' | 'acorn-system' | 'apple2' | 'apple1' | 'enterprise' | 'atari' | 'c64' | 'vic20' | 'c128' | 'atom' | 'oric' | 'plus4' | 'trs80' | 'vectrex' | 'coco' | 'dragon' | 'nc100' | 'pet' | 'atari2600' | 'apple3' | 'videopac' | 'osborne' | 'mz80' | 'colecovision' | 'ti99' | 'sg1000' | 'thomson';

/** Keyboard/ROM locale for international machine variants.
 *  'uk' = default (English, no locale-specific ROM/keyboard). */
export type MachineLocale = 'uk' | 'es' | 'fr' | 'it' | 'us';

/**
 * A Hardware-pane gate on a capability: the SettingsView key whose value says
 * whether the add-on is fitted, and (for a control that is a choice rather than
 * a switch) which of its values mean fitted. See
 * {@link MachineUiCapabilities.requires}.
 */
export type CapabilityGate =
  | string
  | {
      readonly setting: string;
      /** Values that count as fitted. Omit for a plain on/off setting. */
      readonly when?: readonly string[];
    };

/** Border-size selector shared by both machines: 0=none, 1=small, 2=normal. */
export type BorderMode = 0 | 1 | 2;

/** Trace flavours supported by the debug layer. */
export type MachineTraceMode = 'full' | 'portio' | 'zxtl';

/**
 * Minimal interface for reading from the Z80 paged address space.
 * Implemented by each machine's memory class; accepted by debug and display
 * tools. Lives on the SPI so no machine folder owns the common contract.
 */
export interface ByteReader {
  readByte(addr: number): number;
  readBlock(addr: number, len: number): Uint8Array;
}

/**
 * The common memory surface. Both `SpectrumMemory` and the CPC's memory expose
 * a live flat 64KB Z80 view plus the bulk accessors used by snapshots, the
 * debug tools, and MCP. Machine-specific paging state (port7FFD, ROM overlays)
 * stays on the concrete classes.
 */
export interface IMachineMemory extends ByteReader {
  readByte(addr: number): number;
  /** Read for inspection only (debugger, MCP): never disturbs read-sensitive
   *  hardware. Machines whose IO has read side effects provide it; the rest
   *  fall back to `readByte`. */
  peekByte?(addr: number): number;
  writeByte(addr: number, val: number): void;
  readBlock(addr: number, len: number): Uint8Array;
  /** Fresh 64KB copy of the current paged address space (debug/snapshot). */
  snapshot(): Uint8Array;
  /** A specific 16KB physical RAM bank as a live view. */
  getRamBank(n: number): Uint8Array;
  /** How many physical RAM banks `getRamBank` addresses.
   *
   *  Eight on a 128K Spectrum and four on an MSX.
   *  Declared because every implementation coerces an out-of-range index to
   *  *something* — hosts that let a user name a bank (the MCP memory tools)
   *  need to know the real count so they can refuse rather than silently dump
   *  the wrong bank. */
  readonly ramBankCount: number;
  reset(): void;
}

/** One separately viewable part of a machine's sound. */
export interface AudioChannel {
  /** Short and in capitals, as it is lettered on a display. */
  readonly name: string;
  /** A sound chip's own channel, rather than the speaker, a DAC or speech. */
  readonly chip: boolean;
}

/** The notes a machine's sound channels have played, frame by frame. */
export interface NoteHistory {
  /** The channels, in order. Empty where no sound chip can tell its notes. */
  readonly names: readonly string[];
  /** Frames taken down since these channels were first heard. */
  readonly frames: number;
  /** How many of them are still kept. */
  readonly length: number;
  /** The notes of `age` frames ago, 0 being the last one run. */
  at(age: number): ChannelNotes;
}

export interface Machine {
  readonly kind: MachineKind;
  readonly model: MachineModel;

  // ── Machine-blind fundamentals ───────────────────────────────────────
  memory: IMachineMemory;
  display: IScreenRenderer | null;
  /** Live AudioContext once audio is initialised (drive-sound synth attach). */
  readonly audioContext: AudioContext | null;
  /** The live node carrying the machine's own sound before the equalizer and
   *  volume control, for the UI to listen in on. Null until audio is initialised. */
  readonly audioOutput: AudioNode | null;
  /** The same sound after the equalizer; `audioOutput` itself until one is in use. */
  readonly audioMix: AudioNode | null;
  setEqualizer(settings: EqualizerSettings): void;
  /** Have `audioOutput` carry each sound channel separately on its second output
   *  (a chip's voices, the speaker, …) as well as the mix on its first. */
  splitAudioChannels(on: boolean): void;
  /** The channels that output carries once split, in order. Empty where the
   *  machine or browser cannot. The same array until they change, as when a
   *  sound cartridge goes in. */
  readonly audioChannels: readonly AudioChannel[];
  /** Whether a sound chip can tell what notes it is playing. False until sound
   *  has been made, and changes as sound hardware is fitted and removed. */
  readonly tellsNotes: boolean;
  /** Take down the notes the sound chip plays as each frame is run, or stop. */
  followNotes(on: boolean): void;
  /** What has been taken down; null while the notes are not followed. */
  readonly noteHistory: NoteHistory | null;

  /** RGBA frame buffer the machine renders into. */
  readonly pixels: Uint8Array;
  /** Current frame-buffer dimensions (the Spectrum's shrink with the border
   *  setting; fixed-geometry machines report their descriptor size). */
  readonly frameWidth: number;
  readonly frameHeight: number;

  /** Nominal T-states per video frame (for the debugger's register readout). */
  readonly tStatesPerFrame: number;
  /** Nominal CPU clock in Hz (drives the speed readout). */
  readonly cpuClockHz: number;
  /** The CPU's rated clock, where one t-state takes several of its cycles (15 on
   *  the 8048). The speed readout shows it instead of `cpuClockHz`. */
  readonly ratedClockHz?: number;
  /** Video frames per second (tells a 50 Hz PAL picture from a 60 Hz NTSC one). */
  readonly refreshHz: number;
  /** How the picture falls against the colour subcarrier, on a machine that
   *  makes both from one crystal. Absent where they drift, or it is not known. */
  readonly colourCarrier?: ColourCarrier;

  // ── Lifecycle / driver ───────────────────────────────────────────────
  start(): Promise<void>;
  stop(): void;
  destroy(): void;
  reset(): void;
  /** Initialise the audio pipeline without starting the frame loop (first user
   *  gesture unlocks the AudioContext). No-op once audio is running. */
  initAudio(): void;
  setBorderSize(mode: BorderMode): void;
  /** Show each frame blended with the one before it, as a CRT and the eye do
   *  for pictures that flip between two frames (the Display pane's Frame
   *  blend). What the machine draws, and the debug tools see, is unchanged. */
  setFrameBlend(on: boolean): void;
  /**
   * The colours the hardware can show, as they appear in `pixels` (ABGR words)
   * and in the order its software numbers them; 0 for a number that is never
   * drawn, and a list for one that can appear as several. A palette file with
   * as many colours replaces them one for one. Absent on a machine whose
   * palette is programmable.
   */
  readonly hardwareColors?: HardwareColors;
  /** Show the picture in the colours of a loaded palette, or null for the
   *  machine's own. As with frame blend, what the machine draws is unchanged. */
  setRecolor(recolor: Recolor | null): void;
  /** Show the picture held on screen in the colours the Color map setting now
   *  gives. Call it after `applySettings`: pixels are only made as a frame
   *  runs, and a paused machine runs none. Returns whether they changed. */
  refreshColors(): boolean;
  /** Told whether the monitor chosen is a flat panel rather than a tube. Only a
   *  machine whose colours are those of its own screen has any use for it.
   *  Returns whether its colours changed; `refreshColors` then shows them. */
  setFlatPanel?(on: boolean): boolean;
  /** Run one frame (headless / test harness). */
  tick(): void;
  /** Run up to maxFrames, stopping early on a breakpoint/watchpoint hit. */
  runUntil(maxFrames: number): number;
  /** Requested wall-clock speed. `null` means run without a fixed limit. */
  speedMultiplier: number | null;
  setSpeedMultiplier(multiplier: number | null): void;
  /** Legacy max-speed flag retained for tape/debug integrations. */
  turbo: boolean;

  // ── Debug hooks (generic across CPU families; storage on BaseMachine) ─
  breakpoints: Set<number>;
  breakpointHit: number;
  portWatchpoints: Set<number>;
  portWatchHit: { port: number; value: number; dir: 'in' | 'out' } | null;
  memWatchpoints: {
    start: number; end: number; mode: 'read' | 'write' | 'rw';
    /** `'break'` (default) stops at the first access; `'log'` records every
     *  access in the beam log and carries on. */
    action?: 'break' | 'log';
    /** A log watchpoint records only accesses of these values. */
    values?: number[];
  }[];
  memWatchHit: { addr: number; value: number; dir: 'read' | 'write' } | null;
  /** Ports in `portWatchpoints` that log to the beam log instead of stopping. */
  portLogPorts: Set<number>;
  onTrap: ((pc: number, resume?: boolean) => boolean) | null;
  /** Why the last run stopped (null if it ran to its end). */
  stopReason: StopReason | null;
  /** The beam-stamped debug event ring; null until a debugger arms it. */
  beamLog: BeamLog | null;
  /** The index of the frame in progress (frames completed since reset). Only a
   *  machine that implements `beam()` keeps it honest. */
  readonly frameNumber: number;
  /** Where the beam is: the frame in progress and the cycles since it started
   *  (`t`). Null when the machine has no raster to report. */
  beam(): BeamPos | null;
  /** The raster geometry `beam().t` is measured in, or null. */
  beamInfo(): BeamInfo | null;
  /** Log interrupt entries and ends in the beam log (off by default). A
   *  machine that cannot report them ignores it ({@link supportsInterruptLog}). */
  interruptLogging: boolean;
  /** Whether {@link interruptLogging} does anything on this machine. */
  supportsInterruptLog(): boolean;
  /** Stop at the first instruction boundary at or after this beam position;
   *  honoured only where {@link supportsBeamStops} is true. */
  beamTarget: { frame: number; t: number } | null;
  /** Whether the frame loop can stop mid-frame and resume (run-to-beam). */
  supportsBeamStops(): boolean;
  /** Execute exactly one instruction inside the frame loop, when the machine
   *  can (the debugger's step); absent, the debug service steps the CPU raw. */
  stepInstruction?(): void;
  onStatus: ((msg: string) => void) | null;
  onFrame: (() => void) | null;
  /** Fired when the machine changes its frame-buffer geometry at runtime (so
   *  `descriptor.screen` differs from before); the shell republishes it. */
  onScreenChange?: (() => void) | null;

  // ── SPI v2 ───────────────────────────────────────────────────────────
  /** Static metadata for this machine+model (also available construction-free
   *  via the registry's `descriptor(model)`). */
  readonly descriptor: MachineDescriptor;
  /** The service surface (§3.3) — the only way hosts reach machine internals. */
  readonly services: MachineServices;
  /** Attach the operator's panel (shell / MCP). */
  attachHost(host: MachineHost): void;
  /** Pull the settings this machine cares about from the generic store view. */
  applySettings(view: SettingsView): void;
  /** Configure fitted peripherals from settings (enable flags, write-protects —
   *  set synchronously) and return the peripheral-ROM loads the shell must
   *  fulfil BEFORE the system ROM is loaded and the machine is reset. */
  prepare?(view: SettingsView): AuxRomRequest[];
  /** Peripheral-ROM overlays applied AFTER reset, on machine build only (the CPC
   *  ParaDOS overlay needs the firmware ROM set already in place). */
  bootRoms?(view: SettingsView): AuxRomRequest[];
  /** Reload non-volatile state the machine keeps through the host
   *  (battery-backed RAM, a memory card). The shell awaits it after the host is
   *  attached and before the system ROM is installed and the machine reset, so
   *  the firmware starts on what the battery held. */
  restorePersisted?(): Promise<void>;
  /** Arm the software library's one-click auto-boot trap: fire the loader once
   *  the freshly-reset ROM reaches its menu/editor key-wait loop. The machine
   *  owns the trap address(es) for its own ROM family — or, for 'disk', its own
   *  equivalent of holding the boot key down. `typed` is what to type once it
   *  is up, for a disk that needs telling what to run. Machines without a
   *  ROM-loader auto-boot omit this (the shell keys off its presence). */
  armBootTrap?(kind: 'menu' | 'rom48k' | 'disk' | 'trdos' | 'plusd', typed?: string): void;
}

// ═══════════════════════════════════════════════════════════════════════════
// Machine SPI v2
//
// The interfaces below are the *service* surface each machine will implement in
// Phase 3: narrow management routines the UI, shell, and MCP bind to instead of
// narrowing to a concrete machine. During the transition the accessors on
// `Machine` are optional; Phase 7 makes them required and deletes the legacy
// chip-typed fields (cpu/ay/fdc/tape/mixer) and the as*() helpers above.
//
// Everything here must stay headless-safe: types + plain functions only, no
// solid-js, no DOM beyond what `IScreenRenderer` already implies for the shell.
// ═══════════════════════════════════════════════════════════════════════════

/** CPU families the debug layer can host. Extended when a new family arrives
 *  (the first 6502 machine adds 'm6502' panels/disassembler — §3.7). */
export type CpuFamily = 'z80' | 'm6502' | 'm6809' | 'mcs48' | 'tms9900';

/**
 * Static, construction-free metadata for one model of one machine. Everything
 * the shell needs *before* (or without) building the machine: which family it
 * is, how big its frame buffer is, how to letterbox it.
 */
export interface MachineDescriptor {
  readonly kind: MachineKind;
  readonly model: MachineModel;
  readonly locale: MachineLocale;
  readonly cpuFamily: CpuFamily;
  /** Full-border frame-buffer geometry the display is created with, plus the
   *  active (non-border) area's size and its offset within the buffer at the
   *  Normal border setting. The generic transcribe overlay (Screen.tsx) derives
   *  its position/scale from these instead of branching on machine family; the
   *  border-size crop is applied uniformly. The live machine may render less
   *  (border-size setting); that stays machine-owned. */
  readonly screen: {
    readonly width: number;
    readonly height: number;
    readonly pixelAspectX: number;
    /** Optional Display control for the current video hardware. */
    readonly aspectChoice?: DisplayChoice;
    /** Buffer lines per displayed line at scale 1 (default 1); see
     *  `IScreenRenderer.setOversample`. */
    readonly oversample?: number;
    /** The blocks of pixels that share two colours, on a machine that colours
     *  its picture that way. They line up with the buffer's top left at every
     *  border size. */
    readonly colorBlock?: readonly [width: number, height: number];
    /** Active display area (the 256×192 Spectrum window, 640×200 CPC, …). */
    readonly activeWidth: number;
    readonly activeHeight: number;
    /** Offset of the active area within the full-border buffer. */
    readonly borderLeft: number;
    readonly borderTop: number;
  };
  /** Static, per-model UI capabilities the generic panes bind to instead of
   *  branching on machine kind/model. Pure data — see MachineUiCapabilities. */
  readonly ui: MachineUiCapabilities;
}

/** A ROM/region entry offered by the Memory pane's region picker. */
export interface MemoryRegionInfo {
  /** Extra RAM on a fitted peripheral is editable without the ROM override. */
  readonly ram?: boolean;
  readonly needs?: CapabilityGate;
  /** Opaque region id passed back to `Machine.resolveMemoryRegion`. */
  readonly value: string;
  /** Human label shown in the picker. */
  readonly label: string;
}

/** A single address-range row in the memory-layout pane. */
export interface MemoryMapSlot {
  /** Address range, e.g. '0000-3FFF'. */
  readonly range: string;
  /** What the CPU reads from this range, e.g. 'RAM Bank 5', 'OS ROM'. */
  readonly read: string;
  /** What the CPU writes land in, when it differs from `read` (ROM-over-RAM
   *  machines like the CPC). Omitted when read === write. */
  readonly write?: string;
  /** Decorative markers: 'screen' (display fetches here), 'active' (the
   *  currently-paged ROM page). */
  readonly flags?: readonly MemoryMapFlag[];
}

/** A named paging register or status line shown in the layout footer. */
export interface MemoryMapReg {
  /** Register name, e.g. '7FFD', 'Lock'. */
  readonly name: string;
  /** Formatted value, e.g. '1F', 'Y'. */
  readonly value: string;
}

/** The structured memory-layout snapshot the generic BanksPane renders. */
export interface MemoryMapSnapshot {
  /** Optional column headers above read/write (CPC's 'CPU read'/'CPU write').
   *  Omitted for single-source machines. */
  readonly columns?: readonly string[];
  /** Address-range rows, ordered high→low. */
  readonly slots: readonly MemoryMapSlot[];
  /** Paging registers / status lines (footer). */
  readonly registers: readonly MemoryMapReg[];
}

/** Marker flags for a {@link MemoryMapSlot}. */
export type MemoryMapFlag = 'screen' | 'active';

/** Identifiers for the status-bar activity LEDs. The runtime catalog (labels,
 *  tips, signals) lives in `ui/components/status-leds.ts`; only the id union is
 *  declared here so machine descriptors stay headless-safe. A machine lists the
 *  ids it exposes via `MachineUiCapabilities.statusLeds`. */
export const STATUS_LED_IDS = [
  'kbd', 'kemp', 'mouse', 'ear', 'load', 'dsk', 'rzx', 'columns', 'text', 'rainbow', 'beep', 'chip',
] as const;

export type StatusLedId = typeof STATUS_LED_IDS[number];

/**
 * Per-model UI capability flags, declared by each machine's descriptor. The
 * generic panes read these (reactively, keyed off the current model) instead of
 * calling `isCpcModel(...)` / `is128kClass(...)` etc. This keeps the UI machine-
 * blind: a new machine declares its capabilities and the existing panes adapt.
 *
 * Everything here is presentation-facing but *machine-owned*: the machine knows
 * which of its features the UI should surface. Pure data (headless-safe).
 */
/** One option in a machine-defined Display control. */
export interface DisplayOption {
  readonly value: string;
  readonly label: string;
  /** Tooltip saying what the choice models. */
  readonly title?: string;
}

/**
 * A Display drop-down, such as the colour map or pixel aspect. The machine
 * declares the persisted setting and the choices available on this hardware.
 *
 * `options` may be a function where a machine computes its choices (the Atari's
 * region-dependent set); a machine with a fixed set lists it directly.
 */
export interface DisplayChoice {
  /** The persisted setting key holding the chosen `value` (e.g. `color-map`). */
  readonly setting: string;
  /** The choices, in display order; the first is the default. */
  readonly options: readonly DisplayOption[] | (() => readonly DisplayOption[]);
}

/** A Sound-pane PSG-shaping control — see `MachineUiCapabilities.psgControls`. */
/** One hardware sound device of a machine, as `MachineUiCapabilities.soundDevices` lists it. */
export interface SoundDeviceInfo {
  /** Stable id for the device (`beeper`, `psg`, `specdrum`, …). */
  readonly id: string;
  /** Slider label. */
  readonly label: string;
  /** The 0-`maxVolume` percent setting key holding this device's volume. Several
   *  machines share a key for the same kind of device (`beeper-volume`). */
  readonly volumeSetting: string;
  /** Boolean setting that must be on for the device to be present (a user-fitted
   *  peripheral). Omitted for devices the machine always has. */
  readonly enabledSetting?: string;
  /** Slider ceiling in percent (default 100). Above 100 lets a line-level device
   *  (a DAC) be pushed past the speaker. */
  readonly maxVolume?: number;
}

export type PsgControl = 'stereo' | 'sn-stereo' | 'filter' | 'sid-model';

/** The heading a Peripherals-pane entry is listed under. */
export type PeripheralCategory =
  | 'storage' | 'memory' | 'video' | 'sound' | 'input' | 'printer' | 'comms' | 'expansion' | 'utility';

/**
 * How fitting or removing a peripheral takes effect:
 *
 * - `live`    — the machine picks the setting up from the settings pump
 *               (`applySettings`) and fits or removes the device at once.
 * - `rebuild` — the machine is built again with the new fit, as if powered off
 *               to plug it in (`prepare()` loads any ROM it needs). Mounted
 *               disks carry across.
 *
 * Anything else (a live ROM load then a reset, say) is the machine's own
 * applier, contributed through its `ui/` peripherals module.
 */
export type PeripheralFit = 'live' | 'rebuild';

/** One choice of a peripheral that is chosen from a list rather than switched. */
export interface PeripheralChoice {
  readonly value: string;
  readonly label: string;
  readonly title?: string;
}

/**
 * One add-on a machine can be fitted with — an interface, expansion card, RAM
 * pack or other device that was sold separately — as
 * `MachineUiCapabilities.peripherals` lists it. The Peripherals pane draws one
 * row per entry and fits it through `setting`; the machine reads the same
 * setting when it is built or in `applySettings`. Board facts that were never
 * an add-on (a board issue, a CRTC type, on-board RAM) stay in the Hardware pane.
 */
export interface PeripheralInfo {
  /** Stable id, unique within the machine (`multiface`, `plusd`, `disk2`, …). */
  readonly id: string;
  /** The device's name, as the pane shows it. */
  readonly label: string;
  /** What the device is and does (the row's tooltip). */
  readonly title: string;
  readonly category: PeripheralCategory;
  /** The setting that fits it: a boolean (on = fitted) for a switch, or a
   *  string holding one of `choices`. */
  readonly setting: string;
  /** For a device chosen from a list (a RAM pack size, a disc system). Omit
   *  for an on/off device. */
  readonly choices?: readonly PeripheralChoice[];
  readonly fit: PeripheralFit;
  /** Ids of peripherals that cannot be fitted alongside this one (they claim
   *  the same ports or memory); fitting this one removes them. */
  readonly excludes?: readonly string[];
  /** A peripheral this one plugs into or works through: the row is shown only
   *  while that is fitted (the Electron's DFS ROM on the Plus 3). */
  readonly needs?: CapabilityGate;
  /** `AuxRomRequest.failId` of the ROM it needs; while that ROM has failed to
   *  load the row is disabled and shows the reason. */
  readonly romFailId?: string;
}

/** One mouse interface a machine offers — see `MachineUiCapabilities.mouseTypes`.
 *  `id` is the mode string passed back through `InputService.mice`. */
export interface MouseTypeInfo {
  readonly id: string;
  readonly label: string;
}

/** One light gun or light pen a machine can take — see
 *  `MachineUiCapabilities.lightSensorTypes`. */
export interface LightSensorTypeInfo {
  /** The `light-sensor` setting value that plugs it in. */
  readonly id: string;
  /** A gun keeps its aim while a finger lifts, as the shot is still being taken;
   *  a pen leaves the screen with the finger. */
  readonly kind: 'gun' | 'pen';
  readonly label: string;
  /** Which one and which socket it is (part of the tooltip). */
  readonly title: string;
  /** How to use it, shown after `title`. */
  readonly hint: string;
}

/** One joystick interface a machine offers — see
 *  `MachineUiCapabilities.joystickTypes`. */
export interface JoystickTypeInfo {
  readonly id: string;
  readonly label: string;
  /** The machine picks for each player, by the software. Both players have this
   *  one until they choose another. */
  readonly auto?: true;
}

/**
 * One entry in the Load/Save pane's Save menu. A machine lists exactly the
 * artifacts it can write and the pane renders the list verbatim, so a machine
 * that cannot produce a `.z80`/`.scr`/`.bin` simply does not name one.
 *
 * Snapshot entries are the exception: they are not named here. A machine's
 * SnapshotService reports them through `formats()`, and the pane lists every
 * saveable format itself — so adding a snapshot format is a change to the
 * machine's service, not to a shared menu or a UI table. This union covers only
 * the exports that are not snapshots.
 */
export type SaveMenuItem =
  /** Whatever the machine has written to its cassette port, in the format its
   *  own tape loader accepts back (.tap on the Ace and Lynx, .cas on the MSX
   *  and Atari, .uef on the BBC/Electron, .tzx on the Spectrum, .cdt on the
   *  CPC, .wav on the Apple I/II, .mtx on the MTX, .p/.o on the ZX81/ZX80).
   *  The menu labels it "Saved tape"; the id predates the other formats. */
  | 'tape-tap'
  | 'screenshot-png'
  | 'screen-scr'
  /** The multicolour screen (`.mlt`): offered where the hardware can show an attribute per 8x1 line. */
  | 'screen-mlt'
  | 'ram-bin'
  /** What the machine has sent its built-in printer, as text (`printerExport`). */
  | 'printer-txt';

export interface MachineUiCapabilities {
  /** Pane ids removed from the sidebar entirely for this machine. */
  readonly hiddenPanes: readonly string[];
  /** Memory-layout ("banks") pane applies to this model. */
  readonly memoryLayout: boolean;
  /** Execution-trace debugger control is available. */
  readonly trace: boolean;
  /** The trace modes offered, when not all three ('zxtl' is a Z80 register
   *  layout, so a 6502 machine lists 'full' and 'portio'). */
  readonly traceModes?: readonly MachineTraceMode[];
  /**
   * The Color-map drop-down, where the machine offers a colour choice: the
   * persisted setting key and the options, in display order (the first is the
   * default). The pane draws it generically — no machine-kind branch — reading
   * the current value through the shell's SettingsView and writing with
   * `persistSetting`, so a new palette family is this declaration alone.
   *
   * Absent (the mono machines omit it) the pane hides the control; declared,
   * the capability test holds it to a setting the view can actually read.
   */
  readonly colorMapChoice?: DisplayChoice;
  /**
   * Which Accuracy drop-down the Display pane offers, or false for none.
   *
   * 'scanline' is the Spectrum's per-t-state / per-line / per-cell renderer;
   * 'raster' is a machine that can draw per CPU cycle, per scanline or once
   * per frame (the BBC Micro and the Apple II), where the first two show what
   * a program changes mid-frame (split modes, palette changes) and the last is
   * the fastest; 'contention' is for a machine that always draws a whole line
   * at a time and whose only accuracy step is whether memory slots are
   * charged; 'snow' is for a machine whose CPU wins video RAM outright, so
   * an access while the beam draws blanks a cell (the TRS-80 Model I), and
   * whose only step is whether that shows. All write the same
   * `scanline-accuracy` setting, so the control is one control.
   */
  readonly accuracy: false | 'scanline' | 'raster' | 'contention' | 'snow';
  /** What this machine's software uses the Display pane's Frame blend for,
   *  added to its tooltip ("GigaScreen pictures and demos"). Every machine
   *  offers the option; this only names the trick. */
  readonly frameBlendHint?: string;
  /** Built-in floppy drives (A:/B:) are fitted. */
  readonly builtinDisk: boolean;
  /**
   * Hardware-pane settings (SettingsView keys) a capability depends on, for
   * peripherals fitted by the user: the capability only applies while its
   * setting says the hardware is fitted. The machine still declares the
   * capability statically (descriptors are pure functions of the model); the
   * generic panes consult the setting so they show nothing for hardware that
   * isn't fitted, and never need to know which machine they are showing.
   *
   * A key is a boolean setting (on = fitted), or an object naming the values
   * that mean "fitted" where the control is a choice rather than a switch: the
   * BBC's disc interface is `'none' | 'acorn' | '1770'`, so `'acorn'` and
   * `'1770'` both count. A switch that takes hardware away names `'false'`: the
   * SF-7000 occupies the SC-3000's cartridge slot. A key the view does not know,
   * or a value outside the list, means fitted — a gate that cannot be read must
   * not hide hardware.
   */
  readonly requires?: {
    readonly builtinDisk?: CapabilityGate;
    readonly cartridge?: CapabilityGate;
    /** The joystick ports belong to an add-on (the Electron's Plus 1). */
    readonly joystick?: CapabilityGate;
  };
  /** The built-in drives can run on realistic mechanical timing (seek, settle,
   *  rotation, 32 µs bytes) instead of finishing every command at once. Off by
   *  default; the Drives pane offers the switch, and `DiskService.setRealTiming`
   *  applies it. */
  readonly diskTiming?: boolean;
  /** Built-in drives fitted, A: onward — defaults to 2 when `builtinDisk`.
   *  The Lynx's FD1793 addresses four. Peripheral drives are not counted. */
  readonly builtinDrives?: number;
  /** How many of them the machine was sold with, fitted until the user picks a
   *  count — defaults to all of `builtinDrives`. */
  readonly defaultBuiltinDrives?: number;
  /** A slot for RAM cards that the machine uses as a drive. The Drives pane shows
   *  it after any floppies, and `DiskService` has it as drive `card`. The machine
   *  keeps the card's contents itself (`MachineHost.persistMedia`). */
  readonly cardDrive?: {
    readonly label: string;
    readonly extensions: readonly string[];
    /** Sizes a new card can have, in bytes. */
    readonly sizes: readonly number[];
  };
  /** A native blank image to mount through the ordinary media path. */
  readonly blankDisk?: { readonly label: string; readonly name: string; create(): Uint8Array };
  /** Labels of the built-in drives in order, where they are not A:, B:, C:,
   *  D: (the Atari's D1: to D4:). */
  readonly builtinDriveLabels?: readonly string[];
  /** Brief loading tips for inserted or restored built-in disks, in drive order. */
  readonly builtinDriveHints?: readonly string[];
  /** Models a built-in drive can be set to, offered in each drive's Model
   *  sub-menu. A machine that lists these also adds and removes drives one at
   *  a time (the drive list, not a separate count, says how many are fitted),
   *  and implements the `DiskService` hooks for it. `firstDrives` limits a model
   *  to that many drives from the first (a 1551 can only be device 8 or 9). */
  readonly driveModels?: readonly {
    readonly value: string; readonly label: string; readonly title?: string; readonly firstDrives?: number;
  }[];
  /** The drive list when the user has not set one up, one model per drive. */
  readonly defaultDriveModels?: readonly string[];
  /** Joystick pane applies. */
  readonly joystick: boolean;
  /** Joystick presents a single fixed interface (no type selector). */
  readonly fixedJoystick: boolean;
  /** Fire buttons on the machine's joystick. Defaults to 2 for a fixed
   *  interface (the CPC, MSX and MTX sticks) and 1 otherwise; the Atari's
   *  fixed ports take one-button CX40s and the Vectrex's controllers have 4.
   *  They arrive as the joystick directions `fire`, `fire2`, `fire3` and
   *  `fire4`; read it through `joystickFireButtonCount`. */
  readonly joystickFireButtons?: 1 | 2 | 4;
  /** What the Joysticks pane writes on the fire buttons, in the order
   *  `fire`, `fire2`, …; omitted, they read F1, F2, … */
  readonly joystickButtonLabels?: readonly string[];
  /** The joystick interfaces the type selector offers when the joystick is
   *  not fixed, in order; the ids are the `joy-p1`/`joy-p2` setting values the
   *  machine reads and the `mode` its `JoystickInput` receives. Omitted, the
   *  selector offers the Spectrum's interfaces (Kempston, Cursor, Sinclair). */
  readonly joystickTypes?: readonly JoystickTypeInfo[];
  /** Joysticks the machine can take — defaults to 2. With 1 the pane shows
   *  only player 1. */
  readonly joystickPlayers?: 1 | 2;
  /**
   * Mouse interfaces this machine can drive, in the order the Mouse pane
   * offers them; empty means no mouse pane.
   *
   * The ids are the same strings the machine's `InputService.mice` switches
   * on, so declaring one it cannot drive gives a capture button that does
   * nothing — this list and that switch are two halves of one contract.
   */
  readonly mouseTypes: readonly MouseTypeInfo[];
  /** Light guns and pens the machine can take, listed as one row of the
   *  Peripherals pane. Omitted or empty means none, and no row. The machine reads the one
   *  plugged in from the `light-sensor` setting, and its
   *  `InputService.lightSensor` takes the aim. */
  readonly lightSensorTypes?: readonly LightSensorTypeInfo[];
  /** Cartridge slot present (MSX slot / ZX Interface 2). */
  readonly cartridge: boolean;
  /** Label for the system-ROM slot in the ROM pane. */
  readonly systemRomLabel: string;
  /** Whether to show the system-ROM slot at all. Defaults to true. False on
   *  machines where the cartridge IS the boot source (the Plus range), so the
   *  ROM pane doesn't show two competing "Cartridge" entries — the cartridge
   *  slot is the only path to load firmware. */
  readonly systemRomSlot?: boolean;
  /** Independently-overridable 16K system ROM pages (0 = single image). */
  readonly romPages: 0 | 2 | 4;
  /** 1-bit beeper present (the BEEP activity LED). */
  readonly beeper: boolean;
  /** Name of the machine's sound chip (`AY-3-8912`, `SN76489`, …) — the label
   *  of the status-bar sound LED. Omitted where the machine has only a beeper;
   *  such a machine must not list the 'chip' LED. */
  readonly soundChip?: string;
  /**
   * Every hardware sound device this machine can have — the speaker/beeper, the
   * PSG, a fitted DAC or speech board — in the order the Sound pane lists them.
   * The pane draws one volume slider per *present* device (see
   * `presentSoundDevices`) once there are two or more, and the machine reads the
   * same list in `applySettings` through `soundDeviceGains` to set its mixer.
   * A machine with a single device lists it (or nothing) and gets no slider.
   * Declare a device here and it gets its slider and persistence for free.
   */
  readonly soundDevices?: readonly SoundDeviceInfo[];
  /**
   * The add-ons this model can be fitted with, in the order the Peripherals
   * pane lists them (it groups them by category). The pane is hidden for a
   * model that lists none. See {@link PeripheralInfo}.
   */
  readonly peripherals?: readonly PeripheralInfo[];
  /**
   * Which of the Sound pane's PSG-shaping controls apply to this machine.
   *
   * They are all AY-3-891x concepts and none of them is universal:
   *
   *   'stereo'   — the ACB/ABC channel layout. It exists because the AY's
   *                three channels are MONO, so an emulator has to choose how
   *                to pan them. A chip that is natively stereo has nothing to
   *                pan: a stereo-native chip gives each channel its own
   *                left and right amplitude, so the program decides the image.
   *   'filter'   — the ultrasonic anti-alias strategy, which the MTX's
   *                SN76489 shares even though it is not an AY.
   *
   * A machine with no PSG at all (ZX80/81) lists none of them.
   */
  readonly psgControls: readonly PsgControl[];
  /** Status-bar activity LEDs this machine exposes. Each machine lists only the
   *  indicators its hardware actually has *and* its frame probe drives, so the
   *  status bar can never show an LED for absent hardware (e.g. no AY/DISK on a
   *  ZX80/81). Rendered from the STATUS_LEDS catalog in `status-leds.ts`. */
  readonly statusLeds: readonly StatusLedId[];
  /** Keyboard read path, for the KEY LED tip. */
  readonly keyboardBus: 'ula' | 'ppi' | 'matrix';
  /**
   * The keyboard maps a host keystroke by the character it produces
   * (`HostKeyEvent.key`), not by the key's physical position: `"` is the key
   * the machine's caps print it on, whatever a PC would put there.
   *
   * Hosts that type text (the MCP `type` tool, paste) then send a literal
   * character — `{ code: '', key: ch }` — and let the machine press its own
   * keys (with SHIFT, or CTRL for the Acorn cursor-key symbols). A machine
   * that maps by position instead (`keyboardBus` alone says nothing about
   * this) lists nothing here, and the host sends physical chords.
   */
  readonly typedCharacters?: boolean;
  /** Tape transport: 'deck' (pulse-level block list) or 'instant' (logical image).
   *  Omitted when the model has no cassette hardware (e.g. the GX4000 console). */
  readonly tape?: 'deck' | 'instant';
  /** The machine traps its ROM's tape-load routine (the "Fast ROM loading"
   *  toggle does something). Omitted when there is no trap — the Tape pane
   *  then hides the toggle instead of offering a dead control. */
  readonly fastRomLoading?: boolean;
  /** The machine can jump over a loader's waits for the next edge while turbo
   *  runs the tape (the "Edge loading" toggle). Omitted when it cannot. */
  readonly edgeLoading?: boolean;
  /** Loading-sound toggle applies (AY-audible tape loading). */
  readonly tapeSound: boolean;
  /** Extensions the tape loader accepts (Load picker). */
  readonly tapeExtensions: readonly string[];
  /** Save-menu entries in the Load/Save pane, in display order. Snapshot
   *  entries are not listed here: the pane adds one per saveable format its
   *  SnapshotService reports (see `SnapshotService.formats`). */
  readonly saveMenu: readonly SaveMenuItem[];
  /** How .zip archives are handled by the Load path: offer every entry
   *  ('all'), only entries matching accepts() ('media'), or reject ('none'). */
  readonly zipPolicy: 'all' | 'media' | 'none';
  /** Persist mounted disks/snapshots across reloads (tapes always persist). */
  readonly persistMedia: boolean;
  /** Machine offers a hidden default boot-disk profile. */
  readonly bootDisk: boolean;
  /** Machine hidden-mounts a default firmware cartridge when its cartridge slot
   *  is empty (CPC Plus / GX4000 → plus-system.cpr). */
  readonly bootCartridge?: boolean;
  /** Software-library button applies. */
  readonly library: boolean;
  /** ROM regions the Memory pane's region picker offers (besides mapped/banks). */
  readonly memoryRegions: readonly MemoryRegionInfo[];
  /** ASCII glyph table the Memory pane renders with. */
  readonly charset: 'spectrum' | 'cpc' | 'bbc' | 'apple2';
  /** Hardware is memory-mapped, so a write through the Memory pane's Mapped view
   *  can reach a device register and have side effects (BBC/Electron SHEILA, the
   *  Apple II soft switches). The pane warns when this is set. */
  readonly memoryMappedIo?: boolean;
}

/**
 * The operator's panel — how a machine reaches *out* (status line, "this media
 * needs a different model", persistence). Provided by the shell (or MCP) via
 * `attachHost`; a machine must function with no host attached.
 */
export interface MachineHost {
  setStatus(msg: string): void;
  /** Ask to be rebuilt as `model` (e.g. a 128K-only snapshot on a 48K, a CPC
   *  .sna for a different CPC). Resolves false if the host declines. The
   *  current machine instance is destroyed on success — treat as terminal. */
  requestModel(model: MachineModel, reason: string): Promise<boolean>;
  /** Persist (data) or clear (null) a piece of non-volatile state — mounted
   *  media, battery-backed RAM — under a machine-chosen key, so a reload can
   *  restore it with {@link restoreMedia}. The key is the machine's own; the
   *  shell never interprets it. Headless hosts may ignore it. */
  persistMedia(kind: string, data: Uint8Array | null, name: string): void;
  /** Record a boolean hardware option the machine itself changed (a snapshot
   *  that carries the board revision), so the panes and the next session agree
   *  with the running machine. Absent headless. */
  setFlagSetting?(key: string, on: boolean): void;
  /** The same for a setting with a text value (the RAM expansion a program
   *  needs, chosen before the machine is rebuilt for it). Absent headless. */
  setTextSetting?(key: string, value: string): void;
  /** Reflect a snapshot's fitted drive count in the host's per-family
   *  drive menu. The machine has already installed the controllers. */
  setDriveCount?(count: number): void;
  /** Read back what {@link persistMedia} stored under `kind`, or null. Absent
   *  on a host that does not persist (a machine then starts with nothing). */
  restoreMedia?(kind: string): Promise<{ data: Uint8Array; name: string } | null>;
  /** The operator's EPROM box: persistence + rebuild ops backing RomService.
   *  Provided by the shell (rom-manager + model switch); absent headless. */
  roms?: RomHostOps;
}

/** Host-side backing for a machine's RomService: the machine owns slot layout
 *  and splice rules; the host owns override storage and the rebuild. Pages are
 *  16K indices for multi-page models; the full-image ops cover the whole ROM. */
export interface RomHostOps {
  persistFull(data: Uint8Array, label: string): Promise<void>;
  clearFull(): Promise<void>;
  persistPage(page: number, data: Uint8Array, label: string): Promise<void>;
  clearPage(page: number): Promise<void>;
  /** Cached override metadata (null = default in use). */
  cached(): { label: string; size: number; isCustom: boolean } | null;
  cachedPage(page: number): { label: string; size: number } | null;
  /** Sideways/aux ROM socket overrides (the BBC's sixteen banks). */
  persistSideways(index: number, data: Uint8Array, label: string): Promise<void>;
  clearSideways(index: number): Promise<void>;
  /** Rebuild the machine so the new ROM takes effect. Destroys this machine. */
  rebuild(): Promise<void>;
}

/** Read-only view over the generic key/value settings store. The shell snapshots
 *  the store into this and pushes it via `applySettings`; machines never import
 *  the reactive settings module. */
export interface SettingsView {
  get<T>(key: string, fallback: T): T;
}

/**
 * A peripheral-ROM load a machine wants performed. The machine owns everything
 * peripheral-specific (which cache key, which ROM source, the human status text,
 * and how the bytes are wired into its chip); the shell owns the generic
 * fetch/IndexedDB-cache/status/failure-signal mechanics. This is how the shell's
 * old per-machine peripheral-ROM cascade dissolves: the machine's `prepare()` /
 * `bootRoms()` hooks return these, and the shell fulfils them uniformly.
 */
export interface AuxRomRequest {
  /** Exact chip image size for peripherals that require a fixed-size ROM. */
  readonly expectedBytes?: number;
  /** IndexedDB cache key. */
  readonly cacheKey: string;
  /** Bare filename or explicit path/URL fetched on a cache miss. */
  readonly source: string;
  /** Status shown before a network fetch (cache miss only). */
  readonly fetchingMsg: string;
  /** Status shown once the ROM is wired in. */
  loadedMsg(bytes: number): string;
  /** Status + failure-signal text on load failure. */
  readonly failMsg: string;
  /** Which peripheral-ROM-failure signal the shell sets/clears (e.g. 'vtx5000',
   *  'multiface', 'plusd', 'betadisk', 'interface1', 'parados'). */
  readonly failId: string;
  /** Wire the fetched bytes into the peripheral's chip. */
  apply(data: Uint8Array): void;
  /** Await the load before continuing (ROM must be present before reset), or
   *  fire-and-forget (Multiface - paged only on the button press). */
  readonly awaitLoad: boolean;
  /** A failure is not fatal: the machine still builds without this ROM (an
   *  optional firmware such as the 13-sector Disk ][ boot PROM). */
  readonly optional?: boolean;
}

// ── Media / device services ─────────────────────────────────────────────────

/** Identifies a mountable device inside a machine, e.g. 'tape', 'drive:0',
 *  'cartridge', 'snapshot', 'rom'. Machine-defined; opaque to the shell. */
export type MediaTargetId = string;

export interface MediaTypeDescriptor {
  /** Lower-case extension including the dot, e.g. '.tzx'. */
  readonly ext: string;
  /** Default device this extension routes to (informational for pickers). */
  readonly target: MediaTargetId;
}

export interface MountResult {
  readonly ok: boolean;
  /** Device the media actually landed in (when ok). */
  readonly target?: MediaTargetId;
  /** Allow Load and drop to reset and arm the disk boot keys for this mount. */
  readonly bootOnOpen?: boolean;
  /** The disk would boot, but from the machine's default cartridge, and the user's
   *  own is in the slot. Loaded with `swapCartridge`, the shell changes them over. */
  readonly bootsWithDefaultCartridge?: boolean;
  /** The disk starts only when the machine is next reset: there is no command
   *  to type and nothing has started it. The shell adds a tip saying so. */
  readonly startsOnReset?: boolean;
  /** Human status line ("Disk A: loaded: game.dsk" / error text). */
  readonly message: string;
  /** Set when the mount triggered a host.requestModel() rebuild (e.g. a 128K
   *  snapshot on a 48K): this machine is destroyed; the shell must re-dispatch
   *  the same file to the NEW machine's MediaService. */
  readonly replay?: boolean;
  /** Set when the mount replaced drive or tape contents of its own accord (an
   *  Atari snapshot carries its disks and cassette): the shell re-reads the
   *  drives and tape into the panes and persistence. */
  readonly mediaChanged?: boolean;
  /** Set when the mount power-cycled the machine to run what was loaded: the
   *  shell sets it going, also when it was paused. */
  readonly restarted?: boolean;
  /** What the cartridge slot now holds, when that is more or other than the file
   *  mounted (a TI-99/4A cartridge put together from several): the shell shows
   *  this name, and keeps these bytes to give back to `CartridgeSlot.insert`. */
  readonly cartridge?: { readonly data: Uint8Array; readonly name: string };
  /** Set when the mount took the user's cartridge out, so that it could not
   *  take the boot: the shell empties the slot in the pane and in persistence. */
  readonly cartridgeEjected?: boolean;
  /** Set with `ok: false` when the disk needs a different drive than the one it
   *  was meant for (a .d81 with only a 1541 fitted): the shell sets drive `index`
   *  to `model` (rebuilding the machine if that needs a ROM it has not fetched),
   *  then re-dispatches the file once. `message` is what to show if that fails. */
  readonly needsDriveModel?: { readonly index: number; readonly model: string };
  /** Set with `ok: true` when the file was a picture to look at, not media to
   *  load (a Spectrum GigaScreen image): nothing was mounted, and the shell
   *  shows it in the picture viewer. */
  readonly picture?: MountedPicture;
}

/** A still picture a mount decoded for the viewer: RGBA, one byte a channel. */
export interface MountedPicture {
  readonly rgba: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** Width of a pixel relative to its height (1 = square). */
  readonly pixelAspect?: number;
  /** Caption: the file name, and what it was read as. */
  readonly title: string;
}

/**
 * File routing for one machine. The shell handles machine-agnostic concerns
 * (zip unwrapping, multi-entry pickers, persistence, signal updates) and hands
 * everything else here; the machine owns ALL routing logic — which extension
 * goes to which device given its fitted peripherals. After a successful mount
 * the shell re-reads the device services (tape/disks/roms) to refresh state.
 */
export interface MediaService {
  /** Extensions currently loadable (varies with enabled peripherals). */
  accepts(): MediaTypeDescriptor[];
  mount(data: Uint8Array, filename: string, target?: MediaTargetId): Promise<MountResult>;
  /**
   * Take a whole .zip at once — every file in it, unfiltered. For software
   * that ships as several files which load one another by name (the
   * Enterprise's programs, served through its FILE: device), so picking one
   * entry would strand the rest. Resolve null to decline, and the shell
   * unwraps the archive the usual way. Omitted by machines that only ever
   * mount one file.
   */
  mountArchive?(files: readonly ArchiveFile[], archiveName: string): Promise<MountResult | null>;
  /** Whether a file is this machine's own system ROM, by its contents, so that
   *  the shell can load it into a machine that has none yet. For machines whose
   *  ROM the user supplies. */
  isSystemRom?(data: Uint8Array, filename: string): boolean;
}

/** One file out of an archive handed to `MediaService.mountArchive`. */
export interface ArchiveFile {
  readonly name: string;
  readonly data: Uint8Array;
}

export interface TapeBlockInfo {
  readonly index: number;
  readonly label: string;
  /** Format-specific kind tag ('header', 'data', 'turbo', …) for pane styling. */
  readonly kind: string;
  /** Optional second line for instant-cassette block listings. */
  readonly detail?: string;
  /** Optional file metadata used by the instant-cassette pane. */
  readonly name?: string;
  readonly type?: string;
  readonly size?: number;
}

/** Cross-rebuild tape transport state (see TapeService.stashState). Data-shaped
 *  rather than fully opaque so the shell can reflect a restore into the right
 *  signal family without asking the machine's kind. */
export interface TapeStashState {
  /** Pulse-deck machines: parsed blocks + transport position. */
  blocks?: TapeBlock[];
  position?: number;
  paused?: boolean;
  /** Instant-load cassette machines: the raw image bytes. */
  casData?: Uint8Array;
}

/** Cassette transport. Pulse-level decks and logical instant-load cassette
 *  formats share one surface so the tape pane and state stay machine-blind. */
export interface TapeService {
  readonly loaded: boolean;
  readonly name: string;
  readonly blocks: readonly TapeBlockInfo[];
  /** The pulse-deck block list backing the tape-pane signal ([] for instant
   *  cassettes, whose block view flows through the cas signals instead). */
  readonly rawBlocks: readonly TapeBlock[];
  readonly position: number;
  readonly playing: boolean;
  readonly paused: boolean;
  /** Seconds of tape that have passed the head since the start of the tape, at
   *  the speed it really plays at: what the tape counter is worked out from.
   *  Moving the tape by any means (seeking, a ROM trap) moves this with it. */
  readonly seconds: number;
  /** Parse + mount persisted tape bytes (positioned at start, paused, not
   *  playing) — the reload-restore path. False when the data isn't a tape
   *  this machine understands. Async: some formats (CSW) decompress. */
  mountBytes(data: Uint8Array, name: string): Promise<boolean>;
  /** Cross-rebuild transport state (deck blocks / cassette bytes) for the
   *  shell's per-kind tape stash. null = nothing mounted. */
  stashState(): TapeStashState | null;
  /** Re-mount a stashed transport state on a fresh machine of the same kind. */
  restoreStash(state: TapeStashState, name: string): void;
  play(): void;
  pause(): void;
  /** Clear pause WITHOUT restarting the current block (play() re-begins the
   *  block at `position`; resume() picks up mid-block exactly where pause
   *  left the pulse engine). */
  resume(): void;
  /** Full stop (motor off) — distinct from pause on a real deck, and from the
   *  Spectrum loader-detector's point of view (a user stop blocks auto-play). */
  stop(): void;
  rewind(): void;
  seek(block: number): void;
  eject(): void;
  /** Original file of a pulse deck carried by a portable snapshot. */
  mountedBytes?(): Uint8Array | null;
  /** Bytes the machine has written to its cassette port since the last reset,
   *  for the Save menu's 'tape-tap' entry, or null when it has saved nothing.
   *  Omitted by machines that do not record what they save. */
  recordedBytes?(): { data: Uint8Array; filename: string } | null;
}

export interface DriveDescriptor {
  /** Stable id within this machine ('a', 'plusd:0', …). */
  readonly id: string;
  /** Pane label ("A:", "+D drive 1", "Drive 0"). */
  readonly label: string;
  readonly loaded: boolean;
  readonly mediaName: string;
  /** Edits that must travel with this image when the board is rebuilt. */
  readonly dirty?: boolean;
  readonly writeProtected: boolean;
  readonly motorOn: boolean;
  /** Which side of a turned-over ("flippy") disk faces the head: 0 = A, 1 = B.
   *  Only machines with `DiskService.flipSide` report it. */
  readonly side?: number;
  /** Bytes the media holds, for media with no `image` to work it out from. */
  readonly capacity?: number;
}

/** Media a drive accepts: a parsed floppy image, or raw cartridge bytes for
 *  byte-stream devices (IF1 microdrives take .mdr images, not DskImages). */
export type DriveMedia = DskImage | Uint8Array;

/** Hidden default disk supplied by a machine's own service. The shell fetches
 * and caches the bytes, while the service owns the format decoder. */
export interface BootDiskRequest {
  readonly source: string;
  readonly cacheKey: string;
  parse(data: Uint8Array): DriveMedia;
}

/**
 * Where the built-in drives' time went under realistic timing. Every duration
 * is in CPU cycles (`clockHz` per second). A transfer command splits into
 * waiting for the disc to reach speed (`spinUp`), for the head to settle after
 * a seek (`settle`), for it to load (`headLoad`), for the sector to come round
 * (`rotation`), moving the data (`transfer`), and the two index pulses a
 * missing sector costs (`errorWait`); `seek` is stepping time and `cpuGap`
 * the CPU's own time between one result and the next command. `misses` are
 * sectors reached less than a quarter turn late, `missedBy` how late each was.
 */
export interface DiskTimingProfile {
  readonly clockHz: number;
  readonly commands: number;
  readonly sectors: number;
  readonly bytes: number;
  readonly steps: number;
  readonly fastSteps: number;
  readonly seek: number;
  readonly spinUp: number;
  readonly settle: number;
  readonly headLoad: number;
  readonly rotation: number;
  readonly transfer: number;
  readonly errorWait: number;
  readonly misses: number;
  readonly missedBy: readonly number[];
  readonly cpuGap: number;
  readonly gaps: number;
  readonly overruns: number;
  readonly notReady: number;
}

/** Every drive-bearing device the machine currently has fitted, flattened:
 *  the +3's internal uPD765A units and any enabled +D/Beta/IF1 drives appear
 *  side by side, distinguished only by their descriptors. */
export interface DiskService {
  /** Preferred blank image when a drive accepts several sector formats. */
  readonly blankDiskFormat?: 'vdk' | 'jvc';
  readonly drives: readonly DriveDescriptor[];
  /** Optional hidden disk mounted in the first drive when the profile is
   * enabled and no explicit user disk occupies it. */
  readonly bootDisk?: BootDiskRequest | null;
  /** Live enable switch for profiles whose hidden boot disk is optional. */
  setBootDiskEnabled?(on: boolean): void;
  insert(id: string, media: DriveMedia, name: string, dirty?: boolean): void;
  eject(id: string): void;
  /** Serialize the drive's current image for download (the name carries the
   *  format-appropriate extension), or null if the drive is empty. */
  save(id: string): { data: Uint8Array; name: string } | null;
  setWriteProtect(id: string, on: boolean): void;
  /** Live parsed image in a drive (drive-pane info signals), or null. */
  image?(id: string): DskImage | null;
  /** Force the drive-ready line on regardless of media (uPD765A drives). */
  setForceReady?(id: string, on: boolean): void;
  /** Run the built-in drives on realistic mechanical timing (see
   *  `MachineUiCapabilities.diskTiming`), or instantly. */
  setRealTiming?(on: boolean): void;
  /** What realistic timing has measured since the last reset, or null when it
   *  is off. `reset` starts a fresh measurement after reading this one. */
  timingProfile?(reset?: boolean): DiskTimingProfile | null;
  /** Flip a "flippy" double-sided image to its other side; returns the new
   *  side (0/1), or null when the drive's media isn't flippy. */
  flipSide?(id: string): number | null;
  /** Format a fresh blank cartridge/disk directly in the drive (IF1 microdrive
   *  FORMAT — a machine mechanism with no generic image codec) and return the
   *  serialized bytes + filename for the shell to persist, or null when the
   *  drive doesn't support in-place formatting. */
  formatBlank?(id: string, name?: string): { data: Uint8Array; name: string } | null;
  /** Machines with `ui.driveModels`: the model of each fitted drive, in order. */
  readonly driveModels?: readonly string[];
  /** Change one drive's model; its disk stays in it. Resolves once the machine
   *  has been rebuilt, when the model needed a ROM that had to be fetched. */
  setDriveModel?(index: number, model: string): void | Promise<void>;
  /** Add an empty drive below `after` (same model); the drives under it move
   *  down with their disks. False when no more fit. */
  addDrive?(after: number): boolean;
  /** Remove a drive and its disk; the drives under it move up. False for the
   *  last drive. */
  removeDrive?(index: number): boolean;
}

export interface RomSlotInfo {
  readonly index: number;
  /** Fixed socket name shown as the row title (e.g. '128K Editor ROM'). When
   *  omitted, the pane falls back to the descriptor's systemRomLabel. */
  readonly title?: string;
  readonly label: string;
  readonly size: number;
  /** True when a user-supplied image overrides the default. */
  readonly overridden: boolean;
}

/**
 * A named auxiliary ROM socket besides the system ROM — the BBC's sixteen
 * sideways banks, each independently loadable. The machine reports the socket
 * layout and any image it loads itself (the disc-interface ROM); the shell
 * layers the stored user overrides on top (see RomService.sidewaysSlots).
 */
export interface SidewaysRomSlot {
  readonly index: number;
  /** Fixed socket name shown as the row title. */
  readonly title: string;
  /** Image currently in the socket (a machine-loaded default), or ''. */
  readonly label: string;
  readonly size: number;
  /** A user-supplied image is stored for this socket (filled by the shell). */
  readonly overridden: boolean;
}

/** A cartridge the machine wants in its slot while the user has none in it. */
export interface BootCartridgeRequest {
  /** What it is called, for status messages. */
  readonly label: string;
  /** ROM-host names or URLs, one for each part it comes in. */
  readonly sources: readonly string[];
  /** Turn the parts fetched into the bytes `CartridgeSlot.insert` takes. Throws
   *  when they are not the cartridge, so that nothing else is ever kept. */
  unpack(parts: readonly Uint8Array[]): Promise<Uint8Array>;
}

export interface CartridgeSlot {
  /** Mounted cartridge name, '' when empty. */
  readonly name: string;
  /** What the default cartridge in the slot is called, '' when it is not in.
   *  `name` stays '' for it, as the slot is the user's to fill. */
  readonly defaultName?: string;
  insert(data: Uint8Array, name: string): void;
  eject(): void;
}

/** System-ROM and cartridge management for the ROM pane. */
export interface RomService {
  readonly systemSlots: readonly RomSlotInfo[];
  /** Burn the system-ROM image into the machine (build-time raw install; no
   *  persistence, no rebuild — that's what setSystemRom is for). */
  installSystemRom(data: Uint8Array): void;
  setSystemRom(data: Uint8Array, label: string, page?: number): Promise<void>;
  resetSystemRom(page?: number): Promise<void>;
  /** The machine's cartridge slot (MSX slot, ZX Interface 2), or null. */
  readonly cartridge: CartridgeSlot | null;
  /** The cartridge to fetch and fit in the slot while it is empty, or null when
   *  the user's settings want none. For a machine that starts without it; one that
   *  cannot names it in `MachineEntry.bootCartridgeSource`. */
  readonly bootCartridge?: BootCartridgeRequest | null;

  /** Named auxiliary ROM sockets besides the system ROM (the BBC's sixteen
   *  sideways banks). Absent/empty on machines without any. */
  readonly sidewaysSlots?: readonly SidewaysRomSlot[];
  /** Build-time install of a sideways socket image (no persistence/rebuild). */
  installSidewaysRom?(index: number, data: Uint8Array): void;
  /** Persist a user image into a socket and rebuild. */
  setSidewaysRom?(index: number, data: Uint8Array, label: string): Promise<void>;
  /** Drop a socket's stored override and rebuild (back to the default). */
  resetSidewaysRom?(index: number): Promise<void>;
}

export interface SnapshotApplyResult {
  readonly ok: boolean;
  /** The apply triggered a host.requestModel() rebuild — this machine is gone;
   *  re-dispatch the same file to the new machine (see MountResult.replay). */
  readonly needsReplay?: boolean;
  readonly message: string;
}

export interface SnapshotService {
  /**
   * The formats this machine can load and which of them it can write. The
   * Load/Save pane builds its snapshot Save entries straight from this list (a
   * format with `canSave` gets a "Snapshot (<ext>)" item), so a machine's save
   * capabilities live here and nowhere else. `label` overrides the default
   * `Snapshot (<ext>)` wording where a machine has two versions of one
   * extension (the CPC's `.sna` v2/v3); `save` says what to pass to `save()`
   * for such an entry, defaulting to `ext`.
   */
  formats(): { ext: string; canSave: boolean; label?: string; save?: string }[];
  apply(data: Uint8Array, filename: string): Promise<SnapshotApplyResult>;
  /** Serialize current state (async: some formats compress). */
  save(ext: string): Promise<Uint8Array>;
  /** A refresh state whose in-flight transfers bind to already mounted media. */
  readonly remountBeforeRestore?: boolean;
  /** Synchronous full-state snapshot for the browser-refresh path (must run from
   *  a `beforeunload` handler). null when the machine can't serialise
   *  synchronously; its presence also gates whether the shell attempts refresh
   *  resume at all. */
  saveSync?(): Uint8Array | null;
  /** Restore a saveSync() snapshot on the SAME model (refresh resume): no model
   *  upgrade, no persistence, no reflection. Returns true on success. */
  restoreSync?(data: Uint8Array): Promise<boolean>;
  /** End the input recording being played back (an .rzx) and hand the running
   *  machine to the user. Absent on a machine that plays no recordings. */
  stopReplay?(): void;
}

// ── Debug service ───────────────────────────────────────────────────────────

export interface RegisterDesc {
  readonly name: string;
  readonly width: 8 | 16;
  readonly value: number;
  /** Grouping hint for generic layouts ('main', 'alt', 'index', 'system'…). */
  readonly group?: string;
}

export interface RegisterSnapshot {
  readonly pc: number;
  readonly sp: number;
  readonly tStates: number;
  /** Interrupt mode (family-specific meaning; Z80: 0/1/2). */
  readonly im: number;
  readonly iff1: boolean;
  readonly halted: boolean;
  readonly flags: readonly { name: string; set: boolean }[];
  readonly regs: readonly RegisterDesc[];
}

export interface DisasmRow {
  readonly addr: number;
  readonly bytes: string;
  readonly text: string;
  readonly length: number;
  /** Control leaves here unconditionally (Z80 RET/JP, 6502 RTS/JMP), so the
   *  bytes after it are usually data, not the next instruction. Listings that
   *  disassemble a routine stop on it; `disasm()` itself always returns the
   *  full count asked for. */
  readonly isTerminal: boolean;
}

/** Direct access to a CPU's I/O-port space (the Z80's IN/OUT), for hosts that
 *  poke hardware without executing code. Machines whose CPU has no port space
 *  expose `DebugService.ports === null`. */
export interface CpuPorts {
  in(port: number): number;
  out(port: number, value: number): void;
}

/** A machine-specific debug panel the machine offers (sysvars, BASIC listing,
 *  banks…). Data only — the matching UI component is registered separately in
 *  the UI-side manifest (§3.5). */
export interface DebugPanelDescriptor {
  readonly id: string;
  readonly title: string;
}

/**
 * CPU-family-specific debug provider (implemented once per family in
 * `machines/debug-<family>/`, wired by each machine). Breakpoint/watchpoint
 * storage stays on the machine itself (BaseMachine fields — the frame loop
 * checks them on the hot path); this service is the *presentation and control*
 * surface over CPU state.
 */
export interface DebugService {
  readonly cpuFamily: CpuFamily;
  /** Cheap scalar reads for hosts polling between frames (no snapshot alloc). */
  readonly pc: number;
  readonly tStates: number;
  regs(): RegisterSnapshot;
  /** Read a register by family-conventional name; null = unknown register. */
  getReg(name: string): number | null;
  /** Poke a register by family-conventional name; false = unknown register. */
  setReg(name: string, value: number): boolean;
  /** Plain-text disassembly rows — `text` carries no formatting markers, so a
   *  text host can print it as-is (the pane's marked-up variant is
   *  `disasmPaneHtml`). */
  disasm(addr: number, lines: number): DisasmRow[];
  /** The debugger pane's disassembly-around-PC HTML (family formatting). */
  disasmPaneHtml(lines: number): string;
  /** Raw single instruction (host stepping — no UI wake semantics). */
  stepOne(): void;
  /** UI stepping (a halted CPU is woken into its interrupt handler first). */
  stepInto(): void;
  stepOver(): void;
  stepOut(): void;
  /** Multi-line CPU state + disassembly block (clipboard copy). */
  cpuStateText(): string;
  /** Start an execution trace ('full', 'portio' or 'zxtl'; a mode the
   *  machine does not offer is ignored). */
  startTrace(mode?: string): void;
  /** Stop the trace and return its text. */
  stopTrace(): string;
  /** The mode of the trace started and not yet stopped — it may already have
   *  stopped capturing at its line cap — or null. */
  traceSession(): MachineTraceMode | null;
  /** Screen OCR ('auto' or a machine-defined grid name). */
  ocr(mode?: string): string;
  /** Resolve a Memory-pane ROM region id (descriptor.ui.memoryRegions) to a
   *  live byte view + base address, or null when unavailable. */
  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null;
  /** Raw screen-memory dump for the `.scr` export (machine-defined layout:
   *  Spectrum bank 5, CPC CRTC quadrant, TMS9918A VRAM), or null. `mlt` asks for
   *  the multicolour format (the Spectrum family only); null where there is none. */
  screenExport(format?: 'scr' | 'mlt'): Uint8Array | null;
  /** RAM dump + suggested filename for the RAM export, or null. */
  ramExport(): { data: Uint8Array; filename: string } | null;
  /** What the machine has sent its printer, as a file + suggested filename
   *  for the Save menu's printer-output entry; null while nothing has been
   *  printed. Only machines naming 'printer-txt' implement it. */
  printerExport?(): { data: Uint8Array; filename: string } | null;
  panels(): DebugPanelDescriptor[];

  /* Family-formatted text for hosts that print CPU state (the MCP server's
   * `step`/`registers`/trap log). The layout — which registers, in what order,
   * with what flag letters — is family knowledge, so it is produced here rather
   * than reassembled from `regs()` by every host. */

  /** One line: PC, the instruction there, the working registers, elapsed time. */
  stepLine(): string;
  /** Multi-line register/flag block (the MCP `registers` readout). */
  regsText(): string;
  /** Compact one-line register summary appended to trap-log entries. */
  regsSummary(): string;

  /** Return addresses currently sitting on the stack, innermost first — the
   *  RET/RTS chain a crash unwound through. Reads memory only; no side effects. */
  returnStack(depth: number): number[];
  /** Execute a synthetic return (Z80 RET, 6502 RTS): pop the return address into
   *  PC. Used by respond-mode traps that skip the real routine. */
  returnFromCall(): void;

  /** The CPU's I/O-port space, or null on machines whose CPU has none (the
   *  6502 memory-maps its hardware instead). */
  readonly ports: CpuPorts | null;

  /** The machine's custom chips, each with a dump of its registers and
   *  decoded state (read without side effects); absent where the machine does
   *  not offer them. */
  chips?(): readonly ChipSection[];
}

// ── Input service ───────────────────────────────────────────────────────────

/** A host keyboard event, pre-digested so machines don't touch DOM types. */
export interface HostKeyEvent {
  readonly code: string;
  readonly key: string;
  readonly shift: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
}

export interface MouseSink {
  motion(dx: number, dy: number): void;
  button(index: number, down: boolean): void;
  wheel(delta: number): void;
}

/** Host input delivery. Each machine maps host events onto its own keyboard
 *  matrix / joystick / mouse hardware — replacing the shell's per-machine
 *  dispatch ladder. */
/** Mode-aware mouse routing. The pane owns which interface is captured and
 *  passes its id (one of `MachineUiCapabilities.mouseTypes`) per event; a
 *  machine with a single mouse ignores it. Host deltas arrive raw — a machine
 *  applies its own Y sign here, since that is hardware, not capture policy. */
export interface MouseInput {
  setMode(mode: string | null): void;
  motion(dx: number, dy: number, mode: string | null): void;
  button(index: number, pressed: boolean, mode: string | null): void;
}

/** A light gun or pen, aimed with the host's pointer. Unlike a mouse it is told
 *  where it points, not how far it moved, and it stays plugged in: software looks
 *  for one as it starts. */
export interface LightSensorInput {
  /** Point it at a place on the picture shown, as fractions of its width and
   *  height from the top left (border included), or away from the screen (null). */
  aim(point: { readonly x: number; readonly y: number } | null): void;
  /** The gun's trigger. Pens without a switch ignore it. */
  trigger(pulled: boolean): void;
}

/** Joystick delivery: direction/fire press mapped onto the machine's own
 *  joystick hardware (Kempston port, PPI matrix row, …). */
export interface JoystickInput {
  /** Independent sources may hold the same direction or button together. */
  press(dir: string, pressed: boolean, mode: string, player: number, source?: string): void;
  /**
   * Proportional stick position, for a machine whose joystick is analogue (a
   * BBC Micro's ADC, the Apple II's paddle timers, …). `value` runs from -1
   * (full left / full up) through 0 (centred) to +1 (full right / full down);
   * the machine converts that to its own hardware's scale and direction.
   *
   * Optional: only machines with analogue inputs implement it. When it is
   * present the input controller sends a gamepad's analogue axes here and does
   * not also send that axis's digital directions, so an axis is driven by one
   * path at a time; keys and the on-screen pad still arrive through `press`,
   * where a direction means full deflection.
   */
  analog?(axis: 'x' | 'y', value: number, player: number): void;
}

export interface InputService {
  /** Returns true when the event was consumed (shell then preventDefaults). */
  keyDown(e: HostKeyEvent): boolean;
  keyUp(e: HostKeyEvent): boolean;
  /** Active-low contact rows for an on-screen keyboard. Pointer holds have
   *  separate ownership from physical keys and typed text. */
  readonly keyMatrix?: {
    readonly rows: ArrayLike<number>;
    setKey(row: number, bit: number, down: boolean): void;
  };
  /** Release held host input on window blur. */
  releaseAll(): void;
  /**
   * Press (or release) the key that produces `char` on this machine, mapped
   * onto its own keyboard layout. This is the character-level path a typed
   * listing needs: every machine's layout differs (the Atom's shifted symbols,
   * the BBC's SHIFT cells, an Oric's symbol keys, the Spectrum's SYM+key
   * chords), so a caller that knows only "type a double quote" cannot pick a
   * host key code and expect the right character there.
   *
   * Returns true when the character is printable here (the caller then
   * releases it with `charUp`). A machine whose keyboard takes host key codes
   * rather than characters omits these, and callers resolve the character
   * themselves.
   */
  charDown?(char: string): boolean;
  charUp?(char: string): void;
  readonly mouse: MouseSink | null;
  /** Mode-aware two-mouse routing, or null when the machine has no mice. */
  readonly mice?: MouseInput | null;
  /** The light gun's or pen's aim and trigger, or null when the machine takes none. */
  readonly lightSensor?: LightSensorInput | null;
  /** Joystick press routing, or null when the machine has no joystick. */
  readonly joystick?: JoystickInput | null;
}

// ── Frame probe ─────────────────────────────────────────────────────────────

/**
 * Per-frame dashboard sample. ONE preallocated instance is reused every frame
 * (`FrameProbe.sample` must not allocate — §6). Channels are generic; each
 * machine writes only what it has and maps its own counters onto them (the
 * Spectrum maps Kempston reads → joystick, attribute-cycling → videoFx, …).
 * The bridge owns presentation policy: the 500ms LED latch, string formatting,
 * signal diffing — machines only report this frame's raw source state.
 */
export interface FrameIndicators {
  /* Raw LED source levels for this frame, 0 = idle (latched by the bridge). */
  keyboard: number;
  joystick: number;
  mouse: number;
  /** EAR-style tape input sampling (Spectrum ROM loader polls). */
  tapeIn: number;
  tapeLoad: number;
  beeper: number;
  psg: number;
  /** Attribute-cycling / palette-effect activity ("rainbow"). */
  videoFx: number;
  disk: number;
  /** Sustained tape-turbo engine state — reflected immediately, not latched. */
  tapeTurbo: boolean;
  /** Columns of the display on screen for a machine with two (the 128's 40 or 80), 0 otherwise. */
  columns?: number;
  /** Input-recording playback (an .rzx): frames played and the recording's
   *  length; replayTotal 0 = nothing playing. */
  replayFrame?: number;
  replayTotal?: number;

  /* Cassette transport (deck machines; tapeLoaded=false ⇒ bridge leaves the
   * tape signals alone). */
  tapeLoaded: boolean;
  tapePlaying: boolean;
  tapePaused: boolean;
  tapeFinished: boolean;
  tapePosition: number;
  /** Instant-load cassette block being read this frame, -1 = no update. */
  casBlock: number;
  /** ROM fast-loader engaged (drives the one-shot status announcement). */
  fastRomLoading: boolean;

  /** Machine trace engine currently capturing (bridge auto-stop edge detect). */
  tracingActive: boolean;

  /* Drive panel slots A..D (fixed 4). led -1 = slot absent (signal untouched);
   * 0 off, 1 motor, 2 read, 3 write. sector -1 renders as '--'. */
  driveLed: Int8Array;
  driveTrack: Int16Array;
  driveSector: Int16Array;
  driveDirty: Uint8Array;
  /** Slot (0..3) whose media a FORMAT just rewrote this tick, -1 = none. */
  formattedSlot: number;

  /* Microdrive motor states, one bit per drive. mdvCount = 0 when no IF1. */
  mdvMotorMask: number;
  mdvCount: number;
  /** Physical MDR sector under each active drive's head, or -1 while idle. */
  mdvSector: Int16Array;

  /* Floppy drive-sound feed. floppySlot: A..D panel slot whose per-drive sound
   * setting gates the synth, -1 = no sound-capable drive path active.
   * floppyProfile: 0 = 3" CF2, 1 = 3.5", 2 = 5.25", -1 = keep the synth's
   * current one (DRIVE_PROFILE in media/floppy/floppy-sound.ts). */
  floppySlot: number;
  floppyMotor: boolean;
  floppyTrack: number;
  floppyProfile: number;
}

export function createFrameIndicators(): FrameIndicators {
  return {
    keyboard: 0, joystick: 0, mouse: 0, tapeIn: 0, tapeLoad: 0,
    beeper: 0, psg: 0, videoFx: 0, disk: 0, tapeTurbo: false, columns: 0,
    replayFrame: 0, replayTotal: 0,
    tapeLoaded: false, tapePlaying: false, tapePaused: true, tapeFinished: false,
    tapePosition: 0, casBlock: -1, fastRomLoading: false,
    tracingActive: false,
    driveLed: new Int8Array([-1, -1, -1, -1]),
    driveTrack: new Int16Array(4),
    driveSector: new Int16Array([-1, -1, -1, -1]),
    driveDirty: new Uint8Array(4),
    formattedSlot: -1,
    mdvMotorMask: 0, mdvCount: 0, mdvSector: new Int16Array(8).fill(-1),
    floppySlot: -1, floppyMotor: false, floppyTrack: 0, floppyProfile: -1,
  };
}

/**
 * Pull-on-demand machine inspection: read-only views of what is in the machine
 * right now, decoded into neutral plain data (never HTML).
 *
 * This is NOT per-frame telemetry, and does not belong on `FrameProbe`: the
 * frame probe is sampled every rAF and must allocate nothing, while these are
 * asked for on demand and may allocate freely. They are also not `DebugService`,
 * which is per-CPU-family substrate shared by every machine of that family —
 * a BASIC listing needs the machine's own memory layout and token table.
 *
 * Hosts: the debug panes (BASIC listing, BASIC variables, Banks, Font) and the
 * headless MCP server's `basic_listing`/`basic_vars` tools. Every member is
 * optional: a machine that has nothing to report simply omits it, and each host
 * hides or declines the corresponding feature. */
export interface MachineInspection {
  /** Structured memory-layout snapshot, or null when this model has none. */
  memoryMap?(): MemoryMapSnapshot | null;
  /** Detokenised BASIC program listing, as structured plain-text lines. */
  basicListing?(): BasicListingLine[];
  /** BASIC variables area, as structured plain-text entries. */
  basicVars?(): BasicVariable[];
  /** Machine has a sysvars pane (the bridge bumps its refresh signal). */
  readonly hasSysvars?: boolean;
  /** Candidate in-memory character font for the Font pane's ROM-capture path
   *  (Spectrum CHARS heuristic): the 768-byte font's start address within the
   *  returned address-space snapshot, or null when no valid font is resident.
   *  Hash-caching and slicing stay bridge-side. */
  romFontCandidate?(): { fontStart: number; snap: Uint8Array } | null;
}

/** OCR text-overlay driver. `run()` performs the OCR, blanks the matched cells
 *  in the machine's framebuffer, submits the masked picture, and returns the
 *  overlay strings. Only called while transcribe mode is on — may allocate. */
export interface TranscribeDriver {
  readonly active: boolean;
  /** extraFonts: host-supplied user fonts (Spectrum font store); others ignore. */
  activate(extraFonts?: readonly FontSource[]): void;
  deactivate(): void;
  run(): {
    text: string;
    html: string;
    grid: OcrGridName;
    /**
     * Where the transcribed text sits in the framebuffer, in buffer pixels.
     * Omitted when the grid simply fills the descriptor's active area, which
     * is the usual case; supplied when it does not — the Einstein 256 centres
     * a 192-line GRAPHIC 2 field in its 212-line window, so an overlay
     * stretched over the whole active area lands progressively lower than the
     * text it is covering.
     */
    field?: { x: number; y: number; width: number; height: number };
  };
}

export interface FrameProbe {
  /** Overwrite `out` in place with this frame's indicator state. PURE READ —
   *  no allocation, no machine mutation. Called every rAF. */
  sample(out: FrameIndicators): void;
  /** Once-per-UI-frame device bookkeeping: FDC frame ticks, one-shot event
   *  consumption (format latch → out.formattedSlot),
   *  tape auto-rewind. Runs at the bridge's signal-batch cadence (throttled
   *  under turbo), exactly like the pre-probe per-machine bodies. */
  frameTick?(out: FrameIndicators): void;
  /** Live disk image in panel slot 0..3 (post-format metadata refresh). */
  diskImageForSlot?(slot: number): DskImage | null;
  /** OCR text overlay (mutates the framebuffer while transcribe mode is on). */
  readonly transcribe?: TranscribeDriver;
}

// ── Service bundle + registry entry ─────────────────────────────────────────

/**
 * The full service surface of a machine. Grouped under one property (rather
 * than flat on `Machine`) because the legacy field `tape: TapeDeck` collides
 * with the `TapeService` accessor during the transition — and because it makes
 * the Phase 7 slimming a single-property swap.
 */
export interface MachineServices {
  readonly media: MediaService;
  readonly roms: RomService;
  readonly tape: TapeService | null;
  readonly disks: DiskService | null;
  readonly snapshots: SnapshotService | null;
  readonly debug: DebugService;
  readonly input: InputService;
  /** Per-frame telemetry: sampled every rAF, allocation-free (tiers 3–4). */
  readonly probe: FrameProbe;
  /** On-demand read-only views of machine state (BASIC listings, memory map).
   *  Absent on a machine with nothing to report; hosts then hide the panes. */
  readonly inspect?: MachineInspection;
}

/**
 * One machine family's registry entry: the parts catalog line. `registry.ts`
 * holds exactly one entry per `MachineKind`, and its compile-time assertions
 * hold those entries to the `MachineKind` union declared above and the
 * `MachineModel` union in `src/models.ts`.
 */
/**
 * A choice between firmware sets that fit the same sockets (the Ataris' own
 * OS and BASIC, or Altirra's). The shell keeps the choice in `setting`, hands
 * its value to `romSources` and `bootCartridgeSource`, and stores each set (and
 * any image the user puts over it) apart from the others.
 */
export interface FirmwareChoice {
  readonly setting: string;
  /** The value used until the user picks one. */
  readonly default: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
}

export type MachineFactory = (model: MachineModel, display: IScreenRenderer | null, locale?: MachineLocale) => Machine;

export interface MachineEntry {
  readonly kind: MachineKind;
  readonly models: readonly MachineModel[];
  descriptor(model: MachineModel, locale?: MachineLocale): MachineDescriptor;
  /** Load hardware independently of the synchronous model and ROM metadata. */
  load(): MachineFactory | Promise<MachineFactory>;
  /** Default system-ROM image sources, fetched and concatenated in order by the
   *  shared rom-manager machinery. `firmware` is one of `firmware(model)`'s
   *  values; without it, the default set. */
  romSources(model: MachineModel, locale?: MachineLocale, firmware?: string): readonly string[];
  /** The firmware sets this model can start with, where there is a choice. */
  firmware?(model: MachineModel): FirmwareChoice | undefined;
  /** Source (ROM-host name or URL) of the hidden default cartridge to mount when
   *  this model's cartridge slot is empty, or undefined if it has none. Fetched
   *  generically by the rom-manager; keeps the image identity in the machine
   *  that owns it (CPC Plus → plus-system.cpr). Paired with `ui.bootCartridge`. */
  bootCartridgeSource?(model: MachineModel, locale?: MachineLocale, firmware?: string): string | undefined;
  /** Classify a raw system-ROM image dropped on the ROM pane to the model that
   *  should host it (inferred from its size + the current model), or null when
   *  this machine family can't accept the image. Keeps ROM-size→model knowledge
   *  in the machine that owns it; the shell iterates entries. */
  detectModelForRom?(data: Uint8Array, current: MachineModel): MachineModel | null;
}

/** The devices that are actually fitted: those with no `enabledSetting` (always
 *  there) plus those whose setting `isOn` reports on. */
export function presentSoundDevices(
  devices: readonly SoundDeviceInfo[] | undefined,
  isOn: (setting: string) => boolean,
): readonly SoundDeviceInfo[] {
  return (devices ?? []).filter((d) => !d.enabledSetting || isOn(d.enabledSetting));
}

/** Slider ceiling of a sound device in percent. */
export function soundDeviceMaxVolume(device: SoundDeviceInfo): number {
  return device.maxVolume ?? 100;
}

/** The fire buttons a machine's joystick has (see `joystickFireButtons`). */
export function joystickFireButtonCount(ui: Pick<MachineUiCapabilities, 'joystickFireButtons' | 'fixedJoystick'>): number {
  return ui.joystickFireButtons ?? (ui.fixedJoystick ? 2 : 1);
}

/** The joystick type a player has until they choose one: the automatic one, or the
 *  one at their own position in the list (player 1 the first, player 2 the second). */
export function defaultJoystickType(types: readonly JoystickTypeInfo[], player: number): string | undefined {
  return (types.find(t => t.auto) ?? types[player] ?? types[0])?.id;
}

/**
 * The mixer gain (1 = unity) for each sound-device id, from the persisted volumes
 * in `view`. Volumes are percent, clamped to 0..the device's ceiling. With fewer
 * than two devices present every gain is 1: a lone device has no slider, so a
 * volume left over from another configuration must not silently quieten it.
 */
export function soundDeviceGains(
  devices: readonly SoundDeviceInfo[] | undefined,
  view: SettingsView,
): Record<string, number> {
  const gains: Record<string, number> = {};
  const mixing = presentSoundDevices(devices, (key) => Boolean(view.get(key, false))).length > 1;
  for (const d of devices ?? []) {
    if (!mixing) { gains[d.id] = 1; continue; }
    const pct = Number(view.get(d.volumeSetting, 100));
    const clamped = Number.isFinite(pct) ? Math.min(soundDeviceMaxVolume(d), Math.max(0, pct)) : 100;
    gains[d.id] = clamped / 100;
  }
  return gains;
}
