/**
 * VicIIMachineBase: the board the C64 and the C128 share. A VIC-II runs the
 * machine and holds the CPU off the bus when it needs it, a SID makes the
 * sound, and two 6526 CIAs do the rest: CIA 1 scans the keyboard and joysticks,
 * takes the cassette's read line on its FLAG input and interrupts on IRQ; CIA 2
 * picks the VIC-II's bank, talks to the serial bus and interrupts on NMI,
 * wired-OR with the RESTORE key.
 *
 * The frame loop runs line by line, stopping at the cycles where the VIC-II
 * does its per-line work (`EV_*` in cores/vic-ii.ts). How the CPU gets from one
 * stop to the next is the machine's (`runCpuTo`): the C128 has two of them and a
 * fast clock. So is the decode of the I/O page, and so are the CPU's bus hooks.
 */

import type { HardwareColors } from '@/display/recolor.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import { Mos6526 } from '@/cores/mos6526.ts';
import { Mos6581 } from '@/cores/mos6581.ts';
import { EV_SPRITE_DMA, EV_SPRITE_MCB, EV_VC, VicII, type VicBus } from '@/cores/vic-ii.ts';
import { accessTime } from '@/debug/m6502/bus-cycles.ts';
import type { SettingsView } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { c64OcrGrid, type C64OcrResult } from '@/ocr/c64.ts';
import { CbmMachineBase, type CbmMemory } from './cbm-machine.ts';
import { CbmJoysticks, Mouse1351, type ControlPort } from './control-ports.ts';
import { CbmInputLatch } from './input-latch.ts';
import type { CbmKeyboard } from './keyboard.ts';
import { vicIIScreenText } from './screen-text.ts';
import { CbmSerialBus, IEC_ATN, IEC_CLK, IEC_DATA } from './serial-bus.ts';
import {
  VIC_BOARD_ACTIVE_HEIGHT, VIC_BOARD_ACTIVE_WIDTH, VIC_BOARD_BORDER_LEFT, VIC_BOARD_SCREEN_WIDTH,
  VIC_PALETTE, vicBoardTiming, vicPalette, type VicBoardTiming,
} from './vic-ii-board.ts';

/** Indices into the line's events (see `lineEvents`), in the order they fall. */
const EVT_VC = 0;
const EVT_SPRITE_MCB = 1;
const EVT_SPRITE_DMA = 2;
const EVT_LINE_END = 3;

/** The memory of such a board: RAM and ROMs behind a 6510 or 8502 with its
 *  on-chip port, which carries the cassette lines, and the VIC-II's view. */
export interface VicIIMemory extends CbmMemory, VicBus {
  /** The bank the VIC-II sees, as its base address. */
  readonly vicBase: number;
  setVicBank(bank: number): void;
  readonly motorOn: boolean;
  readonly cassetteWrite: boolean;
  /** The PLAY sense line, as the port reads it. */
  cassetteSense: boolean;
  /** Reads of the port since they were last taken. */
  portReads: number;
  onPortChange: (() => void) | null;
}

export abstract class VicIIMachineBase<
  M extends VicIIMemory, K extends CbmKeyboard, C extends { readonly name: string },
