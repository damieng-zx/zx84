/**
 * The Thomson games and music extension (SX 90-018): two joysticks and a 6-bit
 * DAC behind an MC6821, whose interrupts both go to the CPU's IRQ.
 *
 * Port A has the directions, 0 = pushed: up, down, left and right from bit 0 for
 * the first joystick and from bit 4 for the second. Port B's low six bits drive a
 * resistor ladder. As inputs, PB6 and PB7 are the two main fire buttons and PB2
 * and PB3 the second ones, 0 = pressed; the ladder holds the other bits low. The
 * buttons go to the control lines too: CA2 and CB2 the main ones, CA1 and CB1 the
 * second. The older CM 90-112 has one button on each joystick.
 */

import { M6820 } from '@/cores/m6820.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import { crossedPiaRegister } from './constants.ts';

const DIRECTIONS: Readonly<Record<string, number>> = { up: 1, down: 2, left: 4, right: 8 };
/** Port B bits of the first joystick's buttons; the second's are one up. */
const FIRE = 0x40, FIRE2 = 0x04;
/** The DAC's middle code. */
const DAC_MIDDLE = 32;

export class GameExtension {
  readonly pia = new M6820();
  /** What holds each direction and button down, by player. */
  private readonly held = [new Map<string, Set<string>>(), new Map<string, Set<string>>()];

  constructor() { this.reset(); }

  /** The reset line. The joysticks stay as they are held. */
  reset(): void {
    this.pia.reset();
    this.drivePins();
  }

  press(dir: string, down: boolean, player: number, source = ''): void {
    const held = this.held[player & 1];
    const sources = held.get(dir) ?? new Set<string>();
    if (down) sources.add(source); else sources.delete(source);
    held.set(dir, sources);
    this.drivePins();
  }

  releaseAll(): void {
    for (const held of this.held) held.clear();
    this.drivePins();
  }

  private isHeld(player: number, dir: string): boolean { return (this.held[player].get(dir)?.size ?? 0) > 0; }

  /** Put the joysticks on the PIA's pins. */
  private drivePins(): void {
    const { pia } = this;
    let directions = 0xFF, buttons = FIRE * 3 | FIRE2 * 3;
    for (let player = 0; player < 2; player++) {
      let pushed = 0;
      for (const dir in DIRECTIONS) if (this.isHeld(player, dir)) pushed |= DIRECTIONS[dir];
      // A stick cannot be pushed two opposite ways.
      if ((pushed & 3) === 3) pushed &= ~3;
      if ((pushed & 12) === 12) pushed &= ~12;
      directions &= ~(pushed << (player * 4));
      if (this.isHeld(player, 'fire')) buttons &= ~(FIRE << player);
      if (this.isHeld(player, 'fire2')) buttons &= ~(FIRE2 << player);
    }
    pia.portAInput = directions;
    pia.portBInput = buttons;
    pia.setCA2((buttons & FIRE) !== 0);
    pia.setCB2((buttons & FIRE << 1) !== 0);
    pia.setCA1((buttons & FIRE2) !== 0);
    pia.setCB1((buttons & FIRE2 << 1) !== 0);
  }

  /** `at` is 0 to 3, in the machine's crossed order. */
  read(at: number): number { return this.pia.read(crossedPiaRegister(at)); }
  peek(at: number): number { return this.pia.peek(crossedPiaRegister(at)); }
  write(at: number, value: number): void { this.pia.write(crossedPiaRegister(at), value); }

  /** What the DAC puts out, 0 to just under 2 so that a full swing is as loud as
   *  the mixer takes. A line the PIA does not drive is low. */
  get soundLevel(): number { return (this.pia.outputPins(1) & 0x3F) / DAC_MIDDLE; }

  saveState(w: StateSink): void { this.pia.saveState(w); }

  loadState(r: StateSource): void {
    this.pia.loadState(r);
    this.drivePins();
  }
}
