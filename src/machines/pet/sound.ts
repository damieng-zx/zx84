/**
 * The PET's sound: CB2 of the VIA, through a transistor to a small speaker in
 * the later machines and to whatever people wired to the user port of the
 * others.
 *
 * Programs make tones by leaving the VIA's shift register running round and
 * round at timer 2's rate (ACR mode 100): a pattern of eight bits, each lasting
 * 2(N + 2) cycles, and the pattern is the timbre. They also click CB2 up and
 * down by hand, through the PCR.
 *
 * The VIA is stepped from here, a cycle at a time while it shifts, so that
 * every edge is where it belongs; `advanceTo` is what keeps the VIA's time.
 */

import type { ChannelNotes } from '@/cores/channel-notes.ts';
import { VIA_SR_DISABLED, VIA_SR_OUT_FREE_T2, type M6522 } from '@/cores/m6522.ts';
import { VideoChipSound } from '@/machines/shared/cbm/video-chip-sound.ts';
import { PET_CLOCK } from './constants.ts';

export class PetSound extends VideoChipSound {
  constructor(private readonly via: M6522) { super(new Uint8Array(0), PET_CLOCK, ['CB2']); }

  /** The pin's level, 0 or 1. An idle line is silence whichever way it is. */
  private get level(): number { return this.via.cb2Out ? 1 : 0; }

  private emitCycle(): void {
    if (this.channels.on) {
      this.channels.add(0, this.level);
      this.channels.weigh(1);
    }
    this.addLevel(this.level);
  }

  /** Bring the VIA, and the sound it makes, up to cycle `t`. */
  advanceTo(t: number): void {
    let n = Math.floor(t - this.now);
    if (n <= 0) return;
    this.now += n;
    if (this.via.srMode === VIA_SR_DISABLED) {
      this.via.addCycles(n);
      if (this.audible) while (n-- > 0) this.emitCycle();
      return;
    }
    while (n-- > 0) {
      this.via.tick();
      if (this.audible) this.emitCycle();
    }
  }

  /** The tone the shift register makes: as many waves a turn as the pattern has. */
  protected readNotes(out: ChannelNotes, at: number): void {
    const { sr, t2Latch, srMode } = this.via;
    const turned = ((sr << 1) | (sr >> 7)) & 0xFF;
    let edges = 0;
    for (let v = sr ^ turned; v !== 0; v >>= 1) edges += v & 1;
    const waves = edges / 2;
    const playing = srMode === VIA_SR_OUT_FREE_T2 && waves > 0;
    // Two waves of different lengths sound as the whole turn.
    const even = waves === 1 || sr === (((sr << 4) | (sr >> 4)) & 0xFF);
    const turnHz = PET_CLOCK / (16 * ((t2Latch & 0xFF) + 2));
    out.set(at, playing ? turnHz * (even ? waves : 1) : 0, playing ? 1 : 0, false, !even);
  }
}
