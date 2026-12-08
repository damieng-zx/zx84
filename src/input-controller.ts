/**
 * Manages keyboard and gamepad input for the emulator.
 * Handles joystick emulation via keyboard/gamepad and gamepad configuration.
 */

import {
  joyP1, joyP2, joyMapP1, setJoyMapP1, joyMapP2, setJoyMapP2,
  gamepadConfigP1, gamepadConfigP2, saveGamepadConfig, persistSetting,
  type GamepadConfig, type GamepadBinding
} from '@/store/settings.ts';
import { machine } from '@/shell/context.ts';
import { joyPressForType } from '@/shell/media.ts';
import { joystickFireButtonCount, type HostKeyEvent } from '@/machines/machine.ts';

/** Digest a DOM KeyboardEvent into the machine-facing HostKeyEvent. */
function hostKeyEvent(e: KeyboardEvent): HostKeyEvent {
  return { code: e.code, key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey };
}
import {
  configuringPlayer, setConfiguringPlayer,
  configuringStep, setConfiguringStep,
  setConfiguringProgress,
} from '@/ui/panes/JoystickPane.tsx';

// ── Keyboard mappings ───────────────────────────────────────────────────

const CURSOR_KEY_TO_JOY: Record<string, string> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  AltRight: 'fire', Space: 'fire',
};

const WASD_KEY_TO_JOY: Record<string, string> = {
  KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
  Space: 'fire',
};

const KEY_MAP_FOR_MODE: Record<string, Record<string, string>> = {
  keys: CURSOR_KEY_TO_JOY,
  wasd: WASD_KEY_TO_JOY,
};

// ── Gamepad constants ───────────────────────────────────────────────────

const GAMEPAD_DEADZONE = 0.4;
/** Below this deflection an analogue axis reads as centred, so a stick that
 *  rests a little off-centre does not drift the machine's paddle or ADC. */
const ANALOG_DEADZONE = 0.08;
/** An analogue axis is resent when it moves by more than this (1/256 of full
 *  travel, the finest step any machine here resolves). */
const ANALOG_STEP = 1 / 256;
/** The fire buttons, in order: a machine with n of them takes the first n. */
const FIRE_DIRS = ['fire', 'fire2', 'fire3', 'fire4'] as const;
/** Every direction and fire button a gamepad can bind. */
const BINDING_DIRS = ['up', 'down', 'left', 'right', ...FIRE_DIRS] as const;
type BindingStep = typeof BINDING_DIRS[number];

/** The fire buttons the active machine's joystick has. */
function machineFireButtons(): number {
  const ui = machine?.descriptor?.ui;
  return ui ? joystickFireButtonCount(ui) : 1;
}

/** The configuration sequence: the neutral axes, the stick, then one step
 *  per fire button the active machine has. */
function configSteps(): readonly string[] {
  return ['deadzone', 'up', 'down', 'left', 'right', ...FIRE_DIRS.slice(0, machineFireButtons())];
}
const DEADZONE_DURATION = 2000;
const BIND_HOLD_DURATION = 500;

// ── Helper functions ────────────────────────────────────────────────────

/** True when a keystroke is destined for a focused form field (search box,
 *  address input, …) and must NOT be hijacked by the emulator keyboard. */
/**
 * F1-F12 belong to the browser and the operating system — F5 reloads, F11 goes
 * full screen, F12 opens the developer tools — and an emulator has no business
 * taking them off the user. They are dropped before anything else looks at
 * them, joystick bindings included, so nothing here ever calls preventDefault
 * on one.
 *
 * Several machines do have function keys of their own (the Einstein's F0-F7,
 * the MTX's F1-F8, the MSX's F1-F5) and their matrices
 * still carry them: press them on the on-screen keyboard. Only this browser path refuses
 * to forward them.
 */
function isHostFunctionKey(code: string): boolean {
  return /^F([1-9]|1[0-2])$/.test(code);
}

