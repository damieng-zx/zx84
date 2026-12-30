/**
 * Working out which board an image was on. A file says nothing about it, and
 * looking for switching addresses in the code is not enough: most 8K images
 * name the addresses of two or three boards, in data or by chance. So the ones it
 * could be are ranked by that, and then each is switched on for about a second
 * with no display. On the wrong board a program soon jams, runs off into the
 * hardware's addresses, or never makes a steady picture.
 *
 * The same run says how many lines the program makes, and so which television it
 * is for.
 */

import { boardsFor, K, type BoardId } from './boards.ts';
import type { TvStandard } from './constants.ts';

/** What came of switching a program on for a while. */
export interface Trial {
  /** It ran a jam opcode, or code where there is no memory. (Some programs use
   *  BRK, so that is no sign of a crash.) */
  readonly crashed: boolean;
  /** Frames at the end of the run in which the line count hardly moved. */
  readonly steadyFrames: number;
  /** The lines in the last frame. */
  readonly lines: number;
  /** Colours in the last picture. */
  readonly colors: number;
  /** It stored to the cartridge's first 128 bytes, where a Superchip's RAM is
   *  written, and to $1400-$17FF, where CommaVid's is. */
  readonly storedLow: boolean;
  readonly storedCv: boolean;
}

export interface Verdict {
  readonly board: BoardId;
  /** The bank to come up in: some programs run only from the first. */
  readonly startBank: number;
  readonly trial: Trial;
}

/** Atari's boards, and each one's twin with a Superchip. */
const WITH_RAM: Readonly<Partial<Record<BoardId, BoardId>>> = { f8: 'f8sc', f6: 'f6sc', f4: 'f4sc' };
/** Lines a steady picture may differ by from frame to frame. Some programs make
 *  261 and 262 in turn, and a television does not mind. */
export const STEADY_WITHIN = 2;
/** Frames in a row alike that make a picture steady enough to trust. */
const STEADY = 20;
/** The frames a television will hold: outside these the picture rolls. */
const FEWEST_LINES = 225, MOST_LINES = 330;
/** The `quality` of a run with nothing wrong with it. */
const GOOD = 15;
/** A frame with more lines than this is for a 50 Hz television. The standards
 *  are 262 and 312, and programs stray from both. */
const MOST_NTSC_LINES = 287;

/** How often `image` has an instruction at an address `matches`, given its low
 *  13 bits. */
function references(image: Uint8Array, matches: (addr: number) => boolean): number {
  let count = 0;
  for (let i = 0; i + 2 < image.length; i++) {
    const op = image[i];
    // The absolute instructions, plain and indexed, but not the jumps.
    const absolute = (op & 0x0C) === 0x0C || (op & 0x1F) === 0x19;
    if (absolute && op !== 0x4C && op !== 0x6C && matches((image[i + 1] | (image[i + 2] << 8)) & 0x1FFF)) count++;
  }
  return count;
}

/** More than any count of references could come to. */
const CERTAIN = 1000;

/** How much `image` looks like it was written for a board, by its code alone. */
function likeness(image: Uint8Array, board: BoardId): number {
  switch (board) {
    case 'f8': {
      // Each bank has to name the other, and other boards' programs hardly
      // ever name these two by chance.
      const named = references(image, a => a === 0x1FF8 || a === 0x1FF9);
      return named >= 2 ? CERTAIN : named;
    }
    case 'f6': return references(image, a => a >= 0x1FF6 && a <= 0x1FF9);
    case 'f4': return references(image, a => a >= 0x1FF4 && a <= 0x1FFB);
    case 'e0': return references(image, a => a >= 0x1FE0 && a <= 0x1FF7);
    case 'e7': return references(image, a => a >= 0x1FE0 && a <= 0x1FEB);
    case 'ua': return references(image, a => a === 0x0220 || a === 0x0240);
    case '3f': {
      let stores = 0;
      for (let i = 0; i + 1 < image.length; i++) if (image[i] === 0x85 && image[i + 1] === 0x3F) stores++;
      return 2 * stores;
    }
    default: return 0;
  }
}

