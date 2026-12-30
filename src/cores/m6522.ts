/**
 * MOS 6522 Versatile Interface Adapter (VIA).
 *
 * A commodity chip (BBC Micro, Commodore PET, Apple II, …): two 8-bit ports
 * with data-direction registers, two 16-bit timers (T1 one-shot/free-run, T2
 * timed/counted), a shift register, and CA1/CA2/CB1/CB2 handshake lines.
 *
 * The owning machine advances the chip either with `addCycles(n)` once per
 * executed instruction (the batched path every machine before the Vectrex
 * uses), or with `tick()` once per φ2 cycle, AFTER that cycle's register access
 * (if any) - the cycle-exact path. It wires the port pins through
 * `portAInput`/`portBInput`, `setCA1/CA2/CB1/CB2` and the `on*` callbacks, and
 * reads `irq` to drive its CPU interrupt line.
 *
 * Output pins: `ca2Out`, `cb2Out`, `pb7` and `portBOut` are the levels the chip
 * drives; `onCa2Change`/`onCb2Change`/`onPb7Change` report each edge as it
 * happens (from inside `tick()`/`addCycles()`/`read()`/`write()`/`setCA1()`/
 * `setCB1()`), so a caller stepping one cycle at a time sees it on its cycle.
 *
 * Everything added for the Vectrex is opt-in or lives in a mode the older
 * machines never select: the timer model and PB7-on-read are constructor
 * options (default: the behaviour those machines were tuned against), and the
 * shift register / CA2-CB2 output modes only act once software selects them.
 *
 * Sources: Rockwell R6522 and Synertek SY6522 data sheets. Anything modelled
 * at a finer grain than those sheets state is marked UNVERIFIED where it is
 * decided.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

// Interrupt flag register bits.
export const VIA_IFR_CA2 = 0x01;
export const VIA_IFR_CA1 = 0x02;
export const VIA_IFR_SR = 0x04;
export const VIA_IFR_CB2 = 0x08;
export const VIA_IFR_CB1 = 0x10;
export const VIA_IFR_T2 = 0x20;
export const VIA_IFR_T1 = 0x40;
export const VIA_IFR_ANY = 0x80;

/** ACR bits 4-2: the shift-register mode. */
export const VIA_SR_DISABLED = 0;
export const VIA_SR_IN_T2 = 1;
export const VIA_SR_IN_PHI2 = 2;
export const VIA_SR_IN_CB1 = 3;
export const VIA_SR_OUT_FREE_T2 = 4;
export const VIA_SR_OUT_T2 = 5;
export const VIA_SR_OUT_PHI2 = 6;
export const VIA_SR_OUT_CB1 = 7;

/**
 * How the timers count.
 *
 * - `'legacy'` (default): the model the BBC/VIC-20/Oric/Apple/Atom/1541 code
 *   was tuned against. After a T1C-H/T2C-H write the counter reads N-k after k
 *   cycles; the flag is set N+1 cycles after the write; free-run T1 reloads
 *   straight from the latch (period N+1); a timed-out one-shot carries on from
 *   $FFFF.
 * - `'datasheet'`: the R6522 timing diagrams at whole-cycle grain (`tick()`
 *   convention: the access cycle's own tick is the first). The counter holds N
 *   through the access cycle's tick, so it reads N on the next cycle, N-1 on
 *   the one after, …, 0 on cycle N+1, $FFFF on cycle N+2, then the latch value
 *   again (one-shot mode reloads too; only the interrupt is one-shot). The
 *   sheet puts IRQ at N+1.5 cycles after the write: that half cycle lands in
 *   the φ2 phase of the cycle where the counter reads $FFFF, so the flag is
 *   set on the same tick that shows $FFFF (N+2 ticks). Free-run period: N+2.
 *   Measured on a Vectrex (Vectrex_EMU's CPU timing cart, read against the
 *   owner's photo): T1 loaded with $10 shows its flag and PB7 to a read 18
 *   cycles after the write and not 17, i.e. on tick N+2 - this model.
 */
export type M6522TimerModel = 'legacy' | 'datasheet';

export interface M6522Options {
  /** See `M6522TimerModel`. Default `'legacy'`. */
  timerModel?: M6522TimerModel;
  /** Show T1's PB7 output on port-B reads (registers 0) while ACR bit 7 is set,
   *  as the data sheet specifies. Default false: the older machines read ORB/
   *  the input pins there, as they always have. */
  pb7OnRead?: boolean;
  /** Timer 2 counts pulses on PB6 while ACR bit 5 is set, as the data sheet
   *  specifies: the machine calls `pulsePB6` at each falling edge. Default
   *  false: T2 counts cycles whatever ACR bit 5 says. */
  pb6Counting?: boolean;
}

/** Extended-state stream version (see `saveExtendedState`). */
const EXT_STATE_VERSION = 1;

