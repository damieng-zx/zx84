/**
 * Nc100Machine — the Amstrad NC100 and NC150 Notepad and NC200 Notebook motherboards.
 *
 * A Z80 at 4.606MHz behind a gate array that pages 256K of ROM, 64K of
 * battery-backed RAM and a PCMCIA memory card through four 16K windows (see
 * nc100-memory.ts), scans the keyboard every 10ms, raises the one maskable
 * interrupt, and drives a two-channel beeper (asic.ts, beeper.ts). The LCD is
 * read straight out of RAM (nc100-video.ts). A µPD71051 USART and a TC8521
 * clock sit on the I/O bus (nc100-io.ts); both are commodity cores.
 *
 * The NC200 has twice the ROM, RAM and screen, a backlight, a µPD765A with one
 * 3.5" drive, and an MC146818 for its clock. board.ts lists the differences; the
 * chips a model does not have are there but nothing reaches them.
 *
 * There is no display interrupt and no raster, so the frame is only a
 * presentation period: the CPU runs for 1/50s, the key-scan timer fires twice
 * inside it, and the LCD is drawn from RAM at the end.
 *
 * Powering off (port 70h) stops the CPU and blanks the LCD; RAM, the clock and
 * the card keep their contents, as they do on the battery. The On/Off button is
 * an NMI while the machine runs (on the NC200 one more maskable interrupt), on which the firmware puts its state away and
 * switches itself off, and the reset line while it is off, on which the firmware
 * finds that state and carries on. The clock's alarm switches it on the same way:
 * the firmware sets one for its next alarm call as the last thing it does.
 *
 * Snapshots are zx84's own `.nc100state` (`snapshots/nc100-state.ts`).
 */

import { Z80 } from '@/cores/z80.ts';
import { I8251 } from '@/cores/i8251.ts';
import { Tc8521 } from '@/cores/tc8521.ts';
import { Mc146818, type ClockTime } from '@/cores/mc146818.ts';
import { UPD765A } from '@/cores/upd765a.ts';
import { Audio } from '@/audio.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { Z80MachineBase } from '@/machines/shared/z80-machine-base.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import { Z80Trace } from '@/debug/z80/trace.ts';
import type { HardwareColors } from '@/display/recolor.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import {
  NC100_CELL_HEIGHT, NC100_CELL_WIDTH, NC100_INVERSE, NC100_OCR_COLS,
  nc100CellsHtml, nc100CellsText, nc100Font, nc100ScreenCells,
  type Nc100Font, type Nc100OcrCells,
} from '@/ocr/nc100.ts';
import type { Nc100OcrGrid, OcrGridName } from '@/ocr/ocr.ts';
import type {
  BorderMode, Machine, MachineDescriptor, MachineHost, MachineKind, SettingsView,
} from '@/machines/machine.ts';
import {
  NC100_CARD_MAX, NC100_CPU_CLOCK, NC100_LCD_WIDTH, NC100_PAGE_SIZE, NC100_TSTATES_PER_FRAME,
  PORT_KEYBOARD,
} from './constants.ts';
import { ENGLISH_NC150_SIZE, englishNc150 } from './english-nc150.ts';
import { ncBoard, type NcBoard } from './board.ts';
import {
  CLOCK_CATCH_UP_LIMIT, NV_FLUSH_FRAMES, NV_FLUSH_FRAMES_BUSY, nvChecksum, nvKeys, type NvKeys,
} from './nonvolatile.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import { StateReader, StateWriter, crc32 } from '@/machines/shared/state-io.ts';
import { ncLanguage, type Nc100Model, type NcLanguage } from './models.ts';
import { Nc100Memory } from './nc100-memory.ts';
import { Nc100Keyboard, ncKeys } from './nc100-keyboard.ts';
import { Nc100Video } from './nc100-video.ts';
import { Nc100Asic } from './asic.ts';
import { nc100PortIn, nc100PortOut, wireNc100PortIO } from './nc100-io.ts';
import { nc100Descriptor } from './descriptor.ts';
import { createNc100Services, type Nc100Services } from './services/index.ts';

