/**
 * Sinclair's squared lettering, one drawing for every machine that carried it:
 * the ZX80, the ZX81, the Spectrums, and the Timex plates, which put TIMEX in
 * blue on a black cell beside the model name on a pale one. Traced from
 * photographs.
 */

import './sinclair-lettering.css';
import { createUniqueId, Match, Switch } from 'solid-js';
import { levelBar, StrokeText, type Alphabet } from './stroke-lettering.tsx';

/** Letters built from 15-unit squares, a hairline apart; `i` and `l` rise 5 more.
 *  The slots in the `s` and `a` are a little under half as deep as the bars. */
const WORDMARK = [
  'M0 5H25.5V8.85H4.9V10.55H25.5V20H0V16.15H20.6V14.45H0Z',          // s
  'M26.3 5.3H31.2V20H26.3Z M26.3 .4H31.2V4.5H26.3Z',                 // i
  'M32.1 5H56.8V20H52V8.85H36.9V20H32.1Z',                           // n
  'M57.7 5H82.9V8.85H62.5V16.15H82.9V20H57.7Z',                      // c
  'M83.8 .4H88.7V20H83.8Z',                                          // l
  'M89.6 5H114.2V20H89.6V10.55H109.4V8.85H89.6Z M94.2 14.45V16.15H109.4V14.45Z', // a
  'M115.1 5.3H120V20H115.1Z M115.1 .4H120V4.5H115.1Z',               // i
  'M120.9 5H145.6V8.85H125.8V20H120.9Z',                             // r
].join(' ');

/** The letters alone, 145.6 by 20, to go inside a larger drawing. */
function SinclairLetters(props: { colour: string; transform?: string }) {
  return <path d={WORDMARK} fill={props.colour} fill-rule="evenodd" transform={props.transform} />;
}

/** The name as large as its box allows, from the left. `moulded` is for one
 *  raised in the plastic of the case instead of printed on it. */
export function SinclairWordmark(props: { colour: string; moulded?: boolean }) {
  return (
    <svg
      class="sinclair-wordmark"
      classList={{ 'sinclair-wordmark--moulded': props.moulded }}
      viewBox="0 0 145.6 20"
      preserveAspectRatio="xMinYMid meet"
      role="img"
      aria-label="sinclair"
    >
      <SinclairLetters colour={props.colour} />
    </svg>
  );
}

const sq = (d: string, width = 10) => ({ d, width });

/** The model names' squared capitals and figures, in a 10 by 8 box. */
const SQUARED: Alphabet = {
  C: sq('M10 0H0V8H10'), O: sq('M0 0H10V8H0Z'), M: sq('M0 8V0H10V8M5 0V8'),
  P: sq('M0 8V0H10V5H0'), U: sq('M0 0V8H10V0'), T: sq('M0 0H10M5 0V8'),
  E: sq('M10 0H0V8H10M0 4H8'), R: sq('M0 8V0H8.5V4H10V8M0 4H10'),
  0: sq('M0 0H10V8H0Z'), 1: sq('M0 0H3V8', 3), 2: sq('M0 0H10V4H0V8H10'),
  4: sq('M0 0V5H10M10 0V8'), 5: sq('M10 0H0V4H10V8H0'),
  6: sq('M9 0H0V8H10V4H0'), 8: sq('M1.2 0H8.8V4H10V8H0V4H1.2ZM1.2 4H8.8'),
};

/** TIMEX, 43 tall; its free ends run past that and are trimmed level. */
const TIMEX = 'M0 0H52M26 0V60 M70 -20V60 M92 60V0L121 30L150 0V60 '
  + 'M213 0H172V43H213M172 21H208';
/** The X apart, since its arms are cut level with the other letters' edges. */
const timexX = (weight: number): string => {
  const top = -weight / 2;
  const bottom = 43 + weight / 2;
  return levelBar(226, top, 272, bottom, weight) + levelBar(272, top, 226, bottom, weight);
};

function TimexMark(props: { x: number; y: number; scale: number; weight: number }) {
  const trim = createUniqueId();
  return (
    <g transform={`translate(${props.x} ${props.y}) scale(${props.scale})`}>
      <clipPath id={trim}><rect x="-20" y={-props.weight / 2} width="320" height={43 + props.weight} /></clipPath>
      <path class="timex-plate__timex" d={TIMEX} stroke-width={props.weight} clip-path={`url(#${trim})`} />
      <path class="timex-plate__x" d={timexX(props.weight)} />
    </g>
  );
}

