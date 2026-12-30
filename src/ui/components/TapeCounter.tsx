/**
 * The mechanical counter of a cassette recorder: three numbered drums behind a
 * window, and the button that rewinds the tape and so takes them back to 000.
 *
 * Each drum is a real one, ten faces round a cylinder, so the numbers curve
 * away at the top and bottom of the window as they turn. The drums are geared,
 * not stepped: units turn with the tape and carry the others round (see
 * counterWheels), so the counter can come to rest between two numbers.
 *
 * It follows the tape. When the tape is moved a long way at once (a block
 * picked from the list, a rewind, a block loaded by the ROM trap) the drums run
 * up to speed and wind there, as they would on a deck, instead of jumping. The
 * reset button is not geared: it knocks every drum straight to 0 at once.
 */

import { For, createEffect, onCleanup } from 'solid-js';
import { counterReading, counterWheels, wrapCounter } from '@/media/tape/tape-counter.ts';
import { tapeRewind } from '@/shell/media.ts';
import { tapeSeconds } from '@/state/tape-state.ts';
import { SNAP_SECONDS, snapDrum, windCounter } from '@/ui/tape-wind.ts';

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
/** Turn between two numbers on a drum, in degrees. */
const FACE = 360 / DIGITS.length;
/** Places a second past which a drum's numbers smear. */
const SMEAR_FROM = 12;

export function TapeCounter() {
  const drums: HTMLDivElement[] = [];
  const target = () => counterReading(tapeSeconds());
  const label = () => String(Math.floor(wrapCounter(target()))).padStart(3, '0');

  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  let shown = target();
  let speed = 0;
  let frame = 0;
  let last = 0;
  /** Where the drums stood when the reset button was pressed, until they are home. */
  let snap: { from: number[]; start: number } | null = null;

  function turn(places: number[]): void {
    places.forEach((at, i) => {
      const drum = drums[i];
      drum.style.transform = `translateZ(calc(-1 * var(--drum-radius))) rotateX(${at * FACE}deg)`;
      drum.classList.toggle('smeared', Math.abs(speed) / 10 ** (2 - i) > SMEAR_FROM);
    });
  }

  function draw(): void {
    // Without the winding there is no sense in stopping between numbers either.
    turn(counterWheels(still.matches ? Math.floor(shown) : shown));
  }

  function run(): void {
    if (frame !== 0) return;
    last = performance.now();
    frame = requestAnimationFrame(step);
  }

  function reset(): void {
    if (!still.matches) {
      const now = performance.now();
      const from = snap
        ? snap.from.map(at => snapDrum(at, (now - snap!.start) / 1000) % 10)
        : counterWheels(shown);
      snap = { from, start: now };
      shown = 0;
      speed = 0;
      run();
    }
    tapeRewind();
  }

  function step(now: number): void {
    if (snap) {
      const seconds = (now - snap.start) / 1000;
      turn(snap.from.map(at => snapDrum(at, seconds)));
      if (seconds >= SNAP_SECONDS) snap = null;
      last = now;
      frame = requestAnimationFrame(step);
      return;
    }
    const wound = windCounter(shown, speed, target(), (now - last) / 1000);
    last = now;
    shown = wound.value;
    speed = wound.speed;
    draw();
    frame = shown === target() ? 0 : requestAnimationFrame(step);
  }

  createEffect(() => {
    const to = target();
    if (still.matches) {
      shown = to;
      speed = 0;
      draw();
    } else {
      run();
    }
  });
  onCleanup(() => cancelAnimationFrame(frame));

  return (
    <div class="tape-counter">
      <div class="tape-counter-window" role="img" aria-label={`Tape counter ${label()}`} title="Tape counter">
        <For each={[0, 1, 2]}>{i => (
          <div class="tape-counter-slot">
            <div class="tape-counter-drum" ref={el => { drums[i] = el; }}>
              <For each={DIGITS}>{d => (
                <span style={{ transform: `rotateX(${-d * FACE}deg) translateZ(var(--drum-radius))` }}>{d}</span>
              )}</For>
            </div>
          </div>
        )}</For>
      </div>
      <button
        type="button"
        class="tape-counter-reset"
        title="Rewind to the start"
        aria-label="Rewind to the start"
        onClick={reset}
      />
    </div>
  );
}
