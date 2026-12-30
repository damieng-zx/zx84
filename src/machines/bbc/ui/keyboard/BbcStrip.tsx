/**
 * The clear acrylic strip above the BBC Micro's keys, measured in key pitches
 * from photographs of the case: seven slots over the speaker at its left end,
 * then the dark card under the acrylic, where a program's function key overlay
 * went, with the machine's name at its right end. The strip's front edge is cut
 * at a slope, so it catches the light and shows what is above it upside down.
 *
 * It runs the whole width of the case, which is the pane's: the stylesheet
 * (`.bbc-strip`) stretches the plastic and the card. The speaker and the name
 * do not move from their places over the keys.
 */

import { For } from 'solid-js';
import { BbcNameArt } from './BbcName.tsx';
import { BBC_STRIP } from './scene-geometry.ts';

const { height: H, face: FACE, speaker: SPEAKER, name: NAME_WIDTH } = BBC_STRIP;

const SLOTS = [0, 1, 2, 3, 4, 5, 6].map((i) => 18 + i * 13.2);
const SLOT_TOP = 6.5;
const SLOT_WIDTH = 7;
const SLOT_HEIGHT = 38;
const NAME = 'translate(0 10) scale(.953)';

export function BbcStrip() {
  return (
    <>
      <div class="bbc-strip__card" />
      <svg class="bbc-strip__speaker" viewBox={`0 0 ${SPEAKER} ${H}`}>
        <defs>
          <linearGradient id="bbc-strip-slot" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#e9e8e4" /><stop offset=".16" stop-color="#c3c2be" />
            <stop offset=".3" stop-color="#85847f" /><stop offset="1" stop-color="#a09f9a" />
          </linearGradient>
        </defs>
        <For each={SLOTS}>
          {(x) => (<>
            <rect x={x - SLOT_WIDTH / 2} y={SLOT_TOP} width={SLOT_WIDTH} height={SLOT_HEIGHT} rx={SLOT_WIDTH / 2} fill="url(#bbc-strip-slot)" />
            <rect x={x - 2.2} y={SLOT_TOP + 5.5} width="4.4" height={SLOT_HEIGHT - 6.8} rx="2.1" fill="#070707" />
            <rect x={x - 2.4} y={FACE + 0.5} width="4.8" height={H - FACE - 0.5} fill="#16161a" opacity=".55" />
          </>)}
        </For>
      </svg>
      <svg class="bbc-strip__name" viewBox={`0 0 ${NAME_WIDTH} ${H}`}>
        <defs>
          <clipPath id="bbc-strip-edge-clip"><rect y={FACE} width={NAME_WIDTH} height={H - FACE} /></clipPath>
        </defs>
        <g transform={NAME}><BbcNameArt /></g>
        <g clip-path="url(#bbc-strip-edge-clip)" opacity=".32">
          <g transform={`translate(0 ${2 * FACE - 1}) scale(1 -1)`}><g transform={NAME}><BbcNameArt /></g></g>
        </g>
      </svg>
    </>
  );
}
