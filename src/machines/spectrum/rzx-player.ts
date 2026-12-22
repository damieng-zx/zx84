/**
 * RZX playback state: which recorded frame the Spectrum is in, how many opcode
 * fetches it may run before the frame's interrupt, and the port-read values it
 * must return meanwhile.
 *
 * The Spectrum drives it from its frame loop: `beginFrame` when a frame
 * starts, `nextIn` from the CPU's port-read path (instead of the hardware), and
 * `finishFrame` once the fetch target is reached. A frame whose program read a
 * different number of ports than the recording did has gone out of step with
 * it: playback ends there, reported as a desync, and the machine carries on
 * under the user's control.
 */

import type { RzxFile, RzxInput, RzxSnapshot } from '@/machines/spectrum/snapshots/rzx.ts';

export type RzxEndReason = 'finished' | 'desync' | 'stopped';

/** What the frame loop does after `finishFrame`. */
export type RzxFrameOutcome =
  /** Play the next frame. */
  | 'next'
  /** The next session carries on from here: play its first frame. */
  | 'session'
  /** The next session starts from its own snapshot, which must be loaded first. */
  | 'snapshot'
  /** The recording is over (or went out of step): `endReason` says which. */
  | 'end';

export class RzxPlayer {
  private sessionIndex = 0;
  private input: RzxInput;
  /** Frame index within the current session. */
  private frame = 0;
  private inPos = 0;
  private inEnd = 0;
  private overRead = false;
  /** `cpu.fetches` when the current frame began. */
  private frameFetchStart = 0;
  /** Frames finished across all sessions. */
  private played = 0;
  readonly totalFrames: number;

  /** Set while the next session's snapshot is being loaded: run nothing. */
  awaitingSnapshot = false;
  /** The current frame is the recording's first: it starts where the
   *  snapshot left off, mid-frame, not at an interrupt. A later session starts
   *  at a frame boundary like any other frame — a recorder closes one input
   *  block and opens the next (snapshotting first, if it does) where a frame
   *  ends, just before that frame's interrupt. */
  firstFrame = true;
  endReason: RzxEndReason | null = null;
  /** For a desync: what went wrong, in words. */
  detail = '';

  constructor(readonly file: RzxFile) {
    this.input = file.sessions[0].input;
    this.totalFrames = file.sessions.reduce((n, s) => n + s.input.frameCount, 0);
  }

  /** Frames played so far (the one in progress not counted). */
  get framesPlayed(): number { return this.played; }

  /** The T-states-since-interrupt the recording starts at. Read only at the
   *  start: a later session's figure is where its recorder's frame ended. */
  get sessionTStates(): number { return this.input.tStates; }

  /** The snapshot the current session starts from (null: it carries on). */
  get sessionSnapshot(): RzxSnapshot | null { return this.file.sessions[this.sessionIndex].snapshot; }

  /** Start the current frame at `fetches` (the CPU's fetch counter now).
   *  Returns the fetch count at which the frame ends. */
  beginFrame(fetches: number): number {
    const inp = this.input;
    this.inPos = inp.inStarts[this.frame];
    this.inEnd = this.inPos + inp.inCounts[this.frame];
    this.overRead = false;
    this.frameFetchStart = fetches;
    return this.fetchTarget;
  }

  /** The CPU fetch count at which the current frame's interrupt falls. */
  get fetchTarget(): number { return this.frameFetchStart + this.input.fetches[this.frame]; }

  /** The value the next port read returns. A read past the frame's recorded
   *  ones is a desync, reported when the frame finishes. */
  nextIn(): number {
    if (this.inPos < this.inEnd) return this.input.inValues[this.inPos++];
    this.overRead = true;
    return 0xFF;
  }

  /** The current frame reached its fetch target: check it read every recorded
   *  value, then move on. */
  finishFrame(): RzxFrameOutcome {
    if (this.overRead || this.inPos !== this.inEnd) {
      const want = this.input.inCounts[this.frame];
      const got = this.overRead ? `more than ${want}` : `${want - (this.inEnd - this.inPos)}`;
      return this.end('desync', `frame ${this.played + 1} read ${got} ports where the recording has ${want}`);
    }
    this.played++;
    this.firstFrame = false;
    if (++this.frame < this.input.frameCount) return 'next';

    if (++this.sessionIndex >= this.file.sessions.length) return this.end('finished');
    const session = this.file.sessions[this.sessionIndex];
    this.input = session.input;
    this.frame = 0;
    if (session.snapshot === null) return 'session';
    this.awaitingSnapshot = true;
    return 'snapshot';
  }

  /** The frame ran far past any frame's length without reaching its target. */
  overran(): void {
    this.end('desync', `frame ${this.played + 1} ran past its fetch count without ending`);
  }

  /** The next session's snapshot is loaded: carry on with its first frame. */
  snapshotLoaded(): void {
    this.awaitingSnapshot = false;
  }

  stop(): void {
    if (this.endReason === null) this.end('stopped');
  }

  private end(reason: RzxEndReason, detail = ''): 'end' {
    this.endReason = reason;
    this.detail = detail;
    this.awaitingSnapshot = false;
    return 'end';
  }
}
