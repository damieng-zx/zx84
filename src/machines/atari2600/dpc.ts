/**
 * The DPC ("Display Processor Chip"), which Activision put in the *Pitfall II*
 * cartridge beside its 8K of program: 2K of display data the program cannot see,
 * eight data fetchers that hand it out, a random number generator, and three
 * voices of music. Facts from the chip's patent (US 4,644,495); see
 * docs/plans/atari-2600.md §6.4 for what the patent leaves out.
 *
 * It answers the first 128 bytes of the window, on both banks: A6 low to be read
 * and high to be written, A5-A3 to say what, and A2-A0 for which fetcher.
 *
 * A fetcher is an 11-bit counter that points into the display data and counts
 * down each time it is read. Its flag goes up when the low 8 bits match its top
 * and down when they match its bottom, so a program can draw an object that
 * covers only some of the lines with no comparison of its own.
 *
 * Fetchers 5 to 7 can be voices instead. The chip's own oscillator counts them
 * down from top, over and over, and the flag is then a pulse wave. The program
 * reads the sum of the three once a line and stores it as a TIA volume.
 *
 * Not here: the patent's "draw line" adder ($1004-$1005 and $1060). *Pitfall II*,
 * the only program there is, never uses it.
 */

import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** The registers' part of the window. */
export const DPC_REGISTERS = 0x80;
export const DPC_DISPLAY_BYTES = 0x800;
/**
 * The oscillator is a resistor and a capacitor, so its speed differs from one
 * cartridge to another. The patent prefers 42 kHz; owners who have measured
 * theirs find about 20.
 */
export const DPC_OSCILLATOR_HZ = 20_000;

/** The oscillator is not run for more than this at once. */
const MOST_CYCLES = DPC_OSCILLATOR_HZ / 10;

const FETCHERS = 8, FIRST_VOICE = 5;
/** What each voice adds to the sound, fetcher 5 first. */
const VOICE_LEVELS: readonly number[] = [4, 5, 6];
/** The bits of a counter's high byte that make fetchers 5 to 7 voices. */
const MUSIC = 0x10, BY_OSCILLATOR = 0x20;

const swapNibbles = (v: number): number => ((v << 4) | (v >> 4)) & 0xFF;
function reverseBits(v: number): number {
  let out = 0;
  for (let i = 0; i < 8; i++) out |= ((v >> i) & 1) << (7 - i);
  return out;
}

export class Dpc {
  private readonly top = new Uint8Array(FETCHERS);
  private readonly bottom = new Uint8Array(FETCHERS);
  private readonly count = new Uint16Array(FETCHERS);
  /** 0xFF while a fetcher's flag is up, or 0. */
  private readonly flag = new Uint8Array(FETCHERS);
  /** The MUSIC and BY_OSCILLATOR bits of each. */
  private readonly mode = new Uint8Array(FETCHERS);
  private random = 0;
  /** When the oscillator was last counted to, in its own cycles; -1 before it
   *  has been. */
  private oscillatorT = -1;

  /** `display` is the 2K of data. `seconds` is the time since the console was
   *  switched on. */
  constructor(private readonly display: Uint8Array, private readonly seconds: () => number) {}

  /** The random numbers move on with every access to the cartridge. */
  clockRandom(): void {
    const r = this.random;
    const into = ((r >> 7) ^ (r >> 5) ^ (r >> 4) ^ (r >> 3) ^ 1) & 1;
    this.random = ((r << 1) | into) & 0xFF;
  }

  /** Bring fetcher `n`'s flag up to date with its counter. */
  private compare(n: number): void {
    const low = this.count[n] & 0xFF;
    if (low === this.top[n]) this.flag[n] = 0xFF;
    else if (low === this.bottom[n]) this.flag[n] = 0;
  }

  private countDown(n: number): void {
    const count = this.count[n];
    // A voice goes back to its top in place of going past 0.
    this.count[n] = (this.mode[n] & MUSIC) !== 0 && (count & 0xFF) === 0
      ? (count & 0x700) | this.top[n]
      : (count - 1) & 0x7FF;
    this.compare(n);
  }

