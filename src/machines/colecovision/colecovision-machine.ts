/**
 * ColecovisionMachine — the console orchestrator.
 *
 * The Colecovision counterpart to `MsxMachine`: commodity silicon (Z80,
 * SN76489AN PSG, TMS99x8 VDP) around a much smaller motherboard: an 8KB BIOS
 * ROM, 1KB of work RAM, and a 32KB cartridge window. There is no tape, no disk and no keyboard — input is two hand controllers whose mode is
 * selected by writes to 0x80/0xC0 and read back on 0xFC/0xFF.
 *
 * Unlike the MSX, the VDP's INT output is wired to the Z80 /NMI: the BIOS
 * frame handler lives at 0x0066 and runs on each falling edge of INT.
 *
 * The Z80's own /INT is the controllers' spinners. The expansion connector takes
 * the 24K RAM or the Super Game Module, whose AY-3-8910 plays beside the PSG.
 *
 * The model picks the region: `colecovision` is the NTSC console (TMS9928A,
 * 262 lines, ≈60 Hz), `colecovision-pal` the PAL console (TMS9929A, 313
 * lines, ≈50 Hz). Each has its own BIOS.
 */

import { Z80 } from '@/cores/z80.ts';
import { Sn76489, type Sn76489AntialiasMode } from '@/cores/sn76489.ts';
import { AY3891x } from '@/cores/ay-3-8910.ts';
import { Tms9918a, MSX_PALETTES } from '@/cores/tms9918a.ts';
import { Audio } from '@/audio.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { disasmOne, type DisasmLine } from '@/debug/z80/disasm.ts';
import { Z80Trace } from '@/debug/z80/trace.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import type { HardwareColors } from '@/display/recolor.ts';
import type { OcrGridName, OcrResult } from '@/ocr/ocr.ts';
import { ColecovisionScreenText, colecovisionTextGrid } from '@/ocr/colecovision.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  Machine, MachineHost, MachineKind, MachineDescriptor, BorderMode, SettingsView,
} from '@/machines/machine.ts';
import { colecovisionDescriptor } from '@/machines/colecovision/descriptor.ts';
import { createColecovisionServices, type ColecovisionServices } from '@/machines/colecovision/services/index.ts';
import type { ColecovisionModel } from '@/models.ts';
import { autoControllers, autoExpansion } from '@/machines/colecovision/cartridge.ts';
import { ColecovisionMemory, EXPANSIONS, type Expansion } from '@/machines/colecovision/colecovision-memory.ts';
import { ColecovisionControllers, CONTROLLER_KINDS, type ControllerKind } from '@/machines/colecovision/colecovision-input.ts';
import { CONTROLLERS_SETTING, EXPANSION_SETTING } from '@/machines/colecovision/add-ons.ts';
import {
  installColecovisionMemoryHooks, wireColecovisionPortIO,
} from '@/machines/colecovision/colecovision-io.ts';
import { colecovisionChips } from '@/machines/colecovision/chip-dump.ts';
import { Z80MachineBase } from '@/machines/shared/z80-machine-base.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import {
  CV_CPU_CLOCK, CV_PSG_CLOCK, CV_M1_WAITS, CV_T_PER_LINE, CV_ACTIVE_LINES,
  CV_SCREEN_WIDTH, CV_SCREEN_HEIGHT, CV_BORDER_LEFT, CV_BORDER_TOP,
  SGM_AY_CLOCK, cvTiming, type CvTiming,
} from '@/machines/colecovision/constants.ts';

/** An expansion, or the one the cartridge needs. */
export type ExpansionChoice = Expansion | 'auto';
/** What the user plugged in; `auto` goes by the cartridge. */
export type ControllerChoice = ControllerKind | 'auto';

const EXPANSION_NAMES: Readonly<Record<Expansion, string>> = {
  none: 'No memory expansion', ram24k: '24K RAM', sgm: 'Super Game Module',
};

export class ColecovisionMachine extends Z80MachineBase implements Machine {
  /** Both sound chips follow the host's sample rate. */
  protected readonly audioChip = {
    setSampleRate: (rate: number): void => { this.psg.setSampleRate(rate); this.ay.setSampleRate(rate); },
  };
  readonly kind: MachineKind = 'colecovision';
  readonly model: ColecovisionModel;
  /** Operator's panel (shell / MCP) — null when running headless. */
  host: MachineHost | null = null;
  /** The service surface: the only way shell/UI/MCP reach internals. */
  readonly services: ColecovisionServices;

