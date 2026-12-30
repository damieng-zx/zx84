/**
 * Apple III motherboard.
 *
 * A 6502B on a 2 MHz clock that the video slows down, 128K or more of RAM
 * reached through a zero-page register, a bank register and the enhanced
 * indirect addressing (apple3-memory.ts, apple3-cpu.ts), two 6522 VIAs that
 * hold those registers, a video generator with a loadable character set, a
 * 6-bit DAC, a clock chip, a serial port and the Disk II's controller with up
 * to four drives.
 *
 * Time is counted in ticks of the 2 MHz clock, and `cpu.tStates` is that
 * count: the core adds an instruction's cycles, and the machine then adds the
 * ticks the CPU lost. It loses every second one in 1 MHz mode, and in 2 MHz
 * mode while the 40 columns of a display line are being fetched.
 */

import { Audio } from '@/audio.ts';
import { M6522 } from '@/cores/m6522.ts';
import { Mc6551 } from '@/cores/mc6551.ts';
import { Mm58167 } from '@/cores/mm58167.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import { accessTime } from '@/debug/m6502/bus-cycles.ts';
import { M6502Trace } from '@/debug/m6502/trace.ts';
import type { HardwareColors } from '@/display/recolor.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import { soundDeviceGains } from '@/machines/machine.ts';
import type {
  AuxRomRequest, BorderMode, Machine, MachineDescriptor, MachineHost, MachineKind, SettingsView,
} from '@/machines/machine.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { LoadTurbo } from '@/machines/shared/apple/load-turbo.ts';
import { restoreWriteProtect } from '@/machines/shared/drive-count.ts';
import { M6502MachineBase } from '@/machines/shared/m6502-machine-base.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import { ocrApple3Text } from '@/ocr/apple3.ts';
import type { OcrResult } from '@/ocr/ocr.ts';
import { apple3Chips } from './apple3-chips.ts';
import { Apple3Cpu } from './apple3-cpu.ts';
import { Apple3Disk } from './apple3-disk.ts';
import { apple3IoLabel, createApple3Io } from './apple3-io.ts';
import { Apple3Joysticks } from './apple3-joystick.ts';
import { Apple3Keyboard } from './apple3-keyboard.ts';
import { Apple3Memory } from './apple3-memory.ts';
import { APPLE3_COLORS, Apple3Video, textRowOffset, type Apple3Output } from './apple3-video.ts';
import {
  APPLE3_ACTIVE_HEIGHT, APPLE3_ACTIVE_WIDTH, APPLE3_BORDER_LEFT, APPLE3_BORDER_TOP, APPLE3_DISPLAY_TICK,
  APPLE3_LINES_PER_FRAME, APPLE3_ROM_SIZE, APPLE3_SCREEN_HEIGHT, APPLE3_SCREEN_WIDTH, APPLE3_TICK_CLOCK,
  APPLE3_TICKS_PER_FRAME, APPLE3_TICKS_PER_LINE, APPLE3_VBL_LINE, ENV_1MHZ, ENV_RESET, ENV_VIDEO,
} from './constants.ts';
import { apple3Descriptor } from './descriptor.ts';
import { apple3ModelInfo, type Apple3Model } from './models.ts';
import { APPLE3_DEFAULT_OPTIONS, readApple3Options, type Apple3Options } from './options.ts';
import { createApple3Services, type Apple3Services } from './services/index.ts';

/** E-VIA port A inputs. */
const SLOT_IRQS = 0x30;
const NATIVE = 0x40;
const NO_IRQ = 0x80;
/** E-VIA port B input: high while the beam is blanked. */
const BLANKING = 0x40;
const DAC_BITS = 0x3F;

/** The beep at $C040 is 200 swings of a 2 kHz timer. */
const BEEP_HALF_CYCLE = APPLE3_TICK_CLOCK / 2000;
const BEEP_TICKS = 200 * BEEP_HALF_CYCLE;

class Apple3Speaker {
  level = 0;
  setSampleRate(): void { /* one bit, sampled by the mixer */ }
}

