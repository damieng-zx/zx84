/**
 * Tape auto play/stop detector: decides from a program's reads of the ULA port
 * whether it is loading from tape.
 *
 * A loader finds each edge on the tape by sampling the EAR bit in a loop of
 * fixed length, and a register counts the passes to time the pulse. In the 48K
 * ROM that is LD-SAMPLE (05ED):
 *
 *   INC B : RET Z : LD A,7F : IN A,(FE) : RRA : RET NC : XOR C : AND 20 : JR Z
 *   4       5       7         11          4     5        4       7        12
 *
 * One read every 59 T-states with B one higher each time. Loaders with their
 * own routine mostly keep that loop with another length, some counting B down.
 *
 * Reading the keyboard looks different even when it is as fast. The ROM's
 * KEY-SCAN (028E) also reads every 59 T-states, but B is the half-row address,
 * whose one low bit moves along: FE, FD, FB, F7... never two equal steps
 * running. A loop that waits for a key leaves B alone, or counts far slower.
 *
 * So reads are grouped into runs, one steady interval and one steady step of B,
 * and a loader is known by its runs. Its interval and step are then its shape,
 * and time is judged a window at a time by how much of the reading had that
 * shape. A loader whose counter is not B cannot be told from a wait for a key
 * by one run, so it never starts the deck. With the deck running the tape's own
 * edges give it away: they cut its loop short after ever-changing numbers of
 * passes, where a key-reading loop repeats exactly or runs on unbroken.
 *
 * The thresholds are assumptions, chosen from the loops and pulse lengths above.
 */

/** What the detector reads of the CPU: its T-state counter, which runs on from
 *  frame to frame, and register B. */
export interface LoaderDetectorCpu { tStates: number; b: number; }

/** Longest pass that can still be a sampling loop. The ROM's shortest pulse is
 *  667 T-states, which must hold a few passes to be measured. */
const MAX_PASS_T = 300;
/** Interval jitter allowed when B does not vouch for the loop: the ULA holds
 *  each contended access up to 6 T-states, and a pass has two or three. */
const FLAT_JITTER_T = 16;
/** Passes in one unbroken run that start the deck: 650 T-states (0.19 ms) of
 *  the ROM's loop. A scan of the eight half-rows, or of nine or ten chosen keys,
 *  is shorter even when it counts with B. */
const START_PASSES = 11;
/** The same evidence gathered over several runs, with the tape's edges between
 *  them, recognises a loader when the deck is already running. */
const KNOWN_PASSES = 20;
/** A gap in the polling after which that evidence is stale. The longest pulse
 *  of a normal block is the pilot's 2168; a frame is about 70000. */
const STALE_T = 10_000;

/** Reads are judged in windows of this length, just under a frame so that a
 *  scan made once a frame gets a window to itself. */
const WINDOW_T = 60_000;
/** Reads in a window that are too few for a loader: even a pilot has 27 pulses
 *  in that time, each sampled several times. */
const SPARSE_READS = 64;
/** Runs in a window that show a loop being cut short by edges. */
const EDGE_RUNS = 16;
/** Windows of that in a row that recognise a loader not counting in B. */
const EDGE_WINDOWS = 3;

/** Doubt needed to stop the deck, and how much each kind of window adds.
 *  Reading keys is plain enough, but BASIC does it for a second or so between
 *  the parts of an ordinary load, so allow a second and a half. */
const STOP_DOUBT = 225;
const SCAN_DOUBT = 3;
/** Longer after a loader that could not start the deck again by itself. */
const SCAN_DOUBT_FLAT = 2;
/** An unbroken wait may be for a key or, with a counter other than B, for the
 *  next block. Pauses between blocks last a second or two: allow nearly four. */
const WAIT_DOUBT = 1;

/** T-states without polling that end `loaderActive`: half a second at 3.5 MHz,
 *  or a few frames once the program is playing AY music. */
const IDLE_T = 1_750_000;
const IDLE_FRAMES_AY = 4;

/** Whether an interval belongs to the loop whose shortest pass is `low`. Half
 *  as long again allows for a loop running in contended memory. */
function near(interval: number, low: number): boolean {
  return Math.abs(interval - low) * 2 <= low;
}

/** Whether B addresses one keyboard half-row (a single low bit). */
function isHalfRow(b: number): boolean {
  const low = ~b & 0xFF;
  return low !== 0 && (low & (low - 1)) === 0;
}

