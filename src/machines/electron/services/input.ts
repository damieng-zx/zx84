import type { HostKeyEvent, JoystickInput } from '@/machines/machine.ts';
import { AcornInputService } from '@/machines/shared/acorn/input-service.ts';
import type { ElectronMachine } from '../electron-machine.ts';

export class ElectronInputService extends AcornInputService<ElectronMachine> {
  keyDown(event: HostKeyEvent): boolean {
    // The BREAK key has no matrix cell: it resets the CPU. With SHIFT held
    // the OS also boots a disc or cartridge.
    if (event.code === 'Pause' || event.code === 'F12') {
      if (event.shift) this.machine.bootWithShift(); else this.machine.breakReset();
      return true;
    }
    return this.machine.keyboard.handleEvent(event, true);
  }

  keyUp(event: HostKeyEvent): boolean {
    if (event.code === 'Pause' || event.code === 'F12') return true;
    return this.machine.keyboard.handleEvent(event, false);
  }

  /** The Electron's own character chords (`ELK_CHAR_CHORDS`). */
  charDown(char: string): boolean {
    return this.machine.keyboard.handleEvent({ code: '', key: char, shift: false, ctrl: false, alt: false }, true);
  }

  charUp(char: string): void {
    this.machine.keyboard.handleEvent({ code: '', key: char, shift: false, ctrl: false, alt: false }, false);
  }

  /** The joystick ports are the Plus 1's: without it there is nowhere to plug
   *  a stick in, so the cursor keys stay the keyboard's. */
  override get joystick(): JoystickInput | null {
    return this.machine.plus1Fitted ? this.analoguePort : null;
  }
}
