/**
 * The Osborne 1's keyboard, on screen: the lid of the case, with grey caps in a
 * blue plate, the cable trough above them, the badge moulded beside the number
 * pad and the two latches let into the front edge (layout.ts has the caps and
 * where they came from).
 */

import './keyboard.css';
import { For, Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { useOsborneKeyboard } from './keyboard-common.tsx';
import {
  badgeBox, keyBox, OSBORNE_KEYS, OSBORNE_SCENE, OSBORNE_WELLS, PLATE_PATH, TROUGH,
  type OsborneArrow, type OsborneKeyDef,
} from './layout.ts';
import { OSBORNE_BADGE_ASPECT, OsborneBadge } from './OsborneBadge.tsx';

/** A hollow arrow pointing up, turned for the others. */
const TURN: Readonly<Record<OsborneArrow, number>> = { up: 0, right: 90, down: 180, left: 270 };

function Arrow(props: { to: OsborneArrow }) {
  return (
    <svg class="osborne-key__arrow" viewBox="-10 -10 20 20" aria-hidden="true">
      <path
        d="M0 -8L7 -.8H3.4V8H-3.4V-.8H-7Z" transform={`rotate(${TURN[props.to]})`}
        fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"
      />
    </svg>
  );
}

const keyClass = (key: OsborneKeyDef): string => [
  'osborne-key',
  key.main.some(line => line.length > 1) ? 'osborne-key--word' : '',
  key.span === 1 && key.main.some(line => line.length > 4) ? 'osborne-key--long' : '',
  key.shift === 'BELL' ? 'osborne-key--bell' : key.shift ? 'osborne-key--pair' : '',
].filter(Boolean).join(' ');

/** The caps' own forms: a broken bar, and the two dashes. */
const DRAWN: Readonly<Record<string, string>> = { '|': '\u00a6', '-': '\u2212', '_': '\u2212' };

export function KeyboardPane() {
  const keyboard = useOsborneKeyboard();
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene width={OSBORNE_SCENE.width} height={OSBORNE_SCENE.height} fill class="osborne-keyboard" label="Osborne 1 keyboard">
        <SceneElement box={{ x: 0, y: 0, ...OSBORNE_SCENE }} class="osborne-plate">
          <svg viewBox={`0 0 ${OSBORNE_SCENE.width} ${OSBORNE_SCENE.height}`} aria-hidden="true">
            <path d={PLATE_PATH} />
          </svg>
        </SceneElement>
        <SceneElement box={TROUGH} class="osborne-trough"><></></SceneElement>
        <SceneElement box={badgeBox(OSBORNE_BADGE_ASPECT)} class="osborne-badge"><OsborneBadge /></SceneElement>
        <CaseOpening boxes={OSBORNE_WELLS} />
        <For each={OSBORNE_KEYS}>
          {(key) => (
            <SceneKey
              box={keyBox(key)}
              sculpted="deep"
              class={keyClass(key)}
              pressed={keyboard.isDown(key)}
              label={key.id}
              onDown={() => keyboard.onDown(key)}
              onUp={() => keyboard.onUp(key)}
            >
              <span class="osborne-key__legend">
                <Show when={key.shift}>
                  {(shift) => <span classList={{ 'osborne-key__shift': true, 'osborne-key__dash': shift() === '_' }}>{DRAWN[shift()] ?? shift()}</span>}
                </Show>
                <For each={key.main}>{(line) => <span class="osborne-key__main">{DRAWN[line] ?? line}</span>}</For>
                <Show when={key.arrow}>{(to) => <Arrow to={to()} />}</Show>
              </span>
            </SceneKey>
          )}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
