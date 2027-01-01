/**
 * Sg1000Machine: the Sega SG-1000 console and SC-3000 home computer.
 *
 * One small board in two forms, all of it commodity silicon: a Z80A, a TMS9918A
 * family VDP and an SN76489AN. The console adds two joysticks and a PAUSE button.
 * The computer adds an 8255 for a keyboard, a cassette port and a printer, and
 * twice the RAM. Neither has a ROM: whatever is in the cartridge slot is what
 * runs, and on the computer that is usually BASIC.
 *
 * The VDP's interrupt is the Z80's maskable one, taken in mode 1. PAUSE, and the
 * computer's RESET key, are the non-maskable one: RESET does not reset, it lets
 * BASIC stop a program and keep it.
 */

import { Z80 } from '@/cores/z80.ts';
import { I8255 } from '@/cores/i8255.ts';
import { Sn76489, type Sn76489AntialiasMode } from '@/cores/sn76489.ts';
import { Tms9918a, MSX_PALETTES } from '@/cores/tms9918a.ts';
import { Audio } from '@/audio.ts';
import type { TapeDeck } from '@/media/tape/tap.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { disasmOne, type DisasmLine } from '@/debug/z80/disasm.ts';
import { Z80Trace } from '@/debug/z80/trace.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import type { HardwareColors } from '@/display/recolor.ts';
import type { OcrGridName, OcrResult } from '@/ocr/ocr.ts';
import { Tms9918ScreenText, tms9918TextGrid } from '@/ocr/tms9918.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  AuxRomRequest, Machine, MachineHost, MachineKind, MachineDescriptor, BorderMode, SettingsView,
} from '@/machines/machine.ts';
import { Z80MachineBase } from '@/machines/shared/z80-machine-base.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { crc32 } from '@/utils/crc32.ts';
import type { Sg1000Model } from './models.ts';
import { isSc3000 } from './models.ts';
import { sg1000Descriptor } from './descriptor.ts';
import { createSg1000Services, type Sg1000Services } from './services/index.ts';
import { Sg1000Memory } from './sg1000-memory.ts';
import { Sg1000Keyboard } from './sg1000-keyboard.ts';
import { Sg1000Cassette } from './cassette.ts';
import type { SgBoard } from './cartridge.ts';
import { Sf7000 } from './sf7000.ts';
import { SF7000_SETTING, sf7000RomRequest } from './add-ons.ts';
import { installSg1000MemoryHooks, wireSg1000PortIO } from './sg1000-io.ts';
import { sg1000Chips } from './chip-dump.ts';
import {
  SG_CPU_CLOCK, SG_PSG_CLOCK, SG_T_PER_LINE, SG_ACTIVE_LINES,
  SG_SCREEN_WIDTH, SG_SCREEN_HEIGHT, SG_BORDER_LEFT, SG_BORDER_TOP,
  sgTiming, type SgTiming,
} from './constants.ts';

export class Sg1000Machine extends Z80MachineBase implements Machine {
  protected get audioChip(): Sn76489 { return this.psg; }
  readonly kind: MachineKind = 'sg1000';
  readonly model: Sg1000Model;
  /** Operator's panel (shell / MCP), null when running headless. */
  host: MachineHost | null = null;
  /** The service surface: the only way shell/UI/MCP reach internals. */
  readonly services: Sg1000Services;

  readonly cpu: Z80;
  readonly memory: Sg1000Memory;
  readonly psg: Sn76489;
  readonly vdp: Tms9918a;
  /** The SC-3000's 8255. The console has none, and never reaches this one. */
  readonly ppi = new I8255();
  readonly keyboard = new Sg1000Keyboard();
  readonly cassette = new Sg1000Cassette(SG_CPU_CLOCK);
  /** The disk drive the computer can have in its slot; inert until fitted. */
  readonly sf7000 = new Sf7000(() => this.cpu.tStates);
  readonly mixer: AudioMixer;
  readonly audio: Audio;
  display: IScreenRenderer | null;

