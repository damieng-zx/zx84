/**
 * The BBC Master Compact's keyboard, a unit of its own on a lead: the Master's
 * keys in a black panel, and above it a cream case ribbed from side to side.
 */

import { For } from 'solid-js';
import { CaseOpening, KeyboardScene, SceneElement } from '@/ui/components/KeyboardScene.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import { BbcKey, BbcLeds } from './BbcKey.tsx';
import { BbcOwl } from './BbcName.tsx';
import { CompactBadge } from './CompactBadge.tsx';
import type { BbcKeyboardController } from './keyboard-common.tsx';
import { MASTER_LAMPS } from './MasterKeyboard.tsx';
import {
  COMPACT_BADGE_BOX, COMPACT_CASE, COMPACT_LED_BOX, COMPACT_LOCK_BOX, COMPACT_OWL_BOX, COMPACT_SCENE, placeCompactKeys,
} from './compact-geometry.ts';

export function CompactKeyboard(props: { keyboard: BbcKeyboardController }) {
  const { width, height } = COMPACT_SCENE;
  const { top, ribs, bottom } = COMPACT_CASE;
  return (
    <KeyboardScene
      width={width}
      height={height}
      unit={1}
      fill
      class="bbc-keyboard bbc-keyboard--master bbc-keyboard--compact"
      surround={{
        top,
        bottom,
        trim: (<>
          <SceneElement box={{ x: 0, y: 0, width, height: top }} class="bbc-master-case" />
          <SceneElement box={{ x: 0, y: 0, width, height: ribs }} class="bbc-compact-ribs" />
          <SceneElement box={{ x: 0, y: top + height, width, height: bottom }} class="bbc-master-case bbc-master-case--lip" />
        </>),
      }}
      label="BBC Master Compact keyboard"
    >
      <CaseOpening boxes={openingsFor(placeCompactKeys().map((placed) => placed.box))} />
      <SceneElement box={COMPACT_OWL_BOX} class="bbc-master-print">
        <svg viewBox="-1 -1 21 22.5"><BbcOwl pitch={1.57} /></svg>
      </SceneElement>
      <SceneElement box={COMPACT_BADGE_BOX} class="bbc-master-print">
        <svg viewBox="0 0 126 56"><CompactBadge ground="#292220" /></svg>
      </SceneElement>
      <SceneElement box={COMPACT_LOCK_BOX} class="bbc-compact-lock" />
      <For each={placeCompactKeys()}>
        {(placed) => <BbcKey placed={placed} keyboard={props.keyboard} />}
      </For>
      <BbcLeds keyboard={props.keyboard} lamps={MASTER_LAMPS} box={COMPACT_LED_BOX} class="bbc-leds--master" />
    </KeyboardScene>
  );
}
