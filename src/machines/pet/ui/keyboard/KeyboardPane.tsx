/**
 * The PET's keyboards: the 2001's small square keys, the full-size graphics
 * keyboard of the 3032 and 4032, and the 8032's business keyboard, each under
 * its machine's name plate.
 */

import './keyboard.css';
import { createMemo, For, Show } from 'solid-js';
import { isPetModel, type PetModel } from '@/machines/pet/models.ts';
import { activePet } from '@/machines/pet/ui/active.ts';
import { useCbmKeyboard, type CbmKeyboardController } from '@/machines/shared/ui/cbm-keyboard/keyboard-common.tsx';
import { GraphicCell } from '@/machines/shared/ui/cbm-keyboard/petscii-fronts.tsx';
import { currentModel } from '@/state/machine-state.ts';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { Pane } from '@/ui/components/Pane.tsx';
import { PET_FACES, type PetFaceName, type PetKeyDef } from './layout.ts';
import { PET_PLATE_HEIGHT, PetPlate } from './PetPlate.tsx';

const FACE_OF: Readonly<Record<PetModel, PetFaceName>> = {
  pet2001: 'small', pet3032: 'graphics', pet4032: 'graphics', pet8032: 'business',
};

/** The card suits and the shapes on their own have no square round them. */
const UNFRAMED: ReadonlySet<string> = new Set(['a', 's', 'x', 'z']);

function PetKey(props: { def: PetKeyDef; small: boolean; keyboard: CbmKeyboardController }) {
  const key = props.def;
  const cursor = key.id.startsWith('crsr');
  const graphic = (
    <Show when={key.graphic} fallback={<Show when={key.front}><span class="pet-key__pi">{key.front}</span></Show>}>
      {(g) => (
        <svg class="pet-key__graphic" viewBox="-.5 -.5 9 9" aria-hidden="true">
          <GraphicCell graphic={g()} />
          <Show when={!UNFRAMED.has(key.id)}>
            <rect width="8" height="8" fill="none" stroke="currentColor" stroke-width=".7" />
          </Show>
        </svg>
      )}
    </Show>
  );
  const legend = (
    <span class="pet-key__legend">
      <Show when={props.small}>{graphic}</Show>
      <Show when={key.shift}><span class="pet-key__shift">{key.shift}</span></Show>
      <Show when={cursor}><span class="pet-key__crsr">CRSR</span></Show>
      <span class="pet-key__main">{key.main}</span>
    </span>
  );
  return (
    <SceneKey
      box={key.box}
      sculpted={props.small ? 'low' : 'fronted'}
      class={[
        'pet-key', `pet-key--${key.tone}`,
        key.word ? 'pet-key--word' : '',
        key.shift ? 'pet-key--shifted' : '',
        cursor ? 'pet-key--crsr' : '',
        key.main.length > 5 && key.box.width <= key.box.height ? 'pet-key--long' : '',
        key.box.height > key.box.width ? 'pet-key--upright' : '',
      ].filter(Boolean).join(' ')}
      pressed={props.keyboard.isDown(key)}
      label={key.name === 'space' ? 'SPACE' : cursor ? `CRSR ${key.shift} ${key.main}` : `${key.shift ? `${key.shift} ` : ''}${key.main}`}
      onDown={() => props.keyboard.onDown(key)}
      onUp={() => props.keyboard.onUp(key)}
    >
      {legend}
      <Show when={!props.small}>{graphic}</Show>
    </SceneKey>
  );
}

export function KeyboardPane() {
  const model = createMemo<PetModel>(() => {
    const m = currentModel();
    return isPetModel(m) ? m : 'pet3032';
  });
  const face = () => PET_FACES[FACE_OF[model()]];
  const keyboard = useCbmKeyboard(activePet, () => face().keys);
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <Show when={model()} keyed>
        {(m) => {
          const { name, scene, keys, frames } = PET_FACES[FACE_OF[m]];
          const small = name === 'small';
          return (
            <KeyboardScene
              width={scene.width}
              height={scene.height}
              class={`pet-keyboard pet-keyboard--${name}`}
              surround={{
                top: PET_PLATE_HEIGHT + 10,
                trim: (
                  <SceneElement box={{ x: 10, y: 10, width: scene.width - 20, height: PET_PLATE_HEIGHT }}>
                    <PetPlate model={m} width={scene.width - 20} />
                  </SceneElement>
                ),
              }}
              label={`Commodore PET ${m.slice(3)} keyboard`}
            >
              <Show when={small} fallback={<CaseOpening boxes={openingsFor(keys.map((key) => key.box))} />}>
                <For each={frames}>{(box) => <SceneElement box={box} class="pet-frame">{''}</SceneElement>}</For>
              </Show>
              <For each={keys}>{(def) => <PetKey def={def} small={small} keyboard={keyboard} />}</For>
            </KeyboardScene>
          );
        }}
      </Show>
    </Pane>
  );
}
