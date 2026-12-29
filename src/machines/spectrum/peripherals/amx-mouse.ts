/**
 * AMX mouse peripheral with Z80-PIO interrupt-driven movement delivery.
 *
 * Ports (active when enabled and A7=0, except the button port):
 *   0x1F → X direction (bit 0: 0=right, 1=left)
 *   0x3F → Y direction (bit 0: 0=up, 1=down)
 *   0x5F → Port A PIO control
 *   0x7F → Port B PIO control
 *   0xDF → Buttons (active-low: bit 6=LMB, bit 5=MMB, bit 7=RMB; which bit is
 *          which button is unverified, see BUTTON_BITS)
 *
 * Each step the mouse moves is one interrupt: port A for X, port B for Y. The
 * host's movement is queued as steps, spread evenly over the frame, and the
 * Spectrum's frame loop calls `service` between instructions while there are
 * any. As on the PIO (Zilog UM0081) a request is held until the CPU accepts it,
 * the port then stays quiet until the RETI that ends its handler, and port A
 * comes before port B in the daisy chain.
 */

import type { Z80 } from '@/cores/z80.ts';
import type { IOActivity } from '@/machines/spectrum/activity.ts';

/** Most steps delivered in a frame, both axes together. */
const MAX_STEPS_PER_FRAME = 200;

type PioCtrlState = 'normal' | 'await_io' | 'await_int';

export class AmxMouse {
  enabled = false;
  /** Active-low, bits as in BUTTON_BITS; the other bits read 1. */
  buttons = 0xFF;
  /** Current X direction bit (bit 0 of port 0x1F) */
  dirX = 0;
  /** Current Y direction bit (bit 0 of port 0x3F) */
  dirY = 0;
  /** IM2 interrupt vector for X axis (port A) */
  pioVectorA = 0;
  /** IM2 interrupt vector for Y axis (port B) */
  pioVectorB = 0;
  /** Queued X movement steps (positive=right) */
  pendingX = 0;
  /** Queued Y movement steps (positive=down) */
  pendingY = 0;
  /** PIO control state machine */
  private pioCtrlStateA: PioCtrlState = 'normal';
  private pioCtrlStateB: PioCtrlState = 'normal';
  /** Interrupt Enable flip-flop per port. A real Z80 PIO powers up with both
   *  disabled — software must send an interrupt control word (D7=1) to arm
   *  it. Until then, moving the mouse must not vector through the (possibly
   *  uninitialised) interrupt table. */
  private intEnabledA = false;
  private intEnabledB = false;

  /** The port's handler is running: it was accepted and has not reached RETI. */
  private inServiceA = false;
  private inServiceB = false;
  /** T-state each axis's next step is due at (Infinity: not in this frame), the
   *  gap between its steps, and when the frame's last one is due. */
  private nextX = Infinity;
  private nextY = Infinity;
  private spacingX = 0;
  private spacingY = 0;
  private lastX = 0;
  private lastY = 0;

  /** Host button (0=left, 1=middle, 2=right) → bit of port 0xDF. No source has
   *  been found for which bit is which button. */
  private static BUTTON_BITS: Record<number, number> = { 0: 6, 1: 5, 2: 7 };

  /** Handle a write to AMX PIO control port (0x5F for A, 0x7F for B). */
  pioControlWrite(port: 'A' | 'B', val: number): void {
    const state = port === 'A' ? this.pioCtrlStateA : this.pioCtrlStateB;
    if (state === 'await_io') {
      // I/O direction mask -- consume and return to normal
      if (port === 'A') this.pioCtrlStateA = 'normal'; else this.pioCtrlStateB = 'normal';
      return;
    }
    if (state === 'await_int') {
      // Interrupt mask -- consume and return to normal
      if (port === 'A') this.pioCtrlStateA = 'normal'; else this.pioCtrlStateB = 'normal';
      return;
    }
    // Normal state: decode control word
    if ((val & 1) === 0) {
      // Bit 0 = 0: interrupt vector
      if (port === 'A') this.pioVectorA = val & 0xFE; else this.pioVectorB = val & 0xFE;
    } else if ((val & 0x0F) === 0x0F) {
      // Mode word: if mode 3 (bits 7:6 = 11), next byte is I/O mask
      if ((val & 0xC0) === 0xC0) {
        if (port === 'A') this.pioCtrlStateA = 'await_io'; else this.pioCtrlStateB = 'await_io';
      }
    } else if ((val & 0x0F) === 0x07) {
      // Interrupt control word: D7 = interrupt enable/disable flip-flop,
      // D4 = mask follows (next byte is the interrupt mask).
      const enabled = (val & 0x80) !== 0;
      if (port === 'A') this.intEnabledA = enabled; else this.intEnabledB = enabled;
      if (val & 0x10) {
        if (port === 'A') this.pioCtrlStateA = 'await_int'; else this.pioCtrlStateB = 'await_int';
      }
    } else if ((val & 0x0F) === 0x03) {
      // Interrupt enable word: D7 sets/clears the enable flip-flop; no mask
      // byte follows. Z80 PIO drivers typically finish setup with 0x83.
      const enabled = (val & 0x80) !== 0;
      if (port === 'A') this.intEnabledA = enabled; else this.intEnabledB = enabled;
    }
    // Other control words -- ignore
  }

