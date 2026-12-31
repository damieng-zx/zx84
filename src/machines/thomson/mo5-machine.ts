/**
 * Thomson MO5 (1984): 48K of RAM and one MC6821 for everything but the picture.
 *
 * System PIA, port A: PA0 video plane, PA1-PA4 border colour, PA5 light pen
 * button, PA6 tape out, PA7 tape in. Port B: PB0 buzzer, PB1-PB3 key column,
 * PB4-PB6 key row, PB7 that key's contact (0 = pressed). CA1 light pen, CA2 tape
 * motor (low = on), CB1 the 50 Hz pulse. Port A's interrupt goes to FIRQ and port
 * B's to IRQ.
 */

import { M6809Trace } from '@/debug/m6809/trace.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { MemoryMapSnapshot } from '@/machines/machine.ts';
import { ThomsonCassette } from './cassette.ts';
import { mo5Chips } from './chip-dump.ts';
import { crossedPiaRegister, FRAME_PULSE_CYCLES } from './constants.ts';
import { MO5_READ_BLOCK, mo5ReadBlock } from './fast-tape.ts';
import { COLOUR_NAMES, MO5_COLOUR_BYTE } from './gate-array.ts';
import { ThomsonKeyboard } from './keyboard.ts';
import { mo5Descriptor } from './meta.ts';
import { Mo5Memory } from './mo5-memory.ts';
import { ThomsonMachine } from './thomson-machine.ts';

function ioLabel(addr: number): string {
  switch (addr) {
    case 0xA7C0: return 'PIA port A';
    case 0xA7C1: return 'PIA port B';
    case 0xA7C2: return 'PIA control A';
    case 0xA7C3: return 'PIA control B';
    case 0xA7CB: return 'RAM extension';
    case 0xA7CC: return 'joysticks';
    case 0xA7CD: return 'fire buttons and DAC';
    case 0xA7CE: return 'game PIA control A';
    case 0xA7CF: return 'game PIA control B';
    case 0xA7D0: return 'disk command and status';
    case 0xA7D1: return 'disk track';
    case 0xA7D2: return 'disk sector';
    case 0xA7D3: return 'disk data';
    case 0xA7D8: return 'disk drive, side and density';
    case 0xA7E4: case 0xA7E5: return 'light pen position';
    case 0xA7E6: return 'line timing';
    case 0xA7E7: return 'frame timing';
    default: return '';
  }
}

export class Mo5Machine extends ThomsonMachine<Mo5Memory> {
  protected override readonly tracer = new M6809Trace(this, {
    io: [[0xA7C0, 0xA7C3], [0xA7CB, 0xA7D3], [0xA7D8, 0xA7D8], [0xA7E4, 0xA7E7]], ioLabel,
  });

  constructor(display?: IScreenRenderer | null) {
    super({
      descriptor: mo5Descriptor, name: 'MO5', memory: new Mo5Memory(),
      colourByte: MO5_COLOUR_BYTE, keyboard: new ThomsonKeyboard(true),
      cassette: new ThomsonCassette('mo'), tapeReader: MO5_READ_BLOCK, penDelay: 12,
      fontPointer: 0x2073, fontAddress: 0xFC9E,
    }, display);
    this.wireBoard();
    this.resetHardware();
  }

  // ── Board wiring ──────────────────────────────────────────────────────

  /** Offsets in the I/O page: 00-03 the PIA, 0B the RAM extension, 0C-0F the game
   *  extension, 10-18 the disk controller, 24-27 the gate array. */
  private wireBoard(): void {
    const { memory, pia, gate } = this;
    memory.io = {
      read: (at) => {
        if (at < 4) {
          const reg = crossedPiaRegister(at);
          this.driveInputs();
          if (reg === 2) this.activity.keyboardReads++;
          const value = pia.read(reg);
          this.updateInterrupts();
          return value;
        }
        if ((at & 0x3C) === 0x0C) {
          const value = this.readGame(at & 3);
          this.updateInterrupts();
          return value;
        }
        return (at & 0x3C) === 0x24 ? gate.read(at & 3, this.frameCycle) : this.readDisk(at);
      },
      peek: (at) => {
        if (at < 4) { this.driveInputs(); return pia.peek(crossedPiaRegister(at)); }
        if ((at & 0x3C) === 0x0C) return this.peekGame(at & 3);
        return (at & 0x3C) === 0x24 ? gate.read(at & 3, this.frameCycle) : this.peekDisk(at);
      },
      write: (at, value) => {
        if (at < 4) {
          pia.write(crossedPiaRegister(at), value);
          this.portsChanged();
        } else if (at === 0x0B) memory.window = value;
        else if ((at & 0x3C) === 0x0C) this.writeGame(at & 3, value);
        else if ((at & 0x3C) === 0x24) gate.write(at & 3, value);
        else this.writeDisk(at, value);
        this.updateInterrupts();
      },
    };
  }

