/**
 * WebGL2 display renderer.
 *
 * The picture is worked out in the order a real set does it, in linear light:
 *
 *   1. Upscale (optional)  an upscaler redraws the machine's pixels at the
 *                          display scale.
 *   2. Signal              each row is resampled to the output width through
 *                          the chosen cable, the picture controls applied, and
 *                          a flat panel's few shades picked.
 *   3. Persistence         what the phosphor still holds of earlier frames, or
 *                          how far a slow panel has got with this one.
 *   4. Glow                a wide blur of that, for light scattered in the glass.
 *   5. Tube                the beam draws the rows as scanlines through the
 *                          mask, on a curved face, onto the canvas.
 *      or panel            the rows as a grid of flat pixels, lit from behind.
 *      or plasma           the rows as a grid of neon lamps, with the glow of 4.
 *
 * Plain RGB at integer scale goes straight from the source to the canvas.
 * Otherwise steps 1, 3 and 4 run only when the look asks for them.
 * The canvas always matches its displayed size so nothing rescales the
 * mask or the scanlines afterwards.
 */

import { FrameCache } from './frame-cache.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { Recolor } from '@/display/recolor.ts';
import { clampLook, isTubeMask, MASK_LCD, MASK_NONE, RAW_LOOK, type ScreenLook } from '@/display/look.ts';
import { DITHER_DISPLAY, DITHER_NONE, ditherShift, PIXEL_GAP, pixelPattern, PLASMA_GAP, SUBPIXELS_BGR } from '@/display/lcd.ts';
import { buildMaskTile, fittedTriad, PAIRED_TRIAD_PX, pairedStrength } from '@/display/mask-tile.ts';
import { whitePointGain } from '@/display/white-point.ts';
import { Program } from '@/display/gl-program.ts';
import { Contour } from '@/display/contour-scaler.ts';
import { Depixelizer } from '@/display/depixelizer.ts';
import { MmpxScaleFx } from '@/display/chain-scaler.ts';
import type { PassScaler } from '@/display/pass-scaler.ts';
import { pixelFold, type PixelFold } from '@/display/pixel-fold.ts';
import { FRAG_XBR_LV2, FRAG_XBR_LV3 } from '@/display/shaders/xbr.ts';
import { FRAG_DIRECT } from '@/display/shaders/direct.ts';
import { FULLSCREEN_VERT } from '@/display/shaders/common.ts';
import {
  FRAG_SIGNAL, NTSC_CARRIER, PAL_CARRIER, SIGNAL_CODES,
} from '@/display/shaders/signal.ts';
import { FRAG_BLUR, FRAG_PERSIST } from '@/display/shaders/afterglow.ts';
import { FRAG_PANEL, FRAG_RESPONSE } from '@/display/shaders/panel.ts';
import { FRAG_PLASMA } from '@/display/shaders/plasma.ts';
import { FRAG_TUBE } from '@/display/shaders/tube.ts';

/** Only the controls that affect RGB with no mask matter. The shell also
 * sets inactive controls (e.g. wire strength) and machine-specific metadata. */
function plainRgb(l: ScreenLook): boolean {
  return l.scalingMode === 0 && l.signal === 'rgb' && l.mask === MASK_NONE
    && l.brightness === 0 && l.contrast === 1 && l.saturation === 1 && l.gamma === 1
    && !l.phosphor && !l.panel && !l.plasma && !l.invert && l.attrGrid === 0
    && l.noise === 0 && l.softness === 0 && l.scanlines === 0
    && l.whitePoint === RAW_LOOK.whitePoint && l.drive === 1 && l.blackLevel === 0
    && l.glow === 0 && l.persistence === 0 && l.convergence === 0 && l.roll === 0 && l.curvature === 0;
}

/** The aerial's reflection at its strongest, as a share of the picture. */
const GHOST_MAX = 0.35;

/** How much of a tube mask is drawn at 1x, unless it is fine enough to pair up.
 *  Three or more pixels wide, it covers several of the picture's, and at full
 *  strength tints and dims every letter stroke differently. */
const MASK_AT_1X = 1 / 3;

/** The upscalers are GLSL ES 1.00 and draw a quad covering the shown part of
 *  the source. */
const UPSCALE_VERT = `
  attribute vec2 a_pos;
  attribute vec2 a_uv;
  varying vec2 v_uv;
  void main() {
    gl_Position = vec4(a_pos, 0.0, 1.0);
    v_uv = a_uv;
  }
`;