export class M6522 {
  // ── Registers ───────────────────────────────────────────────────────────
  ora = 0;
  orb = 0;
  ddra = 0;
  ddrb = 0;
  acr = 0;
  pcr = 0;
  sr = 0;
  ifr = 0;
  ier = 0;

  // ── Timers ──────────────────────────────────────────────────────────────
  /** The counters are clocked continuously, from power-up: RES does not gate
   *  the count, so software reading a counter for entropy or as a chip-presence
   *  check sees it move without loading it first - the Acornsoft disc loaders
   *  rely on exactly that, reading the User VIA's T1 counter twice and
   *  reporting "IC 69 missing" if the two reads agree. Loading T1C-H/T2C-H
   *  re-arms the *interrupt*, which is what these two flags record: false until
   *  the timer has been loaded, and false again once a one-shot has run out. */
  t1Counter = 0xFFFF;
  t1Latch = 0xFFFF;
  t1Running = false;
  t2Counter = 0xFFFF;
  t2Latch = 0xFFFF;
  t2Running = false;
  /** PB7 output level driven by T1 when ACR bit 7 is set. */
  pb7 = false;

  // ── External pins/callbacks ─────────────────────────────────────────────
  /** External input levels on port A/B (bits with DDR=1 are ignored on read). */
  portAInput = 0xFF;
  portBInput = 0xFF;
  /** Called when the output register is written (value + current DDR). */
  onPortAWrite: (value: number, ddr: number) => void = () => {};
  onPortBWrite: (value: number, ddr: number) => void = () => {};
  /** Called after the peripheral control register is written. The CA2/CB2
   *  output levels are derived from it (modes 6 and 7 are manual output), so a
   *  chip that hangs off those lines — the Oric's AY-3-8912 — acts here, the
   *  same way it acts on the handshake pins of a real 6522. */
  onPcrWrite: (pcr: number) => void = () => {};
  /** Edge callbacks for the output pins (null = nobody listening, no cost). */
  onCa2Change: ((level: boolean) => void) | null = null;
  onCb2Change: ((level: boolean) => void) | null = null;
  onPb7Change: ((level: boolean) => void) | null = null;

  // ── Options ─────────────────────────────────────────────────────────────
  readonly timerModel: M6522TimerModel;
  readonly pb7OnRead: boolean;
  readonly pb6Counting: boolean;
  /** Datasheet-grain timers ('datasheet'). */
  private readonly exactTimers: boolean;

  // ── Input pin levels (the last level decides what counts as an edge) ────
  private ca1 = false;
  private cb1 = false;
  private ca2 = false;
  private cb2 = false;

  // ── Output pin state ────────────────────────────────────────────────────
  private ca2Level = true;
  private cb2Level = true;
  /** Ticks left before a pulse-mode CA2/CB2 low returns high (0 = none). */
  private ca2Pulse = 0;
  private cb2Pulse = 0;

  // ── Shift register sequencer ────────────────────────────────────────────
  /** A counted (8-bit) shift is in progress (internal-clock modes 1,2,5,6). */
  private srActive = false;
  /** The 8th bit has completed; the flag is set on the next tick. */
  private srStopping = false;
  /** Bits completed (rising CB1 edges) since the last SR access. */
  private srCount = 0;
  /** Ticks until the next internal CB1 edge. */
  private srTimer = 0;
  /** CB1 shift-clock output level in the internal-clock modes (idle high). */
  private srCb1 = true;

  // ── Exact-timer pipeline ('datasheet' only) ───────────────────
  /** The counter was loaded in this cycle: the next tick does not count. */
  private t1Hold = false;
  /** The counter read $FFFF this cycle: the next tick reloads the latch. */
  private t1Reload = false;
  private t2Hold = false;

  constructor(options: M6522Options = {}) {
    this.timerModel = options.timerModel ?? 'legacy';
    this.pb7OnRead = options.pb7OnRead ?? false;
    this.pb6Counting = options.pb6Counting ?? false;
    this.exactTimers = this.timerModel !== 'legacy';
    this.reset();
  }

  reset(): void {
    this.ora = this.orb = 0;
    this.ddra = this.ddrb = 0;
    this.acr = this.pcr = 0;
    this.sr = 0;
    this.ifr = this.ier = 0;
    this.t1Counter = this.t1Latch = 0xFFFF;
    this.t2Counter = this.t2Latch = 0xFFFF;
    this.t1Running = this.t2Running = false;
    this.pb7 = false;
    this.portAInput = this.portBInput = 0xFF;
    this.ca1 = this.cb1 = false;
    this.ca2 = this.cb2 = false;
    this.ca2Level = this.cb2Level = true;
    this.ca2Pulse = this.cb2Pulse = 0;
    this.resetSequencers();
  }