export class LoaderDetector {
  /** True while a loader is actively polling the tape: engages tape turbo. */
  loaderActive = false;

  /** When true, auto-start is suppressed so a game whose keyboard polling
   *  looks like a loader can't yank the tape back on. Cleared by reset() and
   *  by the user manually pressing play. */
  userOverride = false;

  // The previous read.
  private lastT = 0;
  private lastB = 0;
  private haveLast = false;

  // The run in progress: its step of B, shortest interval and passes so far.
  private runStep = 0;
  private runLow = 0;
  private runPasses = 0;

  // Counting shape being recognised, and the net evidence for it.
  private candidateStep = 0;
  private candidateLow = 0;
  private evidence = 0;

  /** A loader has been recognised, and the program not yet seen to move on.
   *  Outlives `loaderActive`: only then may the deck be stopped. */
  private known = false;
  /** The recognised loader's step of B (0: it counts some other way) and
   *  shortest interval. */
  private shapeStep = 0;
  private shapeLow = 0;
  /** The loader has polled in this frame, and T-states in frames since it did. */
  private polled = false;
  private idleT = 0;

  // The window in progress.
  private windowT = 0;
  private reads = 0;
  private shapePasses = 0;
  private flatPasses = 0;
  private flatRuns = 0;
  private flatChanges = 0;
  private flatLength = 0;
  private flatLow = 0;
  private halfRowReads = 0;

  private edgeWindows = 0;
  private doubt = 0;

  /** When the window in progress ends: until a read at or after this, in
   *  T-states, `onULARead` only gathers evidence and cannot stop the deck. */
  get windowEndT(): number { return this.windowT + WINDOW_T; }

  /** Called on every IN from the ULA port. Returns 'start' / 'stop' to ask the
   *  caller to change tape playback state, or null. */
  onULARead(cpu: LoaderDetectorCpu, playing: boolean): 'start' | 'stop' | null {
    const t = cpu.tStates;
    const b = cpu.b;
    const interval = t - this.lastT;
    if (!this.haveLast || interval <= 0) {
      // First read, or the clock was changed under us.
      this.startCounting();
      this.haveLast = true;
      this.windowT = t;
      this.lastT = t;
      this.lastB = b;
      this.reads = 1;
      return null;
    }

    const event = t - this.windowT >= WINDOW_T ? this.closeWindow(t, playing) : null;
    // Signed difference of the 8-bit register.
    const step = ((b - this.lastB) << 24) >> 24;
    this.reads++;
    if (step !== 0 && isHalfRow(b) && isHalfRow(this.lastB)) this.halfRowReads++;
    this.lastT = t;
    this.lastB = b;
    if (event !== null) return event;

    this.trackRun(interval, step);
    let counted = false;
    if (interval > STALE_T) this.evidence = 0;
    else if (interval <= MAX_PASS_T) counted = this.weigh(interval, step);

    if (this.known && this.shapeStep !== 0 && step === this.shapeStep
        && interval <= MAX_PASS_T && near(interval, this.shapeLow)) {
      this.shapePasses++;
      if (this.runPasses >= 2) this.polled = true;
    }

    if (playing) {
      if (counted && this.evidence >= KNOWN_PASSES) this.recognise(this.candidateStep, this.candidateLow);
    } else if (this.runStep !== 0 && this.runPasses >= START_PASSES && !this.userOverride) {
      this.recognise(this.runStep, this.runLow);
      return 'start';
    }
    return null;
  }

  /** End of a frame of `frameTstates`. `ayActive` means AY music this frame:
   *  the game has taken over from the loader. */
  onFrameEnd(frameTstates: number, ayActive = false): void {
    this.idleT = this.polled ? 0 : this.idleT + frameTstates;
    this.polled = false;
    if (this.idleT >= (ayActive ? IDLE_FRAMES_AY * frameTstates : IDLE_T)) this.loaderActive = false;
  }

  /** Called when the tape transitions between play and stop. */
  onTapePlayStateChange(): void {
    this.startCounting();
  }

  /** Machine reset, tape eject and so on. */
  reset(): void {
    this.loaderActive = false;
    this.userOverride = false;
    this.forgetLoader();
    this.startCounting();
  }