function isEditableTarget(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

function setDpadHighlight(player: number, dir: string, pressed: boolean): void {
  const dpad = document.querySelector(`.joy-dpad[data-player="${player + 1}"]`);
  const btn = dpad?.querySelector(`[data-dir="${dir}"]`);
  btn?.classList.toggle('pressed', pressed);
}

function isBindingActive(gp: Gamepad, binding: GamepadBinding, neutralAxes?: number[]): boolean {
  if (binding.type === 'button') {
    return gp.buttons[binding.index]?.pressed ?? false;
  }
  const value = gp.axes[binding.index] ?? 0;
  const neutral = neutralAxes?.[binding.index] ?? 0;
  const deviation = value - neutral;
  return binding.direction === 'positive'
    ? deviation > GAMEPAD_DEADZONE
    : deviation < -GAMEPAD_DEADZONE;
}

/**
 * The proportional position of the axis a player's left/right (or up/down)
 * bindings share, -1 … +1 with +1 toward the `right`/`down` binding — or null
 * when those two directions are not the two ends of one analogue axis (a
 * D-pad, buttons, or two different axes), in which case it stays digital.
 */
function analogAxisValue(gp: Gamepad, neg: GamepadBinding, pos: GamepadBinding, neutralAxes?: number[]): number | null {
  if (neg.type !== 'axis' || pos.type !== 'axis' || neg.index !== pos.index || neg.direction === pos.direction) return null;
  const raw = (gp.axes[pos.index] ?? 0) - (neutralAxes?.[pos.index] ?? 0);
  let v = pos.direction === 'positive' ? raw : -raw;
  if (Math.abs(v) < ANALOG_DEADZONE) v = 0;
  return Math.max(-1, Math.min(1, v));
}

function detectInput(gp: Gamepad, neutralAxes: number[]): GamepadBinding | null {
  for (let i = 0; i < gp.buttons.length; i++) {
    if (gp.buttons[i].pressed) return { type: 'button', index: i };
  }
  for (let i = 0; i < gp.axes.length; i++) {
    const deviation = (gp.axes[i] ?? 0) - (neutralAxes[i] ?? 0);
    if (deviation > GAMEPAD_DEADZONE) return { type: 'axis', index: i, direction: 'positive' };
    if (deviation < -GAMEPAD_DEADZONE) return { type: 'axis', index: i, direction: 'negative' };
  }
  return null;
}

function bindingsEqual(a: GamepadBinding, b: GamepadBinding): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'button' && b.type === 'button') return a.index === b.index;
  if (a.type === 'axis' && b.type === 'axis') return a.index === b.index && a.direction === b.direction;
  return false;
}

function isBindingAlreadyUsed(binding: GamepadBinding, config: Partial<GamepadConfig>): boolean {
  for (const dir of BINDING_DIRS) {
    const existing = config[dir];
    if (existing && bindingsEqual(binding, existing)) return true;
  }
  return false;
}

// ── InputController class ───────────────────────────────────────────────

export class InputController {
  private gamepadPrevState: Array<Record<string, boolean>> = [{}, {}];
  private gamepadDetected: boolean[] = [false, false];
  /** Last analogue position sent per player and axis (0 = centred). */
  private analogPrev: Array<{ x: number; y: number }> = [{ x: 0, y: 0 }, { x: 0, y: 0 }];

  /** Send an analogue axis to the machine when it has moved enough. */
  private sendAnalog(p: number, axis: 'x' | 'y', value: number): void {
    const prev = this.analogPrev[p];
    if (Math.abs(value - prev[axis]) < ANALOG_STEP && !(value === 0 && prev[axis] !== 0)) return;
    prev[axis] = value;
    machine?.services.input.joystick?.analog?.(axis, value, p);
    const [neg, pos] = axis === 'x' ? ['left', 'right'] : ['up', 'down'];
    setDpadHighlight(p, neg, value <= -GAMEPAD_DEADZONE);
    setDpadHighlight(p, pos, value >= GAMEPAD_DEADZONE);
  }

  /** Centre any analogue axis left deflected (blur, joystick type 'none'). */
  private centreAnalog(p: number): void {
    for (const axis of ['x', 'y'] as const) {
      if (this.analogPrev[p][axis] !== 0) this.sendAnalog(p, axis, 0);
    }
  }

  // Configuration state
  private configPending: Partial<GamepadConfig> = {};
  private configStartTime = 0;
  private configCandidate: GamepadBinding | null = null;

  // ── Keyboard handling ─────────────────────────────────────────────────

  private handleJoyKey(e: KeyboardEvent, pressed: boolean): boolean {
    // A persisted Spectrum joystick mapping must not consume keys after the
    // user switches to a machine with no joystick service (ZX80/ZX81, etc.).
    // In particular, Space belongs to those machines' keyboard matrices.
    if (!machine?.services.input.joystick) return false;
    const joySelectors = [joyP1, joyP2];
    const joyMapSelectors = [joyMapP1, joyMapP2];
    let handled = false;
    for (let p = 0; p < 2; p++) {
      const mapMode = joyMapSelectors[p]();
      const keyMap = KEY_MAP_FOR_MODE[mapMode];
      if (!keyMap || joySelectors[p]() === 'none') continue;
      const joyDir = keyMap[e.code];
      if (joyDir) {
        joyPressForType(joyDir, pressed, joySelectors[p](), p);
        setDpadHighlight(p, joyDir, pressed);
        handled = true;
      }
    }
    return handled;
  }

