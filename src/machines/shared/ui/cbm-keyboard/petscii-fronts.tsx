/**
 * The graphics characters printed on the fronts of Commodore caps: on the left
 * what the C= key gives with that key, on the right what SHIFT gives, each in a
 * thin square. Which character goes with which key is the machine's own keyboard
 * decoding (KERNAL 901227-03, checked against the character ROM), and how they
 * are drawn follows photographs of a C64 and a 128.
 *
 * A character is drawn in its 8 by 8 cell: `fill` is solid, `line` is a stroke
 * and `check` an area of the half-tone.
 */

import { For, Show } from 'solid-js';

export interface FrontGraphic {
  readonly fill?: string;
  readonly line?: string;
  /** Top left corner and size of an area of half-tone. */
  readonly check?: readonly [x: number, y: number, width: number, height: number];
}

const fill = (d: string): FrontGraphic => ({ fill: d });
const line = (d: string): FrontGraphic => ({ line: d });
/** Bars down or along one edge of the cell, `n` pixels of eight thick. */
const top = (n: number) => fill(`M0 0H8V${n}H0Z`);
const bottom = (n: number) => fill(`M0 ${8 - n}H8V8H0Z`);
const left = (n: number) => fill(`M0 0H${n}V8H0Z`);
const right = (n: number) => fill(`M${8 - n} 0H8V8H${8 - n}Z`);
const across = (y: number) => line(`M0 ${y}H8`);
const down = (x: number) => line(`M${x} 0V8`);

/** By cap id: `[with C=, with SHIFT]`. */
export const PETSCII_FRONTS: Readonly<Record<string, readonly [FrontGraphic, FrontGraphic]>> = {
  '+': [{ check: [0, 0, 8, 8] }, line('M4 0V8M0 4H8')],
  '-': [{ check: [0, 0, 4, 8] }, down(4)],
  pound: [{ check: [0, 4, 8, 4] }, fill('M0 0H8L0 8Z')],
  '@': [bottom(1), fill('M6 0H8V8H0V6H6Z')],
  '*': [fill('M0 0H8V8Z'), across(4)],
  a: [line('M8 4H4V8'), fill('M4 .4C4.8 2.2 7.4 3.4 7.4 5.1C7.4 6.6 5.3 6.9 4.5 5.7L5 7.6H3L3.5 5.7C2.7 6.9 .6 6.6 .6 5.1C.6 3.4 3.2 2.2 4 .4Z')],
  b: [fill('M0 0H4V8H8V4H0Z'), down(4)],
  c: [fill('M4 0H8V4H4Z'), across(4)],
  d: [fill('M4 4H8V8H4Z'), across(3)],
  e: [line('M0 4H8M4 0V4'), across(2)],
  f: [fill('M0 4H4V8H0Z'), across(5)],
  g: [left(1), down(3)],
  h: [left(2), down(5)],
  i: [bottom(4), line('M0 4A4 4 0 0 1 4 8')],
  j: [left(3), line('M4 0A4 4 0 0 0 8 4')],
  k: [left(4), line('M4 0A4 4 0 0 1 0 4')],
  l: [right(3), fill('M0 0H2V6H8V8H0Z')],
  m: [right(1), line('M0 0L8 8')],
  n: [right(2), line('M0 8L8 0')],
  o: [bottom(3), fill('M0 0H8V2H2V8H0Z')],
  p: [bottom(2), fill('M0 0H8V8H6V2H0Z')],
  q: [line('M4 0V8M4 4H8'), fill('M4 1A3 3 0 0 1 4 7A3 3 0 0 1 4 1Z')],
  r: [line('M0 4H8M4 4V8'), across(6)],
  s: [line('M0 4H4V8'), fill('M4 7.4C3 5.9 .6 4.6 .6 2.6C.6 .5 3.2 .3 4 2.2C4.8 .3 7.4 .5 7.4 2.6C7.4 4.6 5 5.9 4 7.4Z')],
  t: [top(1), down(2)],
  u: [top(3), line('M4 8A4 4 0 0 1 8 4')],
  v: [fill('M0 0H4V4H0Z'), line('M0 0L8 8M0 8L8 0')],
  w: [line('M4 0V8M0 4H4'), line('M4 1.4A2.6 2.6 0 0 1 4 6.6A2.6 2.6 0 0 1 4 1.4Z')],
  x: [line('M4 0V4H0'), fill('M4 .5A1.7 1.7 0 0 1 5.3 3.2A1.7 1.7 0 1 1 4.7 5.6L5.1 7.6H2.9L3.3 5.6A1.7 1.7 0 1 1 2.7 3.2A1.7 1.7 0 0 1 4 .5Z')],
  y: [top(2), down(6)],
  z: [line('M4 0V4H8'), fill('M4 .5L7.4 4L4 7.5L.6 4Z')],
};

/** Keys whose SHIFT character is a shape on its own: the Plus/4 leaves off its square. */
const SHAPES: ReadonlySet<string> = new Set(['a', 'q', 's', 'w', 'x', 'z']);

/** The half-tone's dark and light pixels, as squares of one path. */
function halftone([x, y, width, height]: readonly [number, number, number, number]): string {
  let d = '';
  for (let j = 0; j < height; j++) {
    for (let i = (x + y + j) % 2; i < width; i += 2) d += `M${x + i} ${y + j}h1v1h-1Z`;
  }
  return d;
}

/** One character in its 8 by 8 cell, without the square round it. */
export function GraphicCell(props: { graphic: FrontGraphic }) {
  return (
    <>
      <Show when={props.graphic.fill}><path d={props.graphic.fill} fill="currentColor" /></Show>
      <Show when={props.graphic.check}>{(area) => <path d={halftone(area())} fill="currentColor" />}</Show>
      <Show when={props.graphic.line}><path d={props.graphic.line} fill="none" stroke="currentColor" stroke-width="1" /></Show>
    </>
  );
}

/** The pair on the front of cap `id`, or nothing if its front is bare. */
export function PetsciiFront(props: { id: string; class: string }) {
  return (
    <Show when={PETSCII_FRONTS[props.id]}>
      {(pair) => (
        <svg class={props.class} viewBox="-0.6 -0.6 20.2 9.2" aria-hidden="true">
          <For each={pair()}>
            {(graphic, i) => (
              <g transform={`translate(${i() * 11} 0)`}>
                <GraphicCell graphic={graphic} />
                <rect class={i() && SHAPES.has(props.id) ? 'petscii-front__shape-frame' : undefined} width="8" height="8" fill="none" stroke="currentColor" stroke-width=".9" />
              </g>
            )}
          </For>
        </svg>
      )}
    </Show>
  );
}
