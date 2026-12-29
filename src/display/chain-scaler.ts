/**
 * An upscaler made of ones that each draw at a single size, using whichever
 * suits the display scale and running a second on the result of the first where
 * it takes two.
 */

import { Mmpx } from '@/display/mmpx-scaler.ts';
import { PassScaler, type Picture } from '@/display/pass-scaler.ts';
import { ScaleFx } from '@/display/scalefx-scaler.ts';

/** How many times larger each makes the picture. */
const MMPX = 2, SCALEFX = 3;

const STEPS: Readonly<Record<number, readonly (2 | 3)[]>> = {
  2: [MMPX],
  3: [SCALEFX],
  4: [MMPX, MMPX],
  6: [SCALEFX, MMPX],
};

export class MmpxScaleFx extends PassScaler {
  private readonly made: { 2?: Mmpx; 3?: ScaleFx } = {};
  private readonly between = this.table();

  override factor(scale: number): number {
    return STEPS[scale] ? scale : 0;
  }

  private scaler(by: 2 | 3): PassScaler {
    return by === MMPX ? this.made[2] ??= new Mmpx(this.gl) : this.made[3] ??= new ScaleFx(this.gl);
  }

  draw(picture: Picture, target: WebGLFramebuffer | null, width: number, height: number, flip: boolean): void {
    const [first, second] = STEPS[height / picture.view[3]];
    if (!second) {
      this.scaler(first).draw(picture, target, width, height, flip);
      return;
    }
    // The whole picture first, as the second looks past the edge of the view.
    const [w, h] = [picture.size[0] * first, picture.size[1] * first];
    this.size(this.between, w, h, 'rgba8');
    this.scaler(first).draw({ ...picture, view: [0, 0, ...picture.size] }, this.between.fbo, w, h, false);
    const [vx, vy, vw, vh] = picture.view;
    this.scaler(second).draw({
      tex: this.between.tex, fold: { x: 1, y: 1 }, size: [w, h], block: picture.block,
      view: [vx * first, vy * first, vw * first, vh * first],
    }, target, width, height, flip);
  }

  override dispose(): void {
    super.dispose();
    this.made[2]?.dispose();
    this.made[3]?.dispose();
  }
}
