/**
 * Apple III on-screen keyboard interaction and live highlighting.
 *
 * SHIFT, CONTROL and the Apple keys stay down for the next key, so one pointer
 * can type a chord; ALPHA LOCK latches as the real key does.
 */

import { useKeyLights } from '@/ui/keyboard/key-lights.ts';
import { activeApple3 } from '../active.ts';
import type { Apple3KeyDef } from './layout.ts';

const ONE_SHOT = new Set(['ShiftLeft', 'ShiftRight', 'ControlLeft', 'AltLeft', 'AltRight']);

export function useApple3Keyboard(keys: () => readonly Apple3KeyDef[]) {
  const latched = new Set<string>();
  const keyboard = () => activeApple3()?.keyboard;

  const releaseLatched = () => {
    for (const code of latched) keyboard()?.press(code, false);
    latched.clear();
  };

  const onDown = ({ code }: Apple3KeyDef) => {
    const kb = keyboard();
    if (!kb) return;
    if (code === 'reset') activeApple3()?.pressResetKey();
    else if (ONE_SHOT.has(code)) {
      if (latched.delete(code)) kb.press(code, false);
      else { latched.add(code); kb.press(code, true); }
    } else kb.press(code, true);
  };

  const onUp = ({ code }: Apple3KeyDef) => {
    if (ONE_SHOT.has(code) || code === 'CapsLock') return;
    if (code !== 'reset') keyboard()?.press(code, false);
    releaseLatched();
  };

  const isDown = useKeyLights(keys, keyboard, (key, kb) => {
    if (key.code === 'CapsLock') return kb.alphaLock;
    return kb.isHeld(key.code) || (key.host?.some((code) => kb.isHeld(code)) ?? false);
  }, releaseLatched);

  return { isDown, onDown, onUp };
}
