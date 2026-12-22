/**
 * ZX81 / ZX80 / Timex Sinclair 1500 on-screen keyboard.
 *
 * The TS1500 face is traced from the machine: a silver case, grey caps with a
 * white glyph at the top, the shifted symbol and a small black legend below it, a
 * wide SHIFT and SPACE, and solid arrows on the cursor keys. The TS1000 keeps the
 * ZX81's membrane keyboard.
 *
 * A staggered 4×10 grid of flat keycaps on a textured case (see `legends.ts`).
 * Each key prints the keyword above / FUNCTION word below on the case, and the
 * glyph + red shifted-function (top) + red SHIFT token (upper-right) + block
 * swatch on the cap — matching the real machine. The model chooses the face
 * (ZX81 black case / silver caps, ZX80 black case / blue caps). Both drive the
 * live `Zx8xKeyboard` matrix and highlight from it — see `useKeyboard()`.
 */

import { For, Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { currentModel } from '@/state/machine-state.ts';
import type { Zx8xModel } from '@/machines/zx8x/models.ts';
import { KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { SinclairWordmark, TimexPlate, type TimexModel } from '@/machines/shared/ui/sinclair-lettering.tsx';
import { StrokeText, type Alphabet } from '@/machines/shared/ui/stroke-lettering.tsx';
import { rowsForModel, type Graphic } from './legends.ts';
import { useKeyboard, type KeyboardController } from './keyboard-common.tsx';
import {
  placeZx8xRows,
  zx8xScene,
  type PlacedZx8xKey,
} from './scene-geometry.ts';

// Cursor keys 5–8 print a big fat outline arrow instead of a small glyph.
const ARROW_OUTLINE: Record<string, string> = { '←': '⇦', '↓': '⇩', '↑': '⇧', '→': '⇨' };

// Quadrant origins in the block's 4×4 cell grid: TL, TR, BL, BR.
const HALF = 4;
const QUAD_ORIGIN: [number, number][] = [[0, 0], [HALF, 0], [0, HALF], [HALF, HALF]];

/**
 * A 2×2 block-graphics swatch drawn as crisp SVG. Each quadrant is blank (0),
 * solid black (1) or a fine black/white checker (2 — the ZX81 "grey" stipple);
 * the checker tiles continuously across quadrants so adjacent halves line up.
 */
function Block(props: { g: Graphic }) {
  const rects = () => {
    const out: { x: number; y: number; w: number; h: number }[] = [];
    props.g.forEach((fill, qi) => {
      const [ox, oy] = QUAD_ORIGIN[qi];
      if (fill === 1) {
        out.push({ x: ox, y: oy, w: HALF, h: HALF });
      } else if (fill === 2) {
        for (let dx = 0; dx < HALF; dx++) {
          for (let dy = 0; dy < HALF; dy++) {
            const x = ox + dx, y = oy + dy;
            if ((x + y) % 2 === 0) out.push({ x, y, w: 1, h: 1 });
          }
        }
      }
    });
    return out;
  };
  return (
    <svg class="zxk-block" viewBox={`0 0 ${HALF * 2} ${HALF * 2}`} shape-rendering="crispEdges" aria-hidden="true">
      <For each={rects()}>{(r) => <rect x={r.x} y={r.y} width={r.w} height={r.h} />}</For>
    </svg>
  );
}

/** A small solid cursor arrow, as the TS1500 prints them (the arrow points up at 0°). */
const ARROW_TURN: Record<string, number> = { '↑': 0, '→': 90, '↓': 180, '←': 270 };
function Arrow(props: { dir: string }) {
  return (
    <svg
      class="zxk-arrow"
      viewBox="0 0 10 10"
      aria-hidden="true"
      style={{ transform: `rotate(${ARROW_TURN[props.dir] ?? 0}deg)` }}
    >
      <path d="M5 0 L10 5 H7 V10 H3 V5 H0 Z" />
    </svg>
  );
}

function KeyCell(props: { placed: PlacedZx8xKey; kbd: KeyboardController; zx80?: boolean; ts1500?: boolean }) {
  const k = props.placed.key;
  const pressed = () => props.kbd.isDown(k.pos);
  const arrow = () => (k.capFn ? ARROW_OUTLINE[k.capFn] : undefined);
  // The ZX81 prints the shifted function (EDIT, arrows…) on the cap; the ZX80
  // prints everything secondary above the key, so its number functions move up.
  const above = () => (props.zx80 ? (k.keyword ?? k.capFn) : k.keyword);
  return (
    <>
      {/* The TS1500's case is ruled into a panel round each key and its words. */}
      <Show when={props.ts1500}>
        <SceneElement box={props.placed.cell} class="zxk-cell" ariaHidden>{''}</SceneElement>
      </Show>
      {/* On the case above: keyword (both) plus the shifted function on the ZX80. */}
      <SceneElement
        box={props.placed.above}
        class={`zxk-above${above() === 'BREAK' ? ' zxk-above--break' : ''}${props.zx80 && k.capFn ? ' zxk-above--shifted' : ''}`}
      >
        <Show when={props.zx80 && arrow()} fallback={above() ?? ' '}>
          <Arrow dir={k.capFn!} />
        </Show>
      </SceneElement>
      <SceneKey
        box={props.placed.cap}
        class={[
          'zxk-key',
          k.latch ? 'zxk-key--mod' : '',
          k.main.includes('\n') || k.main.length > 1 ? 'zxk-key--label' : '',
          /^[0-9]$/.test(k.main) ? 'zxk-key--num' : '',
          k.graphic ? '' : 'zxk-key--plain',
          k.main === '.' ? 'zxk-key--dot' : '',
        ].filter(Boolean).join(' ')}
        pressed={pressed()}
        label={k.main.replace('\n', ' ')}
        onDown={() => props.kbd.onDown(k.pos, k.latch)}
        onUp={() => props.kbd.onUp(k.pos, k.latch)}
      >
        {/* Red shifted-function at the top of the cap. Cursor keys print a big
            fat outline arrow; everything else prints the word. */}
        <Show when={!props.zx80 && k.capFn}>
          <Show
            when={props.ts1500 && arrow()}
            fallback={<span class="zxk-capfn" classList={{ 'zxk-capfn--arrow': !!arrow() }}>{arrow() ?? k.capFn}</span>}
          >
            <Arrow dir={k.capFn!} />
          </Show>
        </Show>
        <span class="zxk-main">{k.main}</span>
        {/* Red shift tokens that are symbols (no letters) print larger than words. */}
        <Show when={k.shift}>
          <span class="zxk-shift" classList={{ 'zxk-shift--sym': !/[A-Za-z]/.test(k.shift!) }}>{k.shift}</span>
        </Show>
        <Show when={k.graphic}>{(g) => <Block g={g()} />}</Show>
      </SceneKey>
      {/* On the case below: white FUNCTION word (ZX81 letter keys). */}
      <SceneElement box={props.placed.below} class="zxk-below">{k.func ?? ' '}</SceneElement>
    </>
  );
}

const FACE_LABEL: Record<Zx8xModel, string> = {
  zx80: 'Sinclair ZX80 keyboard',
  zx81: 'Sinclair ZX81 keyboard',
  ts1000: 'Timex Sinclair 1000 keyboard',
  ts1500: 'Timex Sinclair 1500 keyboard',
};

/** The Timex machines carry a plate; Sinclair's own are printed on the case. */
const PLATE: Partial<Record<string, TimexModel>> = { ts1000: '1000', ts1500: '1500' };

/** The squared capitals of the ZX80's name, and the ZX81's. */
const FIGURES: Alphabet = {
  Z: { d: 'M0 0H30L3 17H30', width: 30 },
  X: { d: 'M0 0L26 17M26 0L0 17', width: 26 },
  8: { d: 'M7 0H21Q25 0 25 4Q25 8 21 8H7Q3 8 3 4Q3 0 7 0ZM6 8H22Q28 8 28 12.5Q28 17 22 17H6Q0 17 0 12.5Q0 8 6 8Z', width: 28 },
  0: { d: 'M7 0H21Q28 0 28 7V10Q28 17 21 17H7Q0 17 0 10V7Q0 0 7 0Z', width: 28 },
  1: { d: 'M0 0H6V17', width: 6 },
};

/** The model name under the wordmark: amber with a dark edge on the ZX80, and
 *  raised in the case's own plastic on the ZX81. */
function Zx8xFigures(props: { name: 'ZX80' | 'ZX81' }) {
  const line = (weight: number, colour?: string) => (
    <StrokeText text={props.name} alphabet={FIGURES} x={4} y={4} scale={1} weight={weight} tracking={7.5} colour={colour} />
  );
  return (
    <svg viewBox="0 0 146 25" role="img" aria-label={props.name}>
      <Show when={props.name === 'ZX80'} fallback={line(3.4)}>
        {line(7.4, '#2a2218')}
        {line(5, '#e7a02c')}
      </Show>
    </svg>
  );
}

export function KeyboardPane() {
  // The TS1000 is a ZX81 inside, with the ZX81's membrane keyboard; only the
  // TS1500 has keys of its own.
  const model = (): Zx8xModel => {
    const m = currentModel();
    return m === 'zx80' ? 'zx80' : m === 'ts1500' ? 'ts1500' : 'zx81';
  };
  const rows = () => rowsForModel(model());
  const scene = () => zx8xScene(model());
  const keys = () => placeZx8xRows(rows(), model());
  const kbd = useKeyboard();
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={scene().width}
        height={scene().height}
        unit={scene().unit}
        class="zxk-bezel"
        classList={{ 'zxk--zx81': model() === 'zx81', 'zxk--zx80': model() === 'zx80', 'zxk--ts1500': model() === 'ts1500' }}
        surround={{
          top: PLATE[currentModel()] ? 22 : 50,
          trim: (<>
            {/* The ZX80's membrane is a black sheet let into the white case. */}
            <Show when={model() === 'zx80'}>
              <SceneElement
                box={{ x: 7, y: 54, width: scene().width - 14, height: scene().height - 11 }}
                class="zx80-sheet"
              />
            </Show>
            <Show
              when={PLATE[currentModel()]}
              fallback={
                <SceneElement box={{ x: 18, y: 9, width: 300, height: 48 }} class={`zx8x-name zx8x-name--${model()}`}>
                  <SinclairWordmark moulded={model() === 'zx81'} />
                  <Zx8xFigures name={model() === 'zx80' ? 'ZX80' : 'ZX81'} />
                </SceneElement>
              }
            >
              {(plate) => (
                <SceneElement box={{ x: 14, y: 7, width: 167.2, height: 14 }}>
                  <TimexPlate model={plate()} />
                </SceneElement>
              )}
            </Show>
          </>),
        }}
        label={FACE_LABEL[currentModel() as Zx8xModel] ?? FACE_LABEL[model()]}
      >
        <For each={keys()}>
          {(placed) => <KeyCell placed={placed} kbd={kbd} zx80={model() === 'zx80'} ts1500={model() === 'ts1500'} />}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