  /** The state that is not a register: the shift sequencer and the timer
   *  pipeline. Cleared on reset and on a base `loadState`. */
  private resetSequencers(): void {
    this.srActive = this.srStopping = false;
    this.srCount = 0;
    this.srCb1 = true;
    this.srTimer = this.srMode === VIA_SR_OUT_FREE_T2 ? this.srT2Start() : 0;
    this.t1Hold = this.t1Reload = this.t2Hold = false;
  }

  /** True while any enabled interrupt flag is set. */
  get irq(): boolean { return (this.ifr & this.ier & 0x7F) !== 0; }

  // ── Output pins ─────────────────────────────────────────────────────────
  /** CA2 pin level the VIA drives. In the input modes (PCR 000-011) the pin is
   *  not driven and this reports high. */
  get ca2Out(): boolean { return this.ca2Level; }
  /** CB2 pin level the VIA drives: the PCR output modes, or the shift
   *  register's last shifted-out bit in the shift-out modes (held after the
   *  8th bit). Reports high when CB2 is an input (PCR 000-011 with the SR off,
   *  or an SR shift-in mode). */
  get cb2Out(): boolean { return this.cb2Level; }
  /** Port-B pin levels the VIA drives: ORB where DDRB is 1, high where the pin
   *  is an input, and PB7 = T1's output while ACR bit 7 is set (regardless of
   *  DDRB bit 7 - UNVERIFIED whether a real 6522 needs DDRB7 set as well). */
  get portBOut(): number {
    const v = ((this.orb & this.ddrb) | (~this.ddrb & 0xFF)) & 0xFF;
    return (this.acr & 0x80) ? (v & 0x7F) | (this.pb7 ? 0x80 : 0) : v;
  }
  /** Port-A pin levels: ORA where DDRA is 1, the external input
   *  (`portAInput`) where the pin is an input. */
  get portAPins(): number { return this.outputA(); }
  /** Shift-register mode, ACR bits 4-2 (one of the VIA_SR_* constants). */
  get srMode(): number { return (this.acr >> 2) & 7; }

  private setCa2Level(level: boolean): void {
    if (level === this.ca2Level) return;
    this.ca2Level = level;
    if (this.onCa2Change) this.onCa2Change(level);
  }

  private setCb2Level(level: boolean): void {
    if (level === this.cb2Level) return;
    this.cb2Level = level;
    if (this.onCb2Change) this.onCb2Change(level);
  }

  private setPb7(level: boolean): void {
    if (level === this.pb7) return;
    this.pb7 = level;
    if (this.onPb7Change) this.onPb7Change(level);
  }

  // ── Ports ───────────────────────────────────────────────────────────────
  private outputA(): number { return (this.ora & this.ddra) | (this.portAInput & ~this.ddra & 0xFF); }
  private outputB(): number {
    const v = (this.orb & this.ddrb) | (this.portBInput & ~this.ddrb & 0xFF);
    // Data sheet: with ACR7 set PB7 is T1's output, and a port-B read sees it.
    if (this.pb7OnRead && (this.acr & 0x80)) return (v & 0x7F) | (this.pb7 ? 0x80 : 0);
    return v;
  }

  private setIFR(bit: number): void { this.ifr |= bit; }

  // A read or a write of ORA (register 1, not 15) clears the CA1 and CA2 flags,
  // and of ORB the CB1 and CB2 flags, except that in the "independent" input
  // modes (PCR 001 and 011) CA2 and CB2 clear only through the IFR itself.
  private clearPortAFlags(): void {
    this.ifr &= ~(((this.pcr >> 1) & 5) === 1 ? VIA_IFR_CA1 : VIA_IFR_CA1 | VIA_IFR_CA2);
  }

  private clearPortBFlags(): void {
    this.ifr &= ~(((this.pcr >> 5) & 5) === 1 ? VIA_IFR_CB1 : VIA_IFR_CB1 | VIA_IFR_CB2);
  }

  // ── Handshake inputs ────────────────────────────────────────────────────
  /** CA1 edge: PCR bit 0 selects positive (1) or negative (0) edge. The active
   *  edge also returns a handshake-mode CA2 (PCR 100) high. */
  setCA1(level: boolean): void {
    if (level === this.ca1) return;
    this.ca1 = level;
    const positive = (this.pcr & 0x01) !== 0;
    if (positive === level) {
      this.setIFR(VIA_IFR_CA1);
      if (((this.pcr >> 1) & 7) === 4) this.setCa2Level(true);
    }
  }

  /** CB1 edge: PCR bit 4 selects positive (1) or negative (0) edge. The active
   *  edge also returns a handshake-mode CB2 (PCR 100, SR off) high. In the
   *  external-clock shift modes (ACR 011/111) CB1 is the shift clock: a
   *  falling edge shifts a bit out onto CB2 (111), a rising edge samples CB2
   *  into bit 0 (011) and counts a bit; the 8th count sets the SR flag. */
  setCB1(level: boolean): void {
    if (level === this.cb1) return;
    this.cb1 = level;
    const positive = (this.pcr & 0x10) !== 0;
    if (positive === level) {
      this.setIFR(VIA_IFR_CB1);
      if (((this.pcr >> 5) & 7) === 4 && this.srMode === VIA_SR_DISABLED) this.setCb2Level(true);
    }
    const mode = this.srMode;
    if (mode === VIA_SR_IN_CB1 || mode === VIA_SR_OUT_CB1) this.srExternalEdge(mode, level);
  }

