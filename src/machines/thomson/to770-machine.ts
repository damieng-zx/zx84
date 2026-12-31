/**
 * Thomson TO7/70 (1984): 64K of RAM, an MC6846 with an MC6821 beside it, and no
 * BASIC of its own. The monitor shows a menu of what is in the cartridge slot.
 *
 * MC6846 port: P0 video plane, P1 light pen button, P2 border tint (0 =
 * pastel), P3 small-letters lamp, P4-P6 border red, green and blue, P7 tape in.
 * CP2 is the buzzer and the timer output is the tape. The timer's clock and gate
 * pins are tied low. Its interrupt goes to IRQ: there is no 50 Hz interrupt.
 *
 * System PIA: port A reads a whole key row (0 = pressed), PB0-PB2 pick the row
 * and PB3-PB7 the RAM bank. CA1 is high for the 200 lines of the picture, CA2
 * the tape motor (low = on), CB1 the light pen, CB2 low mixes in an outside
 * picture. Both its interrupts go to FIRQ.
 */

import { MC6846 } from '@/cores/mc6846.ts';
import { M6809Trace } from '@/debug/m6809/trace.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { AuxRomRequest, MemoryMapSnapshot, SettingsView } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { ThomsonCassette } from './cassette.ts';
import { to770Chips } from './chip-dump.ts';
import { ACTIVE_LINES, crossedPiaRegister, CYCLES_PER_LINE, FIRST_ACTIVE_LINE } from './constants.ts';
import { TO770_READ_BYTE, to770ReadByte } from './fast-tape.ts';
import { COLOUR_NAMES, TO770_COLOUR_BYTE } from './gate-array.ts';
import { ThomsonKeyboard } from './keyboard.ts';
import { TO770_BASIC_SETTING, to770Descriptor } from './meta.ts';
import { ThomsonMachine } from './thomson-machine.ts';
import { To770Memory } from './to770-memory.ts';

/** The MC6846's pins but for the tape on P7 and the light pen's button on P1: they
 *  float high until the chip drives them. */
const IDLE_PORT = 0x7D;

const PICTURE_START = FIRST_ACTIVE_LINE * CYCLES_PER_LINE;
const PICTURE_END = PICTURE_START + ACTIVE_LINES * CYCLES_PER_LINE;

const MC6846_LABELS = ['status', 'port control', 'port direction', 'port', 'status', 'timer control',
  'timer high', 'timer low'];

function ioLabel(addr: number): string {
  const at = addr & 0x3F;
  if (at < 8) return `MC6846 ${MC6846_LABELS[at]}`;
  switch (at) {
    case 0x08: return 'PIA port A';
    case 0x09: return 'PIA port B';
    case 0x0A: return 'PIA control A';
    case 0x0B: return 'PIA control B';
    case 0x0C: return 'joysticks';
    case 0x0D: return 'fire buttons and DAC';
    case 0x0E: return 'game PIA control A';
    case 0x0F: return 'game PIA control B';
    case 0x10: return 'disk command and status';
    case 0x11: return 'disk track';
    case 0x12: return 'disk sector';
    case 0x13: return 'disk data';
    case 0x18: return 'disk drive, side and density';
    case 0x24: case 0x25: return 'light pen position';
    case 0x26: return 'line timing';
    case 0x27: return 'frame timing';
    default: return '';
  }
}

export class To770Machine extends ThomsonMachine<To770Memory> {
  readonly mc6846 = new MC6846();
  /** The cycle the MC6846 has been run up to. */
  private timerT = 0;
  override basicFitted = true;

  protected override readonly tracer = new M6809Trace(this, {
    io: [[0xE7C0, 0xE7D3], [0xE7D8, 0xE7D8], [0xE7E4, 0xE7E7]], ioLabel,
  });

  constructor(display?: IScreenRenderer | null) {
    super({
      descriptor: to770Descriptor, name: 'TO7/70', memory: new To770Memory(),
      colourByte: TO770_COLOUR_BYTE, keyboard: new ThomsonKeyboard(false),
      cassette: new ThomsonCassette('to'), tapeReader: TO770_READ_BYTE, penDelay: 17,
      fontPointer: 0x60CF, fontAddress: 0xE845,
    }, display);
    this.wireBoard();
    this.resetHardware();
  }

  override prepare(view: SettingsView): AuxRomRequest[] {
    this.basicFitted = view.get(TO770_BASIC_SETTING, true);
    return super.prepare(view);
  }

  // ── Board wiring ──────────────────────────────────────────────────────

  /** Offsets in the I/O page: 00-07 the MC6846, 08-0B the PIA, 0C-0F the game
   *  extension, 10-18 the disk controller, 24-27 the gate array. */
  private wireBoard(): void {
    const { memory, pia, gate, mc6846 } = this;
    memory.io = {
      read: (at) => {
        if (at < 8) {
          this.runTimer(this.cpu.tStates);
          this.driveTape();
          const value = mc6846.read(at);
          this.updateInterrupts();
          return value;
        }
        if (at < 12) {
          const reg = crossedPiaRegister(at);
          this.driveInputs();
          if (reg === 0) this.activity.keyboardReads++;
          const value = pia.read(reg);
          this.updateInterrupts();
          return value;
        }
        if (at < 16) {
          const value = this.readGame(at & 3);
          this.updateInterrupts();
          return value;
        }
        return (at & 0x3C) === 0x24 ? gate.read(at & 3, this.frameCycle) : this.readDisk(at);
      },
      peek: (at) => {
        if (at < 8) { this.driveTape(); return mc6846.peek(at); }
        if (at < 12) { this.driveInputs(); return pia.peek(crossedPiaRegister(at)); }
        if (at < 16) return this.peekGame(at & 3);
        return (at & 0x3C) === 0x24 ? gate.read(at & 3, this.frameCycle) : this.peekDisk(at);
      },
      write: (at, value) => {
        if (at < 8) {
          // The chip takes a byte at the end of the cycle that writes it.
          this.runTimer(this.cpu.tStates + 1);
          mc6846.write(at, value);
        } else if (at < 12) {
          pia.write(crossedPiaRegister(at), value);
        } else {
          if (at < 16) this.writeGame(at & 3, value);
          else if ((at & 0x3C) === 0x24) gate.write(at & 3, value);
          else this.writeDisk(at, value);
          this.updateInterrupts();
          return;
        }
        this.portsChanged();
        this.updateInterrupts();
      },
    };
  }