  /** Run the oscillator up to now. */
  private runOscillator(): void {
    const now = Math.floor(this.seconds() * DPC_OSCILLATOR_HZ);
    // After a long time unread, where in its wave a voice is does not matter.
    const cycles = this.oscillatorT < 0 ? 0 : Math.min(now - this.oscillatorT, MOST_CYCLES);
    this.oscillatorT = now;
    for (let n = FIRST_VOICE; n < FETCHERS; n++) {
      if ((this.mode[n] & BY_OSCILLATOR) !== 0) for (let i = 0; i < cycles; i++) this.countDown(n);
    }
  }

  /** The three voices together, 0 to 15. */
  private get sound(): number {
    let level = 0;
    for (let n = FIRST_VOICE; n < FETCHERS; n++) {
      if ((this.mode[n] & MUSIC) !== 0 && this.flag[n] !== 0) level += VOICE_LEVELS[n - FIRST_VOICE];
    }
    return level;
  }

  /** What a read of `offset` would find. The data is stored backwards. */
  peek(offset: number): number {
    const n = offset & 7, flag = this.flag[n];
    const data = this.display[DPC_DISPLAY_BYTES - 1 - this.count[n]];
    switch (offset >> 3) {
      case 0: return n < 4 ? this.random : this.sound;
      case 1: return data;
      case 2: return data & flag;
      case 3: return swapNibbles(data & flag);
      case 4: return reverseBits(data & flag);
      case 5: return ((data & flag) >> 1) | (((data & flag) << 7) & 0x80);
      case 6: return (((data & flag) << 1) & 0xFF) | ((data & flag) >> 7);
      case 7: return flag;
      default: return 0;      // the write registers do not answer
    }
  }

  read(offset: number): number {
    this.runOscillator();
    const n = offset & 7;
    if (offset >= 0x40) return 0;
    if (offset >= 0x08) this.compare(n);
    const value = this.peek(offset);
    if (offset >= 0x08 && (this.mode[n] & BY_OSCILLATOR) === 0) this.countDown(n);
    return value;
  }

  write(offset: number, value: number): void {
    this.runOscillator();
    const n = offset & 7;
    switch (offset >> 3) {
      case 0x8: this.top[n] = value; this.flag[n] = 0; this.compare(n); break;
      case 0x9: this.bottom[n] = value; this.compare(n); break;
      case 0xA:
        // A voice's counter can only be set to its top.
        this.count[n] = (this.count[n] & 0x700) | ((this.mode[n] & MUSIC) !== 0 ? this.top[n] : value);
        this.compare(n);
        break;
      case 0xB:
        this.count[n] = (this.count[n] & 0xFF) | ((value & 7) << 8);
        if (n >= FIRST_VOICE) this.mode[n] = value & (MUSIC | BY_OSCILLATOR);
        break;
      case 0xE: this.random = 0; break;
    }
  }

  /** Each fetcher as a person would read it, for the debugger. */
  describe(): { name: string; value: string; note: string }[] {
    const hex = (v: number, digits: number): string => `$${v.toString(16).toUpperCase().padStart(digits, '0')}`;
    return Array.from({ length: FETCHERS }, (_, n) => ({
      name: `DF${n}`,
      value: hex(this.count[n], 3),
      note: `top ${hex(this.top[n], 2)}, bottom ${hex(this.bottom[n], 2)}, flag ${this.flag[n] !== 0 ? 'up' : 'down'}`
        + ((this.mode[n] & MUSIC) !== 0 ? ', a voice' : ''),
    }));
  }

  saveState(w: StateWriter): void {
    w.raw(this.top); w.raw(this.bottom); w.raw(this.flag); w.raw(this.mode);
    for (const count of this.count) w.u16(count);
    w.u8(this.random);
    w.f64(this.oscillatorT);
  }

  loadState(r: StateReader): void {
    r.rawInto(this.top); r.rawInto(this.bottom); r.rawInto(this.flag); r.rawInto(this.mode);
    for (let n = 0; n < FETCHERS; n++) this.count[n] = r.u16() & 0x7FF;
    this.random = r.u8();
    this.oscillatorT = r.f64();
  }
}
