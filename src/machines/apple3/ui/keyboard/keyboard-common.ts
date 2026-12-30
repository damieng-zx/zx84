/**
 * Apple III on-screen keyboard interaction and live highlighting.
 *
 * SHIFT, CONTROL and the Apple keys stay down for the next key, so one pointer
 * can type a chord; ALPHA LOCK latches as the real key does.
 */

import { createSignal, onCleanup, onMount } from 'solid-js';
import { activeApple3 } from '../active.ts';
import type { Apple3KeyDef } from './layout.ts';

const ONE_SHOT = new Set(['ShiftLeft', 'ShiftRight', 'ControlLeft', 'AltLeft', 'AltRight']);

export function useApple3Keyboard(keys: () => readonly Apple3KeyDef[]) {
  const [lit, setLit] = createSignal<ReadonlySet<string>>(new Set());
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

  const isLit = (key: Apple3KeyDef): boolean => {
    const kb = keyboard();
    if (!kb) return false;
    if (key.code === 'CapsLock') return kb.alphaLock;
    return kb.isHeld(key.code) || (key.host?.some((code) => kb.isHeld(code)) ?? false);
  };

  // Follow the machine's own keyboard, so keys pressed on the host light too.
  onMount(() => {
    let raf = 0;
    const tick = () => {
      const next = new Set(keys().filter(isLit).map((key) => key.code));
      const current = lit();
      if (next.size !== current.size || [...next].some((code) => !current.has(code))) setLit(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    onCleanup(() => {
      cancelAnimationFrame(raf);
      releaseLatched();
    });
  });

  return { isDown: (key: Apple3KeyDef) => lit().has(key.code), onDown, onUp };
}