export class Apple3Machine extends M6502MachineBase implements Machine {
  readonly kind: MachineKind = 'apple3';
  readonly model: Apple3Model;
  options: Apple3Options = APPLE3_DEFAULT_OPTIONS;
  host: MachineHost | null = null;
  readonly services: Apple3Services;

  readonly cpu = new Apple3Cpu();
  readonly memory = new Apple3Memory(APPLE3_DEFAULT_OPTIONS.ram);
  /** The VIA at $FFD0: the environment on port A, the zero page on port B. */
  readonly dVia = new M6522();
  /** The VIA at $FFE0: the bank and interrupt lines on port A, the DAC on B. */
  readonly eVia = new M6522({ pb6Counting: true });
  readonly acia = new Mc6551(APPLE3_TICK_CLOCK);
  readonly clock = new Mm58167();
  readonly keyboard: Apple3Keyboard;
  readonly joysticks = new Apple3Joysticks();
  readonly video = new Apple3Video();
  readonly disk = new Apple3Disk((write) => this.accessTick(0xC0E0, write === true));
  readonly speaker = new Apple3Speaker();
  readonly mixer = new AudioMixer(APPLE3_TICK_CLOCK);
  readonly audio = new Audio();
  display: IScreenRenderer | null;

  /** What happened since the last frame, for the frame probe. */
  readonly activity = { kbdReads: 0, speaker: false };
  /** The frames it runs make no sound, so what the mixer holds is stale. */
  readonly loadTurbo = new LoadTurbo(this.disk, () => this.mixer.reset());

  /** Injectable for tests: the host's local time. */
  hostTime: () => Date = () => new Date();
  private clockSyncedAt = 0;
  private clockHostTime = 0;
  private beepAt = -Infinity;
  /** A tick over from the 1 MHz chips' last step. */
  private halfCycle = 0;
  /** The line being drawn, and the tick of the next thing the beam does. */
  private line = 0;
  private displaying = false;
  private rasterT = 0;

