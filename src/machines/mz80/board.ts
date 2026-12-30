/**
 * The MZ-80K's memory-mapped I/O at E000-E00B, and the timers behind it.
 *
 *   E000-E003  8255
 *     PA3-0 out  keyboard row (a 74LS145 decodes 0-9)
 *     PA7   out  0 resets the cursor timer
 *     PB    in   the row's keys, 0 = pressed
 *     PC0   out  V-GATE: 0 blanks the picture
 *     PC1   out  cassette write data
 *     PC2   out  the SML/CAP lamp: 1 green (capitals), 0 red
 *     PC3   out  a rising edge switches the cassette motor on or off
 *     PC4   in   the cassette motor is running
 *     PC5   in   cassette read data
 *     PC6   in   cursor timer
 *     PC7   in   0 during vertical blanking
 *   E004-E007  8253
 *     counter 0  sound: 2 MHz in, OUT halved by a flip-flop to the speaker
 *     counter 1  31.25 kHz in; the monitor divides it to 1 Hz
 *     counter 2  clocked by counter 1: the 12-hour clock, OUT to the Z80's INT
 *   E008       read: bit 0 the tempo oscillator, the rest undriven
 *              write: bit 0 counter 0's GATE, the sound switch
 *
 * PC7's sense comes from the monitor: its ?BLNK routine (0DA6), which Sharp
 * says returns "when blanking takes place", waits for a 1 and then for a 0.
 * The sound clock comes from the monitor's note table: A divides by 2274 in
 * the middle octave, and 2 MHz ÷ 2274 ÷ 2 is 439.8 Hz.
 *
 * Time is caught up lazily: the machine calls `advance` after every
 * instruction and before every access to the page.
 */

import { I8253 } from '@/cores/i8253.ts';
import { I8255 } from '@/cores/i8255.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import {
  MZ80_ACTIVE_HEIGHT, MZ80_CURSOR_HALF_T, MZ80_TEMPO_HALF_T, MZ80_T_PER_CLK1, MZ80_T_PER_LINE,
} from './constants.ts';
import type { Mz80Cassette } from './cassette.ts';
import type { Mz80Keyboard } from './keyboard.ts';

export class Mz80Board {
  readonly ppi = new I8255();
  readonly pit = new I8253();
  /** The flip-flop between counter 0 and the speaker. */
  speaker = false;
  /** T-state the timers have been run to. */
  private now = 0;
  /** T-state the frame in progress began at, on its first visible line. */
  frameStartT = 0;
  /** T-state the cursor timer last started from; it stands still while PA7 is 0. */
  private cursorStartT = 0;

  constructor(private readonly keyboard: Mz80Keyboard, private readonly cassette: Mz80Cassette) {
    this.pit.onOut = (n, level) => {
      if (n === 0) { if (level) this.speaker = !this.speaker; }
      else if (n === 1 && !level) this.pit.clock(2, 1);
    };
    this.pit.setGate(0, false);
  }

  /** Power-on. The sound switch is off: its latch is cleared by reset. */
  reset(t: number): void {
    this.ppi.reset();
    this.pit.reset();
    this.pit.setGate(0, false);
    this.speaker = false;
    this.now = this.frameStartT = this.cursorStartT = t;
  }

  /** Run the timers to T-state `t`, giving `mixer` the speaker's level on the
   *  way (null to stay silent). */
  advance(t: number, mixer: AudioMixer | null): void {
    const { pit } = this;
    const from = this.now;
    let left = t - from;
    if (left <= 0) return;
    while (left > 0) {
      const step = Math.min(left, pit.clocksToEvent(0));
      if (mixer) mixer.accumulateLevel(this.speaker ? 1 : 0, step);
      pit.clock(0, step);
      left -= step;
    }
    this.now = t;
    const ticks = Math.floor(t / MZ80_T_PER_CLK1) - Math.floor(from / MZ80_T_PER_CLK1);
    if (ticks > 0) pit.clock(1, ticks);
  }

  /** The Z80's INT line: counter 2 straight through, with no mask. */
  get intLine(): boolean { return this.pit.out(2); }

  /** An 8255 output pin; one still set as an input floats high. */
  private pin(port: number, bit: number): boolean {
    const { ppi } = this;
    return ((ppi.outputLatch(port) | ~ppi.direction(port)) & (1 << bit)) !== 0;
  }

  /** V-GATE: the picture is let through. */
  get pictureOn(): boolean { return this.pin(2, 0); }
  /** The SML/CAP lamp is green: capitals. */
  get capitals(): boolean { return this.pin(2, 2); }
  /** The sound switch at E008. */
  get soundOn(): boolean { return this.pit.debugState(0).gate; }

  /** The keyboard row being strobed; 10-15 select none. */
  get keyRow(): number { return (this.ppi.outputLatch(0) | ~this.ppi.direction(0)) & 0x0F; }

  /** The beam is in vertical blanking. */
  get blanking(): boolean {
    return Math.floor((this.now - this.frameStartT) / MZ80_T_PER_LINE) >= MZ80_ACTIVE_HEIGHT;
  }

  /** The tempo oscillator's level. */
  get tempo(): boolean { return (Math.floor(this.now / MZ80_TEMPO_HALF_T) & 1) !== 0; }

  /** The cursor timer's level. It starts low, which the monitor shows as the
   *  cursor, so a cursor that has just moved is drawn at once. */
  get cursorTimer(): boolean {
    return this.pin(0, 7) && (Math.floor((this.now - this.cursorStartT) / MZ80_CURSOR_HALF_T) & 1) !== 0;
  }

  /** Read E000-E00B. `peek` leaves the 8253's byte order, the
   *  keyboard's idea of what has been scanned and the tape alone. */
  read(addr: number, peek = false): number {
    const reg = addr & 0x0F;
    if (reg < 4) {
      const { ppi } = this;
      if (reg === 1) ppi.portBInput = peek ? this.keyboard.peek(this.keyRow) : this.keyboard.read(this.keyRow);
      else if (reg === 2) {
        const { cassette } = this;
        const data = peek ? cassette.level : cassette.read(this.now);
        ppi.portCInput = 0x0F | (cassette.motor ? 0x10 : 0) | (data ? 0x20 : 0)
          | (this.cursorTimer ? 0x40 : 0) | (this.blanking ? 0 : 0x80);
      }
      return ppi.read(reg);
    }
    if (reg < 8) return peek ? this.pit.peek(reg) : this.pit.read(reg);
    return 0xFE | (this.tempo ? 1 : 0);
  }

  write(addr: number, val: number): void {
    const reg = addr & 0x0F;
    if (reg < 4) {
      const motorPulse = this.pin(2, 3);
      this.ppi.write(reg, val);
      if (!this.pin(0, 7)) this.cursorStartT = this.now;
      if (reg >= 2) {
        if (this.pin(2, 3) && !motorPulse) this.cassette.pulseMotor(this.now);
        this.cassette.write(this.pin(2, 1), this.now);
      }
    } else if (reg < 8) this.pit.write(reg, val);
    else this.pit.setGate(0, (val & 1) !== 0);
  }

  saveState(w: StateWriter): void {
    this.ppi.saveState(w);
    this.pit.saveState(w);
    w.bool(this.speaker);
    w.f64(this.now); w.f64(this.frameStartT); w.f64(this.cursorStartT);
  }

  loadState(r: StateReader): void {
    this.ppi.loadState(r);
    this.pit.loadState(r);
    this.speaker = r.bool();
    this.now = r.f64(); this.frameStartT = r.f64(); this.cursorStartT = r.f64();
  }
}
