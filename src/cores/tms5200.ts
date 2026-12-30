/**
 * Texas Instruments TMS5200 voice synthesis processor (also sold as the
 * CD2501E), and the TMS6100 voice synthesis memory it reads its words from.
 *
 * Speech is coded as a pitch, an energy and ten reflection coefficients, sent
 * every 25 ms. The chip plays a chirp or noise through a ten-stage lattice
 * filter that those numbers shape, at 8000 samples a second.
 *
 * Sources:
 *   - TI, "TMS5220 Voice Synthesis Processor Data Manual" (preliminary, June
 *     1981), for the commands, status, buffer, frame format and frame timing.
 *     The TMS5220 differs from the TMS5200 only in its coefficient tables.
 *   - US patent 4,335,277, for the interpolator, excitation, word widths and
 *     output clipping.
 *   - MAME's tms5110r.hxx and the comments of its tms5220.cpp (BSD-3-Clause),
 *     for the contents of the chip's parameter ROMs, read from a decapped
 *     TMS5200, and for the noise generator. See THIRD_PARTY.md.
 *
 * UNVERIFIED:
 *   - The noise generator's taps and its 20 steps a sample.
 *   - That the interpolator stands still through a frame that goes between
 *     voiced and unvoiced, or from silence to sound: TI's patents disagree.
 *   - What Read and Branch does with the two bytes it reads. No program that
 *     uses it is known.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

/** The oscillator, and its clocks to one output sample. */
export const TMS5200_CLOCK = 640_000;
export const TMS5200_SAMPLE_RATE = TMS5200_CLOCK / 80;

const SAMPLES_PER_PERIOD = 25;
const PERIODS_PER_FRAME = 8;
/** How much of the way to the frame's values each period goes, as a shift. The
 *  first period finishes the frame before. */
const INTERPOLATION = [0, 3, 3, 3, 2, 2, 1, 1] as const;

const FIFO_SIZE = 16;
/** Buffer low shows at this many bytes and below; speech starts above it. */
const FIFO_HALF = 8;

const STATUS_TALK = 0x80;
const STATUS_LOW = 0x40;
const STATUS_EMPTY = 0x20;

// ── Parameter ROMs ─────────────────────────────────────────────────────────

const ENERGY_SILENT = 0;
const ENERGY_STOP = 15;
const ENERGY = [0, 1, 2, 3, 4, 6, 8, 11, 16, 23, 33, 47, 63, 85, 114, 0] as const;

/** Pitch periods in samples; code 0 is unvoiced. */
const PITCH = [
  0, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28,
  29, 30, 31, 32, 34, 36, 38, 40, 41, 43, 45, 48, 49, 51, 54, 55,
  57, 60, 62, 64, 68, 72, 74, 76, 81, 85, 87, 90, 96, 99, 103, 107,
  112, 117, 122, 127, 133, 139, 145, 151, 157, 164, 171, 178, 186, 194, 202, 211,
] as const;

/** Reflection coefficients K1-K10, in 512ths. */
const K: readonly (readonly number[])[] = [
  [-501, -498, -495, -490, -485, -478, -469, -459, -446, -431, -412, -389, -362, -331, -295, -253,
    -207, -156, -102, -45, 13, 70, 126, 179, 228, 272, 311, 345, 374, 399, 420, 437],
  [-376, -357, -335, -312, -286, -258, -227, -195, -161, -124, -87, -49, -10, 29, 68, 106,
    143, 178, 212, 243, 272, 299, 324, 346, 366, 384, 400, 414, 427, 438, 448, 506],
  [-407, -381, -349, -311, -268, -218, -162, -102, -39, 25, 89, 149, 206, 257, 302, 341],
  [-290, -252, -209, -163, -114, -62, -9, 44, 97, 147, 194, 238, 278, 313, 344, 371],
  [-318, -283, -245, -202, -156, -107, -56, -3, 49, 101, 150, 196, 239, 278, 313, 344],
  [-193, -152, -109, -65, -20, 26, 71, 115, 158, 198, 235, 270, 301, 330, 355, 377],
  [-254, -218, -180, -140, -97, -53, -8, 36, 81, 124, 165, 204, 240, 274, 304, 332],
  [-205, -112, -10, 92, 187, 269, 336, 387],
  [-249, -183, -110, -32, 48, 126, 198, 261],
  [-190, -133, -73, -10, 53, 115, 173, 227],
];
const K_BITS = [5, 5, 4, 4, 4, 4, 4, 3, 3, 3] as const;
const STAGES = 10;
/** An unvoiced frame has this many coefficients; the rest are zero. */
const UNVOICED_STAGES = 4;

