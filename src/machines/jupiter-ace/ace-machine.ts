/**
 * JupiterAceMachine — the Jupiter Ace orchestrator.
 *
 * A Z80A at 3.25 MHz, 8KB FORTH ROM, 3KB of RAM (1KB video + 1KB char + 1KB
 * main) and the Ace's own ULA: a 32×24 monochrome text generator with an
 * 8×5 keyboard scan and a cassette port, all on ULA port 0xFE. The ULA pulls
 * /INT low once per frame (50 Hz), serviced in interrupt mode 1 by the ROM.
 *
 * The Ace's only sound hardware is a piezo buzzer: a flip-flop set by any
 * write to the ULA port and cleared by any read, which the FORTH BEEP word
 * (0x0BA0) alternates to make a tone — there is no automatic key click. It
 * is mixed through the shared beeper path. There is no disk and no
 * cartridge — `disks` is null. Snapshots are zx84's own `.acestate`
 * (`snapshots/ace-state.ts`), and xAce's `.ace` loads too.
 */

import type { HardwareColors } from '@/display/recolor.ts';
import { Z80 } from '@/cores/z80.ts';
import { AY3891x } from '@/cores/ay-3-8910.ts';
import { TapeDeck } from '@/media/tape/tap.ts';
import { LoaderDetector } from '@/media/tape/loader-detector.ts';
import { Audio } from '@/audio.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  Machine, MachineHost, MachineKind, MachineDescriptor, BorderMode,
  SettingsView, AuxRomRequest,
} from '@/machines/machine.ts';
import { aceDescriptor } from './descriptor.ts';
import { createAceServices, type AceServices } from './services/index.ts';
import type { JupiterAceModel } from './models.ts';
import { AceMemory, type AceRamPackKB } from './ace-memory.ts';
import { AceKeyboard } from './keyboard.ts';
import { AceTapeRecorder } from './ace-tape-save.ts';
import { AceUla } from './ula.ts';
import { installAceMemoryHooks, wireAcePortIO } from './io.ts';
import type { OcrGridName, OcrResult } from '@/ocr/ocr.ts';
import { aceOcrResult, aceScreenCells, aceScreenText } from '@/ocr/jupiter-ace.ts';
import { Z80MachineBase } from '@/machines/shared/z80-machine-base.ts';
import { linesAt, StartTyping } from '@/machines/shared/start-typing.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import type { AceSnapshot } from './snapshots/ace-snapshot.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import { Z80Trace } from '@/debug/z80/trace.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import { aceChips } from './chip-dump.ts';
import {
  ACE_CPU_CLOCK, ACE_T_PER_FRAME, ACE_T_PER_LINE, ACE_LINES_PER_FRAME, ACE_ACTIVE_LINES,
  ACE_INT_BUS, ACE_INT_LENGTH_T, ACE_SCREEN_WIDTH, ACE_SCREEN_HEIGHT,
  ACE_BORDER_LEFT, ACE_BORDER_TOP,
} from './constants.ts';

/** PAL scanlines per field. */
const LINES_PER_FRAME = ACE_LINES_PER_FRAME;
/** Active display lines (24 character rows × 8 scanlines). */
const ACTIVE_LINES = ACE_ACTIVE_LINES;

/** Little-endian RGBA: opaque white paper / opaque black ink. */
const PAPER = 0xffffffff;
const INK = 0xff000000;

/** The input line, the last row of the screen, with nothing typed in it: a blank
 *  and then the cursor, whose top bit is set. FORTH shows no other prompt. */
const INPUT_ROW = 23 * 32;
const EMPTY_INPUT = /^ \[cursor\] *$/;

/** Settings value ('none' | '16k' | '48k') → pack size. Unknown values fall
 *  back to the default (the 48K pack). */
function parseAceRamPack(value: string): AceRamPackKB {
  if (value === 'none') return 0;
  if (value === '16k') return 16;
  return 48;
}