  readonly cpu: Z80;
  readonly memory: ColecovisionMemory;
  readonly psg: Sn76489;
  /** The Super Game Module's sound chip, silent unless that is fitted. */
  readonly ay: AY3891x;
  readonly vdp: Tms9918a;
  readonly controllers: ColecovisionControllers;
  readonly mixer: AudioMixer;
  readonly audio: Audio;
  display: IScreenRenderer | null;

  /** Per-frame I/O activity for the status-bar LEDs. */
  readonly activity = { psgWrites: 0, joyReads: 0 };

  /** Screen-text OCR engine for the MCP `ocr` tool and the TEXT overlay. */
  readonly screenText = new ColecovisionScreenText();

  /** Name of the mounted cartridge (empty if none), for the ROM pane. */
  cartridgeName = '';

  /** RGBA frame buffer + a Uint32 view for fast VDP writes. */
  private readonly _pixels = new Uint8Array(CV_SCREEN_WIDTH * CV_SCREEN_HEIGHT * 4);
  private readonly _pixels32 = new Uint32Array(this._pixels.buffer);
  get pixels(): Uint8Array { return this._pixels; }

  /** Regional video timing (NTSC 262 lines / PAL 313 lines). */
  readonly timing: CvTiming;

  get tStatesPerFrame(): number { return this.timing.tPerFrame; }
  protected override get frameHz(): number { return this.timing.frameHz; }

  /** Level of the VDP INT line after the last instruction — the Z80 /NMI is
   *  edge-triggered, so only an inactive→active transition takes it. */
  private nmiLine = false;

  /** The expansion asked for; `memory.expansion` is the one fitted. */
  private expansionChoice: ExpansionChoice = 'auto';
  private controllerChoice: ControllerChoice = 'auto';

  constructor(model: ColecovisionModel, display?: IScreenRenderer | null) {
    super();
    this.model = model;
    this.timing = cvTiming(model);
    this.cpu = new Z80();
    this.cpu.m1WaitStates = CV_M1_WAITS;
    this.cpu.onInterrupt = (handler, nmi) => this.noteInterrupt(handler, nmi);
    this.memory = new ColecovisionMemory();
    this.psg = new Sn76489(CV_PSG_CLOCK, 48_000, 'ti-15bit');
    this.ay = new AY3891x(SGM_AY_CLOCK, 48_000, 'MONO');
    this.vdp = new Tms9918a();
    // TMS9928A (NTSC) vs TMS9929A (PAL): the chip fixes the colour table.
    this.vdp.palette = MSX_PALETTES[model === 'colecovision-pal' ? 'pal' : 'ntsc'];
    this.controllers = new ColecovisionControllers();
    this.fitExpansion();
    this.audio = new Audio();
    this.mixer = new AudioMixer(CV_CPU_CLOCK);
    this.mixer.beeperGain = 0;   // PSG only, no beeper
    this.mixer.psgGain = 1;
    this.display = display ?? null;

    installColecovisionMemoryHooks(this);
    wireColecovisionPortIO(this);

    this.services = createColecovisionServices(this);
  }

  attachHost(host: MachineHost): void { this.host = host; }

  get descriptor(): MachineDescriptor { return colecovisionDescriptor(this.model); }
  /** The chips, for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return colecovisionChips(this); }
  get frameWidth(): number { return CV_SCREEN_WIDTH; }
  get frameHeight(): number { return CV_SCREEN_HEIGHT; }
  /** Nominal CPU clock (3.58 MHz). */
  get cpuClockHz(): number { return CV_CPU_CLOCK; }

  /** VRAM export: the TMS9928A's 16KB VRAM *is* the screen. */
  screenExportBytes(): Uint8Array { return this.vdp.vram.slice(); }

  /** RAM export: the 1KB of work RAM, or the expansion's in its place. */
  ramExportBytes(): { data: Uint8Array; filename: string } {
    const data = this.memory.ramSnapshot();
    return { data, filename: `ram-${data.length / 1024}k.bin` };
  }