  constructor(model: Apple3Model, display?: IScreenRenderer | null) {
    super();
    this.model = model;
    this.display = display ?? null;
    this.keyboard = new Apple3Keyboard(model === 'apple3-plus');
    const { cpu, memory } = this;
    memory.io = createApple3Io(this);
    cpu.onInterrupt = (vector) => this.noteInterrupt(cpu.pc, vector === 0xFFFA);
    cpu.read = (addr) => {
      let value: number;
      if (cpu.xByte >= 0x80 && !cpu.pointing) {
        value = memory.readExtended(addr, cpu.xByte);
      } else {
        // Of the pointer's two bytes, the second one's X byte is what stays.
        if (cpu.pointing && addr < 0x100 && memory.extended) cpu.xByte = memory.xByteAt(addr);
        value = memory.readByte(addr);
      }
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr, value, 'read');
      return value;
    };
    cpu.write = (addr, val) => {
      if (cpu.xByte >= 0x80) memory.writeExtended(addr, cpu.xByte, val);
      else memory.writeByte(addr, val);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr, val & 0xFF, 'write');
    };
    // Each key gives a falling edge, whether or not the last was collected.
    this.keyboard.onKey = () => {
      this.eVia.setCA2(true);
      this.eVia.setCA2(false);
    };
    this.services = createApple3Services(this);
    this.resetHardware();
  }

  protected get audioChip(): Apple3Speaker { return this.speaker; }
  protected override get frameHz(): number { return APPLE3_TICK_CLOCK / APPLE3_TICKS_PER_FRAME; }
  get descriptor(): MachineDescriptor { return apple3Descriptor(this.model); }
  get pixels(): Uint8Array { return this.video.pixels; }
  get frameWidth(): number { return APPLE3_SCREEN_WIDTH; }
  get frameHeight(): number { return APPLE3_SCREEN_HEIGHT; }
  get tStatesPerFrame(): number { return APPLE3_TICKS_PER_FRAME; }
  get cpuClockHz(): number { return APPLE3_TICK_CLOCK; }
  get hardwareColors(): HardwareColors { return APPLE3_COLORS; }
  protected override get drawnInMappedColors(): boolean { return this.video.output === 'color'; }
  protected framePixels(): Uint8Array { return this.video.pixels; }
  protected inTurbo(): boolean { return this.turbo || this.loadTurbo.active; }

  attachHost(host: MachineHost): void { this.host = host; }

  // ── Set-up ─────────────────────────────────────────────────────────────

  loadROM(data: Uint8Array): void {
    this.memory.loadRom(data);
    this.setStatus(`${apple3ModelInfo(this.model).label} ROM loaded (${Math.min(data.length, APPLE3_ROM_SIZE)} bytes)`);
  }

  prepare(view: SettingsView): AuxRomRequest[] {
    this.fit(readApple3Options(view));
    restoreWriteProtect(this.services.disks, view, 4);
    return [];
  }

  /** Fit the RAM and drives. It empties the RAM, so do it before a reset. */
  fit(options: Apple3Options): void {
    this.options = options;
    this.memory.fit(options.ram);
    this.disk.fitted = options.drives;
  }

  applySettings(view: SettingsView): void {
    this.audio.setVolume(view.get('volume', 70) / 100);
    const gains = soundDeviceGains(this.descriptor.ui.soundDevices, view);
    this.mixer.beeperGain = gains.beeper;
    this.mixer.auxGain = gains.dac;
    this.loadTurbo.setEnabled(view.get('tape-turbo-load', true));
    const output = view.get<Apple3Output>('apple3-video', 'color');
    if (output !== this.video.output) {
      this.video.output = output;
      this.redraw();
    }
  }

  private redraw(): void {
    this.video.drawFrame(this.memory.ram, this.memory.system, this.videoOn);
    this.pictureChanged();
  }

  setBorderSize(mode: BorderMode): void {
    const frac = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(APPLE3_BORDER_LEFT * (1 - frac));
    const cropY = Math.round(APPLE3_BORDER_TOP * (1 - frac));
    this.display?.setViewport(cropX, cropY, APPLE3_SCREEN_WIDTH - cropX * 2, APPLE3_SCREEN_HEIGHT - cropY * 2);
  }

  reset(): void {
    this.stop();
    this.resetHardware();
    this.setStatus('Reset');
  }

  /** Switch off and on. The ROM tests the machine and boots the internal drive. */
  private resetHardware(): void {
    this.refreshResumed = false;
    this.memory.ram.fill(0);
    this.resetBoard();
    this.cpu.reset();
    this.resetFrameCount();
    this.acia.reset();
    this.keyboard.reset();
    this.joysticks.reset();
    this.disk.reset();
    this.video.reset();
    this.speaker.level = 0;
    this.beepAt = -Infinity;
    this.halfCycle = 0;
    this.activity.kbdReads = 0;
    this.activity.speaker = false;
    this.loadTurbo.stop();
    this.mixer.reset();
    const now = this.hostTime();
    this.clock.setTime({
      month: now.getMonth() + 1, day: now.getDate(), weekday: now.getDay(),
      hour: now.getHours(), min: now.getMinutes(), sec: now.getSeconds(),
    });
    // The chip has no year. SOS keeps it in the last two alarm latches, with
    // the bits it does not use set so that the alarm never goes off.
    const tens = Math.floor(now.getFullYear() / 10) % 10;
    const year = tens << 4 | now.getFullYear() % 10;
    this.clock.write(0x0E, year | 0xCC);
    this.clock.write(0x0F, year >> 2 | 0xCC);
    this.clockSyncedAt = 0;
    this.clockHostTime = now.getTime();
    this.needsDisplay = true;
  }

  /** What the RESET line reaches: the VIAs, and so the memory map. */
  private resetBoard(): void {
    this.dVia.reset();
    this.eVia.reset();
    this.memory.reset();
    this.portsChanged();
  }

  /** The RESET key. Alone it is a non-maskable interrupt, if the environment
   *  register lets it through; with CONTROL it resets the CPU, which boots. */
  pressResetKey(ctrl = this.keyboard.ctrlHeld): void {
    if (!ctrl) {
      if (this.memory.env & ENV_RESET) this.cpu.nmi();
      return;
    }
    this.resetBoard();
    // The clock everything is timed by does not start again with the CPU.
    const now = this.cpu.tStates;
    this.cpu.reset();
    this.cpu.tStates = now;
  }

  /** The boot ROM starts whatever is in the internal drive. */
  bootDisc(): void {
    this.resetHardware();
    this.setStatus('Boot: drive 1');
  }

  armBootTrap(kind: 'menu' | 'rom48k' | 'disk' | 'trdos' | 'plusd'): void {
    if (kind === 'disk') this.bootDisc();
  }

  // ── Registers in the VIAs ──────────────────────────────────────────────

  /** A VIA port or its direction was written: take the memory map from the pins. */
  portsChanged(): void {
    const { memory, dVia, eVia } = this;
    const env = dVia.peek(1), zeroPage = dVia.peek(0), a = eVia.peek(1);
    const bank = a & 0x0F, native = (a & NATIVE) !== 0;
    if (env === memory.env && zeroPage === memory.zeroPage && bank === memory.bank && native === memory.native) return;
    if (memory.native && !native) this.setStatus('Apple ][ emulation mode is not supported');
    memory.env = env;
    memory.zeroPage = zeroPage;
    memory.bank = bank;
    memory.native = native;
    memory.rebuild();
  }

  private get videoOn(): boolean { return (this.memory.env & ENV_VIDEO) !== 0; }

  private updateInterrupts(): void {
    this.eVia.setCA1(this.clock.irq);
    const irq = this.dVia.irq || this.eVia.irq || this.acia.irq;
    this.eVia.portAInput = NATIVE | SLOT_IRQS | (irq ? 0 : NO_IRQ);
    this.cpu.setIRQ(irq);
  }

  // ── Time ───────────────────────────────────────────────────────────────

  /** The tick at which the CPU, starting at tick `t`, has run `cycles`. */
  private after(t: number, cycles: number): number {
    const { env } = this.memory;
    if (env & ENV_1MHZ) return t + (t % 2) + cycles * 2;
    let pos = t - this.frameStartT;
    if (pos >= APPLE3_TICKS_PER_FRAME) pos %= APPLE3_TICKS_PER_FRAME;
    const line = Math.floor(pos / APPLE3_TICKS_PER_LINE);
    if (line >= APPLE3_VBL_LINE || !(env & ENV_VIDEO)) return t + cycles;
    let x = pos - line * APPLE3_TICKS_PER_LINE;
    const start = x;
    for (; cycles > 0; cycles--) {
      const inLine = x >= APPLE3_TICKS_PER_LINE ? x - APPLE3_TICKS_PER_LINE : x;
      // The video takes the first half of each 1 MHz cycle, the CPU the second.
      if (inLine >= APPLE3_DISPLAY_TICK) x += 2 - (x & 1);
      else x++;
    }
    return t + x - start;
  }

  /** The tick of the bus access to `addr` in progress (the core makes an
   *  instruction's accesses before it counts its cycles), or now. */
  accessTick(addr: number, write: boolean): number {
    const now = this.cpu.tStates;
    if (!this.insnActive) return now;
    const pc = this.insnPc;
    return this.after(now, accessTime(0, this.peekOpcode(pc), pc, addr, write, false, this.cpu.pageCrossed));
  }

  protected override busAccessCycle(opcode: number, pc: number, addr: number, write: boolean): number {
    return this.after(this.insnStartT, accessTime(0, opcode, pc, addr, write, false, this.cpu.pageCrossed)) - this.insnStartT + 1;
  }

  /** Wind the clock chip on to now. It keeps the machine's time, but turbo does
   *  not make it race: then it keeps the host's. */
  syncClock(): void {
    const now = this.cpu.tStates;
    const host = this.hostTime().getTime();
    let seconds = (now - this.clockSyncedAt) / APPLE3_TICK_CLOCK;
    if (this.inTurbo()) seconds = Math.min(seconds, Math.max(0, (host - this.clockHostTime) / 1000));
    this.clock.advance(seconds);
    this.clockSyncedAt = now;
    this.clockHostTime = host;
  }

  /** One instruction, or an interrupt's entry, and everything that goes on
   *  meanwhile. Returns the ticks it took. */
  private execute(): number {
    const { cpu } = this;
    const before = cpu.tStates;
    cpu.step();
    const now = this.after(before, cpu.tStates - before);
    cpu.tStates = now;
    const elapsed = now - before;
    const ticks = elapsed + this.halfCycle;
    this.halfCycle = ticks & 1;
    this.dVia.addCycles(ticks >> 1);
    this.eVia.addCycles(ticks >> 1);
    this.acia.tick(now);
    if (now >= this.rasterT) this.runRaster(now);
    this.updateInterrupts();
    return elapsed;
  }

  // ── Raster ─────────────────────────────────────────────────────────────

  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: APPLE3_TICKS_PER_LINE,
      linesPerFrame: APPLE3_LINES_PER_FRAME,
      displayStart: APPLE3_DISPLAY_TICK,
      note: 'Counted in ticks of the 2 MHz clock. Line 0 is the first with picture on it and line 192 starts vertical blanking. '
        + 'A line is drawn when the beam reaches its end',
    };
  }

  private setBlanking(on: boolean): void {
    const { eVia } = this;
    const was = (eVia.portBInput & BLANKING) !== 0;
    eVia.portBInput = on ? eVia.portBInput | BLANKING : eVia.portBInput & ~BLANKING;
    if (was && !on) eVia.pulsePB6();
  }

  private setVerticalBlank(on: boolean): void {
    this.eVia.setCB1(on);
    this.eVia.setCB2(on);
  }

  /** Everything the beam does up to tick `now`. */
  private runRaster(now: number): void {
    const { video, memory } = this;
    while (now >= this.rasterT) {
      if (this.line >= APPLE3_LINES_PER_FRAME) { this.rasterT = Infinity; return; }
      if (!this.displaying) {
        this.displaying = true;
        if (this.line < APPLE3_VBL_LINE) this.setBlanking(false);
        this.rasterT += APPLE3_TICKS_PER_LINE - APPLE3_DISPLAY_TICK;
        continue;
      }
      this.displaying = false;
      if (this.line < APPLE3_VBL_LINE) {
        this.setBlanking(true);
        if (!this.inTurbo()) video.drawLine(this.line, memory.ram, memory.system, this.videoOn);
      }
      this.line++;
      if (this.line === APPLE3_VBL_LINE) this.setVerticalBlank(true);
      this.rasterT += APPLE3_DISPLAY_TICK;
    }
  }

  /** Open a frame, or carry on with the one a stop left open. */
  private beginFrame(): void {
    const now = this.cpu.tStates;
    if (this.openFrame(APPLE3_TICKS_PER_FRAME, now - (now % APPLE3_TICKS_PER_FRAME))) return;
    this.activity.kbdReads = 0;
    this.activity.speaker = false;
    this.line = 0;
    this.displaying = false;
    this.rasterT = this.frameStartT + APPLE3_DISPLAY_TICK;
    this.setVerticalBlank(false);
  }

  private endFrame(): void {
    const { video, memory } = this;
    video.verticalBlank(memory.ram, memory.system);
    // Turbo draws the last picture of a burst whole.
    if (this.inTurbo()) video.drawFrame(memory.ram, memory.system, this.videoOn);
    this.syncClock();
    // A finger on a key for a tenth of a second is there for many turbo frames.
    if (!this.inTurbo()) this.keyboard.tick();
    this.disk.tickFrame();
    this.loadTurbo.endFrame();
    this.needsDisplay = true;
  }

  protected runFrame(): void {
    const skipAudio = this.speedMultiplier !== 1 || this.loadTurbo.active;
    this.beginFrame();
    this.memWatchHit = null;
    const { cpu } = this;
    const endT = this.frameEndT;
    while (cpu.tStates < endT) {
      let stopped = this.checkStops(cpu.pc);
      if (!stopped) {
        this.beforeInsn(cpu.pc);
        const elapsed = this.execute();
        stopped = this.afterInsn();
        if (!skipAudio) this.makeSound(elapsed);
      }
      if (stopped) {
        // The frame stays open; the next call carries on from here.
        this.midFrame = true;
        this.needsDisplay = true;
        return;
      }
    }
    this.endFrame();
  }

  /** One instruction for the debugger, with the chips and the beam. */
  stepInstruction(): void {
    this.beginFrame();
    this.beforeInsn(this.cpu.pc);
    this.execute();
    this.afterInsn();
    if (this.cpu.tStates >= this.frameEndT) {
      this.endFrame();
      this.frameNumber++;
    } else {
      this.midFrame = true;
    }
    this.needsDisplay = true;
  }

  /** An opcode is never read from an I/O address. */
  protected override peekOpcode(addr: number): number {
    return (addr & 0xFF00) === 0xC000 ? -1 : this.memory.peekByte(addr);
  }

  // ── Sound ──────────────────────────────────────────────────────────────

  toggleSpeaker(): void {
    this.speaker.level ^= 1;
    this.activity.speaker = true;
  }

  /** $C040: a tenth of a second of 1 kHz. */
  beep(): void {
    if (this.cpu.tStates - this.beepAt >= BEEP_TICKS) this.beepAt = this.cpu.tStates;
    this.activity.speaker = true;
  }

  /** The DAC's six bits, as the VIA drives them. */
  get dac(): number { return this.eVia.orb & this.eVia.ddrb & DAC_BITS; }

  private makeSound(elapsed: number): void {
    const beep = this.cpu.tStates - this.beepAt;
    const beeping = beep < BEEP_TICKS ? Math.floor(beep / BEEP_HALF_CYCLE) & 1 : 0;
    this.mixer.accumulateLevel((this.speaker.level + beeping) / 2, elapsed);
    this.mixer.accumulateAux(this.dac / 31.5 - 1, elapsed);
    this.mixer.generateSamples(this.audio, null, false);
  }

  // ── Debug / OCR surface ────────────────────────────────────────────────

  chips(): readonly ChipSection[] { return apple3Chips(this); }

  protected override tracer = new M6502Trace(this, {
    io: [[0xC000, 0xC0FF], [0xFFD0, 0xFFEF]],
    noRead: [[0xC000, 0xC0FF], [0xFFD0, 0xFFEF]],
    ioLabel: apple3IoLabel,
  });

  ocrScreenStyled(): OcrResult & { paper: number[] } {
    const { video, memory: { ram, system } } = this;
    const css = (c: number): string => `#${(((c & 0xFF) << 16) | (c & 0xFF00) | ((c >> 16) & 0xFF)).toString(16).padStart(6, '0')}`;
    const page = system + (video.page2 ? 0x800 : 0x400);
    const attrs = system + (video.page2 ? 0x400 : 0x800);
    const attr = (row: number, col: number): number => (video.colorText ? ram[attrs + textRowOffset(row) + col] : 0xF0);
    return ocrApple3Text({
      columns: video.columns,
      text: !video.graphics && this.videoOn,
      code: (row, col) => (video.columns === 80
        ? ram[system + (col & 1 ? 0x800 : 0x400) + textRowOffset(row) + (col >> 1)]
        : ram[page + textRowOffset(row) + col]),
      ink: (row, col) => attr(row, col) >> 4,
      paper: (row, col) => attr(row, col) & 0x0F,
      css: (color) => css(video.palette[color]),
    });
  }

  ocrScreenForMcp(_mode?: string): string {
    return this.ocrScreenStyled().text.split('\n').map(r => r.trimEnd()).join('\n').trimEnd();
  }

  readonly textField = { x: APPLE3_BORDER_LEFT, y: APPLE3_BORDER_TOP, width: APPLE3_ACTIVE_WIDTH, height: APPLE3_ACTIVE_HEIGHT };

  /** Paint out the cells the text overlay draws, each in its `paper`. */
  blankCells(mask: readonly boolean[], paper: readonly number[], cols: number, rows: number): void {
    const px = new Uint32Array(this.video.pixels.buffer);
    const width = APPLE3_ACTIVE_WIDTH / cols;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        if (!mask[row * cols + col]) continue;
        const color = this.video.palette[paper[row * cols + col]];
        for (let y = 0; y < 8; y++) {
          const at = (APPLE3_BORDER_TOP + row * 8 + y) * APPLE3_SCREEN_WIDTH + APPLE3_BORDER_LEFT + col * width;
          px.fill(color, at, at + width);
        }
      }
    }
  }

  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.ram.slice(), filename: `${this.model}-ram-${this.options.ram}k.bin` };
  }

  // ── Snapshots (.a3state; see shared/native-state.ts) ───────────────────

  /** A browser-refresh state has been restored, and its disks are still to come
   *  back: putting them in must not reboot. Cleared by any reset. */
  refreshResumed = false;

  stateRomCrcs(): number[] { return [crc32(this.memory.rom)]; }

  saveState(w: StateWriter, withMedia: boolean): void {
    this.completeFrame();
    this.syncClock();
    // First, so a restore can refuse it before it changes anything.
    w.section('CONF', () => { w.u16(this.options.ram); w.u8(this.options.drives); });
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameNumber); w.f64(this.frameStartT); w.f64(this.frameEndT);
      w.u8(this.halfCycle); w.u8(this.speaker.level); w.f64(this.beepAt);
    });
    w.section('VIAS', () => { this.dVia.saveState(w); this.eVia.saveState(w); });
    w.section('MEM ', () => this.memory.saveState(w));
    w.section('VID ', () => this.video.saveState(w));
    w.section('KBD ', () => this.keyboard.saveState(w));
    w.section('JOY ', () => this.joysticks.saveState(w));
    w.section('RTC ', () => this.clock.saveState(w));
    w.section('ACIA', () => this.acia.saveState(w));
    w.section('MEDA', () => {
      w.bool(withMedia);
      if (withMedia) this.services.disks.saveState(w);
    });
    w.section('DISK', () => this.disk.saveState(w));
  }

  loadState(r: StateReader): void {
    const conf = r.section('CONF');
    const ram = conf.u16(), drives = conf.u8();
    if (ram !== this.options.ram) {
      throw new Error(`This snapshot was saved with ${ram}K of RAM and this machine has ${this.options.ram}K; change it in the Hardware pane and load it again`);
    }
    if (drives !== this.options.drives) {
      throw new Error(`This snapshot was saved with ${drives} drives and this machine has ${this.options.drives}; change it in the Drives pane and load it again`);
    }
    this.midFrame = false;
    this.clearInterrupts();
    this.cpu.loadState(r.section('CPU '));
    const s = r.section('MACH');
    this.frameNumber = s.f64(); this.frameStartT = s.f64(); this.frameEndT = s.f64();
    this.halfCycle = s.u8() & 1; this.speaker.level = s.u8() & 1; this.beepAt = s.f64();
    const vias = r.section('VIAS');
    this.dVia.loadState(vias);
    this.eVia.loadState(vias);
    this.memory.loadState(r.section('MEM '));
    this.portsChanged();
    this.video.loadState(r.section('VID '));
    this.keyboard.loadState(r.section('KBD '));
    this.joysticks.loadState(r.section('JOY '));
    this.clock.loadState(r.section('RTC '));
    this.clockSyncedAt = this.cpu.tStates;
    this.clockHostTime = this.hostTime().getTime();
    this.loadTurbo.stop();
    this.acia.loadState(r.section('ACIA'));
    const media = r.section('MEDA');
    const withMedia = media.bool();
    if (withMedia) this.services.disks.loadState(media);
    this.disk.loadState(r.section('DISK'));
    this.refreshResumed = !withMedia;
    this.mixer.reset();
    this.redraw();
  }
}
