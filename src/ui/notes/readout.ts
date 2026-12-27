/**
 * What to print for a channel. Mostly its note as of the last frame, but these
 * players fake a chord on one channel by stepping round its notes a frame or two
 * apiece, too fast to read (or to hear as separate notes), so that is shown as
 * the chord it stands for.
 */

import type { NoteHistory } from '@/machines/machine.ts';
import { centsOff, noteName, noteOf } from '@/ui/notes/pitch.ts';

/** How far back to look for a chord: four notes of three frames each, and over. */
const CHORD_WINDOW = 16;
/** A note held longer than this is being played for itself. */
const CHORD_STEP = 4;
const CHORD_NOTES = 4;
/** Less spread than this is vibrato or a trill, not a chord. */
const CHORD_SPREAD = 3;

export interface ChannelReadout {
  /** The note or the chord's notes; '' when there is no pitch. */
  notes: string;
  /** Hundredths of a semitone off the note, for a single one. */
  cents: number | null;
  noise: boolean;
  /** The ear may hear another pitch than the one given. */
  rough: boolean;
  level: number;
}

export const SILENT_READOUT: ChannelReadout = { notes: '', cents: null, noise: false, rough: false, level: 0 };

export function readChannel(history: NoteHistory, channel: number): ChannelReadout {
  if (history.length === 0) return SILENT_READOUT;
  const now = history.at(0);
  const hz = now.hz[channel];
  const chord = hz > 0 ? chordOf(history, channel) : null;
  const note = hz > 0 ? noteOf(hz) : 0;
  return {
    notes: chord ? chord.map(noteName).join(' ') : hz > 0 ? noteName(Math.round(note)) : '',
    cents: hz > 0 && !chord ? centsOff(note) : null,
    noise: now.noise[channel] !== 0,
    rough: now.rough[channel] !== 0,
    level: now.level[channel],
  };
}

/** The nearest note a channel played `age` frames ago, or null for none. */
function heardAt(history: NoteHistory, channel: number, age: number): number | null {
  const hz = history.at(age).hz[channel];
  return hz > 0 ? Math.round(noteOf(hz)) : null;
}

/** The notes a channel is stepping round, low to high, or null if it is not:
 *  it must have come back to the note it is on, by way of others. */
function chordOf(history: NoteHistory, channel: number): number[] | null {
  const window = Math.min(CHORD_WINDOW, history.length);
  const current = heardAt(history, channel, 0)!;
  const notes = new Set([current]);
  let run = 0;
  let last = current;
  for (let age = 0; age < window; age++) {
    const note = heardAt(history, channel, age);
    if (note === null) return null;
    run = note === last ? run + 1 : 1;
    if (run > CHORD_STEP) return null;
    if (note === current && last !== current) {
      const sorted = [...notes].sort((a, b) => a - b);
      return sorted[sorted.length - 1] - sorted[0] >= CHORD_SPREAD ? sorted : null;
    }
    notes.add(note);
    if (notes.size > CHORD_NOTES) return null;
    last = note;
  }
  return null;
}