  /** Steps are waiting to be delivered. */
  get moving(): boolean { return this.pendingX !== 0 || this.pendingY !== 0; }

  /** A frame starts: spread the queued steps evenly over it, the last a whole
   *  gap before the end so that its handler is done by the next frame interrupt.
   *  A step that was already due keeps its request up. */
  beginFrame(now: number, frameLength: number): void {
    const cap = MAX_STEPS_PER_FRAME;
    this.pendingX = Math.max(-cap, Math.min(cap, this.pendingX));
    this.pendingY = Math.max(-cap, Math.min(cap, this.pendingY));
    const x = Math.abs(this.pendingX);
    const y = Math.abs(this.pendingY);
    // Over the cap each axis gets its share, and the rest wait for next frame.
    const share = Math.min(1, cap / (x + y));
    const stepsX = Math.ceil(x * share);
    const stepsY = Math.ceil(y * share);
    this.spacingX = Math.floor(frameLength / (stepsX + 1));
    this.spacingY = Math.floor(frameLength / (stepsY + 1));
    this.lastX = now + stepsX * this.spacingX;
    this.lastY = now + stepsY * this.spacingY;
    this.nextX = x === 0 ? Infinity : this.nextX <= now ? now : now + this.spacingX;
    this.nextY = y === 0 ? Infinity : this.nextY <= now ? now : now + this.spacingY;
  }

  /** Raise the interrupt for a step that is due. Called between instructions;
   *  a request the CPU refuses is simply made again after the next one. */
  service(cpu: Z80, activity: IOActivity): void {
    const now = cpu.tStates;
    // Port A under service holds port B off as well (IEO low).
    if (this.inServiceA) return;
    if (now >= this.nextX && this.pendingX !== 0) {
      this.dirX = this.pendingX > 0 ? 0 : 1;   // 0=right, 1=left
      if (this.intEnabledA) {
        // Port A is asking, so it has the acknowledge, now or later.
        if (cpu.interruptWithVector(this.pioVectorA) === 0) return;
        this.inServiceA = true;
        this.pendingX -= Math.sign(this.pendingX);
        this.nextX += this.spacingX;
        if (this.pendingX === 0 || this.nextX > this.lastX) this.nextX = Infinity;
        activity.mouseReads++;
        return;
      }
    }
    if (this.inServiceB) return;
    if (now >= this.nextY && this.pendingY !== 0) {
      this.dirY = this.pendingY > 0 ? 1 : 0;   // 1=down, 0=up
      if (this.intEnabledB && cpu.interruptWithVector(this.pioVectorB) !== 0) {
        this.inServiceB = true;
        this.pendingY -= Math.sign(this.pendingY);
        this.nextY += this.spacingY;
        if (this.pendingY === 0 || this.nextY > this.lastY) this.nextY = Infinity;
        activity.mouseReads++;
      }
    }
  }

  /** The CPU executed RETI: the highest-priority port under service is done. */
  reti(): void {
    if (this.inServiceA) this.inServiceA = false;
    else this.inServiceB = false;
  }

  queueMovement(dx: number, dy: number): void {
    this.pendingX += dx;
    this.pendingY += dy;
  }

  setButton(button: number, pressed: boolean): void {
    const bit = AmxMouse.BUTTON_BITS[button];
    if (bit === undefined) return;
    if (pressed) {
      this.buttons &= ~(1 << bit);
    } else {
      this.buttons |= (1 << bit);
    }
  }

  reset(): void {
    this.buttons = 0xFF;
    this.dirX = 0;
    this.dirY = 0;
    this.pioVectorA = 0;
    this.pioVectorB = 0;
    this.pendingX = 0;
    this.pendingY = 0;
    this.pioCtrlStateA = 'normal';
    this.pioCtrlStateB = 'normal';
    this.intEnabledA = false;
    this.intEnabledB = false;
    this.inServiceA = false;
    this.inServiceB = false;
    this.nextX = Infinity;
    this.nextY = Infinity;
    // Note: enabled is not reset — it's a user setting, not machine state
  }
}
