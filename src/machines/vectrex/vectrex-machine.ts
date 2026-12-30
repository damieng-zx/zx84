/**
 * GCE Vectrex motherboard.
 *
 * A 1.5 MHz MC6809, 1K of RAM, the 8K system ROM, a 6522 VIA and an
 * AY-3-8912. The VIA is the heart of it: port A feeds the DAC (and is the
 * PSG's data bus), port B selects the analogue mux and drives the PSG's bus
 * lines, PB7 (T1's output) is /RAMP, CA2 is /ZERO and CB2 (the shift
 * register) is /BLANK. See docs/plans/vectrex.md.
 *
 * The analogue board (`analog.ts`) is stepped once per cycle beside the VIA
 * and turns its pins into beam segments; at the end of each frame the CPU
 * raster (`raster.ts`) splats them into a phosphor buffer, which becomes the
 * RGBA picture when it is asked for. The controllers' sticks are pots on
 * the mux's Y side, read through the comparator on PB5; their buttons are
 * the PSG's I/O port. Sound is the AY plus the DAC while the mux selects
 * channel 3, mixed per instruction.
 *
 * The VIA is clocked one φ2 cycle at a time (`syncVia`), caught up to the
 * CPU's cycle count before every register access and after every
 * instruction, so a timer or shift-register edge lands on its own cycle.
 */

import { MC6809 } from '@/cores/mc6809.ts';
import { M6522 } from '@/cores/m6522.ts';
import type { AY3891x, AYAntialiasMode } from '@/cores/ay-3-8910.ts';
import { Audio } from '@/audio.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { AnalogSticks } from '@/machines/shared/analog-stick.ts';
import { M6809MachineBase } from '@/machines/shared/m6809-machine-base.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import { M6809Trace } from '@/debug/m6809/trace.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  BorderMode, Machine, MachineDescriptor, MachineHost, MachineKind, SettingsView,
} from '@/machines/machine.ts';
import { soundDeviceGains } from '@/machines/machine.ts';
import { vectrexModelInfo, type VectrexModel } from './models.ts';
import {
  VECTREX_CPU_CLOCK, VECTREX_FRAME_HZ, VECTREX_SCREEN_HEIGHT, VECTREX_SCREEN_WIDTH,
  VECTREX_TSTATES_PER_FRAME,
} from './constants.ts';
import { VectrexMemory } from './memory.ts';
import { VectrexPsg } from './psg-bus.ts';
import { VectrexAnalog } from './analog.ts';
import { VectrexLightPen, lightPenPort } from './light-pen.ts';
import { VectorRaster } from './raster.ts';
import { createVectorFrame } from '@/display/vector-frame.ts';
import { vectrexDescriptor } from './descriptor.ts';
import { createVectrexServices, type VectrexServices } from './services/index.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import { vectrexChips } from './chip-dump.ts';

/** PB6: the cart's bank line, pulled high while it is an input. */
const PB6 = 0x40;
/** PB5: the joystick comparator, an input. */
const PB5 = 0x20;
/** The host's fire buttons onto a controller's buttons: fire is button 4. */
const FIRE_BUTTON: Readonly<Record<string, number>> = { fire: 4, fire2: 3, fire3: 2, fire4: 1 };
/** Room for one frame's segments: a new segment needs at least one cycle. */
const SEGMENT_CAPACITY = VECTREX_TSTATES_PER_FRAME + 1024;

export class VectrexMachine extends M6809MachineBase implements Machine {
  readonly kind: MachineKind = 'vectrex';
  readonly model: VectrexModel;
  host: MachineHost | null = null;
  readonly services: VectrexServices;

  readonly cpu = new MC6809();
  readonly memory = new VectrexMemory();
  /** The Vectrex's T1 timeout lands N+2 cycles after the write (Vectrex_EMU's
   *  measurement), and the executive reads PB7 back. */
  readonly via = new M6522({ timerModel: 'datasheet', pb7OnRead: true });
  readonly psg = new VectrexPsg();
  readonly mixer = new AudioMixer(VECTREX_CPU_CLOCK);
  readonly audio = new Audio();
  display: IScreenRenderer | null;

