/** The equalizer's presets, from envyplayer: dB for each of `EQ_FREQUENCIES`. */
export const EQ_PRESETS: Readonly<Record<string, readonly number[]>> = {
  'Flat': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Acoustic': [5, 5, 4, 1, 2, 2, 4, 4, 4, 2],
  'Bass Booster': [6, 5, 4, 2, 1, 0, 0, 0, 0, 0],
  'Bass Reducer': [-6, -5, -4, -2, -1, 0, 0, 0, 0, 0],
  'Classical': [5, 4, 3, 2, -2, -2, 0, 3, 4, 4],
  'Dance': [4, 7, 6, 1, 3, 6, 5, 2, 1, 0],
  'Deep': [5, 4, 2, 1, 3, 3, 2, 1, -3, -5],
  'Electronic': [5, 4, 1, 0, -2, 2, 1, 2, 4, 5],
  'Hip-Hop': [5, 5, 2, 3, -1, -1, 2, 1, 2, 3],
  'Jazz': [4, 3, 1, 2, -2, -2, 0, 2, 3, 4],
  'Late Night': [4, 4, 2, 1, -2, 0, 1, 2, 3, 1],
  'Latin': [5, 3, 0, 0, -2, -2, -2, 0, 4, 5],
  'Loudness': [6, 5, 1, 0, -2, 0, -1, -5, 5, 1],
  'Lounge': [-3, -2, -1, 1, 4, 3, 0, -2, 2, 1],
  'Piano': [3, 2, 0, 3, 3, 2, 4, 4, 3, 3],
  'Pop': [-2, -1, 0, 2, 4, 4, 2, 0, -1, -2],
  'R&B': [3, 7, 6, 2, -3, -2, 2, 3, 3, 4],
  'Rock': [5, 4, 3, 2, -1, -1, 1, 3, 4, 5],
  'Small Speakers': [5, 4, 4, 3, 2, 1, -1, -2, -3, -4],
  'Spoken Word': [-4, -1, 0, 1, 4, 5, 5, 4, 2, 0],
  'Treble Booster': [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
  'Treble Reducer': [0, 0, 0, 0, 0, -1, -2, -4, -5, -6],
  'Vocal Booster': [-2, -3, -3, 1, 4, 4, 4, 3, 2, 0],
};

/** The preset these gains are, or null if someone has moved a slider. */
export function presetOf(bands: readonly number[]): string | null {
  const found = Object.entries(EQ_PRESETS).find(([, gains]) => gains.every((g, i) => g === bands[i]));
  return found ? found[0] : null;
}
