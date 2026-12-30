/**
 * What the second processors' boards share: the Tube chip, and keeping time with
 * the BBC on the other side of it.
 *
 * The BBC runs an instruction, and then the board runs until it has caught up. An
 * instruction of the board's is only begun once everything the BBC did before the
 * end of its Tube access is known, so the board stays up to `lead` behind. When
 * the BBC goes to the Tube itself, the board is brought up to that cycle first,
 * and an access of its own that meets the BBC's there finds it waiting: so each
 * side sees what the other did in the order it was done.
 *
 * All of this has to be after every one of the BBC's instructions: it sends a long
 * block a byte every 10 µs without asking whether the last was taken.
 *
 * Time is counted in cycles of the board's crystal.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import { TubeUla } from './tube-ula.ts';

/** `lineAge` need not count further than this. */
const LONG_AGO = 1_000_000;

export abstract class TubeBoard {
  readonly tube = new TubeUla();

  /** How far the board is behind the BBC; below zero when it is ahead. */
  protected behind = 0;
  /** Time since the BBC last asserted one of the board's interrupt lines. */
  protected lineAge = LONG_AGO;

  /** Of the BBC's instruction in progress, the time the board already has. */
  private granted = 0;
  /** The access the BBC is waiting to make, or -1, and the byte it is writing, or
   *  -1 for a read. */
  private hostReg = -1;
  private hostValue = -1;
  private hostResult = 0;

  /** `hostCycle`: one of the BBC's 2 MHz cycles. */
  constructor(protected readonly hostCycle: number) {
    this.tube.onNmi = () => { this.lineAge = 0; this.nmiAsserted(); };
    this.tube.onIrq = (asserted) => { if (asserted) this.lineAge = 0; this.irqChanged(asserted); };
    // Never in the middle of an instruction: the CPU has been stopped until now.
    this.tube.onParasiteReset = (held) => { if (!held) this.resetCpu(); };
  }

  /** The BBC's reset line: power-on and BREAK. */
  reset(): void {
    this.tube.reset();
    this.resetCpu();
    this.behind = this.granted = 0;
    this.lineAge = LONG_AGO;
  }

  /** The BBC has run an instruction of this many cycles. */
  run(hostCycles: number): void {
    this.grant(hostCycles * this.hostCycle);
    this.granted = 0;
  }

  /** The BBC's own accesses, `cycle` cycles into its instruction. */
  hostRead(reg: number, cycle: number): number {
    this.hostAccess(reg, -1, cycle);
    return this.hostResult;
  }
  hostWrite(reg: number, value: number, cycle: number): void { this.hostAccess(reg, value, cycle); }

  private hostAccess(reg: number, value: number, cycle: number): void {
    this.hostReg = reg;
    this.hostValue = value;
    this.grant((cycle + 1) * this.hostCycle);
    if (this.hostReg >= 0) this.letHostIn();
  }

  /** The BBC's instruction is `time` old: let the board run to there. */
  private grant(time: number): void {
    const more = time - this.granted;
    if (more <= 0) return;
    this.granted = time;
    if (this.tube.parasiteHeld) { this.behind = 0; return; }
    this.behind += more;
    if (this.lineAge < LONG_AGO) this.lineAge += more;
    this.advance();
  }

  /** The BBC is waiting to make an access, in the last cycle the board has been
   *  given. */
  protected get hostWaiting(): boolean { return this.hostReg >= 0; }

  /** Make the access the BBC is waiting to make. */
  protected letHostIn(): void {
    const reg = this.hostReg;
    this.hostReg = -1;
    if (this.hostValue < 0) this.hostResult = this.tube.hostRead(reg);
    else this.tube.hostWrite(reg, this.hostValue);
  }

  /** Run until no more than the lead behind, or held in reset. */
  protected abstract advance(): void;
  protected abstract resetCpu(): void;
  protected abstract nmiAsserted(): void;
  protected abstract irqChanged(asserted: boolean): void;

  protected saveTiming(w: StateSink): void { w.i32(this.behind); w.i32(this.lineAge); }
  protected loadTiming(r: StateSource): void { this.behind = r.i32(); this.lineAge = r.i32(); this.granted = 0; }
}
