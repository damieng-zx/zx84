/**
 * Philips Videopac G7000 and G7400 and Magnavox Odyssey² motherboard.
 *
 * An Intel 8048 with the 1K BIOS inside it, a 128-byte RAM chip and an 8244 or
 * 8245 video chip, all on the 8048's external bus. Port 1 is the address
 * decoder: each output selects a chip while it is low, and more than one can be.
 *
 *   P10, P11  cartridge bank          P14  the RAM chip
 *   P12       keyboard, joysticks     P16  high stops the read strobe to the
 *   P13       the video chip               video chip and the write strobe to RAM
 *   P15       the EF9341 (G7400)       P17  low forces the picture bright
 *
 * With P13 and P14 low and P16 high, a read comes from RAM and a write goes to
 * the video chip, which is how a program copies one to the other.
 *
 * The G7400's EF9341 takes its direction from address line 2, not from the strobes:
 * $00-$03 write to it and $04-$07 read, whichever way the program's MOVX goes.
 *
 * **Time** is in half-dots of the video chip, a whole number to each CPU cycle.
 * The chip is left behind and brought up to date when something could tell: an
 * access to it, a change of P17, the start of blanking, and the end of the
 * frame. A frame is not a whole number of CPU cycles, so frames differ by one.
 * Sound is the same chip's, but it keeps its own time, since the mixer wants it
 * more often than the picture is drawn.
 */

import { Mcs48 } from '@/cores/mcs48.ts';
import { Audio } from '@/audio.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import type { ColourCarrier } from '@/display/look.ts';
import { Mcs48Trace } from '@/debug/mcs48/trace.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  BorderMode, Machine, MachineDescriptor, MachineHost, MachineKind, SettingsView,
} from '@/machines/machine.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { Mcs48MachineBase } from '@/machines/shared/mcs48-machine-base.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import { videopacChips } from './chip-dump.ts';
import {
  BIOS_SIZE, CHARSET_SIZE, NTSC_TIMING, PAGE, PAL_TIMING, PLUS_LAST_LINE, VIDEOPAC_WIDTH, videopacScreen,
  type VideopacScreen, type VideopacTiming,
} from './constants.ts';
import { keepsBorder, leftStickFirst } from './cartridge.ts';
import { videopacDescriptor } from './descriptor.ts';
import { Ef9340 } from './ef9340.ts';
import { VideopacKeyboard } from './keyboard.ts';
import { VideopacMemory } from './memory.ts';
import { videopacModelInfo, type VideopacModel } from './models.ts';
import { PalBoard } from './pal-board.ts';
import { rgbPalette } from './palette.ts';
import { PictureMixer } from './picture-mixer.ts';
import { createVideopacServices, type VideopacServices } from './services/index.ts';
import type { VdcSound } from './vdc-sound.ts';
import { Vdc } from './vdc.ts';

const P1_BANK = 0x03;
const P11_DATA_ROM = 0x02;
const P13_VDC = 0x08;
const P14_RAM = 0x10;
const P15_PAGE = 0x20;
const P16_COPY = 0x40;
const P17_LUMINANCE = 0x80;

export class VideopacMachine extends Mcs48MachineBase implements Machine {
  readonly kind: MachineKind = 'videopac';
  readonly model: VideopacModel;
  host: MachineHost | null = null;
  readonly services: VideopacServices;
  display: IScreenRenderer | null;

  readonly timing: VideopacTiming;
  readonly cpu = new Mcs48();
  readonly memory = new VideopacMemory(this.cpu.ram);
  readonly vdc: Vdc;
  /** The G7400's second picture and the logic that joins it to the first. */
  readonly mix: PictureMixer | null;
  readonly keyboard: VideopacKeyboard;
  /** The PAL console's extra logic. The Odyssey² has none. */
  readonly board: PalBoard | null;
  readonly mixer: AudioMixer;
  readonly audio = new Audio();

  protected get audioChip(): VdcSound { return this.vdc.sound; }
  protected override get frameHz(): number { return this.timing.frameHz; }
  get descriptor(): MachineDescriptor { return videopacDescriptor(this.model); }
  get frameWidth(): number { return this.vdc.width; }
  get frameHeight(): number { return this.vdc.height; }
  get tStatesPerFrame(): number { return this.timing.frame / this.timing.halfDotsPerCycle; }
  get cpuClockHz(): number { return this.timing.cpuHz; }
  get ratedClockHz(): number { return this.timing.cpuHz * 15; }
  get pixels(): Uint8Array { return this.vdc.pixels; }
  private readonly screen: VideopacScreen;
  /** A half-dot is ⅝ of a PAL colour cycle and ½ of an NTSC one. The G7400's
   *  carrier is from a crystal of its own, so it has no fixed relation. */
  get colourCarrier(): ColourCarrier | undefined {
    if (this.mix) return undefined;
    const { ntsc, halfDotsPerLine, linesPerFrame } = this.timing;
    const perHalfDot = ntsc ? 1 / 2 : 5 / 8;
    const perLine = halfDotsPerLine * perHalfDot;
    return { perPixel: perHalfDot / this.screen.pixelAspectX, perLine, perFrame: perLine * linesPerFrame };
  }

