import type { HostKeyEvent, JoystickInput, MouseInput } from '@/machines/machine.ts';
import { AcornInputService } from '@/machines/shared/acorn/input-service.ts';
import type { BbcMachine } from '../bbc-machine.ts';

/** A host-style event for a literal character: letters get their key code (the
 *  BBC types case from CAPS LOCK, so the code alone is the key) and printable
 *  symbols get no code, leaving `BBC_CHAR_KEYS` to place them. */
function bbcCharEvent(char: string): HostKeyEvent {
  const letter = /^[A-Za-z]$/.test(char) ? `Key${char.toUpperCase()}` : '';
  return { code: letter, key: char, shift: false, ctrl: false, alt: false };
}

export class BbcInputService extends AcornInputService<BbcMachine> {
  keyDown(event: HostKeyEvent): boolean { return this.key(event, true); }
  keyUp(event: HostKeyEvent): boolean { return this.key(event, false); }

  /** The BBC's own shifted-symbol table, driven through the same matrix event
   *  path so SHIFT is asserted for the symbols that need it. Letters go by
   *  position (their case comes from the machine's CAPS LOCK state). */
  charDown(char: string): boolean { return this.key(bbcCharEvent(char), true); }
  charUp(char: string): void { this.key(bbcCharEvent(char), false); }

  /** The Compact's joystick is all or nothing, so a gamepad's stick comes to it
   *  as directions. */
  private readonly digitalPort: JoystickInput = {
    press: (dir, pressed, _mode, player) => this.machine.joystickPress(dir, pressed, player),
  };

  override get joystick(): JoystickInput { return this.machine.compact ? this.digitalPort : this.analoguePort; }

  /** The mouse stays plugged in; letting go of it leaves its buttons up. */
  private readonly mousePort: MouseInput = {
    setMode: () => this.machine.mouse?.release(),
    motion: (dx, dy) => this.machine.mouse?.move(dx, dy),
    button: (index, pressed) => this.machine.mouse?.button(index, pressed),
  };

  get mice(): MouseInput | null { return this.machine.mouse ? this.mousePort : null; }

  private key(event: HostKeyEvent, down: boolean): boolean {
    const handled = this.machine.keyboard.handleEvent(event, down);
    if (handled) this.machine.keyboardActivity();
    return handled;
  }
}
