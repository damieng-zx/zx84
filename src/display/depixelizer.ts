/**
 * Runs the Depixelize passes: see `shaders/depixelize.ts` for what they do.
 *
 * Three small tables, one entry per pixel or corner of the machine's picture,
 * are drawn first. Only the last pass depends on the size it is shown at.
 */

import type { Program } from '@/display/gl-program.ts';
import { PassScaler, type Picture } from '@/display/pass-scaler.ts';
import {
  FRAG_FILL, FRAG_JOINTS, FRAG_LINKS, FRAG_SETTLE, FRAG_START,
} from '@/display/shaders/depixelize.ts';

/** How far a control point may move in each sweep, in pixels. */
const SWEEPS = [0.2, 0.1, 0.1, 0.05] as const;
/** Corners fall into this many groups, no two in one within reach of each
 *  other, and a sweep moves a group at a time. */
const TURNS = 5;

export class Depixelizer extends PassScaler {
  private readonly links = this.program(FRAG_LINKS);
  private readonly joints = this.program(FRAG_JOINTS);
  private readonly start = this.program(FRAG_START);
  private readonly settle = this.program(FRAG_SETTLE);
  private readonly paint = this.program(FRAG_FILL);
  private readonly linkTable = this.table();
  private readonly jointTable = this.table();
  private readonly home = this.table();
  private readonly points = [this.table(), this.table()] as const;

  draw(picture: Picture, target: WebGLFramebuffer | null, width: number, height: number): void {
    const [w, h] = picture.size;
    const u_src = picture.tex;
    const u_joints = this.jointTable.tex;
    this.size(this.linkTable, w, h, 'r8ui');
    this.size(this.jointTable, w + 1, h + 1, 'rgba8ui');
    for (const t of [this.home, ...this.points]) this.size(t, w + 1, h + 1, 'rgba16i');
    const corners = (p: Program, fbo: WebGLFramebuffer, inputs: Record<string, WebGLTexture>) =>
      this.begin(p, fbo, w + 1, h + 1, inputs);

    this.begin(this.links, this.linkTable.fbo, w, h, { u_src });
    this.show(this.links, picture);
    this.fill();

    corners(this.joints, this.jointTable.fbo, { u_src, u_links: this.linkTable.tex });
    this.show(this.joints, picture);
    this.fill();

    corners(this.start, this.home.fbo, { u_joints });
    this.fill();

    let now = this.home;
    for (const step of SWEEPS) {
      for (let turn = 0; turn < TURNS; turn++) {
        const next = now === this.points[0] ? this.points[1] : this.points[0];
        corners(this.settle, next.fbo, { u_joints, u_points: now.tex, u_home: this.home.tex });
        this.settle.float('u_step', step);
        this.settle.int('u_turn', turn);
        this.fill();
        now = next;
      }
    }

    const p = this.paint;
    this.begin(p, target, width, height, { u_src, u_joints, u_points: now.tex });
    this.show(p, picture);
    this.gl.uniform4f(p.at('u_view'), ...picture.view);
    p.vec2('u_out', width, height);
    p.int('u_nine', 9);
    p.int('u_lastLeg', 8);
    this.fill();
  }
}
