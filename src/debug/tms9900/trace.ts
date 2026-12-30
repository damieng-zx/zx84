/**
 * TMS9900 execution trace — the trace engine every TMS9900 machine drives.
 *
 * Modes:
 *  - 'full': one line per instruction — address, disassembly, WP, ST, the
 *    registers it names and the clock as it starts, and whether a jump is
 *    taken. A step that enters an interrupt gets an `<INT n>` or `<LOAD>` line.
 *    Idle cycles print nothing. A loop going round without changing a register
 *    folds into one "loops back to" line.
 *  - 'portio': the CRU bits read and written, and the accesses inside the
 *    machine's memory-mapped I/O window, by address. Hardware on this bus sits
 *    on the high byte of the word, which is the value tallied.
 *
 * The tally taps the CPU's bus hooks for the length of a portio trace only.
 */

import { jumpTaken, type TMS9900 } from '@/cores/tms9900.ts';
import type { MachineTraceMode } from '@/machines/machine.ts';
import { disasmOne, stripMarkers } from '@/debug/tms9900/disasm.ts';
import { TraceEngine, formatIoSummary, tallyAccess, type IoTally } from '@/debug/trace.ts';
import { hex16 } from '@/utils/hex.ts';

/** What a TMS9900 machine hands its trace engine. The memory must be readable
 *  without side effects: registers and operands are read for every line. */
export interface Tms9900TraceHost {
  readonly cpu: TMS9900;
  readonly memory: { peekByte(addr: number): number };
}

export interface Tms9900TraceOptions {
  /** The machine's memory-mapped I/O, as inclusive ranges. */
  io: readonly (readonly [lo: number, hi: number])[];
  /** A short name for an I/O address in the portio summary ('' for none). */
  ioLabel?: (addr: number) => string;
  /** A short name for a CRU bit. */
  cruLabel?: (bit: number) => string;
  /** Line cap (default `TRACE_MAX_LINES`). */
  maxLines?: number;
}

const MODES: readonly MachineTraceMode[] = ['full', 'portio'];
const NO_LABEL = (): string => '';

export class Tms9900Trace extends TraceEngine {
  private tallies: { read: IoTally; write: IoTally; cruIn: IoTally; cruOut: IoTally } | null = null;
  private readonly scratch = new Uint8Array(0x10000);

  constructor(private readonly host: Tms9900TraceHost, private readonly options: Tms9900TraceOptions) {
    super(options.maxLines);
  }

  supports(mode: string): mode is MachineTraceMode {
    return (MODES as readonly string[]).includes(mode);
  }

  private inIo(addr: number): boolean {
    return this.options.io.some(([lo, hi]) => addr >= lo && addr <= hi);
  }

  private peekWord(addr: number): number {
    const m = this.host.memory;
    return (m.peekByte(addr & 0xFFFE) << 8) | m.peekByte((addr | 1) & 0xFFFF);
  }

  protected begin(mode: MachineTraceMode): void {
    if (mode !== 'portio') return;
    this.tallies = { read: new Map(), write: new Map(), cruIn: new Map(), cruOut: new Map() };
    this.installTap();
  }

  before(): void {
    this.insnPc = this.host.cpu.pc;
    if (this.mode === 'full') this.captureFull(this.insnPc);
  }

  private captureFull(pc: number): void {
    const cpu = this.host.cpu;
    if (cpu.interruptPending()) {
      this.flushLoop();
      this.push(this.line(pc, cpu.loadPending ? '<LOAD>' : `<INT ${cpu.interruptLevel}>`, '', ''));
      return;
    }
    if (cpu.idle) return;
    let hash = Math.imul(cpu.wp, 31) + cpu.st | 0;
    for (let r = 0; r < 16; r++) hash = Math.imul(hash, 31) + this.peekWord(cpu.wp + r * 2) | 0;
    if (this.fold(pc, hash)) return;
    for (let i = 0; i < 6; i++) {
      const a = (pc + i) & 0xFFFF;
      this.scratch[a] = this.host.memory.peekByte(a);
    }
    const text = stripMarkers(disasmOne(this.scratch, pc).text);
    const names = [...new Set(text.match(/\bR(?:1[0-5]|\d)\b/g) ?? [])];
    const regs = names.map(n => `${n}=${hex16(this.peekWord(cpu.wp + Number(n.slice(1)) * 2))}`).join(' ');
    const op = (this.scratch[pc] << 8) | this.scratch[(pc + 1) & 0xFFFF];
    const jump = op > 0x10FF && op < 0x1D00 ? (jumpTaken((op >> 8) & 15, cpu.st) ? 'taken' : '--') : '';
    this.push(this.line(pc, text, regs, jump));
  }

  private line(pc: number, text: string, regs: string, note: string): string {
    const c = this.host.cpu;
    const head = `${hex16(pc)}  ${text.padEnd(26)} WP=${hex16(c.wp)} ST=${hex16(c.st)} T=${c.tStates}`;
    return [head, regs, note].filter(s => s !== '').join('  ');
  }

  protected ioSummary(): string {
    const t = this.tallies;
    this.tallies = null;
    const io = this.options.ioLabel ?? NO_LABEL;
    const cru = this.options.cruLabel ?? NO_LABEL;
    return [
      formatIoSummary('=== I/O Access Summary ===', [['READ', t?.read ?? null], ['WRITE', t?.write ?? null]], io),
      formatIoSummary('=== CRU Bit Summary ===', [['IN', t?.cruIn ?? null], ['OUT', t?.cruOut ?? null]], cru),
    ].join('\n');
  }

  /** Wrap the CPU's bus hooks for the length of a portio trace. */
  private installTap(): void {
    const cpu = this.host.cpu;
    const t = this.tallies!;
    const { readWord, writeWord, cruIn, cruOut } = cpu;
    const tap = {
      readWord: (addr: number): number => {
        const v = readWord(addr);
        if (this.inIo(addr)) tallyAccess(t.read, addr, this.insnPc, v >> 8);
        return v;
      },
      writeWord: (addr: number, val: number): void => {
        if (this.inIo(addr)) tallyAccess(t.write, addr, this.insnPc, val >> 8);
        writeWord(addr, val);
      },
      cruIn: (bit: number): number => {
        const v = cruIn(bit);
        tallyAccess(t.cruIn, bit, this.insnPc, v & 1);
        return v;
      },
      cruOut: (bit: number, val: number): void => {
        tallyAccess(t.cruOut, bit, this.insnPc, val);
        cruOut(bit, val);
      },
    };
    Object.assign(cpu, tap);
    this.setTap(() => {
      if (cpu.readWord === tap.readWord) cpu.readWord = readWord;
      if (cpu.writeWord === tap.writeWord) cpu.writeWord = writeWord;
      if (cpu.cruIn === tap.cruIn) cpu.cruIn = cruIn;
      if (cpu.cruOut === tap.cruOut) cpu.cruOut = cruOut;
    });
  }
}