/** Boards that switch the whole window, and so come up in one bank or another. */
const COMES_UP_ANYWHERE: readonly BoardId[] = ['f8', 'f8sc', 'f6', 'f6sc', 'f4', 'f4sc', 'fe', 'ua', 'fa'];

/** Better first: a run that did not crash, then a steady picture, then one a
 *  television can hold, then one with something in it. */
function quality(trial: Trial): number {
  const steady = trial.steadyFrames >= STEADY;
  const holds = steady && trial.lines >= FEWEST_LINES && trial.lines <= MOST_LINES;
  return (trial.crashed ? 0 : 8) + (steady ? 4 : 0) + (holds ? 2 : 0) + (trial.colors > 1 ? 1 : 0);
}

/** The board `image` is most likely from, or how best to start it on the board
 *  `only`. `run` switches it on with a board, coming up in a bank (-1: the last). */
export function detectBoard(
  image: Uint8Array, run: (board: BoardId, startBank: number) => Trial, only?: BoardId,
): Verdict {
  /** The better of the board's two ends to come up in. */
  const tryOn = (board: BoardId): Verdict => {
    const last: Verdict = { board, startBank: -1, trial: run(board, -1) };
    if (quality(last.trial) === GOOD || !COMES_UP_ANYWHERE.includes(board)) return last;
    const first: Verdict = { board, startBank: 0, trial: run(board, 0) };
    return quality(first.trial) > quality(last.trial) ? first : last;
  };
  if (only !== undefined) return tryOn(only);

  const ranked = boardsFor(image.length)
    .map(info => info.id)
    // These differ from the board without RAM only in what a run shows.
    .filter(id => id !== 'cv' && !Object.values(WITH_RAM).includes(id))
    // Tigervision made none larger than 8K. Later programs did use such a board,
    // but it runs parts of other makers' programs too: it has to be chosen.
    .filter(id => id !== '3f' || image.length === 8 * K)
    .map((board, order) => ({ board, order, likeness: likeness(image, board) }))
    .sort((a, b) => b.likeness - a.likeness || a.order - b.order);

  let best: Verdict | null = null;
  for (const { board } of ranked) {
    let verdict = tryOn(board);
    // A program does not store to ROM, so one that does has RAM there. Without
    // it, it may well crash.
    const twin = board === 'plain' ? (verdict.trial.storedCv ? 'cv' : undefined)
      : verdict.trial.storedLow ? WITH_RAM[board] : undefined;
    if (twin !== undefined) {
      const withRam = tryOn(twin);
      if (quality(withRam.trial) >= quality(verdict.trial)) verdict = withRam;
    }
    if (best === null || quality(verdict.trial) > quality(best.trial)) best = verdict;
    if (quality(best.trial) === GOOD) break;
  }
  if (best === null) throw new Error(`No 2600 cartridge is ${image.length} bytes`);
  return best;
}

/** The television a program that ran like this is for. */
export const standardOf = (trial: Trial): TvStandard => (trial.lines > MOST_NTSC_LINES ? 'pal' : 'ntsc');

// ── The user's choices ───────────────────────────────────────────────────────

/** Boards chosen by hand are kept as "checksum:board" words, newest last. */
const MOST_CHOICES = 64;

export function chosenBoard(choices: string, checksum: string): string | null {
  const word = choices.split(' ').find(w => w.startsWith(`${checksum}:`));
  return word === undefined ? null : word.slice(checksum.length + 1);
}

/** `choices` with `board` for this image, or with none for null. */
export function chooseBoard(choices: string, checksum: string, board: BoardId | null): string {
  const others = choices.split(' ').filter(w => w !== '' && !w.startsWith(`${checksum}:`));
  return (board === null ? others : [...others, `${checksum}:${board}`]).slice(-MOST_CHOICES).join(' ');
}
