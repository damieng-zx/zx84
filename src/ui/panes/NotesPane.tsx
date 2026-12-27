/**
 * Music notes: what each of the sound chip's channels is playing, named, and on a
 * piano keyboard with the last second or so rising from it.
 *
 * The notes come from the chip's registers, not from listening to it. Like the
 * analyzer it only runs while it can be seen: folded or hidden, the machine
 * takes nothing down.
 */

import { createEffect, createSignal, onCleanup, Index, Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { isFolded } from '@/ui/panes.ts';
import { machine } from '@/shell/context.ts';
import { readChannel, SILENT_READOUT, type ChannelReadout } from '@/ui/notes/readout.ts';
import { channelColor, NoteRoll } from '@/ui/notes/roll.ts';

const PANE_ID = 'notes-panel';
const NO_NAMES: readonly string[] = [];

export function NotesPane() {
  let canvas!: HTMLCanvasElement;
  const [names, setNames] = createSignal(NO_NAMES);
  const [readouts, setReadouts] = createSignal<readonly ChannelReadout[]>([]);
  /** Known only once the machine has run a frame. */
  const [unavailable, setUnavailable] = createSignal(false);

  /** Run the display until the enclosing effect is next cleaned up. */
  function run(): void {
    const roll = new NoteRoll(canvas);
    let dpr = 0;
    let followed = machine;
    let shown = -1;

    const fit = () => {
      dpr = devicePixelRatio;
      roll.resize(Math.round(canvas.clientWidth * dpr), Math.round(canvas.clientHeight * dpr), dpr);
    };
    const frame = () => {
      rafId = requestAnimationFrame(frame);
      if (dpr !== devicePixelRatio) fit();   // browser zoom, or another monitor
      if (followed !== machine) {
        followed?.followNotes(false);
        followed = machine;
        shown = -1;
      }
      followed?.followNotes(true);
      const history = followed?.noteHistory ?? null;
      setNames(history?.names ?? NO_NAMES);
      setUnavailable(history !== null && history.started && history.names.length === 0);
      if (history && history.frames !== shown) {
        shown = history.frames;
        setReadouts(history.names.map((_, i) => readChannel(history, i)));
      }
      roll.draw(history);
    };
    let rafId = requestAnimationFrame(frame);
    const observer = new ResizeObserver(fit);
    observer.observe(canvas);

    onCleanup(() => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
      followed?.followNotes(false);
    });
  }

  createEffect(() => { if (!isFolded(PANE_ID)) run(); });

  return (
    <Pane id={PANE_ID} label="Music notes" floatable reorderable>
      <div class="notes-face">
        <div class="notes-channels">
          <Index each={names()}>{(name, i) => {
            const now = () => readouts()[i] ?? SILENT_READOUT;
            return (
              <div class="notes-channel" style={{ '--channel': channelColor(i) }}>
                <span class="notes-note">
                  {now().notes ? `${now().rough ? '~' : ''}${now().notes}` : now().noise ? 'Noise' : '–'}
                </span>
                <span class="notes-name">{name()}</span>
                <span class="notes-extra">
                  {now().cents !== null ? signed(now().cents!) : ''}
                  {now().notes && now().noise ? ' + noise' : ''}
                </span>
                <span class="notes-level"><span style={{ width: `${Math.round(now().level * 100)}%` }} /></span>
              </div>
            );
          }}</Index>
          <Show when={unavailable()}>
            <span class="notes-none">Notes can't be read from this machine's sound.</span>
          </Show>
        </div>
        <canvas ref={canvas} role="img" aria-label="Piano roll of the notes being played" />
      </div>
    </Pane>
  );
}

function signed(cents: number): string {
  return cents > 0 ? `+${cents}` : cents < 0 ? `−${-cents}` : '±0';
}