/** The beeper is the only sound source, so there is no PSG to keep in step with the sample rate. */
const NO_PSG = { setSampleRate(_rate: number): void { /* no PSG fitted */ } };

/** Serial output kept for inspection, so a program that never stops printing cannot grow without bound. */
const SERIAL_OUT_CAP = 0x10000;

/** What the machine asks of its clock chip, whichever it has. */
interface ClockChip {
  setTime(t: ClockTime): void;
  advance(seconds: number): void;
  takeAlarm(): boolean;
  saveState(w: StateSink): void;
  loadState(r: StateSource): void;
}

export class Nc100Machine extends Z80MachineBase implements Machine {
  readonly kind: MachineKind = 'nc100';
  readonly model: Nc100Model;
  readonly board: NcBoard;
  readonly clock = NC100_CPU_CLOCK;
  private readonly tPerFrame = NC100_TSTATES_PER_FRAME;

  readonly services: Nc100Services;

  readonly cpu = new Z80();
  readonly memory: Nc100Memory;
  readonly keyboard: Nc100Keyboard;
  readonly video: Nc100Video;
  private flatPanel = false;
  readonly uart = new I8251();
  /** The NC100's clock. */
  readonly rtc = new Tc8521();
  /** The NC200's clock. */
  readonly cmos = new Mc146818();
  private readonly clockChip: ClockChip;
  /** The NC200's floppy controller. */
  readonly fdc = new UPD765A();
  readonly asic: Nc100Asic;

  readonly mixer: AudioMixer;
  readonly audio = new Audio();
  display: IScreenRenderer | null;

  readonly activity = { kbdReads: 0, beeps: 0, fdcAccesses: 0 };

  /** Bytes the program has sent out of the serial port. */
  readonly serialOut: number[] = [];

  /** Host time in ms; replaceable so a test can hold the clock still. */
  wallClock: () => number = () => Date.now();
  private lastWall = 0;

  /** File name of the card in the slot, '' with none. */
  cardName = '';
  /** The card has been written to since it went in or was last saved to a file, as
   *  of the last check for changes (`NV_FLUSH_FRAMES`). */
  cardDirty = false;

  private host: MachineHost | null = null;
  private readonly _pixels: Uint8Array;

  // Non-volatile state: see restorePersisted() and flushNonVolatile().
  private readonly nv: NvKeys;
  private nvReady = false;
  private nvRamSum = -1;
  private nvCardSum = -1;
  private nvFrames = 0;
  /** The program has run since the CPU was last reset. */
  private hasRun = false;
  /** The ROM's fonts, indexed on first use; null when it has none we know. */
  private font: Nc100Font | null | undefined;

