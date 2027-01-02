/**
 * EinsteinMachine — Tatung Einstein TC-01 orchestrator.
 *
 * The Einstein counterpart to `Spectrum` / `CpcMachine`: it owns the Z80, AY and
 * WD1770 (all reused unchanged), plus Einstein-specific parts — the TMS9929A VDP,
 * a Z80 CTC (the interrupt backbone), the AY-scanned keyboard and the paged
 * memory — and drives its own frame loop. Implements the shared `Machine`
 * interface so `emulator.ts`, the UI and the MCP server treat it like any machine.
 *
 * The 8KB MOS ROM is a boot monitor; the machine boots into it and loads Xtal
 * DOS (or BASIC, or a program) from a disk in drive A:. Each frame the CPU runs
 * a PAL field's worth of T-states; at the end of the active display the
 * TMS9929A raises its vblank, which the MOS polls (the TC-01's VDP /INT is not
 * wired to the CPU). The CPU's periodic interrupt comes from the Z80 CTC.
 *
 * Interrupt priority is the daisy chain MAME documents for this board —
 * keyboard, CTC, ADC, PIO, fire — so the keyboard outranks the CTC while the
 * ADC and fire button wait for the CTC to release the chain with RETI.
 *
 * Snapshots are zx84's own `.einstate` (`snapshots/einstein-state.ts`).
 */

import type { HardwareColors } from '@/display/recolor.ts';
import { Z80 } from '@/cores/z80.ts';
import { AY3891x } from '@/cores/ay-3-8910.ts';
import { WD179x } from '@/cores/wd179x.ts';
import { Tms9918a, EINSTEIN_PALETTES } from '@/cores/tms9918a.ts';
import { V9938, V9938_CYCLES_PER_LINE, V9938_HEIGHT } from '@/cores/v9938.ts';
import { V9938Raster } from '@/cores/v9938-raster.ts';
import { Z80Ctc } from '@/cores/z80-ctc.ts';
import { PIO_PORT_B, Z80Pio } from '@/cores/z80-pio.ts';
import { TapeDeck } from '@/media/tape/tap.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { Audio } from '@/audio.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { disasmOne, type DisasmLine } from '@/debug/z80/disasm.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import { Z80Trace } from '@/debug/z80/trace.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import {
  soundDeviceGains,
  type AuxRomRequest, type Machine, type MachineHost, type MachineKind, type MachineDescriptor, type BorderMode, type SettingsView,
} from '@/machines/machine.ts';
import { applyAySettings } from '@/machines/shared/ay-settings.ts';
import { resolveDriveCount } from '@/machines/shared/drive-count.ts';
import { einsteinDescriptor } from '@/machines/einstein/descriptor.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import { einsteinChips } from '@/machines/einstein/chip-dump.ts';
import { AnalogSticks, axisToRange } from '@/machines/shared/analog-stick.ts';
import { createEinsteinServices, type EinsteinServices } from '@/machines/einstein/services/index.ts';
import type { EinsteinModel } from '@/models.ts';
import type { OcrGridName, OcrResult } from '@/ocr/ocr.ts';
import { EinsteinScreenText } from '@/ocr/einstein.ts';
import { EinsteinV9938ScreenText } from '@/ocr/einstein256.ts';
import { EinsteinMemory } from '@/machines/einstein/einstein-memory.ts';
import { EinsteinKeyboard } from '@/machines/einstein/einstein-keyboard.ts';
import { installEinsteinMemoryHooks, wireEinsteinPortIO } from '@/machines/einstein/einstein-io.ts';
import { EinsteinSpeechUnit, einsteinSpeechRom } from '@/machines/einstein/speech-unit.ts';
import { createEinsteinConfig, type EinsteinConfig } from '@/machines/einstein/config.ts';
import { StartTyping } from '@/machines/shared/start-typing.ts';
import { Z80MachineBase } from '@/machines/shared/z80-machine-base.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import { readDskImage, writeDskImage } from '@/media/floppy/disk-state.ts';
import {
  EINSTEIN_AY_CLOCK, EINSTEIN_CPU_CLOCK, EINSTEIN_MAX_DRIVES, EINSTEIN_T_PER_FRAME,
  EINSTEIN_SCREEN_WIDTH, EINSTEIN_SCREEN_HEIGHT,
  EINSTEIN_BORDER_LEFT, EINSTEIN_BORDER_TOP,
  EINSTEIN_256_SCREEN_WIDTH, EINSTEIN_256_SCREEN_HEIGHT,
  EINSTEIN_256_BORDER_LEFT, EINSTEIN_256_BORDER_TOP,
  EINSTEIN_256_VDP_INT_VECTOR,
  EINSTEIN_INT_KEY, EINSTEIN_INT_ADC, EINSTEIN_INT_FIRE,
  EINSTEIN_KEY_INT_VECTOR, EINSTEIN_ADC_INT_VECTOR, EINSTEIN_FIRE_INT_VECTOR,
} from '@/machines/einstein/constants.ts';

/** PAL scanlines per field. */
const LINES_PER_FRAME = 313;

export class EinsteinMachine extends Z80MachineBase implements Machine {
  protected get audioChip(): AY3891x { return this.ay; }
  readonly kind: MachineKind = 'einstein';
  readonly model: EinsteinModel;
  readonly config: EinsteinConfig;
  /** Operator's panel (shell / MCP) — null when running headless. */
  host: MachineHost | null = null;
  /** The service surface (§3.3): the only way shell/UI/MCP reach internals. */
  readonly services: EinsteinServices;

