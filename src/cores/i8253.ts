/**
 * Intel 8253 Programmable Interval Timer: three independent 16-bit down
 * counters, each with its own CLK, GATE and OUT pin and six modes.
 *
 * The owning machine supplies the clocks: `clock(n, count)` delivers falling
 * CLK edges to counter `n` in bulk, `setGate` drives a GATE pin, and `onOut`
 * reports every OUT change, which is how a board chains one counter's output
 * to another's clock. `clocksToEvent` says how many clocks a counter can take
 * before its output may change, so a machine that turns OUT into sound can cut
 * its samples at the exact edge.
 *
 * Behaviour is from Intel's 8253/8254 datasheets:
 *
 *   - A count written to the chip reaches the counter on the next CLK, so a
 *     count of N in mode 0 takes N + 1 clocks to finish.
 *   - A count of 0 is the largest one: 65,536, or 10,000 in BCD.
 *   - In modes 2 and 3 a new count written while counting waits for the end of
 *     the current period (half period in mode 3); in modes 0 and 4 it loads on
 *     the next clock; in modes 1 and 5 it waits for the next trigger.
 *   - The latch command freezes a copy for reading while the counter runs on,
 *     and a second latch before the first is read does nothing.
 *
 * Read-back (a control word selecting counter 3) came with the 8254; the 8253
 * ignores it. The registers are write-only except the three counters: reading
 * the control address leaves the bus undriven.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

/** Read/write formats, control word bits 5-4 (0 is the latch command). */
const RW_LSB = 1;
const RW_MSB = 2;
const RW_BOTH = 3;

class Counter {
  mode = 0;
  bcd = false;
  rw = RW_BOTH;
  gate = true;
  out = false;
  /** The counting element: the modulus itself stands for a loaded 0. */
  ce = 0;
  /** The count register, already converted from BCD: 1 to the modulus. */
  cr = 0;
  /** A count has been written since the control word. */
  ready = false;
  /** The counting element holds a count (it is running, gate permitting). */
  loaded = false;
  /** The count register moves to the counting element on the next clock. */
  loadPending = false;
  /** Modes 1, 4 and 5: this count has not finished yet. */
  armed = false;
  /** Mode 3: the count loaded was odd, so the high half is a clock longer. */
  odd = false;
  /** Two-byte access: the first byte of a write, or -1. */
  firstByte = -1;
  /** Two-byte access: the next read returns the high byte. */
  readHigh = false;
  /** The latched count, or -1. */
  latch = -1;

  get modulus(): number { return this.bcd ? 10_000 : 0x10000; }
}

export class I8253 {
  private readonly counters = [new Counter(), new Counter(), new Counter()] as const;

  /** An OUT pin changed level. */
  onOut: (counter: number, level: boolean) => void = () => {};

  /** Power-on. The datasheet leaves modes, counts and outputs undefined; here
   *  the outputs are low and nothing counts until it is programmed. GATE pins
   *  belong to the board and keep their level. */
  reset(): void {
    for (const c of this.counters) {
      const gate = c.gate;
      Object.assign(c, new Counter());
      c.gate = gate;
    }
  }

  /** The level of an OUT pin. */
  out(n: number): boolean { return this.counters[n].out; }

  // ── Bus ────────────────────────────────────────────────────────────────

  write(reg: number, value: number): void {
    const v = value & 0xFF;
    if ((reg & 3) === 3) this.writeControl(v);
    else this.writeCount(reg & 3, v);
  }

  read(reg: number): number {
    const n = reg & 3;
    if (n === 3) return 0xFF;
    const c = this.counters[n];
    const value = c.latch >= 0 ? c.latch : this.countValue(c);
    if (c.rw === RW_BOTH) {
      const high = c.readHigh;
      c.readHigh = !high;
      if (high) c.latch = -1;
      return high ? value >> 8 : value & 0xFF;
    }
    c.latch = -1;
    return c.rw === RW_MSB ? value >> 8 : value & 0xFF;
  }

