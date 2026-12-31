/**
 * The MSX keyboards. The NMS 8245 has a face of its own; the others share the
 * UK Toshiba HX-10P's key deck, drawn without the case top that carried the
 * branding, vents and cartridge slot.
 */

import './keyboard.css';
import { createMemo, For, Show } from 'solid-js';
import { currentModel } from '@/state/machine-state.ts';
import { isMsxModel, type MsxModel } from '@/models.ts';
import { msxKeyForModel, type Hx10KeyDef } from './layout.ts';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import { useHx10Keyboard, type Hx10KeyboardController } from './keyboard-common.tsx';
import { Nms8245Deck } from './Nms8245Deck.tsx';
import {
  HX10_SCENE,
  placeHx10Keys,
  type PlacedHx10Key,
  hx10Openings,
} from './scene-geometry.ts';

function Hx10Key(props: {
  placed: PlacedHx10Key;
  key: Hx10KeyDef;
  keyboard: Hx10KeyboardController;
}) {
  const key = props.key;
  const isWord = key.main.length > 1;
  return (
    <SceneKey
      box={props.placed.box}
      sculpted="deep"
      hitClip={props.placed.hitClip}
      class={[
        'hx10-key',
        `hx10-key--${key.tone}`,
        `hx10-key--${key.region}`,
        `hx10-key--${key.id}`,
        key.shift ? 'hx10-key--shifted' : '',
        key.aux ? 'hx10-key--dual-function' : '',
        isWord ? 'hx10-key--word' : '',
      ].filter(Boolean).join(' ')}
      pressed={props.keyboard.isDown(key.cell)}
      label={key.main || key.shift || 'SPACE'}
      onDown={() => props.keyboard.onDown(key.cell)}
      onUp={() => props.keyboard.onUp(key.cell)}
    >
      <Show when={key.shift}>
        <span class="hx10-key__shift">{key.shift}</span>
      </Show>
      <Show when={key.aux}>
        <span class="hx10-key__aux">{key.aux}</span>
      </Show>
      <span class="hx10-key__main">{key.main}</span>
    </SceneKey>
  );
}

/** The lettering along the HX-10's black top strip. */
function ToshibaName() {
  const sans = 'Helvetica, Arial, sans-serif';
  return (
    <svg viewBox="0 0 300 22" role="img" aria-label="TOSHIBA HOME COMPUTER HX-10 64K">
      <text x="0" y="16.4" fill="#f4f4f1" font-family={sans} font-size="15" font-weight="800" textLength="82" lengthAdjust="spacingAndGlyphs">TOSHIBA</text>
      <text x="103" y="16" fill="#e4e4e0" font-family={sans} font-size="9.5" font-weight="700" textLength="138" lengthAdjust="spacingAndGlyphs">HOME COMPUTER HX-10</text>
      <text x="253" y="16.8" fill="none" stroke="#c9cac6" stroke-width=".9" font-family={sans} font-size="17" font-weight="800" textLength="37" lengthAdjust="spacingAndGlyphs">64K</text>
    </svg>
  );
}

/** The standard's own badge: slanted black letters on white between rules. */
function MsxBadge() {
  return (
    <svg viewBox="0 0 120 20" role="img" aria-label="MSX">
      <path d="M0 2.5H120M0 6.2H120M0 10H120M0 13.8H120M0 17.5H120" stroke="#b9bcbb" stroke-width=".8" />
      <rect x="37" y="0" width="70" height="20" fill="#f3f3ef" />
      <path d="M43 16L47.6 4H52L53.6 10.5L60 4H64.4L59.8 16H56L58.6 9L53 14.8H51L49.4 9L46.8 16Z" fill="#141517" />
      <path d="M84 4L82.6 7.4H71.6L71.1 8.6H78.4Q82 8.6 80.6 12.2Q79.2 16 75.4 16H62L63.4 12.6H75.4L75.9 11.4H68.4Q65 11.4 66.4 7.8Q67.8 4 71.6 4Z" fill="#141517" />
      <path d="M85 4H90L92.2 7.6L97.4 4H103.4L94.4 10L98.6 16H93.4L90.6 12.2L85 16H79L88.6 9.8Z" fill="#141517" />
    </svg>
  );
}

const KEYBOARD_NAMES: Readonly<Record<MsxModel, string>> = {
  'hx-10': 'Toshiba HX-10',
  'hb-55': 'Sony HB-55',
  'hb-55p': 'Sony HB-55P',
  'nms-8245': 'Philips NMS 8245',
};

/** The HX-10's deck, its caps carrying the running model's own legends. */
function Hx10Deck(props: { model: MsxModel; keyboard: Hx10KeyboardController; label: string }) {
  const model = () => props.model;
  const isToshiba = () => model() === 'hx-10';
  const top = () => (isToshiba() ? 40 : 0);
  const keys = createMemo(() => placeHx10Keys().flatMap((placed) => {
    const key = msxKeyForModel(placed.key, model());
    return key ? [{ placed, key }] : [];
  }));
  return (
    <KeyboardScene
      width={HX10_SCENE.width}
      height={HX10_SCENE.height}
      unit={HX10_SCENE.unit}
      class="hx10-keyboard"
      surround={{
        top: top(),
        bottom: 26,
        trim: (<>
          {/* The others borrow this deck, but not the Toshiba's name. */}
          <Show when={isToshiba()}>
            <SceneElement box={{ x: 0, y: 0, width: HX10_SCENE.width, height: 36 }} class="case-band hx10-strip" />
            <SceneElement box={{ x: 18, y: 7, width: 300, height: 22 }} class="case-plate">
              <ToshibaName />
            </SceneElement>
          </Show>
          <SceneElement box={{ x: 0, y: top() + HX10_SCENE.height, width: HX10_SCENE.width, height: 26 }} class="case-band hx10-strip" />
          <SceneElement box={{ x: 606, y: top() + HX10_SCENE.height + 3, width: 120, height: 20 }} class="case-plate">
            <MsxBadge />
          </SceneElement>
        </>),
      }}
      label={props.label}
    >
      <SceneElement
        box={{ x: 28, y: 26, width: 12, height: 12 }}
        class="hx10-lamp hx10-lamp--power"
      />
      <SceneElement
        box={{ x: 80, y: 238, width: 12, height: 12 }}
        class="hx10-lamp hx10-lamp--caps"
      />

      <CaseOpening boxes={openingsFor(hx10Openings(keys().map((item) => ({ id: item.key.id, box: item.placed.box }))))} />
      <For each={keys()}>
        {(item) => <Hx10Key placed={item.placed} key={item.key} keyboard={props.keyboard} />}
      </For>
    </KeyboardScene>
  );
}

export function KeyboardPane() {
  const keyboard = useHx10Keyboard();
  const model = (): MsxModel => (isMsxModel(currentModel()) ? currentModel() as MsxModel : 'hx-10');
  const label = () => `${KEYBOARD_NAMES[model()]} keyboard`;
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <Show when={model() === 'nms-8245'} fallback={<Hx10Deck model={model()} keyboard={keyboard} label={label()} />}>
        <Nms8245Deck keyboard={keyboard} label={label()} />
      </Show>
    </Pane>
  );
}
