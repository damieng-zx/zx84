/**
 * Nc100Machine — the Amstrad NC100 Notepad motherboard.
 *
 * A Z80 at 4.606MHz behind a gate array that pages 256K of ROM, 64K of
 * battery-backed RAM and a PCMCIA memory card through four 16K windows (see
 * nc100-memory.ts), scans the keyboard every 10ms, raises the one maskable
 * interrupt, and drives a two-channel beeper (asic.ts, beeper.ts). The LCD is
 * read straight out of RAM (nc100-video.ts). A µPD71051 USART and a TC8521
 * clock sit on the I/O bus (nc100-io.ts); both are commodity cores.
 *
 * There is no display interrupt and no raster, so the frame is only a
 * presentation period: the CPU runs for 1/50s, the key-scan timer fires twice
 * inside it, and the LCD is drawn from RAM at the end.
 *
 * Powering off (port 70h) stops the CPU and blanks the LCD; RAM, the clock and
 * the card keep their contents, as they do on the battery.
 */

import { Z80 } from '@/cores/z80.ts';
import { I8251 } from '@/cores/i8251.ts';
import { Tc8521 } from '@/cores/tc8521.ts';
import { Audio } from '@/audio.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { Z80MachineBase } from '@/machines/shared/z80-machine-base.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import { Z80Trace } from '@/debug/z80/trace.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  BorderMode, Machine, MachineDescriptor, MachineHost, MachineKind, SettingsView,
} from '@/machines/machine.ts';
import {
  NC100_CARD_MAX, NC100_CPU_CLOCK, NC100_LCD_BYTES, NC100_LCD_HEIGHT, NC100_LCD_WIDTH,
  NC100_PAGE_SIZE, NC100_RAM_SIZE, NC100_TSTATES_PER_FRAME,
} from './constants.ts';
import { NV_CARD, NV_FLUSH_FRAMES, NV_RAM, nvChecksum } from './nonvolatile.ts';
import type { Nc100Model } from './models.ts';
import { Nc100Memory } from './nc100-memory.ts';
import { Nc100Keyboard } from './nc100-keyboard.ts';
import { Nc100Video } from './nc100-video.ts';
import { Nc100Asic } from './asic.ts';
import { wireNc100PortIO } from './nc100-io.ts';
import { nc100Descriptor } from './descriptor.ts';
import { createNc100Services, type Nc100Services } from './services/index.ts';

/** The beeper is the only sound source, so there is no PSG to keep in step with the sample rate. */
const NO_PSG = { setSampleRate(_rate: number): void { /* no PSG fitted */ } };

/** Serial output kept for inspection, so a program that never stops printing cannot grow without bound. */
const SERIAL_OUT_CAP = 0x10000;

export class Nc100Machine extends Z80MachineBase implements Machine {
  readonly kind: MachineKind = 'nc100';
  readonly model: Nc100Model;
  readonly clock = NC100_CPU_CLOCK;
  private readonly tPerFrame = NC100_TSTATES_PER_FRAME;

  readonly services: Nc100Services;

  readonly cpu = new Z80();
  readonly memory = new Nc100Memory();
  readonly keyboard = new Nc100Keyboard();
  readonly video = new Nc100Video();
  readonly uart = new I8251();
  readonly rtc = new Tc8521();
  readonly asic: Nc100Asic;

  readonly mixer: AudioMixer;
  readonly audio = new Audio();
  display: IScreenRenderer | null;

  readonly activity = { kbdReads: 0, beeps: 0 };

  /** Bytes the program has sent out of the serial port. */
  readonly serialOut: number[] = [];

  /** Host time in ms; replaceable so a test can hold the clock still. */
  wallClock: () => number = () => Date.now();
  private lastWall = 0;

  /** File name of the card in the slot, '' with none. */
  cardName = '';

  private host: MachineHost | null = null;
  private readonly _pixels: Uint8Array;

  // Non-volatile state: see restorePersisted() and flushNonVolatile().
  private nvReady = false;
  private nvRamSum = -1;
  private nvCardSum = -1;
  private nvFrames = 0;

  constructor(model: Nc100Model, display: IScreenRenderer | null = null) {
    super();
    this.model = model;
    this.display = display;
    this.mixer = new AudioMixer(this.clock);
    this.asic = new Nc100Asic(this.uart);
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
    this.reset();
  }

  // ── Machine SPI ────────────────────────────────────────────────────────

  get descriptor(): MachineDescriptor { return nc100Descriptor(this.model); }
  get pixels(): Uint8Array { return this._pixels; }
  get frameWidth(): number { return NC100_LCD_WIDTH; }
  get frameHeight(): number { return NC100_LCD_HEIGHT; }
  get tStatesPerFrame(): number { return this.tPerFrame; }
  get cpuClockHz(): number { return this.clock; }

  attachHost(host: MachineHost): void { this.host = host; }
  applySettings(_view: SettingsView): void { /* no Hardware-pane options yet */ }
  setBorderSize(_mode: BorderMode): void { /* the LCD has no border */ }

  /** Install the system ROM (256K; a smaller image repeats to fill it). */
  loadROM(data: Uint8Array): void { this.memory.loadRom(data); }