  onKeyDown = (e: KeyboardEvent): void => {
    // Let keystrokes reach focused text fields (library search, address box, …)
    // instead of forwarding them to the emulated keyboard.
    if (isEditableTarget(e)) return;
    if (isHostFunctionKey(e.code)) return;
    // Drop OS-generated auto-repeat keydowns. Each one would re-enter setKey()
    // and push pressCount / physicalShiftCount / cursorShiftCount past what
    // the single keyup can undo, leaving the key stuck pressed.
    if (e.repeat) { e.preventDefault(); return; }
    // Every machine maps host keys itself through its InputService — the shell
    // resolves joystick key-mappings first, then forwards unclaimed keys.
    const svc = machine?.services?.input;
    if (!svc) return;
    if (this.handleJoyKey(e, true)) { e.preventDefault(); return; }
    if (svc.keyDown(hostKeyEvent(e))) {
      e.preventDefault();
    }
  };

  onKeyUp = (e: KeyboardEvent): void => {
    if (isEditableTarget(e)) return;
    if (isHostFunctionKey(e.code)) return;
    const svc = machine?.services?.input;
    if (!svc) return;
    if (this.handleJoyKey(e, false)) { e.preventDefault(); return; }
    if (svc.keyUp(hostKeyEvent(e))) {
      e.preventDefault();
    }
  };

  /** Release all held keys when the window loses focus — otherwise the keyup
   *  event is delivered to whatever window the user tabbed to, leaving the
   *  emulated matrix bit (and any modifier reference counts) asserted. Each
   *  machine's InputService also zeroes its own joystick (MSX). */
  onBlur = (): void => {
    const svc = machine?.services?.input;
    if (!svc) return;
    svc.releaseAll();
    // Release any gamepad-driven joystick directions still tracked as held.
    // Zeroing prev state alone is not enough: the press was forwarded to the
    // Spectrum's joystick/keyboard, and only a matching release will clear
    // those bits — otherwise a button held at blur time becomes a stuck press.
    const joySelectors = [joyP1, joyP2];
    for (let p = 0; p < 2; p++) {
      const prev = this.gamepadPrevState[p];
      const mode = joySelectors[p]();
      for (const dir of BINDING_DIRS) {
        if (prev[dir]) {
          joyPressForType(dir, false, mode, p);
          setDpadHighlight(p, dir, false);
          prev[dir] = false;
        }
      }
      this.centreAnalog(p);
    }
  };

  // ── Gamepad configuration ─────────────────────────────────────────────

  private configReset(): void {
    this.configPending = {};
    this.configStartTime = 0;
    this.configCandidate = null;
    setConfiguringProgress(0);
  }

  private advanceConfig(): void {
    const p = configuringPlayer();
    const currentStep = configuringStep();
    const steps = configSteps();
    const idx = steps.indexOf(currentStep);

    this.configStartTime = 0;
    this.configCandidate = null;
    setConfiguringProgress(0);

    if (idx < steps.length - 1) {
      setConfiguringStep('');
      setTimeout(() => { setConfiguringStep(steps[idx + 1]); }, 250);
    } else {
      const finalConfig = this.configPending as GamepadConfig;
      saveGamepadConfig((p + 1) as 1 | 2, finalConfig);
      if (p === 0) {
        setJoyMapP1('gamepad');
      } else {
        setJoyMapP2('gamepad');
      }
      persistSetting(p === 0 ? 'joy-map-p1' : 'joy-map-p2', 'gamepad');
      setConfiguringPlayer(-1);
      setConfiguringStep('');
      this.configPending = {};
    }
  }

  // ── Gamepad polling ───────────────────────────────────────────────────

  private prevConfiguringPlayer = -1;

