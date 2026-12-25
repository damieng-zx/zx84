/**
 * The mixer's sources laid out side by side, for a display that shows each
 * channel on its own: the sound chip's channels, then an add-on's, the speaker
 * and a DAC. Each is centred and carries its device's volume, as in the mix.
 */

import type { ChannelTap } from '@/cores/channel-tap.ts';
import type { AudioChannel } from '@/machines/machine.ts';
import { DcBlocker } from '@/machines/shared/dc-blocker.ts';

/** The most any machine has: an MSX with an SCC cartridge has nine. */
export const MAX_CHANNELS = 16;

/** The channels these sources make, in lane order. */
export function listChannels(
  chip: ChannelTap | null, extra: ChannelTap | null, speaker: boolean, dac: boolean,
): readonly AudioChannel[] {
  const from = (tap: ChannelTap | null) => (tap?.names ?? []).map(name => ({ name, chip: !tap!.aside }));
  return [
    ...from(chip), ...from(extra),
    ...speaker ? [{ name: 'BEEPER', chip: false }] : [],
    ...dac ? [{ name: 'DAC', chip: false }] : [],
  ];
}

export class ChannelLanes {
  /** How many there are. */
  count = 0;
  /** The current sample, one level per channel. */
  readonly levels = new Float32Array(MAX_CHANNELS);
  private chip: ChannelTap | null = null;
  private extra: ChannelTap | null = null;
  private dac = false;
  private blockers: DcBlocker[] = [];

  /** `speaker`: the machine has one, so it gets a lane. */
  constructor(private readonly speaker: boolean, private sampleRate: number) {
    this.rebuild();
  }

  setSampleRate(rate: number): void {
    this.sampleRate = rate;
    for (const b of this.blockers) b.setSampleRate(rate);
  }

  /** Match the sources now fitted. True when that changed the lanes. */
  follow(chip: ChannelTap | null, extra: ChannelTap | null, dac: boolean): boolean {
    if (chip === this.chip && extra === this.extra && dac === this.dac) return false;
    this.release();
    this.chip = chip;
    this.extra = extra;
    this.dac = dac;
    if (chip) chip.on = true;
    if (extra) extra.on = true;
    this.rebuild();
    return true;
  }

  /** Stop the chips keeping their channels. */
  release(): void {
    if (this.chip) this.chip.on = false;
    if (this.extra) this.extra.on = false;
  }

  /** Take the sample the sources have just generated. The speaker and DAC levels
   *  come centred and with their volume applied. */
  sample(chipGain: number, extraGain: number, speaker: number, dac: number): void {
    const { levels, blockers, chip, extra } = this;
    const chipCount = chip ? chip.names.length : 0;
    chip?.read(levels, 0);
    extra?.read(levels, chipCount);
    for (let i = 0; i < blockers.length; i++) {
      levels[i] = blockers[i].process(levels[i]) * (i < chipCount ? chipGain : extraGain);
    }
    let at = blockers.length;
    if (this.speaker) levels[at++] = speaker;
    if (this.dac) levels[at] = dac;
  }

  private rebuild(): void {
    this.count = listChannels(this.chip, this.extra, this.speaker, this.dac).length;
    const tapped = this.count - Number(this.speaker) - Number(this.dac);
    this.blockers = Array.from({ length: tapped }, () => new DcBlocker(this.sampleRate));
  }
}