  /** CA2 input edge (PCR bits 1-3 select the mode): modes 0/1 are negative
   *  edge, 2/3 positive edge; 4-7 are output modes and ignore the input. */
  setCA2(level: boolean): void {
    if (level === this.ca2) return;
    this.ca2 = level;
    const mode = (this.pcr >> 1) & 7;
    if ((mode === 2 || mode === 3) && level) this.setIFR(VIA_IFR_CA2);
    else if ((mode === 0 || mode === 1) && !level) this.setIFR(VIA_IFR_CA2);
  }

  /** CB2 input edge (PCR bits 5-7 select the mode). The level is also what the
   *  shift-in modes sample. */
  setCB2(level: boolean): void {
    if (level === this.cb2) return;
    this.cb2 = level;
    const mode = (this.pcr >> 5) & 7;
    if ((mode === 2 || mode === 3) && level) this.setIFR(VIA_IFR_CB2);
    else if ((mode === 0 || mode === 1) && !level) this.setIFR(VIA_IFR_CB2);
  }

  /** T2 is counting PB6 pulses, not cycles (ACR bit 5, where modelled). */
  private get t2CountsPulses(): boolean { return this.pb6Counting && (this.acr & 0x20) !== 0; }

  /** A falling edge on PB6: one count of T2 in pulse-counting mode, and
   *  nothing otherwise. The flag is set when the count passes zero, as in the
   *  one-shot mode, and only once per load. */
  pulsePB6(): void {
    if (!this.t2CountsPulses) return;
    this.t2Hold = false;
    this.stepTimer2(1);
  }

  // ── Register access ─────────────────────────────────────────────────────
  read(reg: number): number {
    switch (reg & 0x0F) {
      case 0: {
        const v = this.outputB();
        this.clearPortBFlags();
        return v;
      }
      case 1: {
        const v = this.outputA();
        this.clearPortAFlags();
        this.ca2Handshake();
        return v;
      }
      case 2: return this.ddrb;
      case 3: return this.ddra;
      case 4: this.ifr &= ~VIA_IFR_T1; return this.t1Counter & 0xFF;
      case 5: return (this.t1Counter >> 8) & 0xFF;
      case 6: return this.t1Latch & 0xFF;
      case 7: return (this.t1Latch >> 8) & 0xFF;
      case 8: this.ifr &= ~VIA_IFR_T2; return this.t2Counter & 0xFF;
      case 9: return (this.t2Counter >> 8) & 0xFF;
      case 10: this.srAccess(); return this.sr;
      case 11: return this.acr;
      case 12: return this.pcr;
      case 13: return this.ifr | (this.irq ? VIA_IFR_ANY : 0);
      case 14: return this.ier | ((this.ier & 0x7F) !== 0 ? VIA_IFR_ANY : 0);
      case 15: return this.outputA();
      default: return 0xFF;
    }
  }

  write(reg: number, val: number): void {
    val &= 0xFF;
    switch (reg & 0x0F) {
      case 0:
        this.orb = val;
        this.clearPortBFlags();
        this.cb2Handshake();
        this.onPortBWrite(val, this.ddrb);
        return;
      case 1:
        this.ora = val;
        this.clearPortAFlags();
        this.ca2Handshake();
        this.onPortAWrite(val, this.ddra);
        return;
      case 15:
        this.ora = val;
        this.onPortAWrite(val, this.ddra);
        return;
      case 2: this.ddrb = val; return;
      case 3: this.ddra = val; return;
      case 4: this.t1Latch = (this.t1Latch & 0xFF00) | val; return;
      case 5:
        this.t1Latch = (this.t1Latch & 0x00FF) | (val << 8);
        this.t1Counter = this.t1Latch;
        this.t1Running = true;
        this.t1Hold = this.exactTimers;
        this.t1Reload = false;
        this.ifr &= ~VIA_IFR_T1;
        // With PB7 output enabled (ACR bit 7) the load drives PB7 low; it
        // returns high at the time-out (one-shot) or toggles each time-out.
        if (this.acr & 0x80) this.setPb7(false);
        return;
      case 6: this.t1Latch = (this.t1Latch & 0xFF00) | val; return;
      case 7:
        this.t1Latch = (this.t1Latch & 0x00FF) | (val << 8);
        return;
      case 8: this.t2Latch = (this.t2Latch & 0xFF00) | val; return;
      case 9:
        this.t2Latch = (this.t2Latch & 0x00FF) | (val << 8);
        this.t2Counter = this.t2Latch;
        this.t2Running = true;
        this.t2Hold = this.exactTimers;
        this.ifr &= ~VIA_IFR_T2;
        return;
      case 10: this.sr = val; this.srAccess(); return;
      case 11: {
        const prevMode = this.srMode;
        this.acr = val;
        if (this.srMode !== prevMode) this.srModeChanged(prevMode);
        return;
      }
      case 12: {
        const prev = this.pcr;
        this.pcr = val;
        this.refreshCa2(prev);
        this.refreshCb2(prev, this.srMode);
        this.onPcrWrite(val);
        return;
      }
      case 13: this.ifr &= ~(val & 0x7F); return;
      case 14:
        if (val & VIA_IFR_ANY) this.ier |= val & 0x7F;
        else this.ier &= ~(val & 0x7F);
        return;
      default: return;
    }
  }

