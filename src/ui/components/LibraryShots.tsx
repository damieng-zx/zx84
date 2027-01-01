import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js';
import { libraryShotUrl, type LibraryShot } from '@/library/library-source.ts';
import { entryForModel } from '@/machines/registry.ts';
import type { MachineModel } from '@/models.ts';
import { fitShot, screenOfSize } from './shot-fit.ts';

const NAMES: Readonly<Record<LibraryShot, string>> = { loading: 'loading screen', running: 'running' };
const SLIDE_MS = 5000;

/**
 * A title's pictures in the space of one. They slide by themselves until one is
 * clicked: that shows the next and leaves the rest to the user. A picture that
 * cannot be had is left out. With `models`, those the pictures may be of, each is
 * shown in the shape of its model's screen; without, pixel for pixel.
 */
export function LibraryShots(props: { library: string; id: string; title: string; shots: readonly LibraryShot[]; models?: readonly string[] }) {
  const [loaded, setLoaded] = createSignal<ReadonlySet<LibraryShot>>(new Set());
  const [missing, setMissing] = createSignal<ReadonlySet<LibraryShot>>(new Set());
  const [position, setPosition] = createSignal(0);
  const [sliding, setSliding] = createSignal(!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const shots = createMemo(() => props.shots.filter(shot => !missing().has(shot)));
  const current = () => position() % shots().length;
  const several = () => shots().length > 1;
  const ready = () => several() && shots().every(shot => loaded().has(shot));

  createEffect(() => {
    if (!sliding() || !ready()) return;
    const timer = setInterval(() => setPosition(at => at + 1), SLIDE_MS);
    onCleanup(() => clearInterval(timer));
  });

  const screens = createMemo(() => (props.models ?? []).map(model => entryForModel(model as MachineModel).descriptor(model as never).screen));
  const tall = () => screens().some(screen => screen.activeHeight > screen.activeWidth * screen.pixelAspectX);

  function show(shot: LibraryShot, image: HTMLImageElement): void {
    const screen = screenOfSize(screens(), image.naturalWidth, image.naturalHeight);
    const frame = image.parentElement;
    if (screen && frame) {
      const { width, height, left, top, exact } = fitShot(screen, frame.clientWidth, frame.clientHeight);
      Object.assign(image.style, {
        position: 'absolute', objectFit: 'fill', imageRendering: exact ? 'pixelated' : 'auto',
        width: `${width}px`, height: `${height}px`, left: `${left}px`, top: `${top}px`,
      });
    }
    setLoaded(set => new Set([...set, shot]));
  }

  const next = () => { setSliding(false); setPosition(current() + 1); };

  return (
    <Show when={shots().length > 0}>
      <button
        type="button" class="library-shot library-slides" classList={{ tall: tall() }} disabled={!several()}
        title={several() ? 'Next picture' : undefined} onClick={next}
      >
        <div class="library-slides-strip" style={{ transform: `translateX(${-100 * current()}%)` }}>
          <For each={shots()}>
            {shot => (
              <div class="library-slide">
                <img
                  class="library-shot-canvas"
                  crossOrigin="anonymous" /* the page's embedder policy refuses it otherwise */
                  src={libraryShotUrl(props.library, shot, props.id)}
                  alt={`${props.title}, ${NAMES[shot]}`}
                  onLoad={event => show(shot, event.currentTarget)}
                  onError={() => setMissing(set => new Set([...set, shot]))}
                />
                <Show when={!loaded().has(shot)}><div class="library-shot-empty">Loading…</div></Show>
              </div>
            )}
          </For>
        </div>
        <Show when={several()}>
          <div class="library-slides-dots" aria-hidden="true">
            <For each={shots()}>{(_, i) => <span classList={{ current: i() === current() }} />}</For>
          </div>
        </Show>
      </button>
    </Show>
  );
}
