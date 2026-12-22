/**
 * Skeuomorphic Atari 800 keyboard: near-black moulded caps in the beige case,
 * the console keys running from amber to yellow beside them, and the plate on
 * the cartridge door above.
 */

import { For } from 'solid-js';
import { CaseOpening, KeyboardScene, SceneElement } from '@/ui/components/KeyboardScene.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import { useAtariKeyboard } from './keyboard-common.tsx';
import { AtariPlate, ATARI_PLATE_HEIGHT, ATARI_PLATE_WIDTH } from './AtariPlate.tsx';
import { XlKey } from './XlKeyboard.tsx';
import {
  ATARI800_CONSOLE_SLOT, ATARI800_GUARD, ATARI800_LAMP, ATARI800_SCENE, placeAtari800Keys,
} from './a800-geometry.ts';

export function Atari800Keyboard() {
  const keyboard = useAtariKeyboard();
  const keys = placeAtari800Keys();
  const typing = keys.filter((placed) => placed.key.tone !== 'console');
  return (
    <KeyboardScene
      width={ATARI800_SCENE.width}
      height={ATARI800_SCENE.height}
      unit={ATARI800_SCENE.unit}
      class="atarixl-keyboard atarixl-keyboard--800"
      surround={{
        top: 50,
        trim: (
          <SceneElement box={{ x: 62, y: 11, width: ATARI_PLATE_WIDTH[800] * 1.06, height: ATARI_PLATE_HEIGHT * 1.06 }} class="case-plate">
            <AtariPlate model="800" />
          </SceneElement>
        ),
      }}
      label="Atari 800 keyboard"
    >
      <CaseOpening boxes={openingsFor([...typing.map((placed) => placed.box), ATARI800_CONSOLE_SLOT])} />
      <SceneElement box={ATARI800_LAMP} class="atari800-lamp"><i /></SceneElement>
      <For each={keys}>{(placed) => <XlKey placed={placed} keyboard={keyboard} fuji />}</For>
      <SceneElement box={ATARI800_GUARD} class="atari800-guard" ariaHidden>{''}</SceneElement>
    </KeyboardScene>
  );
}
