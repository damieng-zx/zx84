/**
 * Draws the notes on a canvas: a piano keyboard along the bottom with the keys
 * now playing lit, and the notes leaving it upwards as they age, a line a frame.
 *
 * It is drawn from the machine's note history, so it keeps still while the
 * machine is paused and is not drawn again until another frame has run.
 */

import type { NoteHistory } from '@/machines/machine.ts';
import { HIGHEST_KEY, layoutKeys, LOWEST_KEY, noteCentre, type KeyLayout } from '@/ui/notes/keys.ts';
import { noteOf } from '@/ui/notes/pitch.ts';

/** One for each channel, in order; six is a pair of AYs. */
export const CHANNEL_COLORS = ['#ff6b5e', '#4fd06b', '#5aa9ff', '#ffc83d', '#d583ff', '#3fd9d0'] as const;
export function channelColor(channel: number): string {
  return CHANNEL_COLORS[channel % CHANNEL_COLORS.length];
}

const BACKGROUND = '#14161a';
const BLACK_LANE = '#0e1013';
const OCTAVE_LINE = '#30343c';
const WHITE_KEY = '#e9e7e1';
const BLACK_KEY = '#1b1c20';
const KEY_EDGE = '#8d8b86';
const KEY_LABEL = '#6d6b66';
const WHITE_KEYS = 52;
/** A white key is this many times as tall as it is wide, room permitting. */
const KEY_ASPECT = 4.2;
const MAX_KEY_SHARE = 0.53;
const BLACK_LENGTH = 0.62;
/** How solid the quietest note is drawn. */
const FAINTEST = 0.3;

export class NoteRoll {
  private readonly ctx: CanvasRenderingContext2D;
  private layout: KeyLayout = layoutKeys(0);
  private keyTop = 0;
  /** Lanes and the unlit keyboard, which only change with the size. */
  private backdrop: HTMLCanvasElement | null = null;
  /** Height of a frame's line. */
  private line = 1;
  private drawn: { history: NoteHistory | null; frames: number } | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
  }

  resize(width: number, height: number, dpr: number): void {
    if (width === this.canvas.width && height === this.canvas.height && this.backdrop) return;
    this.canvas.width = width;
    this.canvas.height = height;
    this.line = Math.max(1, Math.round(dpr));
    this.layout = layoutKeys(width);
    const keyHeight = Math.round(Math.min(height * MAX_KEY_SHARE, (width / WHITE_KEYS) * KEY_ASPECT));
    this.keyTop = height - keyHeight;
    this.backdrop = width > 0 && height > 0 ? this.paintBackdrop(width, height, dpr) : null;
    this.drawn = null;
  }

  draw(history: NoteHistory | null): void {
    const frames = history?.frames ?? 0;
    if (!this.backdrop || (this.drawn?.history === history && this.drawn.frames === frames)) return;
    this.drawn = { history, frames };
    const { ctx } = this;
    ctx.globalAlpha = 1;
    ctx.drawImage(this.backdrop, 0, 0);
    if (!history || history.length === 0) return;
    const rows = Math.min(history.length, Math.ceil(this.keyTop / this.line));
    for (let age = 0; age < rows; age++) this.paintLine(history, age);
    this.lightKeys(history);
    ctx.globalAlpha = 1;
  }

  private paintLine(history: NoteHistory, age: number): void {
    const { ctx, layout, line } = this;
    const { hz, level } = history.at(age);
    const channels = history.names.length;
    const y = this.keyTop - (age + 1) * line;
    for (let c = 0; c < channels; c++) {
      if (hz[c] === 0) continue;
      const centre = noteCentre(layout, noteOf(hz[c]));
      if (centre === null) continue;
      const { index, count } = share(hz, channels, c);
      const left = Math.round(centre - layout.noteWidth / 2);
      const from = left + Math.round((layout.noteWidth * index) / count);
      const to = left + Math.round((layout.noteWidth * (index + 1)) / count);
      ctx.globalAlpha = FAINTEST + (1 - FAINTEST) * level[c];
      ctx.fillStyle = channelColor(c);
      ctx.fillRect(from, y, Math.max(1, to - from), line);
    }
  }

  private lightKeys(history: NoteHistory): void {
    const { ctx, layout, keyTop } = this;
    const { hz } = history.at(0);
    const channels = history.names.length;
    const height = this.canvas.height - keyTop;
    ctx.globalAlpha = 1;
    for (let c = 0; c < channels; c++) {
      if (hz[c] === 0) continue;
      const note = Math.round(noteOf(hz[c]));
      if (note < LOWEST_KEY || note > HIGHEST_KEY) continue;
      const key = layout.keys[note - LOWEST_KEY];
      const { index, count } = share(hz, channels, c);
      // As wide as the note's bar above it. A white key is lit on the part in
      // front of the black ones.
      const left = Math.round(key.x + key.width / 2 - layout.noteWidth / 2);
      const top = key.black ? keyTop : keyTop + Math.ceil(height * BLACK_LENGTH);
      const bottom = key.black ? keyTop + Math.floor(height * BLACK_LENGTH) : this.canvas.height;
      const from = left + Math.round((layout.noteWidth * index) / count);
      const to = left + Math.round((layout.noteWidth * (index + 1)) / count);
      ctx.fillStyle = channelColor(c);
      ctx.fillRect(from, top, Math.max(1, to - from), bottom - top);
    }
  }

  private paintBackdrop(width: number, height: number, dpr: number): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false })!;
    const { keys } = this.layout;
    const top = this.keyTop;
    const keyHeight = height - top;
    const thin = Math.max(1, Math.round(dpr));

    ctx.fillStyle = BACKGROUND;
    ctx.fillRect(0, 0, width, top);
    ctx.fillStyle = BLACK_LANE;
    for (const key of keys) if (key.black) ctx.fillRect(key.x, 0, key.width, top);
    ctx.fillStyle = OCTAVE_LINE;
    for (const key of keys) if (key.note % 12 === 0) ctx.fillRect(key.x, 0, thin, top);

    ctx.fillStyle = WHITE_KEY;
    ctx.fillRect(0, top, width, keyHeight);
    ctx.fillStyle = KEY_EDGE;
    for (const key of keys) if (!key.black && key.x > 0) ctx.fillRect(key.x, top, thin, keyHeight);
    ctx.fillStyle = BLACK_KEY;
    for (const key of keys) if (key.black) ctx.fillRect(key.x, top, key.width, Math.floor(keyHeight * BLACK_LENGTH));

    // Name the Cs where the keys are wide enough to take it.
    const size = Math.round(8 * dpr);
    ctx.font = `${size}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    if (ctx.measureText('C4').width < width / WHITE_KEYS - thin) {
      ctx.fillStyle = KEY_LABEL;
      for (const key of keys) {
        if (key.note % 12 === 0) ctx.fillText(`C${key.note / 12 - 1}`, key.x + (key.width + thin) / 2, height - 2 * dpr);
      }
    }
    return canvas;
  }
}

/** Channels on the same note stand side by side in it: which part is `channel`'s. */
function share(hz: Float32Array, channels: number, channel: number): { index: number; count: number } {
  const note = Math.round(noteOf(hz[channel]));
  let index = 0;
  let count = 0;
  for (let c = 0; c < channels; c++) {
    if (hz[c] === 0 || Math.round(noteOf(hz[c])) !== note) continue;
    if (c < channel) index++;
    count++;
  }
  return { index, count };
}