  readonly cpu: Z80;
  readonly memory: EinsteinMemory;
  readonly ay: AY3891x;
  readonly fdc: WD179x;
  /** Video chip: TMS9929A on the TC-01, V9938 on the Einstein 256. */
  readonly vdp: Tms9918a | V9938;
  /** Lays the V9938's lines out in the buffer; null on the TC-01. */
  private readonly raster: V9938Raster | null;
  /** T-state the scanline in progress started at. */
  private lineStartT = 0;
  readonly ctc: Z80Ctc;
  /** Leftover CPU T-state (0/1) toward the next 2MHz CLK/TRG0-2 edge. */
  private ctcTrgPhase = 0;
  /** The TC-01's PIO: port A is the printer's, port B the user I/O socket. */
  readonly pio: Z80Pio | null;
  /** The speech synthesiser that plugs into the user I/O socket (TC-01). */
  readonly speech: EinsteinSpeechUnit | null;
  readonly keyboard: EinsteinKeyboard;
  readonly tape: TapeDeck;
  readonly mixer: AudioMixer;
  readonly audio: Audio;
  display: IScreenRenderer | null;

  /** Starts a disk that waits at the DOS prompt. */
  readonly startTyping = new StartTyping({
    // ALPHA LOCK is on after a reset, so the plain keys type capitals.
    key: (char, down) => {
      if (char === '\n') this.keyboard.handleKeyEvent('Enter', down);
      else this.keyboard.pressChar(char.toLowerCase(), down);
    },
    screen: () => this.ocrScreenForMcp(),
    // Drive 0's, last on the screen, with or without the cursor after it.
    prompt: /(?:^|\n)\s*0:[^\w\n]*\s*$/,
  });

  /** After a reset, which boots the disk in drive 0: type what starts it. */
  armBootTrap(kind: string, typed = ''): void {
    if (kind === 'disk' && typed) this.startTyping.start(typed);
  }

  /** Einstein 256: port 0x80 bit 0 lets the V9938's interrupt through; 0 masks
   *  it (Einstein 256 manual, appendix K), as the MOS does when it starts. */
  vdpIntEnabled = false;

  /** Keyboard / ADC / fire interrupt requests (EINSTEIN_INT_* bits). The
   *  keyboard request is held until port 0x20 is read, the ADC's until
   *  port 0x38 is read; fire is cleared when acknowledged. */
  boardIntPending = 0;
  /** Enabled sources — ports 0x20/0x21/0x25 bit0 clear = enabled. All
   *  masked at reset. */
  boardIntMask = 0;
  /** T-state at which an ADC conversion completes (INTR), or -1. */
  adcDoneAt = -1;
  /** TC-01 ADC0844: the MUX address being converted (b3-b0) and the last result. */
  adcChannel = 4;
  adcResult = 0x80;
  /** Einstein 256: the selection last written to the pseudo-ADC (0x38). */
  pseudoAdc = 0;
  /** The two joysticks, as the host drives them. */
  readonly sticks = new AnalogSticks(2);
  /** Something has moved the second joystick, so there is one in its socket. */
  private secondStick = false;

  /** Per-frame I/O activity for the status-bar LEDs. */
  readonly activity = { kbdReads: 0, fdcAccesses: 0, tapeReads: 0, ayWrites: 0 };
  bootDiskEnabled = true;
  /** How many of the two WD1772 drives are fitted (Drives pane choice). */
  driveCount = EINSTEIN_MAX_DRIVES;

  /** Screen-text OCR engine for the MCP `ocr` tool and the TEXT overlay. The
   *  TC-01's TMS9929A and the 256's V9938 draw the same MOS font but with
   *  different addressing, so each gets its own engine (chosen in the ctor). */
  readonly screenText: EinsteinScreenText | EinsteinV9938ScreenText;

  /** Per-model output geometry (TC-01 320×240, 256 576×240). */
  private readonly _screenW: number;
  private readonly _screenH: number;
  private readonly _borderL: number;
  private readonly _borderT: number;

  /** RGBA frame buffer + a Uint32 view for fast VDP writes. */
  private readonly _pixels: Uint8Array;
  private readonly _pixels32: Uint32Array;
  get pixels(): Uint8Array { return this._pixels; }

  get tStatesPerFrame(): number { return EINSTEIN_T_PER_FRAME; }

