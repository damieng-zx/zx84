import { For, Show, onCleanup } from 'solid-js';
import { machine } from '@/shell/context.ts';
import { KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { Pane } from '@/ui/components/Pane.tsx';
import { useLatchKeyboard } from '@/ui/keyboard/latch-keyboard.ts';
import { samCaps, type SamCap } from './layout.ts';
import './keyboard.css';

export function KeyboardPane() {
  const keyboard = () => machine?.services.input.keyMatrix ?? null;
  const keys = useLatchKeyboard({
    keyboard, rowCount: 9, rows: kb => kb.rows,
    setKey: (kb, row, bit, down) => kb.setKey(row, bit, down),
  });

  // Keep quick taps down long enough for the ROM to scan them. Longer
  // presses follow the pointer and repeat at the ROM's normal rate.
  const held = new Map<SamCap, { start: number; timer?: number }>();
  function release(cap: SamCap) {
    const press = held.get(cap);
    if (!press) return;
    clearTimeout(press.timer);
    held.delete(cap);
    keys.onUp(cap.cells);
  }
  function down(cap: SamCap) {
    if (cap.key === 'Shift' || cap.key === 'Symbol' || cap.key === 'Control') {
      keys.onDown(cap.cells, 'oneshot');
      return;
    }
    release(cap);
    held.set(cap, { start: performance.now() });
    keys.onDown(cap.cells);
  }
  function up(cap: SamCap) {
    const press = held.get(cap);
    if (!press) return;
    const remaining = 60 - (performance.now() - press.start);
    if (remaining > 0) press.timer = window.setTimeout(() => release(cap), remaining);
    else release(cap);
  }
  function clear() {
    for (const cap of held.keys()) release(cap);
    keys.releaseAll();
  }
  window.addEventListener('blur', clear);
  onCleanup(() => {
    window.removeEventListener('blur', clear);
    clear();
  });

  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene class="sam-board" width={860} height={314} fill label="SAM Coupé keyboard">
        <SceneElement class="sam-well" box={{ x: 39, y: 39, width: 782, height: 234 }} />
        <SceneElement class="sam-mgt" box={{ x: 744, y: 12, width: 70, height: 26 }} />
        <SceneElement class="sam-badge" box={{ x: 46, y: 275, width: 140, height: 34 }} />
        <For each={samCaps()}>{cap =>
          <SceneKey
            box={cap.box}
            class={`sam-key sam-key--${cap.style}`}
            label={cap.key === ' ' ? 'Space' : cap.key.startsWith('Arrow') ? cap.key : cap.label}
            pressed={keys.isDown(cap.cells)}
            hitClip={cap.style === 'return' ? 'polygon(44% 0,100% 0,100% 100%,0 100%,0 51%,44% 51%)' : undefined}
            onDown={() => down(cap)} onUp={() => up(cap)}
          >
            <Show when={cap.upper}><span class="sam-upper">{cap.upper}</span></Show>
            <span class="sam-main">{cap.label}</span>
          </SceneKey>
        }</For>
      </KeyboardScene>
    </Pane>
  );
}