/** The upscalers that are one shader, by scaling mode. */
const XBR_LV2 = 4;
const UPSCALERS: Readonly<Record<number, string>> = {
  [XBR_LV2]: FRAG_XBR_LV2,
  5: FRAG_XBR_LV3,
};
/** And those that run their own passes. */
const CONTOUR = 9;
const PASS_SCALERS: Readonly<Record<number, (gl: WebGL2RenderingContext) => PassScaler>> = {
  7: gl => new Depixelizer(gl),
  8: gl => new MmpxScaleFx(gl),
  [CONTOUR]: gl => new Contour(gl),
};

/** The glow is blurred at a quarter of the output size. */
const GLOW_SHRINK = 4;
/** Spread of the glow as a share of the picture's height. */
const GLOW_SPREAD = 0.014;

/** Light a pale tube face reflects at full black level, against white at 1. */
const BLACK_LIFT = 0.04;
/** Light a panel leaks at full black level, before the corners add to it. */
const PANEL_LEAK = 0.05;
/** Light of an idle plasma cell with `unlit` at full, as a share of a lit one's.
 *  A Toshiba T3200's comes to about half this. */
const PLASMA_IDLE = 0.08;
/** Share of a plasma panel's light that a full glow scatters in the glass. */
const PLASMA_SCATTER = 0.3;
/** Time the rolling band takes to go down the picture. */
const ROLL_MS = 8000;

/** A texture and, for one that is drawn into, its framebuffer. */
interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer | null;
  width: number;
  height: number;
}

export class WebGLRenderer implements IScreenRenderer {
  canvas: HTMLCanvasElement;
  scale = 2;
  private frame!: FrameCache;
  private dirty = true;

  private readonly gl: WebGL2RenderingContext;
  private width: number;
  private height: number;
  // Displayed sub-rectangle of the source buffer (border crop). Defaults to the
  // whole buffer; the CPC uses it to trim its fixed-size frame buffer.
  private viewX = 0;
  private viewY = 0;
  private viewW: number;
  private viewH: number;
  private pixelAspectX: number;
  private oversample = 1;
  private look: ScreenLook = RAW_LOOK;
  private direct = true;

  private readonly source: Target;
  private readonly upscaled: Target;
  private readonly signal: Target;
  /** This frame's phosphor and the last one's, swapped every frame. */
  private phosphor: [Target, Target];
  private readonly glow: [Target, Target];
  private readonly maskTex: Target;
  private maskMean = 1;
  private maskKey = '';

  private readonly quad: WebGLBuffer;
  private readonly directProg: Program;
  private readonly signalProg: Program;
  private readonly persistProg: Program;
  private readonly blurProg: Program;
  private readonly tubeProg: Program;
  private readonly responseProg: Program;
  private readonly panelProg: Program;
  private readonly plasmaProg: Program;
  /** Built when first chosen: they are large, and most people use none. */
  private readonly upscaleProgs = new Map<string, Program | null>();
  private readonly passScalers = new Map<number, PassScaler | null>();

  private frameCount = 0;
  get submissionId(): number { return this.frameCount; }

  /** Dithering uses a new pattern each frame. Keep this decision shared
   * with the final pass so an apparently static look cannot freeze it. */
  private get dither(): boolean {
    const l = this.look;
    if (l.mask !== MASK_LCD) return l.glow > 0 || l.curvature > 0 || l.roll > 0;
    if (l.plasma) return l.glow > 0 || l.uneven > 0 || l.banding > 0;
    return l.viewAngle > 0 || l.blackLevel > 0 || l.edgeLight !== 0 || l.uneven > 0 || l.banding > 0;
  }

  get needsRefresh(): boolean {
    const l = this.look;
    // Non-RGB signals can shift phase from frame to frame.
    return this.dirty || l.signal !== 'rgb' || l.noise > 0 || this.dither
      || (l.mask === MASK_LCD ? !l.plasma && l.lag > 0 : l.persistence > 0);
  }

  private disposed = false;