  constructor(model: VideopacModel, display?: IScreenRenderer | null) {
    super();
    this.model = model;
    this.display = display ?? null;
    const { ntsc, plus } = videopacModelInfo(model);
    this.timing = ntsc ? NTSC_TIMING : PAL_TIMING;
    this.screen = videopacScreen(ntsc, plus);
    this.keyboard = new VideopacKeyboard(plus);
    this.mix = plus ? new PictureMixer(new Ef9340({
      halfDotsPerLine: this.timing.halfDotsPerLine, linesPerFrame: this.timing.linesPerFrame,
      width: VIDEOPAC_WIDTH, left: PAGE.left, top: PAGE.top,
    }), PLUS_LAST_LINE) : null;
    this.vdc = new Vdc(this.timing, this.mix);
    this.vdc.palette = rgbPalette();
    this.board = ntsc ? null : new PalBoard();
    this.vdc.onVblRise = slave => this.board?.vblRise(slave);
    this.mixer = new AudioMixer(this.timing.cpuHz);
    this.mixer.beeperGain = 0;
    this.wireCpu();
    this.services = createVideopacServices(this);
    this.resetHardware();
  }

  // ── The bus ────────────────────────────────────────────────────────────

  /** The half-dot the CPU cycle in progress started at. */
  private cycleStart(): number { return (this.cpu.tStates - 1) * this.timing.halfDotsPerCycle; }

  private wireCpu(): void {
    const { cpu, memory, vdc, board, keyboard, mix } = this;
    const { external } = memory;
    const perCycle = this.timing.halfDotsPerCycle;
    // Intel's timing chart: MOVX puts its data out in the last state of its first
    // cycle, and takes data in during the second state of the second.
    const readAt = Math.round(perCycle * 0.3);

    cpu.readProgram = addr => memory.program[addr];

    cpu.readExternal = (addr) => {
      const p1 = cpu.p1;
      let value = 0xFF;
      if ((p1 & P14_RAM) === 0 && addr < 0x80) value &= external[addr];
      if ((p1 & P16_COPY) === 0) {
        if ((p1 & P13_VDC) === 0) value &= vdc.read(addr, this.cycleStart() + readAt);
        if (addr === 0xA1) board?.statusRead();
      }
      if (memory.dataRom !== null && (p1 & P11_DATA_ROM) !== 0) value &= memory.dataRom[((cpu.p2 & 0x0F) << 8) | addr];
      if (mix && (p1 & P15_PAGE) === 0) value &= this.accessPage(mix, addr, value, this.cycleStart() + readAt);
      if (this.portWatchpoints.size > 0) this.recordPortWatch(addr, value, 'in');
      return value;
    };

    cpu.writeExternal = (addr, val) => {
      const p1 = cpu.p1;
      if ((p1 & (P14_RAM | P16_COPY)) === 0) {
        if (addr < 0x80) external[addr] = val;
        else memory.writeLatch(val);
      }
      if ((p1 & P13_VDC) === 0) vdc.write(addr, val, this.cycleStart());
      if (mix && (p1 & P15_PAGE) === 0) this.accessPage(mix, addr, val, this.cycleStart());
      if (this.portWatchpoints.size > 0) this.recordPortWatch(addr, val, 'out');
    };

    cpu.writePort = (port, val) => {
      if (port !== 1) return;
      memory.selectBank(val & P1_BANK);
      const bright = (val & P17_LUMINANCE) === 0;
      if (bright === vdc.bright) return;
      vdc.runTo(this.cycleStart());
      vdc.bright = bright;
    };

    if (mix) {
      cpu.expander = (op, port, val) => {
        vdc.runTo(this.cycleStart());
        return mix.expander.transfer(op, port, val);
      };
    }

    cpu.readPort = port => (port === 2 ? keyboard.port2(cpu.p1, cpu.p2) : 0xFF);
    // Programs deselect the RAM and the video chip before they read the joysticks.
    cpu.readBus = () => keyboard.bus(cpu.p1, cpu.p2);

    cpu.intLow = () => {
      const now = this.cycleStart();
      if (now >= vdc.nextEvent) vdc.runTo(now);
      return vdc.irq || (board !== null && board.interrupt);
    };
    cpu.readT1 = () => vdc.blanking(this.cycleStart());
    cpu.onInterrupt = () => this.noteInterrupt(cpu.pc, false);
  }

