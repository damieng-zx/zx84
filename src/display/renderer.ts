/**
 * Screen renderer interface — implemented by WebGLRenderer and CanvasRenderer.
 */

import type { ScreenLook } from '@/display/look.ts';
import type { Recolor } from '@/display/recolor.ts';

export interface IScreenRenderer {
  canvas: HTMLCanvasElement;
  scale: number;
  /** A paused machine need only present again for changed settings or animation. */
  readonly needsRefresh?: boolean;
  /** Changes on every updateTexture call, including a cache hit. When supplied,
   *  the frame loop can tell whether TEXT already submitted the final picture. */
  readonly submissionId?: number;
  /** Show a frame. `recolored` says it has been through the `setRecolor`
   *  palette already (a frame blend, which must be mixed after it). */
  updateTexture(pixels: Uint8Array, recolored?: boolean): void;
  resize(width: number, height: number): void;
  /** Display only a sub-rectangle (in source pixels) of the frame buffer,
   *  scaled to fill the canvas — used for CPC border cropping. */
  setViewport(x: number, y: number, w: number, h: number): void;
  setScale(scale: number): void;
  /** Width of a buffer pixel relative to its height (see the descriptor);
   *  a machine whose geometry changes at runtime updates it. */
  setPixelAspectX(v: number): void;
  /** Buffer pixels per displayed pixel at scale 1, vertically (default 1). A
   *  buffer drawn at two lines per scanline sets 2 so the display scale still
   *  means "N× the normal picture"; the scale must then be a multiple of it
   *  to stay pixel-exact. */
  setOversample(n: number): void;
  /** Set everything about the picture beyond its pixels and size. The Canvas
   *  renderer can show only a monochrome phosphor. */
  setLook(look: ScreenLook): void;
  /** Show frames in the colours of a loaded palette, or null for their own. */
  setRecolor(recolor: Recolor | null): void;
  /** Release GPU/context resources owned by this renderer. Optional — the
   *  Canvas2D renderer needs no explicit teardown. Pass `{ loseContext: true }`
   *  only when the canvas itself is being discarded: forcing the context lost
   *  on a canvas that will be re-used (e.g. a model switch) would poison the
   *  very context the next renderer obtains from it. */
  dispose?(options?: { loseContext?: boolean }): void;
}