  /** Per-frame I/O activity for the status-bar LEDs. */
  readonly activity = { psgWrites: 0, joyReads: 0, kbdReads: 0 };

  /** Screen-text OCR engine for the MCP `ocr` tool and the TEXT overlay. */
  readonly screenText = new Tms9918ScreenText();

  /** Name of the mounted cartridge, for the ROM pane. Empty with none, and for
   *  the BASIC the shell puts in an empty slot. */
  cartridgeName = '';

  /** "Turbo while loading": run flat out while a program reads the tape. */
  tapeTurbo = true;

  private readonly _pixels = new Uint8Array(SG_SCREEN_WIDTH * SG_SCREEN_HEIGHT * 4);
  private readonly _pixels32 = new Uint32Array(this._pixels.buffer);
  get pixels(): Uint8Array { return this._pixels; }

  /** Regional video timing (NTSC 262 lines / PAL 313 lines). */
  readonly timing: SgTiming;
  get tStatesPerFrame(): number { return this.timing.tPerFrame; }
  protected override get frameHz(): number { return this.timing.frameHz; }

  /** PAUSE or RESET went down and the CPU has not taken its NMI yet. */
  private nmiRequested = false;

  constructor(model: Sg1000Model, display?: IScreenRenderer | null) {
    super();
    this.model = model;
    this.timing = sgTiming(model);
    this.cpu = new Z80();
    this.cpu.onInterrupt = (handler, nmi) => this.noteInterrupt(handler, nmi);
    this.memory = new Sg1000Memory(isSc3000(model));
    this.psg = new Sn76489(SG_PSG_CLOCK, 48_000, 'ti-15bit');
    this.vdp = new Tms9918a();
    // The region's VDP fixes the colours.
    this.vdp.palette = MSX_PALETTES[model === 'sc3000-pal' ? 'pal' : 'ntsc'];
    this.audio = new Audio();
    this.mixer = new AudioMixer(SG_CPU_CLOCK);
    this.mixer.beeperGain = 0;   // PSG only, no beeper
    this.mixer.psgGain = 1;
    this.display = display ?? null;
    this.ppi.onPortCWrite = () => this.portCChanged();
    this.sf7000.onPage = () => this.memory.diskRomPaged();

    installSg1000MemoryHooks(this);
    wireSg1000PortIO(this);

    this.services = createSg1000Services(this);
  }

  attachHost(host: MachineHost): void { this.host = host; }

  get descriptor(): MachineDescriptor { return sg1000Descriptor(this.model); }
  /** The chips, for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return sg1000Chips(this); }
  get frameWidth(): number { return SG_SCREEN_WIDTH; }
  get frameHeight(): number { return SG_SCREEN_HEIGHT; }
  get cpuClockHz(): number { return SG_CPU_CLOCK; }
  /** The cassette deck, as the shared `Machine.tape` surface. */
  get tape(): TapeDeck { return this.cassette.deck; }

  /** VRAM export: the VDP's 16KB VRAM *is* the screen. */
  screenExportBytes(): Uint8Array { return this.vdp.vram.slice(); }

  /** RAM export: the machine's own, or the cartridge's where that is the larger. */
  ramExportBytes(): { data: Uint8Array; filename: string } {
    const data = this.memory.mainRam.slice();
    return { data, filename: `ram-${data.length / 1024}k.bin` };
  }

  applySettings(view: SettingsView): void {
    this.audio.setVolume(view.get('volume', 70) / 100);
    // The Sound panel's shared Filter dropdown, as the MTX uses it.
    this.psg.antialias = view.get<Sn76489AntialiasMode>('ay-antialias', 'bandlimited');
    this.tapeTurbo = view.get('tape-turbo-load', true);
  }