  /** What a read would return, changing nothing. */
  peek(reg: number): number {
    const n = reg & 3;
    if (n === 3) return 0xFF;
    const c = this.counters[n];
    const value = c.latch >= 0 ? c.latch : this.countValue(c);
    return c.rw === RW_MSB || (c.rw === RW_BOTH && c.readHigh) ? value >> 8 : value & 0xFF;
  }

  private writeControl(v: number): void {
    const n = v >> 6;
    if (n === 3) return;
    const c = this.counters[n];
    const rw = (v >> 4) & 3;
    if (rw === 0) {
      if (c.latch < 0) c.latch = this.countValue(c);
      return;
    }
    const mode = (v >> 1) & 7;
    c.mode = mode > 5 ? mode - 4 : mode;
    c.bcd = (v & 1) !== 0;
    c.rw = rw;
    c.ready = c.loaded = c.loadPending = c.armed = c.odd = c.readHigh = false;
    c.firstByte = -1;
    c.latch = -1;
    c.ce %= c.modulus;
    this.setOut(n, c.mode !== 0);
  }

  private writeCount(n: number, v: number): void {
    const c = this.counters[n];
    let raw: number;
    if (c.rw === RW_LSB) raw = v;
    else if (c.rw === RW_MSB) raw = v << 8;
    else if (c.firstByte < 0) {
      c.firstByte = v;
      if (c.mode === 0) {
        // Half a count stops the counter and drops OUT at once.
        c.loaded = c.loadPending = false;
        this.setOut(n, false);
      }
      return;
    } else {
      raw = c.firstByte | (v << 8);
      c.firstByte = -1;
    }
    const count = c.bcd ? fromBcd(raw) : raw;
    c.cr = count === 0 ? c.modulus : count;
    c.ready = true;
    if (c.mode === 0) {
      c.loadPending = true;
      this.setOut(n, false);
    } else if (c.mode === 4) c.loadPending = true;
    else if ((c.mode === 2 || c.mode === 3) && !c.loaded) c.loadPending = true;
  }

  /** The count as the bus sees it. */
  private countValue(c: Counter): number {
    const v = c.ce % c.modulus;
    return c.bcd ? toBcd(v) : v;
  }

  // ── Pins ───────────────────────────────────────────────────────────────

  setGate(n: number, level: boolean): void {
    const c = this.counters[n];
    if (c.gate === level) return;
    c.gate = level;
    const periodic = c.mode === 2 || c.mode === 3;
    if (level) {
      if (c.ready && (periodic || c.mode === 1 || c.mode === 5)) c.loadPending = true;
    } else if (periodic) this.setOut(n, true);
  }

  private setOut(n: number, level: boolean): void {
    const c = this.counters[n];
    if (c.out === level) return;
    c.out = level;
    this.onOut(n, level);
  }

  /** Clocks until counter `n` next loads or its output can change; Infinity
   *  while neither can happen. */
  clocksToEvent(n: number): number {
    const c = this.counters[n];
    if (c.loadPending) return 1;
    if (!this.counting(c)) return Infinity;
    switch (c.mode) {
      case 0: return c.out ? Infinity : c.ce;
      case 1: return c.armed ? c.ce : Infinity;
      case 2: return c.ce > 1 ? c.ce - 1 : 1;
      case 3: return Math.max(1, (c.ce >> 1) + (c.odd && c.out ? 1 : 0));
      default: return c.out ? (c.armed ? c.ce : Infinity) : 1;
    }
  }

  private counting(c: Counter): boolean {
    return c.loaded && (c.gate || c.mode === 1 || c.mode === 5);
  }

  /** Deliver `count` clocks to counter `n`. */
  clock(n: number, count: number): void {
    const c = this.counters[n];
    let left = count;
    while (left > 0) {
      const next = this.clocksToEvent(n);
      if (left < next) {
        if (this.counting(c)) this.countDown(c, left);
        return;
      }
      left -= next;
      this.event(n, c, next);
    }
  }

