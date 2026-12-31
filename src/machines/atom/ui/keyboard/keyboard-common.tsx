/**
 * Acorn Atom on-screen keyboard interaction and live highlighting.
 *
 * Caps drive the same matrix cells as host keys. CTRL, SHIFT and REPT latch
 * (click to hold, click again to release), so one pointer can type a chord:
 * click SHIFT and then a cap for its shifted symbol. BREAK resets the machine
 * directly, and the cell is held long enough for the OS's keyboard scan.
 */

import { createSignal } from 'solid-js';
import { useKeyLights } from '@/ui/keyboard/key-lights.ts';
import { activeAtom } from '../active.ts';
import type { DeckDriver } from '@/ui/keyboard/AcornDeck.tsx';
import type { DeckKeyDef } from '@/ui/keyboard/deck-layout.ts';

export function useAtomKeyboard(keys: () => readonly DeckKeyDef[]): DeckDriver {
  const [breakLit, setBreakLit] = createSignal(false);
  const machine = () => activeAtom();

  // Latched modifiers, so a SHIFT/CTRL/REPT click survives more than one cap.
  let shiftLatched = false;
  let ctrlLatched = false;
  let reptLatched = false;

  const releaseLatch = () => {
    const kb = machine()?.keyboard;
    if (kb) {
      kb.shiftHeld = false;
      kb.ctrlHeld = false;
      kb.reptHeld = false;
    }
    shiftLatched = ctrlLatched = reptLatched = false;
  };

  const releaseCells = () => { machine()?.keyboard.releaseAll(); };

  const onDown = (key: DeckKeyDef) => {
    const m = machine();
    if (!m) return;
    m.cancelPaste();
    const kb = m.keyboard;
    switch (key.action) {
      case 'shift':
        shiftLatched = !shiftLatched;
        kb.shiftHeld = shiftLatched;
        return;
      case 'ctrl':
        ctrlLatched = !ctrlLatched;
        kb.ctrlHeld = ctrlLatched;
        return;
      case 'rept':
        reptLatched = !reptLatched;
        kb.reptHeld = reptLatched;
        return;
      case 'break':
        setBreakLit(true);
        shiftLatched = ctrlLatched = reptLatched = false;
        m.pressBreak();
        return;
      default:
        kb.setCell(key.row, key.col, true);
    }
  };

  const onUp = (key: DeckKeyDef) => {
    const m = machine();
    if (!m) return;
    const kb = m.keyboard;
    switch (key.action) {
      case 'shift':
      case 'ctrl':
      case 'rept':
        return;
      case 'break':
        setBreakLit(false);
        return;
      default:
        kb.setCell(key.row, key.col, false);
    }
  };

  const keyboard = () => {
    const kb = machine()?.keyboard;
    if (kb) {
      // Synchronise the latches after BREAK or a host modifier change.
      shiftLatched = kb.shiftHeld;
      ctrlLatched = kb.ctrlHeld;
      reptLatched = kb.reptHeld;
    }
    return kb;
  };
  const isDown = useKeyLights(keys, keyboard, (key, kb) => {
    switch (key.action) {
      case 'shift': return kb.shiftHeld;
      case 'ctrl': return kb.ctrlHeld;
      case 'rept': return kb.reptHeld;
      case 'break': return breakLit();
      default: return kb.isPressed(key.row, key.col);
    }
  }, () => {
    releaseLatch();
    releaseCells();
  });

  return { isDown, onDown, onUp };
}
