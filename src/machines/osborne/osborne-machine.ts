/**
 * OsborneMachine — the Osborne 1 (1981), the first portable computer to sell in
 * numbers.
 *
 * A Z80A at 4 MHz with 64K of RAM, a 4K monitor ROM that can be switched out of
 * the way, a 52-column text screen drawn in TTL and two 5¼" drives on an
 * FD1793. Two PIAs, an ACIA, the disk controller and the keyboard are
 * memory-mapped under the ROM (io.ts). CP/M loads from disk.
 *
 * The CPU runs in IM 2 and the board supplies the vector. An interrupt or an
 * NMI also switches the ROM in, from the first instruction of the handler.
 *
 * RESET is an NMI (sheet 1): the ROM starts again and the memory survives.
 *
 * Not modelled: the IEEE-488 and serial ports beyond their chips, and the
 * 80-column SCREEN-PAC.
 */

import type { HardwareColors } from '@/display/recolor.ts';
import { Z80 } from '@/cores/z80.ts';
import { AY3891x } from '@/cores/ay-3-8910.ts';
import { M6820 } from '@/cores/m6820.ts';
import { Mc6850 } from '@/cores/mc6850.ts';
import { WD179x } from '@/cores/wd179x.ts';
import { Audio } from '@/audio.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { StartTyping } from '@/machines/shared/start-typing.ts';
import { restoreWriteProtect } from '@/machines/shared/drive-count.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  AuxRomRequest, BorderMode, Machine, MachineDescriptor, MachineHost, MachineKind, SettingsView,
} from '@/machines/machine.ts';
import { Z80MachineBase } from '@/machines/shared/z80-machine-base.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import { cHex } from '@/debug/chips/format.ts';
import { wd179xLines } from '@/debug/chips/wd179x.ts';
import { Z80Trace } from '@/debug/z80/trace.ts';
import type { OcrGridName, OcrResult } from '@/ocr/ocr.ts';
import { osborneOcrResult, osbornePageText, osborneScreenText } from '@/ocr/osborne.ts';
import { osborneDescriptor } from './descriptor.ts';
import { createOsborneIoSpace, wireOsborneBus } from './io.ts';
import { OsborneKeyboard } from './keyboard.ts';
import { OsborneMemory } from './memory.ts';
import type { OsborneModel } from './models.ts';
import { createOsborneServices, type OsborneServices } from './services/index.ts';
import { firstColumn, firstRow, OSB_DIM_INK, OSB_INK, OSB_PAPER, OsborneFont, renderLine } from './video.ts';
import {
  OSB_ACTIVE_HEIGHT, OSB_BORDER_LEFT, OSB_BORDER_TOP, OSB_CELL_HEIGHT, OSB_CELL_WIDTH, OSB_CPU_CLOCK,
  OSB_DIM_BASE, OSB_DRIVES, OSB_LINES_PER_FRAME, OSB_ROM_SIZE, OSB_SCREEN_HEIGHT, OSB_SCREEN_WIDTH,
  OSB_T_PER_FRAME, OSB_T_PER_INDEX, OSB_T_PER_LINE, OSB_T_PER_TURN, OSB_VIDEO_BASE,
} from './constants.ts';

/** Vectors the board puts on the bus, highest priority first (sheet 1). */
const VECTOR_IEEE = 0xF0;
const VECTOR_VIDEO = 0xF8;
const VECTOR_ACIA = 0xFC;

/** The sectors a format lays on a track: 256-byte ones in single density,
 *  1024-byte ones in double. */
const FM_SECTORS = 10;
const MFM_SECTORS = 5;

/** The serial clock: 1200 baud with the ACIA dividing by 16, 300 by 64. */
const SERIAL_CLOCK = 1200 * 16;

const RETURN_CELL = [0, 5] as const;
/** Long enough for the ROM's keyboard scan, too short to repeat. */
const RETURN_HOLD_FRAMES = 6;
/** How long the hidden disk must have been waiting. On a page load it can go in
 *  just before the user's own disk, which then takes its place. */
const HIDDEN_DISK_WAIT_FRAMES = 30;

