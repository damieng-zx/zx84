/**
 * The J&K speech synthesiser for the TC-01: a box with a General Instrument
 * SP0256-AL2 in it, on a ribbon cable to the user I/O socket. That socket is port B
 * of the Z80 PIO (data 0x32, control 0x33; Hardware Manual, page 3.18).
 *
 *   PB0-PB5  the number of a speech sound (the chip's A1 to A6)
 *   PB6      0 when the chip is silent, 1 while it speaks (SBY, inverted)
 *   PB7      /ALD: the falling edge hands the chip the number
 *
 * The manual names the chip, the socket and the numbers, but no circuit of the box
 * has been found, so the three lines are worked out from the programs that came
 * with it, read against the SP0256-AL2 data sheet:
 *
 *   - They wait for PB6 to be 0. That it means silent, not just room in the chip's
 *     buffer (LRQ), follows from what they send after one wait. DEMO sends the two
 *     sounds of a letter's name, and START the last sound and the pause that stops
 *     it. With LRQ the second of each would find the buffer full and be lost.
 *   - They follow a number with 128 to end the strobe.
 *   - PB7 is pulled high in the box. START and the games never send that 128 between
 *     sounds: turning the port to input to look at PB6 has to end the strobe, or
 *     they would speak only one. The next edge then comes as the port is turned back
 *     to output, with the last number still in its output register.
 *
 * The box has no reset: the socket carries none.
 */

import type { ChannelTap } from '@/cores/channel-tap.ts';
import type { AuxRomRequest } from '@/machines/machine.ts';
import type { MonoAudioSource } from '@/machines/shared/audio-mixer.ts';
import { Sp0256Voice } from '@/machines/shared/sp0256-voice.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { EINSTEIN_CPU_CLOCK } from './constants.ts';

const SOUND = 0x3F;
const SPEAKING = 0x40;
const ALD = 0x80;

export class EinsteinSpeechUnit implements MonoAudioSource {
  private readonly voice = new Sp0256Voice(EINSTEIN_CPU_CLOCK);
  readonly chip = this.voice.chip;

  /** The box is wanted. It is only {@link fitted} once its chip has a ROM. */
  enabled = false;
  /** Sounds the chip has taken, and the last of them, for a status display. */
  accepted = 0;
  lastSound = -1;

  /** PB7 as the box last saw it. */
  private strobe = ALD;

  get fitted(): boolean { return this.enabled && this.chip.romLoaded; }

  loadRom(data: Uint8Array): void { this.chip.loadRom(data); }

  /** Switched off and on again. */
  reset(): void {
    this.voice.reset();
    this.strobe = ALD;
    this.accepted = 0;
    this.lastSound = -1;
  }

  /** The PIO drives the socket's lines: `driven` has a 1 for each it drives, and
   *  the rest are pulled high. */
  drive(levels: number, driven: number): void {
    if (!this.fitted) return;
    const lines = levels | (~driven & 0xFF);
    const strobe = lines & ALD;
    if (this.strobe !== 0 && strobe === 0) {
      const sound = lines & SOUND;
      if (this.chip.writeAld(sound)) {
        this.accepted++;
        this.lastSound = sound;
      }
    }
    this.strobe = strobe;
  }

  /** The levels the box puts on the lines. */
  read(): number { return this.fitted && this.chip.idle ? 0xFF & ~SPEAKING : 0xFF; }

  setAudioRate(rate: number): void { this.voice.setRates(EINSTEIN_CPU_CLOCK, rate); }
  advance(tStates: number): void { this.voice.advance(tStates); }
  generateSampleMono(): number { return this.voice.generateSampleMono(); }
  get channels(): ChannelTap { return this.voice.channels; }

  saveState(w: StateWriter): void {
    w.u8(this.strobe);
    this.voice.saveState(w);
  }

  loadState(r: StateReader): void {
    this.strobe = r.u8() & ALD;
    this.voice.loadState(r);
    this.accepted = 0;
    this.lastSound = -1;
  }
}

/** The SP0256-AL2's own ROM, which the Currah µSpeech uses too: the cached copy
 *  serves both. */
export function einsteinSpeechRom(unit: EinsteinSpeechUnit): AuxRomRequest {
  return {
    cacheKey: 'sp0256-al2-rom', source: 'sinclair/sp0256-al2.rom',
    fetchingMsg: 'Fetching the speech synthesiser’s ROM…',
    loadedMsg: (n) => `Speech synthesiser ROM loaded (${n} bytes)`,
    failMsg: 'Failed to load the speech synthesiser’s ROM', failId: 'einstein-speech',
    apply: (data) => unit.loadRom(data),
    awaitLoad: true,
  };
}
