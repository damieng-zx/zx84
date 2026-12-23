/** Runs the ScaleFX passes: see `shaders/scalefx.ts` for what they do. */

import type { Program } from '@/display/gl-program.ts';
import { PassScaler, type Picture, type Table } from '@/display/pass-scaler.ts';
import {
  FRAG_METRIC, FRAG_RESOLVE, FRAG_SCALEFX, FRAG_STRENGTH, FRAG_TAGS,
} from '@/display/shaders/scalefx.ts';

export class ScaleFx extends PassScaler {
  private readonly toMetric = this.program(FRAG_METRIC);
  private readonly toStrength = this.program(FRAG_STRENGTH);
  private readonly toEdges = this.program(FRAG_RESOLVE);
  private readonly toTags = this.program(FRAG_TAGS);
  private readonly output = this.program(FRAG_SCALEFX);
  private readonly metric = this.table();
  private readonly strength = this.table();
  private readonly edges = this.table();
  private readonly tags = this.table();

  draw(picture: Picture, target: WebGLFramebuffer | null, width: number, height: number, flip: boolean): void {
    const [w, h] = picture.size;
    const u_src = picture.tex;
    const u_metric = this.metric.tex;
    const pass = (p: Program, to: Table, store: 'rgba8ui' | 'rgba32ui', inputs: Record<string, WebGLTexture>) => {
      this.size(to, w, h, store);
      this.begin(p, to.fbo, w, h, inputs);
      if (inputs.u_src) this.show(p, picture);
      this.fill();
    };
    pass(this.toMetric, this.metric, 'rgba32ui', { u_src });
    pass(this.toStrength, this.strength, 'rgba32ui', { u_metric });
    pass(this.toEdges, this.edges, 'rgba8ui', { u_metric, u_strength: this.strength.tex });
    pass(this.toTags, this.tags, 'rgba8ui', { u_edges: this.edges.tex });

    this.begin(this.output, target, width, height, { u_src, u_tags: this.tags.tex });
    this.block(this.output, picture, flip);
    this.fill();
  }
}
