/**
 * Where the caps of the three PET keyboards are and what they say, measured in
 * key pitches from photographs of each.
 *
 * The 2001's is a grid of small square keys in a black frame, with a second
 * frame for the number pad: no stagger, a RETURN two rows tall, and a coloured
 * plate on every cap. The 3032's and 4032's has the same keys (and the same
 * matrix) as full-size black caps in staggered rows, with SHIFT LOCK added. The
 * 8032's business keyboard is a typewriter's with digits along the top.
 *
 * On the first two SHIFT gives the graphics character drawn on the cap. The
 * business keyboard has none drawn.
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';
import type { CbmKeyDef, CbmKeyAction } from '@/machines/shared/ui/cbm-keyboard/layout.ts';
import { PETSCII_FRONTS, type FrontGraphic } from '@/machines/shared/ui/cbm-keyboard/petscii-fronts.tsx';

export type PetFaceName = 'small' | 'graphics' | 'business';
/** The 2001's plates: white signs and letters, cream digits, and the red and
 *  the blue ones. */
export type PetTone = 'letter' | 'sign' | 'digit' | 'red' | 'blue';

export interface PetKeyDef extends CbmKeyDef {
  readonly tone: PetTone;
  /** The graphics character SHIFT gives. */
  readonly graphic?: FrontGraphic;
}

export interface PetFace {
  readonly name: PetFaceName;
  readonly scene: { readonly width: number; readonly height: number };
  readonly keys: readonly PetKeyDef[];
  /** The frames the 2001's keys sit in. */
  readonly frames: readonly SceneBox[];
}

const U = 40;
const PAD = 18;

/** The cap of the 64 whose C= or SHIFT character each sign and digit has. The
 *  PET gives them all with SHIFT; which goes with which key is its character
 *  code plus 128. */
const SHARED: Readonly<Record<string, readonly [cap: string, side: 0 | 1]>> = {
  '!': ['k', 0], '"': ['i', 0], '#': ['t', 0], $: ['@', 0], '%': ['g', 0], '\'': ['m', 0], '&': ['+', 0],
  backslash: ['-', 0], '(': ['pound', 0], ')': ['pound', 1], 'arrow-left': ['*', 0],
  '@': ['*', 1], '[': ['+', 1], ']': ['-', 1], ':': ['@', 1],
  ',': ['d', 0], ';': ['f', 0], '?': ['b', 0], '<': ['c', 0], '>': ['v', 0],
  0: ['a', 0], 1: ['e', 0], 2: ['r', 0], 3: ['w', 0], 4: ['h', 0], 5: ['j', 0], 6: ['l', 0],
  7: ['y', 0], 8: ['u', 0], 9: ['o', 0],
  '.': ['s', 0], '-': ['z', 0], '=': ['x', 0], '+': ['q', 0], '*': ['n', 0], '/': ['p', 0],
};

export function petGraphic(name: string): FrontGraphic | undefined {
  if (/^[a-z]$/.test(name)) return PETSCII_FRONTS[name][1];
  const at = SHARED[name];
  return at && PETSCII_FRONTS[at[0]][at[1]];
}

/** What a cap says, where it is not its name in capitals. */
const MAIN: Readonly<Record<string, string>> = {
  backslash: '\\', 'arrow-left': '←', 'arrow-up': '↑', 0: 'Ø', space: 'SPACE', return: 'RETURN',
};

interface CapOptions {
  id?: string;
  main?: string;
  shift?: string;
  tone?: PetTone;
  action?: CbmKeyAction;
  word?: boolean;
  height?: number;
}

/** Lays out caps by column and row in key pitches. */
function deck(graphics: boolean) {
  const keys: PetKeyDef[] = [];
  function put(x: number, row: number, w: number, name: string, o: CapOptions = {}): number {
    const action = o.action ?? 'key';
    const tone = o.tone ?? (/^[a-z:]$/.test(name) ? 'letter' : /^(pad)?[\d-]?[\d.]$/.test(name) ? 'digit' : 'sign');
    keys.push({
      id: o.id ?? name,
      name: action === 'shift-lock' ? undefined : name,
      main: o.main ?? MAIN[name] ?? name.toUpperCase(),
      shift: o.shift, action, word: o.word, tone,
      graphic: graphics ? petGraphic(name) : undefined,
      front: graphics && name === 'arrow-up' ? 'π' : undefined,
      box: { x: Math.round(PAD + x * U), y: PAD + row * U, width: Math.round(w * U), height: (o.height ?? 1) * U },
    });
    return x + w;
  }
  /** One-pitch caps from `x`. */
  function run(x: number, row: number, names: readonly string[]): number {
    return names.reduce((at, name) => put(at, row, 1, name), x);
  }
  return { keys, put, run };
}

const RVS: CapOptions = { main: 'RVS', shift: 'OFF', tone: 'blue', word: true };
const STOP: CapOptions = { main: 'STOP', shift: 'RUN', tone: 'blue', word: true };
const HOME: CapOptions = { main: 'HOME', shift: 'CLR', tone: 'red', word: true };
const DEL: CapOptions = { main: 'DEL', shift: 'INST', tone: 'red', word: true };
const UP_DOWN: CapOptions = { main: '⇩', shift: '⇧', tone: 'blue' };
const LEFT_RIGHT: CapOptions = { main: '⇒', shift: '⇐', tone: 'blue' };
const SHIFT: CapOptions = { main: 'SHIFT', tone: 'red', word: true, action: 'modifier' };
const LOCK: CapOptions = { id: 'shift-lock', main: 'LOCK', shift: 'SHIFT', word: true, action: 'shift-lock' };

