/** The G7400's on-screen keyboard. SHIFT and CNTL stay down until the next key. */

import { createSignal, For, Match, Show, Switch, type JSX } from 'solid-js';
import { KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { useLatchKeyboard } from '@/ui/keyboard/latch-keyboard.ts';
import { cellOfChar, type VideopacKeyboard } from '@/machines/videopac/keyboard.ts';
import { activeVideopac } from '@/machines/videopac/ui/active.ts';
import { PLUS_CASE_TOP, PlusBranding } from './plus-branding.tsx';
import { placePlusKeys, PLUS_SCENE, PLUS_SHEET, SHIFTED_RISE, type PlacedPlusKey } from './plus-geometry.ts';

const KEYS = placePlusKeys();
const middle = ({ box }: PlacedPlusKey): readonly [x: number, y: number] => [box.x + box.width / 2, box.y + box.height / 2];

/** The arithmetic signs, about their middle. */
const SIGNS: Readonly<Record<string, string>> = {
  '+': 'M-5.5 0H5.5M0 -5.5V5.5',
  '−': 'M-5.5 0H5.5',
  '×': 'M-3.9 -3.9L3.9 3.9M3.9 -3.9L-3.9 3.9',
  '÷': 'M-5.6 0H5.6M-1.2 -4.1H1.2M-1.2 4.1H1.2',
  '=': 'M-5.4 -2.2H5.4M-5.4 2.2H5.4',
};
const ARROWS: Readonly<Record<string, string>> = {
  '↑': 'M0 4.6V-4M-5 0.6L0 -4L5 0.6',
  '↓': 'M0 -4.6V4M-5 -0.6L0 4L5 -0.6',
  '←': 'M4.8 0H-4.4M0.4 -4.4L-4.4 0L0.4 4.4',
  '→': 'M-4.8 0H4.4M-0.4 -4.4L4.4 0L-0.4 4.4',
  '↖': 'M4 4.4L-3.2 -3.4M-3.4 3V-3.6H3.4',
  '—': 'M-6 0H6',
};

function Glyph(props: { text: string; x: number; y: number; size: number; bold?: boolean; width?: number }) {
  return (
    <text
      x={props.x} y={props.y + props.size * 0.358} font-size={`${props.size}`} text-anchor="middle"
      font-weight={props.bold ? '700' : '400'}
      {...(props.width ? { textLength: String(props.width), lengthAdjust: 'spacingAndGlyphs' as const } : {})}
    >{props.text}</text>
  );
}

function Legend(props: { placed: PlacedPlusKey }): JSX.Element {
  const { key, box, small } = props.placed;
  return (
    <svg viewBox={`${-box.width / 2} ${-box.height / 2} ${box.width} ${box.height}`} aria-hidden="true">
      <Switch fallback={<Glyph text={key.legend} x={0} y={0} size={16.6} bold />}>
        <Match when={key.word}><Glyph text={key.legend} x={0} y={0} size={8.6} width={key.word} /></Match>
        <Match when={small}>
          <Glyph text={key.shifted ?? ''} x={-7} y={key.shifted === '^' || key.shifted === '*' ? -1 : -2.6} size={9} />
          <Glyph text={key.legend} x={8} y={key.legend === '¨' ? 5.4 : 2.6} size={9} />
        </Match>
        <Match when={SIGNS[key.legend]}>{d => <path d={d()} fill="none" stroke="currentColor" stroke-width="2.4" />}</Match>
      </Switch>
    </svg>
  );
}

/** The shifted characters, printed on the sheet over the keys. */
function ShiftedPrint() {
  return (
    <svg class="videopac-lines videopac-plus-print" viewBox={`0 0 ${PLUS_SCENE.width} ${PLUS_SCENE.height}`} aria-hidden="true">
      <For each={KEYS.filter(k => !k.small && k.key.shifted !== undefined)}>
        {(placed) => {
          const [x, y] = middle(placed);
          const text = placed.key.shifted ?? '';
          return (
            <Show when={ARROWS[text]} fallback={<Glyph text={text} x={x + 1.5} y={y - SHIFTED_RISE} size={10} bold />}>
              {d => <path d={d()} transform={`translate(${x + 1} ${y - SHIFTED_RISE})`} fill="none" stroke="currentColor" stroke-width="1.5" />}
            </Show>
          );
        }}
      </For>
    </svg>
  );
}

export function PlusKeyboard() {
  const matrix = useLatchKeyboard<VideopacKeyboard>({
    keyboard: () => activeVideopac()?.keyboard ?? null,
    rows: kb => kb.rows,
    setKey: (kb, row, bit, down) => kb.setKey(row, bit, down),
  });
  const [resetHeld, setResetHeld] = createSignal(false);
  return (
    <KeyboardScene
      width={PLUS_SCENE.width}
      height={PLUS_SCENE.height}
      class="videopac-keyboard videopac-keyboard--plus"
      surround={{ top: PLUS_CASE_TOP, trim: <PlusBranding /> }}
      label="Philips Videopac+ G7400 keyboard"
    >
      <SceneElement box={PLUS_SHEET} class="videopac-sheet videopac-sheet--plus" />
      <SceneElement box={{ x: 0, y: 0, ...PLUS_SCENE }}><ShiftedPrint /></SceneElement>
      <For each={[PLUS_SHEET.x, PLUS_SHEET.x + PLUS_SHEET.width - 27]}>
        {x => <SceneElement box={{ x, y: PLUS_SHEET.y, width: 27, height: 17 }} class="videopac-plus-catch" />}
      </For>
      <For each={KEYS}>
        {(placed) => {
          const { key, box } = placed;
          const cell = cellOfChar(key.char, true);
          return (
            <SceneKey
              box={box}
              class={`videopac-plus-key${cell ? '' : ' videopac-plus-key--reset'}`}
              pressed={cell ? matrix.isDown([cell]) : resetHeld()}
              label={key.label}
              onDown={() => {
                if (cell) return matrix.onDown([cell], key.latch);
                setResetHeld(true);
                activeVideopac()?.pressResetKey();
              }}
              onUp={() => (cell ? matrix.onUp([cell], key.latch) : setResetHeld(false))}
            >
              <Legend placed={placed} />
            </SceneKey>
          );
        }}
      </For>
    </KeyboardScene>
  );
}
