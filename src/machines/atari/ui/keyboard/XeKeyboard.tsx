/**
 * The Atari XE keyboard, drawn from photographs of a 65XE and a 130XE: pale
 * caps in a grey case, legends at the top left in small letters, and the
 * graphics character that CONTROL gives printed on the front of each letter.
 */

import { For, Show } from 'solid-js';
import {
  CaseOpening, KeyboardScene, SceneElement, SceneKey,
} from '@/ui/components/KeyboardScene.tsx';
import { levelBar } from '@/machines/shared/ui/stroke-lettering.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import { AtariCapitals, FUJI, THIN } from './AtariPlate.tsx';
import { useAtariKeyboard, type AtariKeyboardController } from './keyboard-common.tsx';
import {
  XE_BAND, XE_CONSOLE_KEYS, XE_CONSOLE_WELL, XE_KEYS, XE_LAMP, XE_NAMEPLATE, XE_SCENE, type PlacedXeKey,
} from './xe-geometry.ts';

export type XeName = '65XE' | '800XE' | '130XE';

/** What the XE prints on a cap where it is not what the XL does. */
const LEGENDS: Readonly<Record<string, readonly [upper: string, lower?: string]>> = {
  esc: ['Esc'], less: ['Clear', '<'], greater: ['Insert', '>'], backspace: ['Delete', 'Bk Sp'], break: ['Break'],
  tab: ['Set', 'Tab'], return: ['Return'], ctrl: ['Control'], caps: ['Caps'],
  'shift-left': ['Shift'], 'shift-right': ['Shift'],
  help: ['Help'], start: ['Start'], select: ['Select'], option: ['Option'], reset: ['Reset'],
};

/** The CONTROL graphics on the fronts, each in an 8 by 8 cell. */
const GRAPHICS: Readonly<Record<string, string>> = {
  a: 'M3 0H5V3H8V5H5V8H3Z', b: 'M6 0H8V8H6Z', c: 'M3 0H5V5H0V3H3Z', d: 'M3 0H5V8H3V5H0V3H3Z',
  e: 'M0 3H5V8H3V5H0Z', f: 'M6.4 0H8V1.6L1.6 8H0V6.4Z', g: 'M0 0H1.6L8 6.4V8H6.4L0 1.6Z', h: 'M8 0V8H0Z',
  i: 'M4 4H8V8H4Z', j: 'M0 0L8 8H0Z', k: 'M4 0H8V4H4Z', l: 'M0 0H4V4H0Z', m: 'M0 0H8V2H0Z', n: 'M0 6H8V8H0Z',
  o: 'M0 4H4V8H0Z', p: 'M2.6 .4H5.4V2.8H7.6V5.6H4.8V7H6V7.8H2V7H3.2V5.6H.4V2.8H2.6Z',
  q: 'M3 3H8V5H5V8H3Z', r: 'M0 3H8V5H0Z', s: 'M3 0H5V3H8V5H5V8H3V5H0V3H3Z',
  t: 'M4 1A3 3 0 1 1 4 7A3 3 0 1 1 4 1Z', u: 'M0 4H8V8H0Z', v: 'M0 0H2V8H0Z', w: 'M0 3H8V5H5V8H3V5H0Z',
  x: 'M3 0H5V3H8V5H0V3H3Z', y: 'M0 0H4V8H0Z', z: 'M3 0H5V3H8V5H3Z',
  comma: 'M4 7.4L.7 3.8C-.2 2 1 .8 2.2 .8C3.1 .8 3.7 1.3 4 2C4.3 1.3 4.9 .8 5.8 .8C7 .8 8.2 2 7.3 3.8Z',
  period: 'M4 .4L7.4 4L4 7.6L.6 4Z',
  semicolon: 'M4 .4L7.4 3.8C8 5.4 6.2 6.6 4.7 5.6L5.4 7.6H2.6L3.3 5.6C1.8 6.6 0 5.4 .6 3.8Z',
};

const ARROW_TURN: Readonly<Record<string, number>> = { '↑': 0, '→': 90, '↓': 180, '←': 270 };

/** The CONTROL function, reversed out of a dark lozenge: CLR, or a cursor arrow. */
function Boxed(props: { text: string }) {
  return (
    <Show when={props.text in ARROW_TURN} fallback={<span class="atarixe-key__box">Clr</span>}>
      <svg class="atarixe-key__arrow" viewBox="0 0 12 12" aria-hidden="true">
        <rect width="12" height="12" rx="2.6" fill="currentColor" />
        <path
          d="M6 1.8L10 6H7.8V9.8H4.2V6H2Z" transform={`rotate(${ARROW_TURN[props.text]} 6 6)`}
          fill="none" stroke="var(--cap)" stroke-width="1.1" stroke-linejoin="round"
        />
      </svg>
    </Show>
  );
}