  constructor(canvas: HTMLCanvasElement, width: number, height: number, pixelAspectX = 1) {
    this.canvas = canvas;
    this.width = this.viewW = width;
    this.height = this.viewH = height;
    this.pixelAspectX = pixelAspectX;

    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL2 not supported');
    this.gl = gl;

    this.directProg = new Program(gl, FULLSCREEN_VERT, FRAG_DIRECT);
    this.signalProg = new Program(gl, FULLSCREEN_VERT, FRAG_SIGNAL);
    this.persistProg = new Program(gl, FULLSCREEN_VERT, FRAG_PERSIST);
    this.blurProg = new Program(gl, FULLSCREEN_VERT, FRAG_BLUR);
    this.tubeProg = new Program(gl, FULLSCREEN_VERT, FRAG_TUBE);
    this.responseProg = new Program(gl, FULLSCREEN_VERT, FRAG_RESPONSE);
    this.panelProg = new Program(gl, FULLSCREEN_VERT, FRAG_PANEL);
    this.plasmaProg = new Program(gl, FULLSCREEN_VERT, FRAG_PLASMA);
    this.quad = gl.createBuffer()!;

    this.source = this.createTexture(gl.NEAREST);
    this.upscaled = this.createTarget(gl.NEAREST);
    this.signal = this.createTarget(gl.LINEAR);
    this.phosphor = [this.createTarget(gl.LINEAR), this.createTarget(gl.LINEAR)];
    this.glow = [this.createTarget(gl.LINEAR), this.createTarget(gl.LINEAR)];
    this.maskTex = this.createTexture(gl.NEAREST);

    this.resize(width, height);
  }

  // ── Textures ────────────────────────────────────────────────────────────

  private createTexture(filter: number): Target {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { tex, fbo: null, width: 0, height: 0 };
  }

  private createTarget(filter: number): Target {
    const t = this.createTexture(filter);
    t.fbo = this.gl.createFramebuffer()!;
    return t;
  }