  /** A read for inspection only: the same values, but it neither clears an
   *  interrupt flag (which a timer/IFR read does) nor counts as an access. */
  peek(reg: number): number {
    switch (reg & 0x0F) {
      case 0: return this.outputB();
      case 1: return this.outputA();
      case 2: return this.ddrb;
      case 3: return this.ddra;
      case 4: return this.t1Counter & 0xFF;
      case 5: return (this.t1Counter >> 8) & 0xFF;
      case 6: return this.t1Latch & 0xFF;
      case 7: return (this.t1Latch >> 8) & 0xFF;
      case 8: return this.t2Counter & 0xFF;
      case 9: return (this.t2Counter >> 8) & 0xFF;
      case 10: return this.sr;
      case 11: return this.acr;
      case 12: return this.pcr;
      case 13: return this.ifr | (this.irq ? VIA_IFR_ANY : 0);
      case 14: return this.ier | ((this.ier & 0x7F) !== 0 ? VIA_IFR_ANY : 0);
      case 15: return this.outputA();
      default: return 0xFF;
    }
  }

  // ── CA2/CB2 output modes ────────────────────────────────────────────────
  // PCR CA2 (bits 3-1) / CB2 (bits 7-5), per the R6522 sheet:
  //   100 handshake: CA2 low on a read or write of ORA (reg 1, not reg 15) /
  //       CB2 low on a write of ORB; back high on the active CA1/CB1 edge.
  //   101 pulse: low for one cycle following that same access.
  //   110 manual low, 111 manual high.
  // Pulse timing at tick grain: the pin goes low with the access, stays low
  // through the access cycle's tick and the next cycle, and is high again
  // after the tick ending the cycle that follows the access.

  /** Ticks a pulse-mode line stays low, counting the access cycle's own tick. */
  private static readonly PULSE_TICKS = 2;

  private ca2Handshake(): void {
    const mode = (this.pcr >> 1) & 7;
    if (mode === 4) this.setCa2Level(false);
    else if (mode === 5) { this.ca2Pulse = M6522.PULSE_TICKS; this.setCa2Level(false); }
  }

  private cb2Handshake(): void {
    if (this.srMode !== VIA_SR_DISABLED) return;
    const mode = (this.pcr >> 5) & 7;
    if (mode === 4) this.setCb2Level(false);
    else if (mode === 5) { this.cb2Pulse = M6522.PULSE_TICKS; this.setCb2Level(false); }
  }

  /** CA2's level after a PCR write. Entering handshake/pulse mode starts high
   *  (UNVERIFIED: the sheet does not say what the line does on mode entry);
   *  re-writing the same mode keeps a pending handshake low. */
  private refreshCa2(prevPcr: number): void {
    const mode = (this.pcr >> 1) & 7;
    const prev = (prevPcr >> 1) & 7;
    if ((mode === 4 || mode === 5) && mode === prev) return;
    this.ca2Pulse = 0;
    this.setCa2Level(mode !== 6);
  }

  /** CB2's level after a PCR or ACR write. While a shift-out mode owns CB2 it
   *  holds the last shifted bit; a shift-in mode makes CB2 an input. */
  private refreshCb2(prevPcr: number, prevSrMode: number): void {
    const sr = this.srMode;
    if (sr >= VIA_SR_OUT_FREE_T2) { this.cb2Pulse = 0; return; }
    if (sr !== VIA_SR_DISABLED) { this.cb2Pulse = 0; this.setCb2Level(true); return; }
    const mode = (this.pcr >> 5) & 7;
    const prev = prevSrMode === VIA_SR_DISABLED ? (prevPcr >> 5) & 7 : -1;
    if ((mode === 4 || mode === 5) && mode === prev) return;
    this.cb2Pulse = 0;
    this.setCb2Level(mode !== 6);
  }