function XeKey(props: { placed: PlacedXeKey; keyboard: AtariKeyboardController }) {
  const key = props.placed.key;
  const legend = LEGENDS[key.id] ?? (key.shift ? [key.shift, key.main] : [key.main]);
  const flat = props.placed.clip !== undefined;
  const letter = /^[a-z]$/.test(key.id);
  return (
    <SceneKey
      box={props.placed.box}
      sculpted={flat ? undefined : key.id === 'space' ? 'tall' : 'fronted'}
      hitClip={props.placed.clip}
      class={`atarixe-key atarixe-key--${key.id}${flat ? ' atarixe-key--console' : ''}${letter ? ' atarixe-key--letter' : ''}${LEGENDS[key.id] ? ' atarixe-key--word' : ''}`}
      pressed={props.keyboard.isDown(key.action)}
      label={key.id === 'space' ? 'SPACE' : key.id === 'inverse' ? 'Inverse video' : legend.join(' ')}
      onDown={() => props.keyboard.onDown(key.action)}
      onUp={() => props.keyboard.onUp(key.action)}
    >
      <span class="atarixe-key__upper">
        <Show when={key.aux}>{(aux) => <Boxed text={aux()} />}</Show>
        <Show when={key.id !== 'inverse'} fallback={
          <svg class="atarixe-key__inverse" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M1 1H11V11H1Z" fill="none" stroke="currentColor" stroke-width="1.4" />
            <path d="M11 1V11H1Z" fill="currentColor" />
          </svg>
        }>
          <span>{legend[0]}</span>
        </Show>
      </span>
      <Show when={legend[1]}><span class="atarixe-key__lower">{legend[1]}</span></Show>
      <Show when={GRAPHICS[key.id]}>
        {(d) => (
          <svg class="atarixe-key__graphic" viewBox="-2 -2 12 12" aria-hidden="true">
            <rect x="-1.3" y="-1.3" width="10.6" height="10.6" rx="1.6" fill="none" stroke="currentColor" stroke-width=".9" />
            <path d={d()} fill="currentColor" />
          </svg>
        )}
      </Show>
    </SceneKey>
  );
}

/** The slanted recess: the white Fuji and red ATARI at one end, and at the other
 *  the model, its figures light and its XE heavy. */
function Nameplate(props: { name: XeName }) {
  const figures = () => {
    const digits = [...props.name.slice(0, -2)];
    let x = 279 - digits.reduce((sum, c) => sum + THIN[c][1] * FIGURE, 0);
    return digits.map((c) => {
      const placed = { d: THIN[c][0], shape: THIN[c][2], x };
      x += THIN[c][1] * FIGURE;
      return placed;
    });
  };
  return (
    <svg viewBox="0 0 334 20" role="img" aria-label={`ATARI ${props.name}`}>
      <path d="M18.4 .4H333L316 19.6H.8Z" fill="rgba(0,0,0,.045)" />
      <path d="M.8 19.6L18.4 .4H333" fill="none" stroke="rgba(30,30,36,.6)" stroke-width=".8" />
      <path d="M333 .4L316 19.6H.8" fill="none" stroke="rgba(255,255,255,.5)" stroke-width=".8" />
      <path d={FUJI} fill="#fbfbfa" transform="translate(17.5 .4) scale(.86 .8)" />
      <g transform="translate(39.5 2) scale(1.256 1.333)"><AtariCapitals colour="#c93a35" /></g>
      <g fill="none" stroke="#fbfbfa">
        <For each={figures()}>
          {(figure) => (
            <g transform={`translate(${figure.x} 2) scale(${FIGURE} 1.333)`}>
              {figure.shape
                ? <path d={figure.shape(1.7)} fill="#fbfbfa" stroke="none" />
                : <path d={figure.d} stroke-width="1.7" />}
            </g>
          )}
        </For>
        <path d={HEAVY_X} fill="#fbfbfa" stroke="none" />
        <path d="M309 3.7H300.6V16.3H309.4M300.6 10H308.2" stroke-width="3.5" />
      </g>
    </svg>
  );
}
/** The heavy X of the name, its arms cut level with the E beside it. */
const HEAVY_X = levelBar(282.6, 1.95, 294.4, 18.05, 4.2) + levelBar(294.4, 1.95, 282.6, 18.05, 4.2);

/** How much wider the figures stand here than on the XL. */
const FIGURE = 1.42;

const OPENINGS = openingsFor(XE_KEYS.map((placed) => placed.box));

export function XeKeyboard(props: { name: XeName }) {
  const keyboard = useAtariKeyboard();
  return (
    <KeyboardScene
      width={XE_SCENE.width}
      height={XE_SCENE.height}
      class="atarixe-keyboard"
      classList={{ 'atarixe-keyboard--130': props.name === '130XE' }}
      label={`Atari ${props.name} keyboard`}
      fill
    >
      <SceneElement box={XE_BAND} class="atarixe-band" />
      <SceneElement box={XE_NAMEPLATE} class="case-plate"><Nameplate name={props.name} /></SceneElement>
      <SceneElement box={XE_CONSOLE_WELL.box}>
        <div class="atarixe-well" style={{ 'clip-path': XE_CONSOLE_WELL.clip }} />
      </SceneElement>
      <SceneElement box={XE_LAMP} class="atarixe-lamp" />
      <CaseOpening boxes={OPENINGS} />
      <For each={[...XE_CONSOLE_KEYS, ...XE_KEYS]}>
        {(placed) => <XeKey placed={placed} keyboard={keyboard} />}
      </For>
    </KeyboardScene>
  );
}