> extends CbmMachineBase<VicBoardTiming, C> {
  readonly vic: VicII;
  readonly sid: Mos6581;
  readonly cia1 = new Mos6526();
  readonly cia2 = new Mos6526();
  /** The VIC-II's frame, as the canvas takes it. */
  protected readonly vicPixels: Uint8Array;

  private readonly sticks = new CbmJoysticks();
  private readonly mouse = new Mouse1351();
  /** The keys, joysticks and mouse buttons as the program sees them: taken
   *  from the host's once a frame, on a line that varies. */
  protected readonly input: CbmInputLatch;

  // NMI is edge-triggered from the wired-OR of CIA 2 and RESTORE.
  protected nmiLevel = false;
  /** The cycle after the last one of the instruction that has just run. */
  protected insnEnd = 0;

  // Frame-in-progress state (carried over a stop).
  private fLine = 0;
  private fEvent = 0;
  private lineLive = false;
  private audioLastT = 0;
  /** Where the instruction last run started, for stretching it over a hold
   *  registered at an event it had already overrun. */
  protected lastInsnStart = 0;

  /** The instruction in progress is a read-modify-write, and the I/O address it read (-1 for none)
   *  with the value it got. */
  protected insnRmw = false;
  protected rmwAddr = -1;
  protected rmwValue = 0;
  /** The read in progress is an indexed instruction's extra one. */
  protected extraRead = false;

  /** The line cycles at which the frame loop hands over to the VIC-II, in order. */
  private readonly lineEvents: readonly number[];

  protected constructor(display: IScreenRenderer | null, ntsc: boolean, readonly memory: M, readonly keyboard: K) {
    super(display, vicBoardTiming(ntsc), (lines) => new CbmSerialBus(lines));
    const { timing } = this;
    this.input = new CbmInputLatch(keyboard);
    this.sid = new Mos6581(timing.clockHz);
    this.lineEvents = [EV_VC, EV_SPRITE_MCB, EV_SPRITE_DMA, timing.lineEndCycle, timing.cyclesPerLine];
    this.vic = new VicII(memory, timing, VIC_PALETTE);
    this.vicPixels = new Uint8Array(this.vic.pixels.buffer);
    this.wireCias();
    memory.onPortChange = () => this.datasette.portsChanged(this.cpu.tStates);
  }

  // ── Hooks ────────────────────────────────────────────────────────────────

  /** Run the CPU to cycle `target`. False when a stop left it part-way. */
  protected abstract runCpuTo(target: number): boolean;
  /** Raster line `line` has started. */
  protected lineStarted(_line: number): void {}
  /** The field is over, before anything is put in memory for the next. */
  protected fieldEnded(): void {}
  /** The keyboard's rows with `columns` driven. */
  protected rowsFor(columns: number): number { return this.keyboard.rowsFor(columns); }

  // ── Wiring ───────────────────────────────────────────────────────────────

  /** The cycle a register access of the instruction in progress lands on. An
   *  indexed instruction's extra read is on the cycle before its last, or before
   *  a read-modify-write's own read, write-back and write. */
  protected accessT(addr: number, write: boolean): number {
    const crossed = this.cpu.pageCrossed;
    if (!this.extraRead) return accessTime(this.insnStart, this.insnOp, this.insnPc, addr, write, false, crossed);
    return accessTime(this.insnStart, this.insnOp, this.insnPc, 0, true, false, crossed) - (this.insnRmw ? 3 : 1);
  }

  private wireCias(): void {
    const { memory, vic, sid, cia1, cia2, keyboard, input } = this;

    cia1.portAIn = (driven) => {
      const joy = input.port2;
      if (joy !== 0) this.activity.joyReads++;
      return driven & ~joy & keyboard.columnsFor(cia1.drivenB & ~input.port1);
    };
    cia1.portBIn = (driven) => {
      this.activity.kbdReads++;
      return driven & ~input.port1 & this.rowsFor(cia1.drivenA & ~input.port2);
    };
    // The paddle lines of the control port CIA 1 port A bits 6-7 select
    // (bit 6 port 1, bit 7 port 2) go to the SID; a 1351 answers on its own.
    sid.potRead = (axis) => {
      const sel = cia1.drivenA & 0xC0;
      return this.mouse.pot(axis, sel === 0x40 ? 1 : sel === 0x80 ? 2 : 0);
    };
    // CIA 2 port A: VIC bank (bits 0-1), serial bus outputs through
    // inverters (ATN 3, CLK 4, DATA 5) and inputs (CLK 6, DATA 7). A line is
    // low while the machine or any drive pulls it.
    cia2.portAIn = (driven) => {
      const clkLow = (driven & 0x10) !== 0 || this.iec.clkLow;
      const dataLow = (driven & 0x20) !== 0 || this.iec.dataLow;
      return (driven & 0x3F) | (clkLow ? 0 : 0x40) | (dataLow ? 0 : 0x80);
    };
    cia2.onPortWrite = (port) => {
      if (port !== 0) return;
      const bank = (~cia2.drivenA) & 3;
      if ((bank << 14) !== memory.vicBase) {
        vic.drawTo(this.cpu.tStates);
        memory.setVicBank(bank);
      }
    };
    this.followVicBank();
  }

  /** Show the VIC-II the bank CIA 2 has selected. */
  protected followVicBank(): void { this.memory.setVicBank((~this.cia2.drivenA) & 3); }

  get serialOut(): number {
    const driven = this.cia2.drivenA;
    return ((driven & 0x08) ? IEC_ATN : 0) | ((driven & 0x10) ? IEC_CLK : 0) | ((driven & 0x20) ? IEC_DATA : 0);
  }

  // ── Machine SPI ──────────────────────────────────────────────────────────

  protected get audioChip(): Mos6581 { return this.sid; }
  get hardwareColors(): HardwareColors | undefined { return this.vic.palette; }

  override applySettings(view: SettingsView): void {
    super.applySettings(view);
    this.vic.palette = vicPalette(view);
    this.sid.setModel(view.get<string>('c64-sid', '6581') === '8580' ? '8580' : '6581');
  }

  // ── Reset ────────────────────────────────────────────────────────────────

  /** The board's own chips at power-on, after the memory's. */
  protected resetChips(): void {
    this.vic.reset();
    this.sid.reset();
    this.cia1.reset();
    this.cia2.reset();
    this.followVicBank();
    this.keyboard.reset();
    this.sticks.release();
    this.syncInput();
  }

  protected override resetShared(): void {
    super.resetShared();
    this.nmiLevel = false;
    this.restartFrame();
    this.syncChipClocks();
  }

  private restartFrame(): void {
    this.fLine = 0;
    this.fEvent = 0;
    this.lineLive = false;
  }

  /** The chips' own clocks follow the CPU's (it restarts at 0 on reset). */
  private syncChipClocks(): void {
    const t = this.cpu.tStates;
    this.cia1.now = t;
    this.cia2.now = t;
    this.sid.now = t;
    this.sid.flush();
    this.audioLastT = t;
  }

  // ── Datasette ────────────────────────────────────────────────────────────

  get motorOn(): boolean { return this.memory.motorOn; }
  get cassetteWrite(): boolean { return this.memory.cassetteWrite; }
  protected override tapeLevel(level: 0 | 1): void { if (level === 0) this.cia1.flag(); }
  protected override tapeSenseChanged(): void { this.memory.cassetteSense = this.tapeSense; }
  /** The sense line is a bit of the CPU's port, which counts its own reads. */
  protected override takeSenseReads(): number {
    const reads = this.memory.portReads;
    this.memory.portReads = 0;
    return reads;
  }

  // ── Input ────────────────────────────────────────────────────────────────

  /** A joystick direction or fire on control port 1 or 2. */
  joystickPress(dir: string, pressed: boolean, port: ControlPort): void { this.sticks.press(dir, pressed, port); }
  releaseJoysticks(): void { this.sticks.release(); }

  /** Plug a 1351 mouse into a control port, or take it out (0). */
  setMousePort(port: 0 | ControlPort): void { this.mouse.plug(port); }
  moveMouse(dx: number, dy: number): void { this.mouse.move(dx, dy); }
  setMouseButton(index: number, pressed: boolean): void { this.mouse.setButton(index, pressed); }

  /** Show the program the input as it is now, without waiting for the beam: a
   *  reset, a loaded snapshot, or a test that reads the ports itself. */
  syncInput(): void { this.input.sync(this.portBits(1), this.portBits(2)); }

  /** The bits the host holds on a port: its joystick, and a mouse's buttons. */
  private portBits(port: ControlPort): number {
    return (port === 1 ? this.sticks.joy1 : this.sticks.joy2) | this.mouse.bitsOn(port);
  }

  // ── Frame ────────────────────────────────────────────────────────────────

  /** A turbo burst's frames go by unseen, so they are not drawn; one more,
   *  drawn, is what the screen shows. */
  protected override runTurboBurst(budgetMs: number): void {
    this.vic.drawing = false;
    try {
      super.runTurboBurst(budgetMs);
    } finally {
      this.vic.drawing = true;
    }
    if (this.breakpointHit < 0) this.stepFrame();
  }

  protected runFrame(): void {
    const skipAudio = this.audioSkipped;
    this.sid.audible = !skipAudio;
    if (!this.openFrame(this.timing.cyclesPerFrame)) {
      this.clearActivity();
      this.restartFrame();
      this.input.startFrame(this.frameNumber, this.timing.linesPerFrame);
    }
    this.memWatchHit = null;
    const vic = this.vic;

    const events = this.lineEvents;
    for (; this.fLine < this.timing.linesPerFrame; this.fLine++) {
      const lineStart = this.frameStartT + this.fLine * this.timing.cyclesPerLine;
      if (!this.lineLive) {
        this.lineLive = true;
        this.fEvent = 0;
        if (this.fLine === this.input.line) this.input.take(this.portBits(1), this.portBits(2));
        vic.startLine(this.fLine, lineStart);
        this.lineStarted(this.fLine);
        this.updateInterrupts();
      }
      for (; this.fEvent < events.length; this.fEvent++) {
        const at = events[this.fEvent];
        if (!this.runCpuTo(lineStart + at)) {
          this.midFrame = true;
          this.needsDisplay = true;
          return;
        }
        switch (this.fEvent) {
          case EVT_VC: vic.loadCounters(); break;
          case EVT_SPRITE_MCB: vic.spriteRowAdvance(); break;
          case EVT_SPRITE_DMA:
            vic.spriteDmaCheck();
            // An instruction that ran past the start of the new sprite holds
            // pays them (the bad line's was charged as it ran).
            this.cpu.tStates += vic.stretch(this.lastInsnStart, this.cpu.tStates, false);
            this.insnEnd = this.cpu.tStates;
            break;
          case EVT_LINE_END: vic.endOfLineFetches(); break;
          default: vic.endLine(); break;
        }
        this.updateInterrupts();
      }
      this.lineLive = false;
      if (!skipAudio) this.pumpAudio();
    }

    const now = this.cpu.tStates;
    this.syncDrives(now);
    this.cia1.todTick();
    this.cia2.todTick();
    if (skipAudio) { this.audioLastT = now; this.sid.advanceTo(now); }
    this.fieldEnded();
    this.finishFrame();
  }

  /** Feed the SID's samples to the mixer up to now. */
  private pumpAudio(): void {
    const now = this.cpu.tStates;
    this.sid.advanceTo(now);
    const elapsed = now - this.audioLastT;
    this.audioLastT = now;
    if (elapsed <= 0) return;
    this.mixer.accumulateLevel(this.datasette.audioLevel(), elapsed);
    this.mixer.generateSamples(this.audio, this.sid, true);
  }

  /** After each instruction: the tape, the CIAs and the interrupt lines. */
  protected afterStep(): void {
    const now = this.cpu.tStates;
    this.datasette.step(now);
    this.cia1.advanceTo(now);
    this.cia2.advanceTo(now);
    this.insnEnd = now;
    this.updateInterrupts();
  }

  /** Whether a line that went low on cycle `at` did so after the CPU's poll in
   *  the instruction that has just run, so that one more runs first. */
  protected missedPoll(at: number): boolean {
    return at > this.insnEnd - this.cpu.pollLead;
  }

  protected updateInterrupts(): void {
    const { cpu, cia1, cia2, vic } = this;
    const irq = cia1.irq || vic.irq;
    cpu.setIRQ(irq, irq && !cpu.irqLine
      && this.missedPoll(Math.min(cia1.irq ? cia1.irqAt : Infinity, vic.irq ? vic.irqAt : Infinity)));
    const nmi = cia2.irq || this.keyboard.seenRestore;
    if (nmi && !this.nmiLevel) cpu.nmi(cia2.irq && this.missedPoll(cia2.irqAt));
    this.nmiLevel = nmi;
  }

  // ── Screen text ──────────────────────────────────────────────────────────

  /** The text screen as the VIC-II shows it (text modes only). */
  ocrScreenForMcp(_mode?: string): string {
    return vicIIScreenText(a => this.memory.vicRead(a), this.vic.regs, this.kind);
  }

  /** The 40×25 TEXT-overlay grid over the character screen, its glyphs matched
   *  against the character set the machine starts with. */
  protected vicOcrGrid(chargen: Uint8Array): C64OcrResult {
    const mem = this.memory;
    return c64OcrGrid({
      regs: this.vic.regs,
      chargen,
      palette: this.vic.palette,
      vicRead: a => mem.vicRead(a),
      colour: i => mem.colorRam[i],
    });
  }

  /**
   * Where the character screen sits in the frame buffer: the 320x200 window,
   * moved by the scroll registers (the first text row starts YSCROLL lines
   * below raster line 48, the first column XSCROLL pixels in).
   */
  get textField(): { x: number; y: number; width: number; height: number } {
    const regs = this.vic.regs;
    return {
      x: VIC_BOARD_BORDER_LEFT + (regs[0x16] & 7),
      y: this.timing.borderTop - 3 + (regs[0x11] & 7),
      width: VIC_BOARD_ACTIVE_WIDTH,
      height: VIC_BOARD_ACTIVE_HEIGHT,
    };
  }

  /** Paint the overlay's matched cells out of the frame, each in its `paper`. */
  blankCells(mask: readonly boolean[], paper: readonly number[]): void {
    const px = this.vic.pixels;
    const field = this.textField;
    for (let row = 0; row < 25; row++) {
      const top = field.y + row * 8;
      if (top + 8 > this.timing.screenHeight) break;
      for (let col = 0; col < 40; col++) {
        if (!mask[row * 40 + col]) continue;
        const left = field.x + col * 8;
        if (left + 8 > VIC_BOARD_SCREEN_WIDTH) continue;
        const colour = this.vic.palette[paper[row * 40 + col] & 0x0F];
        for (let y = 0; y < 8; y++) {
          const base = (top + y) * VIC_BOARD_SCREEN_WIDTH + left;
          px.fill(colour, base, base + 8);
        }
      }
    }
  }

  // ── Snapshots ────────────────────────────────────────────────────────────

  /** One section for each of the board's chips. */
  protected saveChips(w: StateWriter): void {
    w.section('VIC ', () => this.vic.saveState(w));
    w.section('SID ', () => this.sid.saveState(w));
    w.section('CIA1', () => this.cia1.saveState(w));
    w.section('CIA2', () => this.cia2.saveState(w));
  }

  protected loadChips(r: StateReader): void {
    this.vic.loadState(r.section('VIC '));
    this.sid.loadState(r.section('SID '));
    this.cia1.loadState(r.section('CIA1'));
    this.cia2.loadState(r.section('CIA2'));
  }

  protected override settleLoaded(withMedia: boolean): void {
    super.settleLoaded(withMedia);
    this.restartFrame();
    this.sticks.release();
    this.syncInput();
    this.audioLastT = this.cpu.tStates;
  }
}
