/**
 * The SC-3000's rubber keyboard: each cap stands in a printed plate that carries
 * its BASIC keyword. The case above has the name over a row of vents.
 */

import { For, Show, createMemo, onCleanup } from 'solid-js';
import { StrokeText, type Alphabet } from '@/machines/shared/ui/stroke-lettering.tsx';
import { currentModel } from '@/state/machine-state.ts';
import { KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { Pane } from '@/ui/components/Pane.tsx';
import { useLatchKeyboard } from '@/ui/keyboard/latch-keyboard.ts';
import { activeSg1000 } from '../active.ts';
import { CapGraphics } from './graphics.tsx';
import { SG_GROOVE, SG_POWER_PLATE, SG_SCENE, sgCaps, type SgCap } from './layout.ts';
import './keyboard.css';

const TOP = 58;

/** Sega's wide capitals, 20 by 14, and the squared figures of the model name. */
const SEGA: Alphabet = {
  S: { d: 'M20 1H6Q1 1 1 4.2T6 7.4H14Q19 7.4 19 10.6T14 13.8H-1', width: 20 },
  E: { d: 'M20 1H7Q1 1 1 7.4T7 13.8H20M4 7.4H20', width: 20 },
  G: { d: 'M20 1H7Q1 1 1 7.4T7 13.8H19V7.4H10', width: 20 },
  A: { d: 'M0 14L9 1.6Q10.5 0 12 1.6L22 14M12.5 11H18', width: 22 },
};
const MODEL: Alphabet = {
  S: { d: 'M13 0H2Q0 0 0 2V3Q0 5 2 5H11Q13 5 13 7V8Q13 10 11 10H0', width: 13 },
  C: { d: 'M13 0H2Q0 0 0 2V8Q0 10 2 10H13', width: 13 },
  '-': { d: 'M0 5H4', width: 4 },
  3: { d: 'M0 0H11Q13 0 13 2V8Q13 10 11 10H0M4 5H13', width: 13 },
  0: { d: 'M2 0H11Q13 0 13 2V8Q13 10 11 10H2Q0 10 0 8V2Q0 0 2 0Z', width: 13 },
};

function CaseTop() {
  return (
    <svg viewBox={`0 0 ${SG_SCENE.width} ${TOP}`} role="img" aria-label="SEGA SC-3000 Personal Computer">
      <StrokeText text="SEGA" alphabet={SEGA} x={13} y={8} scale={0.72} weight={5.6} tracking={5} colour="#1f8fc9" />
      <StrokeText text="SEGA" alphabet={SEGA} x={13} y={8} scale={0.72} weight={0.9} tracking={5} colour="#15313f" />
      <StrokeText text="SC-3000" alphabet={MODEL} x={96} y={6} scale={0.62} weight={2.7} tracking={5} colour="#e4e6e4" round />
      <text x="95" y="21.4" fill="#e4e6e4" font-family="Helvetica, Arial, sans-serif" font-size="8.2" font-weight="700"
        textLength="66" lengthAdjust="spacingAndGlyphs">Personal Computer</text>
      <For each={[0, 1, 2, 3, 4]}>{i => <>
        <path d={`M12 ${29 + i * 4.6}H${SG_SCENE.width - 12}`} stroke="#05080b" stroke-width="2.2" />
        <path d={`M12 ${30.6 + i * 4.6}H${SG_SCENE.width - 12}`} stroke="#3a4650" stroke-width=".6" />
      </>}</For>
    </svg>
  );
}

function Groove() {
  const { left, right, bottom } = SG_GROOVE;
  return (
    <svg viewBox={`0 0 ${SG_SCENE.width} ${SG_SCENE.height}`} aria-hidden="true">
      <path d={`M${left} 0V${bottom}H${right}V0`} fill="none" stroke="#050a0e" stroke-width="1.6" />
      <path d={`M${left} ${bottom + 1.2}H${right}`} stroke="#2c3b46" stroke-width=".6" />
    </svg>
  );
}

function Cap(props: { cap: SgCap; kana: boolean; down: boolean; onDown(): void; onUp(): void }) {
  const cap = props.cap;
  const label = () => cap.id === 'space' ? 'Space' : cap.main.replace('\n', ' ') || cap.id;
  return (
    <SceneKey
      box={cap.box} label={label()} pressed={props.down}
      class={`sc3000-key sc3000-key--${cap.style}${cap.main.includes('\n') ? ' sc3000-key--lines' : ''}${/^[←↑→↓]$/.test(cap.main) ? ' sc3000-key--arrow' : ''} sc3000-key--${cap.id.replace(/\W/g, '')}`}
      onDown={props.onDown} onUp={props.onUp}
    >
      <Show when={cap.plate}>
        <span class="sc3000-key__plate" classList={{ 'sc3000-key__plate--long': cap.plate!.length > 6 }}>{cap.plate}</span>
      </Show>
      <span class="sc3000-key__cap">
        <Show when={cap.shift}><span class="sc3000-key__shift">{cap.shift}</span></Show>
        <span class="sc3000-key__main" classList={{ 'sc3000-key__main--small': /^[@¥]$/.test(cap.main) }}><For each={cap.main.replace('^', '∧').split('\n')}>{line => <span>{line}</span>}</For></span>
        <Show when={cap.second}><span class="sc3000-key__second" classList={{ 'sc3000-key__second--sound': /[゛゜]/.test(cap.second!) }} lang={props.kana ? 'ja' : undefined}>{cap.second}</span></Show>
        <Show when={cap.mark}>{mark => (
          <span class="sc3000-key__mark" lang="ja" style={{ '--x': mark().x, '--y': mark().y }}>{mark().text}</span>
        )}</Show>
        <Show when={cap.graphics}>{names => <CapGraphics names={names()} />}</Show>
      </span>
    </SceneKey>
  );
}

export function KeyboardPane() {
  const keys = useLatchKeyboard({
    keyboard: () => activeSg1000()?.keyboard ?? null,
    rows: kb => kb.rows,
    setKey: (kb, row, column, down) => kb.setKey([row, column], down),
    rowCount: 7, released: 0, activeLow: false,
  });
  const exported = () => currentModel() === 'sc3000-pal';
  const caps = createMemo(() => sgCaps(exported()));
  // A key held as the pane closes, or as the window loses the pointer, goes up.
  const held = new Set<SgCap>();
  const down = (cap: SgCap): void => {
    if (cap.style === 'reset') { activeSg1000()?.pressPause(); return; }
    if (!cap.latch) held.add(cap);
    keys.onDown(cap.cells, cap.latch);
  };
  const up = (cap: SgCap): void => {
    if (held.delete(cap)) keys.onUp(cap.cells);
  };
  const letGo = (): void => { for (const cap of held) up(cap); };
  window.addEventListener('blur', letGo);
  onCleanup(() => { window.removeEventListener('blur', letGo); letGo(); });

  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        class="sc3000-board" width={SG_SCENE.width} height={SG_SCENE.height} label="Sega SC-3000 keyboard"
        surround={{ top: TOP, trim: (
          <SceneElement box={{ x: 0, y: 0, width: SG_SCENE.width, height: TOP }} class="case-plate"><CaseTop /></SceneElement>
        ) }}
      >
        <SceneElement box={{ x: 0, y: 0, ...SG_SCENE }} class="case-plate"><Groove /></SceneElement>
        <SceneElement box={SG_POWER_PLATE} class="sc3000-power"><span>POWER</span></SceneElement>
        <For each={caps()}>
          {cap => <Cap cap={cap} kana={!exported()} down={keys.isDown(cap.cells)} onDown={() => down(cap)} onUp={() => up(cap)} />}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
