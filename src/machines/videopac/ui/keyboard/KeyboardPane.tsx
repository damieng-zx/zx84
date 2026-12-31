/**
 * The Videopac's on-screen keyboard: a flat printed sheet, in the case of the
 * G7000 or the Odyssey². The G7400's is in `PlusKeyboard.tsx`.
 *
 * There is no shift. Each key presses its cell of the matrix, except RESET,
 * which is wired to the CPU's reset pin. YES and NO are the console's Y and N;
 * the letters Y and N are wired to the same two cells.
 */

import './keyboard.css';
import { createSignal, For, Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { layoutStrokes, StrokeText } from '@/machines/shared/ui/stroke-lettering.tsx';
import { useLatchKeyboard } from '@/ui/keyboard/latch-keyboard.ts';
import { currentModel } from '@/state/machine-state.ts';
import { cellOfChar, type VideopacKeyboard } from '@/machines/videopac/keyboard.ts';
import { activeVideopac } from '@/machines/videopac/ui/active.ts';
import { PlusKeyboard } from './PlusKeyboard.tsx';
import { CASE_TOP, G7000Branding, OdysseyBranding } from './case-branding.tsx';
import { ROUND } from './lettering.ts';
import {
  BARS_WIDTH, BARS_Y, FRAMES, placeVideopacKeys, SHEET, spaceBars, VIDEOPAC_SCENE, type PlacedVideopacKey,
} from './scene-geometry.ts';

const KEYS = placeVideopacKeys();

/** The white lines round the groups and the bars beside SPACE. */
function SheetPrint() {
  const { width, height } = VIDEOPAC_SCENE;
  const bars = spaceBars();
  const outer = width / 2 - 77;
  return (
    <svg class="videopac-lines" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <For each={FRAMES}>
        {({ box }) => <rect x={box.x} y={box.y} width={box.width} height={box.height} rx="5" fill="none" stroke="#e9ebe8" stroke-width="2" />}
      </For>
      <g fill="#e4e6e3">
        <For each={bars}>
          {({ x, width: w }) => {
            const shown = Math.min(w, BARS_WIDTH - x);
            return (
              <>
                <rect x={outer - x - shown} y={BARS_Y[0]} width={shown} height={BARS_Y[1]} />
                <rect x={width - outer + x} y={BARS_Y[0]} width={shown} height={BARS_Y[1]} />
              </>
            );
          }}
        </For>
      </g>
    </svg>
  );
}

/** A key's legend, centred: one large character or a small word. */
function Legend(props: { text: string; width: number; height: number }) {
  const word = props.text.length > 1;
  const scale = word ? 0.062 : 0.122;
  const tracking = word ? 28 : 0;
  const line = layoutStrokes(props.text, ROUND, tracking);
  return (
    <svg viewBox={`0 0 ${props.width} ${props.height}`} aria-hidden="true">
      <StrokeText
        text={props.text} alphabet={ROUND} scale={scale} weight={word ? 13 : 11.5} tracking={tracking} level={[0, 100]}
        x={(props.width - line.width * scale) / 2} y={props.height / 2 - 50 * scale}
      />
    </svg>
  );
}

function Triangle() {
  return (
    <svg class="videopac-key__triangle" viewBox="0 0 24 22" aria-hidden="true">
      <path d="M12 3L21.5 19.5H2.5Z" fill="none" stroke="currentColor" stroke-width="2" />
    </svg>
  );
}

function Key(props: { placed: PlacedVideopacKey; pressed: boolean; onDown(): void; onUp(): void }) {
  const { key, box } = props.placed;
  return (
    <SceneKey
      box={box}
      class={`videopac-key videopac-key--${key.style}`}
      pressed={props.pressed}
      label={key.label}
      onDown={() => props.onDown()}
      onUp={() => props.onUp()}
    >
      <span class="videopac-key__face">
        <Show when={key.char !== ''} fallback={<Triangle />}>
          <Legend text={key.legend} width={box.width - 3} height={box.height - 3} />
        </Show>
      </span>
    </SceneKey>
  );
}

function FlatKeyboard() {
  const matrix = useLatchKeyboard<VideopacKeyboard>({
    keyboard: () => activeVideopac()?.keyboard ?? null,
    rows: kb => kb.rows,
    setKey: (kb, row, bit, down) => kb.setKey(row, bit, down),
    rowCount: 6,
  });
  const [resetHeld, setResetHeld] = createSignal(false);
  const odyssey = () => currentModel() === 'odyssey2';
  return (
    <KeyboardScene
      width={VIDEOPAC_SCENE.width}
      height={VIDEOPAC_SCENE.height}
      class="videopac-keyboard"
      classList={{ 'videopac-keyboard--odyssey2': odyssey() }}
      surround={{
        top: CASE_TOP,
        trim: <Show when={odyssey()} fallback={<G7000Branding />}><OdysseyBranding /></Show>,
      }}
      label={odyssey() ? 'Magnavox Odyssey² keyboard' : 'Philips Videopac G7000 keyboard'}
    >
      <SceneElement
        box={{ x: SHEET.x - 7, y: SHEET.y - 7, width: SHEET.width + 14, height: SHEET.height + 14 }}
        class="videopac-well"
      />
      <SceneElement box={SHEET} class="videopac-sheet" />
      <SceneElement box={{ x: 0, y: 0, ...VIDEOPAC_SCENE }}><SheetPrint /></SceneElement>
      <For each={FRAMES}>
        {({ box, names }) => (
          <For each={names}>
            {({ text, x, red }) => (
              <SceneElement box={{ x: x - 35, y: box.y - 5, width: 70, height: 10 }} class="videopac-name">
                <span classList={{ 'videopac-name__red': !!red }}>{text}</span>
              </SceneElement>
            )}
          </For>
        )}
      </For>
      <For each={KEYS}>
        {(placed) => {
          const cell = cellOfChar(placed.key.char);
          return cell
            ? (
              <Key
                placed={placed} pressed={matrix.isDown([cell])}
                onDown={() => matrix.onDown([cell])} onUp={() => matrix.onUp([cell])}
              />
            )
            : (
              <Key
                placed={placed} pressed={resetHeld()}
                onDown={() => { setResetHeld(true); activeVideopac()?.pressResetKey(); }}
                onUp={() => setResetHeld(false)}
              />
            );
        }}
      </For>
    </KeyboardScene>
  );
}

export function KeyboardPane() {
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <Show when={currentModel() === 'g7400'} fallback={<FlatKeyboard />}><PlusKeyboard /></Show>
    </Pane>
  );
}