  /** Give a target storage of this size, cleared, if it has not got it. The
   *  later passes store linear light as sRGB, which the GPU converts (and
   *  filters correctly) both ways. */
  private sizeTarget(t: Target, width: number, height: number, srgb = true): void {
    if (t.width === width && t.height === height) return;
    const gl = this.gl;
    t.width = width;
    t.height = height;
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA, width, height, 0,
      gl.RGBA, gl.UNSIGNED_BYTE, null);
    if (t.fbo) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
    }
  }

  private bind(unit: number, t: Target): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.activeTexture(gl.TEXTURE0);
  }

  // ── Upscalers ───────────────────────────────────────────────────────────

  /** The program for an upscaler, or null to go without. */
  private upscaleProg(frag: string): Program | null {
    const known = this.upscaleProgs.get(frag);
    if (known !== undefined) return known;
    let prog: Program | null = null;
    try {
      prog = new Program(this.gl, UPSCALE_VERT, frag);
    } catch (err) {
      console.warn(`Upscaler ${this.look.scalingMode} unavailable:`, err);
    }
    this.upscaleProgs.set(frag, prog);
    return prog;
  }

  /** The upscalers' quad: the whole target, sampling the shown sub-rectangle
   *  of the source (top-down, so flipped). */
  private rebuildQuad(): void {
    const gl = this.gl;
    const uMin = this.viewX / this.width;
    const uMax = (this.viewX + this.viewW) / this.width;
    const vTop = this.viewY / this.height;
    const vBot = (this.viewY + this.viewH) / this.height;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      // pos       uv
      -1, -1,     uMin, vBot,
       1, -1,     uMax, vBot,
      -1,  1,     uMin, vTop,
       1,  1,     uMax, vTop,
    ]), gl.STATIC_DRAW);
  }

  // ── Geometry ────────────────────────────────────────────────────────────

  private applyScale(): void {
    this.dirty = true;
    const dpr = window.devicePixelRatio || 1;
    // "scale" is an integer device-pixel multiple: each emulator line is
    // exactly `scale` physical pixels tall (and each square pixel as wide), so
    // the steps are even. DPR is used ONLY to size the CSS box so that backing
    // pixels map 1:1 onto physical ones. Pixels that are not square are
    // resampled to their true width here, not by the browser.
    const s = this.scale / this.oversample;
    const w = Math.max(1, Math.round(this.viewW * s * this.pixelAspectX));
    const h = Math.max(1, Math.round(this.viewH * s));
    this.canvas.width = w;
    this.canvas.height = h;
    this.canvas.style.width = (w / dpr) + 'px';
    this.canvas.style.height = (h / dpr) + 'px';
    this.canvas.style.imageRendering = 'pixelated';
  }

  setViewport(x: number, y: number, w: number, h: number): void {
    this.viewX = x;
    this.viewY = y;
    this.viewW = w;
    this.viewH = h;
    this.rebuildQuad();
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

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.frame = new FrameCache(new Uint8Array(width * height * 4));
    this.sizeTarget(this.source, width, height, false);
    // A buffer-size change resets the viewport to the whole buffer; callers that
    // want a crop re-apply it via setViewport afterwards.
    this.setViewport(0, 0, width, height);
  }

  setLook(look: ScreenLook): void {
    this.look = clampLook(look);
    this.direct = plainRgb(this.look);
    this.dirty = true;
  }

  private recolor: Recolor | null = null;

  setRecolor(recolor: Recolor | null): void {
    this.recolor = recolor;
    this.dirty = true;
  }

  // ── Drawing ─────────────────────────────────────────────────────────────

  private begin(prog: Program, target: Target | null): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.fbo ?? null);
    gl.viewport(0, 0, target?.width ?? this.canvas.width, target?.height ?? this.canvas.height);
    gl.useProgram(prog.handle);
  }

  private fill(): void {
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }

  updateTexture(pixels: Uint8Array, recolored = false): void {
    if (this.recolor && !recolored) pixels = this.recolor.apply(pixels);
    this.frameCount = (this.frameCount + 1) & 0xFFFFF;
    if (this.frame.update(pixels)) {
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.source.tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.width, this.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    } else if (!this.needsRefresh) return;
    this.dirty = false;

    // Use the actual backing dimensions after aspect correction and
    // oversampling. A fractional footprint still needs linear-light filtering.
    if (this.direct && this.canvas.width % this.viewW === 0 && this.canvas.height % this.viewH === 0) {
      const p = this.directProg;
      this.begin(p, null);
      this.bind(0, this.source);
      p.int('u_src', 0);
      this.gl.uniform4i(p.at('u_view'), this.viewX, this.viewY, this.viewW, this.viewH);
      p.ivec2('u_repeat', this.canvas.width / this.viewW, this.canvas.height / this.viewH);
      this.fill();
      return;
    }

    const upscaled = this.drawUpscale(pixels);
    const rows = this.drawSignal(upscaled);
    if (this.look.mask === MASK_LCD && this.look.plasma) {
      if (this.look.glow > 0) this.drawGlow(this.signal);
      this.drawPlasma(rows);
      return;
    }
    if (this.look.mask === MASK_LCD) {
      const { lag } = this.look;
      this.drawPanel(lag > 0 ? this.drawHeld(this.responseProg, 'u_lag', lag, rows) : this.signal, rows);
      return;
    }
    const { persistence } = this.look;
    const image = persistence > 0
      ? this.drawHeld(this.persistProg, 'u_decay', 0.92 * Math.sqrt(persistence), rows) : this.signal;
    if (this.look.glow > 0) this.drawGlow(image);
    this.drawTube(image, rows);
  }

  /** Redraw the source with the chosen upscaler; false when there is none. */
  private drawUpscale(pixels: Uint8Array): boolean {
    const mode = this.look.scalingMode;
    if (mode === 0 || (mode === CONTOUR && !this.look.colorBlock)) return false;
    const fold = pixelFold(pixels, {
      width: this.width, x: this.viewX, y: this.viewY, w: this.viewW, h: this.viewH,
    }, this.pixelAspectX, this.oversample);
    if (PASS_SCALERS[mode]) return this.drawPasses(mode, fold);
    const gl = this.gl;
    const frag = UPSCALERS[mode];
    const prog = frag && this.upscaleProg(frag);
    if (!prog) return false;
    this.sizeTarget(this.upscaled, this.canvas.width, this.canvas.height, false);
    this.begin(prog, this.upscaled);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    const pos = gl.getAttribLocation(prog.handle, 'a_pos');
    const uv = gl.getAttribLocation(prog.handle, 'a_uv');
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(uv);
    gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 16, 8);
    this.bind(0, this.source);
    prog.int('u_tex', 0);
    prog.vec2('u_texSize', this.width / fold.x, this.height / fold.y);
    // Smaller than the display's for pixels already drawn finer, such as the
    // BBC's mode 7 text.
    if (mode === XBR_LV2) prog.float('u_scale', this.canvas.height * fold.y / this.viewH);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  }

  private passScaler(mode: number): PassScaler | null {
    let scaler = this.passScalers.get(mode);
    if (scaler === undefined) {
      scaler = null;
      try {
        scaler = PASS_SCALERS[mode](this.gl);
      } catch (err) {
        console.warn(`Upscaler ${mode} unavailable:`, err);
      }
      this.passScalers.set(mode, scaler);
    }
    return scaler;
  }

  private drawPasses(mode: number, fold: PixelFold): boolean {
    const scaler = this.passScaler(mode);
    if (!scaler) return false;
    const [cols, rows] = [this.viewW / fold.x, this.viewH / fold.y];
    const factor = scaler.factor(Math.round(this.canvas.height / rows));
    if (factor === 0) return false;
    const [width, height] = factor === null
      ? [this.canvas.width, this.canvas.height] : [cols * factor, rows * factor];
    this.sizeTarget(this.upscaled, width, height, false);
    scaler.draw({
      tex: this.source.tex, fold, size: [this.width / fold.x, this.height / fold.y],
      block: this.look.colorBlock,
      view: [this.viewX / fold.x, this.viewY / fold.y, cols, rows],
    }, this.upscaled.fbo, width, height, true);
    return true;
  }

  /** Scanlines in the picture: an oversampled buffer has several rows to each. */
  private get lines(): number { return this.viewH / this.oversample; }

  /** Carry the picture to the tube. Returns the number of rows it has. */
  private drawSignal(upscaled: boolean): number {
    const gl = this.gl;
    const l = this.look;
    const p = this.signalProg;
    const src = upscaled ? this.upscaled : this.source;
    const viewW = upscaled ? src.width : this.viewW;
    const rows = upscaled ? src.height : this.viewH;
    const outW = this.canvas.width;

    this.sizeTarget(this.signal, outW, rows);
    this.begin(p, this.signal);
    this.bind(0, src);
    p.int('u_src', 0);
    if (upscaled) gl.uniform4i(p.at('u_view'), 0, 0, viewW, rows);
    else gl.uniform4i(p.at('u_view'), this.viewX, this.viewY, viewW, rows);
    p.int('u_flip', upscaled ? 1 : 0);
    p.float('u_outWidth', outW);
    p.float('u_squareWidth', viewW / outW * this.canvas.height / this.lines);
    p.float('u_rowsPerLine', rows / this.lines);
    p.int('u_signal', SIGNAL_CODES[l.signal]);
    p.int('u_ntsc', l.ntsc ? 1 : 0);
    const carrier = l.carrier ?? (l.ntsc ? NTSC_CARRIER : PAL_CARRIER);
    p.float('u_cycles', carrier.perPixel);
    p.float('u_lineStep', carrier.perLine % 1);
    p.float('u_phase', (this.frameCount * carrier.perFrame) % 1);
    p.float('u_softness', l.softness);
    p.float('u_noise', l.noise);
    p.float('u_crossTalk', l.crossTalk);
    p.float('u_chromaNoise', l.chromaNoise);
    p.float('u_ghost', l.ghost * GHOST_MAX);
    p.float('u_detune', l.signal === 'rf' ? l.detune : 0);
    p.float('u_frame', this.frameCount);
    p.float('u_brightness', l.brightness);
    p.float('u_contrast', l.contrast);
    p.float('u_saturation', l.saturation);
    p.float('u_gamma', l.gamma);
    p.int('u_invert', l.invert ? 1 : 0);
    // A monochrome panel wants the plain greys, to colour itself.
    p.int('u_mono', l.phosphor || l.panel || l.plasma ? 1 : 0);
    // A display that dithers for itself does it when it draws the panel.
    this.setShades(p, l.mask === MASK_LCD && l.dither !== DITHER_DISPLAY);
    p.vec2('u_cells', this.viewW, this.viewH);
    p.float('u_rows', rows);
    const [r, g, b] = l.phosphor ?? [1, 1, 1];
    gl.uniform3f(p.at('u_phosphor'), r, g, b);
    this.fill();
    return rows;
  }

  /** Tell a pass the shades to pick from, or that it is not the one that does. */
  private setShades(p: Program, here: boolean): void {
    const l = this.look;
    p.float('u_shades', here ? l.shades : 0);
    p.int('u_shadeDither', l.dither === DITHER_NONE ? 0 : 1);
    p.int('u_plasma', l.plasma ? 1 : 0);
  }

  /** The same for the pass that draws a panel, whose pixels have gaps when
   *  `strength` is more than 0. */
  private setDisplayDither(p: Program, strength: number): void {
    this.setShades(p, this.look.dither === DITHER_DISPLAY);
    if (strength > 0) p.vec2('u_ditherShift', ditherShift(this.canvas.width / this.viewW), ditherShift(this.canvas.height / this.viewH));
    else p.vec2('u_ditherShift', 0, 0);
  }

  /** Draw this frame with what is left on the face of the last one. */
  private drawHeld(p: Program, uniform: string, amount: number, rows: number): Target {
    const [next, last] = this.phosphor;
    this.sizeTarget(next, this.signal.width, rows);
    this.sizeTarget(last, this.signal.width, rows);
    this.begin(p, next);
    this.bind(0, this.signal);
    this.bind(1, last);
    p.int('u_now', 0);
    p.int('u_before', 1);
    p.float(uniform, amount);
    this.fill();
    this.phosphor = [last, next];
    return next;
  }

  private drawGlow(image: Target): void {
    const w = Math.ceil(this.canvas.width / GLOW_SHRINK);
    const h = Math.ceil(this.canvas.height / GLOW_SHRINK);
    const [across, down] = this.glow;
    const p = this.blurProg;
    const pass = (from: Target, to: Target, stepX: number, stepY: number) => {
      this.sizeTarget(to, w, h);
      this.begin(p, to);
      this.bind(0, from);
      p.int('u_tex', 0);
      p.vec2('u_size', w, h);
      p.vec2('u_step', stepX, stepY);
      p.float('u_sigma', Math.max(0.8, h * GLOW_SPREAD));
      this.fill();
    };
    pass(image, across, 1 / w, 0);
    pass(across, down, 0, 1 / h);
  }

  /** Rebuild the mask tile when the mask or its size in pixels has changed.
   *  Returns the triad, in pixels. */
  private updateMask(linePx: number): number {
    const triad = fittedTriad(this.look.mask, this.look.maskPitch, linePx);
    const key = `${this.look.mask}:${triad}`;
    if (key === this.maskKey) return triad;
    this.maskKey = key;
    const tile = buildMaskTile(this.look.mask, triad);
    if (!tile) return triad;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tile.width, tile.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, tile.data);
    this.maskTex.width = tile.width;
    this.maskTex.height = tile.height;
    this.maskMean = tile.mean;
    return triad;
  }

  private drawTube(image: Target, rows: number): void {
    const gl = this.gl;
    const l = this.look;
    const p = this.tubeProg;
    let maskStrength = l.maskStrength;
    if (isTubeMask(l.mask)) {
      const linePx = this.canvas.height / this.lines;
      if (this.updateMask(linePx) === PAIRED_TRIAD_PX) maskStrength = pairedStrength(maskStrength);
      else if (linePx < 1.5) maskStrength *= MASK_AT_1X;
    }
    this.begin(p, null);
    this.bind(0, image);
    this.bind(1, this.glow[1]);
    this.bind(2, this.maskTex);
    p.int('u_image', 0);
    p.int('u_glowTex', 1);
    p.int('u_maskTex', 2);
    p.vec2('u_out', this.canvas.width, this.canvas.height);
    p.float('u_rows', rows);
    p.float('u_lines', this.lines);
    const [r, g, b] = whitePointGain(l.whitePoint);
    gl.uniform3f(p.at('u_white'), r, g, b);
    p.float('u_drive', l.drive);
    p.float('u_black', l.blackLevel * BLACK_LIFT);
    p.float('u_scanlines', l.scanlines);
    p.float('u_softness', l.softness);
    p.int('u_mask', maskStrength > 0 ? l.mask : 0);
    p.float('u_maskStrength', maskStrength);
    p.float('u_maskMean', this.maskMean);
    p.float('u_wires', l.wires);
    p.int('u_wireCount', l.wireCount);
    p.vec2('u_maskSize', this.maskTex.width || 1, this.maskTex.height || 1);
    p.float('u_glow', l.glow);
    p.float('u_convergence', l.phosphor ? 0 : l.convergence);
    p.float('u_roll', l.roll);
    p.float('u_rollAt', (performance.now() / ROLL_MS) % 1);
    p.float('u_curvature', l.curvature);
    p.int('u_tubeShape', l.tubeShape);
    p.int('u_dither', this.dither ? 1 : 0);
    p.float('u_frame', this.frameCount);
    p.float('u_attrGrid', l.attrGrid);
    this.fill();
  }

  private drawPanel(image: Target, rows: number): void {
    const gl = this.gl;
    const l = this.look;
    const p = this.panelProg;
    const pattern = l.panel ? { strength: l.maskStrength, gap: PIXEL_GAP, stripes: 0 }
      : pixelPattern(l.maskStrength, l.subpixels, this.canvas.width / this.viewW);
    this.begin(p, null);
    this.bind(0, image);
    p.int('u_image', 0);
    p.vec2('u_out', this.canvas.width, this.canvas.height);
    p.float('u_rows', rows);
    p.float('u_lines', this.lines);
    p.vec2('u_cells', this.viewW, this.viewH);
    const [r, g, b] = whitePointGain(l.whitePoint);
    gl.uniform3f(p.at('u_white'), r, g, b);
    p.float('u_drive', l.drive);
    p.float('u_leak', l.blackLevel * PANEL_LEAK);
    p.float('u_softness', l.softness);
    p.float('u_strength', pattern.strength);
    this.setDisplayDither(p, pattern.strength);
    p.float('u_gap', pattern.gap);
    p.float('u_stripes', pattern.stripes);
    p.int('u_bgr', l.subpixels === SUBPIXELS_BGR ? 1 : 0);
    p.float('u_viewAngle', l.viewAngle);
    p.float('u_edgeLight', l.edgeLight);
    p.float('u_uneven', l.uneven);
    p.float('u_unlit', l.unlit);
    p.float('u_shadow', l.shadow);
    p.float('u_grain', l.panel ? l.grain : 0);
    p.int('u_mono', l.panel ? 1 : 0);
    if (l.panel) {
      const { ground, ink, darkInk } = l.panel;
      p.int('u_darkInk', darkInk ? 1 : 0);
      gl.uniform3f(p.at('u_ground'), ground[0], ground[1], ground[2]);
      gl.uniform3f(p.at('u_ink'), ink[0], ink[1], ink[2]);
    }
    p.float('u_banding', l.banding);
    p.int('u_dither', this.dither ? 1 : 0);
    p.float('u_frame', this.frameCount);
    p.float('u_attrGrid', l.attrGrid);
    this.fill();
  }

  private drawPlasma(rows: number): void {
    const l = this.look;
    const p = this.plasmaProg;
    this.begin(p, null);
    this.bind(0, this.signal);
    this.bind(1, this.glow[1]);
    p.int('u_image', 0);
    p.int('u_glowTex', 1);
    p.vec2('u_out', this.canvas.width, this.canvas.height);
    p.float('u_rows', rows);
    p.float('u_lines', this.lines);
    p.vec2('u_cells', this.viewW, this.viewH);
    p.float('u_softness', l.softness);
    p.float('u_strength', l.maskStrength);
    this.setDisplayDither(p, l.maskStrength);
    p.float('u_gap', PLASMA_GAP);
    p.float('u_idle', l.unlit * PLASMA_IDLE);
    p.float('u_glow', l.glow * PLASMA_SCATTER);
    p.float('u_drive', l.drive);
    p.float('u_uneven', l.uneven);
    p.float('u_banding', l.banding);
    p.int('u_dither', this.dither ? 1 : 0);
    p.float('u_frame', this.frameCount);
    p.float('u_attrGrid', l.attrGrid);
    this.fill();
  }

  /**
   * Release every GPU resource this renderer owns. Call when replacing the
   * renderer (settings toggle, model switch) or tearing the machine down.
   * Pass `{ loseContext: true }` only if the canvas itself is going away —
   * forcing the context lost on a canvas that stays in the DOM would also
   * kill the context any successor obtains from it.
   */
  dispose(options?: { loseContext?: boolean }): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    for (const p of [
      this.directProg, this.signalProg, this.persistProg, this.blurProg, this.tubeProg, this.responseProg, this.panelProg, this.plasmaProg,
      ...this.upscaleProgs.values(),
    ]) {
      p?.dispose();
    }
    for (const p of this.passScalers.values()) p?.dispose();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (const t of [
      this.source, this.upscaled, this.signal, ...this.phosphor, ...this.glow, this.maskTex,
    ]) {
      gl.deleteTexture(t.tex);
      if (t.fbo) gl.deleteFramebuffer(t.fbo);
    }
    gl.deleteBuffer(this.quad);
    if (options?.loseContext) gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
