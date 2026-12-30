import type { HostKeyEvent, InputService, JoystickInput, MouseSink } from '@/machines/machine.ts';
import type { StickPort, VideopacKeyboard } from '../keyboard.ts';

/** Joystick type ids: which of the console's two joysticks a player holds. */
export const VIDEOPAC_JOY_RIGHT = 'videopac-right';
export const VIDEOPAC_JOY_LEFT = 'videopac-left';

/** Any other type (the setting is shared, and can hold the Spectrum's Kempston)
 *  is the player's own: the right one for player 1, the left for player 2. */
function stickOf(mode: string, player: number): StickPort {
  if (mode === VIDEOPAC_JOY_RIGHT) return 'right';
  if (mode === VIDEOPAC_JOY_LEFT) return 'left';
  return player === 0 ? 'right' : 'left';
}

export class VideopacInputService implements InputService {
  readonly mouse: MouseSink | null = null;
  readonly joystick: JoystickInput = {
    press: (dir, pressed, mode, player) => {
      if (mode !== 'none') this.keyboard.joystick(stickOf(mode, player), dir, pressed);
    },
  };
  readonly keyMatrix: NonNullable<InputService['keyMatrix']>;

  constructor(private readonly keyboard: VideopacKeyboard) {
    this.keyMatrix = {
      rows: keyboard.rows,
      setKey: (row, bit, down) => keyboard.setKey(row, bit, down),
    };
  }

  keyDown(e: HostKeyEvent): boolean { return this.keyboard.handleEvent(e, true); }
  keyUp(e: HostKeyEvent): boolean { return this.keyboard.handleEvent(e, false); }
  releaseAll(): void { this.keyboard.releaseAll(); }

  charDown(char: string): boolean { return this.keyboard.handleEvent(typed(char), true); }
  charUp(char: string): void { this.keyboard.handleEvent(typed(char), false); }
}

const typed = (char: string): HostKeyEvent => ({ code: '', key: char, shift: false, ctrl: false, alt: false });