/** The four columns at the right of both graphics keyboards. */
function numberPad({ put, run }: ReturnType<typeof deck>, x: number): void {
  let at = put(x, 0, 1, 'home', HOME);
  at = put(at, 0, 1, 'crsr-ud', UP_DOWN);
  at = put(at, 0, 1, 'crsr-lr', LEFT_RIGHT);
  put(at, 0, 1, 'del', DEL);
  ['789/', '456*', '123+', '0.-='].forEach((names, i) => run(x, i + 1, [...names]));
}

function smallKeys(): PetKeyDef[] {
  const d = deck(true);
  const { put, run } = d;
  run(0, 0, ['!', '"', '#', '$', '%', '\'', '&', 'backslash', '(', ')', 'arrow-left']);
  run(0, 1, [...'qwertyuiop', 'arrow-up']);
  run(0, 2, [...'asdfghjkl:']);
  put(10, 2, 1, 'return', { tone: 'red', word: true, height: 2 });
  run(0, 3, [...'zxcvbnm,;?']);
  let x = put(0, 4, 1, 'lshift', SHIFT);
  x = put(x, 4, 1, 'rvs', RVS);
  x = run(x, 4, ['@', '[', ']']);
  x = put(x, 4, 2, 'space', { tone: 'red', word: true });
  x = run(x, 4, ['<', '>']);
  x = put(x, 4, 1, 'stop', STOP);
  put(x, 4, 1, 'rshift', SHIFT);
  numberPad(d, 12.25);
  return d.keys;
}

function graphicsKeys(): PetKeyDef[] {
  const d = deck(true);
  const { put, run } = d;
  run(0, 0, ['@', '!', '"', '#', '$', '%', '\'', '&', 'backslash', '(', ')', 'arrow-left', '[', ']']);
  put(0, 1, 1.5, 'rvs', RVS);
  run(1.5, 1, [...'qwertyuiop', 'arrow-up', '<', '>']);
  put(0.25, 2, 1.5, 'lshift', LOCK);
  let x = run(1.75, 2, [...'asdfghjkl:']);
  x = put(x, 2, 1, 'stop', STOP);
  put(x, 2, 1.5, 'return', { word: true });
  put(0.25, 3, 2, 'lshift', SHIFT);
  x = run(2.25, 3, [...'zxcvbnm,;?']);
  put(x, 3, 2, 'rshift', SHIFT);
  put(2.75, 4, 9, 'space', { main: '', word: true });
  numberPad(d, 15.3);
  return d.keys;
}

function businessKeys(): PetKeyDef[] {
  // The ESC and RVS keys stand a quarter key out to the left of the digits.
  const L = 0.25;
  const { keys, put } = deck(false);
  /** Caps that say one thing, or two: what SHIFT gives is above. */
  const signs = (x: number, row: number, pairs: readonly string[]): number =>
    pairs.reduce((at, pair) => put(at, row, 1, pair[0], pair[1] ? { shift: pair[1] } : {}), x);
  let x = put(L, 0, 1, 'arrow-left');
  x = signs(x, 0, ['1!', '2"', '3#', '4$', '5%', '6&', '7\'', '8(', '9)', '0', ':*', '-=']);
  x = put(x, 0, 1, 'arrow-up');
  x = put(x, 0, 1, 'crsr-lr', LEFT_RIGHT);
  put(x, 0, 1, 'stop', STOP);

  x = put(L, 1, 1.5, 'tab', { word: true });
  x = signs(x, 1, [...'qwertyuiop[']);
  x = put(x, 1, 1, 'backslash');
  x = put(x, 1, 1, 'crsr-ud', UP_DOWN);
  put(x, 1, 1, 'del', DEL);

  x = put(L - 0.25, 2, 1, 'esc', { word: true });
  x = put(x, 2, 1, 'lshift', LOCK);
  x = signs(x, 2, [...'asdfghjkl', ';+', '@', ']']);
  put(x, 2, 2, 'return', { word: true });

  x = put(L - 0.25, 3, 1, 'rvs', RVS);
  x = put(x, 3, 1.5, 'lshift', SHIFT);
  x = signs(x, 3, [...'zxcvbnm', ',<', '.>', '/?']);
  x = put(x, 3, 1.5, 'rshift', SHIFT);
  x = put(x, 3, 1, 'repeat', { word: true, action: 'modifier' });
  put(x, 3, 1, 'home', HOME);

  put(L + 2.5, 4, 9, 'space', { main: '', word: true });

  const pad = L + 16.6;
  ['789', '456', '123'].forEach((row, i) =>
    [...row].forEach((n, j) => put(pad + j, i, 1, `pad${n}`, { main: n })));
  put(pad, 3, 2, 'pad0', { main: 'Ø' });
  put(pad + 2, 3, 1, 'pad-dot', { main: '.', tone: 'digit' });
  return keys;
}

function face(name: PetFaceName, keys: readonly PetKeyDef[]): PetFace {
  const right = Math.max(...keys.map((k) => k.box.x + k.box.width));
  const frames: SceneBox[] = name !== 'small' ? [] : [[0, 11], [12.25, 4]].map(([x, w]) =>
    ({ x: PAD + x * U - 5, y: PAD - 5, width: w * U + 10, height: 5 * U + 10 }));
  return { name, scene: { width: right + PAD, height: 5 * U + 2 * PAD }, keys, frames };
}

export const PET_FACES: Readonly<Record<PetFaceName, PetFace>> = {
  small: face('small', smallKeys()),
  graphics: face('graphics', graphicsKeys()),
  business: face('business', businessKeys()),
};