  constructor(model: EinsteinModel, display?: IScreenRenderer | null) {
    super();
    this.model = model;
    this.config = createEinsteinConfig(model);
    this.screenText = this.config.vdp === 'v9938'
      ? new EinsteinV9938ScreenText()
      : new EinsteinScreenText();
    this.cpu = new Z80();
    this.cpu.onInterrupt = (handler, nmi) => this.noteInterrupt(handler, nmi);
    this.memory = new EinsteinMemory({
      romSize: this.config.romSizeKB * 1024,
      romMirrored: this.config.romMirrored,
    });
    this.ay = new AY3891x(EINSTEIN_AY_CLOCK, 48000, 'ABC');
    this.fdc = new WD179x({
      statusBit7: 'motor-on',
      formatSectorsPerTrack: 10,
    });
    // The MOS polls the WD1770 for BUSY to *set* (command accepted) before
    // waiting for it to clear, so Type I commands must pulse BUSY.
    this.fdc.pulseBusy = true;
    this.vdp = this.config.vdp === 'v9938' ? new V9938() : new Tms9918a();
    this.ctc = new Z80Ctc();
    // Channels 0–2's external CLK/TRG pins are driven by the 2MHz system
    // clock (CPU clock / 2, MAME's ctc_trigger_callback) — delivered in bulk
    // from the run loop via triggerEdges (see ctcTrgPhase). Ch0/ch1 are the
    // 8251 baud-rate generators. The CTC's own device clock, which drives the timer-mode prescaler for
    // every channel, is the full undivided 4MHz CPU clock (Z80Ctc's default
    // inputClockDivide of 1 is already correct for that — do not halve it
    // here). The machine chains channel 2's zero-count to channel 3's
    // trigger (zc2 → trg3); channel 3 is the periodic interrupt source (IM 2).
    this.ctc.zcHandlers[2] = () => this.ctc.trigger(3);
    // The CTC heads the daisy chain and decodes RETI to leave service. The
    // board sources below it (MAME einstein.cpp's daisy devices) have no
    // under-service latch of their own, so they only watch the CTC's IEO.
    this.cpu.onReti = () => this.ctc.reti();
    this.pio = null;
    this.speech = null;
    if (model === 'einstein-tc01') {
      const pio = this.pio = new Z80Pio();
      const speech = this.speech = new EinsteinSpeechUnit();
      pio.inputs[PIO_PORT_B] = () => speech.read();
      pio.onLines = (port, levels, driven) => { if (port === PIO_PORT_B) speech.drive(levels, driven); };
    }
    this.keyboard = new EinsteinKeyboard(model);
    // CDT/TZX pulse timings are 3.5MHz-referenced; scale to the 4MHz Z80.
    this.tape = new TapeDeck(EINSTEIN_CPU_CLOCK);
    this.audio = new Audio();
    this.mixer = new AudioMixer(EINSTEIN_CPU_CLOCK);
    this.mixer.beeperGain = 0;   // no beeper
    this.mixer.ayGain = 1;
    this.display = display ?? null;

    if (this.config.vdp === 'v9938') {
      this._screenW = EINSTEIN_256_SCREEN_WIDTH;
      this._screenH = EINSTEIN_256_SCREEN_HEIGHT;
      this._borderL = EINSTEIN_256_BORDER_LEFT;
      this._borderT = EINSTEIN_256_BORDER_TOP;
    } else {
      this._screenW = EINSTEIN_SCREEN_WIDTH;
      this._screenH = EINSTEIN_SCREEN_HEIGHT;
      this._borderL = EINSTEIN_BORDER_LEFT;
      this._borderT = EINSTEIN_BORDER_TOP;
    }
    this._pixels = new Uint8Array(this._screenW * this._screenH * 4);
    this._pixels32 = new Uint32Array(this._pixels.buffer);
    this.raster = null;
    if (this.vdp instanceof V9938) {
      const cyclesPerT = V9938_CYCLES_PER_LINE * LINES_PER_FRAME / EINSTEIN_T_PER_FRAME;
      this.vdp.linePosition = () => Math.min(V9938_CYCLES_PER_LINE - 1,
        Math.max(0, (this.cpu.tStates - this.lineStartT) * cyclesPerT));
      this.raster = new V9938Raster(this.vdp, EINSTEIN_256_BORDER_LEFT, EINSTEIN_256_SCREEN_HEIGHT, V9938_HEIGHT);
    }

    installEinsteinMemoryHooks(this);
    wireEinsteinPortIO(this);

    this.services = createEinsteinServices(this);
  }

  attachHost(host: MachineHost): void { this.host = host; }

  get descriptor(): MachineDescriptor { return einsteinDescriptor(this.model); }
  /** The chips, for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return einsteinChips(this); }
  get frameWidth(): number { return this._screenW; }
  get frameHeight(): number { return this._screenH; }
  /** Nominal CPU clock (4 MHz). */
  get cpuClockHz(): number { return this.tape.cpuClock; }

  /** `.scr` export: the VDP's private VRAM *is* the screen. */
  screenExportBytes(): Uint8Array { return this.vdp.vram.slice(); }

