/** MMPX, which doubles the picture: see `shaders/mmpx.ts`. */

import { PassScaler, type Picture } from '@/display/pass-scaler.ts';
import { FRAG_MMPX } from '@/display/shaders/mmpx.ts';

export class Mmpx extends PassScaler {
  private readonly output = this.program(FRAG_MMPX);

  draw(picture: Picture, target: WebGLFramebuffer | null, width: number, height: number, flip: boolean): void {
    this.begin(this.output, target, width, height, { u_src: picture.tex });
    this.block(this.output, picture, flip);
    this.fill();
  }
}