/** One pitch pulse. Past its end the chip plays zeros. */
const CHIRP = [
  0x00, 0x03, 0x0F, 0x28, 0x4C, 0x6C, 0x71, 0x50, 0x25, 0x26, 0x4C, 0x44, 0x1A, 0x32, 0x3B, 0x13,
  0x37, 0x1A, 0x25, 0x1F, 0x1D,
] as const;
/** Unvoiced excitation: this, with a random sign. */
const NOISE_LEVEL = 0x40;
const NOISE_STEPS = 20;
const NOISE_SEED = 0x1FFF;

/** The filter's words are 15 bits with their sign, and wrap. */
const wrap = (v: number): number => (v << 17) >> 17;
/** A coefficient in 512ths of a filter word, the multiplier's low bits dropped. */
const times = (k: number, v: number): number => (k * v) >> 9;

// ── Voice synthesis memory ─────────────────────────────────────────────────

/** What a read gives where there is no chip. All ones also ends any phrase. */
const NO_CHIP = 0xFF;
const ADDRESS_NIBBLES = 5;

/** TMS6100 memories, end to end: a serial ROM with an address counter. */
export class Tms6100 {
  data: Uint8Array = new Uint8Array(0);
  address = 0;
  /** The bit of the byte that is next, and the address nibble. */
  private bit = 0;
  private nibble = 0;

  /** Load Address: four bits, the lowest four of the address first. */
  loadNibble(value: number): void {
    const shift = this.nibble * 4;
    this.address = (this.address & ~(0x0F << shift)) | ((value & 0x0F) << shift);
    this.nibble = (this.nibble + 1) % ADDRESS_NIBBLES;
    this.bit = 0;
  }

  private byteAt(address: number): number { return address < this.data.length ? this.data[address] : NO_CHIP; }

  /** The next bit, from the high end of each byte: the other way round from the
   *  chip's own buffer. */
  readBit(): number {
    this.nibble = 0;
    const value = (this.byteAt(this.address) >> (7 - this.bit)) & 1;
    if (++this.bit === 8) {
      this.bit = 0;
      this.address++;
    }
    return value;
  }

  readByte(): number {
    let value = 0;
    for (let i = 0; i < 8; i++) value = (value << 1) | this.readBit();
    return value;
  }

  /** Go on from the address held at the present one, within the same chip. */
  branch(): void {
    const high = this.readByte();
    const target = (high << 8) | this.readByte();
    this.address = (this.address & ~0x3FFF) | (target & 0x3FFF);
  }

  reset(): void { this.address = this.bit = this.nibble = 0; }

  saveState(w: StateSink): void { w.u32(this.address); w.u8(this.bit); w.u8(this.nibble); }
  loadState(r: StateSource): void { this.address = r.u32(); this.bit = r.u8() & 7; this.nibble = r.u8() % ADDRESS_NIBBLES; }
}

// ── The processor ──────────────────────────────────────────────────────────

/** Pitch, energy and coefficients: a frame's, or the ones in use now. */
class Voice {
  energy = 0;
  pitch = 0;
  readonly k = new Int32Array(STAGES);

  clear(): void {
    this.energy = this.pitch = 0;
    this.k.fill(0);
  }

  /** Go `1 / 2^shift` of the way to `to`. */
  approach(to: Voice, shift: number): void {
    this.energy += (to.energy - this.energy) >> shift;
    this.pitch += (to.pitch - this.pitch) >> shift;
    for (let i = 0; i < STAGES; i++) this.k[i] += (to.k[i] - this.k[i]) >> shift;
  }

  saveState(w: StateSink): void {
    w.i32(this.energy); w.i32(this.pitch);
    for (const k of this.k) w.i32(k);
  }

  loadState(r: StateSource): void {
    this.energy = r.i32(); this.pitch = r.i32();
    for (let i = 0; i < STAGES; i++) this.k[i] = r.i32();
  }
}

export class Tms5200 {
  readonly rom = new Tms6100();

  /** The Talk Status bit. */
  talking = false;
  /** Speak External is on: writes go to the buffer, not to the command register. */
  external = false;
  /** Phrases begun, for a status display. */
  spoken = 0;

