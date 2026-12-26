/**
 * The upscalers that take more than one pass, or work in WebGL2's whole
 * numbers: what they are given, and the tables they draw on the way.
 */

import { Program } from '@/display/gl-program.ts';
import type { ScreenLook } from '@/display/look.ts';
import type { PixelFold } from '@/display/pixel-fold.ts';
import { FULLSCREEN_VERT } from '@/display/shaders/common.ts';

/** The machine's picture: sizes are in its own pixels. */
export interface Picture {
  readonly tex: WebGLTexture;
  /** Dots of the texture to a pixel. */
  readonly fold: PixelFold;
  readonly size: readonly [width: number, height: number];
  /** The machine's blocks of two colours, if it has them. */
  readonly block: ScreenLook['colorBlock'];
  /** The part to draw. */
  readonly view: readonly [x: number, y: number, width: number, height: number];
}

/** A texture drawn into by one pass and read by a later one. */
export interface Table {
  readonly tex: WebGLTexture;
  readonly fbo: WebGLFramebuffer;
  key: string;
}

type Store = 'rgba8' | 'r8ui' | 'rgba8ui' | 'rgba16i' | 'rgba32ui' | 'rgba32i';

export abstract class PassScaler {
  protected readonly gl: WebGL2RenderingContext;
  private readonly programs: Program[] = [];
  private readonly tables: Table[] = [];

  constructor(gl: WebGL2RenderingContext) { this.gl = gl; }

  /** Output pixels it draws for each of the machine's at a display scale. 0 is
   *  not at all, and null is any size, so that of the canvas. */
  factor(_scale: number): number | null { return null; }

  /** Draw the picture's view over the whole of `target`. `flip` puts the top row
   *  highest, as the renderer wants it. */
  abstract draw(picture: Picture, target: WebGLFramebuffer | null, width: number, height: number, flip: boolean): void;

  protected program(frag: string): Program {
    const p = new Program(this.gl, FULLSCREEN_VERT, frag);
    this.programs.push(p);
    return p;
  }

  protected table(): Table {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    // Read a whole entry at a time: tables of numbers cannot be filtered.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const t: Table = { tex, fbo: gl.createFramebuffer()!, key: '' };
    this.tables.push(t);
    return t;
  }

  /** Give a table storage of this size and kind, if it has not got it. */
  protected size(t: Table, width: number, height: number, store: Store): void {
    const key = `${store} ${width} ${height}`;
    if (t.key === key) return;
    t.key = key;
    const gl = this.gl;
    const [internal, format, type] = {
      rgba8: [gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE],
      r8ui: [gl.R8UI, gl.RED_INTEGER, gl.UNSIGNED_BYTE],
      rgba8ui: [gl.RGBA8UI, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE],
      rgba16i: [gl.RGBA16I, gl.RGBA_INTEGER, gl.SHORT],
      rgba32i: [gl.RGBA32I, gl.RGBA_INTEGER, gl.INT],
      rgba32ui: [gl.RGBA32UI, gl.RGBA_INTEGER, gl.UNSIGNED_INT],
    }[store];
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, type, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
  }

  /** Get ready for a pass, up to setting its own uniforms and calling `fill`. */
  protected begin(prog: Program, fbo: WebGLFramebuffer | null, width: number, height: number,
                  inputs: Record<string, WebGLTexture>): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, width, height);
    gl.useProgram(prog.handle);
    Object.entries(inputs).forEach(([name, tex], unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      prog.int(name, unit);
    });
    gl.activeTexture(gl.TEXTURE0);
  }

  /** The uniforms of `PICTURE`. */
  protected show(prog: Program, picture: Pick<Picture, 'fold' | 'size'>): void {
    prog.ivec2('u_fold', picture.fold.x, picture.fold.y);
    prog.ivec2('u_size', ...picture.size);
  }

  /** The uniforms of `PICTURE` and `BLOCKS`. */
  protected block(prog: Program, picture: Picture, flip: boolean): void {
    this.show(prog, picture);
    this.gl.uniform4i(prog.at('u_view'), ...picture.view);
    prog.int('u_flip', flip ? 1 : 0);
  }

  protected fill(): void {
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }

  dispose(): void {
    for (const p of this.programs) p.dispose();
    for (const t of this.tables) {
      this.gl.deleteTexture(t.tex);
      this.gl.deleteFramebuffer(t.fbo);
    }
  }
}
