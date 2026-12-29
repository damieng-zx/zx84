/**
 * What plugs into a Commodore's two control ports: a joystick in each, and the
 * 1351 mouse. How the lines reach the program differs by board (through CIA 1
 * and the SID's POT inputs on the C64 and C128, through the TED's keyboard
 * register on the Plus/4), so these hold only what the player is doing.
 */

export type ControlPort = 1 | 2;

/** Joystick directions as port bits (active low on the port). */
export const JOY_BITS: Readonly<Record<string, number>> = {
  up: 0x01, down: 0x02, left: 0x04, right: 0x08, fire: 0x10,
};

/** The joysticks: the bits held on port 1 and port 2, active high here. */
export class CbmJoysticks {
  joy1 = 0;
  joy2 = 0;

  /** A direction or fire on control port 1 or 2. False for a name that is
   *  neither. */
  press(dir: string, pressed: boolean, port: ControlPort): boolean {
    const bit = JOY_BITS[dir];
    if (!bit) return false;
    if (port === 1) this.joy1 = pressed ? this.joy1 | bit : this.joy1 & ~bit;
    else this.joy2 = pressed ? this.joy2 | bit : this.joy2 & ~bit;
    return true;
  }

  release(): void { this.joy1 = this.joy2 = 0; }
}

/** The 1351 mouse: the control port it is plugged into (0 = none), its two
 *  6-bit position counters (what the SID's POT lines read) and its buttons
 *  (bit 0 left, bit 1 right). */
export class Mouse1351 {
  private port: 0 | ControlPort = 0;
  private x = 0;
  private y = 0;
  private buttons = 0;

  /** Plug the mouse into a control port, or take it out (0). */
  plug(port: 0 | ControlPort): void {
    this.port = port;
    if (port === 0) this.buttons = 0;
  }

  /** Move the mouse: the counters the POT lines read count the motion, 6 bits
   *  wrapping, and the driver works out the difference between two reads.
   *  `dy` is screen-down, as the host reports it; the 1351 counts up. */
  move(dx: number, dy: number): void {
    // A driver reads about once a frame and cannot tell more than half a turn
    // of the counter from a move the other way: a flick is cut to that.
    const cut = (v: number) => Math.max(-31, Math.min(31, Math.round(v)));
    this.x = (this.x + cut(dx)) & 0x3F;
    this.y = (this.y - cut(dy)) & 0x3F;
  }

  setButton(index: number, pressed: boolean): void {
    const bit = index === 0 ? 1 : index === 2 ? 2 : 0;
    if (bit === 0) return;
    this.buttons = pressed ? this.buttons | bit : this.buttons & ~bit;
  }

  /** What the SID's POT line reads with control port `selected` switched
   *  through to it (0 = neither): the counter in bits 1-6, or $FF where no
   *  mouse answers. */
  pot(axis: 0 | 1, selected: 0 | ControlPort): number {
    if (this.port === 0 || selected !== this.port) return 0xFF;
    return ((axis === 0 ? this.x : this.y) & 0x3F) << 1;
  }

  /** The joystick lines its buttons pull on `port`: the left is the fire
   *  button, the right reads as up. */
  bitsOn(port: ControlPort): number {
    if (this.port !== port) return 0;
    return ((this.buttons & 1) !== 0 ? JOY_BITS.fire : 0) | ((this.buttons & 2) !== 0 ? JOY_BITS.up : 0);
  }
}