  pollGamepads(): void {
    if (!machine) return;
    const joySelectors = [joyP1, joyP2];
    const joyMapSelectors = [joyMapP1, joyMapP2];
    const gamepads = navigator.getGamepads();

    // Detect configuration exit (cancel OR completion via external state
    // change) and clear any partial state. Without this, configPending
    // retains the bindings from the last attempt and isBindingAlreadyUsed
    // rejects them on the next run, blocking the user from re-using a
    // button they previously bound.
    const cp = configuringPlayer();
    if (this.prevConfiguringPlayer >= 0 && cp < 0) this.configReset();
    this.prevConfiguringPlayer = cp;

    // Configuration mode
    if (cp >= 0 && configuringStep()) {
      const p = cp;
      // Read this player's own gamepad slot — no silent fallback to slot 0.
      // Configuring P2 with only one pad attached should be a no-op until
      // the user connects a second pad, not a re-binding of P1's device.
      const gp = gamepads[p] ?? null;
      if (!gp) return;

      const step = configuringStep();

      if (step === 'deadzone') {
        if (!this.configStartTime) this.configStartTime = Date.now();
        const elapsed = Date.now() - this.configStartTime;
        setConfiguringProgress(Math.min(1, elapsed / DEADZONE_DURATION));

        if (elapsed >= DEADZONE_DURATION) {
          this.configPending.deadzone = Array.from(gp.axes);
          this.advanceConfig();
        }
        return;
      }

      const neutralAxes = this.configPending.deadzone ?? [];
      const input = detectInput(gp, neutralAxes);

      if (input) {
        if (isBindingAlreadyUsed(input, this.configPending)) {
          this.configCandidate = null;
          this.configStartTime = 0;
          setConfiguringProgress(0);
          return;
        }

        if (this.configCandidate && bindingsEqual(input, this.configCandidate)) {
          const elapsed = Date.now() - this.configStartTime;
          setConfiguringProgress(Math.min(1, elapsed / BIND_HOLD_DURATION));

          if (elapsed >= BIND_HOLD_DURATION) {
            this.configPending[step as BindingStep] = input;
            this.advanceConfig();
          }
        } else {
          this.configCandidate = input;
          this.configStartTime = Date.now();
          setConfiguringProgress(0);
        }
      } else {
        if (this.configCandidate) {
          this.configCandidate = null;
          this.configStartTime = 0;
          setConfiguringProgress(0);
        }
      }

      return;
    }

    // Normal gamepad polling
    for (let p = 0; p < 2; p++) {
      const gp = gamepads[p] ?? null;

      if (gp && !this.gamepadDetected[p]) {
        this.gamepadDetected[p] = true;
      } else if (!gp && this.gamepadDetected[p]) {
        this.gamepadDetected[p] = false;
      }
      if (!gp) continue;

      const mapValue = joyMapSelectors[p]();
      if (mapValue !== 'gamepad') continue;

      const config = (p === 0 ? gamepadConfigP1 : gamepadConfigP2)();
      if (!config) continue;

      const prev = this.gamepadPrevState[p];
      const mode = joySelectors[p]();

      if (mode === 'none') {
        for (const dir of BINDING_DIRS) {
          if (prev[dir]) {
            joyPressForType(dir, false, mode, p);
            setDpadHighlight(p, dir, false);
            prev[dir] = false;
          }
        }
        this.centreAnalog(p);
        continue;
      }

      const dirs: Record<string, boolean> = {
        up: isBindingActive(gp, config.up, config.deadzone),
        down: isBindingActive(gp, config.down, config.deadzone),
        left: isBindingActive(gp, config.left, config.deadzone),
        right: isBindingActive(gp, config.right, config.deadzone),
        fire: isBindingActive(gp, config.fire, config.deadzone),
      };
      // The further fire buttons, where this pad has them bound.
      for (const dir of FIRE_DIRS) {
        const binding = config[dir];
        if (dir !== 'fire' && binding) dirs[dir] = isBindingActive(gp, binding, config.deadzone);
      }

      // A machine with analogue inputs takes a stick's axes proportionally;
      // those directions then stay out of the digital path (each axis has
      // one driver). Bindings that are not one analogue axis stay digital.
      const analog = machine.services.input.joystick?.analog !== undefined;
      const ax = analog ? analogAxisValue(gp, config.left, config.right, config.deadzone) : null;
      const ay = analog ? analogAxisValue(gp, config.up, config.down, config.deadzone) : null;
      if (ax !== null) { dirs.left = dirs.right = false; this.sendAnalog(p, 'x', ax); }
      if (ay !== null) { dirs.up = dirs.down = false; this.sendAnalog(p, 'y', ay); }

      for (const dir of BINDING_DIRS) {
        if (dir in dirs && dirs[dir] !== (prev[dir] ?? false)) {
          joyPressForType(dir, dirs[dir], mode, p);
          setDpadHighlight(p, dir, dirs[dir]);
          prev[dir] = dirs[dir];
        }
      }
    }
  }

  reset(): void {
    this.configReset();
  }
}