  /** Reset pin: the CPU and gate array restart, but RAM, the card and the clock
   *  are on the battery and keep what they hold. */
  reset(): void {
    this.cpu.reset();
    this.memory.reset();
    this.keyboard.reset();
    this.uart.reset();
    this.asic.reset(this.cpu.tStates);
    this.mixer.reset();
    this.resetFrameCount();
    this.activity.kbdReads = 0;
    this.activity.beeps = 0;
  }

  // ── Memory card ────────────────────────────────────────────────────────

  /**
   * Put a card in the slot. Cards are static RAM of 16K to 1MB in a power of
   * two (the paging port's six page bits are the most a card can be addressed
   * with). The image is copied: the card is writable and is the machine's own
   * from here on.
   */
  insertCard(data: Uint8Array, name: string, writeProtected = false): void {
    const len = data.length;
    if (len < NC100_PAGE_SIZE || len > NC100_CARD_MAX || (len & (len - 1)) !== 0) {
      throw new RangeError(`A memory card is a power of two from 16K to 1MB, not ${len} bytes`);
    }
    this.memory.setCard(data.slice(), writeProtected);
    this.cardName = name;
    this.nvCardSum = -1;
    this.flushNonVolatile();
  }

  /** Take the card out. The battery-backed copy is dropped with it. */
  ejectCard(): void {
    if (this.memory.card === null) return;
    this.memory.setCard(null);
    this.cardName = '';
    this.nvCardSum = -1;
    if (this.nvReady) this.host?.persistMedia(NV_CARD, null, '');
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
      const ram = await host.restoreMedia(NV_RAM);
      if (ram && ram.data.length === NC100_RAM_SIZE) this.memory.ram.set(ram.data);
      const card = await host.restoreMedia(NV_CARD);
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
      host.persistMedia(NV_RAM, this.memory.ram.slice(), 'battery-ram');
      this.nvRamSum = ramSum;
    }
    const card = this.memory.card;
    if (card) {
      const cardSum = nvChecksum(card);
      if (force || cardSum !== this.nvCardSum) {
        host.persistMedia(NV_CARD, card.slice(), this.cardName || 'card.card');
        this.nvCardSum = cardSum;
      }
    }
  }

  /** Cold start: wipe the RAM, as taking the batteries out would, and reset. */
  clearBatteryRam(): void {
    this.memory.ram.fill(0);
    this.reset();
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

  /** Set the TC8521 to the host's local time and let it run. */
  private setClockToHostTime(): void {
    const now = new Date(this.wallClock());
    this.rtc.setTime({
      year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate(),
      weekday: now.getDay(), hour: now.getHours(), min: now.getMinutes(), sec: now.getSeconds(),
    });
    this.rtc.write(0x0d, 0x08);                 // timer enabled, clock page
    this.lastWall = this.wallClock();
  }

  /** Let the clock catch up with real time — not emulated time, so turbo does
   *  not make it race. */
  private syncClock(): void {
    const now = this.wallClock();
    const seconds = (now - this.lastWall) / 1000;
    this.lastWall = now;
    if (seconds > 0 && seconds < 3600) this.rtc.advance(seconds);
  }

  // ── Debug SPI ──────────────────────────────────────────────────────────

  protected override tracer = new Z80Trace(this);

  ocrScreenForMcp(_mode?: string): string {
    return '[nc100] OCR is not available yet: the screen is a 480x64 bitmap with no character grid.';
  }

  /** The LCD's 4K block of RAM, for the `screenExport`. */
  screenExportBytes(): Uint8Array {
    const start = Nc100Video.displayStart(this.asic.displayPort);
    return this.memory.ram.slice(start, start + NC100_LCD_BYTES);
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
   *  presentation frame, divided into the 64 display lines for convenience. */
  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: this.tPerFrame / NC100_LCD_HEIGHT,
      linesPerFrame: NC100_LCD_HEIGHT,
      displayStart: 0,
      note: 'the LCD scans RAM continuously and raises no display interrupt; a frame is a 1/50s presentation period and a line is 1/64 of it. The 10ms key-scan interrupt falls twice in each frame',
    };
  }

  // ── Frame ──────────────────────────────────────────────────────────────

  protected get audioChip() { return NO_PSG; }
  protected framePixels(): Uint8Array { return this._pixels; }
  protected inTurbo(): boolean { return this.turbo; }

  protected runFrame(): void {
    const skipAudio = this.speedMultiplier !== 1;
    // A frame a stop left part-way carries on where it was.
    if (!this.openFrame(this.tPerFrame)) {
      this.activity.kbdReads = 0;
      this.activity.beeps = 0;
      this.syncClock();
    }
    this.portWatchHit = null;
    this.memWatchHit = null;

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
      if (this.checkStops(cpu.pc)) {
        this.midFrame = true;
        this.needsDisplay = true;
        return;
      }
      this.beforeInsn(cpu.pc);
      cpu.step();
      const stopped = this.afterInsn();

      if (cpu.tStates >= asic.nextScanT) asic.scan(cpu.tStates);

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

    if (asic.poweredOff) this.video.blank();
    else this.video.render(this.memory.ram, Nc100Video.displayStart(asic.displayPort));
    this.needsDisplay = true;
    if (this.display) this.display.updateTexture(this._pixels);

    if (++this.nvFrames >= NV_FLUSH_FRAMES) {
      this.nvFrames = 0;
      this.flushNonVolatile();
    }
  }
}
