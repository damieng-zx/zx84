/**
 * The Commodore Datasette, shared by the C64, C128, VIC-20 and Plus/4: the
 * transport state machine around the pulse-level TapeDeck.
 *
 * What the deck needs from the machine's own board is narrow: the three
 * cassette lines as the CPU drives or reads them (motor, write, and where the
 * read line lands), the per-frame counters of the lines software polls while
 * a tape moves, where the sound the deck fed gets flushed, and the line for
 * the status bar when PLAY presses itself. Everything else — the motor
 * follow, the transport, auto-play, the turbo with its cooldown, the
 * loading-sound level, the SAVE recorder — lives here once.
 *
 * The board's hooks run per port write, per tape edge or per frame; `step`
 * itself (once per instruction) touches only the deck.
 */

import { PulseRecorder } from '@/media/tape/pulse-recorder.ts';
import { TapeDeck } from '@/media/tape/tap.ts';

/** Frames the turbo stays engaged after the last tape access. */
export const TAPE_TURBO_COOLDOWN = 25;
/** Sense-line reads in one frame before PLAY presses itself. */
export const AUTO_PLAY_POLLS = 100;
/** Interrupt-flag register reads in one frame while a loader reads the tape. */
export const TURBO_TAPE_READS = 10;
/** Seconds from the end of a tape image until PLAY comes up by itself. The
 *  recorder stops itself at the end of a cassette, once the blank leader has
 *  run through. Software Projects' loaders (Jet Set Willy, Hunchback at the
 *  Olympics) time it, to catch a copy on a longer tape: from the last block
 *  it has to take between about 4 and 21 seconds. */
export const TAPE_LEADER_S = 5;
/** Seconds the tape runs on after the motor is switched off: the motor and its
 *  flywheel cannot stop at once. An estimate, not a measured figure. What
 *  depends on it is that a short cut goes unnoticed: Robozone's music turns
 *  the motor off for 1.2 ms in every frame while the game loads. */
export const MOTOR_RUN_ON_S = 0.03;

/** The machine's own board, as the Datasette sees it. */
export interface CbmDatasetteBoard {
  /** The motor line, as the CPU last wrote it. */
  motor(): boolean;
  /** The cassette write line, as the CPU last wrote it. */
  cassetteWrite(): boolean;
  /** The deck's read line changed level: deliver it where this machine
   *  carries it — a CIA FLAG pulse on the C64 and C128, VIA 2 CA1 on the
   *  VIC-20, the 7501 port's bit 4 on the Plus/4 — and count the edge. */
  read(level: 0 | 1): void;
  /** Take this frame's count of reads of the PLAY sense line (the KERNAL's
   *  PRESS PLAY ON TAPE loop, or a loader's own). */
  takePolls(): number;
  /** Take this frame's count of interrupt-flag register reads (what a loader
   *  does while the deck moves). */
  takeFlagReads(): number;
  /** A transport change settled: sync the board's own view of the cassette
   *  lines (the C64's cassetteSense, the Plus/4's PLAY pin). */
  transportChanged(): void;
  /** The turbo dropped: flush the sound chip the deck fed, and reset the
   *  mixer's accumulator. */
  releaseTurbo(): void;
  /** PLAY pressed itself: one line for the status bar. */
  pressedPlay(): void;
}

export class CbmDatasette {
  readonly tape: TapeDeck;
  readonly recorder = new PulseRecorder();

  /** Fast tape loading while the KERNAL reads, on the tape-turbo setting. */
  tapeTurbo = true;
  /** The Datasette EAR line mixed as loading sound, on the tape-sound setting. */
  tapeSoundEnabled = true;

  private _turboActive = false;
  private cooldown = 0;
  private tapeLastT = 0;
  private prevEar: number = 0;
  private motorWasOn = false;
  /** The motor is off but the tape still moves: the cycle it stops at (0 =
   *  not so). */
  private stopsAt = 0;
  private autoPlayArmed = false;
  private recordedAtFrame = 0;
  /** The recording has run out and PLAY is still down: cycles of leader left
   *  (0 = not so). */
  private leaderLeft = 0;

  constructor(private readonly board: CbmDatasetteBoard, private readonly clockHz: number) {
    this.tape = new TapeDeck(clockHz);
  }

  get turboActive(): boolean { return this._turboActive; }

  /** A button is down on the deck. A mounted tape has PLAY down until the
   *  user stops it; an empty deck stands for a blank cassette with RECORD and
   *  PLAY down, so SAVE goes straight to the recorder (and LOAD searches, as
   *  it would on a blank tape). */
  get sense(): boolean { return !this.tape.loaded || this.tape.playing || this.leaderLeft > 0; }

  /** The EAR line as loading sound, only while the deck actually moves. */
  audioLevel(): number {
    return this.tapeSoundEnabled && this.tape.playing && !this.tape.paused ? this.tape.earBit : 0;
  }

  /** The tape was mounted, ejected, played or stopped: PLAY follows it, and
   *  the deck runs only while the motor is on. */
  transportChanged(now: number): void {
    this.leaderLeft = 0;
    this.stopsAt = 0;
    this.motorWasOn = this.board.motor();
    this.tapeLastT = now;
    this.prevEar = this.tape.earBit;
    if (this.tape.loaded && this.tape.playing) this.tape.paused = !this.motorWasOn;
    this.board.transportChanged();
  }