  /** An access to the EF9341, which A2 makes a read or a write. */
  private accessPage(mix: PictureMixer, addr: number, val: number, now: number): number {
    // The 8245 is behind, and mixes the page in as it draws.
    this.vdc.runTo(now);
    const command = (addr & 2) !== 0, tb = (addr & 1) !== 0;
    if (addr & 4) return mix.page.read(command, tb, now);
    mix.page.write(command, tb, val, now);
    return 0xFF;
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────

  attachHost(host: MachineHost): void { this.host = host; }

  /** The 1K BIOS, with the video chip's 512-byte character shapes after it if
   *  there is a dump of them. */
  loadROM(data: Uint8Array): void {
    this.memory.loadBios(data);
    if (data.length === BIOS_SIZE + CHARSET_SIZE) this.vdc.charset = data.slice(BIOS_SIZE);
    this.setStatus(`${videopacModelInfo(this.model).label} BIOS loaded (${data.length} bytes)`);
  }

  applySettings(view: SettingsView): void {
    this.audio.setVolume(view.get('volume', 70) / 100);
  }

  setBorderSize(mode: BorderMode): void {
    const s = this.screen;
    const kept = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const crop = (border: number): number => Math.round(border * (1 - kept));
    const left = crop(s.borderLeft), top = crop(s.borderTop);
    const right = crop(s.width - s.activeWidth - s.borderLeft);
    const bottom = crop(s.height - s.activeHeight - s.borderTop);
    this.display?.setViewport(left, top, s.width - left - right, s.height - top - bottom);
  }

  reset(): void {
    this.stop();
    this.resetHardware();
    this.resetFrameCount();
    this.setStatus('Reset');
  }

  private resetHardware(): void {
    const now = this.cpu.tStates * this.timing.halfDotsPerCycle;
    this.mix?.reset(now);
    this.vdc.reset(now);
    this.board?.reset();
    this.cpu.reset();
    this.memory.reset();
    this.mixer.reset();
    this.needsDisplay = true;
  }

  /** The RESET key. It pulls the 8048's reset pin and nothing else, so the video
   *  chip carries on until the BIOS sets it up again. */
  pressResetKey(): void {
    this.clearInterrupts();
    this.cpu.reset();
  }

  // ── Cartridge ──────────────────────────────────────────────────────────

  /** Change the cartridge with the machine stopped, and start again from reset. */
  swapCartridge(image: Uint8Array | null, name = ''): void {
    const wasActive = this.running || this.starting;
    this.stop();
    this.memory.setCartridge(image, name);
    this.cartridgeChanged();
    this.reset();
    if (wasActive) void this.start();
  }

  /** What depends on which cartridge is in: pin B, and player 1's joystick. */
  private cartridgeChanged(): void {
    const { cartridge } = this.memory;
    this.keyboard.setFirstStick(cartridge !== null && leftStickFirst(cartridge) ? 'left' : 'right');
    if (this.mix) this.mix.border = cartridge !== null && keepsBorder(cartridge);
  }

  // ── Frame loop ─────────────────────────────────────────────────────────

  protected framePixels(): Uint8Array { return this.vdc.pixels; }
  protected inTurbo(): boolean { return this.turbo; }

  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    const { halfDotsPerLine, halfDotsPerCycle, linesPerFrame, ntsc } = this.timing;
    return {
      cyclesPerLine: halfDotsPerLine / halfDotsPerCycle,
      linesPerFrame,
      displayStart: 0,
      note: `a line is not a whole number of cycles; t 0 is the left edge of line 0${ntsc ? ', which is blanked' : ''}`,
    };
  }