/** Frames without a disk access before the turbo lets go: long enough for BASIC to
 *  take in the lines it has just read. */
const LOAD_HOLD_FRAMES = 25;

/** The ROM's start-up screen. */
const ASKS_FOR_DISK = /Insert disk in Drive A and press RETURN/;
/** The HELP program that Osborne's system disk starts with: ESC leaves it. */
const HELP_MENU = /Press the ESCAPE key/;
/** CP/M waiting for a command. */
const CPM_PROMPT = /(^|\n)[A-P]>$/;

export class OsborneMachine extends Z80MachineBase implements Machine {
  /** There is no PSG; this dormant AY only satisfies the shared `audioChip`
   *  requirement and is never wired to anything. */
  protected get audioChip(): AY3891x { return this.ay; }
  readonly kind: MachineKind = 'osborne';
  readonly model: OsborneModel;
  host: MachineHost | null = null;
  readonly services: OsborneServices;

  readonly cpu = new Z80();
  readonly keyboard = new OsborneKeyboard();
  readonly memory: OsborneMemory;
  readonly font = new OsborneFont();
  /** Scrolling, the bell, the drive selects and the 60 Hz tick (sheet 5). */
  readonly videoPia = new M6820();
  /** The IEEE-488 and parallel port. */
  readonly ieeePia = new M6820();
  /** The serial and modem port, with nothing plugged in. */
  readonly acia = new Mc6850();
  readonly fdc = new WD179x({
    statusBit7: 'ready', formatSectorsPerTrack: FM_SECTORS,
    indexHole: () => this.cpu.tStates % OSB_T_PER_TURN < OSB_T_PER_INDEX,
  });
  readonly ay = new AY3891x(OSB_CPU_CLOCK, 48000, 'ABC');
  readonly mixer = new AudioMixer(OSB_CPU_CLOCK);
  readonly audio = new Audio();
  display: IScreenRenderer | null;

  /** Per-frame activity for the status-bar LEDs. */
  readonly activity = { keyboardReads: 0, fdcAccesses: 0, bell: false };

  /** Port B as the board sees it: its bell and drive-select bits. */
  private bell = false;
  /** PA0 as the board sees it: single density asked for. */
  private single = true;
  /** The double-density board is fitted. */
  private doubleDensity = true;

  /** Put the hidden CP/M disk in drive A when it is empty (services/disks.ts
   *  declares it; the shell fetches and mounts it). */
  bootDiskEnabled = true;
  /** Switched on or RESET, and not yet started from the hidden disk. */
  private bootDue = true;
  /** Frames the ROM has been asking with the hidden disk in. */
  private hiddenDiskFrames = 0;
  /** Frames left to hold RETURN down for it. */
  private returnFrames = 0;

  /** Run flat out while a disk is being read ('tape-turbo-load'). */
  diskTurboEnabled = true;
  /** Frames left to do so. */
  private loadFrames = 0;

  /** Types what starts a program from the software library. */
  private readonly startTyping = new StartTyping({
    key: (char, down) => { if (down) this.keyboard.charDown(char); else this.keyboard.charUp(char); },
    screen: () => osborneScreenText(this.memory.getVram()),
    prompt: CPM_PROMPT,
  });

  private readonly _pixels = new Uint8Array(OSB_SCREEN_WIDTH * OSB_SCREEN_HEIGHT * 4);
  private readonly _pixels32 = new Uint32Array(this._pixels.buffer);
  get pixels(): Uint8Array { return this._pixels; }
  get tStatesPerFrame(): number { return OSB_T_PER_FRAME; }
  protected override get frameHz(): number { return OSB_CPU_CLOCK / OSB_T_PER_FRAME; }

  constructor(model: OsborneModel, display?: IScreenRenderer | null) {
    super();
    this.model = model;
    this.display = display ?? null;
    this.memory = new OsborneMemory(createOsborneIoSpace(this));
    this.cpu.onInterrupt = (handler, nmi) => this.noteInterrupt(handler, nmi);
    // The ROM looks for BUSY to appear after every command.
    this.fdc.pulseBusy = true;
    this.videoPia.onPortAWrite = (v, ddr) => this.setDensity(((v | ~ddr) & 0x01) !== 0);
    this.videoPia.onPortBWrite = (v, ddr) => this.setPortB(v & ddr);
    this.mixer.beeperGain = 1;  // the bell is the only sound
    this.mixer.ayGain = 0;
    this._pixels32.fill(OSB_PAPER);
    wireOsborneBus(this);
    this.powerOn();
    this.services = createOsborneServices(this);
  }