  // ── Shift register ──────────────────────────────────────────────────────
  // ACR bits 4-2 (R6522 / SY6522 sheets):
  //   000 disabled.
  //   001 shift in, clocked by T2's low byte.   010 shift in, clocked by φ2.
  //   011 shift in, clocked by external CB1.
  //   100 shift out free-running at T2's rate (no counter, no flag: the byte
  //       recirculates for ever).
  //   101 shift out, T2 rate.  110 shift out, φ2.  111 shift out, external CB1.
  // Shift out takes bit 7 onto CB2 and rotates it into bit 0, so after 8
  // shifts the register holds its original value; shift in moves CB2 into
  // bit 0, so the first bit received ends up in bit 7. In the internal-clock
  // modes CB1 is an output shift clock, idle high: CB2 changes on its falling
  // edge, and the receiver samples on its rising edge, where the bit counts.
  // A read or write of the SR clears the SR flag and restarts the 8-bit count
  // (UNVERIFIED: the sheet names a write for shift out and a read for shift
  // in; here either access restarts in every counted mode).
  //
  // Timing at tick grain (the access cycle's own tick is tick 1):
  //   φ2 modes: one CB1 half-period per cycle, so a bit every 2 cycles. The
  //     first falling edge is on tick 2 (the cycle after the access), bit k
  //     appears on CB2 at tick 2k and the 8th rising edge is tick 17. CB2
  //     then holds the 8th bit. The SR flag: in the exact timer models it is
  //     set on tick 17, with the 8th rising edge, as a Vectrex measures it
  //     (Vectrex_EMU's CPU timing cart: after writing SR in mode 110 a read
  //     17 cycles later sees the flag, 16 cycles later does not); in
  //     'legacy' one tick later, on tick 18. UNVERIFIED: the one-cycle start
  //     latency (the measurement fixes only the flag, not where CB2's edges
  //     sit inside those 17 cycles).
  //   T2 modes: each CB1 half-period is N+2 cycles, N = T2's low latch
  //     (T2L-L), so a bit every 2(N+2) cycles; the first falling edge is N+2
  //     cycles after the access cycle. UNVERIFIED: the real chip divides with
  //     T2's own low counter; here a private divider reloads from T2L-L, so
  //     T2 keeps counting as an ordinary timer and its counter read-back does
  //     not show the shift divider.
  //   CB1 modes: one bit per CB1 edge pair, immediately on the edge; the SR
  //     flag is set on every 8th rising edge and shifting carries on (the
  //     sheet says so for 111; UNVERIFIED for 011).

  private srAccess(): void {
    this.ifr &= ~VIA_IFR_SR;
    const mode = this.srMode;
    if (mode === VIA_SR_DISABLED || mode === VIA_SR_OUT_FREE_T2) return;
    this.srCount = 0;
    this.srStopping = false;
    if (mode === VIA_SR_IN_CB1 || mode === VIA_SR_OUT_CB1) return;
    this.srActive = true;
    this.srCb1 = true;
    this.srTimer = (mode === VIA_SR_IN_PHI2 || mode === VIA_SR_OUT_PHI2) ? 2 : this.srT2Start();
  }

  /** Ticks to the first CB1 edge in a T2-rate mode: the access cycle, then N+2. */
  private srT2Start(): number { return (this.t2Latch & 0xFF) + 3; }

  private srModeChanged(prevMode: number): void {
    this.srActive = this.srStopping = false;
    this.srCount = 0;
    this.srCb1 = true;
    // Free-run starts shifting as soon as it is selected.
    this.srTimer = this.srMode === VIA_SR_OUT_FREE_T2 ? this.srT2Start() : 0;
    this.refreshCb2(this.pcr, prevMode);
  }

  /** One φ2 cycle of an internal-clock shift mode. */
  private srTick(mode: number): void {
    if (this.srStopping) {
      this.srStopping = false;
      this.srActive = false;
      this.ifr |= VIA_IFR_SR;
      return;
    }
    if (!this.srActive && mode !== VIA_SR_OUT_FREE_T2) return;
    if (--this.srTimer > 0) return;
    this.srTimer = (mode === VIA_SR_IN_PHI2 || mode === VIA_SR_OUT_PHI2) ? 1 : (this.t2Latch & 0xFF) + 2;
    if (this.srCb1) {
      this.srCb1 = false;                       // falling edge: shift out
      if (mode >= VIA_SR_OUT_FREE_T2) this.srShiftOut();
      return;
    }
    this.srCb1 = true;                          // rising edge: sample, count
    if (mode < VIA_SR_OUT_FREE_T2) this.sr = ((this.sr << 1) | (this.cb2 ? 1 : 0)) & 0xFF;
    if (mode === VIA_SR_OUT_FREE_T2 || ++this.srCount !== 8) return;
    if (this.exactTimers) {                     // measured: the flag on the 8th edge
      this.srActive = false;
      this.ifr |= VIA_IFR_SR;
    } else {
      this.srStopping = true;
    }
  }

  private srShiftOut(): void {
    const bit = (this.sr >> 7) & 1;
    this.sr = ((this.sr << 1) | bit) & 0xFF;
    this.setCb2Level(bit !== 0);
  }

