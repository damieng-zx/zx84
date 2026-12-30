/**
 * What the G7400 carries behind its keyboard, traced from the photographs named in
 * `plus-geometry.ts` and drawn at its real size against the key pitch: the red
 * power button, PHILIPS and the shield, the cartridge slot, and VIDEOPAC+ G7400 in
 * stencil letters.
 *
 * The case is half as wide again as the keyboard. The button, the slot and the gaps
 * are shortened to end with the keys.
 */

import { For } from 'solid-js';
import { SceneElement, type SceneBox } from '@/ui/components/KeyboardScene.tsx';
import { G, PHILIPS, PhilipsShield, STENCIL, ZERO } from './case-branding.tsx';
import { PLUS_SHEET } from './plus-geometry.ts';

export const PLUS_CASE_TOP = 66;

const LINE = 32;
const RIGHT = PLUS_SHEET.x + PLUS_SHEET.width;
const centred = (x: number, width: number, height: number): SceneBox => ({ x, y: LINE - height / 2, width, height });

const VIDEOPAC: readonly (readonly [string, number])[] =
  [['V', 0], ['I', 107], ['D', 139], ['E', 237], ['O', 310], ['P', 421], ['A', 471], ['C', 562]];
/** An outline only. */
const CROSS = 'M40 0H69V37H107V67H69V104H40V67H2V37H40Z';
const SEVEN = 'M103 2H172L165 21H103Z M144 26H162L137 100H116Z';
const FOUR = 'M152 75L176 56H193V75Z M200 25L221 0V58H232V75H221V100H200Z';

export function PlusBranding() {
  const right = RIGHT - 230;
  return (
    <>
      <SceneElement box={{ x: 0, y: 12, width: RIGHT + PLUS_SHEET.x, height: 44 }} class="videopac-plus-strip" />
      <SceneElement box={{ x: PLUS_SHEET.x + 2, y: 6, width: 56, height: 42 }} class="videopac-plus-power" />
      <SceneElement box={centred(PLUS_SHEET.x + 68, 9, 9)} class="videopac-print">
        <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="#3d4347" stroke-width="1.6">
          <circle cx="10" cy="10" r="9" /><path d="M10 5.5V14.5" />
        </svg>
      </SceneElement>
      <SceneElement box={centred(PLUS_SHEET.x + 88, 62, 12.4)} class="videopac-print">
        <svg viewBox="0 0 800 160" role="img" aria-label="Philips" fill="#22282a"><path d={PHILIPS} /></svg>
      </SceneElement>
      <SceneElement box={centred(PLUS_SHEET.x + 164, 13, 16.5)} class="videopac-print">
        <PhilipsShield colour="#4b5154" />
      </SceneElement>
      <SceneElement box={{ x: PLUS_SHEET.x + 190, y: 4, width: 134, height: 46 }} class="videopac-plus-recess">
        <div class="videopac-slot" />
      </SceneElement>
      <SceneElement box={centred(right, 142, 21)} class="videopac-print">
        <svg viewBox="0 -4 784 116" role="img" aria-label="Videopac+">
          <g fill="#22282a">
            <For each={VIDEOPAC}>{([ch, x]) => <path d={STENCIL[ch][1]} transform={`translate(${x} 0) scale(0.93 1)`} />}</For>
          </g>
          <path d={CROSS} transform="translate(674 -2)" fill="none" stroke="#22282a" stroke-width="4" />
        </svg>
      </SceneElement>
      <SceneElement box={centred(right + 148, 82, 18.4)} class="videopac-print">
        <svg viewBox="0 0 447 100" role="img" aria-label="G7400" fill="#c9102f">
          <path d={G} transform="scale(0.93 1)" /><path d={SEVEN + FOUR} />
          <For each={[238, 346]}>{x => <path d={ZERO} transform={`translate(${x}) scale(0.98 1)`} />}</For>
        </svg>
      </SceneElement>
    </>
  );
}
