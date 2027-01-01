/**
 * Edge loading: while turbo runs a tape, jump over the time a loader spends
 * waiting for the next edge.
 *
 * The wait is a short loop (see sampling-loop.ts). When the CPU has just been
 * seen going once round it, and that changed nothing the next pass depends on,
 * every further pass is known in full until the tape's level changes, the
 * counter runs out or the frame ends. So those passes are added up instead of
 * run: the counter, the clock, R, the deck, the port-read counts and the
 * auto-stop detector all move on by as many passes, and the CPU then runs the
 * pass that sees the edge.
 *
 * The fixed delays that loaders put between an edge and the next wait are
 * added up in the same way, as they are nothing but a count.
 *
 * Nothing about a loader is guessed, and the result is the same to the last
 * register as running every pass. Where the loop is not understood, nothing is
 * skipped and the load goes on at turbo's own speed.
 *
 * Only for frames without contention, which would change the length of a pass.
 */

import type { Spectrum } from '@/machines/spectrum/spectrum.ts';
import { readLoop, sameCode, type SamplingLoop } from '@/machines/spectrum/sampling-loop.ts';

/** Two reads further apart than this are not one loop. The ROM's takes 59. */
const MAX_PASS_T = 400;
/** More instructions than this between two reads are not a loop worth knowing. */
const MAX_PASS_LENGTH = 40;
/** Times in a frame that the code round one port read is looked at and refused
 *  before it is left alone until the next. The pass seen can be a wrong one:
 *  some loaders also read the port once a byte from another part of their code,
 *  and a loop may go another way round while a key is down. */
const MAX_TRIES = 4;
/** Times in a row that a known loop is come into, or left, without once going
 *  round the way it was first seen to, before it is looked at afresh. */
const MAX_STRAYS = 8;
/** One round of DEC A ; JR NZ, and of DJNZ, when it jumps. */
const DEC_JR_T = 4 + 12, DJNZ_T = 13;

export class EdgeLoader {
  /** The user's choice ('tape-edge-load'). */
  enabled = false;
  /** Set for each frame that may be skipped through: the port tells us of reads. */
  watching = false;

  /** Waits cut short, and the T-states jumped over, since the last reset. */
  skips = 0;
  skippedT = 0;

  // The last read of the port while the tape was moving.
  private readT = 0;
  private readB = 0;
  private readLevel = 0;
  private readAllRows = false;
  /** One was made by the instruction that has just run. */
  private unseen = false;

  /** Loops understood so far, by the address after their port read. */
  private readonly loops = new Map<number, SamplingLoop>();
  /** Refusals this frame, by the same address. */
  private readonly tries = new Map<number, number>();
  private loop: SamplingLoop | null = null;
  private strays = 0;

  // A pass being recorded, to be read when it comes back to the port.
  private pass: number[] | null = null;
  private lastPc = -1;
  private lastT = 0;

  // The pass under way: the place in the loop's path that should be next (0 when
  // it is not being followed) and the state it began with.
  private at = 0;
  private startT = 0;
  private startCounter = 0;
  private startBcde = 0;
  private startHlaf = 0;

  /** A skipped read as the detector sees it. */
  private readonly skipped = { tStates: 0, b: 0 };

  constructor(private readonly s: Spectrum) {}

  /** Machine reset: forget every loop. */
  reset(): void {
    this.loops.clear();
    this.loop = null;
    this.lastPc = -1;
    this.skips = 0;
    this.skippedT = 0;
    this.beginFrame();
  }

  /** A frame is about to run. Keys change between frames, so a pass has to be
   *  seen whole within one. */
  beginFrame(): void {
    this.at = 0;
    this.pass = null;
    this.unseen = false;
    if (this.tries.size > 0) this.tries.clear();
  }

  /** The CPU has read the ULA with the tape moving, and been given `level`. */
  noteRead(port: number, level: number): void {
    const { cpu } = this.s;
    this.unseen = true;
    this.readT = cpu.tStates;
    this.readB = cpu.b;
    this.readLevel = level;
    this.readAllRows = (port >> 8) === 0xFF;
  }

