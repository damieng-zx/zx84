/**
 * Draws the sound on the equalizer's glass: a curve through the bands, lit where it
 * comes out louder than it went in, with a ghost of the sound left where it is
 * being cut.
 */

import { EQ_FREQUENCIES } from '@/equalizer.ts';
import { TRACE_POSITIONS, type SoundLevels } from '@/ui/equalizer/levels.ts';

/** The display's two colours: the sound, and what the faders do to it. */
export const SOUND_COLOR = '#74e6d2';
export const GAIN_COLOR = '#ffab3d';

/** Pitch and height of the rows the display is made of, in CSS pixels. */
const ROW_PITCH = 3;
const ROW_GAP = 1;
/** Difference in height at which the curve has turned fully to the gain colour. */
const FULL_COLOR = 0.12;

const rgb = (hex: string): number[] => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));
const [SOUND, GAIN] = [rgb(SOUND_COLOR), rgb(GAIN_COLOR)];
const mix = (by: number): string => `rgb(${SOUND.map((c, i) => Math.round(c + (GAIN[i] - c) * by)).join()})`;

export class TraceRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private blank = true;

  constructor(private readonly canvas: HTMLCanvasElement) { this.ctx = canvas.getContext('2d')!; }

  resize(width: number, height: number): void {
    if (this.canvas.width === width && this.canvas.height === height) return;
    this.canvas.width = width;
    this.canvas.height = height;
    this.blank = true;
  }

  draw(sound: SoundLevels, dpr: number): void {
    const { ctx, canvas: { width, height } } = this;
    if (width === 0 || height === 0 || (sound.silent && this.blank)) return;
    ctx.clearRect(0, 0, width, height);
    this.blank = sound.silent;
    if (sound.silent) return;

    const x = TRACE_POSITIONS.map(at => (at + 0.5) / EQ_FREQUENCIES.length * width);
    const line = (levels: Float32Array) => curve(x, Array.from(levels, l => height - l * (height - 2 * dpr)));
    const before = line(sound.before), after = line(sound.after);
    const under = (path: Path2D) => {
      const area = new Path2D(path);
      area.lineTo(x[x.length - 1], height);
      area.lineTo(x[0], height);
      area.closePath();
      return area;
    };
    const wasUnder = under(before), isUnder = under(after);
    const above = new Path2D(wasUnder);
    above.rect(0, 0, width, height);

    // What was there already, brightest at the top; then what the faders add; and
    // faintly, what they take away.
    const body = ctx.createLinearGradient(0, 0, 0, height);
    body.addColorStop(0, `${SOUND_COLOR}99`);
    body.addColorStop(1, `${SOUND_COLOR}30`);
    ctx.fillStyle = `${SOUND_COLOR}1c`;
    ctx.fill(wasUnder);
    ctx.save();
    ctx.clip(isUnder);
    ctx.fillStyle = body;
    ctx.fill(wasUnder);
    ctx.fillStyle = `${GAIN_COLOR}a0`;
    ctx.fill(above, 'evenodd');
    ctx.restore();

    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    const pitch = Math.max(2, Math.round(ROW_PITCH * dpr)), gap = Math.max(1, Math.round(ROW_GAP * dpr));
    for (let y = height - gap; y > 0; y -= pitch) ctx.fillRect(0, y, width, gap);
    ctx.globalCompositeOperation = 'source-over';

    ctx.lineJoin = 'round';
    ctx.lineWidth = dpr;
    ctx.strokeStyle = `${SOUND_COLOR}70`;
    ctx.stroke(before);

    const color = ctx.createLinearGradient(0, 0, width, 0);
    x.forEach((at, i) => {
      if (at < 0 || at > width) return;
      const raised = (sound.after[i] - sound.before[i]) / FULL_COLOR;
      color.addColorStop(at / width, mix(Math.min(1, Math.max(0, raised))));
    });
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.25;
    ctx.lineWidth = 6 * dpr;
    ctx.stroke(after);
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.75 * dpr;
    ctx.stroke(after);
  }
}

/** A smooth line by way of the points, which never swings outside them. */
function curve(x: readonly number[], y: readonly number[]): Path2D {
  const path = new Path2D();
  const last = x.length - 1;
  path.moveTo(x[0], y[0]);
  for (let i = 1; i < last; i++) {
    path.quadraticCurveTo(x[i], y[i], (x[i] + x[i + 1]) / 2, (y[i] + y[i + 1]) / 2);
  }
  path.lineTo(x[last], y[last]);
  return path;
}