  protected runFrame(): void {
    const { cpu, vdc, timing } = this;
    const perCycle = timing.halfDotsPerCycle;
    // The first cycle that starts at or after half-dot `at`.
    const cycleAt = (at: number): number => Math.ceil(at / perCycle);
    if (!this.midFrame) {
      this.keyboard.keyReads = this.keyboard.stickReads = 0;
      vdc.runTo(cpu.tStates * perCycle);
    }
    const start = cycleAt(vdc.frameStart);
    this.openFrame(cycleAt(vdc.frameStart + timing.frame) - start, start);
    const endT = this.frameEndT;
    const skipAudio = this.speedMultiplier !== 1;
    const { sound } = vdc;
    if (sound.audible === skipAudio) {
      sound.runTo(cpu.tStates * perCycle);
      sound.audible = !skipAudio;
      sound.flush();
    }
    this.memWatchHit = null;

    while (cpu.tStates < endT) {
      if (this.checkStops(cpu.pc)) {
        this.midFrame = true;
        this.needsDisplay = true;
        return;
      }
      const before = cpu.tStates;
      this.beforeInsn(cpu.pc);
      cpu.step();
      const stopped = this.afterInsn();
      if (!skipAudio) {
        // The beeper line is silent, but it carries the sample clock.
        const { mixer } = this;
        mixer.accumulate(0, cpu.tStates - before);
        if (mixer.beeperTStatesAccum >= mixer.tStatesPerSample) {
          sound.runTo(cpu.tStates * perCycle);
          mixer.generateSamples(this.audio, sound, true);
        }
      }
      if (stopped) {
        this.midFrame = true;
        this.needsDisplay = true;
        return;
      }
    }
    // Finish the picture. (An access by the last instruction may already have.)
    vdc.runTo(endT * perCycle);
    sound.runTo(endT * perCycle);
    this.needsDisplay = true;
  }

  // ── Snapshots (.o2state; see shared/native-state.ts) ───────────────────

  stateRomCrcs(): number[] { return [crc32(this.memory.program.subarray(0, BIOS_SIZE)), crc32(this.vdc.charset)]; }

  /** The cartridge always goes in, being part of the program's memory. */
  saveState(w: StateWriter, _withMedia: boolean): void {
    this.completeFrame();
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameNumber); w.f64(this.frameStartT); w.f64(this.frameEndT);
      w.bool(this.board?.interrupt ?? false);
    });
    w.section('MEM ', () => this.memory.saveState(w));
    w.section('VDC ', () => this.vdc.saveState(w));
    if (this.mix) w.section('PAGE', () => this.mix?.saveState(w));
  }

  loadState(r: StateReader): void {
    this.midFrame = false;
    this.clearInterrupts();
    this.keyboard.releaseAll();
    this.cpu.loadState(r.section('CPU '));
    const s = r.section('MACH');
    this.frameNumber = s.f64(); this.frameStartT = s.f64(); this.frameEndT = s.f64();
    const interrupt = s.bool();
    if (this.board) this.board.interrupt = interrupt;
    this.memory.loadState(r.section('MEM '));
    this.cartridgeChanged();
    this.vdc.loadState(r.section('VDC '));
    this.mix?.loadState(r.section('PAGE'));
    this.mixer.reset();
    this.audio.reset();
    this.needsDisplay = true;
  }

  // ── Debug surface ──────────────────────────────────────────────────────

  chips(): readonly ChipSection[] { return videopacChips(this); }

  /** There is no text screen: characters are placed one by one, anywhere. */
  ocrScreenForMcp(_mode?: string): string { return this.mix?.page.text() ?? ''; }

  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    switch (value) {
      case 'bios': return { data: this.memory.program.subarray(0, BIOS_SIZE), baseAddr: 0 };
      case 'internal': return { data: this.cpu.ram, baseAddr: 0 };
      case 'external': return { data: this.memory.external, baseAddr: 0 };
      case 'page-a': return this.mix && { data: this.mix.page.attributes, baseAddr: 0 };
      case 'page-b': return this.mix && { data: this.mix.page.codes, baseAddr: 0 };
      case 'page-own': return this.mix && { data: this.mix.page.own, baseAddr: 0 };
      case 'cartridge': return this.memory.cartridge && { data: this.memory.cartridge, baseAddr: 0 };
      default: return null;
    }
  }

  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.external.slice(), filename: `${this.model}-ram.bin` };
  }

  protected override tracer = new Mcs48Trace(this, { ioLabel: vdcRegisterName });
}

/** Trace names for the video chip's registers, which is what most MOVX reach. */
export function vdcRegisterName(addr: number): string {
  if (addr < 0x10) return `SPR${addr >> 2}`;
  if (addr < 0x40) return `CHR${(addr - 0x10) >> 2}`;
  if (addr < 0x80) return `QUAD${(addr - 0x40) >> 4}`;
  if (addr < 0xA0) return `SHAPE${(addr - 0x80) >> 3}`;
  if (addr < 0xB0) {
    return ['CONTROL', 'STATUS', 'COLLIDE', 'COLOUR', 'BEAMY', 'BEAMX', '', 'SND0', 'SND1', 'SND2', 'SNDCTL'][addr - 0xA0] ?? '';
  }
  if (addr >= 0xC0 && addr < 0xE0) return 'GRIDH';
  return addr >= 0xE0 && addr < 0xEA ? 'GRIDV' : '';
}