  private readonly fifo = new Uint8Array(FIFO_SIZE);
  private fifoHead = 0;
  fifoCount = 0;
  private fifoBit = 0;

  /** What Read Byte fetched, until it is read. */
  private data = 0;
  private dataReady = false;
  /** A Load Address waiting for the ROM, which is busy speaking; -1 for none. */
  private waiting = -1;

  /** Frame timing, which runs whether or not there is speech. */
  private sample = 0;
  private period = 0;
  /** Speech has reached its first frame, and its last. */
  private playing = false;
  private ending = false;
  /** The interpolator stands still for this frame. */
  private held = false;

  private readonly target = new Voice();
  private readonly now = new Voice();
  /** Whether what plays now is voiced: a frame behind `target`. */
  private voiced = false;
  private pitchCount = 0;
  private noise = NOISE_SEED;
  private readonly delay = new Int32Array(STAGES);

  /** Power on. */
  reset(): void {
    this.stop();
    this.clearFifo();
    this.dataReady = false;
    this.data = 0;
    this.waiting = -1;
    this.sample = this.period = 0;
    this.pitchCount = 0;
    this.noise = NOISE_SEED;
    this.spoken = 0;
    this.rom.reset();
  }

  private clearFifo(): void { this.fifoHead = this.fifoCount = this.fifoBit = 0; }

  /** Speech ends here and now. */
  private stop(): void {
    this.talking = this.external = this.playing = this.ending = this.held = false;
    this.target.clear();
    this.now.clear();
    this.delay.fill(0);
    this.voiced = false;
  }

  // ── Bus ──────────────────────────────────────────────────────────────────

  get status(): number {
    return (this.talking ? STATUS_TALK : 0)
      | (this.fifoCount <= FIFO_HALF ? STATUS_LOW : 0)
      | (this.fifoCount === 0 ? STATUS_EMPTY : 0);
  }

  /** A read: the byte Read Byte fetched, once, and otherwise the status. */
  read(): number {
    if (!this.dataReady) return this.status;
    this.dataReady = false;
    return this.data;
  }

  /** Whether a write would be taken now. The chip holds READY until it is. */
  get ready(): boolean { return this.external ? this.fifoCount < FIFO_SIZE : this.waiting < 0; }

  /** A write. Only to be made when `ready`. */
  write(value: number): void {
    if (this.external) this.push(value);
    else this.command(value);
  }

  private push(value: number): void {
    if (this.fifoCount === FIFO_SIZE) return;
    this.fifo[(this.fifoHead + this.fifoCount++) % FIFO_SIZE] = value;
    if (this.fifoCount > FIFO_HALF && !this.talking) this.begin();
  }

  private begin(): void {
    this.talking = true;
    this.spoken++;
  }

  private command(value: number): void {
    switch (value & 0x70) {
      case 0x10: // Read Byte
        if (this.talking) return;
        this.data = this.rom.readByte();
        this.dataReady = true;
        return;
      case 0x30: // Read and Branch
        if (!this.talking) this.rom.branch();
        return;
      case 0x40: // Load Address
        if (this.talking) this.waiting = value;
        else this.rom.loadNibble(value);
        return;
      case 0x50: // Speak
        if (!this.talking) this.begin();
        return;
      case 0x60: // Speak External
        this.stop();
        this.clearFifo();
        this.external = true;
        return;
      case 0x70: // Reset
        this.stop();
        this.clearFifo();
        this.dataReady = false;
        this.waiting = -1;
        this.rom.reset();
        return;
    }
  }

  // ── Frames ───────────────────────────────────────────────────────────────

  /** The next bit of speech data. The buffer running dry ends the speech. */
  private bit(): number {
    if (!this.external) return this.rom.readBit();
    if (this.fifoCount === 0) return 0;
    const value = (this.fifo[this.fifoHead] >> this.fifoBit) & 1;
    if (++this.fifoBit === 8) {
      this.fifoBit = 0;
      this.fifoHead = (this.fifoHead + 1) % FIFO_SIZE;
      this.fifoCount--;
    }
    return value;
  }

  /** A field of a frame, its highest bit first. */
  private field(bits: number): number {
    let value = 0;
    while (bits-- > 0) value = (value << 1) | this.bit();
    return value;
  }

