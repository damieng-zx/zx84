/**
 * SAA1099 sound card — the SAM Coupé's sound chip on the Spectrum's bus, as
 * fitted to Mick's ZXM-SoundCard (micklab.ru, whose card page gives the ports,
 * the control code and the clock).
 *
 * Two write-only ports, at the SAM's own addresses: 0x01FF selects a register
 * and 0x00FF writes it. The low address byte is decoded in full, A15 and A14
 * must be low, and A8 picks between the two; A9-A13 are free.
 *
 * The SAA1099 has no reset pin, so the card silences it by stopping its clock.
 * The switch is in a control code sent to the AY's register port, 0xFFFD: bits
 * 7-4 set mark the code, and bit 3 low lets the clock run (0xF6 on, 0xFE off).
 * A machine reset stops the clock, so software has to send the code before it is
 * heard. The chip still takes register writes with its clock stopped.
 *
 * The real card has a pair of AY-compatible chips as well, which the other bits
 * of the control code are for. They are not emulated.
 *
 * The chip itself is `cores/saa1099.ts`. This class is the port decode, the
 * switch, and the chip's clock: it has its own crystal, so its time is worked
 * out from the CPU's here.
 */

import type { ChannelTap } from '@/cores/channel-tap.ts';
import { SAA1099 } from '@/cores/saa1099.ts';
import type { StereoAudioSource } from '@/machines/shared/audio-mixer.ts';

/** The chip's crystal, the same 8 MHz as in the SAM. */
export const SAA_CARD_CLOCK = 8_000_000;

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

export class SaaCard implements StereoAudioSource {
  /** Fitted (Peripherals pane). A card that is not fitted ignores the bus. */
  fitted = false;

  /** Whether the chip's clock is running (the control code's bit 3). */
  clocked = false;

  readonly chip = new SAA1099(SAA_CARD_CLOCK);

  // Time is counted in units that divide a CPU T-state, a chip clock and an
  // output sample exactly, so nothing drifts and every sample is a full one.
  private cpuClock = 0;
  private audioRate = 0;
  private unitsPerT = 1;
  private unitsPerSample = 1;
  /** CPU time the chip has not yet been run for. */
  private owed = 0;
  /** How much of the current output sample the chip has been run for. */
  private made = 0;

  constructor() { this.ensureRates(3_500_000, 44_100); }

  /** The chip's channels while it can be heard. Its registers go on asking for
   *  their last notes after the clock stops. */
  get channels(): ChannelTap | undefined { return this.clocked ? this.chip.channels : undefined; }

  /** Follow the CPU clock and output rate. Costs nothing while they hold. */
  ensureRates(cpuClock: number, audioRate: number): void {
    if (cpuClock === this.cpuClock && audioRate === this.audioRate) return;
    this.cpuClock = cpuClock;
    this.audioRate = audioRate;
    const lcm = (a: number, b: number) => a / gcd(a, b) * b;
    const second = lcm(lcm(cpuClock, SAA_CARD_CLOCK), audioRate);
    this.unitsPerT = second / cpuClock;
    this.unitsPerSample = second / audioRate;
    this.chip.setClockScale(second / SAA_CARD_CLOCK);
    this.discardPending();
  }

  /** Whether the chip answers this port: 0x00FF or 0x01FF, or a mirror of them. */
  matchPort(port: number): boolean {
    return (port & 0xC0FF) === 0x00FF;
  }

  /** OUT to one of the chip's two ports. */
  writePort(port: number, value: number): void {
    this.catchUp();
    if (port & 0x100) this.chip.select(value);
    else this.chip.write(value);
  }

  /** Whether the card sees this port as the AY's register port, 0xFFFD. */
  matchControlPort(port: number): boolean {
    return (port & 0xC0FF) === 0xC0FD;
  }

  /** OUT to the AY's register port. Only a control code means anything here. */
  writeControl(value: number): void {
    if ((value & 0xF0) !== 0xF0) return;
    this.catchUp();
    this.clocked = (value & 0x08) === 0;
  }

  /** The CPU has run for `tStates`. */
  advance(tStates: number): void { this.owed += tStates * this.unitsPerT; }

  /** Bring the chip up to the CPU, but not past the end of the current sample. */
  private catchUp(): void {
    const units = Math.min(this.owed, this.unitsPerSample - this.made);
    if (units > 0) this.run(units);
  }

  private run(units: number): void {
    if (this.clocked) this.chip.advance(units);
    this.owed -= units;
    this.made += units;
  }

  /** The next output sample, silent while the clock is stopped. The mixer decides
   *  when one is due. */
  generateSampleStereo(): { left: number; right: number } {
    const rest = this.unitsPerSample - this.made;
    if (rest > 0) this.run(rest);
    this.made = 0;
    return this.chip.generateSampleStereo();
  }

  /** Drop time that will not be heard, as the mixer does with its own in turbo. */
  discardPending(): void {
    this.owed = this.made = 0;
    this.chip.discardSample();
  }

  /** Machine reset: the clock stops. The chip's registers are out of its reach. */
  reset(): void {
    this.clocked = false;
    this.discardPending();
  }
}
