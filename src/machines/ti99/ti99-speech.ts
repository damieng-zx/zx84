/**
 * The TI Solid State Speech Synthesizer (PHP 1500): a box on the console's side
 * port with a TMS5200 and 32K of vocabulary in two TMS6100 memories.
 *
 *   9000  read: the status, or the byte a Read Byte command fetched
 *   9400  write: a command, or speech data
 *
 * A program looks for the box by reading address 0 of the vocabulary, which
 * holds >AA, and finds a word in the tree that follows. Many cartridges bring
 * speech of their own and use nothing else of the vocabulary, so when its image
 * cannot be had, one with that byte and an empty tree stands in for it.
 *
 * The chip makes its samples in step with the CPU, and they wait here in line
 * for the mixer: a write to a full buffer holds the CPU for many samples at a
 * time, and what was said meanwhile is played in order.
 */

import type { ChannelTap } from '@/cores/channel-tap.ts';
import { Tms5200, TMS5200_SAMPLE_RATE } from '@/cores/tms5200.ts';
import type { AuxRomRequest } from '@/machines/machine.ts';
import type { AudioMixer, MonoAudioSource } from '@/machines/shared/audio-mixer.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { TI99_CPU_CLOCK } from './constants.ts';

export const TI99_SPEECH_ROM_SIZE = 0x8000;
/** What marks a vocabulary at its first byte. */
const VOCABULARY_MARK = 0xAA;

/** CPU clocks to one sample. */
const SAMPLE_CLOCKS = TI99_CPU_CLOCK / TMS5200_SAMPLE_RATE;
/** How long the chip holds READY for an access (TMS5220 data manual: 23 µs for
 *  a data write, 11 for a read), in CPU clocks. */
const WRITE_WAIT = 69;
const READ_WAIT = 33;

/** Samples that can wait for the mixer: about a second. */
const QUEUE_SIZE = 0x2000;
/** The most that wait once the mixer has caught up, and what it is cut to. */
const QUEUE_SETTLED = 8;
const QUEUE_RESERVE = 2;

/** Loudness beside the sound chip, from the DAC's 7 bits and sign. UNVERIFIED:
 *  set by the level of the words, not measured on a console. */
const OUTPUT_GAIN = 1 / 128;
/** Smooths the DAC's steps. */
const OUTPUT_CUTOFF_HZ = 3500;

interface Clocked { tStates: number }

/** An image with nothing to say: the mark, an empty word tree, and after that
 *  only end-of-speech frames. */
function emptyVocabulary(): Uint8Array {
  const image = new Uint8Array(TI99_SPEECH_ROM_SIZE).fill(0xFF);
  image[0] = VOCABULARY_MARK;
  return image.fill(0, 1, 16);
}

export class Ti99Speech implements MonoAudioSource {
  readonly chip = new Tms5200();
  fitted = false;
  /** The real vocabulary is in. */
  vocabulary = false;

  /** CPU clock the next sample is due at. */
  private due = SAMPLE_CLOCKS;
  private readonly queue = new Float32Array(QUEUE_SIZE);
  private head = 0;
  private count = 0;

  private phase = 0;
  private prev = 0;
  private cur = 0;
  private out = 0;
  private clocksPerOutput = 0;
  private smoothing = 1;

  constructor(private readonly cpu: Clocked, private readonly mixer: AudioMixer) {
    this.chip.rom.data = emptyVocabulary();
  }

  loadVocabulary(image: Uint8Array): void {
    if (image.length !== TI99_SPEECH_ROM_SIZE || image[0] !== VOCABULARY_MARK) return;
    this.chip.rom.data = image.slice();
    this.vocabulary = true;
  }

  /** Power on, with the CPU's clock back at zero. */
  reset(): void {
    this.chip.reset();
    this.due = SAMPLE_CLOCKS;
    this.discard();
    this.phase = this.prev = this.cur = this.out = 0;
  }

  /** Bring the chip up to the CPU's time. */
  sync(): void {
    while (this.due <= this.cpu.tStates) {
      this.due += SAMPLE_CLOCKS;
      if (this.count === QUEUE_SIZE) this.drop(1);
      this.queue[(this.head + this.count++) % QUEUE_SIZE] = this.chip.nextSample();
    }
  }

  read(): number {
    if (!this.fitted) return 0;
    this.sync();
    this.cpu.tStates += READ_WAIT;
    return this.chip.read();
  }

  /** The CPU waits here while the chip cannot take the byte. */
  write(value: number): void {
    if (!this.fitted) return;
    this.sync();
    while (!this.chip.ready) {
      this.cpu.tStates = this.due;
      this.sync();
    }
    this.cpu.tStates += WRITE_WAIT;
    this.chip.write(value);
  }

  // ── Sound ──────────────────────────────────────────────────────────────

  private drop(samples: number): void {
    this.head = (this.head + samples) % QUEUE_SIZE;
    this.count -= samples;
  }

  /** Forget what has not been played, while the machine runs without sound. */
  discard(): void { this.head = this.count = 0; }

  /** The mixer has caught up with the CPU: leave no lasting delay behind. */
  settle(): void {
    if (this.count > QUEUE_SETTLED) this.drop(this.count - QUEUE_RESERVE);
  }

  readonly channels: ChannelTap = {
    names: ['SPEECH'], aside: true, on: false,
    read: (out, at) => { out[at] = this.out; },
  };

  generateSampleMono(): number {
    const clocks = this.mixer.tStatesPerSample;
    if (clocks !== this.clocksPerOutput) {
      this.clocksPerOutput = clocks;
      this.smoothing = 1 - Math.exp(-2 * Math.PI * OUTPUT_CUTOFF_HZ * clocks / TI99_CPU_CLOCK);
    }
    this.phase += clocks / SAMPLE_CLOCKS;
    while (this.phase >= 1 && this.count > 0) {
      this.phase--;
      this.prev = this.cur;
      this.cur = this.queue[this.head] * OUTPUT_GAIN;
      this.drop(1);
    }
    // Nothing has come yet: hold the last level until it does.
    if (this.phase > 1) this.phase = 1;
    const level = this.prev + (this.cur - this.prev) * this.phase;
    this.out += this.smoothing * (level - this.out);
    return this.out;
  }

  // ── State ──────────────────────────────────────────────────────────────

  saveState(w: StateWriter): void {
    w.bool(this.fitted);
    if (!this.fitted) return;
    w.f64(this.due);
    this.chip.saveState(w);
  }

  loadState(r: StateReader): void {
    this.reset();
    this.fitted = r.bool();
    if (!this.fitted) return;
    this.due = r.f64();
    this.chip.loadState(r);
  }
}

/** The vocabulary, for the shell to fetch. The box is fitted without it if it
 *  cannot be had. */
export function ti99SpeechRom(speech: Ti99Speech): AuxRomRequest {
  return {
    expectedBytes: TI99_SPEECH_ROM_SIZE,
    cacheKey: 'ti99-speech-rom', source: 'ti99/spchrom.bin',
    fetchingMsg: 'Fetching the speech synthesizer’s vocabulary…',
    loadedMsg: (n) => `Speech synthesizer vocabulary loaded (${n} bytes)`,
    failMsg: 'The vocabulary could not be loaded: only cartridges with speech of their own will speak', failId: 'ti99speech',
    apply: (data) => speech.loadVocabulary(data),
    awaitLoad: true,
    optional: true,
  };
}