  /** Apply the machine-specific settings: master volume, PSG anti-aliasing and
   *  what is plugged in. */
  applySettings(view: SettingsView): void {
    this.audio.setVolume(view.get('volume', 70) / 100);
    // Reuses the Sound panel's shared Filter dropdown, as the MTX does — the
    // anti-alias strategies match the AY core's.
    this.psg.antialias = view.get<Sn76489AntialiasMode>('ay-antialias', 'bandlimited');
    this.ay.antialias = this.psg.antialias;
    this.setExpansion(view.get<ExpansionChoice>(EXPANSION_SETTING, 'auto'));
    this.setControllers(view.get<ControllerChoice>(CONTROLLERS_SETTING, 'auto'));
  }

  /** Choose what is on the expansion connector. It goes in with the power off,
   *  so a change restarts the console, cartridge and all. Settings are pushed
   *  on every edit, so fitting what is already fitted does nothing. */
  setExpansion(choice: ExpansionChoice): void {
    this.expansionChoice = choice === 'auto' || EXPANSIONS.includes(choice) ? choice : 'auto';
    if (this.wantedExpansion() === this.memory.expansion) return;
    const wasActive = this.running || this.starting;
    this.stop();
    this.fitExpansion();
    this.reset();
    this.setStatus(`${EXPANSION_NAMES[this.memory.expansion]} fitted`);
    if (wasActive) void this.start();
  }

  /** The expansion chosen, or for `auto` the one the cartridge in the slot
   *  suits. */
  private wantedExpansion(): Expansion {
    if (this.expansionChoice !== 'auto') return this.expansionChoice;
    return autoExpansion(crc32(this.memory.cartridgeBytes()));
  }

  /** Choose what is plugged into the controller ports. */
  setControllers(choice: ControllerChoice): void {
    this.controllerChoice = CONTROLLER_KINDS.find(kind => kind === choice) ?? 'auto';
    this.fitControllers();
  }

  private fitControllers(): void {
    this.controllers.setKind(this.controllerChoice === 'auto'
      ? autoControllers(crc32(this.memory.cartridgeBytes())) : this.controllerChoice);
  }

  private fitExpansion(): void { this.memory.setExpansion(this.wantedExpansion()); }

  // ── Machine: lifecycle ───────────────────────────────────────────────

  loadROM(data: Uint8Array): void {
    this.memory.loadROM(data);
    this.setStatus('BIOS loaded');
  }

  /** Insert a cartridge. The caller resets the machine so the BIOS title screen
   *  hands control to the game. */
  insertCartridge(data: Uint8Array, name = ''): void {
    this.memory.insertCartridge(data);
    this.fitExpansion();
    this.fitControllers();
    this.cartridgeName = name;
  }

  /** Remove the cartridge. */
  ejectCartridge(): void {
    this.memory.removeCartridge();
    this.fitExpansion();
    this.fitControllers();
    this.cartridgeName = '';
  }