  /** Put the outside world on the PIA's input pins. PA5 is high while the light
   *  pen's button is pressed. */
  private driveInputs(): void {
    const { pia, keyboard } = this;
    pia.portAInput = 0x5F | (this.pen.pressed ? 0x20 : 0) | (this.tapeInput ? 0x80 : 0);
    const select = (pia.orb & pia.ddrb) | (~pia.ddrb & 0xFF);
    const pressed = keyboard.isPressed(7 - ((select >> 4) & 7), (select >> 1) & 7);
    pia.portBInput = 0x7F | (pressed ? 0 : 0x80);
  }

  protected portsChanged(): void {
    const { pia } = this;
    // The chip pulls a port A line it does not drive high.
    const portA = (pia.ora & pia.ddra) | (~pia.ddra & 0xFF);
    this.setLines((portA & 1) !== 0, (portA >> 1) & 15, pia.outputPins(1) & 1);
    this.followMotor();
    this.cassette.write((portA & 0x40) !== 0, this.cpu.tStates);
  }

  protected readTape(): boolean { return mo5ReadBlock(this); }

  protected updateInterrupts(): void {
    this.cpu.setFIRQ(this.pia.irqA);
    this.cpu.setIRQ(this.pia.irqB || this.gameIrq);
  }

  /** The 50 Hz signal on CB1 rises, the edge the ROM uses... */
  protected startFrameSignal(): void {
    this.pia.setCB1(true);
    this.signalT = this.frameStartT + FRAME_PULSE_CYCLES;
    this.updateInterrupts();
  }

  /** ...and falls. */
  protected frameSignal(): void {
    this.pia.setCB1(false);
    this.signalT = Infinity;
    this.updateInterrupts();
  }

  protected resetBoard(): void {
    this.pia.setCA1(false);
    this.pia.setCB1(false);
  }

  /** On CA1. */
  protected penPulse(): void {
    this.pia.setCA1(true);
    this.pia.setCA1(false);
    this.updateInterrupts();
  }

  // ── Debugger ──────────────────────────────────────────────────────────

  chips() { return mo5Chips(this); }

  memoryMap(): MemoryMapSnapshot {
    const { gate, memory: { pixelPlane, cartridge, extension, windowShows, windowBank, windowWritable } } = this;
    const shown = windowShows === 'ram' ? `RAM extension, bank ${windowBank}${windowWritable ? '' : ' (read only)'}`
      : cartridge.fitted ? `Cartridge, bank ${windowShows ? windowBank : cartridge.bank} of ${cartridge.bankCount}` : null;
    return {
      slots: [
        ...(shown ? [
          { range: 'F000-FFFF', read: 'Monitor ROM' },
          { range: 'B000-EFFF', read: shown },
          { range: 'A800-AFFF', read: '(nothing fitted)' },
        ] : [
          { range: 'C000-FFFF', read: 'BASIC and monitor ROM' },
          { range: 'A800-BFFF', read: '(nothing fitted)' },
        ]),
        { range: 'A7E4-A7E7', read: 'Gate array' },
        ...(this.gameFitted ? [{ range: 'A7CC-A7CF', read: 'Game extension' }] : []),
        ...(extension.fitted ? [{ range: 'A7CB', read: '(write only)', write: 'RAM extension' }] : []),
        { range: 'A7C0-A7C3', read: 'System PIA' },
        ...(this.disk.present ? [
          { range: 'A7D0-A7D8', read: 'Disk controller' },
          { range: 'A000-A7BF', read: 'Disk controller ROM' },
        ] : [{ range: 'A000-A7BF', read: '(no disk controller)' }]),
        { range: '2000-9FFF', read: 'RAM' },
        { range: '0000-1FFF', read: `Video RAM: ${pixelPlane ? 'pixels' : 'colours'}`, flags: ['screen'] },
      ],
      registers: [
        { name: 'Video plane', value: pixelPlane ? '1 (pixels)' : '0 (colours)' },
        { name: 'Border', value: `${gate.border} (${COLOUR_NAMES[gate.border]})` },
      ],
    };
  }
}
