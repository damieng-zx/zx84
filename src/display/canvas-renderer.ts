/**
 * Canvas 2D display renderer — pixel-perfect nearest-neighbor scaling.
 *
 * For narrow pixels, filter across each row before the nearest-neighbour
 * blit. Other aspect corrections are handled by the CSS box.
 */

import { backingWidth, resampleRows } from './horizontal-filter.ts';
import { FrameCache } from './frame-cache.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { Recolor } from '@/display/recolor.ts';
import type { ScreenLook } from '@/display/look.ts';
import type { PhosphorTint } from '@/display/phosphor.ts';

export class CanvasRenderer implements IScreenRenderer {
  canvas: HTMLCanvasElement;
  scale = 2;
  private frame!: FrameCache;
  private dirty = true;

  private width: number;
  private height: number;
  // Displayed sub-rectangle of the source buffer (border crop). Defaults to the
  // whole buffer; the CPC uses it to trim its fixed-size frame buffer.
  private viewX = 0;
  private viewY = 0;
  private viewW: number;
  private viewH: number;
  private filtered: ImageData | null = null;
  private pixelAspectX: number;
  private oversample = 1;
  // Monochrome phosphor as 0-256 channel multipliers (null = colour).
  private phosphor: PhosphorTint = null;
  private ctx: CanvasRenderingContext2D;
  private offscreen: HTMLCanvasElement;
  private offCtx: CanvasRenderingContext2D;
  private imageData: ImageData;

  constructor(canvas: HTMLCanvasElement, width: number, height: number, pixelAspectX = 1) {
    this.canvas = canvas;
    this.width = width;
    this.height = height;
    this.viewW = width;
    this.viewH = height;
    this.pixelAspectX = pixelAspectX;

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D not supported');
    this.ctx = ctx;

    this.offscreen = document.createElement('canvas');
    this.offscreen.width = width;
    this.offscreen.height = height;
    const offCtx = this.offscreen.getContext('2d', { alpha: false });
    if (!offCtx) throw new Error('Offscreen canvas 2D not supported');
    this.offCtx = offCtx;

    this.imageData = this.offCtx.createImageData(width, height);
    this.resetFrame();

    this.applyScale();
  }

  get needsRefresh(): boolean { return this.dirty; }
  private frameCount = 0;
  get submissionId(): number { return this.frameCount; }

  private resetFrame(): void {
    // A monochrome tint writes different pixels into the image, so only
    // the plain colour path can use it as the previous frame.
    this.frame = new FrameCache(this.phosphor ? new Uint8Array(this.imageData.data.length) : this.imageData.data);
  }

  private applyScale(): void {
    this.dirty = true;
    const dpr = window.devicePixelRatio || 1;
    // "scale" is an integer device-pixel multiple: each emulator pixel maps to
    // exactly `scale` physical pixels, so the image is always pixel-perfect and
    // the steps are even (1,2,3,4). DPR is used ONLY to size the CSS box so that
    // backing device pixels map 1:1 onto physical pixels. Folding DPR into the
    // multiple (the old `round(scale·dpr)`) broke this — at 125% it made the
    // steps jump 1,3,4,5 and any non-integer result blurred the pixels.
    const s = this.scale / this.oversample;
    const w = Math.round(this.viewW * s);
    const h = Math.round(this.viewH * s);
    const output = backingWidth(w, this.pixelAspectX);
    const filter = output !== w;
    if (filter) {
      if (this.filtered?.width !== output || this.filtered.height !== this.viewH) {
        this.filtered = this.offCtx.createImageData(output, this.viewH);
      }
    } else {
      this.filtered = null;
    }
    const bufferWidth = filter ? output : this.width;
    if (this.offscreen.width !== bufferWidth) this.offscreen.width = bufferWidth;
    this.canvas.width = output;
    this.canvas.height = h;
    this.canvas.style.width = ((filter ? output : w * this.pixelAspectX) / dpr) + 'px';
    this.canvas.style.height = (h / dpr) + 'px';
    // Leave filtering to CSS only when it still has to correct the aspect.
    this.canvas.style.imageRendering = filter || this.pixelAspectX === 1 ? 'pixelated' : 'auto';
    this.ctx.imageSmoothingEnabled = false;
  }

  updateTexture(pixels: Uint8Array, recolored = false): void {
    const expected = this.width * this.height * 4;
    if (pixels.length !== expected) {
      throw new Error(`CanvasRenderer.updateTexture: expected ${expected} bytes (${this.width}×${this.height} RGBA), got ${pixels.length}`);
    }
    if (this.recolor && !recolored) pixels = this.recolor.apply(pixels);
    this.frameCount++;
    if (!this.frame.update(pixels) && !this.dirty) return;
    this.dirty = false;
    const tint = this.phosphor;
    if (tint) {
      // Luminance only (Rec. 601, the weights the WebGL pass uses), in the phosphor colour.
      const out = this.imageData.data;
      const tr = tint[0] * 256, tg = tint[1] * 256, tb = tint[2] * 256;
      for (let i = 0; i < expected; i += 4) {
        const y = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
        out[i] = y * tr / 256;
        out[i + 1] = y * tg / 256;
        out[i + 2] = y * tb / 256;
        out[i + 3] = 255;
      }
    }
    if (this.filtered) {
      resampleRows(this.imageData.data, this.width, this.viewX, this.viewY, this.viewW, this.viewH,
        this.filtered.data, this.filtered.width);
    }
    this.offCtx.putImageData(this.filtered ?? this.imageData, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
    this.ctx.drawImage(
      this.offscreen,
      this.filtered ? 0 : this.viewX, this.filtered ? 0 : this.viewY, this.filtered?.width ?? this.viewW, this.viewH,
      0, 0, this.canvas.width, this.canvas.height,
    );
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    // A buffer-size change resets the viewport to the whole buffer; callers that
    // want a crop re-apply it via setViewport afterwards.
    this.viewX = 0;
    this.viewY = 0;
    this.viewW = width;
    this.viewH = height;
    this.offscreen.width = width;
    this.offscreen.height = height;
    this.imageData = this.offCtx.createImageData(width, height);
    this.resetFrame();
    this.applyScale();
  }

  setViewport(x: number, y: number, w: number, h: number): void {
    this.viewX = x;
    this.viewY = y;
    this.viewW = w;
    this.viewH = h;
    this.applyScale();
  }

  setOversample(n: number): void {
    this.oversample = Math.max(1, n);
    this.applyScale();
  }

  setPixelAspectX(v: number): void {
    this.pixelAspectX = v;
    this.applyScale();
  }

  setScale(scale: number): void {
    this.scale = Math.max(1, Math.round(scale));
    this.applyScale();
  }

  /** Only the phosphor: the tube and signal effects need the GPU. */
  setLook(look: ScreenLook): void {
    const wasTinted = !!this.phosphor;
    this.phosphor = look.phosphor;
    if (wasTinted !== !!this.phosphor) this.resetFrame();
    this.dirty = true;
  }

  private recolor: Recolor | null = null;

  setRecolor(recolor: Recolor | null): void {
    this.recolor = recolor;
    this.dirty = true;
  }
}
