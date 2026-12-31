/**
 * Commodore on-screen keyboard interaction and live highlighting: the caps
 * drive the running machine's keyboard through `CbmOnScreenKeys`, and a
 * per-frame poll lights the caps for host keystrokes too. Each machine's own
 * `ui/` says how to reach its running machine (`active`).
 */

import { useKeyLights } from '@/ui/keyboard/key-lights.ts';
import type { CbmKeyboard } from '@/machines/shared/cbm/keyboard.ts';
import { CbmOnScreenKeys } from './pad.ts';
import type { CbmKeyDef } from './layout.ts';

export interface CbmKeyboardController {
  isDown(key: CbmKeyDef): boolean;
  onDown(key: CbmKeyDef): void;
  onUp(key: CbmKeyDef): void;
}

/** The running machine's keyboard, or null when another machine is running. */
export type ActiveCbmKeyboard = () => { readonly keyboard: CbmKeyboard } | null;

/** The on-screen keys of the machine that is running now (a model switch makes
 *  new ones), and the set of caps to show lit, polled once a frame. */
export function useCbmPad<K extends { readonly id: string }>(
  active: ActiveCbmKeyboard, keys: () => readonly K[], isLit: (key: K, pad: CbmOnScreenKeys) => boolean,
): { pad(): CbmOnScreenKeys | null; lit(key: K): boolean } {
  let pad: CbmOnScreenKeys | null = null;
  let padFor: unknown = null;

  const current = (): CbmOnScreenKeys | null => {
    const m = active();
    if (!m) return null;
    if (padFor !== m) {
      pad?.releaseAll();
      pad = new CbmOnScreenKeys(m.keyboard);
      padFor = m;
    }
    return pad;
  };

  const lit = useKeyLights(keys, current, isLit, () => pad?.releaseAll());
  return { pad: current, lit };
}

export function useCbmKeyboard(
  active: ActiveCbmKeyboard, keys: () => readonly CbmKeyDef[],
): CbmKeyboardController {
  const { pad, lit } = useCbmPad(active, keys, (key, p) => p.lit(key));
  return {
    isDown: lit,
    onDown: (key) => pad()?.press(key),
    onUp: (key) => pad()?.release(key),
  };
}