  /** `clocks` decrements with no event among them. */
  private countDown(c: Counter, clocks: number): void {
    if (c.mode === 3) { c.ce -= clocks * 2; return; }
    const m = c.modulus;
    c.ce = ((c.ce - clocks) % m + m) % m;
  }

  /** The load or output change that falls on the last of `clocks` clocks. */
  private event(n: number, c: Counter, clocks: number): void {
    if (c.loadPending) {
      c.loadPending = false;
      c.loaded = true;
      c.armed = true;
      this.load(c);
      if (c.mode === 1) this.setOut(n, false);
      else if (c.mode !== 0) this.setOut(n, true);
      return;
    }
    switch (c.mode) {
      case 0:
        c.ce = 0;
        this.setOut(n, true);
        return;
      case 1:
        c.ce = 0;
        c.armed = false;
        this.setOut(n, true);
        return;
      case 2:
        // Low for the one clock the count stands at 1, then round again.
        if (c.ce > 1) { c.ce = 1; this.setOut(n, false); }
        else { this.load(c); this.setOut(n, true); }
        return;
      case 3:
        this.load(c);
        this.setOut(n, !c.out);
        return;
      default:
        // Modes 4 and 5: a one-clock strobe as the count reaches zero.
        if (c.out) { c.ce = 0; c.armed = false; this.setOut(n, false); }
        else { this.countDown(c, clocks); this.setOut(n, true); }
    }
  }

  private load(c: Counter): void {
    c.odd = c.mode === 3 && (c.cr & 1) !== 0;
    c.ce = c.odd ? c.cr - 1 : c.cr;
  }

  // ── Debugger and snapshots ─────────────────────────────────────────────

  /** One counter as the debugger shows it. */
  debugState(n: number): {
    mode: number; bcd: boolean; rw: number; gate: boolean; out: boolean;
    count: number; reload: number; running: boolean; latched: boolean;
  } {
    const c = this.counters[n];
    return {
      mode: c.mode, bcd: c.bcd, rw: c.rw, gate: c.gate, out: c.out,
      count: c.ce % c.modulus, reload: c.cr, running: this.counting(c) || c.loadPending,
      latched: c.latch >= 0,
    };
  }

  saveState(w: StateSink): void {
    for (const c of this.counters) {
      w.u8(c.mode); w.u8(c.rw);
      w.u8((c.bcd ? 1 : 0) | (c.gate ? 2 : 0) | (c.out ? 4 : 0) | (c.ready ? 8 : 0)
        | (c.loaded ? 16 : 0) | (c.loadPending ? 32 : 0) | (c.armed ? 64 : 0) | (c.odd ? 128 : 0));
      w.u8(c.readHigh ? 1 : 0);
      w.f64(c.ce); w.f64(c.cr); w.f64(c.firstByte); w.f64(c.latch);
    }
  }

  loadState(r: StateSource): void {
    for (const c of this.counters) {
      c.mode = r.u8(); c.rw = r.u8();
      const f = r.u8();
      c.bcd = (f & 1) !== 0; c.gate = (f & 2) !== 0; c.out = (f & 4) !== 0; c.ready = (f & 8) !== 0;
      c.loaded = (f & 16) !== 0; c.loadPending = (f & 32) !== 0; c.armed = (f & 64) !== 0; c.odd = (f & 128) !== 0;
      c.readHigh = r.u8() !== 0;
      c.ce = r.f64(); c.cr = r.f64(); c.firstByte = r.f64(); c.latch = r.f64();
    }
  }
}

function fromBcd(v: number): number {
  return (v >> 12) * 1000 + ((v >> 8) & 15) * 100 + ((v >> 4) & 15) * 10 + (v & 15);
}

function toBcd(v: number): number {
  return (Math.floor(v / 1000) << 12) | (Math.floor(v / 100) % 10 << 8) | (Math.floor(v / 10) % 10 << 4) | (v % 10);
}