  private runTimer(t: number): void {
    this.mc6846.advance(t - this.timerT);
    this.timerT = t;
    this.cassette.write(this.mc6846.cto, t);
  }

  private driveTape(): void { this.mc6846.portInput = IDLE_PORT | (this.pen.pressed ? 2 : 0) | (this.tapeInput ? 0x80 : 0); }

  protected override stepCpu(): void {
    super.stepCpu();
    const { mc6846 } = this;
    const before = mc6846.irq;
    this.runTimer(this.cpu.tStates);
    if (mc6846.irq !== before) this.updateInterrupts();
  }

  /** Port B's pins; a line the PIA does not drive floats high. */
  private get portB(): number { return (this.pia.orb & this.pia.ddrb) | (~this.pia.ddrb & 0xFF); }

  private driveInputs(): void {
    this.pia.portAInput = ~this.keyboard.row(7 - (this.portB & 7)) & 0xFF;
  }

  protected portsChanged(): void {
    const pins = this.mc6846.pins;
    this.memory.selectBank(this.portB);
    this.setLines((pins & 1) !== 0, ((pins >> 4) & 7) | (pins & 4 ? 0 : 8), this.mc6846.cp2Level ? 1 : 0);
    this.followMotor();
  }

  protected readTape(): boolean { return to770ReadByte(this); }

  protected updateInterrupts(): void {
    this.cpu.setFIRQ(this.pia.irqA || this.pia.irqB);
    this.cpu.setIRQ(this.mc6846.irq || this.gameIrq);
  }

  protected startFrameSignal(): void { this.signalT = this.frameStartT + PICTURE_START; }

  /** The picture starts, and then ends. */
  protected frameSignal(): void {
    const starts = this.signalT === this.frameStartT + PICTURE_START;
    this.pia.setCA1(starts);
    this.signalT = starts ? this.frameStartT + PICTURE_END : Infinity;
    this.updateInterrupts();
  }

  protected resetBoard(): void {
    this.mc6846.reset();
    this.driveTape();
    this.timerT = 0;
    this.pia.setCA1(false);
    this.pia.setCB1(false);
  }

  /** On CB1. */
  protected penPulse(): void {
    this.pia.setCB1(true);
    this.pia.setCB1(false);
    this.updateInterrupts();
  }

  /** The lamp that says letters are typed small. */
  get smallLettersLamp(): boolean { return (this.mc6846.pins & this.mc6846.ddr & 8) !== 0; }

  // ── Snapshots ─────────────────────────────────────────────────────────

  protected override saveBoard(w: StateWriter): void { w.section('PIOT', () => this.mc6846.saveState(w)); }

  protected override loadBoard(r: StateReader): void {
    this.mc6846.loadState(r.section('PIOT'));
    this.timerT = this.cpu.tStates;
  }

  // ── Debugger ──────────────────────────────────────────────────────────

  chips() { return to770Chips(this); }

  memoryMap(): MemoryMapSnapshot {
    const { gate, memory: { pixelPlane, cartridge, bank } } = this;
    return {
      slots: [
        { range: 'E800-FFFF', read: 'Monitor ROM' },
        { range: 'E7E4-E7E7', read: 'Gate array' },
        ...(this.gameFitted ? [{ range: 'E7CC-E7CF', read: 'Game extension' }] : []),
        { range: 'E7C8-E7CB', read: 'System PIA' },
        { range: 'E7C0-E7C7', read: 'MC6846' },
        ...(this.disk.present ? [
          { range: 'E7D0-E7D8', read: 'Disk controller' },
          { range: 'E000-E7BF', read: 'Disk controller ROM' },
        ] : [{ range: 'E000-E7BF', read: '(no disk controller)' }]),
        { range: 'A000-DFFF', read: bank < 0 ? '(no RAM bank selected)' : `RAM bank ${bank}${bank > 1 ? ' (extension)' : ''}` },
        { range: '6000-9FFF', read: 'RAM' },
        { range: '4000-5FFF', read: `Video RAM: ${pixelPlane ? 'pixels' : 'colours'}`, flags: ['screen'] },
        { range: '0000-3FFF', read: cartridge.fitted ? `Cartridge, bank ${cartridge.bank} of ${cartridge.bankCount}` : '(no cartridge)' },
      ],
      registers: [
        { name: 'Video plane', value: pixelPlane ? '1 (pixels)' : '0 (colours)' },
        { name: 'Border', value: `${gate.border} (${COLOUR_NAMES[gate.border]})` },
        { name: 'Small letters', value: this.smallLettersLamp ? 'on' : 'off' },
      ],
    };
  }
}