  readonly analog = new VectrexAnalog();
  readonly lightPen = new VectrexLightPen();
  /** The segments the beam has drawn so far this frame. */
  readonly vectors = createVectorFrame(SEGMENT_CAPACITY, VECTREX_TSTATES_PER_FRAME, VECTREX_CPU_CLOCK);
  readonly raster = new VectorRaster(VECTREX_SCREEN_WIDTH, VECTREX_SCREEN_HEIGHT);
  private readonly picture = new Uint8Array(VECTREX_SCREEN_WIDTH * VECTREX_SCREEN_HEIGHT * 4);
  /** The raster has changed since `picture` was tone mapped. */
  private pictureStale = true;

  /** The picture as RGBA, tone mapped from the phosphor buffer on demand. */
  get pixels(): Uint8Array {
    if (this.pictureStale) {
      this.raster.toRgba(this.picture);
      this.pictureStale = false;
    }
    return this.picture;
  }

  /** CPU cycles the VIA has been clocked through. */
  private viaT = 0;

  protected get audioChip(): AY3891x { return this.psg.ay; }

  /** The two controllers' sticks as the host drives them (plan §4.3). */
  readonly sticks = new AnalogSticks(2);
  protected override get frameHz(): number { return VECTREX_FRAME_HZ; }

  get descriptor(): MachineDescriptor { return vectrexDescriptor(this.model); }
  get frameWidth(): number { return VECTREX_SCREEN_WIDTH; }
  get frameHeight(): number { return VECTREX_SCREEN_HEIGHT; }
  get tStatesPerFrame(): number { return VECTREX_TSTATES_PER_FRAME; }
  get cpuClockHz(): number { return VECTREX_CPU_CLOCK; }

