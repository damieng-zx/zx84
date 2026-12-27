/**
 * What a sound chip's channels are playing at one moment: the pitch each one's
 * registers ask for, how loud it is, and whether noise is part of it. Read from
 * the chip's own state, never from the sound it makes.
 */

/** The most channels one set of notes holds. */
export const MAX_NOTE_CHANNELS = 16;

/** Outside these a pitch is a click, an effect or a sample trick, not a note. */
const LOWEST_HZ = 20;
const HIGHEST_HZ = 20_000;
/** Quieter than this counts as silent. */
const SILENT = 0.01;

export class ChannelNotes {
  /** The pitch in Hz, or 0 where there is none to give. */
  readonly hz = new Float32Array(MAX_NOTE_CHANNELS);
  /** How loud, 0 (silent) to 1, on the scale of the chip's volume control. */
  readonly level = new Float32Array(MAX_NOTE_CHANNELS);
  /** 1 while the channel is making noise, alone or over its tone. */
  readonly noise = new Uint8Array(MAX_NOTE_CHANNELS);
  /** 1 where the ear may well hear some other pitch than the one given. */
  readonly rough = new Uint8Array(MAX_NOTE_CHANNELS);

  /** Set channel `i`. A channel with neither a pitch nor noise is silent. */
  set(i: number, hz: number, level: number, noise = false, rough = false): void {
    const pitched = hz >= LOWEST_HZ && hz <= HIGHEST_HZ;
    const heard = level >= SILENT && (pitched || noise);
    this.hz[i] = heard && pitched ? hz : 0;
    this.level[i] = heard ? Math.min(1, level) : 0;
    this.noise[i] = heard && noise ? 1 : 0;
    this.rough[i] = heard && pitched && rough ? 1 : 0;
  }
}