  attachHost(host: MachineHost): void { this.host = host; }

  get descriptor(): MachineDescriptor { return osborneDescriptor(this.model); }
  get frameWidth(): number { return OSB_SCREEN_WIDTH; }
  get frameHeight(): number { return OSB_SCREEN_HEIGHT; }
  get cpuClockHz(): number { return OSB_CPU_CLOCK; }

  // ── The board ────────────────────────────────────────────────────────

  /** PA0, DDEN*: high for single density, low for double. Without the
   *  double-density board the controller stays in single. */
  private setDensity(single: boolean): void {
    this.single = single;
    const fm = single || !this.doubleDensity;
    this.fdc.setDensity(fm);
    this.fdc.setFormatSectorsPerTrack(fm ? FM_SECTORS : MFM_SECTORS);
  }

  get hasDoubleDensity(): boolean { return this.doubleDensity; }

  /** Fit or remove the double-density board. */
  setDoubleDensity(fitted: boolean): void {
    if (fitted === this.doubleDensity) return;
    this.doubleDensity = fitted;
    this.setDensity(this.single);
  }

  /** Push the RESET button on the front panel. Like any NMI it switches the ROM
   *  in once the return address has been pushed. */
  pressReset(): void {
    this.cpu.nmi();
    this.memory.romMode = true;
    this.bootDue = true;
    this.setStatus('Reset');
  }

  /** The ROM's start-up screen is up. */
  private get asksForDisk(): boolean {
    return ASKS_FOR_DISK.test(osborneScreenText(this.memory.getVram()));
  }

  /**
   * Start the disk that is in: press RETURN for one in drive A, or leave the HELP
   * program of the hidden CP/M disk, then type `typed` at CP/M's prompt, a line to
   * each prompt. A disk with no CP/M goes in drive B and its first line is `B:`.
   */
  armBootTrap(kind: string, typed = ''): void {
    if (kind !== 'disk') return;
    const own = this.services.disks.drives[0].mediaName !== '';
    this.startTyping.start([
      own ? { prompt: ASKS_FOR_DISK, text: '\n' } : { prompt: HELP_MENU, text: '\x1B' },
      ...typed.split('\n').filter(line => line !== '').map(line => ({ prompt: CPM_PROMPT, text: `${line}\n` })),
    ]);
  }

  /** Give up on a start in progress: the disks have changed. */
  cancelStart(): void { this.startTyping.cancel(); }

  /** The ROM asks for a disk and RETURN. With the hidden CP/M disk in drive A
   *  there is nothing to put in, so press RETURN for it, once a start. */
  private startHiddenDisk(): void {
    if (this.returnFrames > 0) {
      if (--this.returnFrames === 0) this.keyboard.setCell(...RETURN_CELL, false);
      return;
    }
    if (!this.bootDue) return;
    if (!this.services.disks.hiddenDiskIn || !this.asksForDisk) { this.hiddenDiskFrames = 0; return; }
    if (++this.hiddenDiskFrames < HIDDEN_DISK_WAIT_FRAMES) return;
    this.bootDue = false;
    this.returnFrames = RETURN_HOLD_FRAMES;
    this.keyboard.setCell(...RETURN_CELL, true);
  }

  /** PB5 rings the bell, PB6 selects drive A and PB7 drive B. */
  private setPortB(pins: number): void {
    this.bell = (pins & 0x20) !== 0;
    const drives = pins >> 6;
    this.fdc.driveSelected = drives !== 0;
    if (drives !== 0) this.fdc.selectDrive(drives === 2 ? 1 : 0);
  }

  /** The ACIA's control register sets how far it divides the serial clock. */
  setSerialRate(): void {
    this.acia.rxBitCycles = this.acia.txBitCycles = OSB_CPU_CLOCK / (SERIAL_CLOCK / this.acia.clockDivide);
  }

