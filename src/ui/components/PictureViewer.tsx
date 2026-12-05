/**
 * Picture viewer: a still image a mount decoded instead of loading (a Spectrum
 * GigaScreen picture), shown over the screen at the display's scale until it
 * is closed (the button, a click on the backdrop, or Escape). The machine runs
 * on underneath, untouched.
 */

import { Show, createEffect, onCleanup } from 'solid-js';
import { viewedPicture, setViewedPicture, cssDisplayScale } from '@/state/display-state.ts';
import { scale } from '@/store/settings.ts';
import type { MountedPicture } from '@/machines/machine.ts';

function PictureCanvas(props: { picture: MountedPicture }) {
  let canvas!: HTMLCanvasElement;

  createEffect(() => {
    const p = props.picture;
    canvas.width = p.width;
    canvas.height = p.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(p.width, p.height);
    img.data.set(p.rgba);
    ctx.putImageData(img, 0, 0);
    const s = cssDisplayScale(scale());
    canvas.style.width = `${p.width * s * (p.pixelAspect ?? 1)}px`;
    canvas.style.height = `${p.height * s}px`;
  });

  return <canvas ref={canvas} />;
}

export function PictureViewer() {
  const close = () => setViewedPicture(null);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && viewedPicture()) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  // Capture phase, so Escape closes the viewer before the emulator's keyboard sees it.
  window.addEventListener('keydown', onKey, true);
  onCleanup(() => window.removeEventListener('keydown', onKey, true));

  return (
    <Show when={viewedPicture()}>
      {(picture) => (
        <div
          class="picture-viewer"
          role="dialog"
          aria-label={picture().title}
          onClick={(e) => { if (e.target === e.currentTarget) close(); }}
        >
          <PictureCanvas picture={picture()} />
          <div class="picture-viewer-bar">
            <span>{picture().title}</span>
            <button type="button" onClick={close}>Close</button>
          </div>
        </div>
      )}
    </Show>
  );
}
