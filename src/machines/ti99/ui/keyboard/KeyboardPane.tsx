/**
 * The TI-99/4A's keyboard: a brushed-steel case, the black panel let into it, the
 * strip of FCTN names, and the keys. SHIFT, CTRL and FCTN stay down when clicked,
 * until the next key or another click, and ALPHA LOCK until it is clicked again.
 */

import './keyboard.css';
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey, type SceneBox } from '@/ui/components/KeyboardScene.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import type { Ti99Keyboard } from '../../ti99-keyboard.ts';
import { activeTi99 } from '../active.ts';
import { TI99_COLUMNS, TI99_KEYS, TI99_ROWS, type Ti99Key } from './layout.ts';
import {
  COMPUTER_BOX, ComputerWord, MachineName, MAKER_BOX, MakerName, NAME_BOX, OverlayStrip, TEXAS_BOX, TexasMark,
} from './Ti99Badges.tsx';

/** Design units: one key pitch, and the cap inside it. */
const PITCH = 40;
const CAP = 38;
/** The steel at each side, and the black panel round the keys. */
const STEEL = 12;
const KEYS_X = STEEL + 9;
const PANEL_Y = 42;
const STRIP: SceneBox = { x: KEYS_X - 2, y: PANEL_Y + 8, width: 470, height: 23 };
const KEYS_Y = STRIP.y + STRIP.height + 5;
const KEYS_WIDTH = TI99_COLUMNS * PITCH - (PITCH - CAP);
const KEYS_HEIGHT = TI99_ROWS * PITCH - (PITCH - CAP);
const PANEL: SceneBox = {
  x: STEEL, y: PANEL_Y, width: KEYS_X - STEEL + KEYS_WIDTH + 9, height: KEYS_Y - PANEL_Y + KEYS_HEIGHT + 12,
};
const WIDTH = PANEL.x + PANEL.width + STEEL;
const HEIGHT = PANEL.y + PANEL.height + STEEL;

const capBox = (key: Ti99Key): SceneBox => ({
  x: KEYS_X + key.x * PITCH, y: KEYS_Y + key.row * PITCH, width: key.span * PITCH - (PITCH - CAP), height: CAP,
});

/** Arrows for the cap fronts, 12 by 6. */
const ARROWS: Readonly<Record<string, string>> = {
  left: 'M0 3L5 .4V2.2H12V3.8H5V5.6Z', right: 'M12 3L7 .4V2.2H0V3.8H7V5.6Z',
  up: 'M6 0L9.6 3.4H7.2V6H4.8V3.4H2.4Z', down: 'M6 6L9.6 2.6H7.2V0H4.8V2.6H2.4Z',
};

const isLit = (kb: Ti99Keyboard, key: Ti99Key): boolean =>
  (key.cell ? kb.isDown(key.cell[0], key.cell[1]) : kb.alphaLock);

function useTi99Keyboard() {
  const [lit, setLit] = createSignal<ReadonlySet<string>>(new Set());
  const keyboard = () => activeTi99()?.keyboard ?? null;
  /** Modifiers clicked down, by their row in column 0. */
  const latched = new Set<number>();
  /** Keys under the pointer. */
  const held = new Map<string, Ti99Key>();

  const unlatch = (kb: Ti99Keyboard): void => {
    for (const row of latched) kb.setCell(0, row, false);
    latched.clear();
  };
  const onDown = (key: Ti99Key): void => {
    const kb = keyboard();
    if (!kb) return;
    if (!key.cell) { kb.alphaLock = !kb.alphaLock; return; }
    const [column, row] = key.cell;
    if (key.latch) {
      const on = !latched.has(row);
      if (on) latched.add(row);
      else latched.delete(row);
      kb.setCell(column, row, on);
      return;
    }
    held.set(key.id, key);
    kb.setCell(column, row, true);
  };
  const onUp = (key: Ti99Key): void => {
    const kb = keyboard();
    if (!held.delete(key.id) || !kb || !key.cell) return;
    kb.setCell(key.cell[0], key.cell[1], false);
    unlatch(kb);
  };

  onMount(() => {
    let raf = 0;
    const tick = () => {
      const kb = keyboard();
      const before = lit();
      const now = kb ? TI99_KEYS.filter((key) => isLit(kb, key)) : [];
      if (now.length !== before.size || now.some((key) => !before.has(key.id))) setLit(new Set(now.map((key) => key.id)));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    onCleanup(() => {
      cancelAnimationFrame(raf);
      const kb = keyboard();
      if (!kb) return;
      for (const { cell } of held.values()) if (cell) kb.setCell(cell[0], cell[1], false);
      unlatch(kb);
    });
  });

  return { isDown: (key: Ti99Key) => lit().has(key.id), onDown, onUp };
}

function Front(props: { legend: string }) {
  return (
    <span class="ti99-key__front">
      <Show when={ARROWS[props.legend]} fallback={props.legend}>
        {(d) => <svg viewBox="0 0 12 6"><path d={d()} fill="currentColor" /></svg>}
      </Show>
    </span>
  );
}

export function KeyboardPane() {
  const keyboard = useTi99Keyboard();
  const kind = (key: Ti99Key) => (key.id === 'space' ? 'space' : key.main.length > 1 ? 'word' : 'char');
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene width={WIDTH} height={HEIGHT} fill class="ti99-keyboard" label="TI-99/4A keyboard">
        <SceneElement box={TEXAS_BOX} class="case-plate"><TexasMark /></SceneElement>
        <SceneElement box={MAKER_BOX} class="case-plate"><MakerName /></SceneElement>
        <SceneElement box={NAME_BOX} class="case-plate"><MachineName /></SceneElement>
        <SceneElement box={COMPUTER_BOX} class="case-plate"><ComputerWord /></SceneElement>
        <SceneElement box={PANEL} class="ti99-panel" />
        <SceneElement box={STRIP} class="case-plate ti99-strip"><OverlayStrip /></SceneElement>
        <CaseOpening boxes={openingsFor(TI99_KEYS.map(capBox))} />
        <For each={TI99_KEYS}>
          {(key) => (
            <SceneKey
              box={capBox(key)}
              sculpted={key.id === 'space' ? 'tall' : 'fronted'}
              class={`ti99-key ti99-key--${kind(key)}${key.shift ? ' ti99-key--shifted' : ''}`}
              pressed={keyboard.isDown(key)}
              label={key.main.replace('\n', ' ') || 'SPACE'}
              onDown={() => keyboard.onDown(key)}
              onUp={() => keyboard.onUp(key)}
            >
              <span class="ti99-key__legend">
                <Show when={key.shift}><span class="ti99-key__shift">{key.shift}</span></Show>
                <span class="ti99-key__main">{key.main}</span>
              </span>
              <Show when={key.front}>{(legend) => <Front legend={legend()} />}</Show>
              <Show when={key.dot}>{(colour) => <span class={`ti99-key__dot ti99-key__dot--${colour()}`} />}</Show>
            </SceneKey>
          )}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