  constructor(
    model: Nc100Model, display: IScreenRenderer | null = null,
    /** The firmware's and the keyboard's. */
    readonly language: NcLanguage = ncLanguage(model),
  ) {
    super();
    this.model = model;
    this.board = ncBoard(model);
    this.nv = nvKeys(model, language);
    this.display = display;
    this.memory = new Nc100Memory(this.board.romSize, this.board.ramSize);
    this.keyboard = new Nc100Keyboard(ncKeys(model), language);
    this.video = new Nc100Video(this.board);
    this.clockChip = this.board.clock === 'mc146818' ? this.cmos : this.rtc;
    this.fdc.connected[1] = false;
    this.mixer = new AudioMixer(this.clock);
    this.asic = new Nc100Asic(this.uart, this.board);
    this._pixels = new Uint8Array(this.video.pixels.buffer);

    this.cpu.onInterrupt = (handler, nmi) => this.noteInterrupt(handler, nmi);
    this.cpu.read8 = (addr: number): number => {
      const value = this.memory.readByte(addr);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xffff, value, 'read');
      return value;
    };
    this.cpu.write8 = (addr: number, v: number): void => {
      this.memory.writeByte(addr, v);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xffff, v & 0xff, 'write');
    };
    wireNc100PortIO(this);

    this.uart.onTxByte = (value) => {
      if (this.serialOut.length < SERIAL_OUT_CAP) this.serialOut.push(value);
    };

    this.setClockToHostTime();
    this.services = createNc100Services(this, () => this.host);
    this.resetPin();
  }

  // ── Machine SPI ────────────────────────────────────────────────────────

  get descriptor(): MachineDescriptor { return nc100Descriptor(this.model, this.language === 'en' ? 'uk' : this.language); }
  get pixels(): Uint8Array { return this._pixels; }
  get frameWidth(): number { return NC100_LCD_WIDTH; }
  get frameHeight(): number { return this.board.lcdLines; }
  get tStatesPerFrame(): number { return this.tPerFrame; }
  get cpuClockHz(): number { return this.clock; }

  attachHost(host: MachineHost): void { this.host = host; }
  applySettings(view: SettingsView): void {
    this.fdc.writeProtect[0] = view.get('write-protect-a', false);
  }
  setBorderSize(_mode: BorderMode): void { /* the LCD has no border */ }

  /** Install the system ROM (256K, or 512K on the NC150 and NC200; a smaller
   *  image repeats to fill it), or the ROMs an English NC150 is made from. */
  loadROM(data: Uint8Array): void {
    if (this.model === 'nc150' && data.length === ENGLISH_NC150_SIZE) {
      const { rom, unexpected } = englishNc150(data);
      if (unexpected) this.host?.setStatus(`No English NC150: ${unexpected} is not the expected ROM`);
      data = rom;
    }
    this.memory.loadRom(data);
    this.font = undefined;
  }

  /**
   * Restart the machine, keeping the user's files: off and on again.
   *
   * The reset pin alone would lose them. The firmware wipes its memory unless it
   * was switched off properly, so a running one is allowed to do that first. The
   * wipe is {@link clearBatteryRam}.
   */
  reset(): void {
    const down = this.poweredDownState();
    if (down) {
      this.memory.ram.set(down.ram);
      this.clockChip.loadState(new StateReader(down.clock));
    }
    this.resetPin();
  }

  /** Reset pin: the CPU and gate array restart. RAM, the card and the clock are
   *  on the battery and keep what they hold. */
  private resetPin(): void {
    this.restart();
    this.keyboard.reset();
    this.mixer.reset();
    this.resetFrameCount();
    this.activity.kbdReads = 0;
    this.activity.beeps = 0;
    this.activity.fdcAccesses = 0;
  }

  /** The CPU and what is reset along with it. A key held down stays down. */
  private restart(): void {
    this.hasRun = false;
    this.cpu.reset();
    this.memory.reset();
    this.uart.reset();
    this.fdc.reset();
    this.asic.reset(this.cpu.tStates);
    this.fdc.setMotor(false);
  }

  // ── Power ──────────────────────────────────────────────────────────────

  /** Press the On/Off button. */
  pressPower(): void {
    if (this.asic.poweredOff) this.restart();
    else this.askToSwitchOff();
  }

  private askToSwitchOff(): void {
    if (this.board.irq.power !== 0) this.asic.powerButton();
    else this.cpu.nmi();
  }

  /**
   * RAM and the clock as they would be with the machine switched off now, or
   * null when the program does not switch off when asked (or has yet to run).
   *
   * What makes the difference is the firmware's own doing — it signs its RAM and
   * saves the CPU's registers there — so this presses the On/Off button, lets it
   * get on with it, and then puts the machine back exactly as it was.
   */
  private poweredDownState(): { ram: Uint8Array; clock: Uint8Array } | null {
    const take = () => {
      const w = new StateWriter();
      this.clockChip.saveState(w);
      return { ram: this.memory.ram.slice(), clock: w.finish() };
    };
    if (this.asic.poweredOff) return take();
    if (!this.hasRun) return null;

    const { cpu, asic, board, fdc } = this;
    const before = new StateWriter();
    before.section('CPU ', () => cpu.saveState(before));
    before.section('ASIC', () => asic.saveState(before));
    before.section('UART', () => this.uart.saveState(before));
    before.section('RTC ', () => this.clockChip.saveState(before));
    if (board.floppy) {
      before.section('NC20', () => asic.saveNc200State(before));
      before.section('FDC ', () => fdc.saveState(before));
    }
    const diskProtected = fdc.writeProtect[0];
    fdc.writeProtect[0] = true;                         // so the disk needs no copy either
    const { memory } = this;
    const ram = memory.ram.slice();
    const ports = memory.ports.slice();
    const { card, cardWriteProtected } = memory;
    if (card) memory.setCard(card, true);               // so it needs no copy
    const { portInHandler, portOutHandler, read8, write8, onInterrupt } = cpu;
    const activity = { ...this.activity };
    const serialLength = this.serialOut.length;
    const printerLength = asic.printerOut.length;

    // Past the hooks the debugger watches: none of this happens as far as it knows.
    cpu.onInterrupt = null;
    cpu.read8 = (addr) => memory.readByte(addr);
    cpu.write8 = (addr, value) => memory.writeByte(addr, value);
    // The NC200 leaves by way of its interrupt handler, which reads the keys. It
    // finds none down: a key being typed is for the program to have, not this.
    const interrupts = board.irq.power !== 0;
    cpu.portInHandler = (port) => (interrupts && (port & 0xf0) === PORT_KEYBOARD ? 0 : nc100PortIn(this, port & 0xff));
    cpu.portOutHandler = (port, value) => nc100PortOut(this, port & 0xff, value & 0xff);
    const limit = cpu.tStates + (asic.motorOn ? board.powerDownLimitBusy : board.powerDownLimit);
    let state: { ram: Uint8Array; clock: Uint8Array } | null = null;
    try {
      this.askToSwitchOff();
      while (!asic.poweredOff && cpu.tStates < limit) {
        if (interrupts && asic.irqLine) cpu.interrupt();
        cpu.step();
        if (interrupts) {
          asic.scan(cpu.tStates);
          asic.tickFdc(cpu.tStates);
        }
      }
      if (asic.poweredOff) state = take();
    } finally {
      Object.assign(cpu, { portInHandler, portOutHandler, read8, write8, onInterrupt });
      const r = new StateReader(before.finish());
      cpu.loadState(r.section('CPU '));
      asic.loadState(r.section('ASIC'));
      this.uart.loadState(r.section('UART'));
      this.clockChip.loadState(r.section('RTC '));
      if (board.floppy) {
        asic.loadNc200State(r.section('NC20'));
        fdc.loadState(r.section('FDC '));
      }
      fdc.writeProtect[0] = diskProtected;
      memory.ram.set(ram);
      if (card) memory.setCard(card, cardWriteProtected);
      ports.forEach((value, slot) => memory.setPort(slot, value));
      Object.assign(this.activity, activity);
      this.serialOut.length = serialLength;
      asic.printerOut.length = printerLength;
    }
    return state;
  }

  // ── Memory card ────────────────────────────────────────────────────────

  /**
   * Put a card in the slot. Cards are static RAM of 16K to 1MB in a power of
   * two (the paging port's six page bits are the most a card can be addressed
   * with). The image is copied: the card is writable and is the machine's own
   * from here on.
   */
  insertCard(data: Uint8Array, name: string, writeProtected = false, dirty = false): void {
    const len = data.length;
    if (len < NC100_PAGE_SIZE || len > NC100_CARD_MAX || (len & (len - 1)) !== 0) {
      throw new RangeError(`A memory card is a power of two from 16K to 1MB, not ${len} bytes`);
    }
    this.memory.setCard(data.slice(), writeProtected);
    this.cardName = name;
    this.cardDirty = dirty;
    this.nvCardSum = -1;
    this.flushNonVolatile();
  }

  /** Take the card out. The battery-backed copy is dropped with it. */
  ejectCard(): void {
    if (this.memory.card === null) return;
    this.memory.setCard(null);
    this.cardName = '';
    this.cardDirty = false;
    this.nvCardSum = -1;
    if (this.nvReady) this.host?.persistMedia(this.nv.card, null, '');
  }

  /** Slide the card's write-protect switch. */
  setCardWriteProtected(on: boolean): void {
    const card = this.memory.card;
    if (card !== null) this.memory.setCard(card, on);
  }

  /** A copy of the card's contents as it stands (what a program has written
   *  to it included), or null with the slot empty. */
  cardImage(): Uint8Array | null { return this.memory.card?.slice() ?? null; }

  // ── Battery-backed state ───────────────────────────────────────────────
  //
  // The RAM holds the user's files and the card is a disk, so neither may be
  // lost with the page. The host keeps them (MachineHost.persistMedia); the
  // machine says when. RAM changes all the time (the firmware redraws the
  // clock), so it is compared against a digest every couple of seconds, and
  // flushed whenever the machine is paused or torn down.

  async restorePersisted(): Promise<void> {
    const host = this.host;
    if (!host?.restoreMedia) return;
    try {
      const ram = await host.restoreMedia(this.nv.ram);
      if (ram && ram.data.length === this.board.ramSize) {
        this.memory.ram.set(ram.data);
        const clock = await host.restoreMedia(this.nv.clock);
        if (clock) this.restoreClock(new StateReader(clock.data));
        // It is about to be switched on anyway, whatever alarms have passed.
        this.clockChip.takeAlarm();
      }
      const card = await host.restoreMedia(this.nv.card);
      if (card) {
        this.memory.setCard(card.data.slice());
        this.cardName = card.name;
      }
    } catch { /* unreadable storage: start empty */ }
    // What was just loaded is already stored; only changes from here are saved.
    this.nvRamSum = nvChecksum(this.memory.ram);
    this.nvCardSum = this.memory.card ? nvChecksum(this.memory.card) : -1;
    this.nvReady = true;
  }

  /** Hand changed RAM and card contents to the host. `force` saves them regardless. */
  flushNonVolatile(force = false): void {
    const host = this.host;
    if (!host || !this.nvReady) return;
    const ramSum = nvChecksum(this.memory.ram);
    if (force || ramSum !== this.nvRamSum) {
      // As the firmware leaves it when it switches off, or as it stands if it won't.
      const down = this.poweredDownState();
      host.persistMedia(this.nv.ram, down?.ram ?? this.memory.ram.slice(), 'battery-ram');
      host.persistMedia(this.nv.clock, this.clockImage(down?.clock), 'clock');
      this.nvRamSum = ramSum;
    }
    const card = this.memory.card;
    if (card) {
      const cardSum = nvChecksum(card);
      if (force || cardSum !== this.nvCardSum) {
        // -1 is a card that has only just gone in.
        if (this.nvCardSum !== -1 && cardSum !== this.nvCardSum) this.cardDirty = true;
        host.persistMedia(this.nv.card, card.slice(), this.cardName || 'card.card');
        this.nvCardSum = cardSum;
      }
    }
  }

  /** Cold start: wipe the RAM, as taking the batteries out would, and reset. */
  clearBatteryRam(): void {
    this.memory.ram.fill(0);
    this.resetPin();
    this.flushNonVolatile(true);
  }

  override stop(): void {
    this.flushNonVolatile();
    super.stop();
  }

  override destroy(): void {
    this.flushNonVolatile();
    super.destroy();
  }

  // ── Clock ──────────────────────────────────────────────────────────────

  /** Set the clock to the host's local time and let it run. */
  private setClockToHostTime(): void {
    const now = new Date(this.wallClock());
    // The NC200's firmware takes the time to be in binary, by the 24-hour clock.
    this.cmos.select(0x0b);
    this.cmos.writeData(0x06);
    this.clockChip.setTime({
      year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate(),
      weekday: now.getDay(), hour: now.getHours(), min: now.getMinutes(), sec: now.getSeconds(),
    });
    this.rtc.write(0x0d, 0x08);                 // timer enabled, clock page
    this.lastWall = this.wallClock();
  }

  /** The clock chip's state (as given, or as it stands) and the time it was taken. */
  private clockImage(state?: Uint8Array): Uint8Array {
    const w = new StateWriter();
    w.f64(this.wallClock());
    if (state) w.raw(state);
    else this.clockChip.saveState(w);
    return w.finish();
  }

  /** Put a {@link clockImage} back, wound on by the time that has passed since:
   *  the battery kept it running. */
  private restoreClock(r: StateReader): void {
    const takenAt = r.f64();
    const now = this.wallClock();
    this.clockChip.loadState(r);
    const seconds = (now - takenAt) / 1000;
    if (seconds > 0) this.clockChip.advance(Math.min(seconds, CLOCK_CATCH_UP_LIMIT));
    this.lastWall = now;
  }

  /** Let the clock catch up with real time — not emulated time, so turbo does
   *  not make it race. */
  private syncClock(): void {
    const now = this.wallClock();
    const seconds = (now - this.lastWall) / 1000;
    this.lastWall = now;
    if (seconds > 0) this.clockChip.advance(Math.min(seconds, CLOCK_CATCH_UP_LIMIT));
  }

  // ── Snapshot state (.nc100state) ───────────────────────────────────────

  stateRomCrcs(): number[] { return [crc32(this.memory.rom)]; }

  /** Write the machine's sections of a snapshot (see snapshots/nc100-state.ts). */
  saveState(w: StateWriter, withMedia: boolean): void {
    this.completeFrame();
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameStartT); w.f64(this.frameEndT); w.f64(this.frameNumber);
      w.bool(this.hasRun);
    });
    w.section('MEM ', () => this.memory.saveState(w));
    w.section('CARD', () => {
      w.bool(withMedia);
      if (!withMedia) return;
      const { card, cardWriteProtected } = this.memory;
      w.bool(card !== null);
      if (card) { w.bool(cardWriteProtected); w.str(this.cardName); w.bytes(card); }
    });
    w.section('ASIC', () => this.asic.saveState(w));
    w.section('UART', () => this.uart.saveState(w));
    w.section('RTC ', () => w.raw(this.clockImage()));
    if (!this.board.floppy) return;
    w.section('NC20', () => this.asic.saveNc200State(w));
    w.section('DISK', () => {
      w.bool(withMedia);
      if (withMedia) this.services.disks.saveState(w);
    });
    w.section('FDC ', () => this.fdc.saveState(w));
  }

  /** Restore a state written by {@link saveState}. The frame loop must be stopped. */
  loadState(r: StateReader): void {
    this.cpu.loadState(r.section('CPU '));
    {
      const s = r.section('MACH');
      this.frameStartT = s.f64(); this.frameEndT = s.f64(); this.frameNumber = s.f64();
      this.hasRun = s.bool();
    }
    this.memory.loadState(r.section('MEM '));
    {
      // Set directly: insertCard saves what the batteries hold, and the machine
      // is only half restored.
      const s = r.section('CARD');
      if (s.bool()) {
        if (s.bool()) {
          const writeProtected = s.bool();
          this.cardName = s.str();
          this.memory.setCard(s.bytes(NC100_CARD_MAX), writeProtected);
          this.cardDirty = false;
          this.nvCardSum = -1;
        } else {
          this.ejectCard();
        }
      }
    }
    this.asic.loadState(r.section('ASIC'));
    this.uart.loadState(r.section('UART'));
    this.restoreClock(r.section('RTC '));
    if (this.board.floppy) {
      this.asic.loadNc200State(r.section('NC20'));
      const s = r.section('DISK');
      if (s.bool()) this.services.disks.loadState(s);
      this.fdc.loadState(r.section('FDC '));
    }

    // What the state does not hold: nothing is part-way through a frame, and no
    // key is down.
    this.midFrame = false;
    this.keyboard.reset();
    this.clearInterrupts();
    this.audio.reset();
    this.mixer.reset();
    this.drawScreen();
  }

  // ── Screen ─────────────────────────────────────────────────────────────

  /** Draw the LCD from RAM as it stands, and show it. */
  drawScreen(): void {
    this.video.setBacklight(this.asic.backlight);
    if (this.asic.poweredOff) this.video.blank();
    else this.video.render(this.memory.ram, this.displayStart);
    this.needsDisplay = true;
    if (this.display) this.display.updateTexture(this._pixels);
  }

  /** RAM address of the display's first byte. */
  get displayStart(): number { return this.video.displayStart(this.asic.displayPort); }

  setFlatPanel(on: boolean): boolean {
    if (on === this.flatPanel) return false;
    this.flatPanel = on;
    this.video.setFlatPanel(on);
    return true;
  }

  /** Which lets `refreshColors` repaint a picture that is not being redrawn. */
  protected override get mappedColors(): HardwareColors { return [this.video.off, this.video.on]; }

  /** The screen as text cells, or null when the ROM's fonts are not where the
   *  Amstrad firmware keeps them. */
  private screenCells(): Nc100OcrCells | null {
    if (this.font === undefined) this.font = nc100Font(this.memory.rom);
    if (this.font === null) return null;
    return nc100ScreenCells(this.memory.ram, this.displayStart, this.font, this.board.lcdLines / NC100_CELL_HEIGHT);
  }

  ocrScreenForMcp(_mode?: string): string {
    if (this.asic.poweredOff) return `[${this.model}] The machine is switched off.`;
    const cells = this.screenCells();
    return cells ? nc100CellsText(cells) : ocrUnavailable(this.model);
  }

  /** The TEXT overlay's view of the screen. The cells it covers are painted out
   *  of the picture, dark where the text is inverse. */
  transcribe(): { text: string; html: string; grid: OcrGridName } {
    const cells = this.asic.poweredOff ? null : this.screenCells();
    const grid: Nc100OcrGrid = this.model === 'nc200' ? '80x16' : '80x8';
    if (!cells) return { text: '', html: '', grid };
    const pixels = this.video.pixels;
    for (let row = 0; row < cells.rows; row++) {
      for (let col = 0; col < NC100_OCR_COLS; col++) {
        const i = row * NC100_OCR_COLS + col;
        if (!cells.mask[i]) continue;
        const fill = cells.styles[i] & NC100_INVERSE ? this.video.on : this.video.off;
        for (let y = 0; y < NC100_CELL_HEIGHT; y++) {
          const at = (row * NC100_CELL_HEIGHT + y) * NC100_LCD_WIDTH + col * NC100_CELL_WIDTH;
          pixels.fill(fill, at, at + NC100_CELL_WIDTH);
        }
      }
    }
    if (this.display) this.display.updateTexture(this._pixels);
    return {
      text: nc100CellsText(cells),
      html: nc100CellsHtml(cells, cssColour(this.video.on), cssColour(this.video.off)),
      grid,
    };
  }

  // ── Debug SPI ──────────────────────────────────────────────────────────

  protected override tracer = new Z80Trace(this);

  /** The LCD's block of RAM, for the `screenExport`. */
  screenExportBytes(): Uint8Array {
    const start = this.displayStart;
    return this.memory.ram.slice(start, start + this.video.bytes);
  }

  /** Raw internal RAM for the `.bin` save. */
  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.ramSnapshot(), filename: `ram-${this.model}.bin` };
  }

  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    return value === 'rom-system' ? { data: this.memory.rom, baseAddr: 0 } : null;
  }

  // ── Beam ───────────────────────────────────────────────────────────────

  /** The LCD has no raster to report; the beam is the cycle count within the
   *  presentation frame, divided into the display lines for convenience. */
  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    const lines = this.board.lcdLines;
    return {
      cyclesPerLine: this.tPerFrame / lines,
      linesPerFrame: lines,
      displayStart: 0,
      note: `the LCD scans RAM continuously and raises no display interrupt; a frame is a 1/50s presentation period and a line is 1/${lines} of it. The 10ms key-scan interrupt falls twice in each frame`,
    };
  }

  // ── Frame ──────────────────────────────────────────────────────────────

  protected get audioChip() { return NO_PSG; }
  protected framePixels(): Uint8Array { return this._pixels; }
  protected inTurbo(): boolean { return this.turbo; }

  protected runFrame(): void {
    const debugStep = this.needsInstructionChecks();
    const skipAudio = this.speedMultiplier !== 1;
    // A frame a stop left part-way carries on where it was.
    if (!this.openFrame(this.tPerFrame)) {
      this.activity.kbdReads = 0;
      this.activity.beeps = 0;
      this.activity.fdcAccesses = 0;
      this.syncClock();
      if (this.clockChip.takeAlarm() && this.asic.poweredOff) this.pressPower();
    }
    this.portWatchHit = null;
    this.memWatchHit = null;
    this.hasRun = true;

    const cpu = this.cpu;
    const asic = this.asic;
    let lastAudioT = cpu.tStates;

    while (cpu.tStates < this.frameEndT) {
      if (asic.poweredOff) {
        // The CPU is stopped; time passes on the key-scan timer alone.
        cpu.tStates = this.frameEndT;
        asic.scan(cpu.tStates);
        break;
      }
      // /INT is a level: held low until the program clears the source.
      if (asic.irqLine) cpu.interrupt();
      if (debugStep && this.checkStops(cpu.pc)) {
        this.midFrame = true;
        this.needsDisplay = true;
        return;
      }
      if (debugStep) this.beforeInsn(cpu.pc);
      cpu.step();
      const stopped = debugStep && this.afterInsn();

      if (cpu.tStates >= asic.nextScanT) {
        asic.scan(cpu.tStates);
        this.keyboard.scan();
      }
      if (cpu.tStates >= asic.fdcIrqAt) asic.tickFdc(cpu.tStates);

      if (!skipAudio) {
        const elapsed = cpu.tStates - lastAudioT;
        if (elapsed > 0) {
          this.mixer.accumulateLevel(asic.beeper.advance(elapsed), elapsed);
          this.mixer.generateSamples(this.audio, null, false);
          lastAudioT = cpu.tStates;
        }
      }

      if (stopped) {
        this.midFrame = true;
        this.needsDisplay = true;
        return;
      }
    }

    this.drawScreen();

    // The firmware takes its time to switch off with the drive running, so a save
    // waits for it to stop — though not for ever.
    if (++this.nvFrames >= (this.asic.motorOn ? NV_FLUSH_FRAMES_BUSY : NV_FLUSH_FRAMES)) {
      this.nvFrames = 0;
      this.flushNonVolatile();
    }
  }
}

const ocrUnavailable = (model: Nc100Model): string =>
  `[${model}] OCR unavailable: this ROM does not have the Amstrad firmware's fonts, `
  + 'so the screen cannot be transcribed.';

/** An ABGR pixel as a CSS colour. */
function cssColour(abgr: number): string {
  return `rgb(${abgr & 0xff},${(abgr >> 8) & 0xff},${(abgr >> 16) & 0xff})`;
}