  /** After every instruction while the tape moves, with the deck caught up and
   *  any interrupt taken. One that is taken puts PC off the loop's path, and one
   *  that is still waiting needs an EI first, which no loop here has. */
  step(frameEnd: number): void {
    const { pc } = this.s.cpu;
    if (this.unseen) {
      this.unseen = false;
      if (this.at === 0 || this.loop!.afterRead !== pc) this.identify(pc);
    }
    if (this.pass !== null) {
      if (this.pass.length < MAX_PASS_LENGTH) this.pass.push(pc);
      else this.pass = null;
    }
    const { loop } = this;
    if (loop === null) { this.skipDelay(pc, frameEnd); return; }
    if (this.at > 0) {
      if (pc !== loop.path[this.at]) {
        this.at = 0;
        if (++this.strays > MAX_STRAYS) { this.forget(loop); return; }
      } else if (++this.at < loop.path.length) return;
      else {
        this.strays = 0;
        this.passDone(loop, frameEnd);
        return;
      }
    }
    if (pc === loop.head) this.beginPass(loop);
    else this.skipDelay(pc, frameEnd);
  }

  /** A fixed wait between edges, which is one of two loops that touch nothing
   *  else: DEC A ; JR NZ back to it, or DJNZ to itself. All but the last round
   *  go, which sets the flags and leaves by itself. */
  private skipDelay(pc: number, frameEnd: number): void {
    const { s } = this;
    const { cpu } = s;
    const mem = s.memory.flat;
    const op = mem[pc];
    if (op === 0x3D) {
      if (mem[(pc + 1) & 0xFFFF] !== 0x20 || mem[(pc + 2) & 0xFFFF] !== 0xFD) return;
    } else if (op !== 0x10 || mem[(pc + 1) & 0xFFFF] !== 0xFE) return;
    // Straight after an EI the frame interrupt may be due one instruction on.
    if (cpu.eiDelay) return;
    const byA = op === 0x3D;
    const roundT = byA ? DEC_JR_T : DJNZ_T;
    const rounds = Math.min(
      (byA ? cpu.a : cpu.b) - 1,                                // a count of 0 is 256: run one first
      Math.ceil((frameEnd - cpu.tStates) / roundT) - 1,
      // Never past a change on the tape, which may stop the deck.
      Math.floor(s.tape.levelHoldsFor() / roundT),
    );
    if (rounds <= 0) return;
    if (byA) cpu.a -= rounds;
    else cpu.b -= rounds;
    cpu.memptr = pc;                                            // where the jumps went
    this.pass = null;
    this.advance(rounds * roundT, rounds * (byA ? 2 : 1));
  }

  /** Move the clock, R and the deck on over instructions that were not run. */
  private advance(t: number, fetches: number): void {
    const { cpu } = this.s;
    cpu.fetches += fetches;
    cpu.r = (cpu.r & 0x80) | ((cpu.r + fetches) & 0x7F);
    cpu.tStates += t;
    this.s.advanceTapeTo();
    this.skips++;
    this.skippedT += t;
  }

  /** A read by a loop that is not being followed: find it, or learn it. */
  private identify(pc: number): void {
    const mem = this.s.memory.flat;
    const sinceLast = this.readT - this.lastT;
    const again = pc === this.lastPc && sinceLast > 0 && sinceLast <= MAX_PASS_T;
    this.lastPc = pc;
    this.lastT = this.readT;

    if (this.pass !== null) {
      const { pass } = this;
      this.pass = null;
      if (again) {
        const loop = readLoop(mem, pass);
        if (loop !== null) {
          this.loops.set(pc, loop);
          this.follow(loop);
          return;
        }
        this.tries.set(pc, (this.tries.get(pc) ?? 0) + 1);
      }
    }

    const known = this.loops.get(pc);
    if (known !== undefined) {
      if (known !== this.loop) this.strays = 0;
      if (++this.strays <= MAX_STRAYS) { this.follow(known); return; }
      this.forget(known);
    }
    if (again && (this.tries.get(pc) ?? 0) < MAX_TRIES) this.pass = [];
  }

  private follow(loop: SamplingLoop | null): void {
    this.loop = loop;
    this.at = 0;
  }

  private forget(loop: SamplingLoop): void {
    this.loops.delete(loop.afterRead);
    if (this.loop === loop) this.follow(null);
    this.strays = 0;
  }

