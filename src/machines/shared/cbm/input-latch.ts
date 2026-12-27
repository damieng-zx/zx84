/**
 * When the running program sees a key, a joystick or a mouse button change, on
 * the machines whose CIA 1 reads them (the C64 and the C128).
 *
 * The host delivers input between frames, so taken as it comes every change
 * would reach the program on raster line 0. On the real machine a finger has
 * nothing to do with the beam and a change can land on any line, and there are
 * programs that only work because of that: Operation Hanoi waits for the raster
 * line before the one it saw the fire button go down on, and with line 0 that
 * is a line its interrupt handler always hides. So the host's state is taken
 * once a frame, at the start of a line that varies over the whole frame.
 *
 * The line is worked out from the frame number, which snapshots carry, so the
 * same input from the same state always lands in the same place.
 */

import type { CbmKeyboard } from './keyboard.ts';

/** The raster line, 0 to `lines` - 1, that frame `frame`'s input is taken on:
 *  the frame number scrambled (multiply and fold), with no pattern a program
 *  could fall in step with. */
export function inputLine(frame: number, lines: number): number {
  let h = Math.imul(frame + 1, 0x9E3779B1);
  h = Math.imul(h ^ (h >>> 15), 0x85EBCA6B);
  h ^= h >>> 13;
  return (h >>> 0) % lines;
}

export class CbmInputLatch {
  /** The lines of control ports 1 and 2 the program sees held (active high). */
  port1 = 0;
  port2 = 0;
  /** The line this frame's input is taken on. */
  line = 0;
  /** The line the last frame's change was taken on; 0 when it had none. */
  private changedOn = 0;

  constructor(private readonly keyboard: CbmKeyboard) { keyboard.latched = true; }

  /**
   * Choose the line for the frame that is starting. A change in the frame
   * after another never lands earlier in the frame than that one did: a key
   * the host held for a frame is then down for at least a frame here, and a
   * program that looks once a frame cannot miss it. The first frame after a
   * reset takes the input at its top: a key down then was held as the machine
   * came up (C= to start a 128 in 64 mode), and the ROM looks for it at once.
   */
  startFrame(frame: number, lines: number): void {
    this.line = frame === 0 ? 0 : Math.max(inputLine(frame, lines), this.changedOn);
    this.changedOn = 0;
  }

  /** Take the host's state: the beam is at {@link line}. */
  take(port1: number, port2: number): void {
    const keys = this.keyboard.latch();
    if (!keys && port1 === this.port1 && port2 === this.port2) return;
    this.port1 = port1;
    this.port2 = port2;
    this.changedOn = this.line;
  }

  /** Take the host's state at once, outside the running of frames (a reset or
   *  a loaded snapshot). */
  sync(port1: number, port2: number): void {
    this.keyboard.latch();
    this.port1 = port1;
    this.port2 = port2;
    this.changedOn = 0;
  }
}
