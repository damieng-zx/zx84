import type { HostKeyEvent, InputService, JoystickInput, LightSensorInput } from '@/machines/machine.ts';
import type { ThomsonMachine } from '../thomson-machine.ts';

export class ThomsonInputService implements InputService {
  readonly mouse = null;

  /** The game extension's two sockets. */
  readonly joystick: JoystickInput = {
    press: (dir, pressed, _mode, player, source) => this.machine.game.press(dir, pressed, player, source),
  };

  /** The light pen, whose switch is the trigger. */
  readonly lightSensor: LightSensorInput = {
    aim: (point) => this.machine.aimPen(point),
    trigger: (pulled) => this.machine.pen.press(pulled),
  };

  constructor(private readonly machine: ThomsonMachine) {}

  keyDown(event: HostKeyEvent): boolean {
    this.machine.cancelPaste();
    return this.machine.keyboard.handleEvent(event, true);
  }

  keyUp(event: HostKeyEvent): boolean { return this.machine.keyboard.handleEvent(event, false); }

  charDown(char: string): boolean {
    this.machine.cancelPaste();
    return this.machine.keyboard.pressChar(char);
  }

  charUp(): void { this.machine.keyboard.releaseAll(); }

  releaseAll(): void {
    this.machine.cancelPaste();
    this.machine.keyboard.releaseAll();
    this.machine.game.releaseAll();
    this.machine.pen.release();
  }
}