export type TimexModel = '2048' | '2068' | '1500' | '1000';

/** The nameplate at the top left of a Timex case, each on its own scale: the
 *  2048's is 187 by 14.4, the 2068's 172 by 14.4, the 1000's 172 by 15 and the
 *  1500's, which lies in a recess in the case, 190 by 20. */
export function TimexPlate(props: { model: TimexModel }) {
  return (
    <Switch>
      <Match when={props.model === '2048'}>
        <svg class="timex-plate timex-plate--2048" viewBox="0 0 187 14.4" role="img" aria-label="TIMEX COMPUTER 2048">
          <rect class="timex-plate__edge" x=".4" y=".4" width="186.2" height="13.6" />
          <rect class="timex-plate__name" x="56" y="1.6" width="129.4" height="11.2" />
          <TimexMark x={8} y={4} scale={0.15} weight={11} />
          <StrokeText text="COMPUTER 2048" alphabet={SQUARED} x={63} y={4.7} scale={0.62} weight={1.9} tracking={4.2} colour="#101114" />
        </svg>
      </Match>
      <Match when={props.model === '2068'}>
        <svg class="timex-plate timex-plate--sinclair" viewBox="0 0 172 14.4" role="img" aria-label="TIMEX sinclair 2068">
          <rect class="timex-plate__edge" x=".4" y=".4" width="171.2" height="13.6" />
          <rect class="timex-plate__maker" x="1.2" y="1.2" width="50.4" height="12" />
          <TimexMark x={6.5} y={4.1} scale={0.145} weight={9} />
          <SinclairModel x={58.5} y={2.5} scale={0.445} model="2068" modelX={128.5} modelY={5.3} />
        </svg>
      </Match>
      {/* The 1000's and 1500's have a black line all round, rounded at the corners. */}
      <Match when={props.model === '1000'}>
        <svg class="timex-plate timex-plate--sinclair" viewBox="0 0 172 15" role="img" aria-label="TIMEX sinclair 1000">
          <rect x="0" y="0" width="172" height="15" fill="#f3f3f1" />
          <rect x="1.9" y="1.9" width="168.2" height="11.2" rx="1.6" fill="none" stroke="#101114" stroke-width=".7" />
          <path class="timex-plate__maker" d="M49.6 1.6V13.4H3.4A1.8 1.8 0 0 1 1.6 11.6V3.4A1.8 1.8 0 0 1 3.4 1.6Z" />
          <TimexMark x={7.6} y={4.2} scale={0.134} weight={12} />
          <SinclairModel x={59.5} y={2.8} scale={0.43} model="1000" modelX={128.4} modelY={4.9} />
        </svg>
      </Match>
      <Match when={props.model === '1500'}>
        <svg class="timex-plate timex-plate--sinclair" viewBox="0 0 190 20" role="img" aria-label="TIMEX sinclair 1500">
          <rect class="timex-plate__recess" x=".3" y=".3" width="189.4" height="19.4" />
          <rect x="5" y="3.3" width="179.6" height="14" rx="2" fill="none" stroke="#24262a" stroke-width=".9" />
          <path class="timex-plate__maker" d="M58.3 2.9V17.7H7A2.4 2.4 0 0 1 4.6 15.3V5.3A2.4 2.4 0 0 1 7 2.9Z" />
          <TimexMark x={12} y={6.4} scale={0.15} weight={12} />
          <SinclairModel x={66.5} y={5.1} scale={0.475} model="1500" modelX={144.5} modelY={7.8} />
        </svg>
      </Match>
    </Switch>
  );
}

/** `sinclair` and the model's figures, in black. */
function SinclairModel(props: {
  x: number; y: number; scale: number; model: string; modelX: number; modelY: number;
}) {
  return (
    <>
      <SinclairLetters colour="#101114" transform={`translate(${props.x} ${props.y}) scale(${props.scale})`} />
      <StrokeText
        text={props.model}
        alphabet={SQUARED}
        x={props.modelX}
        y={props.modelY}
        scale={props.scale * 1.4}
        weight={2.3}
        tracking={4.4}
        colour="#101114"
      />
    </>
  );
}
