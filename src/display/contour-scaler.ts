/** Runs the Contour passes: see `shaders/contour.ts` for what they do. */

import { PassScaler, type Picture } from '@/display/pass-scaler.ts';
import {
  FRAG_BLOCKS, FRAG_CONTOUR, FRAG_DOTS, FRAG_FLAT, FRAG_GRAIN, FRAG_SLOPE,
} from '@/display/shaders/contour.ts';

export class Contour extends PassScaler {
  private readonly toBlocks = this.program(FRAG_BLOCKS);
  private readonly toDots = this.program(FRAG_DOTS);
  private readonly toFlat = this.program(FRAG_FLAT);
  private readonly toSlope = this.program(FRAG_SLOPE);
  private readonly toGrain = this.program(FRAG_GRAIN);
  private readonly output = this.program(FRAG_CONTOUR);
  private readonly blocks = this.table();
  private readonly dots = this.table();
  private readonly flat = this.table();
  private readonly slope = this.table();
  private readonly grain = this.table();

  draw(picture: Picture, target: WebGLFramebuffer | null, width: number, height: number): void {
    const [w, h] = picture.size;
    const [bw, bh] = picture.block!;
    const u_src = picture.tex;
    const u_blocks = this.blocks.tex, u_flat = this.flat.tex;
    const across = Math.ceil(w / bw);
    this.size(this.blocks, across, h, 'rgba32i');
    this.size(this.dots, w, h, 'r8ui');
    this.size(this.flat, w, h, 'rgba32i');
    this.size(this.slope, w, h, 'rgba16i');
    this.size(this.grain, w, h, 'rgba16i');

    this.begin(this.toBlocks, this.blocks.fbo, across, h, { u_src });
    this.show(this.toBlocks, picture);
    this.toBlocks.ivec2('u_block', bw, bh);
    this.fill();

    this.begin(this.toDots, this.dots.fbo, w, h, { u_src, u_blocks });
    this.show(this.toDots, picture);
    this.toDots.ivec2('u_block', bw, bh);
    this.fill();

    this.begin(this.toFlat, this.flat.fbo, w, h, { u_src, u_blocks, u_dots: this.dots.tex });
    this.show(this.toFlat, picture);
    this.toFlat.ivec2('u_block', bw, bh);
    this.toFlat.int('u_eleven', 11);
    this.fill();

    this.begin(this.toSlope, this.slope.fbo, w, h, { u_flat });
    this.toSlope.ivec2('u_size', w, h);
    this.toSlope.int('u_three', 3);
    this.fill();

    this.begin(this.toGrain, this.grain.fbo, w, h, { u_slope: this.slope.tex });
    this.toGrain.ivec2('u_size', w, h);
    this.toGrain.int('u_seven', 7);
    this.fill();

    const p = this.output;
    this.begin(p, target, width, height, { u_flat, u_grain: this.grain.tex });
    p.ivec2('u_size', w, h);
    this.gl.uniform4f(p.at('u_view'), ...picture.view);
    p.vec2('u_out', width, height);
    p.int('u_six', 6);
    this.fill();
  }
}