  /** A port or PIO carrying the cassette lines was written at cycle `now`:
   *  follow the motor, and feed the recorder while the motor runs. */
  portsChanged(now: number): void {
    const motor = this.board.motor();
    if (motor !== this.motorWasOn) {
      this.motorWasOn = motor;
      if (this.tape.loaded && this.tape.playing) {
        if (!motor) {
          if (!this.tape.paused) this.stopsAt = now + MOTOR_RUN_ON_S * this.clockHz;
        } else if (this.stopsAt > 0) {
          this.stopsAt = 0;                 // back on before the tape stopped
        } else {
          this.tapeLastT = now;
          this.tape.paused = false;
        }
      }
    }
    if (motor) this.recorder.observe(this.board.cassetteWrite() ? 1 : 0, now);
  }

  /** Move the deck to `now` and hand its read line to the board. A no-op
   *  unless the deck is moving; runs once per instruction. */
  step(now: number): void {
    const tape = this.tape;
    if (!tape.playing || tape.paused) {
      if (this.leaderLeft > 0) this.runLeader(now);
      return;
    }
    const gap = now - this.tapeLastT;
    this.tapeLastT = now;
    if (gap > 0) tape.advance(gap);
    if (!tape.playing) this.leaderLeft = TAPE_LEADER_S * this.clockHz;
    const ear = tape.earBit as 0 | 1;
    if (ear !== this.prevEar) {
      this.prevEar = ear;
      this.board.read(ear);
    }
    if (this.stopsAt > 0 && now >= this.stopsAt) {
      this.stopsAt = 0;
      if (tape.playing) tape.paused = true;
    }
  }

  /** The motor pulls the blank leader through, and at its end PLAY comes up. */
  private runLeader(now: number): void {
    const gap = now - this.tapeLastT;
    this.tapeLastT = now;
    if (!this.motorWasOn) return;
    this.leaderLeft -= gap;
    if (this.leaderLeft <= 0) this.transportChanged(now);
  }

  /** Mounting a tape leaves PLAY up; it goes down by itself the first time
   *  software sits waiting for it (PRESS PLAY ON TAPE). */
  armAutoPlay(): void { this.autoPlayArmed = true; }

  /** PLAY, pressed for a program polling the sense line. */
  checkAutoPlay(now: number): void {
    const polls = this.board.takePolls();
    if (!this.autoPlayArmed || !this.tape.loaded || this.tape.playing) return;
    if (polls < AUTO_PLAY_POLLS) return;
    this.autoPlayArmed = false;
    this.tape.startPlayback();
    this.transportChanged(now);
    this.board.pressedPlay();
  }

  /** Turbo while the KERNAL (or a loader) reads the tape with the motor on,
   *  or saves to the empty deck, or while a disk is busy: the drives run off
   *  the computer's clock, so a transfer keeps its timing at any speed. */
  updateTurbo(diskBusy: boolean): void {
    const flagReads = this.board.takeFlagReads();
    const reading = this.tape.playing && !this.tape.paused && flagReads >= TURBO_TAPE_READS;
    const writing = this.recorder.count !== this.recordedAtFrame;
    this.recordedAtFrame = this.recorder.count;
    const loading = (this.board.motor() && (reading || writing)) || diskBusy;
    if (loading) {
      this._turboActive = this.tapeTurbo;
      this.cooldown = TAPE_TURBO_COOLDOWN;
    } else if (this.cooldown > 0) {
      if (--this.cooldown === 0) this.releaseTurbo();
    } else if (this._turboActive) {
      this.releaseTurbo();
    }
  }

  private releaseTurbo(): void {
    if (!this._turboActive) return;
    this._turboActive = false;
    this.board.releaseTurbo();
  }

  /** The driver clock re-anchored at `now` (a seek, a debugger stop): the
   *  deck advances from here. */
  syncClock(now: number): void {
    if (this.stopsAt > 0) this.stopsAt += now - this.tapeLastT;
    this.tapeLastT = now;
  }

  /** A reset: an empty recorder, the motor line dropped, a mounted tape
   *  paused, PLAY up on one that has run out, the turbo off. */
  reset(now: number): void {
    this.recorder.reset();
    this.recordedAtFrame = 0;
    this.motorWasOn = false;
    this.stopsAt = 0;
    this.leaderLeft = 0;
    if (this.tape.loaded) this.tape.paused = true;
    this._turboActive = false;
    this.cooldown = 0;
    this.tapeLastT = now;
  }

  /** A state was loaded: re-read the board and stand between frames, so the
   *  first step after the load advances the deck from here. */
  resync(now: number): void {
    this.motorWasOn = this.board.motor();
    this.stopsAt = 0;
    this.leaderLeft = 0;
    if (this.tape.playing && !this.motorWasOn) this.tape.paused = true;
    this._turboActive = false;
    this.cooldown = 0;
    this.tapeLastT = now;
  }
}