export class JupiterAceMachine extends Z80MachineBase implements Machine {
  /** The Ace has no PSG; this dormant AY exists only to satisfy the shared
   *  `audioChip` requirement — it is never wired to anything (see zx8x). */
  protected get audioChip(): AY3891x { return this.ay; }
  readonly kind: MachineKind = 'jupiter-ace';
  readonly model: JupiterAceModel;
  /** Operator's panel (shell / MCP) — null when running headless. */
  host: MachineHost | null = null;
  /** The service surface: the only way shell/UI/MCP reach internals. */
  readonly services: AceServices;

  readonly cpu: Z80;
  readonly memory: AceMemory;
  readonly keyboard: AceKeyboard;
  readonly ula: AceUla;
  /** Pulse-level cassette deck (TAP/TZX/CSW), EAR bit sampled on port 0xFE. */
  readonly tape: TapeDeck;
  /** The other direction: times the MIC line so a SAVE can be recovered as a
   *  .tap. The ROM's own SAVE routine drives it — nothing is trapped. */
  readonly tapeRecorder = new AceTapeRecorder();
  readonly loaderDetector = new LoaderDetector();
  /** T-state of the last deck advance, for sub-instruction tape catch-up. */
  tapeLastAdvanceT = 0;
  /** "Turbo while loading" setting — run the real loader code faster. */
  tapeTurboEnabled = true;
  /** Tape-turbo engagement state (see runFrame's tail) — feeds inTurbo(). */
  tapeTurboActive = false;
  private tapeTurboCooldown = 0;
  /** Dormant — the Ace has no PSG (see audioChip). */
  readonly ay: AY3891x;
  readonly mixer: AudioMixer;
  readonly audio: Audio;
  display: IScreenRenderer | null;

  /** Types what starts a program from the software library. */
  private readonly startTyping = new StartTyping({
    key: (char, down) => { if (down) this.keyboard.charDown(char); else this.keyboard.charUp(char); },
    screen: () => this.inputRow(),
    prompt: EMPTY_INPUT,
    loading: () => this.tapeTurboCooldown > 0,
  });

  /** Per-frame I/O activity for the status-bar LEDs / tape progress. */
  readonly activity = {
    ulaReads: 0,
    tapePolls: 0,
    earReads: 0,
    beeperToggled: false,
    loaderDetected: false,
  };

  /** RGBA frame buffer + a Uint32 view for fast ULA writes. */
  private readonly _pixels = new Uint8Array(ACE_SCREEN_WIDTH * ACE_SCREEN_HEIGHT * 4);
  private readonly _pixels32 = new Uint32Array(this._pixels.buffer);
  get pixels(): Uint8Array { return this._pixels; }

  get tStatesPerFrame(): number { return ACE_T_PER_FRAME; }

  constructor(model: JupiterAceModel, display?: IScreenRenderer | null) {
    super();
    this.model = model;
    this.cpu = new Z80();
    this.cpu.onInterrupt = (handler, nmi) => this.noteInterrupt(handler, nmi);
    this.memory = new AceMemory();
    this.keyboard = new AceKeyboard();
    this.ula = new AceUla(this.keyboard);
    this.tape = new TapeDeck(ACE_CPU_CLOCK);
    this.ay = new AY3891x(ACE_CPU_CLOCK, 48000, 'ABC');
    this.audio = new Audio();
    this.mixer = new AudioMixer(ACE_CPU_CLOCK);
    this.mixer.beeperGain = 1;  // the buzzer is the Ace's only sound
    this.mixer.ayGain = 0;      // no PSG
    this.display = display ?? null;

    installAceMemoryHooks(this);
    wireAcePortIO(this);

    this.tape.onPlayStateChange = () => {
      // Any transport boundary invalidates the detector's run of in-shape
      // reads: without this a stop/start straddles the counters and the next
      // poll continues a run that began before the tape moved.
      this.loaderDetector.onTapePlayStateChange();
      // The port handler clears tapeActive on its next read anyway (it calls
      // advanceTapeTo first), but clear it here too so nothing can sample a
      // stale EAR level between the stop and that read.
      if (!this.tape.playing || this.tape.paused) this.ula.tapeActive = false;
    };

    this.services = createAceServices(this);
  }

