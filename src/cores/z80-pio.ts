/**
 * Zilog Z80 PIO: two 8-bit ports, A and B, each with a data and a control
 * register (Zilog Z80 PIO Technical Manual).
 *
 * A port's control register takes four kinds of byte, told apart by the low bits:
 *
 *   mm--1111  mode: 0 output, 1 input, 2 bidirectional (port A only), 3 bit
 *             control, whose next byte is the direction of each line (1 = input)
 *   ihlm0111  interrupt control; with bit 4 set the next byte is the mask
 *   i---0011  interrupt enable alone
 *   -------0  interrupt vector
 *
 * The output register can be written in any mode and keeps its value from one to
 * the next, so a port turned to output drives whatever was last written to it.
 * It is zero after a reset, which also makes both ports inputs.
 *
 * What is wired to a port gives the levels of its lines through `inputs`, and is
 * told through `onLines` when the lines the PIO drives change.
 *
 * Not modelled: the Ready and Strobe handshake (an input port reads its lines as
 * they are, as it does with Strobe held low, and mode 2, which drives port A only
 * during a strobe, never drives it), and interrupts (the words are taken and
 * kept, but no request is raised).
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

export const PIO_PORT_A = 0;
export const PIO_PORT_B = 1;
export type PioPort = typeof PIO_PORT_A | typeof PIO_PORT_B;

const MODE_OUTPUT = 0;
const MODE_INPUT = 1;
const MODE_BIT_CONTROL = 3;

/** What the next control byte is, when the last one said so. */
const NEXT_ANY = 0;
const NEXT_DIRECTION = 1;
const NEXT_MASK = 2;

class PortState {
  mode = MODE_INPUT;
  output = 0;
  /** Mode 3: a 1 makes the line an input. */
  direction = 0xFF;
  vector = 0;
  /** The last interrupt control word's top four bits, enable in bit 7. */
  interruptControl = 0;
  mask = 0xFF;
  next = NEXT_ANY;

  reset(): void {
    this.mode = MODE_INPUT;
    this.output = 0;
    this.direction = 0xFF;
    this.vector = 0;
    this.interruptControl = 0;
    this.mask = 0xFF;
    this.next = NEXT_ANY;
  }

  /** The lines the PIO drives, a 1 for each. */
  get driven(): number {
    return this.mode === MODE_OUTPUT ? 0xFF
      : this.mode === MODE_BIT_CONTROL ? ~this.direction & 0xFF
      : 0;
  }
}

/** A port as a debugger sees it. */
export interface PioPortState {
  readonly mode: number;
  readonly output: number;
  readonly direction: number;
  readonly driven: number;
  readonly vector: number;
  readonly interruptControl: number;
  readonly mask: number;
}

export class Z80Pio {
  private readonly ports = [new PortState(), new PortState()] as const;

  /** The levels on each port's lines, for the ones the PIO is not driving. Open
   *  lines read high. */
  readonly inputs: [() => number, () => number] = [() => 0xFF, () => 0xFF];

  /** A port's lines have been driven: `driven` has a 1 for each the PIO drives,
   *  and `levels` what it drives them to. */
  onLines: ((port: PioPort, levels: number, driven: number) => void) | null = null;

  reset(): void {
    for (const p of this.ports) p.reset();
    this.drive(PIO_PORT_A);
    this.drive(PIO_PORT_B);
  }

  private drive(port: PioPort): void {
    const p = this.ports[port];
    this.onLines?.(port, p.output & p.driven, p.driven);
  }

  writeData(port: PioPort, value: number): void {
    this.ports[port].output = value & 0xFF;
    this.drive(port);
  }

  readData(port: PioPort): number {
    const p = this.ports[port];
    const { driven } = p;
    return driven === 0xFF ? p.output : (p.output & driven) | (this.inputs[port]() & ~driven & 0xFF);
  }

  writeControl(port: PioPort, value: number): void {
    const p = this.ports[port];
    const { next } = p;
    p.next = NEXT_ANY;
    if (next === NEXT_DIRECTION) {
      p.direction = value & 0xFF;
      this.drive(port);
    } else if (next === NEXT_MASK) {
      p.mask = value & 0xFF;
    } else if ((value & 0x01) === 0) {
      p.vector = value & 0xFF;
    } else if ((value & 0x0F) === 0x0F) {
      p.mode = (value >> 6) & 3;
      if (p.mode === MODE_BIT_CONTROL) {
        p.direction = 0xFF;       // nothing is driven until the direction is known
        p.next = NEXT_DIRECTION;
      }
      this.drive(port);
    } else if ((value & 0x0F) === 0x07) {
      p.interruptControl = value & 0xF0;
      if (value & 0x10) p.next = NEXT_MASK;
    } else if ((value & 0x0F) === 0x03) {
      p.interruptControl = (p.interruptControl & 0x70) | (value & 0x80);
    }
  }

  debugState(port: PioPort): PioPortState {
    const { mode, output, direction, driven, vector, interruptControl, mask } = this.ports[port];
    return { mode, output, direction, driven, vector, interruptControl, mask };
  }

  saveState(w: StateSink): void {
    for (const p of this.ports) {
      w.u8(p.mode); w.u8(p.output); w.u8(p.direction); w.u8(p.vector);
      w.u8(p.interruptControl); w.u8(p.mask); w.u8(p.next);
    }
  }

  /** The lines are not driven again: what is on them restores its own state. */
  loadState(r: StateSource): void {
    for (const p of this.ports) {
      p.mode = r.u8() & 3; p.output = r.u8(); p.direction = r.u8(); p.vector = r.u8();
      p.interruptControl = r.u8(); p.mask = r.u8(); p.next = r.u8();
    }
  }
}