  private startCounting(): void {
    this.haveLast = false;
    this.runPasses = 0;
    this.evidence = 0;
    this.edgeWindows = 0;
    this.doubt = 0;
    this.clearWindow(0);
  }

  private clearWindow(t: number): void {
    this.windowT = t;
    this.reads = 0;
    this.shapePasses = 0;
    this.flatPasses = 0;
    this.flatRuns = 0;
    this.flatChanges = 0;
    this.halfRowReads = 0;
  }

  private recognise(step: number, low: number): void {
    this.known = true;
    this.shapeStep = step;
    this.shapeLow = low;
    this.loaderActive = true;
    this.polled = true;
    this.doubt = 0;
  }

  private forgetLoader(): void {
    this.known = false;
    this.shapeStep = 0;
    this.shapeLow = 0;
  }

  /** Extend the current run with this read, or end it and begin another. */
  private trackRun(interval: number, step: number): void {
    const isPass = interval <= MAX_PASS_T && step >= -1 && step <= 1;
    const continues = isPass && this.runPasses > 0 && step === this.runStep
      && (step === 0 ? Math.abs(interval - this.runLow) <= FLAT_JITTER_T : near(interval, this.runLow));
    if (continues) {
      this.runPasses++;
      this.runLow = Math.min(this.runLow, interval);
    } else {
      if (this.runStep === 0 && this.runPasses >= 2) {
        this.flatRuns++;
        if (this.runPasses !== this.flatLength) this.flatChanges++;
        this.flatLength = this.runPasses;
        this.flatLow = this.runLow;
      }
      this.runStep = step;
      this.runLow = interval;
      this.runPasses = isPass ? 1 : 0;
    }
    if (this.runStep === 0 && this.runPasses >= 2) this.flatPasses++;
  }

  /** Weigh a closely following read for or against a loop counting in B. The
   *  reload after an edge counts against too, but is outnumbered. Returns
   *  whether it was for. */
  private weigh(interval: number, step: number): boolean {
    const counts = step === 1 || step === -1;
    if (counts && this.evidence > 0 && step === this.candidateStep && near(interval, this.candidateLow)) {
      if (this.evidence < KNOWN_PASSES) this.evidence++;
      this.candidateLow = Math.min(this.candidateLow, interval);
      return true;
    }
    if (counts && this.evidence === 0) {
      this.candidateStep = step;
      this.candidateLow = interval;
      this.evidence = 1;
      return true;
    }
    if (this.evidence > 0) this.evidence--;
    return false;
  }

  /** Judge the reads of the window that has just ended, and begin another. */
  private closeWindow(t: number, playing: boolean): 'stop' | null {
    const counting = this.known && this.shapeStep !== 0 && this.shapePasses * 4 >= this.reads;
    const flat = this.flatPasses * 2 >= this.reads;
    const cutByEdges = playing && flat && this.flatRuns >= EDGE_RUNS
      && this.flatChanges * 8 >= this.flatRuns;
    // A loader known not to count in B, waiting out a pause in its own loop.
    const unbroken = this.runStep === 0 && this.runPasses >= 2 ? this.runLow : this.flatLow;
    const ownWait = flat && this.known && this.shapeStep === 0 && this.flatRuns < EDGE_RUNS
      && Math.abs(unbroken - this.shapeLow) * 2 <= FLAT_JITTER_T;

    this.edgeWindows = cutByEdges ? this.edgeWindows + 1 : 0;
    if (counting || ownWait) {
      this.doubt = 0;
      if (ownWait) this.polled = true;
    } else if (cutByEdges) {
      if (this.edgeWindows >= EDGE_WINDOWS) this.recognise(0, this.flatLow);
    } else if (this.reads <= SPARSE_READS || this.halfRowReads * 2 >= this.reads) {
      this.doubt += this.shapeStep === 0 ? SCAN_DOUBT_FLAT : SCAN_DOUBT;
    } else if (flat) {
      this.doubt += WAIT_DOUBT;
    }
    // Anything else is busy but unfamiliar, and proves nothing.
    this.clearWindow(t);

    if (!this.known || this.doubt < STOP_DOUBT) return null;
    // The program has finished with the tape.
    this.forgetLoader();
    this.doubt = 0;
    if (!playing) return null;
    this.loaderActive = false;
    this.startCounting();
    return 'stop';
  }
}