  /** Plug in the add-ons, before anything goes in the cartridge slot. */
  prepare(view: SettingsView): AuxRomRequest[] {
    if (!isSc3000(this.model)) return [];
    this.sf7000.fdc.writeProtect[0] = view.get('write-protect-a', false);
    this.setSf7000(view.get(SF7000_SETTING, false));
    if (!this.sf7000.enabled || this.sf7000.rom) return [];
    const request = sf7000RomRequest(this.sf7000);
    return [{ ...request, apply: data => { request.apply(data); this.setSf7000(true); } }];
  }

  // ── Cartridge slot ───────────────────────────────────────────────────

  /** Plug in the SF-7000 or take it out. It does nothing without its ROM. The
   *  caller resets the machine. */
  setSf7000(on: boolean): void {
    this.sf7000.enabled = on;
    if (!on) this.services.disks?.eject('a');
    if (this.sf7000.fitted) this.cartridgeName = '';
    this.memory.setDiskUnit(this.sf7000.fitted ? this.sf7000 : null);
  }

  /** There is no system ROM: an image offered as one is the start-up cartridge,
   *  which there is no room for with the SF-7000 in the slot. */
  loadROM(data: Uint8Array): void {
    if (data.length > 0 && !this.sf7000.fitted) this.insertCartridge(data);
  }

  /** Put a cartridge in the slot, on `board` or the one it looks like. The
   *  caller resets the machine. */
  insertCartridge(data: Uint8Array, name = '', board?: SgBoard): void {
    this.memory.insertCartridge(data, board);
    this.cartridgeName = name;
  }

  ejectCartridge(): void {
    this.memory.removeCartridge();
    this.cartridgeName = '';
  }

  /** Put the mounted cartridge on another board (null = the detected one) and
   *  power-cycle, as moving the ROM would. */
  setCartridgeBoard(board: SgBoard | null): void {
    const rom = this.memory.cartridgeRom;
    if (!rom) return;
    this.stop();
    this.memory.insertCartridge(rom, board ?? undefined);
    this.reset();
  }

  // ── Keyboard, PAUSE and cassette ─────────────────────────────────────

  /** The keyboard row the 8255's port C selects. Its pins float high until the
   *  program makes them outputs. */
  get keyboardRow(): number {
    return (this.ppi.driven(2) | ~this.ppi.direction(2)) & 7;
  }

  private portCChanged(): void {
    this.cassette.keyboardScanned();
    this.cassette.write((this.ppi.driven(2) >> 4) & 1, this.cpu.tStates);
  }

  /** PAUSE on the console, RESET on the computer: one NMI for each press. */
  pressPause(): void { this.nmiRequested = true; }