  /** The first column and row on screen. */
  get scrollColumn(): number { return firstColumn(this.videoPia.portValue(0)); }
  get scrollRow(): number { return firstRow(this.videoPia.portValue(1)); }

  /** Offer the CPU the most urgent interrupt. Taking one switches the ROM in,
   *  after the return address has gone to the old bank. */
  private serveInterrupts(): void {
    let vector: number;
    if (this.ieeePia.irq) vector = VECTOR_IEEE;
    else if (this.videoPia.irq) vector = VECTOR_VIDEO;
    else if (this.acia.irq) vector = VECTOR_ACIA;
    else return;
    // An acknowledge does not use the memory, so it does not wait for it.
    this.cpu.m1WaitStates = 0;
    if (this.cpu.interruptWithVector(vector) > 0) this.memory.romMode = true;
  }

  /** RAM export: the 64K, without the dim chip. */
  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.getRam().slice(), filename: 'osborne1-ram.bin' };
  }

  applySettings(view: SettingsView): void {
    this.audio.setVolume(view.get('volume', 70) / 100);
    this.diskTurboEnabled = view.get('tape-turbo-load', true);
    this.setDoubleDensity(view.get('osborne-double-density', true));
    this.bootDiskEnabled = view.get('osborne-cpm', true);
  }

  prepare(view: SettingsView): AuxRomRequest[] {
    this.applySettings(view);
    restoreWriteProtect(this.services.disks, view, OSB_DRIVES);
    return [];
  }

  // ── Machine: lifecycle ───────────────────────────────────────────────

  /** The 4K monitor ROM, with the 2K character generator after it as the ROM
   *  host serves them. The monitor alone keeps the character generator fitted. */
  loadROM(data: Uint8Array): void {
    this.memory.loadROM(data);
    this.font.useRom(data.subarray(OSB_ROM_SIZE));
    this.setStatus('ROM loaded');
  }

  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    switch (value) {
      case 'rom0': return { data: this.memory.getRom(), baseAddr: 0x0000 };
      case 'vram': return { data: this.memory.getVram(), baseAddr: OSB_VIDEO_BASE };
      case 'dim': return { data: this.memory.getDim(), baseAddr: OSB_DIM_BASE };
      case 'ram': return { data: this.memory.getRam(), baseAddr: 0x0000 };
      default: return null;
    }
  }

  setBorderSize(mode: BorderMode): void {
    const frac = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(OSB_BORDER_LEFT * (1 - frac));
    const cropY = Math.round(OSB_BORDER_TOP * (1 - frac));
    this.display?.setViewport(cropX, cropY, OSB_SCREEN_WIDTH - cropX * 2, OSB_SCREEN_HEIGHT - cropY * 2);
  }

  reset(): void {
    this.stop();
    this.powerOn();
    this.setStatus('Reset');
  }

  /** Power off and on. The disks stay in the drives. */
  private powerOn(): void {
    this.cpu.powerOn();
    this.memory.reset();
    this.startTyping.cancel();
    this.keyboard.reset();
    this.videoPia.reset();
    this.ieeePia.reset();
    this.acia.reset();
    this.setSerialRate();
    this.fdc.reset();
    this.fdc.pulseBusy = true;
    // The PIA's pins come up as inputs: DDEN* is pulled high, the rest is off.
    this.setDensity(true);
    this.setPortB(0);
    this.audio.reset();
    this.mixer.reset();
    this.bootDue = true;
    this.returnFrames = 0;
    this.loadFrames = 0;
    this.resetFrameCount();
    this.needsDisplay = true;
  }

  get hardwareColors(): HardwareColors | undefined { return [OSB_PAPER, OSB_DIM_INK, OSB_INK]; }
  protected framePixels(): Uint8Array { return this._pixels; }
  /** A disk is being read, or started for the user. Not while a key is down: the
   *  ROM would see it held for long enough to repeat. */
  get diskTurboActive(): boolean {
    return this.diskTurboEnabled
      && (this.startTyping.active || (this.loadFrames > 0 && !this.keyboard.anyPressed()));
  }
  protected inTurbo(): boolean { return this.turbo || this.diskTurboActive; }
  protected override exitTurbo(): void { this.mixer.reset(); }

  // ── The frame ────────────────────────────────────────────────────────

  /** The next line of the frame in progress (carries over a stop). */
  private fLine = 0;
  /** The first row, latched at the top of the frame. */
  private frameRow = 0;

  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: OSB_T_PER_LINE,
      linesPerFrame: OSB_LINES_PER_FRAME,
      displayStart: 0,
      note: 'line 0 is the first of the 240 visible lines; each line is drawn whole when the CPU reaches its end',
    };
  }

  /** Run one 60 Hz frame, line by line: 240 visible lines, then the vertical
   *  blank, whose start interrupts through the video PIA's CA1. */
  protected runFrame(): void {
    const debugStep = this.needsInstructionChecks();
    const resumed = this.openFrame(OSB_T_PER_FRAME);
    if (!resumed) {
      this.startHiddenDisk();
      this.startTyping.tick();
      this.activity.keyboardReads = 0;
      this.activity.fdcAccesses = 0;
      this.activity.bell = false;
      this.fLine = 0;
      this.frameRow = this.scrollRow;
      this.videoPia.setCA1(false);
    }
    this.portWatchHit = null;
    this.memWatchHit = null;

    const cpu = this.cpu;
    const skipAudio = this.speedMultiplier !== 1 || this.inTurbo();

    for (; this.fLine < OSB_LINES_PER_FRAME; this.fLine++) {
      const line = this.fLine;
      const lineEnd = this.frameStartT + (line + 1) * OSB_T_PER_LINE;
      // The bell is a square wave made from the cell line: on for lines 4-7 of 10.
      const tone = (line % OSB_CELL_HEIGHT & 4) !== 0;
      if (line === OSB_ACTIVE_HEIGHT) this.videoPia.setCA1(true);
      while (cpu.tStates < lineEnd) {
        if (debugStep && this.checkStops(cpu.pc)) { this.pauseFrame(); return; }
        if (debugStep) this.beforeInsn(cpu.pc);
        const before = cpu.tStates;
        cpu.step();
        const stopped = debugStep && this.afterInsn();
        if (!stopped) this.serveInterrupts();
        if (this.bell) this.activity.bell = true;
        if (!skipAudio) {
          this.mixer.accumulateLevel(this.bell && tone ? 1 : 0, cpu.tStates - before);
          this.mixer.generateSamples(this.audio, null, false);
        }
        if (stopped) { this.pauseFrame(); return; }
      }
      this.acia.tick(cpu.tStates);
      if (line < OSB_ACTIVE_HEIGHT) {
        renderLine(this._pixels32, this.memory.getVram(), this.memory.getVramDim(), this.font,
          line, this.scrollColumn, this.frameRow);
      }
    }
    if (this.activity.fdcAccesses > 0) this.loadFrames = LOAD_HOLD_FRAMES;
    else if (this.loadFrames > 0) this.loadFrames--;
    if (skipAudio) this.mixer.discardPending();
    this.needsDisplay = true;
  }

  /** Leave the frame part way through, for the debugger. */
  private pauseFrame(): void {
    this.midFrame = true;
    this.needsDisplay = true;
  }

  // ── Snapshot state (.osbornestate) ───────────────────────────────────

  stateRomCrcs(): number[] { return [crc32(this.memory.getRom()), crc32(this.font.rows)]; }

  /** Write the sections described in snapshots/osborne-state.ts. */
  saveState(w: StateWriter, withMedia: boolean): void {
    this.completeFrame();
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameStartT); w.f64(this.frameEndT); w.f64(this.frameNumber);
      w.bool(this.memory.romMode); w.bool(this.memory.bit9);
      w.bool(this.single); w.bool(this.bell); w.bool(this.fdc.driveSelected);
      w.bool(this.keyboard.alphaLock);
    });
    w.section('MEM ', () => { w.raw(this.memory.getRam()); w.raw(this.memory.getDim()); });
    w.section('PORT', () => {
      this.videoPia.saveState(w); this.ieeePia.saveState(w); this.acia.saveState(w);
    });
    w.section('MEDA', () => {
      w.bool(withMedia);
      if (withMedia) this.services.disks.saveState(w);
    });
    w.section('FDC ', () => this.fdc.saveState(w));
  }

  /** Restore a state written by {@link saveState}. The frame loop must be stopped. */
  loadState(r: StateReader): void {
    this.cpu.loadState(r.section('CPU '));
    const mach = r.section('MACH');
    this.frameStartT = mach.f64(); this.frameEndT = mach.f64(); this.frameNumber = mach.f64();
    this.memory.romMode = mach.bool(); this.memory.bit9 = mach.bool();
    const single = mach.bool();
    this.bell = mach.bool();
    const driveSelected = mach.bool();
    this.startTyping.cancel();
    this.keyboard.reset();
    this.keyboard.alphaLock = mach.bool();
    const mem = r.section('MEM ');
    mem.rawInto(this.memory.getRam());
    mem.rawInto(this.memory.getDim());
    const port = r.section('PORT');
    this.videoPia.loadState(port); this.ieeePia.loadState(port); this.acia.loadState(port);
    this.setSerialRate();
    // The disks first: a transfer in flight finds its track and sector in them.
    const media = r.section('MEDA');
    if (media.bool()) this.services.disks.loadState(media);
    this.fdc.loadState(r.section('FDC '));
    this.fdc.driveSelected = driveSelected;
    // Last, so that the board fitted now has its say.
    this.setDensity(single);
    this.midFrame = false;
    this.bootDue = this.asksForDisk;
    this.returnFrames = 0;
    this.clearInterrupts();
    this.audio.reset();
    this.mixer.reset();
    this.needsDisplay = true;
  }

  // ── Machine: debug helpers ───────────────────────────────────────────

  chips(): readonly ChipSection[] {
    return [
      {
        name: 'video',
        description: 'The video window, the bell and the bank flip-flops',
        dump: () => [
          `first column ${this.scrollColumn} of 128 (port A ${cHex(this.videoPia.portValue(0))}), first row ${this.scrollRow} of 32`,
          `bell ${this.bell ? 'on' : 'off'}`,
          `${this.memory.romMode ? 'ROM and I/O' : 'RAM'} at 0000-3FFF, ${this.memory.bit9 ? 'dim chip' : 'RAM'} at C000-FFFF`,
          `character generator ${this.font.real ? 'fitted' : 'missing: cells show as blocks'}`,
        ].join('\n'),
      },
      {
        name: 'fdc',
        description: 'The FD1793 floppy controller (2100-2103)',
        dump: () => wd179xLines(this.fdc, cHex, ['A', 'B']).join('\n'),
      },
    ];
  }

  protected override tracer = new Z80Trace(this);

  // ── Screen OCR ───────────────────────────────────────────────────────

  /** The window, or with '128x32' the whole page it moves over. */
  ocrScreenForMcp(mode: OcrGridName | 'auto' = 'auto'): string {
    if (mode === '128x32') return `[128x32]\n${osbornePageText(this.memory.getVram())}`;
    return `[52x24]\n${osborneScreenText(this.memory.getVram(), this.scrollColumn, this.scrollRow)}`;
  }

  ocrScreenStyled(): OcrResult {
    return osborneOcrResult(this.memory.getVram(), this.scrollColumn, this.scrollRow);
  }

  /** Blank the cells the TEXT overlay has taken over. */
  blankTextCells(result: OcrResult): void {
    result.mask.forEach((text, i) => {
      if (!text) return;
      const x = OSB_BORDER_LEFT + (i % result.cols) * OSB_CELL_WIDTH;
      const y = OSB_BORDER_TOP + Math.floor(i / result.cols) * OSB_CELL_HEIGHT;
      for (let line = 0; line < OSB_CELL_HEIGHT; line++) {
        const start = (y + line) * OSB_SCREEN_WIDTH + x;
        this._pixels32.fill(OSB_PAPER, start, start + OSB_CELL_WIDTH);
      }
    });
    this.display?.updateTexture(this._pixels);
  }
}
