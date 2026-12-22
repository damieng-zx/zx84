/**
 * Sinclair's squared lettering, on the machines that carried it: the Spectrums,
 * and the Timex plates, which put TIMEX in blue on a black cell
 * beside the model name on a pale one. Traced from photographs.
 */

import { Match, Switch } from 'solid-js';
import { StrokeText, type Alphabet } from './stroke-lettering.tsx';

/** Letters built from 15-unit squares, a hairline apart; `i` and `l` rise 5 more. */
const WORDMARK = [
  'M0 5H25.5V9.2H4.7V10.2H25.5V20H0V15.7H20.5V14.7H0Z',             // s
  'M26.3 5.3H31.2V20H26.3Z M26.3 .4H31.2V4.5H26.3Z',                 // i
  'M32.1 5H56.8V20H52V9.4H36.9V20H32.1Z',                            // n
  'M57.7 5H82.9V9.2H62.5V15.8H82.9V20H57.7Z',                        // c
  'M83.8 .4H88.7V20H83.8Z',                                          // l
  'M89.6 5H114.2V20H89.6V10.2H109.4V9.2H89.6Z M94.2 14.7V15.7H109.4V14.7Z', // a
  'M115.1 5.3H120V20H115.1Z M115.1 .4H120V4.5H115.1Z',               // i
  'M120.9 5H145.6V9.4H125.8V20H120.9Z',                              // r
].join(' ');

/** `moulded` is the wordmark raised in the plastic of the case, not printed. */
export function SinclairWordmark(props: { moulded?: boolean }) {
  return (
    <svg
      class="sinclair-wordmark"
      classList={{ 'sinclair-wordmark--moulded': props.moulded }}
      viewBox="0 0 145.6 20"
      role="img"
      aria-label="sinclair"
    >
      <path d={WORDMARK} fill-rule="evenodd" />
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

const TIMEX = 'M0 0H52M26 0V47 M70 -4V47 M92 47V0L121 30L150 0V47 '
  + 'M213 0H172V43H213M172 21H208 M226 0L272 43M272 0L226 43';

function TimexMark(props: { x: number; y: number; scale: number; weight: number }) {
  return (
    <path
      class="timex-plate__timex"
      d={TIMEX}
      transform={`translate(${props.x} ${props.y}) scale(${props.scale})`}
      stroke-width={props.weight}
    />
  );
}

export type TimexModel = '2048' | '2068' | '1500' | '1000';

/** The nameplate at the top left of a Timex case. It is 14.4
 *  units high on a scale where the 2048's is 187 wide and the others 172. */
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
      <Match when={props.model !== '2048'}>
        <svg
          class="timex-plate timex-plate--sinclair"
          viewBox="0 0 172 14.4"
          role="img"
          aria-label={`TIMEX sinclair ${props.model}`}
        >
          <rect class="timex-plate__edge" x=".4" y=".4" width="171.2" height="13.6" />
          <rect class="timex-plate__maker" x="1.2" y="1.2" width="50.4" height="12" />
          <TimexMark x={6.5} y={4.1} scale={0.145} weight={9} />
          <path
            d={WORDMARK}
            fill="#101114"
            fill-rule="evenodd"
            transform="translate(58.5 2.5) scale(.445)"
          />
          <StrokeText
            text={props.model}
            alphabet={SQUARED}
            x={props.model[0] === '1' ? 133 : 128.5}
            y={5.3}
            scale={0.62}
            weight={2.3}
            tracking={4.4}
            colour="#101114"
          />
        </svg>
      </Match>
    </Switch>
  );
}
