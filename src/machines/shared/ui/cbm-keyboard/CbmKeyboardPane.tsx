/**
 * A Commodore keyboard: the caps on the case under the machine's badge. The C64
 * and the VIC-20 share the breadbin layout, which is the default; the 16 and the
 * Plus/4 bring their own. Each machine's `ui/` wraps it with its own name and the
 * way to reach its running machine.
 */

import './keyboard.css';
import { For, Show, type JSX } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { clipPoints, openingsFor } from '@/ui/components/cap-shape.ts';
import { CbmBadge, CbmPower, CBM_BADGE_SIZE, CommodoreLogo, type CbmBadgeModel } from './CbmBadge.tsx';
import { useCbmKeyboard, type ActiveCbmKeyboard, type CbmKeyboardController } from './keyboard-common.tsx';
import { PetsciiFront } from './petscii-fronts.tsx';
import { CBM_FACE, type CbmFace, type CbmKeyDef } from './layout.ts';

function CbmKey(props: { def: CbmKeyDef; keyboard: CbmKeyboardController }) {
  const key = props.def;
  return (
    <SceneKey
      box={key.box}
      sculpted={key.cap ?? 'tall'}
      hitClip={key.clip}
      class={[
        'c64-key',
        key.word ? 'c64-key--word' : '',
        key.grey ? 'c64-key--grey' : '',
        key.cap ? `c64-key--${key.cap}` : '',
        key.clip ? 'c64-key--shaped' : '',
        key.front && !key.front.includes('\n') ? 'c64-key--front-line' : '',
        key.id.startsWith('crsr') ? 'c64-key--crsr' : '',
        key.front && key.cap !== 'fronted' ? 'c64-key--fkey' : '',
        key.shift ? 'c64-key--shifted' : '',
        key.action === 'shift-lock' ? 'c64-key--lock' : '',
      ].filter(Boolean).join(' ')}
      pressed={props.keyboard.isDown(key)}
      label={key.id === 'space' ? 'SPACE' : `${key.shift ? `${key.shift} ` : ''}${key.main}`}
      onDown={() => props.keyboard.onDown(key)}
      onUp={() => props.keyboard.onUp(key)}
    >
      <span class="c64-key__legend">
        <Show when={key.shift}>
          <span class="c64-key__shift">{key.shift}</span>
        </Show>
        <Show when={key.shift && key.id.startsWith('crsr')}>
          <span class="c64-key__crsr">CRSR</span>
        </Show>
        <Show when={key.id === 'cbm'} fallback={<span class="c64-key__main">{key.main}</span>}>
          <CommodoreLogo class="c64-key__logo" />
        </Show>
      </span>
      <Show when={key.front}>
        <span class="c64-key__front" classList={{ 'c64-key__front--pi': key.front === 'π' }}>{key.front}</span>
      </Show>
      <Show when={key.graphics}><PetsciiFront id={key.id} class="c64-key__graphics" /></Show>
    </SceneKey>
  );
}

/** The recess round a cap that is not a rectangle, following its outline. */
function ShapedWell(props: { def: CbmKeyDef }) {
  const { box, clip } = props.def;
  return (
    <SceneElement box={box} class="c64-shaped-well">
      <svg viewBox={`0 0 ${box.width} ${box.height}`}>
        <polygon points={clipPoints(clip!, box).map((point) => point.join()).join(' ')} />
      </svg>
    </SceneElement>
  );
}

/** `extra` is shown under the keys: a machine with keys beyond the breadbin's
 *  (the 128's) adds them there. */
export function CbmKeyboardPane(props: {
  active: ActiveCbmKeyboard;
  label: string;
  /** Whose case it is: the badge and the colours follow. */
  model: Exclude<CbmBadgeModel, 'c128'>;
  /** The keys, when they are not the breadbin's. */
  face?: CbmFace;
  extra?: JSX.Element;
}) {
  const face = () => props.face ?? CBM_FACE;
  /** All but the Plus/4 have ridges along the back of the case, and the badge
   *  and the lamp let into them. */
  const ridged = () => props.model !== 'plus4';
  const keyboard = useCbmKeyboard(props.active, () => face().keys);
  const shaped = () => face().keys.filter((key) => key.clip);
  const openings = () => openingsFor(face().keys.filter((key) => !key.clip).map((key) => key.box));
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={face().scene.width}
        height={face().scene.height}
        unit={face().scene.unit}
        class={`c64-keyboard c64-keyboard--${props.model}`}
        surround={{
          top: ridged() ? 38 : 32,
          trim: (
            <>
              <Show when={ridged()}>
                <SceneElement box={{ x: 0, y: 7, width: face().scene.width, height: 29 }} class="case-band cbm-ridges" />
              </Show>
              <SceneElement box={{ x: face().badgeX, y: ridged() ? 13 : 8, ...CBM_BADGE_SIZE[props.model] }}>
                <CbmBadge model={props.model} />
              </SceneElement>
              <Show when={!face().lamp}>
                <SceneElement
                  box={{ x: face().scene.width - 80, y: 13, width: 58, height: 18 }}
                  class="case-power"
                >
                  <CbmPower />
                </SceneElement>
              </Show>
            </>
          ),
        }}
        label={props.label}
      >
        <CaseOpening boxes={openings()} />
        <For each={shaped()}>{(def) => <ShapedWell def={def} />}</For>
        <Show when={face().lamp}>
          {(box) => <SceneElement box={box()} class="c64-lamp">{''}</SceneElement>}
        </Show>
        <For each={face().keys}>
          {(def) => <CbmKey def={def} keyboard={keyboard} />}
        </For>
      </KeyboardScene>
      {props.extra}
    </Pane>
  );
}