  private beginPass(loop: SamplingLoop): void {
    const { cpu } = this.s;
    const count = loop.counter;
    this.at = 1;
    this.startT = cpu.tStates;
    this.startCounter = count < 0 ? 0 : this.counter(count);
    this.startBcde = this.bcde() & loop.liveBcde;
    this.startHlaf = this.hlaf() & loop.liveHlaf;
  }

  /** The CPU is back at the head, having gone round exactly as the loop was
   *  first seen to. If what decides a pass is as it was then, the next one will
   *  end as this did, with the counter one further on, and so will the rest. */
  private passDone(loop: SamplingLoop, frameEnd: number): void {
    const { cpu, tape } = this.s;
    const count = loop.counter;
    const now = cpu.tStates;
    const counter = count < 0 ? 0 : this.counter(count);
    // The next pass begins as this one did. It goes the same way if it is also
    // given the same level: the deck may have moved on since the read, and with
    // IN r,(C) the read may have been of some other port.
    if (this.readT > this.startT && this.readLevel === tape.earBit
        && ((counter - this.startCounter) << 24 >> 24) === loop.step
        && (this.bcde() & loop.liveBcde) === this.startBcde
        && (this.hlaf() & loop.liveHlaf) === this.startHlaf) {
      // Written over since it was read: start again with what is there now.
      if (!sameCode(loop, this.s.memory.flat)) { this.forget(loop); return; }
      const passT = now - this.startT;
      let passes = this.readsBefore(now + tape.levelHoldsFor(), passT);
      // Reach the end of the frame by running to it.
      passes = Math.min(passes, Math.ceil((frameEnd - now) / passT) - 1);
      // Leave the count that ends at zero to the loader: it is its time-out.
      if (loop.step === 1) passes = Math.min(passes, 0xFF - counter);
      else if (loop.step === -1) passes = Math.min(passes, counter - 1);
      // Likewise the read on which the detector makes up its mind.
      if (!tape.finished) {
        passes = Math.min(passes, this.readsBefore(this.s.loaderDetector.windowEndT, passT));
      }
      if (passes > 0) this.skip(loop, passes, passT, counter);
    }
    this.beginPass(loop);
  }

  /** How many more reads, `passT` apart, come before `t`. */
  private readsBefore(t: number, passT: number): number {
    return Math.ceil((t - this.readT) / passT) - 1;
  }

  /** Do to the machine what `passes` more passes would. */
  private skip(loop: SamplingLoop, passes: number, passT: number, counter: number): void {
    const { s, skipped } = this;
    const { activity } = s;
    const stepB = loop.counter === 0 ? loop.step : 0;
    const listening = !s.tape.finished;
    for (let i = 0; i < passes; i++) {
      this.readT += passT;
      this.readB = (this.readB + stepB) & 0xFF;
      if (!listening) continue;
      skipped.tStates = this.readT;
      skipped.b = this.readB;
      s.loaderDetector.onULARead(skipped, true);
    }
    activity.ulaReads += passes;
    activity.tapePolls += passes;
    if (this.readAllRows) activity.earReads += passes;

    if (loop.counter >= 0) this.setCounter(loop.counter, counter + loop.step * passes);
    this.advance(passes * passT, passes * loop.fetches);
  }

  private counter(r: number): number {
    const { cpu } = this.s;
    switch (r) {
      case 0: return cpu.b;
      case 1: return cpu.c;
      case 2: return cpu.d;
      case 3: return cpu.e;
      case 4: return cpu.h;
      default: return cpu.l;
    }
  }

  private setCounter(r: number, value: number): void {
    const { cpu } = this.s;
    switch (r) {
      case 0: cpu.b = value; break;
      case 1: cpu.c = value; break;
      case 2: cpu.d = value; break;
      case 3: cpu.e = value; break;
      case 4: cpu.h = value; break;
      default: cpu.l = value;
    }
  }

  private bcde(): number {
    const { b, c, d, e } = this.s.cpu;
    return b << 24 | c << 16 | d << 8 | e;
  }

  private hlaf(): number {
    const { h, l, a, f } = this.s.cpu;
    return h << 24 | l << 16 | a << 8 | f;
  }
}
