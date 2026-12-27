/**
 * CbmInputService — host keys onto a Commodore's matrix (and RESTORE), and the
 * joysticks onto its control ports. Each player's joystick type is the port it
 * is plugged into.
 */

import type { HostKeyEvent, InputService, JoystickInput, MouseInput } from '@/machines/machine.ts';
import type { ControlPort } from './control-ports.ts';
import type { CbmKeyboard } from './keyboard.ts';

/** What of a machine the host's input reaches. */
export interface CbmInputMachine {
  readonly keyboard: CbmKeyboard;
  joystickPress(dir: string, pressed: boolean, port: ControlPort): void;
  releaseJoysticks(): void;
}

/** A machine that takes a 1351 mouse in either control port. */
export interface Cbm1351Machine extends CbmInputMachine {
  setMousePort(port: 0 | ControlPort): void;
  moveMouse(dx: number, dy: number): void;
  setMouseButton(index: number, pressed: boolean): void;
}

/** The ids of a pane's two choices, control port 1 and control port 2. */
export type PortChoices = readonly [port1: string, port2: string];

/** Which control port a pane's choice is, or 0 for neither. */
function portOf(choices: PortChoices, mode: string | null): 0 | ControlPort {
  return mode === choices[0] ? 1 : mode === choices[1] ? 2 : 0;
}

export class CbmInputService<M extends CbmInputMachine> implements InputService {
  readonly mouse = null;
  readonly mice?: MouseInput;
  readonly joystick: JoystickInput;

  constructor(protected readonly m: M, joystickPorts: PortChoices) {
    this.joystick = {
      // Any other type (the shared setting can still hold the Spectrum's
      // Kempston) is the player's own port: player 1 in port 1, player 2 in 2.
      press: (dir, pressed, mode, player) => {
        if (mode === 'none') return;
        m.joystickPress(dir, pressed, portOf(joystickPorts, mode) || (player === 0 ? 1 : 2));
      },
    };
  }

  keyDown(e: HostKeyEvent): boolean { return this.m.keyboard.handleEvent(e, true); }
  keyUp(e: HostKeyEvent): boolean { return this.m.keyboard.handleEvent(e, false); }

  releaseAll(): void {
    this.m.keyboard.reset();
    this.m.releaseJoysticks();
  }

  /** The Commodore character chords, keyed by the produced character. */
  charDown(char: string): boolean {
    return this.m.keyboard.handleEvent({ code: '', key: char, shift: false, ctrl: false, alt: false }, true);
  }

  charUp(char: string): void {
    this.m.keyboard.handleEvent({ code: '', key: char, shift: false, ctrl: false, alt: false }, false);
  }
}

/** The same with a 1351 mouse in either control port. */
export class Cbm1351InputService<M extends Cbm1351Machine> extends CbmInputService<M> {
  override readonly mice: MouseInput;

  constructor(m: M, joystickPorts: PortChoices, mousePorts: PortChoices) {
    super(m, joystickPorts);
    this.mice = {
      setMode: (mode) => m.setMousePort(portOf(mousePorts, mode)),
      motion: (dx, dy, mode) => { if (portOf(mousePorts, mode) !== 0) m.moveMouse(dx, dy); },
      button: (index, pressed, mode) => { if (portOf(mousePorts, mode) !== 0) m.setMouseButton(index, pressed); },
    };
  }
}
