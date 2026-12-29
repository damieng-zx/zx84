/**
 * The Atari 5200's controllers: an analogue stick, a 15-key pad and two pairs
 * of fire buttons each (Altirra Hardware Reference Manual, 13.3).
 *
 * The sticks are on POKEY's pot inputs, two to a controller, and the lower fire
 * button on GTIA's trigger input, one to a controller. The keypad and the upper
 * button share POKEY's keyboard lines between all the controllers: GTIA's
 * CONSOL output bits 0-1 choose whose are connected, and bit 2 powers the
 * sticks. There is no spring in the stick; it stays where it is put. Here it
 * follows the host's stick, which does centre.
 */

import type { HostKeyEvent } from '@/machines/machine.ts';
import { AnalogSticks } from '@/machines/shared/analog-stick.ts';
import { POT_OPEN } from './pokey.ts';

/** CONSOL output bits. */
const SELECT_MASK = 0x03;
const STICKS_ON = 0x04;

/** The controllers fitted: the host has two players. */
const FITTED = 2;

/** Pot counts with the stick centred, and the reach either way. The hardware
 *  counts 1-228 and a stick is only promised to cover 160 of that. */
const POT_CENTRE = 114;
const POT_REACH = 106;

/** Keypad keys by name, as the code on POKEY's keyboard lines (KBCODE bits 1-4). */
export const KEYPAD_5200 = {
  '1': 0xF, '2': 0xE, '3': 0xD, start: 0xC,
  '4': 0xB, '5': 0xA, '6': 0x9, pause: 0x8,
  '7': 0x7, '8': 0x6, '9': 0x5, reset: 0x4,
  '*': 0x3, '0': 0x2, '#': 0x1,
} as const;
export type Keypad5200Key = keyof typeof KEYPAD_5200;

/** Host keys for controller 1's keypad: F2-F4 are where the computers have
 *  START, SELECT and OPTION. */
const HOST_KEYS: Readonly<Record<string, Keypad5200Key>> = {
  Digit0: '0', Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4',
  Digit5: '5', Digit6: '6', Digit7: '7', Digit8: '8', Digit9: '9',
  Minus: '*', Equal: '#', F2: 'start', F3: 'pause', F4: 'reset',
};

/** The keypad key a host key stands for, or null. */
export function keypad5200Key(e: HostKeyEvent): Keypad5200Key | null {
  return HOST_KEYS[e.code] ?? null;
}

export class Controllers5200 {
  private readonly sticks = new AnalogSticks(FITTED);
  /** Keys held on each pad, most recent last. */
  private readonly keys: Keypad5200Key[][] = Array.from({ length: FITTED }, () => []);
  private readonly top = new Array<boolean>(FITTED).fill(false);
  /** CONSOL as last written. */
  private consol = 0;

  constructor(private readonly pots: Uint8Array) { this.updatePots(); }

  /** GTIA's CONSOL outputs changed. */
  select(consol: number): void {
    const sticksChanged = ((consol ^ this.consol) & STICKS_ON) !== 0;
    this.consol = consol;
    if (sticksChanged) this.updatePots();
  }

  /** The key code on POKEY's keyboard lines (0 for none), and the selected
   *  controller's upper fire button. */
  get key(): number {
    const held = this.keys[this.consol & SELECT_MASK];
    return held && held.length > 0 ? KEYPAD_5200[held[held.length - 1]] : 0;
  }
  get topButton(): boolean { return this.top[this.consol & SELECT_MASK] ?? false; }

  setKey(player: number, key: Keypad5200Key, down: boolean): void {
    const held = this.keys[player];
    if (!held) return;
    const at = held.indexOf(key);
    if (down && at < 0) held.push(key);
    else if (!down && at >= 0) held.splice(at, 1);
  }

  /** The keys held on a pad. */
  held(player: number): readonly Keypad5200Key[] { return [...(this.keys[player] ?? [])]; }

  setTopButton(player: number, down: boolean): void {
    if (player >= 0 && player < FITTED) this.top[player] = down;
  }

  /** A direction pressed or let go: full deflection. False for anything else. */
  press(dir: string, down: boolean, player: number): boolean {
    if (!this.sticks.press(dir, down, player)) return false;
    this.updatePots();
    return true;
  }

  analog(axis: 'x' | 'y', value: number, player: number): void {
    this.sticks.analog(axis, value, player);
    this.updatePots();
  }

  /** Let go of everything. */
  release(): void {
    this.sticks.reset();
    for (const held of this.keys) held.length = 0;
    this.top.fill(false);
    this.updatePots();
  }

  /** Without power, and where no controller is plugged in, nothing charges the
   *  pot inputs. Left and up are the low counts. */
  private updatePots(): void {
    this.pots.fill(POT_OPEN);
    if ((this.consol & STICKS_ON) === 0) return;
    for (let p = 0; p < FITTED; p++) {
      this.pots[p * 2] = POT_CENTRE + Math.round(this.sticks.x(p) * POT_REACH);
      this.pots[p * 2 + 1] = POT_CENTRE + Math.round(this.sticks.y(p) * POT_REACH);
    }
  }
}
