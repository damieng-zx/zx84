/**
 * Philips NMS 8245 keyboard: charcoal case, grey typing caps between near-black
 * ones, flat function keys with a groove along them, and the cursor pad.
 */

import { For, Match, Show, Switch, type JSX } from 'solid-js';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import type { Hx10KeyboardController } from './keyboard-common.tsx';
import { msxKeyForModel, type Hx10KeyDef } from './layout.ts';
import {
  NMS8245_KEYS, NMS8245_MARKS, NMS8245_OPENINGS, NMS8245_PAD_CENTRE, NMS8245_SCENE,
} from './nms8245-geometry.ts';
import { ModelPlate, NewMediaSystems, PhilipsName } from './Nms8245Printing.tsx';
import type { PlacedHx10Key } from './scene-geometry.ts';

/** Which way each wedge's triangle points: the turn from pointing up. */
const TURN: Readonly<Record<string, number>> = {
  'cursor-up': 0, 'cursor-right': 90, 'cursor-down': 180, 'cursor-left': 270,
};

/** A filled arrow, head at the left, `length` long. */
const arrow = (length: number) => `M0 0L4.200-2.400V-.500H${length}V.500H4.200V2.400Z`;

function Drawn(props: { width: number; height: number; children: JSX.Element }) {
  return <svg class="nms-key__drawn" viewBox={`0 0 ${props.width} ${props.height}`} aria-hidden="true">{props.children}</svg>;
}

/** The caps that carry a drawing, or a legend that is not in the usual place. */
function Legend(props: { cap: Hx10KeyDef; placed: PlacedHx10Key }) {
  return (
    <Switch fallback={(
      <>
        <Show when={props.cap.shift}><span class="nms-key__shift">{props.cap.shift === '|' ? '¦' : props.cap.shift}</span></Show>
        <span class="nms-key__main">{props.cap.main}</span>
      </>
    )}>
      <Match when={props.cap.region === 'cursor'}>
        <Drawn width={props.placed.box.width} height={props.placed.box.height}>
          <g transform={`translate(${props.placed.box.width / 2} ${props.placed.box.height / 2}) rotate(${TURN[props.cap.id]})`}>
            <path d="M0-10.800L17.500 8.200H-17.500Z" fill="rgba(0,0,0,.34)" />
            <path d="M0-5.200L10.300 5.400H-10.300Z" fill="none" stroke="#e79a6c" stroke-width="1.500" stroke-linejoin="round" />
          </g>
        </Drawn>
      </Match>
      <Match when={props.cap.region === 'function' || props.cap.region === 'edit'}>
        <span class="nms-key__main">{props.cap.aux ? `${props.cap.main}-${props.cap.aux.slice(1)}` : props.cap.main}</span>
        <span class="nms-key__groove" />
      </Match>
      <Match when={props.cap.id === 'bs'}>
        <Drawn width={30.5} height={31}>
          <text x="15.250" y="13" text-anchor="middle" font-size="8">BS</text>
          <path d={arrow(10)} transform="translate(10.250 21)" />
        </Drawn>
      </Match>
      <Match when={props.cap.id === 'return'}>
        <Drawn width={58} height={78}>
          <text x="33" y="50" text-anchor="middle" font-size="8" textLength="28" lengthAdjust="spacingAndGlyphs">RETURN</text>
          <path d={arrow(23)} transform="translate(22 61)" />
          <path d="M44.200 57H45.200V61.500H44.200Z" />
        </Drawn>
      </Match>
      <Match when={props.cap.id === 'shift-left' || props.cap.id === 'shift-right'}>
        <Drawn width={30} height={31}>
          <path d={arrow(12)} transform="translate(15 9.500) rotate(90)" />
        </Drawn>
      </Match>
      <Match when={props.cap.id === 'caps'}>
        <Drawn width={30.5} height={31}>
          <circle cx="15.250" cy="15.500" r="7.200" fill="none" stroke="currentColor" stroke-width="1" />
          <path d={arrow(9.6)} transform="translate(15.250 10.700) rotate(90)" />
        </Drawn>
      </Match>
      {/* The dead key: acute and diaeresis with SHIFT, grave and circumflex without. */}
      <Match when={props.cap.id === 'pound'}>
        <Drawn width={30.5} height={31}>
          <path d="M9.800 9.200L8.300 12.400H7.300L8.200 9.200ZM8.200 20.500L9.800 23.700H8.800L7.300 20.500ZM17.800 23.900L20.300 19.600H21.300L23.800 23.900H22.500L20.800 20.900 19.100 23.900Z" />
          <circle cx="19.200" cy="11" r=".9" /><circle cx="22.400" cy="11" r=".9" />
        </Drawn>
      </Match>
    </Switch>
  );
}

function NmsKey(props: { placed: PlacedHx10Key; keyboard: Hx10KeyboardController }) {
  const cap = msxKeyForModel(props.placed.key, 'nms-8245')!;
  const flat = cap.region !== 'main';
  const grey = cap.id === 'space' || (cap.tone === 'cream' && cap.region === 'main');
  return (
    <SceneKey
      box={props.placed.box}
      hitClip={props.placed.hitClip}
      sculpted={flat ? 'low' : 'tall'}
      class={[
        'nms-key',
        `nms-key--${cap.region}`,
        `nms-key--${cap.id}`,
        flat || grey ? '' : 'nms-key--dark',
        cap.shift ? 'nms-key--shifted' : '',
        cap.main.length > 1 ? 'nms-key--word' : '',
      ].filter(Boolean).join(' ')}
      pressed={props.keyboard.isDown(cap.cell)}
      label={cap.main || 'SPACE'}
      onDown={() => props.keyboard.onDown(cap.cell)}
      onUp={() => props.keyboard.onUp(cap.cell)}
    >
      <Legend cap={cap} placed={props.placed} />
    </SceneKey>
  );
}

export function Nms8245Deck(props: { keyboard: Hx10KeyboardController; label: string }) {
  const lamps = [
    { name: 'POWER', lit: () => true, tone: 'green' },
    { name: 'CAPS', lit: () => props.keyboard.capsLamp(), tone: 'green' },
    { name: 'FDD BUSY', lit: () => props.keyboard.driveLamp(), tone: 'orange' },
  ];
  return (
    <KeyboardScene
      width={NMS8245_SCENE.width} height={NMS8245_SCENE.height} unit={NMS8245_SCENE.unit}
      class="nms-keyboard" label={props.label}
    >
      <SceneElement box={NMS8245_MARKS.philips} class="case-plate nms-print"><PhilipsName /></SceneElement>
      <SceneElement box={NMS8245_MARKS.lamps} class="nms-lamps">
        <For each={lamps}>
          {(lamp) => (
            <span>
              {lamp.name}
              <i class={`nms-lamp nms-lamp--${lamp.tone}`} classList={{ 'nms-lamp--lit': lamp.lit() }} />
            </span>
          )}
        </For>
      </SceneElement>
      <SceneElement box={NMS8245_MARKS.model} class="case-plate"><ModelPlate /></SceneElement>
      <SceneElement box={NMS8245_MARKS.newMedia} class="case-plate"><NewMediaSystems /></SceneElement>

      <CaseOpening boxes={openingsFor(NMS8245_OPENINGS)} />
      <SceneElement box={NMS8245_PAD_CENTRE} class="nms-pad-centre" />
      <For each={NMS8245_KEYS}>
        {(placed) => <NmsKey placed={placed} keyboard={props.keyboard} />}
      </For>
    </KeyboardScene>
  );
}