  /** Resolve the Memory-pane ROM region: the 8KB BIOS at &0000. */
  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    if (value === 'bios') return { data: this.memory.getRom(), baseAddr: 0x0000 };
    return null;
  }

  setBorderSize(mode: BorderMode): void {
    // The VDP always renders into the full framebuffer with the active area
    // centred; cropping is a pure display concern.
    const frac = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(CV_BORDER_LEFT * (1 - frac));
    const cropY = Math.round(CV_BORDER_TOP * (1 - frac));
    if (this.display) {
      this.display.setViewport(
        cropX, cropY,
        CV_SCREEN_WIDTH - cropX * 2,
        CV_SCREEN_HEIGHT - cropY * 2,
      );
    }
  }

  reset(): void {
    this.stop();
    this.cpu.powerOn();
    this.psg.reset();
    this.ay.reset();
    this.vdp.reset();
    this.nmiLine = false;
    this.memory.reset();
    this.controllers.reset();
    this.audio.reset();
    this.mixer.reset();
    this.resetFrameCount();
    this.needsDisplay = true;
    this.setStatus('Reset');
  }

  // start / stop / destroy / tick / runUntil live on BaseMachine.

  get hardwareColors(): HardwareColors | undefined { return this.vdp.visiblePalette; }
  protected framePixels(): Uint8Array { return this._pixels; }

  protected inTurbo(): boolean { return this.turbo; }

  /** The next line of the frame in progress to run (it carries over a stop). */
  private fLine = 0;

  /** Frame line 0 is the VDP's first active line; the frame interrupt comes
   *  at the end of line 191, the last. Each line is drawn when the CPU reaches its end. */
  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: CV_T_PER_LINE,
      linesPerFrame: this.timing.lines,
      displayStart: 0,
      note: 'line 0 is the first active line of the VDP; each line is drawn whole when the CPU reaches its end, so a VDP write shows from the line it is made in; the frame interrupt is the Z80 NMI, at the end of line 191',
    };
  }

  /**
   * Execute one field. Runs the CPU scanline by scanline; renders the 192
   * active lines; at the end of the active display raises the VDP frame flag,
   * which (with R1 interrupt-enable set) pulls INT low and takes the Z80 NMI.
   */
  protected runFrame(): void {
    const debugStep = this.needsInstructionChecks();
    const skipAudio = this.speedMultiplier !== 1;
    const lines = this.timing.lines;
    // A frame a stop left part-way carries on from the line it was in.
    if (!this.openFrame(this.timing.tPerFrame)) {
      this.activity.psgWrites = 0;
      this.activity.joyReads = 0;
      // Fill the whole buffer (incl. border) with the current backdrop.
      this._pixels32.fill(this.vdp.backdrop());
      this.controllers.field();
      this.fLine = 0;
    }
    this.portWatchHit = null;
    this.memWatchHit = null;

    const { controllers } = this;
    const ay = this.memory.expansion === 'sgm' ? this.ay : null;
    let lastAudioT = this.cpu.tStates;

    for (; this.fLine < lines; this.fLine++) {
      const line = this.fLine;
      const lineEnd = this.frameStartT + (line + 1) * CV_T_PER_LINE;

      while (this.cpu.tStates < lineEnd) {
        if (debugStep && this.checkStops(this.cpu.pc)) return this.leaveFrameOpen();

        if (debugStep) this.beforeInsn(this.cpu.pc);
        this.cpu.step();
        const stopped = debugStep && this.afterInsn();
        this.sampleNmi();
        if (controllers.irq && this.cpu.iff1 && !this.cpu.eiDelay && this.cpu.interrupt() > 0) controllers.acknowledge();

        if (!skipAudio) {
          const elapsed = this.cpu.tStates - lastAudioT;
          if (elapsed > 0) {
            this.mixer.accumulate(0, elapsed);
            this.mixer.generateSamples(this.audio, this.psg, true, null, ay);
            lastAudioT = this.cpu.tStates;
          }
        }
        // A watchpoint fired during the instruction: stop after the NMI was
        // sampled, so a resume carries on where a run would.
        if (stopped) return this.leaveFrameOpen();
      }

      controllers.line();

      // Render active scanlines into the centred active area.
      if (line < CV_ACTIVE_LINES) {
        const rowStart = (CV_BORDER_TOP + line) * CV_SCREEN_WIDTH + CV_BORDER_LEFT;
        this.vdp.renderScanline(this._pixels32, rowStart, line);
        // The VDP sets its frame flag at the end of the last active line.
        if (line === CV_ACTIVE_LINES - 1) {
          this.vdp.raiseFrameInterrupt();
          this.sampleNmi();
        }
      }
    }

    this.needsDisplay = true;
  }

  /** A stop part-way through a frame: the next call carries on in this line. */
  private leaveFrameOpen(): void {
    this.midFrame = true;
    this.needsDisplay = true;
  }

  /** Take the NMI on an inactive→active edge of the VDP INT line. The line
   *  drops when the handler reads the status port (or IE is cleared); a game
   *  that never acknowledges gets no further NMIs, as on real hardware. */
  private sampleNmi(): void {
    const line = this.vdp.interruptPending();
    if (line && !this.nmiLine) this.cpu.nmi();
    this.nmiLine = line;
  }

  // ── Machine: debug helpers ───────────────────────────────────────────

  disasmAt(pc: number): DisasmLine {
    const buf = new Uint8Array(8);
    for (let i = 0; i < 8; i++) buf[i] = this.memory.readByte((pc + i) & 0xFFFF);
    return { ...disasmOne(buf, 0), addr: pc };
  }

  /** Execution trace: BaseMachine's startTrace/stopTrace drive it and
   *  beforeInsn/afterInsn feed it (debug/z80/trace.ts). */
  protected override tracer = new Z80Trace(this);

  // ── Snapshot state (.cvstate) ──────────────────────────────────────────

  /** CRC-32 of the BIOS, for the snapshot header. */
  stateRomCrcs(): number[] { return [crc32(this.memory.getRom())]; }

  /** Write the machine's sections (see snapshots/colecovision-state.ts). The
   *  cartridge always travels with the state: the shell does not bring one
   *  back after a browser refresh. */
  saveState(w: StateWriter, _withMedia: boolean): void {
    this.completeFrame();
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameStartT); w.f64(this.frameEndT); w.f64(this.frameNumber);
      w.bool(this.nmiLine);
      w.bool(this.controllers.joystickMode);
    });
    w.section('MEM ', () => {
      this.memory.saveState(w);
      w.str(this.cartridgeName);
    });
    w.section('VDP ', () => this.vdp.saveState(w));
    w.section('PSG ', () => this.psg.saveState(w));
    if (this.memory.expansion === 'sgm') w.section('AY  ', () => this.ay.saveState(w));
  }

  /** Restore a state written by {@link saveState}. The frame loop must be
   *  stopped. */
  loadState(r: StateReader): void {
    this.cpu.loadState(r.section('CPU '));
    {
      const s = r.section('MACH');
      this.frameStartT = s.f64(); this.frameEndT = s.f64(); this.frameNumber = s.f64();
      this.nmiLine = s.bool();
      // The host's sticks and keys are whatever they are now.
      this.controllers.reset();
      this.controllers.setMode(s.bool());
    }
    {
      const s = r.section('MEM ');
      this.memory.loadState(s);
      this.cartridgeName = s.str();
      this.fitControllers();
      // Keep the Peripherals pane, and the next session, in step.
      const { expansion } = this.memory;
      if (this.wantedExpansion() !== expansion) {
        this.expansionChoice = expansion;
        this.host?.setTextSetting?.(EXPANSION_SETTING, expansion);
      }
    }
    this.vdp.loadState(r.section('VDP '));
    this.psg.loadState(r.section('PSG '));
    if (this.memory.expansion === 'sgm') this.ay.loadState(r.section('AY  '));
    else this.ay.reset();
    this.midFrame = false;
    this.clearInterrupts();
    this.audio.reset();
    this.mixer.reset();
    this.needsDisplay = true;
  }

  /** OCR the VDP screen against the BIOS font (the grid follows the VDP mode). */
  ocrScreenForMcp(_mode: OcrGridName | 'auto' = 'auto'): string {
    return this.screenText.ocr(this.vdp.vram, this.vdp.regs, this.vdp.mode(), this.memory.getRom());
  }

  /** Styled OCR (text + coloured HTML + match mask) for the TEXT overlay. */
  ocrScreenStyled(): OcrResult {
    return this.screenText.ocrStyled(
      this.vdp.vram, this.vdp.regs, this.vdp.mode(), this.memory.getRom(), this.vdp.palette);
  }

  /**
   * Blank the matched VDP character cells to their paper colour so the crisp
   * overlay glyphs replace the underlying bitmap. `mask` is row-major
   * `cols×rows`; cell width/x-origin follow the current VDP mode.
   */
  blankCells(mask: boolean[], cols: number, rows: number, paper?: number[]): void {
    const g = colecovisionTextGrid(this.vdp.mode());
    if (!g) return;
    const cellW = g.cellWidth, cellH = 8;
    const pal = this.vdp.palette;
    for (let row = 0; row < rows; row++) {
      const y0 = CV_BORDER_TOP + row * cellH;
      if (y0 + cellH > CV_SCREEN_HEIGHT) break;
      for (let col = 0; col < cols; col++) {
        if (!mask[row * cols + col]) continue;
        const x0 = CV_BORDER_LEFT + g.xOffset + col * cellW;
        if (x0 + cellW > CV_SCREEN_WIDTH) continue;
        const fill = pal[(paper ? paper[row * cols + col] : 0) & 0x0F];
        for (let y = 0; y < cellH; y++) {
          const b = (y0 + y) * CV_SCREEN_WIDTH + x0;
          this._pixels32.fill(fill, b, b + cellW);
        }
      }
    }
  }
}
