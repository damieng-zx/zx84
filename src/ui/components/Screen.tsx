/**
 * Canvas wrapper for the emulator display + transcribe overlay.
 */

import { createEffect, onCleanup, onMount } from 'solid-js';
import { createOverlayLayout } from './overlay-layout.ts';
import { Toast } from '@/ui/components/Toast.tsx';
import { PictureViewer } from '@/ui/components/PictureViewer.tsx';
import { attachLightSensorPointer, fittedLightSensor } from '@/ui/light-sensor-pointer.ts';
import { machine } from '@/shell/context.ts';
import { setCanvas } from '@/shell/lifecycle.ts';
import { transcribeMode, transcribeHtml, transcribeGrid, transcribeField } from '@/state/activity-state.ts';
import { devicePixelRatio } from '@/state/display-state.ts';
import { machineScreen } from '@/state/machine-caps.ts';
import { renderer, scale, borderSize, ocrFont, ocrLineHeight, ocrTracking, ocrOffsetX, ocrOffsetY, ocrScaleX, ocrScaleY } from '@/store/settings.ts';

// Base font size for the overlay before auto-scaling. The overlay is always
// scaled to fit the active display area, so this absolute value only affects
// measurement precision, not the final rendered size.
const OCR_BASE_FONT_PX = 16;

export function Screen() {
  let canvasRef!: HTMLCanvasElement;
  let overlayRef!: HTMLPreElement;
  let wrapRef!: HTMLDivElement;
  const overlayLayout = createOverlayLayout();
  onCleanup(() => overlayLayout.cancel());
  onMount(() => onCleanup(attachLightSensorPointer(wrapRef)));

  // Browser zoom and OS scaling move this; the keyboards read the same signal.
  const dpr = devicePixelRatio;

  // Re-apply scale when DPR changes
  createEffect(() => {
    dpr(); // track
    if (machine?.display) machine.display.setScale(scale());
  });

  // When renderer changes, create a fresh canvas element.
  createEffect(() => {
    renderer(); // track
    if (!canvasRef) return;
    const fresh = document.createElement('canvas');
    fresh.id = canvasRef.id;
    fresh.className = canvasRef.className;
    canvasRef.replaceWith(fresh);
    canvasRef = fresh;
    setCanvas(fresh);
  });


  // Position the overlay and scale it to cover the active display area (256×192
  // on the Spectrum, 640×200 on the CPC).
  createEffect(() => {
    const mode = transcribeMode();
    transcribeGrid(); // Grid changes require fresh dimensions even if text is unchanged.
    if (mode === 'off') {
      overlayLayout.cancel();
      return;
    }
    if (!machine || !overlayRef || !canvasRef) return;

    const html = transcribeHtml();
    const scl = scale();
    const curDpr = dpr(); // track DPR changes
    const bs = borderSize(); // track border changes
    const ov = overlayRef;
    // The canvas backing buffer is `scale` device pixels per source pixel and
    // its CSS box is that ÷ DPR (see canvas/webgl renderer applyScale), so the
    // active area measures `scale / dpr` CSS pixels per source pixel. The overlay
    // is positioned in CSS pixels, so it must use that same factor to stay
    // aligned with the canvas at fractional DPRs.
    const geom = machineScreen();
    const effectiveScale = scl / (geom.oversample ?? 1) / curDpr;

    // Overlay geometry is machine-agnostic: the descriptor gives the active
    // area's size, its full-border offset, and the horizontal pixel aspect. The
    // border-size setting crops the displayed viewport uniformly (None=0,
    // Small=½, Normal=full border); a buffer point (bx,by) lands at
    // ((bx-viewX)·scale·pax, (by-viewY)·scale) in CSS.
    const frac = bs === 2 ? 1 : bs === 1 ? 0.5 : 0;
    const viewX = Math.round(geom.borderLeft * (1 - frac));
    const viewY = Math.round(geom.borderTop * (1 - frac));
    const pax = geom.pixelAspectX;
    // The text usually fills the active area, but a machine may report a
    // smaller field — the Einstein 256 centres a 192-line grid in its 212-line
    // window — and the overlay has to sit over that, not over the whole area.
    const field = transcribeField() ?? {
      x: geom.borderLeft, y: geom.borderTop,
      width: geom.activeWidth, height: geom.activeHeight,
    };
    const originX = (field.x - viewX) * effectiveScale * pax;
    const originY = (field.y - viewY) * effectiveScale;
    const targetW = field.width * effectiveScale * pax;
    const targetH = field.height * effectiveScale;

    // Apply font settings
    ov.style.fontFamily = ocrFont();
    ov.style.fontSize = OCR_BASE_FONT_PX + 'px';
    ov.style.lineHeight = (ocrLineHeight() / 100).toFixed(2);
    ov.style.letterSpacing = (ocrTracking() / 10).toFixed(1) + 'px';

    // Position with user-adjustable offset
    ov.style.left = (originX + ocrOffsetX()) + 'px';
    ov.style.top = (originY + ocrOffsetY()) + 'px';
    ov.innerHTML = html;

    overlayLayout.update(
      ov, OCR_BASE_FONT_PX + 'px ' + ocrFont(),
      targetW * ocrScaleX() / 100, targetH * ocrScaleY() / 100,
    );
  });

  return (
    <div id="screen-wrap" ref={wrapRef} classList={{ 'light-sensor': !!fittedLightSensor() }}>
      <canvas id="screen" ref={canvasRef} />
      <pre
        id="transcribe-overlay"
        ref={overlayRef}
        class={transcribeMode() !== 'off' ? 'active' : ''}
      />
      <PictureViewer />
      <Toast />
    </div>
  );
}
