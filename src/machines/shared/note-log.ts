/**
 * The notes a machine has played, one set for each frame it ran. Frames are the
 * right step for it: nearly all music on these machines is played by a routine
 * called once a frame, so each set is one step of the tune, however often the
 * host draws.
 */

import { ChannelNotes, MAX_NOTE_CHANNELS } from '@/cores/channel-notes.ts';
import type { ChannelTap } from '@/cores/channel-tap.ts';
import type { NoteHistory } from '@/machines/machine.ts';

/** Frames kept: over 8 seconds at 60 Hz, more than any display shows. */
const FRAMES = 512;
const NO_NAMES: readonly string[] = [];

export class NoteLog implements NoteHistory {
  names: readonly string[] = NO_NAMES;
  frames = 0;
  private chip: ChannelTap | null = null;
  private extra: ChannelTap | null = null;
  private board: ChannelTap | null = null;
  private readonly kept = Array.from({ length: FRAMES }, () => new ChannelNotes());

  get length(): number { return Math.min(this.frames, FRAMES); }

  at(age: number): ChannelNotes {
    if (age < 0 || age >= this.length) throw new RangeError(`No notes kept from ${age} frames ago`);
    return this.kept[(this.frames - 1 - age) % FRAMES];
  }

  /** Take down what the sources are playing. Other sources start a new history. */
  record(chip: ChannelTap | null, extra: ChannelTap | null, board: ChannelTap | null = null): void {
    if (chip !== this.chip || extra !== this.extra || board !== this.board) {
      this.chip = chip;
      this.extra = extra;
      this.board = board;
      this.names = [...namesOf(chip), ...namesOf(extra), ...namesOf(board)].slice(0, MAX_NOTE_CHANNELS);
      this.frames = 0;
    }
    if (this.names.length === 0) return;
    const notes = this.kept[this.frames++ % FRAMES];
    chip?.notes?.(notes, 0);
    extra?.notes?.(notes, namesOf(chip).length);
    board?.notes?.(notes, namesOf(chip).length + namesOf(extra).length);
  }
}

function namesOf(tap: ChannelTap | null): readonly string[] {
  return tap?.notes ? tap.names : NO_NAMES;
}
