import { describe, it, expect } from 'vitest';
import { ChannelNotes } from '@/cores/channel-notes.ts';
import type { ChannelTap } from '@/cores/channel-tap.ts';
import { NoteLog } from '@/machines/shared/note-log.ts';
import { HIGHEST_KEY, layoutKeys, LOWEST_KEY, noteCentre } from '@/ui/notes/keys.ts';
import { centsOff, noteName, noteOf } from '@/ui/notes/pitch.ts';
import { readChannel } from '@/ui/notes/readout.ts';

const hzOf = (note: number) => 440 * 2 ** ((note - 69) / 12);

/** A one-channel source playing `hz()`; 0 is silence. */
function source(hz: () => number, name = 'A'): ChannelTap {
  return { names: [name], on: false, read() {}, notes: (out: ChannelNotes, at: number) => out.set(at, hz(), hz() > 0 ? 1 : 0) };
}

/** The history of one channel playing these notes, a frame each; null is silence. */
function played(...notes: (number | null)[]): NoteLog {
  const log = new NoteLog();
  let now = 0;
  const chip = source(() => now);
  for (const note of notes) { now = note === null ? 0 : hzOf(note); log.record(chip, null); }
  return log;
}

describe('note names', () => {
  it('knows A4, middle C and the ends of the piano', () => {
    expect(noteName(Math.round(noteOf(440)))).toBe('A4');
    expect(noteName(Math.round(noteOf(261.63)))).toBe('C4');
    expect(noteName(Math.round(noteOf(27.5)))).toBe('A0');
    expect(noteName(Math.round(noteOf(4186.01)))).toBe('C8');
    expect(noteName(61)).toBe('C#4');
  });

  it('measures how far off a pitch is, either way', () => {
    expect(centsOff(noteOf(440))).toBe(0);
    expect(centsOff(noteOf(442))).toBe(8);     // 1200·log2(442/440) = 7.85
    expect(centsOff(noteOf(438))).toBe(-8);    // -7.89
  });
});

describe('note history', () => {
  it('counts back from the last frame, and keeps only so many', () => {
    const log = new NoteLog();
    let hz = 0;
    const chip = source(() => hz);
    for (let i = 1; i <= 600; i++) { hz = 100 + i; log.record(chip, null); }
    expect(log.frames).toBe(600);
    expect(log.length).toBe(512);
    expect(log.at(0).hz[0]).toBe(700);
    expect(log.at(511).hz[0]).toBe(189);
    expect(() => log.at(512)).toThrow(RangeError);
  });

  it('starts again when the sources change', () => {
    const log = new NoteLog();
    const chip = source(() => 440);
    log.record(chip, null);
    log.record(chip, source(() => 220, 'B'));
    expect(log.names).toEqual(['A', 'B']);
    expect(log.frames).toBe(1);
    expect(Array.from(log.at(0).hz.subarray(0, 2))).toEqual([440, 220]);
  });

  it('lists nothing for a source that cannot tell its notes', () => {
    const log = new NoteLog();
    log.record({ names: ['X'], on: false, read() {} }, null);
    expect(log.names).toEqual([]);
    expect(log.frames).toBe(0);
  });
});

describe('channel readout', () => {
  it('gives a held note with its tuning', () => {
    expect(readChannel(played(60, 60, 60), 0)).toMatchObject({ notes: 'C4', cents: 0, level: 1 });
  });

  it('gives nothing for silence, whatever came before', () => {
    expect(readChannel(played(60, 64, 67, 60, null), 0)).toMatchObject({ notes: '', cents: null, level: 0 });
    expect(readChannel(new NoteLog(), 0).notes).toBe('');
  });

  it.each([1, 2, 3])('gives an arpeggio as its chord, at %i frames a note', (each) => {
    const round = [67, 60, 64].flatMap(n => Array<number>(each).fill(n));
    // At whichever frame it is read once it has come round.
    for (let extra = 0; extra < 3 * each; extra++) {
      const run = [...round, ...round, ...round].slice(0, 6 * each + extra + 1);
      expect(readChannel(played(...run), 0), `frame ${extra}`).toMatchObject({ notes: 'C4 E4 G4', cents: null });
    }
  });

  it('drops the chord once a note is held', () => {
    expect(readChannel(played(60, 64, 67, 60, 64, 67, 67, 67, 67, 67), 0).notes).toBe('G4');
  });

  it('does not take a run of notes, a rest or vibrato for a chord', () => {
    expect(readChannel(played(60, 62, 64, 65, 67), 0).notes).toBe('G4');
    expect(readChannel(played(60, 64, null, 60), 0).notes).toBe('C4');
    expect(readChannel(played(60, 61, 60, 61, 60), 0).notes).toBe('C4');
  });
});

describe('keyboard layout', () => {
  it.each([52, 233, 700, 1501])('fits 52 white keys to the full width of %i', (width) => {
    const { keys } = layoutKeys(width);
    const white = keys.filter(k => !k.black);
    expect(keys).toHaveLength(88);
    expect(white).toHaveLength(52);
    expect(white[0].x).toBe(0);
    white.slice(1).forEach((k, i) => expect(k.x).toBe(white[i].x + white[i].width));
    expect(white[51].x + white[51].width).toBe(width);
  });

  it('puts notes on their keys, bends between them, and nothing past the ends', () => {
    const layout = layoutKeys(1040);   // 20 px a white key
    expect(noteCentre(layout, LOWEST_KEY)).toBe(10);
    expect(noteCentre(layout, HIGHEST_KEY)).toBe(1030);
    // E4 and F4 are neighbouring white keys, 20 px apart.
    const e = noteCentre(layout, 64)!;
    expect(noteCentre(layout, 65)).toBe(e + 20);
    expect(noteCentre(layout, 64.25)).toBeCloseTo(e + 5, 5);
    expect(noteCentre(layout, LOWEST_KEY - 0.6)).toBeNull();
    expect(noteCentre(layout, HIGHEST_KEY + 0.6)).toBeNull();
  });
});