  private readFrame(): void {
    const { target } = this;
    const energy = this.field(4);
    target.energy = ENERGY[energy];
    if (energy === ENERGY_STOP) this.ending = true;
    if (energy === ENERGY_STOP || energy === ENERGY_SILENT) return;
    const repeat = this.field(1) === 1;
    target.pitch = PITCH[this.field(6)];
    const stages = target.pitch === 0 ? UNVOICED_STAGES : STAGES;
    if (!repeat) for (let i = 0; i < stages; i++) target.k[i] = K[i][this.field(K_BITS[i])];
    target.k.fill(0, stages);
  }

  private startFrame(): void {
    if (this.ending) this.stop();
    if (this.waiting >= 0 && !this.talking) {
      this.rom.loadNibble(this.waiting);
      this.waiting = -1;
    }
    if (!this.talking) return;
    const { target, now } = this;
    this.playing = true;
    now.approach(target, INTERPOLATION[0]);
    this.voiced = target.pitch !== 0;
    const silent = target.energy === 0;
    this.readFrame();
    if (this.external && this.fifoCount === 0 && !this.ending) {
      this.stop();
      return;
    }
    this.held = (target.pitch !== 0) !== this.voiced || (silent && target.energy !== 0);
  }

  // ── Sound ────────────────────────────────────────────────────────────────

  private stepNoise(): void {
    let n = this.noise;
    for (let i = 0; i < NOISE_STEPS; i++) {
      n = ((n << 1) | (((n >> 12) ^ (n >> 3) ^ (n >> 2) ^ n) & 1)) & 0x1FFF;
    }
    this.noise = n;
  }

  /** One output sample as the 8-bit DAC has it, -128 to 127. */
  nextSample(): number {
    if (this.sample === 0) {
      if (this.period === 0) this.startFrame();
      else if (this.playing && !this.held) this.now.approach(this.target, INTERPOLATION[this.period]);
    }
    if (++this.sample === SAMPLES_PER_PERIOD) {
      this.sample = 0;
      this.period = (this.period + 1) % PERIODS_PER_FRAME;
    }
    this.stepNoise();
    if (!this.playing) return 0;

    const { now, delay } = this;
    const excitation = this.voiced
      ? (CHIRP[this.pitchCount] ?? 0)
      : (this.noise & 1) !== 0 ? -NOISE_LEVEL : NOISE_LEVEL;
    if (++this.pitchCount >= now.pitch) this.pitchCount = 0;

    let u = times(now.energy, excitation << 6);
    for (let i = STAGES - 1; i >= 0; i--) {
      u = wrap(u - times(now.k[i], delay[i]));
      if (i < STAGES - 1) delay[i + 1] = wrap(delay[i] + times(now.k[i], u));
    }
    delay[0] = u;
    return Math.max(-0x800, Math.min(0x7FF, u)) >> 4;
  }

  // ── State ────────────────────────────────────────────────────────────────

  saveState(w: StateSink): void {
    this.rom.saveState(w);
    w.bool(this.talking); w.bool(this.external); w.u32(this.spoken);
    w.raw(this.fifo); w.u8(this.fifoHead); w.u8(this.fifoCount); w.u8(this.fifoBit);
    w.u8(this.data); w.bool(this.dataReady); w.i32(this.waiting);
    w.u8(this.sample); w.u8(this.period);
    w.bool(this.playing); w.bool(this.ending); w.bool(this.held); w.bool(this.voiced);
    this.target.saveState(w);
    this.now.saveState(w);
    w.u16(this.pitchCount); w.u16(this.noise);
    for (const d of this.delay) w.i32(d);
  }

  loadState(r: StateSource): void {
    this.rom.loadState(r);
    this.talking = r.bool(); this.external = r.bool(); this.spoken = r.u32();
    r.rawInto(this.fifo); this.fifoHead = r.u8() % FIFO_SIZE; this.fifoCount = Math.min(r.u8(), FIFO_SIZE); this.fifoBit = r.u8() & 7;
    this.data = r.u8(); this.dataReady = r.bool(); this.waiting = r.i32();
    this.sample = r.u8() % SAMPLES_PER_PERIOD; this.period = r.u8() % PERIODS_PER_FRAME;
    this.playing = r.bool(); this.ending = r.bool(); this.held = r.bool(); this.voiced = r.bool();
    this.target.loadState(r);
    this.now.loadState(r);
    this.pitchCount = r.u16(); this.noise = r.u16() & 0x1FFF;
    for (let i = 0; i < STAGES; i++) this.delay[i] = r.i32();
  }
}