  constructor(model: VectrexModel, display?: IScreenRenderer | null) {
    super();
    this.model = model;
    this.display = display ?? null;
    const { cpu, memory } = this;
    cpu.read = (addr) => {
      const value = memory.readByte(addr);
      memory.lastBus = value;
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, value, 'read');
      return value;
    };
    cpu.write = (addr, val) => {
      memory.lastBus = val & 0xFF;
      memory.writeByte(addr, val);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, val & 0xFF, 'write');
    };
    // NMI is the cart's pin only; FIRQ and IRQ are logged the same way.
    cpu.onInterrupt = (vector) => this.noteInterrupt(cpu.pc, vector === 0xFFFC);
    this.wireVia();
    // No beeper: the AY, and the DAC through mux channel 3 on the aux line.
    this.mixer.beeperGain = 0;
    this.mixer.psgGain = 1;
    this.mixer.auxGain = 1;
    this.services = createVectrexServices(this);
  }

  private wireVia(): void {
    const { via, memory, psg } = this;
    memory.viaRead = (reg) => { this.syncVia(); return via.read(reg); };
    memory.viaWrite = (reg, val) => { this.syncVia(); via.write(reg, val); };
    memory.viaPeek = (reg) => via.peek(reg);
    via.onPortAWrite = (value) => psg.onPortAWrite(via, value);
    via.onPortBWrite = (value, ddr) => {
      psg.onPortBWrite(via, value, ddr);
      // An input bit floats high on the pull-up.
      memory.cart.setPb6(((value & ddr) | (~ddr & 0xFF)) & PB6 ? true : false);
    };
    // PB6 reads its pull-up; PB5 is the comparator, set each cycle.
    via.portBInput = 0xFF;
  }

  /** Clock the VIA and the analogue board up to (not including) the CPU's
   *  current cycle. The board sees the VIA's pins after each cycle's tick,
   *  and its comparator is on PB5 for the next cycle. */
  private syncVia(): void {
    const target = this.cpu.tStates;
    const { via, analog, vectors } = this;
    while (this.viaT < target) {
      via.tick();
      analog.step(via.portAPins, via.portBOut, via.ca2Out, via.cb2Out, vectors, this.viaT - this.frameStartT);
      via.portBInput = analog.comparator ? 0xFF : (0xFF & ~PB5);
      this.viaT++;
      if (this.lightPen.port !== null) this.stepLightPen();
    }
  }

  /** One cycle of the light pen, which looks at where the beam is now. */
  private stepLightPen(): void {
    const { analog, lightPen } = this;
    const k = 1 / analog.tuning.unitsPerHalfWidth;
    if (!lightPen.step(analog.lit, analog.x * k, analog.y * k)) return;
    this.psg.pen = lightPen.low ? ~(0x08 << (lightPen.port! * 4)) & 0xFF : 0xFF;
    this.driveButton4Lines();
  }

  /** Close the frame's beam path into the phosphor buffer. */
  private presentVectors(): void {
    const { analog, vectors, raster } = this;
    analog.endFrame(vectors, this.viaT - this.frameStartT);
    raster.decay(VECTREX_TSTATES_PER_FRAME / VECTREX_CPU_CLOCK);
    raster.deposit(vectors);
    vectors.count = 0;
    vectors.dropped = 0;
    this.pictureStale = true;
  }

  attachHost(host: MachineHost): void { this.host = host; }

  loadROM(data: Uint8Array): void {
    this.memory.loadRom(data);
    this.setStatus(`${vectrexModelInfo(this.model).label} ROM loaded (${data.length} bytes)`);
  }

  /** Master volume and the AY / DAC balance (the descriptor's two sound
   *  devices). The speaker is mono, so the AY's stereo layout does not apply;
   *  its anti-alias filter does. */
  applySettings(view: SettingsView): void {
    this.psg.ay.antialias = view.get<AYAntialiasMode>('ay-antialias', 'bandlimited');
    this.audio.setVolume(view.get('volume', 70) / 100);
    const gains = soundDeviceGains(this.descriptor.ui.soundDevices, view);
    this.mixer.psgGain = gains.psg ?? 1;
    this.mixer.auxGain = gains.dac ?? 1;
    this.plugLightPen(lightPenPort(view.get('light-sensor', 'none')));
  }

  // ── Controllers ────────────────────────────────────────────────────────

  /** Press or release button `n` (1-4) of controller `player` (0 or 1). The
   *  buttons are the PSG's I/O port lines, active low; controller 1's button
   *  4 is also /FIRQ and controller 2's is VIA CA1 (plan §1, Interrupts). */
  setButton(player: number, n: number, pressed: boolean): void {
    if (player < 0 || player > 1 || n < 1 || n > 4) return;
    const bit = 1 << (player * 4 + n - 1);
    const psg = this.psg;
    psg.buttons = pressed ? psg.buttons & ~bit : psg.buttons | bit;
    this.updateButtonLines();
  }

  private updateButtonLines(): void {
    this.syncVia();
    this.driveButton4Lines();
  }

  private driveButton4Lines(): void {
    const lines = this.psg.buttonLines;
    this.cpu.setFIRQ((lines & 0x08) === 0);
    this.via.setCA1((lines & 0x80) !== 0);
  }

  /** Plug the light pen into a controller port (0 or 1), or unplug it. */
  plugLightPen(port: 0 | 1 | null): void {
    if (port === this.lightPen.port) return;
    this.lightPen.port = port;
    this.lightPen.release();
    this.psg.pen = 0xFF;
    this.updateButtonLines();
  }

  /** A joystick direction or fire button from the host. Directions are full
   *  deflection. Fire is button 4 (the one most games shoot with), fire 2-4
   *  buttons 3, 2 and 1; buttons 1-4 also sit on keys (the input service). */
  joystickPress(dir: string, pressed: boolean, player: number): void {
    if (player !== 0 && player !== 1) return;
    const button = FIRE_BUTTON[dir];
    if (button !== undefined) { this.setButton(player, button, pressed); return; }
    if (this.sticks.press(dir, pressed, player)) this.updatePots(player);
  }

  /** A gamepad's proportional axis (-1 left/up … +1 right/down). */
  joystickAnalog(axis: 'x' | 'y', value: number, player: number): void {
    if (player !== 0 && player !== 1) return;
    this.sticks.analog(axis, value, player);
    this.updatePots(player);
  }

  /** Centre both sticks and release every button (window blur). */
  releaseJoysticks(): void {
    this.sticks.reset();
    this.updatePots(0);
    this.updatePots(1);
    this.psg.buttons = 0xFF;
    this.updateButtonLines();
  }

  /** Stick `player` onto its pots, signed like the DAC the comparator
   *  measures them against: right and up are positive. */
  private updatePots(player: number): void {
    this.analog.pots[player * 2] = Math.round(this.sticks.x(player) * 127);
    this.analog.pots[player * 2 + 1] = Math.round(-this.sticks.y(player) * 127);
  }

  /** The picture has no border to crop. */
  setBorderSize(_mode: BorderMode): void {
    this.display?.setViewport(0, 0, VECTREX_SCREEN_WIDTH, VECTREX_SCREEN_HEIGHT);
  }

  reset(): void {
    this.stop();
    this.resetHardware();
    this.resetFrameCount();
    this.setStatus('Reset');
  }

  private resetHardware(): void {
    this.memory.reset();
    this.via.reset();
    this.psg.reset();
    this.cpu.reset();
    this.viaT = this.cpu.tStates;
    this.lightPen.release();
    this.psg.pen = 0xFF;
    // The button lines are pins, not chip state: drive their levels again
    // (CA1 sits high with controller 2's button 4 up).
    this.updateButtonLines();
    const { via } = this;
    this.analog.reset(via.portAPins, via.portBOut, via.ca2Out, via.cb2Out);
    this.vectors.count = 0;
    this.vectors.dropped = 0;
    this.raster.clear();
    this.pictureStale = true;
    this.mixer.reset();
    this.needsDisplay = true;
  }

  // ── Cartridge ──────────────────────────────────────────────────────────

  /** Swap the cartridge with the machine stopped, then power-cycle it (the
   *  executive decides at boot what to run). */
  swapCartridge(change: () => void): void {
    const wasActive = this.running || this.starting;
    this.stop();
    change();
    this.reset();
    if (wasActive) void this.start();
  }

  get cartridgeName(): string { return this.memory.cart.name; }

  // ── Frame loop ─────────────────────────────────────────────────────────

  protected framePixels(): Uint8Array { return this.pixels; }
  protected inTurbo(): boolean { return this.turbo; }

  /** One instruction (or interrupt entry, or wait cycle) with the VIA kept
   *  in step and the IRQ line brought up to date. */
  private stepCpu(): void {
    this.cpu.step();
    this.syncVia();
    this.cpu.setIRQ(this.via.irq);
  }

  /** The debugger's single step, through the same path as the frame loop. */
  stepInstruction(): void { this.stepCpu(); }

  /** The vector monitor has no raster, so the beam is a position in the
   *  50 Hz slice the frame loop runs, one "line" being 100 cycles. */
  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: 100,
      linesPerFrame: VECTREX_TSTATES_PER_FRAME / 100,
      displayStart: 0,
      note: 'nominal: the Vectrex draws vectors, not lines; the frame is the 30000-cycle slice the executive paces with VIA timer 2, cut into 100-cycle "lines" for reading only',
    };
  }

  protected runFrame(): void {
    const skipAudio = this.speedMultiplier !== 1;
    this.openFrame(VECTREX_TSTATES_PER_FRAME);
    this.memWatchHit = null;
    const endT = this.frameEndT;

    while (this.cpu.tStates < endT) {
      if (this.checkStops(this.cpu.pc)) {
        this.midFrame = true;
        this.needsDisplay = true;
        return;
      }
      const before = this.cpu.tStates;
      this.beforeInsn(this.cpu.pc);
      this.stepCpu();
      const stopped = this.afterInsn();
      if (!skipAudio) {
        // The DAC reaches the speaker while the mux sits on channel 3; the
        // board holds the last level otherwise. The (silent) beeper line
        // carries the sample clock the frame loop paces itself on.
        const elapsed = this.cpu.tStates - before;
        this.mixer.accumulate(0, elapsed);
        this.mixer.accumulateAux(this.analog.soundLevel / 128, elapsed);
        this.mixer.generateSamples(this.audio, this.psg.ay, true);
      }
      if (stopped) {
        this.midFrame = true;
        this.needsDisplay = true;
        return;
      }
    }
    this.presentVectors();
    this.needsDisplay = true;
  }

  // ── Debug surface ──────────────────────────────────────────────────────

  /** The chips, for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return vectrexChips(this); }

  /** No text to read off a vector screen. */
  ocrScreenForMcp(_mode?: string): string { return ''; }

  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.ram.slice(), filename: `${this.model}-ram.bin` };
  }

  protected override tracer = new M6809Trace(this, {
    io: [[0xD000, 0xDFFF]],
    ioLabel: vectrexIoLabel,
  });
}

/** Portio-trace names for the VIA's registers (repeated through $D000-$DFFF). */
const VIA_NAMES = ['ORB', 'ORA', 'DDRB', 'DDRA', 'T1CL', 'T1CH', 'T1LL', 'T1LH',
  'T2CL', 'T2CH', 'SR', 'ACR', 'PCR', 'IFR', 'IER', 'ORA*'];

function vectrexIoLabel(addr: number): string {
  return addr >= 0xD000 && addr < 0xE000 ? VIA_NAMES[addr & 0x0F] : '';
}
