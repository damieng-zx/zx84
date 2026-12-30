/**
 * The host pointer as a light gun or pen: while one is plugged in, pointing at
 * the screen aims it and the main button, or a finger, pulls a gun's trigger.
 */

import { bendPoint } from '@/display/tube-bend.ts';
import { aimLightSensor, setLightSensorTrigger } from '@/shell/media.ts';
import { screenCurve } from '@/shell/settings.ts';
import { machineCaps } from '@/state/machine-caps.ts';
import { lightSensor } from '@/store/settings.ts';

/** The gun or pen plugged into this machine, or undefined (reactive). The saved
 *  choice can name one the current model has no socket for. */
export function fittedLightSensor() {
  return machineCaps().lightSensorTypes?.find(type => type.id === lightSensor());
}

/** The place in the picture under a pointer, or null off the edge of it. */
export function aimPoint(
  e: { clientX: number; clientY: number }, canvas: HTMLElement,
  curve: { curvature: number; tubeShape: number },
): { x: number; y: number } | null {
  // The canvas has a CSS border, which is not part of the picture.
  const box = canvas.getBoundingClientRect();
  const p = bendPoint(
    (e.clientX - box.left - canvas.clientLeft) / canvas.clientWidth,
    (e.clientY - box.top - canvas.clientTop) / canvas.clientHeight,
    curve.curvature, curve.tubeShape,
  );
  return p.x >= 0 && p.x < 1 && p.y >= 0 && p.y < 1 ? p : null;
}

/** Listen on the element round the screen canvas, which outlives the canvas (a
 *  change of renderer replaces that). Returns the undo. */
export function attachLightSensorPointer(wrap: HTMLElement): () => void {
  let pulled = false;

  function release(): void {
    if (!pulled) return;
    pulled = false;
    setLightSensorTrigger(false);
  }

  function onUp(e: PointerEvent): void {
    release();
    if (e.pointerType === 'touch' && fittedLightSensor()?.kind === 'pen') aimLightSensor(null);
  }

  function aim(e: PointerEvent): boolean {
    // A captured mouse belongs to the machine's mouse. The picture viewer and
    // the text overlay lie over the canvas and take their own clicks.
    const canvas = e.target;
    if (!fittedLightSensor() || document.pointerLockElement) return false;
    if (!(canvas instanceof HTMLCanvasElement) || canvas.id !== 'screen') return false;
    aimLightSensor(aimPoint(e, canvas, screenCurve()));
    return true;
  }

  function onDown(e: PointerEvent): void {
    if (e.button !== 0 || !e.isPrimary || !aim(e)) return;
    pulled = true;
    setLightSensorTrigger(true);
  }

  function onMove(e: PointerEvent): void {
    if (e.isPrimary) aim(e);
  }

  // A finger leaves the screen as it lifts, while a gun game is still looking for
  // the shot, so only a mouse or stylus turns a gun away. onUp lifts a pen.
  function onLeave(e: PointerEvent): void {
    if (e.pointerType !== 'touch' && fittedLightSensor()) aimLightSensor(null);
  }

  wrap.addEventListener('pointerdown', onDown);
  wrap.addEventListener('pointermove', onMove);
  wrap.addEventListener('pointerleave', onLeave);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  window.addEventListener('blur', release);
  return () => {
    release();
    wrap.removeEventListener('pointerdown', onDown);
    wrap.removeEventListener('pointermove', onMove);
    wrap.removeEventListener('pointerleave', onLeave);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    window.removeEventListener('blur', release);
  };
}