  /** Resolve the Memory-pane ROM region: the cartridge or the SF-7000's ROM. */
  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    if (value === 'rom-disk') return this.sf7000.fitted ? { data: this.sf7000.rom!, baseAddr: 0x0000 } : null;
    const rom = this.memory.cartridgeRom;
    return value === 'cart' && rom ? { data: rom, baseAddr: 0x0000 } : null;
  }

  setBorderSize(mode: BorderMode): void {
    // The whole border is always drawn; cropping is a display concern.
    const frac = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(SG_BORDER_LEFT * (1 - frac));
    const cropY = Math.round(SG_BORDER_TOP * (1 - frac));
    this.display?.setViewport(cropX, cropY, SG_SCREEN_WIDTH - cropX * 2, SG_SCREEN_HEIGHT - cropY * 2);
  }

  /** Switch off and on again. */
  reset(): void {
    this.stop();
    this.cpu.powerOn();
    this.psg.reset();
    this.vdp.reset();
    this.memory.reset();
    this.keyboard.reset();
    this.ppi.reset();
    this.sf7000.reset();
    this.cassette.reset(this.cpu.tStates);
    this.nmiRequested = false;
    this.audio.reset();
    this.mixer.reset();
    this.resetFrameCount();
    this.needsDisplay = true;
    this.setStatus('Reset');
  }

  // start / stop / destroy / tick / runUntil live on BaseMachine.

  get hardwareColors(): HardwareColors | undefined { return this.vdp.visiblePalette; }
  protected framePixels(): Uint8Array { return this._pixels; }

  protected inTurbo(): boolean { return this.turbo || this.cassette.turboActive; }

  /** The next line of the frame in progress to run (it carries over a stop). */
  private fLine = 0;

  /** Frame line 0 is the VDP's first active line; the frame interrupt comes at
   *  the end of line 191, the last. Each line is drawn when the CPU reaches its end. */
  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: SG_T_PER_LINE,
      linesPerFrame: this.timing.lines,
      displayStart: 0,
      note: 'line 0 is the first active line of the VDP; each line is drawn whole when the CPU reaches its end, so a VDP write shows from the line it is made in; the frame interrupt comes at the end of line 191',
    };
  }

  /** Execute one field: the CPU line by line, each active line drawn as it ends,
   *  and the VDP's frame flag raised after the last of them. */
  protected runFrame(): void {
    const debugStep = this.needsInstructionChecks();
    const skipAudio = this.speedMultiplier !== 1 || this.cassette.turboActive;
    const lines = this.timing.lines;
    const cpu = this.cpu;
    // A frame a stop left part-way carries on from the line it was in.
    if (!this.openFrame(this.timing.tPerFrame)) {
      this.activity.psgWrites = 0;
      this.activity.joyReads = 0;
      this.activity.kbdReads = 0;
      this.sf7000.accesses = 0;
      // Fill the whole buffer (incl. border) with the current backdrop.
      this._pixels32.fill(this.vdp.backdrop());
      this.fLine = 0;
    }
    this.portWatchHit = null;
    this.memWatchHit = null;

    let lastAudioT = cpu.tStates;

    for (; this.fLine < lines; this.fLine++) {
      const line = this.fLine;
      const lineEnd = this.frameStartT + (line + 1) * SG_T_PER_LINE;

      while (cpu.tStates < lineEnd) {
        if (debugStep && this.checkStops(cpu.pc)) return this.leaveFrameOpen();

        if (debugStep) this.beforeInsn(cpu.pc);
        cpu.step();
        const stopped = debugStep && this.afterInsn();

        if (this.nmiRequested) {
          this.nmiRequested = false;
          cpu.nmi();
        } else if (this.vdp.interruptPending() && cpu.iff1 && !cpu.eiDelay) {
          // The VDP holds its line until the program reads the status port.
          cpu.interrupt();
        }

        if (!skipAudio) {
          const elapsed = cpu.tStates - lastAudioT;
          if (elapsed > 0) {
            this.mixer.accumulate(0, elapsed);
            this.mixer.generateSamples(this.audio, this.psg, true);
            lastAudioT = cpu.tStates;
          }
        }
        // A watchpoint fired during the instruction: stop after the interrupt
        // check, so a resume carries on where a run would.
        if (stopped) return this.leaveFrameOpen();
      }

      if (line < SG_ACTIVE_LINES) {
        const rowStart = (SG_BORDER_TOP + line) * SG_SCREEN_WIDTH + SG_BORDER_LEFT;
        this.vdp.renderScanline(this._pixels32, rowStart, line);
        if (line === SG_ACTIVE_LINES - 1) this.vdp.raiseFrameInterrupt();
      }
    }

    this.cassette.frameTick(cpu.tStates, this.tapeTurbo);
    this.needsDisplay = true;
  }

  /** A stop part-way through a frame: the next call carries on in this line. */
  private leaveFrameOpen(): void {
    this.midFrame = true;
    this.needsDisplay = true;
  }

  // ── Debug helpers ────────────────────────────────────────────────────

  disasmAt(pc: number): DisasmLine {
    return { ...disasmOne(this.memory.readBlock(pc, 8), 0), addr: pc };
  }

  /** Execution trace: BaseMachine's startTrace/stopTrace drive it and
   *  beforeInsn/afterInsn feed it (debug/z80/trace.ts). */
  protected override tracer = new Z80Trace(this);

  // ── Snapshot state (.sgstate) ────────────────────────────────────────

  /** Only the SF-7000's: a cartridge travels with the state. */
  stateRomCrcs(): number[] { return this.sf7000.fitted ? [crc32(this.sf7000.rom!)] : []; }

  /** Write the machine's sections (see snapshots/sg1000-state.ts). */
  saveState(w: StateWriter, withMedia: boolean): void {
    this.completeFrame();
    w.section('CONF', () => w.bool(this.sf7000.fitted));
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameStartT); w.f64(this.frameEndT); w.f64(this.frameNumber);
      w.bool(this.nmiRequested);
    });
    w.section('MEM ', () => {
      this.memory.saveState(w);
      w.str(this.cartridgeName);
    });
    w.section('PPI ', () => this.ppi.saveState(w));
    w.section('VDP ', () => this.vdp.saveState(w));
    w.section('PSG ', () => this.psg.saveState(w));
    if (this.sf7000.fitted) {
      w.section('DISK', () => {
        w.bool(withMedia);
        if (withMedia) this.services.disks!.saveState(w);
        this.sf7000.saveState(w);
      });
    }
  }

  /** Restore a state written by {@link saveState}. The frame loop must be stopped.
   *  Throws, having changed nothing, if one of the two has an SF-7000. */
  loadState(r: StateReader): void {
    const fitted = r.section('CONF').bool();
    if (fitted !== this.sf7000.fitted) {
      throw new Error(fitted
        ? 'This snapshot was saved with the SF-7000 fitted; fit it in the Peripherals pane and load it again'
        : 'This snapshot was saved without the SF-7000; remove it in the Peripherals pane and load it again');
    }
    this.cpu.loadState(r.section('CPU '));
    {
      const s = r.section('MACH');
      this.frameStartT = s.f64(); this.frameEndT = s.f64(); this.frameNumber = s.f64();
      this.nmiRequested = s.bool();
    }
    {
      const s = r.section('MEM ');
      this.memory.loadState(s);
      this.cartridgeName = s.str();
    }
    this.ppi.loadState(r.section('PPI '));
    this.vdp.loadState(r.section('VDP '));
    this.psg.loadState(r.section('PSG '));
    if (fitted) {
      const s = r.section('DISK');
      if (s.bool()) this.services.disks!.loadState(s);
      this.sf7000.loadState(s);
    }
    // The host's keys and sticks are whatever they are now, and its tape stays
    // where it is, held until the program or the user wants it.
    this.keyboard.reset();
    this.cassette.reset(this.cpu.tStates);
    this.midFrame = false;
    this.clearInterrupts();
    this.audio.reset();
    this.mixer.reset();
    this.needsDisplay = true;
  }

  // ── Screen text ──────────────────────────────────────────────────────

  ocrScreenForMcp(_mode: OcrGridName | 'auto' = 'auto'): string {
    return this.screenText.ocr(this.vdp.vram, this.vdp.regs, this.vdp.mode());
  }

  /** Styled OCR (text + coloured HTML + match mask) for the TEXT overlay. */
  ocrScreenStyled(): OcrResult {
    return this.screenText.ocrStyled(this.vdp.vram, this.vdp.regs, this.vdp.mode(), this.vdp.palette);
  }

  /** Blank the matched character cells to their paper colour so the overlay's
   *  crisp glyphs replace the bitmap. `mask` is row-major `cols×rows`. */
  blankCells(mask: boolean[], cols: number, rows: number, paper?: number[]): void {
    const g = tms9918TextGrid(this.vdp.mode());
    if (!g) return;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const cell = row * cols + col;
        if (!mask[cell]) continue;
        const x = SG_BORDER_LEFT + g.xOffset + col * g.cellWidth;
        const fill = this.vdp.palette[(paper ? paper[cell] : 0) & 0x0F];
        for (let y = 0; y < 8; y++) {
          const at = (SG_BORDER_TOP + row * 8 + y) * SG_SCREEN_WIDTH + x;
          this._pixels32.fill(fill, at, at + g.cellWidth);
        }
      }
    }
  }
}
