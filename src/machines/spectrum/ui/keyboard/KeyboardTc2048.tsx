/**
 * The Timex Computer 2048's and Timex 2068's on-screen keyboards.
 *
 * Hard keys on a case ruled into a cell per key, traced from the machines (see
 * tc2048-keyboard.ts): light grey keys on a black case for the TC2048, grey keys
 * on a silver case printed in black, under a black band of colour names, for the
 * TS2068 / TC2068. It drives the same matrix as every
 * Spectrum keyboard, and highlights from it, through `useKeyboard()`.
 */

import { For, Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { TimexPlate } from '@/machines/shared/ui/sinclair-lettering.tsx';
import { Block, useKeyboard, type KeyboardController } from './keyboard-common.tsx';
import {
  TC2048_ROWS,
  TS2068_ROWS,
  TC2048_SCENE,
  TIMEX_BAND,
  TIMEX_DECK,
  placeTc2048Rows,
  timexRules,
  type PlacedTc2048Key,
  type TimexKeyboardFace,
} from './tc2048-keyboard.ts';

// The cursor keys 5-8 print a solid block arrow on the case, not a glyph.
const ARROWS: Readonly<Record<string, { box: string; path: string }>> = {
  '←': { box: '0 0 20 10', path: 'M20 3.5H9V0L0 5l9 5V6.5h11z' },
  '→': { box: '0 0 20 10', path: 'M0 3.5h11V0l9 5-9 5V6.5H0z' },
  '↑': { box: '0 0 10 20', path: 'M3.5 20V9H0L5 0l5 9H6.5v11z' },
  '↓': { box: '0 0 10 20', path: 'M3.5 0v11H0l5 9 5-9H6.5V0z' },
};

function Tc2048Key(props: { placed: PlacedTc2048Key; kbd: KeyboardController }) {
  const d = () => props.placed.key;
  const cells = () => [...d().cells] as [number, number][];
  const kind = () => d().kind;
  return (
    <>
      <SceneElement box={props.placed.above} class="tck-above">
        {/* Every number key keeps its colour line, blank on 8 and 9, so the commands line up. */}
        <Show when={kind() === 'num'}>
          <span
            class="tck-colour"
            style={d().colour !== 'BLACK' && d().colourCss ? { color: d().colourCss } : undefined}
          >{d().colour ?? '\u00a0'}</span>
        </Show>
        <Show when={d().above}>
          <Show
            when={ARROWS[d().above ?? '']}
            fallback={<span class="tck-word">{d().above}</span>}
          >
            {(arrow) => (
              <svg
                class="tck-arrow"
                classList={{ 'tck-arrow--vertical': d().above === '↑' || d().above === '↓' }}
                viewBox={arrow().box}
                aria-hidden="true"
              >
                <path d={arrow().path} />
              </svg>
            )}
          </Show>
        </Show>
      </SceneElement>

      <SceneKey
        box={props.placed.cap}
        class={`tck-key tck-key--${kind()}${d().dark ? ' tck-key--dark' : ''}`}
        pressed={props.kbd.isDown(cells())}
        label={d().main.replace('\n', ' ')}
        onDown={() => props.kbd.onDown(cells(), d().latch)}
        onUp={() => props.kbd.onUp(cells(), d().latch)}
      >
        <Show when={kind() === 'num' || kind() === 'letter'}>
          <span class="tck-main">{d().main === '0' ? 'Ø' : d().main}</span>
          <Show when={d().block}>{(n) => <Block n={n()} class="tck-block" />}</Show>
          <Show when={d().keyword}><span class="tck-keyword">{d().keyword}</span></Show>
          <Show when={d().strip}><span class="tck-strip">{d().strip}</span></Show>
        </Show>
        <Show when={kind() === 'special'}>
          <span class="tck-label">
            <For each={d().main.split('\n')}>{(line) => <span>{line}</span>}</For>
          </span>
        </Show>
      </SceneKey>

      <SceneElement box={props.placed.below} class="tck-below">
        <Show when={d().below}><span class="tck-word">{d().below}</span></Show>
      </SceneElement>
    </>
  );
}

/** The plate behind the keys and the lines ruled on it. */
function Plate(props: { placed: readonly PlacedTc2048Key[] }) {
  const { x, y, width, height } = TIMEX_DECK;
  const rules = timexRules(props.placed);
  const path = [
    ...rules.across.map((line) => `M${x} ${line}H${x + width}`),
    ...rules.down.map((line) => `M${line.x} ${line.top}V${line.bottom}`),
  ].join('');
  return (
    <SceneElement box={TIMEX_DECK} class="tck-plate" ariaHidden>
      <svg viewBox={`${x} ${y} ${width} ${height}`}>
        <rect class="tck-plate__deck" x={x} y={y} width={width} height={height} rx="3" />
        <path class="tck-plate__band" d={`M${x} ${TIMEX_BAND}V${y + 3}Q${x} ${y} ${x + 3} ${y}H${x + width - 3}Q${x + width} ${y} ${x + width} ${y + 3}V${TIMEX_BAND}Z`} />
        <path class="tck-plate__rules" d={path} />
        <path class="tck-plate__ticks" d={rules.down.filter((line) => line.bottom === TIMEX_BAND).map((line) => `M${line.x} ${line.top}V${line.bottom}`).join('')} />
        <rect class="tck-plate__edge" x={x} y={y} width={width} height={height} rx="3" />
      </svg>
    </SceneElement>
  );
}

/** "PERSONAL COLOR COMPUTER" under red, green and blue bars; the 2048 says PAL. */
function ColourSwatch(props: { pal: boolean }) {
  return (
    <SceneElement box={{ x: 14, y: 228, width: 124, height: 18 }} class="tck-swatch">
      <Show when={props.pal}><b>PAL</b></Show>
      <span>
        <i /><i /><i />
        <small>PERSONAL COLOR COMPUTER</small>
      </span>
    </SceneElement>
  );
}

function KeyboardTimex(props: { face: TimexKeyboardFace }) {
  const kbd = useKeyboard();
  const is2068 = props.face === 'ts2068';
  const keys = placeTc2048Rows(is2068 ? TS2068_ROWS : TC2048_ROWS);
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={TC2048_SCENE.width}
        height={TC2048_SCENE.height}
        unit={TC2048_SCENE.unit}
        class={is2068 ? 'tck-bezel tck-bezel--2068' : 'tck-bezel'}
        surround={{
          top: 26,
          trim: (
            <SceneElement
              box={{ x: 12, y: 6, width: 187, height: is2068 ? 15.7 : 14.4 }}
            >
              <TimexPlate model={is2068 ? '2068' : '2048'} />
            </SceneElement>
          ),
        }}
        label={is2068 ? 'Timex 2068 keyboard' : 'Timex Computer 2048 keyboard'}
      >
        <Plate placed={keys} />
        <ColourSwatch pal={!is2068} />
        <For each={keys}>{(placed) => <Tc2048Key placed={placed} kbd={kbd} />}</For>
      </KeyboardScene>
    </Pane>
  );
}

export function KeyboardTc2048() { return <KeyboardTimex face="tc2048" />; }

/** The TS2068's and TC2068's keyboard. */
export function KeyboardTs2068() { return <KeyboardTimex face="ts2068" />; }