  /** RAM export: the full 64K physical RAM image. */
  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.ramSnapshot(), filename: 'ram-64k.bin' };
  }

  /** Apply the Einstein-specific settings: the TMS9929A colour map (TC-01
   *  only — the 256's palette is V9938 register-controlled), the volumes, and
   *  whether the speech synthesiser is plugged in. */
  applySettings(view: SettingsView): void {
    if (this.vdp instanceof Tms9918a) {
      this.vdp.palette = EINSTEIN_PALETTES[view.get('einstein-color-map', 'accurate') as keyof typeof EINSTEIN_PALETTES];
    }
    this.audio.setVolume(view.get('volume', 70) / 100);
    applyAySettings(this.ay, view);
    const gains = soundDeviceGains(this.descriptor.ui.soundDevices, view);
    this.mixer.ayGain = gains.psg ?? 1;
    this.mixer.monoGain = gains.speech ?? 1;
    this.setSpeech(view.get('einstein-speech', false));
    this.bootDiskEnabled = view.get('einstein-xtaldos', true);
  }

  /** Plug the speech synthesiser in or pull it out. */
  setSpeech(on: boolean): void {
    const { speech } = this;
    if (!speech || on === speech.enabled) return;
    speech.enabled = on;
    speech.reset();
  }

  /** Built-in WD1772 drive settings, once per build, and the ROM of the speech
   *  synthesiser if it is plugged in. */
  prepare(view: SettingsView): AuxRomRequest[] {
    this.setSpeech(view.get('einstein-speech', false));
    this.bootDiskEnabled = view.get('einstein-xtaldos', true);
    this.driveCount = resolveDriveCount(view, 'einstein', EINSTEIN_MAX_DRIVES);
    for (let u = 0; u < this.fdc.connected.length; u++) this.fdc.connected[u] = u < this.driveCount;
    if (this.config.hasFDC) {
      this.fdc.writeProtect[0] = view.get('write-protect-a', false);
      this.fdc.writeProtect[1] = view.get('write-protect-b', false);
      this.fdc.forceReady[1] = view.get('drive-b-force-ready', false);
    }
    const { speech } = this;
    return speech?.enabled && !speech.chip.romLoaded ? [einsteinSpeechRom(speech)] : [];
  }

  // ── Machine: lifecycle ───────────────────────────────────────────────

  loadROM(data: Uint8Array): void {
    this.memory.loadROM(data);
    this.setStatus('ROM loaded');
  }

  /** Insert a parsed disk image into a WD1770 drive (disk support is a
   *  follow-up; the image is held so it is ready once wired end-to-end). */
  loadDisk(image: DskImage, unit = 0): void {
    this.fdc.insertDisk(image, unit);
  }

  setBorderSize(mode: BorderMode): void {
    // The VDP always renders into the full framebuffer with the active area
    // centred; cropping is a pure display concern.
    const frac = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(this._borderL * (1 - frac));
    const cropY = Math.round(this._borderT * (1 - frac));
    if (this.display) {
      this.display.setViewport(
        cropX, cropY,
        this._screenW - cropX * 2,
        this._screenH - cropY * 2,
      );
    }
  }

  reset(): void {
    this.stop();
    this.startTyping.cancel();
    this.cpu.powerOn();
    this.cpu.im = 2;              // the Einstein runs in interrupt mode 2
    this.ay.reset();
    this.fdc.reset();
    this.vdp.reset();
    this.raster?.reset();
    this.ctc.reset();
    this.ctcTrgPhase = 0;
    this.pio?.reset();
    this.speech?.reset();
    this.memory.reset();
    this.keyboard.reset();
    this.audio.reset();
    this.mixer.reset();
    this.vdpIntEnabled = false;
    this.boardIntPending = 0;
    this.boardIntMask = 0;
    this.adcDoneAt = -1;
    this.adcChannel = 4;
    this.adcResult = 0x80;
    this.pseudoAdc = 0;
    // Back to an empty second socket, unless its stick is being held over.
    this.secondStick = this.sticks.x(1) !== 0 || this.sticks.y(1) !== 0;
    this.resetFrameCount();
    this.needsDisplay = true;
    this.setStatus('Reset');
  }

  // start / stop / destroy / tick / runUntil live on BaseMachine.

  get hardwareColors(): HardwareColors | undefined { return this.vdp instanceof Tms9918a ? this.vdp.visiblePalette : undefined; }
  protected framePixels(): Uint8Array { return this._pixels; }

  protected inTurbo(): boolean { return this.turbo; }

  /** The next line of the frame in progress to run (it carries over a stop). */
  private fLine = 0;

  /** Frame line 0 is the VDP's first active line; the frame flag rises at the
   *  end of the last active one. Each line is drawn when the CPU reaches its
   *  end. */
  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: EINSTEIN_T_PER_FRAME / LINES_PER_FRAME,
      linesPerFrame: LINES_PER_FRAME,
      displayStart: 0,
      note: 'line 0 is the first active line of the VDP; the 4MHz PAL field is split evenly over 313 lines, so a line is a fractional ~255.6 cycles; each line is drawn whole when the CPU reaches its end, so a VDP write shows from the line it is made in; the frame flag rises at the end of the last active line (191, or 211 in the V9938\'s 212-line mode); the CTC interrupts run off the cycle count, not the raster',
    };
  }

  /**
   * Execute one PAL field. Runs the CPU scanline by scanline, advancing the CTC
   * timers and servicing IM 2 interrupts as they arm; renders the active lines;
   * at the end of the active display the VDP raises its frame flag — polled by
   * the MOS on the TC-01, and fed to the Z80 /INT (vector 0xFE, maskable via
   * port 0x80) on the Einstein 256.
   */
  protected runFrame(): void {
    const debugStep = this.needsInstructionChecks();
    const skipAudio = this.speedMultiplier !== 1;
    const vdp = this.vdp;
    const raster = this.raster;
    const is256 = vdp instanceof V9938;
    const speech = this.speech?.fitted ? this.speech : null;
    speech?.setAudioRate(this.audio.sampleRate);
    // Active lines rendered per frame: the V9938's R9 LN bit picks 192/212.
    const activeLines = is256 ? vdp.visibleHeight : 192;

    // A frame a stop left part-way carries on in the line it was in, whose
    // start-of-line VDP work is already done.
    let resumed = this.openFrame(EINSTEIN_T_PER_FRAME);
    if (!resumed) {
      this.activity.kbdReads = 0;
      this.activity.fdcAccesses = 0;
      this.activity.tapeReads = 0;
      this.activity.ayWrites = 0;
      if (is256) vdp.beginFrame();
      if (raster) raster.beginFrame(this._pixels32, activeLines);
      // Fill the whole buffer (incl. border) with the current backdrop.
      else this._pixels32.fill(vdp.backdrop());
      this.fLine = 0;
    }
    this.portWatchHit = null;
    this.memWatchHit = null;

    const tPerLine = EINSTEIN_T_PER_FRAME / LINES_PER_FRAME;
    let lastAudioT = this.cpu.tStates;
    let lastCtcT = this.cpu.tStates;

    for (; this.fLine < LINES_PER_FRAME; this.fLine++) {
      const line = this.fLine;
      const lineEnd = this.frameStartT + (line + 1) * tPerLine;
      this.lineStartT = lineEnd - tPerLine;
      if (is256 && !resumed) vdp.advanceScanline(line, LINES_PER_FRAME);
      resumed = false;

      while (this.cpu.tStates < lineEnd) {
        if (debugStep && this.checkStops(this.cpu.pc)) {
          // The frame stays open; the next call carries on in this line.
          this.midFrame = true;
          this.needsDisplay = true;
          return;
        }

        // EI suppresses interrupts for one instruction; step() itself resets
        // and re-arms eiDelay per-instruction (see core.ts), so a plain
        // post-step check is enough here.
        if (debugStep) this.beforeInsn(this.cpu.pc);
        this.cpu.step();
        const stopped = debugStep && this.afterInsn();

        // Advance CTC timers by the elapsed T-states.
        const dt = this.cpu.tStates - lastCtcT;
        if (dt > 0) {
          this.ctc.addCycles(dt);
          speech?.advance(dt);
          lastCtcT = this.cpu.tStates;
          // 2MHz CLK/TRG0-2: one active edge per two CPU T-states.
          const trg = this.ctcTrgPhase + dt;
          const edges = trg >> 1;
          this.ctcTrgPhase = trg & 1;
          if (edges > 0) {
            this.ctc.triggerEdges(0, edges);
            this.ctc.triggerEdges(1, edges);
            this.ctc.triggerEdges(2, edges);
          }
        }

        // An ADC0844 conversion finishing latches its result and raises the ADC
        // interrupt source (serviced below, under the CTC in the chain).
        if (this.adcDoneAt >= 0 && this.cpu.tStates >= this.adcDoneAt) {
          this.adcDoneAt = -1;
          this.adcResult = this.adcConvert(this.adcChannel);
          this.boardIntPending |= EINSTEIN_INT_ADC;
        }
        // The daisy chain in priority order — MAME's einstein_daisy_chain is
        // keyboard, CTC, ADC, (PIO), fire. The KEYBOARD sits ABOVE the CTC, so
        // a key press is serviced even while a CTC channel is under service
        // (its IEO low); only the ADC, the 256's V9938 and the fire button are
        // below the CTC and wait for its RETI. Taking one interrupt clears
        // IFF1, so the checks below it in this same pass find `iff1` false and
        // nothing else is entered.
        const board = this.boardIntPending & this.boardIntMask;
        if ((board & EINSTEIN_INT_KEY) !== 0 && this.cpu.iff1 && !this.cpu.eiDelay) {
          this.cpu.interruptWithVector(EINSTEIN_KEY_INT_VECTOR);
        }

        // Service a pending IM 2 interrupt from the CTC.
        if (this.ctc.interruptPending && this.cpu.iff1 && !this.cpu.eiDelay) {
          const vec = this.ctc.pendingVector();
          if (vec >= 0 && this.cpu.interruptWithVector(vec) > 0) this.ctc.acknowledge();
        }

        // ADC → (256: V9938) → fire, all below the CTC: inhibited while a CTC
        // channel is under service (its IEO low until RETI).
        if ((board !== 0 || (is256 && this.vdpIntEnabled && vdp.interruptPending()))
          && this.cpu.iff1 && !this.cpu.eiDelay && this.ctc.ieo) {
          if ((board & EINSTEIN_INT_ADC) !== 0) {
            this.cpu.interruptWithVector(EINSTEIN_ADC_INT_VECTOR);
          } else if (is256 && this.vdpIntEnabled && vdp.interruptPending()) {
            // Accepting the interrupt does not clear the V9938's F flag or INT
            // output; hardware holds both until the handler reads S0.
            this.cpu.interruptWithVector(EINSTEIN_256_VDP_INT_VECTOR);
          } else if ((board & EINSTEIN_INT_FIRE) !== 0
            && this.cpu.interruptWithVector(EINSTEIN_FIRE_INT_VECTOR) > 0) {
            this.boardIntPending &= ~EINSTEIN_INT_FIRE;
          }
        }

        if (!skipAudio) {
          const elapsed = this.cpu.tStates - lastAudioT;
          if (elapsed > 0) {
            this.mixer.accumulate(0, elapsed);
            this.mixer.generateSamples(this.audio, this.ay, true, speech);
            lastAudioT = this.cpu.tStates;
          }
        }

        // Stop on the instruction that tripped a watchpoint, once its cycles
        // have reached the CTC, with the frame open.
        if (stopped) {
          this.midFrame = true;
          this.needsDisplay = true;
          return;
        }
      }

      // Render active scanlines into the centred active area.
      if (raster) raster.drawLine(this._pixels32, line, activeLines, LINES_PER_FRAME);
      else if (line < activeLines) {
        const rowStart = (this._borderT + line) * this._screenW + this._borderL;
        (vdp as Tms9918a).renderScanline(this._pixels32, rowStart, line);
      }
      // The last active line has ended, which is when the TMS9929A sets F
      // (TI data manual 2.3.1). The V9938 data book gives no set point, only
      // that the chip is software-compatible with the TMS9918A and that the
      // bottom border follows straight after the 192 or 212 display lines.
      //
      // On the TC-01 the VDP INT line is NOT wired to the CPU (MAME
      // confirms) — the MOS polls the status flag. On the 256 the V9938's
      // INT is on the daisy chain (serviced above). Either way the CPU's
      // periodic interrupts also come from the Z80 CTC (4MHz-clocked timer
      // prescaler, ch2→ch3 chain), advanced by ctc.addCycles above.
      if (line === activeLines - 1) {
        if (is256) vdp.endActiveDisplay();
        else (vdp as Tms9918a).raiseFrameInterrupt();
      }
    }

    this.scanBoardInterrupts();
    this.fdc.tickFrame();   // motor spin-down / display-latch decay
    this.needsDisplay = true;
    this.startTyping.tick();
  }

  // ── Joysticks ─────────────────────────────────────────────────────────

  /** A host joystick direction (full deflection) or fire button. Player 1's
   *  fire is status bit 0, player 2's bit 1. */
  joystickPress(dir: string, pressed: boolean, player: number): void {
    if (player !== 0 && player !== 1) return;
    if (dir === 'fire') { this.keyboard.setJoystick(player === 0 ? 'fire1' : 'fire2', pressed); return; }
    if (player === 1) this.secondStick = true;
    this.sticks.press(dir, pressed, player);
  }

  /** A gamepad's proportional axis (-1 left/up … +1 right/down). */
  joystickAnalog(axis: 'x' | 'y', value: number, player: number): void {
    if (player !== 0 && player !== 1) return;
    if (player === 1 && value !== 0) this.secondStick = true;
    this.sticks.analog(axis, value, player);
  }

  /**
   * The TC-01's ADC0844 converting what MUX address `mux` selects (data sheet,
   * table 1). b2 set is one channel, b1-b0, against ground, or with b3 set too
   * against the last channel. b2 clear is the difference of a joystick's two
   * channels: b1 picks the joystick and b0 which of them is the negative one. A
   * difference below zero reads 0.
   */
  adcConvert(mux: number): number {
    const channel = mux & 3;
    if (!(mux & 4)) return Math.max(0, this.adcInput(channel) - this.adcInput(channel ^ 1));
    return Math.max(0, this.adcInput(channel) - (mux & 8 ? this.adcInput(3) : 0));
  }

  /**
   * The voltage on one of the TC-01's ADC channels: 0/1 are joystick
   * 1's X/Y, 2/3 joystick 2's (TC-01 Hardware Manual, page C.1). X reads 0 at
   * full left and 255 at full right, Y 255 at full up and 0 at full down: a
   * test on a real TC-01 gives over 250 for right and up, and under 5 for left
   * and down (Einstein Monthly, volume 1 number 3, page 13). Centred is half
   * scale, 0x80; that test's home-made adapter rested at 110 to 120.
   *
   * With no second joystick its channels read 0. That is a choice: nothing
   * found says what an empty socket reads, and the circuit diagram shows its
   * inputs joined to nothing else. Hustler adds the two joysticks together, and
   * its menu takes keys only if the sum of one at rest and one that is not there
   * counts as the middle, which 0 gives and a second centred stick does not.
   */
  adcInput(channel: number): number {
    const player = (channel >> 1) & 1;
    if (player === 1 && !this.secondStick) return 0;
    return (channel & 1)
      ? axisToRange(this.sticks.y(player), 0xFF, true)
      : axisToRange(this.sticks.x(player), 0xFF, false);
  }

  /** Joystick `player` as the 256's port bits 3-0, active low: b0 up, b1
   *  down, b2 left, b3 right (half deflection counts as pushed). */
  joystickDirBits(player: number): number {
    const x = this.sticks.x(player), y = this.sticks.y(player);
    let v = 0x0F;
    if (y <= -0.5) v &= ~0x01;
    if (y >= 0.5) v &= ~0x02;
    if (x <= -0.5) v &= ~0x04;
    if (x >= 0.5) v &= ~0x08;
    return v;
  }

  /**
   * Einstein 256 pseudo-ADC (port 0x38), which reads the digital sticks the way
   * the TC-01 reads analogue ones. The control register takes 4-7 for channels
   * 0-3, laid out as in {@link adcInput}. A stick reads 0 at left or down, 127
   * centred and 255 at right or up, "no other values returned" (Einstein 256
   * Owners Manual, pages 105 and xl). The manual lists no other selections;
   * they read as centred.
   *
   * The manual calls the stick on channels 0-1 joystick 2. It is player 1's
   * here, because it is the one that programs written for the TC-01 read first.
   */
  pseudoAdcRead(): number {
    const selection = this.pseudoAdc & 7;
    if (selection < 4) return 127;
    const channel = selection - 4;
    const player = channel >> 1;
    const deflection = (channel & 1) ? -this.sticks.y(player) : this.sticks.x(player);
    return deflection >= 0.5 ? 255 : deflection <= -0.5 ? 0 : 127;
  }

  /** The 50Hz keyboard scan (MAME keyboard_timer_callback): a key down on
   *  any line selected through AY port A raises the keyboard interrupt; a
   *  held joystick fire button raises the fire interrupt. */
  scanBoardInterrupts(): void {
    if (this.keyboard.readColumns() !== 0xFF) this.boardIntPending |= EINSTEIN_INT_KEY;
    if ((this.keyboard.statusByte() & 0x03) !== 0x03) this.boardIntPending |= EINSTEIN_INT_FIRE;
  }

  // ── Snapshot state (.einstate) ─────────────────────────────────────────

  /** CRC-32 of the MOS ROM, for the snapshot header. */
  stateRomCrcs(): number[] { return [crc32(this.memory.getRom())]; }

  /**
   * Write the machine's sections of a `.einstate` (see
   * snapshots/einstein-state.ts): the drive count first, so a restore can
   * refuse a mismatch before it changes anything, then the CPU, the frame grid
   * and board latches, RAM, VDP, PSG, keyboard latches, CTC, the mounted disks
   * (only `withMedia`), the WD1770, and on the TC-01 the PIO and the speech
   * synthesiser.
   */
  saveState(w: StateWriter, withMedia: boolean): void {
    this.completeFrame();
    const speech = this.speech?.fitted ? this.speech : null;
    w.section('CONF', () => { w.u8(this.driveCount); w.bool(speech !== null); });
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameStartT); w.f64(this.frameEndT); w.f64(this.frameNumber);
      w.u8(this.ctcTrgPhase);
      w.bool(!this.vdpIntEnabled); // port 0x80 bit 0 clear
      w.u8(this.boardIntPending); w.u8(this.boardIntMask);
      w.f64(this.adcDoneAt);
      // The TC-01's ADC0844: the channel a conversion is on, the result latched
      // for the next port-0x38 read, and the 256's pseudo-ADC selection. Without
      // these a restore reports a stale stick reading (and the wrong axis) until
      // the guest starts its next conversion.
      w.u8(this.adcChannel); w.u8(this.adcResult); w.u8(this.pseudoAdc);
      w.bool(this.secondStick);
    });
    w.section('MEM ', () => this.memory.saveState(w));
    w.section('VDP ', () => this.vdp.saveState(w));
    w.section('PSG ', () => this.ay.saveState(w));
    w.section('KBD ', () => this.keyboard.saveState(w));
    w.section('CTC ', () => this.ctc.saveState(w));
    w.section('MEDA', () => {
      w.bool(withMedia);
      if (!withMedia) return;
      const drives = this.services.disks.drives;
      for (let u = 0; u < 2; u++) {
        const image = this.fdc.getDiskImage(u);
        w.bool(image !== null);
        if (!image) continue;
        w.str(drives.find(d => d.id === (u === 0 ? 'a' : 'b'))?.mediaName ?? '');
        w.bool(this.fdc.writeProtect[u]);
        writeDskImage(w, image);
      }
    });
    w.section('FDC ', () => this.fdc.saveState(w));
    if (this.pio) { const { pio } = this; w.section('PIO ', () => pio.saveState(w)); }
    if (speech) w.section('SPCH', () => speech.saveState(w));
  }

  /** Restore a state written by {@link saveState}. The frame loop must be
   *  stopped. Throws before changing anything if the drive count differs, or it
   *  needs the speech synthesiser and that has no ROM. */
  loadState(r: StateReader): void {
    const conf = r.section('CONF');
    const drives = conf.u8();
    if (drives !== this.driveCount) {
      const n = (k: number) => (k === 1 ? 'one drive' : `${k} drives`);
      throw new Error(`This snapshot was saved with ${n(drives)} fitted and this Einstein has ${n(this.driveCount)}; change it in the Drives pane and load it again`);
    }
    // A state from before the synthesiser could be fitted says nothing of it.
    if (conf.remaining > 0 && this.speech) {
      const fitted = conf.bool();
      if (fitted && !this.speech.chip.romLoaded) {
        throw new Error('This snapshot was saved with the speech synthesiser: fit it in the Peripherals pane and load it again');
      }
      if (fitted !== this.speech.enabled) {
        this.setSpeech(fitted);
        this.host?.setFlagSetting?.('einstein-speech', fitted);
      }
    }
    this.cpu.loadState(r.section('CPU '));
    {
      const s = r.section('MACH');
      this.frameStartT = s.f64(); this.frameEndT = s.f64(); this.frameNumber = s.f64();
      this.ctcTrgPhase = s.u8() & 1;
      this.vdpIntEnabled = !s.bool();
      this.boardIntPending = s.u8(); this.boardIntMask = s.u8();
      this.adcDoneAt = s.f64();
      this.adcChannel = s.u8() & 0x0F; this.adcResult = s.u8(); this.pseudoAdc = s.u8();
      // A state from before this was kept is taken as having no second stick.
      this.secondStick = s.remaining > 0 && s.bool();
    }
    this.memory.loadState(r.section('MEM '));
    this.vdp.loadState(r.section('VDP '));
    this.ay.loadState(r.section('PSG '));
    this.keyboard.loadState(r.section('KBD '));
    this.ctc.loadState(r.section('CTC '));
    {
      // The disks go in before the FDC, whose transfer in flight finds its
      // track and sector in them.
      const s = r.section('MEDA');
      if (s.bool()) {
        const disks = this.services.disks;
        for (let u = 0; u < 2; u++) {
          const id = u === 0 ? 'a' : 'b';
          if (!s.bool()) {
            if (u < this.driveCount) disks.eject(id);
            continue;
          }
          const name = s.str();
          const protect = s.bool();
          const image = readDskImage(s);
          disks.insert(id, image, name);
          disks.setWriteProtect(id, protect);
        }
      }
    }
    this.fdc.loadState(r.section('FDC '));
    if (this.pio) {
      if (r.peekSection('PIO ')) this.pio.loadState(r.section('PIO '));
      else this.pio.reset();
    }
    if (this.speech) {
      this.speech.reset();
      if (r.peekSection('SPCH')) this.speech.loadState(r.section('SPCH'));
    }

    // What the state does not hold: the host's keys (released above), the
    // audio pipeline, and nothing is part-way through a frame.
    this.midFrame = false;
    this.clearInterrupts();
    this.audio.reset();
    this.mixer.reset();
    this.needsDisplay = true;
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

  ocrScreenForMcp(_mode: OcrGridName | 'auto' = 'auto'): string {
    // Recover the screen text from the VDP by matching each cell against the MOS
    // ROM font (the grid is fixed by the VDP mode, so `mode` is advisory).
    const rom = this.memory.getRom();
    if (this.vdp instanceof V9938) {
      return (this.screenText as EinsteinV9938ScreenText).ocr(this.vdp.vram, this.vdp.regs, this.vdp.mode(), rom);
    }
    return (this.screenText as EinsteinScreenText).ocr(this.vdp.vram, this.vdp.regs, this.vdp.mode(), rom);
  }

  /** Styled OCR (text + coloured HTML + match mask) for the TEXT overlay. */
  ocrScreenStyled(): OcrResult {
    const rom = this.memory.getRom();
    if (this.vdp instanceof V9938) {
      return (this.screenText as EinsteinV9938ScreenText).ocrStyled(this.vdp.vram, this.vdp.regs, this.vdp.mode(), rom, this.vdp.pens);
    }
    return (this.screenText as EinsteinScreenText).ocrStyled(this.vdp.vram, this.vdp.regs, this.vdp.mode(), rom, this.vdp.palette);
  }

  /** Resolve the Memory-pane ROM region: the MOS ROM at &0000. */
  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    if (value === 'rom0') return { data: this.memory.getRom(), baseAddr: 0x0000 };
    return null;
  }

  /**
   * Where a `cols×rows` text grid lands in the framebuffer, in buffer pixels —
   * the box `blankCells` paints into, and the one the TEXT overlay has to sit
   * over. On the TC-01 cells are 6×8 at the active-area origin. On the 256 the
   * GRAPHIC 2 field is pixel-doubled to 512 and vertically centred in the
   * 212-line window, so each source cell spans 12×8 and the field starts ten
   * lines down; on top of that the V9938's R18 display adjust shifts the whole
   * picture, and MOS 2.1 sets it — the text is painted six source pixels right
   * of where its VRAM says, which is one whole character cell.
   */
  ocrFieldBox(cols: number, rows: number): { x: number; y: number; width: number; height: number } {
    if (!(this.vdp instanceof V9938)) {
      return { x: this._borderL, y: this._borderT, width: cols * 6, height: rows * 8 };
    }
    const vdp = this.vdp;
    return {
      x: this._borderL + vdp.displayShiftX,
      y: this.raster!.top(vdp.visibleHeight) + vdp.displayShiftY,
      width: cols * 12,
      height: rows * 8,
    };
  }

  /**
   * Blank the matched character cells in the framebuffer to their paper colour
   * so the crisp overlay glyphs replace the underlying bitmap. `mask` is
   * row-major `cols×rows`; the cells are the ones `ocrFieldBox` describes.
   */
  blankCells(mask: boolean[], cols: number, rows: number, paper?: number[]): void {
    const cellH = 8;
    if (this.vdp instanceof V9938) {
      const pens = this.vdp.pens;
      const cellW = 12;   // 6 source px doubled
      const field = this.ocrFieldBox(cols, rows);
      for (let row = 0; row < rows; row++) {
        const y0 = field.y + row * cellH;
        if (y0 + cellH > this._screenH) break;
        for (let col = 0; col < cols; col++) {
          if (!mask[row * cols + col]) continue;
          const x0 = field.x + col * cellW;
          if (x0 + cellW > this._screenW) continue;
          const fill = pens[(paper ? paper[row * cols + col] : 0) & 0x0F];
          for (let y = 0; y < cellH; y++) {
            const base = (y0 + y) * this._screenW + x0;
            this._pixels32.fill(fill, base, base + cellW);
          }
        }
      }
      return;
    }
    const cellW = 6;
    const pal = this.vdp.palette;
    for (let row = 0; row < rows; row++) {
      const y0 = this._borderT + row * cellH;
      if (y0 + cellH > this._screenH) break;
      for (let col = 0; col < cols; col++) {
        if (!mask[row * cols + col]) continue;
        const x0 = this._borderL + col * cellW;
        if (x0 + cellW > this._screenW) continue;
        const fill = pal[(paper ? paper[row * cols + col] : 0) & 0x0F];
        for (let y = 0; y < cellH; y++) {
          const base = (y0 + y) * this._screenW + x0;
          this._pixels32.fill(fill, base, base + cellW);
        }
      }
    }
  }
}