  attachHost(host: MachineHost): void { this.host = host; }

  get descriptor(): MachineDescriptor { return aceDescriptor(this.model); }
  get frameWidth(): number { return ACE_SCREEN_WIDTH; }
  get frameHeight(): number { return ACE_SCREEN_HEIGHT; }
  /** Nominal CPU clock (3.25 MHz). */
  get cpuClockHz(): number { return this.tape.cpuClock; }

  /** RAM export: video RAM + char RAM + main RAM (the Ace's 3KB of RAM). */
  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.ramSnapshot(), filename: 'jupiter-ace-ram.bin' };
  }

  applySettings(view: SettingsView): void {
    this.memory.setRamPack(parseAceRamPack(view.get('ace-ram-pack', '48k')));
    this.tapeTurboEnabled = view.get('tape-turbo-load', true);
    this.audio.setVolume(view.get('volume', 70) / 100);
  }

  /**
   * The shell runs prepare() after construction but before the system ROM is
   * installed and reset runs — the RAM pack must be mapped by then, because
   * the FORTH ROM probes the expansion at boot and sets RAMTOP accordingly.
   */
  prepare(view: SettingsView): AuxRomRequest[] {
    this.applySettings(view);
    return [];
  }

  // ── Machine: lifecycle ───────────────────────────────────────────────

  loadROM(data: Uint8Array): void {
    this.memory.loadROM(data);
    this.setStatus('ROM loaded');
  }

  /** The Ace has no disk drive; accept the call so the media layer stays
   *  uniform, but there is nowhere to insert it. */
  loadDisk(_image: unknown, _unit = 0): void {}

  /** Resolve the Memory-pane regions: ROM, video RAM, char RAM, main RAM and
   *  the RAM pack when one is fitted. */
  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    switch (value) {
      case 'rom0': return { data: this.memory.getRom(), baseAddr: 0x0000 };
      case 'vram': return { data: this.memory.getVram(), baseAddr: 0x2400 };
      case 'charram': return { data: this.memory.getCharRam(), baseAddr: 0x2C00 };
      case 'ram': return { data: this.memory.getRamBank(0), baseAddr: 0x3C00 };
      case 'expansion': {
        const pack = this.memory.getRamPack();
        return pack ? { data: pack, baseAddr: 0x4000 } : null;
      }
      default: return null;
    }
  }

  /**
   * Advance the tape to the current cpu.tStates and update the ULA EAR bit.
   * Called from the port-in handler (for sub-instruction accuracy) and from
   * the main loop (to catch up after each instruction).
   */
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

  setBorderSize(mode: BorderMode): void {
    // The ULA always renders into the full framebuffer with the active area
    // centred; cropping is a pure display concern.
    const frac = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(ACE_BORDER_LEFT * (1 - frac));
    const cropY = Math.round(ACE_BORDER_TOP * (1 - frac));
    if (this.display) {
      this.display.setViewport(
        cropX, cropY,
        ACE_SCREEN_WIDTH - cropX * 2,
        ACE_SCREEN_HEIGHT - cropY * 2,
      );
    }
  }

  /** The last row of the screen, with the cursor spelt out. */
  private inputRow(): string {
    return Array.from(this.memory.getVram().subarray(INPUT_ROW, INPUT_ROW + 32),
      code => (code & 0x80 ? '[cursor]' : code ? String.fromCharCode(code) : ' ')).join('');
  }

  /** Type `typed`, a line at a time, as FORTH is ready for each
   *  (Machine.armBootTrap). */
  armBootTrap(_kind: string, typed = ''): void { this.startTyping.start(linesAt(EMPTY_INPUT, typed)); }

  reset(): void {
    this.stop();
    this.cpu.powerOn();
    this.memory.reset();
    this.startTyping.cancel();
    this.keyboard.reset();
    this.loaderDetector.reset();
    this.ula.tapeActive = false;
    this.ula.micBit = 0;
    this.ula.buzzerBit = 0;
    this.tapeRecorder.reset();
    this.tapeTurboActive = false;
    this.tapeTurboCooldown = 0;
    this.mixer.prevBeeperBit = 0;
    this.audio.reset();
    this.mixer.reset();
    this.resetFrameCount();
    this.needsDisplay = true;
    this.setStatus('Reset');
  }

  // start / stop / destroy / tick / runUntil live on BaseMachine.

  get hardwareColors(): HardwareColors | undefined { return [INK, PAPER]; }
  protected framePixels(): Uint8Array { return this._pixels; }

  /** Manual turbo, or the automatic tape-loading turbo. */
  protected inTurbo(): boolean { return this.turbo || this.tapeTurboActive; }

  // ── Beam ───────────────────────────────────────────────────────────────

  /** The next line of the frame in progress to run (it carries over a stop). */
  private fLine = 0;
  /** The ULA holds /INT low for ACE_INT_LENGTH_T each frame, starting when
   *  the active area ends. If the CPU is masking interrupts (DI), the pulse
   *  is lost until the next frame; a retry within the window covers EI's
   *  one-instruction delay and HALT wake-up. Fields, so a stop inside the
   *  window carries it over. */
  private intPending = false;
  private intWindowEnd = 0;

  /** Frame line 0 is the ULA's first active line (MAME's line 56); the /INT
   *  pulse starts with line 192. Each line is drawn when the CPU reaches its
   *  end. */
  beam(): BeamPos { return this.gridBeam(); }

  /** The frame interrupt as the debugger shows it: the line the frame loop is
   *  on, and whether this frame's /INT pulse is still waiting for the CPU. */
  get frameInterrupt(): { line: number; waiting: boolean } {
    return { line: this.fLine, waiting: this.intPending && this.cpu.tStates < this.intWindowEnd };
  }

  /** The chips, for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return aceChips(this); }

  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: ACE_T_PER_LINE,
      linesPerFrame: LINES_PER_FRAME,
      displayStart: 0,
      note: 'line 0 is the first of the 192 active lines and /INT is held low for the 8 lines from line 192; each line is drawn whole when the CPU reaches its end, so the position of the picture within a line is not modelled and a video RAM write shows from the line it is made in',
    };
  }

  /**
   * Execute one PAL field. Runs the CPU scanline by scanline from the first
   * active line; renders the 192 active lines; the ULA's /INT pulse is
   * asserted during vertical sync just after the active area (MAME: scanline
   * 248, immediately below its 56..247 display window) and serviced in
   * interrupt mode 1 (RST 38h). The ROM's frame work therefore runs in the
   * blanking interval, not racing the beam down the screen.
   */
  protected runFrame(): void {
    const debugStep = this.needsInstructionChecks();
    // A frame a stop left part-way carries on from the line it was in, whose
    // start-of-line work is already done.
    let resumed = this.openFrame(ACE_T_PER_FRAME);
    if (!resumed) {
      this.startTyping.tick();
      // Apply any deferred combo keys (modifier was pressed last frame).
      this.keyboard.processPending();
      // Reset activity counters for this frame.
      this.activity.ulaReads = 0;
      this.activity.tapePolls = 0;
      this.activity.earReads = 0;
      this.activity.beeperToggled = false;
      this.activity.loaderDetected = false;
      // Paper fills the whole buffer — the Ace border is always paper-white.
      this._pixels32.fill(PAPER);
      this.intPending = false;
      this.fLine = 0;
    }
    this.portWatchHit = null;
    this.memWatchHit = null;
    // While the tape plays this is where the deck already is.
    this.tapeLastAdvanceT = this.cpu.tStates;

    const skipAudio = this.speedMultiplier !== 1 || this.tapeTurboActive;

    const tPerLine = ACE_T_PER_FRAME / LINES_PER_FRAME;
    let lastAudioT = this.cpu.tStates;
    let broke = false;

    for (; this.fLine < LINES_PER_FRAME; this.fLine++) {
      const line = this.fLine;
      const lineEnd = this.frameStartT + (line + 1) * tPerLine;
      if (line === ACTIVE_LINES && !resumed) {
        this.intPending = this.cpu.interruptWithVector(ACE_INT_BUS) === 0;
        this.intWindowEnd = this.cpu.tStates + ACE_INT_LENGTH_T;
      }
      resumed = false;

      while (this.cpu.tStates < lineEnd) {
        if (debugStep && this.checkStops(this.cpu.pc)) {
          broke = true;
          break;
        }

        // EI suppresses interrupts for one instruction; step() itself resets
        // and re-arms eiDelay per-instruction, so a plain post-step check is
        // enough here.
        if (debugStep) this.beforeInsn(this.cpu.pc);
        this.cpu.step();
        const stopped = debugStep && this.afterInsn();

        // Pending interrupt: /INT is only held low for the pulse window. If EI
        // re-enables interrupts within it, fire; after the window closes the
        // interrupt is lost until the next frame.
        if (this.intPending) {
          if (this.cpu.tStates >= this.intWindowEnd) {
            this.intPending = false;
          } else if (this.cpu.iff1) {
            if (this.cpu.interruptWithVector(ACE_INT_BUS) > 0) this.intPending = false;
          }
        }

        // Advance tape playback and update the ULA EAR bit (catches up any
        // T-states not already advanced by the port-in handler).
        if (this.tape.playing && !this.tape.paused) this.advanceTapeTo();

        // Accumulate buzzer duty and generate audio samples. In turbo the
        // per-instruction mixer work dominates and the sound would be
        // unrecognisable anyway — zero the accumulator so it stays in sync.
        if (!skipAudio) {
          const elapsed = this.cpu.tStates - lastAudioT;
          if (elapsed > 0) {
            this.mixer.accumulate(this.ula.buzzerBit, elapsed);
            this.mixer.generateSamples(this.audio, null, false);
            lastAudioT = this.cpu.tStates;
          }
        }

        // Stop on the instruction that tripped a watchpoint, once the
        // interrupt it let in is taken, so the frame carries on exactly.
        if (stopped) {
          broke = true;
          break;
        }
      }
      if (broke) {
        // The frame stays open; the next call carries on in this line.
        this.midFrame = true;
        this.needsDisplay = true;
        return;
      }

      // Render active scanlines into the centred active area.
      if (line < ACTIVE_LINES) {
        this.renderScanline(ACE_BORDER_TOP + line, line);
      }
    }

    if (skipAudio) this.mixer.discardPending();

    // Tape turbo: while the tape is genuinely being consumed (the loader is
    // polling the ULA), run the real loading code as fast as the pump allows.
    // Same engagement/cooldown shape as the Spectrum: a 25-frame cooldown
    // rides out inter-block gaps so the acceleration doesn't stutter, and a
    // user stop/pause (userOverride) always wins.
    const tapeLoading = this.tape.loaded && !this.tape.finished
                     && !this.loaderDetector.userOverride
                     && !this.tape.paused
                     && (this.loaderDetector.loaderActive
                         || this.activity.tapePolls > 0
                         || this.activity.loaderDetected);
    if (tapeLoading) {
      if (this.tapeTurboEnabled && !this.tapeTurboActive) this.tapeTurboActive = true;
      this.tapeTurboCooldown = 25;
    } else if (this.tapeTurboCooldown > 0) {
      if (--this.tapeTurboCooldown <= 0) {
        this.tapeTurboActive = false;
        this.mixer.reset();
      }
    } else if (this.tapeTurboActive) {
      // Not loading and the cooldown is spent (tape finished/ejected mid-load).
      this.tapeTurboActive = false;
      this.mixer.reset();
    }

    this.loaderDetector.onFrameEnd(ACE_T_PER_FRAME);
    this.needsDisplay = true;
  }

  /**
   * Render one of the 192 active scanlines. Cell (row, col) of the linear
   * screen file holds the character code; bit 7 inverts the glyph, bits 0-6
   * select one of the 128 char-RAM glyphs (the ROM copies its default set in
   * at boot — chars 0-31 are block graphics, 32-127 ASCII).
   */
  private renderScanline(outY: number, line: number): void {
    const vram = this.memory.getVram();
    const chars = this.memory.getCharRam();
    const row = (line >> 3) * 32;   // char row base in the screen file
    const ra = line & 7;            // scanline within the character cell
    let out = outY * ACE_SCREEN_WIDTH + ACE_BORDER_LEFT;
    for (let col = 0; col < 32; col++) {
      const chr = vram[row + col];
      const glyphRow = chars[((chr & 0x7F) << 3) | ra];
      const gfx = (chr & 0x80) ? (~glyphRow & 0xFF) : glyphRow;   // bit 7 = inverse video
      this._pixels32[out] = (gfx & 0x80) ? INK : PAPER;
      this._pixels32[out + 1] = (gfx & 0x40) ? INK : PAPER;
      this._pixels32[out + 2] = (gfx & 0x20) ? INK : PAPER;
      this._pixels32[out + 3] = (gfx & 0x10) ? INK : PAPER;
      this._pixels32[out + 4] = (gfx & 0x08) ? INK : PAPER;
      this._pixels32[out + 5] = (gfx & 0x04) ? INK : PAPER;
      this._pixels32[out + 6] = (gfx & 0x02) ? INK : PAPER;
      this._pixels32[out + 7] = (gfx & 0x01) ? INK : PAPER;
      out += 8;
    }
  }

  // ── Snapshot state (.acestate) ─────────────────────────────────────────

  /** CRC-32 of the system ROM, for the snapshot header. */
  stateRomCrcs(): number[] { return [crc32(this.memory.getRom())]; }

  /**
   * Write the machine's sections of a `.acestate` (see snapshots/ace-state.ts):
   * the RAM-pack size first, so a restore can refuse a mismatch before it
   * changes anything, then the CPU, the frame grid, the RAM and the ULA's
   * output latches. The Ace has no disks, so `withMedia` changes nothing; the
   * cassette is not part of the state.
   */
  saveState(w: StateWriter, _withMedia: boolean): void {
    this.completeFrame();
    w.section('CONF', () => w.u8(this.memory.ramPackKB));
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameStartT); w.f64(this.frameEndT); w.f64(this.frameNumber);
    });
    w.section('MEM ', () => this.memory.saveState(w));
    w.section('ULA ', () => { w.u8(this.ula.micBit); w.u8(this.ula.buzzerBit); });
  }

  /** Restore a state written by {@link saveState}. The frame loop must be
   *  stopped. Throws before changing anything if the RAM pack differs. */
  loadState(r: StateReader): void {
    const pack = r.section('CONF').u8();
    if (pack !== this.memory.ramPackKB) {
      const name = (kb: number) => (kb === 0 ? 'no RAM pack' : `the ${kb}K RAM pack`);
      throw new Error(`This snapshot was saved with ${name(pack)} and this Ace has ${name(this.memory.ramPackKB)}; change it in the Hardware pane and load it again`);
    }
    this.cpu.loadState(r.section('CPU '));
    {
      const s = r.section('MACH');
      this.frameStartT = s.f64(); this.frameEndT = s.f64(); this.frameNumber = s.f64();
    }
    this.memory.loadState(r.section('MEM '));
    {
      const s = r.section('ULA ');
      this.ula.micBit = s.u8() & 1; this.ula.buzzerBit = s.u8() & 1;
    }
    this.afterStateLoad();
  }

  /**
   * Load an xAce `.ace` memory snapshot (see snapshots/ace-snapshot.ts): RAM
   * from 0x2000 up and the Z80 registers. It says nothing of the ULA or the
   * beam, so those start fresh. Throws, before changing anything, if the
   * snapshot reaches past the RAM this Ace has.
   */
  loadAceSnapshot(snap: AceSnapshot): void {
    const top = 0x2000 + snap.memory.length;
    const fitted = 0x4000 + this.memory.ramPackKB * 1024;
    if (top > fitted) {
      const need = top <= 0x8000 ? 16 : 48;
      throw new Error(`This snapshot needs the ${need}K RAM pack; fit it in the Hardware pane and load it again`);
    }
    this.memory.reset();
    // In address order, so where a 1K chip shows through several mirrors
    // (the dump's first 1K holds xAce's settings and registers) the last
    // mirror written, the real one, is what the chip keeps.
    for (let i = 0; i < snap.memory.length; i++) this.memory.writeByte(0x2000 + i, snap.memory[i]);
    const cpu = this.cpu;
    const r = snap.regs;
    cpu.reset();
    cpu.af = r.af; cpu.bc = r.bc; cpu.de = r.de; cpu.hl = r.hl;
    cpu.ix = r.ix; cpu.iy = r.iy; cpu.sp = r.sp; cpu.pc = r.pc;
    cpu.a_ = r.af_ >> 8; cpu.f_ = r.af_ & 0xFF; cpu.b_ = r.bc_ >> 8; cpu.c_ = r.bc_ & 0xFF;
    cpu.d_ = r.de_ >> 8; cpu.e_ = r.de_ & 0xFF; cpu.h_ = r.hl_ >> 8; cpu.l_ = r.hl_ & 0xFF;
    cpu.im = r.im; cpu.iff1 = r.iff1; cpu.iff2 = r.iff2; cpu.i = r.i; cpu.r = r.r;
    this.frameEndT = -1;
    this.ula.micBit = 0;
    this.ula.buzzerBit = 0;
    this.afterStateLoad();
  }

  /** What no snapshot holds: the host's keys are whatever they are now, and
   *  nothing is part-way through a frame or a tape-turbo run. */
  private afterStateLoad(): void {
    this.startTyping.cancel();
    this.midFrame = false;
    this.clearInterrupts();
    this.keyboard.reset();
    this.loaderDetector.reset();
    this.tapeTurboActive = false;
    this.tapeTurboCooldown = 0;
    this.tapeLastAdvanceT = this.cpu.tStates;
    this.audio.reset();
    this.mixer.reset();
    this.mixer.prevBeeperBit = this.ula.buzzerBit;
    this.needsDisplay = true;
  }

  // ── Machine: debug helpers ───────────────────────────────────────────

  /** Execution trace: BaseMachine's startTrace/stopTrace drive it and
   *  beforeInsn/afterInsn feed it (debug/z80/trace.ts). */
  protected override tracer = new Z80Trace(this);

  // ── Screen OCR ─────────────────────────────────────────────────────────────
  //
  // The Ace keeps character codes in its screen file, so there is nothing to
  // recognise — the text reads straight out of video RAM, and a program that
  // redefines the character RAM does not change what the codes say. See
  // `ocr/jupiter-ace.ts`.

  /** MCP `ocr` tool: the 32×24 screen file read as text. */
  ocrScreenForMcp(_mode: OcrGridName | 'auto' = 'auto'): string {
    return `[32x24]
${aceScreenText(this.memory.getVram())}`;
  }

  /** The same transcription, shaped for the TEXT overlay: the full untrimmed
   *  grid, with inverse-video cells marked so they paint the right way round. */
  ocrScreenStyled(): OcrResult {
    return aceOcrResult(aceScreenCells(this.memory.getVram()));
  }

  /** Blank the cells the overlay has taken over, so the characters underneath
   *  do not show through it. An inverse cell keeps its black ground. */
  blankTextCells(result: OcrResult): void {
    const vram = this.memory.getVram();
    for (let row = 0; row < result.rows; row++) {
      for (let col = 0; col < result.cols; col++) {
        if (!result.mask[row * result.cols + col]) continue;
        const colour = (vram[row * 32 + col] & 0x80) !== 0 ? INK : PAPER;
        for (let line = 0; line < 8; line++) {
          const start = (ACE_BORDER_TOP + row * 8 + line) * ACE_SCREEN_WIDTH
            + ACE_BORDER_LEFT + col * 8;
          this._pixels32.fill(colour, start, start + 8);
        }
      }
    }
    this.display?.updateTexture(this._pixels);
  }
}