  private srExternalEdge(mode: number, level: boolean): void {
    if (!level) {
      if (mode === VIA_SR_OUT_CB1) this.srShiftOut();
      return;
    }
    if (mode === VIA_SR_IN_CB1) this.sr = ((this.sr << 1) | (this.cb2 ? 1 : 0)) & 0xFF;
    if (++this.srCount === 8) {
      this.srCount = 0;
      this.ifr |= VIA_IFR_SR;
    }
  }

  // ── Stepping ────────────────────────────────────────────────────────────
  /** Advance n φ2 cycles at once (the batched path). Edges inside the batch
   *  still happen, but all at the batch's end as far as the caller sees. */
  addCycles(n: number): void {
    if (this.exactTimers) {
      for (let i = 0; i < n; i++) { this.tickT1Exact(); if (!this.t2CountsPulses) this.tickT2Exact(); }
    } else {
      this.stepTimer1(n);
      if (!this.t2CountsPulses) this.stepTimer2(n);
    }
    if ((this.acr & 0x1C) !== 0 || this.ca2Pulse !== 0 || this.cb2Pulse !== 0) this.stepAux(n);
  }

  /** Advance exactly one φ2 cycle. Call it once per bus cycle, after that
   *  cycle's register access (if any); every pin edge then falls on the cycle
   *  the R6522 diagrams put it on (see the timer-model and SR notes). */
  tick(): void {
    if (this.exactTimers) {
      this.tickT1Exact();
      if (!this.t2CountsPulses) this.tickT2Exact();
    } else {
      this.stepTimer1(1);
      if (!this.t2CountsPulses) this.stepTimer2(1);
    }
    if ((this.acr & 0x1C) !== 0 || this.ca2Pulse !== 0 || this.cb2Pulse !== 0) this.stepAux(1);
  }

  /** The slow extras: pulse-mode CA2/CB2 and the internal-clock SR modes. */
  private stepAux(n: number): void {
    if (this.ca2Pulse !== 0) {
      this.ca2Pulse = Math.max(0, this.ca2Pulse - n);
      if (this.ca2Pulse === 0) this.setCa2Level(true);
    }
    if (this.cb2Pulse !== 0) {
      this.cb2Pulse = Math.max(0, this.cb2Pulse - n);
      if (this.cb2Pulse === 0) this.setCb2Level(true);
    }
    const mode = this.srMode;
    if (mode === VIA_SR_DISABLED || mode === VIA_SR_IN_CB1 || mode === VIA_SR_OUT_CB1) return;
    for (let i = 0; i < n; i++) this.srTick(mode);
  }

  /** T1 counts down once per cycle, continuously (see the field comment); on
   *  underflow it sets the flag and, in free-run mode (ACR bit 6), reloads from
   *  the latch. In one-shot mode the counter carries on past zero - so the
   *  elapsed time stays readable - but the flag is not set again until the
   *  timer is loaded (T1C-H). (The 'legacy' model.) */
  private stepTimer1(n: number): void {
    let remaining = n;
    const freeRun = (this.acr & 0x40) !== 0;
    while (remaining > 0) {
      if (remaining <= this.t1Counter) {
        this.t1Counter -= remaining;
        return;
      }
      remaining -= this.t1Counter + 1; // cycles to wrap past zero
      if (!this.t1Running) {           // one-shot already timed out
        this.t1Counter = 0xFFFF;
        continue;
      }
      this.ifr |= VIA_IFR_T1;
      if (this.acr & 0x80) this.setPb7(freeRun ? !this.pb7 : true);
      if (freeRun) {
        this.t1Counter = this.t1Latch;
      } else {
        this.t1Running = false;
        this.t1Counter = 0xFFFF;
      }
    }
  }

  /** T2 is a one-shot: after an underflow it sets the flag, is not re-armed,
   *  and the counter carries on decrementing. (The 'legacy' model.) */
  private stepTimer2(n: number): void {
    let remaining = n;
    while (remaining > 0) {
      if (remaining <= this.t2Counter) {
        this.t2Counter -= remaining;
        return;
      }
      remaining -= this.t2Counter + 1;
      this.t2Counter = 0xFFFF;
      if (!this.t2Running) continue;
      this.ifr |= VIA_IFR_T2;
      this.t2Running = false;
    }
  }

  /** One cycle of T1 in the 'datasheet' model: hold on the load
   *  cycle, count N…0, show $FFFF for a cycle, reload the latch (in both
   *  one-shot and free-run mode) and count on. */
  private tickT1Exact(): void {
    if (this.t1Hold) { this.t1Hold = false; return; }
    if (this.t1Reload) {
      this.t1Reload = false;
      this.t1Counter = this.t1Latch;
      return;
    }
    if (this.t1Counter === 0) {
      this.t1Counter = 0xFFFF;
      this.t1Reload = true;
      this.t1TimeOut();
      return;
    }
    this.t1Counter--;
  }

