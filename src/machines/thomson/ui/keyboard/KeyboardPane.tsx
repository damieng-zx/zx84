import './keyboard.css';
import { For, Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { KeyboardScene, SceneElement, SceneKey, type SceneBox } from '@/ui/components/KeyboardScene.tsx';
import { createMatrixKeyboard } from '@/ui/components/matrix-keyboard.ts';
import { currentModel } from '@/state/machine-state.ts';
import { activeThomson } from '../active.ts';
import {
  MO5_MAKER, MO5_NAME, Mo5Maker, Mo5Name, TO7_MAKER, TO7_NAME, To7Maker, To7Name,
} from './badges.tsx';
import {
  MO5_CAPS, MO5_COLUMNS, TO770_CAPS, TO770_COLUMNS, TO770_WINGS, type ThomsonKeyDef,
} from './layout.ts';
import { ThomsonOnScreenKeys } from './pad.ts';

/** Design units a key pitch is, on both. */
const PITCH = 40;
const ROWS = 5;

const handlers = (keys: ThomsonOnScreenKeys, { cell }: ThomsonKeyDef) => ({
  onDown: () => keys.press(cell),
  onUp: () => keys.release(cell),
});

const NAMES: Partial<Record<ThomsonKeyDef['look'], string>> = { space: 'SPACE', shift: 'SHIFT' };
const label = (key: ThomsonKeyDef): string => NAMES[key.look] ?? (key.main || key.accent || '');

/** Signs the lettering font draws otherwise: the arrow that turns back on
 *  itself, and an asterisk of eight equal arms. */
const SIGNS: Readonly<Record<string, string>> = {
  '↰': 'M8 1L3 5L8 9M3 5H18V15H7',
  '*': 'M10 2V14M4 8H16M5.8 3.8L14.2 12.2M14.2 3.8L5.8 12.2',
};

function Legends(props: { cap: ThomsonKeyDef }) {
  return (
    <span class="thomson-key__legend">
      <span class="thomson-key__main">
        <Show when={SIGNS[props.cap.main]} fallback={props.cap.main}>
          {(d) => <svg class="thomson-key__sign" viewBox="0 0 20 16" aria-hidden="true"><path d={d()} /></svg>}
        </Show>
      </span>
      <Show when={props.cap.shift}><span class="thomson-key__shift">{props.cap.shift}</span></Show>
      <Show when={props.cap.basic}><span class="thomson-key__basic" classList={{ 'thomson-key__basic--long': (props.cap.basic?.length ?? 0) > 6 }}>{props.cap.basic}</span></Show>
    </span>
  );
}

// ── MO5: small flat keys, each standing alone ───────────────────────────────

const MO5_CAP = 30;
const MO5_MARGIN = 20;
/** The box above a key with an accented letter in it. */
const ACCENT_BOX = 13;

const mo5Box = (key: ThomsonKeyDef): SceneBox => ({
  x: MO5_MARGIN + key.x * PITCH,
  y: MO5_MARGIN + key.row * PITCH,
  width: key.span * PITCH - (PITCH - MO5_CAP),
  height: MO5_CAP,
});

function Mo5Face(props: { keys: ThomsonOnScreenKeys }) {
  const width = MO5_MARGIN * 2 + MO5_COLUMNS * PITCH - (PITCH - MO5_CAP);
  const height = MO5_MARGIN * 2 + ROWS * PITCH - (PITCH - MO5_CAP);
  return (
    <KeyboardScene width={width} height={height} class="thomson-keyboard mo5-keyboard" label="Thomson MO5 keyboard"
      surround={{
        top: 58,
        trim: <>
          <SceneElement box={{ x: MO5_MARGIN + 2, y: 14, ...MO5_NAME }} class="case-plate mo5-name"><Mo5Name /></SceneElement>
          <SceneElement box={{ x: width - MO5_MARGIN - MO5_MAKER.width, y: 12, ...MO5_MAKER }} class="case-plate mo5-maker"><Mo5Maker /></SceneElement>
        </>,
      }}>
      <For each={MO5_CAPS.filter((key) => key.accent || key.main === 'ACC')}>
        {(key) => (
          <SceneElement box={{ x: mo5Box(key).x, y: MO5_MARGIN - ACCENT_BOX, width: MO5_CAP, height: ACCENT_BOX }} class="mo5-accent">
            {key.accent}
          </SceneElement>
        )}
      </For>
      <For each={MO5_CAPS}>
        {(key) => (
          <SceneKey box={mo5Box(key)} class={`thomson-key mo5-key thomson-key--${key.look}`}
            pressed={props.keys.isDown(key.cell)} label={label(key)} {...handlers(props.keys, key)}>
            <Legends cap={key} />
          </SceneKey>
        )}
      </For>
    </KeyboardScene>
  );
}

// ── TO7/70: full-height keys, set close in a brown tray ─────────────────────

const TO770_GAP = 2;
/** The tray either side of the keys, and the case around that. */
const TRAY = 28;
const RIM = 10;
const TRAY_WIDTH = TRAY * 2 + TO770_COLUMNS * PITCH - TO770_GAP;
const TRAY_HEIGHT = ROWS * PITCH + TO770_GAP;

const to770Box = (key: Pick<ThomsonKeyDef, 'x' | 'row' | 'span'>): SceneBox => ({
  x: RIM + TRAY + key.x * PITCH,
  y: RIM + TO770_GAP + key.row * PITCH,
  width: key.span * PITCH - TO770_GAP,
  height: PITCH - TO770_GAP,
});

function To770Face(props: { keys: ThomsonOnScreenKeys }) {
  const width = RIM * 2 + TRAY_WIDTH;
  return (
    <KeyboardScene width={width} height={RIM * 2 + TRAY_HEIGHT} class="thomson-keyboard to770-keyboard" label="Thomson TO7/70 keyboard"
      surround={{
        top: 38,
        trim: <>
          <SceneElement box={{ x: RIM + TRAY, y: 11, ...TO7_NAME }} class="case-plate to770-name"><To7Name /></SceneElement>
          <SceneElement box={{ x: width - RIM - 3 - TO7_MAKER.width, y: 17, ...TO7_MAKER }} class="case-plate to770-maker"><To7Maker /></SceneElement>
        </>,
      }}>
      <SceneElement box={{ x: RIM, y: RIM, width: TRAY_WIDTH, height: TRAY_HEIGHT }} class="to770-tray" />
      {/* The dark gaps the keys stand in: four full rows, and the space bar. */}
      <SceneElement box={{ x: RIM + TRAY - TO770_GAP, y: RIM, width: TO770_COLUMNS * PITCH + TO770_GAP, height: 4 * PITCH + TO770_GAP }} class="to770-well" />
      <SceneElement box={{ x: RIM + TRAY + 3.25 * PITCH - TO770_GAP, y: RIM + 4 * PITCH, width: 8 * PITCH + TO770_GAP, height: PITCH + TO770_GAP }} class="to770-well" />
      <SceneElement box={{ x: width - RIM - TRAY, y: RIM + 1.5 * PITCH, width: TRAY, height: PITCH }} class="to770-sound">
        <span>min</span><i /><span>low</span>
      </SceneElement>
      <For each={TO770_WINGS}>
        {(wing) => <SceneElement box={to770Box({ ...wing, span: 2 })} class="to770-wing" />}
      </For>
      <For each={TO770_CAPS}>
        {(key) => (
          <SceneKey box={to770Box(key)} sculpted="deep"
            class={`thomson-key to770-key thomson-key--${key.look}${key.grey ? ' to770-key--grey' : ''}`}
            pressed={props.keys.isDown(key.cell)} label={label(key)} {...handlers(props.keys, key)}>
            <Legends cap={key} />
            <Show when={key.accent}><span class="to770-key__accent">{key.accent}</span></Show>
          </SceneKey>
        )}
      </For>
    </KeyboardScene>
  );
}

export function KeyboardPane() {
  const keys = new ThomsonOnScreenKeys(createMatrixKeyboard({
    keyboard: () => activeThomson()?.keyboard ?? null,
    rows: (kb) => kb.contacts,
    setCell: (kb, row, col, down) => kb.setCell(row, col, down),
    rowCount: 8,
    released: 0,
    activeLow: false,
  }));
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <Show when={currentModel() === 'to770'} fallback={<Mo5Face keys={keys} />}>
        <To770Face keys={keys} />
      </Show>
    </Pane>
  );
}
