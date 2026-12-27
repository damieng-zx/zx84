/** Frequencies as notes: equal temperament at A4 = 440 Hz, numbered as in MIDI. */

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

/** The note number of a frequency, with how far it is off the note as a fraction. */
export function noteOf(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

/** 'C4' is middle C (60). */
export function noteName(note: number): string {
  return `${NAMES[((note % 12) + 12) % 12]}${Math.floor(note / 12) - 1}`;
}

/** How far off the nearest note, -50 to +50 hundredths of a semitone. */
export function centsOff(note: number): number {
  return Math.round((note - Math.round(note)) * 100);
}

export function isBlackKey(note: number): boolean {
  return NAMES[((note % 12) + 12) % 12].length > 1;
}