  private t1TimeOut(): void {
    if (!this.t1Running) return;
    this.ifr |= VIA_IFR_T1;
    const freeRun = (this.acr & 0x40) !== 0;
    if (this.acr & 0x80) this.setPb7(freeRun ? !this.pb7 : true);
    if (!freeRun) this.t1Running = false;
  }

  /** One cycle of T2 in the exact models: hold on the load cycle, count
   *  N…0, then $FFFF with the flag (the sheet's N+1.5, rounded as for T1),
   *  and carry on down from $FFFF. Pulse counting (ACR bit 5) is `pulsePB6`,
   *  for a machine that asks for it. */
  private tickT2Exact(): void {
    if (this.t2Hold) { this.t2Hold = false; return; }
    if (this.t2Counter === 0) {
      this.t2Counter = 0xFFFF;
      if (this.t2Running) {
        this.ifr |= VIA_IFR_T2;
        this.t2Running = false;
      }
      return;
    }
    this.t2Counter--;
  }

  // ── Snapshot state ────────────────────────────────────────────────────────

  /** Write the registers, both timers, PB7, the port input levels and the
   *  handshake lines (their last level decides what counts as the next edge).
   *  The byte layout is frozen: every machine's existing snapshots hold it. */
  saveState(w: StateSink): void {
    w.u8(this.ora); w.u8(this.orb); w.u8(this.ddra); w.u8(this.ddrb);
    w.u8(this.acr); w.u8(this.pcr); w.u8(this.sr); w.u8(this.ifr); w.u8(this.ier);
    w.u16(this.t1Counter); w.u16(this.t1Latch); w.bool(this.t1Running);
    w.u16(this.t2Counter); w.u16(this.t2Latch); w.bool(this.t2Running);
    w.bool(this.pb7);
    w.u8(this.portAInput); w.u8(this.portBInput);
    w.bool(this.ca1); w.bool(this.cb1); w.bool(this.ca2); w.bool(this.cb2);
  }

  /** Restore what `saveState` wrote, without calling the port callbacks (the
   *  devices behind the ports restore their own state). The state that block
   *  does not carry - the shift sequencer, pulse timers, the exact-timer
   *  pipeline - restarts idle, and the CA2/CB2 levels are re-derived from PCR
   *  and ACR; `loadExtendedState` then restores them exactly if it was saved. */
  loadState(r: StateSource): void {
    this.ora = r.u8(); this.orb = r.u8(); this.ddra = r.u8(); this.ddrb = r.u8();
    this.acr = r.u8(); this.pcr = r.u8(); this.sr = r.u8(); this.ifr = r.u8(); this.ier = r.u8();
    this.t1Counter = r.u16(); this.t1Latch = r.u16(); this.t1Running = r.bool();
    this.t2Counter = r.u16(); this.t2Latch = r.u16(); this.t2Running = r.bool();
    this.pb7 = r.bool();
    this.portAInput = r.u8(); this.portBInput = r.u8();
    this.ca1 = r.bool(); this.cb1 = r.bool(); this.ca2 = r.bool(); this.cb2 = r.bool();
    this.resetSequencers();
    this.ca2Pulse = this.cb2Pulse = 0;
    const ca2 = (this.pcr >> 1) & 7;
    this.ca2Level = ca2 !== 6;
    const sr = this.srMode;
    // A shift-out mode's held bit is not in the base block: assume high.
    this.cb2Level = sr === VIA_SR_DISABLED ? ((this.pcr >> 5) & 7) !== 6 : true;
  }

  /** The state added for cycle-exact use, written after `saveState` by a
   *  machine whose snapshot format carries it (the base layout stays frozen so
   *  older snapshots of the existing machines still load). Versioned. */
  saveExtendedState(w: StateSink): void {
    w.u8(EXT_STATE_VERSION);
    w.bool(this.ca2Level); w.bool(this.cb2Level);
    w.u8(this.ca2Pulse); w.u8(this.cb2Pulse);
    w.bool(this.srActive); w.bool(this.srStopping); w.bool(this.srCb1);
    w.u8(this.srCount); w.u16(this.srTimer);
    w.bool(this.t1Hold); w.bool(this.t1Reload); w.bool(this.t2Hold);
  }

  /** Restore what `saveExtendedState` wrote (call after `loadState`). */
  loadExtendedState(r: StateSource): void {
    const version = r.u8();
    if (version !== EXT_STATE_VERSION) throw new Error(`M6522: unknown extended state version ${version}`);
    this.ca2Level = r.bool(); this.cb2Level = r.bool();
    this.ca2Pulse = r.u8(); this.cb2Pulse = r.u8();
    this.srActive = r.bool(); this.srStopping = r.bool(); this.srCb1 = r.bool();
    this.srCount = r.u8(); this.srTimer = r.u16();
    this.t1Hold = r.bool(); this.t1Reload = r.bool(); this.t2Hold = r.bool();
  }
}
