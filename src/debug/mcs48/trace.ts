/**
 * 8048 (MCS-48) execution trace: the trace engine every 8048 machine drives.
 *
 * Modes:
 *  - 'full': one line per instruction: address, disassembly, the registers and
 *    cycle count as it starts, and what it is about to touch (the RAM byte an
 *    @R operand points at, a MOVX address, whether a jump is taken). A step
 *    that enters an interrupt gets an `<INT>` or `<TIMER>` line. A loop going
 *    round without changing a register folds into one "loops back to" line.
 *  - 'portio': a tally of the CPU's MOVX reads and writes by address, with the
 *    instructions that made them and the values seen.
 *
 * The tally taps the CPU's external-data callbacks for the length of a portio
 * trace only.
 */

import { PSW_CY, PSW_F0, type Mcs48 } from '@/cores/mcs48.ts';
import type { MachineTraceMode } from '@/machines/machine.ts';
import { disasmOne, stripMarkers } from '@/debug/mcs48/disasm.ts';
import { mcs48Flags } from '@/debug/mcs48/service.ts';
import { TraceEngine, formatIoSummary, tallyAccess, type IoTally } from '@/debug/trace.ts';
import { hex8, hex16 } from '@/utils/hex.ts';

/** What an 8048 machine hands its trace engine. */
export interface Mcs48TraceHost {
  readonly cpu: Mcs48;
  readonly memory: { readByte(addr: number): number; peekByte?(addr: number): number };
}

export interface Mcs48TraceOptions {
  /** A short name for an external address in the portio summary. */
  ioLabel?: (addr: number) => string;
  maxLines?: number;
}

const MODES: readonly MachineTraceMode[] = ['full', 'portio'];

export class Mcs48Trace extends TraceEngine {
  private readTally: IoTally | null = null;
  private writeTally: IoTally | null = null;
  private readonly labelFor: (addr: number) => string;
  private readonly scratch = new Uint8Array(0x10000);

  constructor(private readonly host: Mcs48TraceHost, options: Mcs48TraceOptions = {}) {
    super(options.maxLines);
    this.labelFor = options.ioLabel ?? (() => '');
  }

  supports(mode: string): mode is MachineTraceMode {
    return (MODES as readonly string[]).includes(mode);
  }

  protected begin(mode: MachineTraceMode): void {
    if (mode !== 'portio') return;
    this.readTally = new Map();
    this.writeTally = new Map();
    this.installTap();
  }

  before(): void {
    const { pc } = this.host.cpu;
    this.insnPc = pc;
    if (this.mode === 'full') this.captureFull(pc);
  }

  private captureFull(pc: number): void {
    const { cpu, memory } = this.host;
    if (cpu.interruptPending()) {
      this.flushLoop();
      // INT wins when both are waiting (it is what `step` looks at first).
      this.push(this.line(pc, cpu.intPending() ? '<INT>' : '<TIMER>', ''));
      return;
    }
    let hash = cpu.a;
    hash = Math.imul(hash, 31) + cpu.psw + (cpu.f1 ? 256 : 0) | 0;
    for (let i = 0; i < 8; i++) hash = Math.imul(hash, 31) + cpu.ram[cpu.regBase + i] | 0;
    if (this.fold(pc, hash)) return;
    const next = (pc + 1) & 0xFFFF;
    this.scratch[pc] = memory.peekByte?.(pc) ?? memory.readByte(pc);
    this.scratch[next] = memory.peekByte?.(next) ?? memory.readByte(next);
    this.push(this.line(pc, stripMarkers(disasmOne(this.scratch, pc).text), this.context(this.scratch[pc])));
  }

  private line(pc: number, text: string, ctx: string): string {
    const { cpu } = this.host;
    const bank = Array.from(cpu.ram.subarray(cpu.regBase, cpu.regBase + 8), hex8).join(' ');
    const line = `${hex16(pc)}  ${text.padEnd(14)} A=${hex8(cpu.a)} R=${bank} SP=${cpu.sp} ` +
      `P1=${hex8(cpu.p1)} P2=${hex8(cpu.p2)} T=${hex8(cpu.timer)} ${mcs48Flags(cpu)} C=${cpu.tStates}`;
    return ctx ? `${line}  ${ctx}` : line;
  }

  private context(op: number): string {
    const { cpu } = this.host;
    if ((op & 0x0E) === 0) {
      const pointer = cpu.ram[cpu.regBase + (op & 1)];
      const row = op & 0xF0;
      if (row === 0x80) return `(X${hex8(pointer)})`;
      if (row === 0x90) return `${hex8(cpu.a)}→(X${hex8(pointer)})`;
      const at = pointer & (cpu.ram.length - 1);
      if (row === 0xA0) return `${hex8(cpu.a)}→(${hex8(at)})`;
      if (row === 0xB0) return `→(${hex8(at)})`;
      return row === 0x00 || row === 0xC0 || row === 0xE0 ? '' : `(${hex8(at)})=${hex8(cpu.ram[at])}`;
    }
    const taken = branchTaken(op, cpu);
    return taken === null ? '' : taken ? 'taken' : '--';
  }

  protected ioSummary(): string {
    const out = formatIoSummary('=== I/O Access Summary ===',
      [['READ', this.readTally], ['WRITE', this.writeTally]], this.labelFor);
    this.readTally = null;
    this.writeTally = null;
    return out;
  }

  private installTap(): void {
    const { cpu } = this.host;
    const { readExternal: read, writeExternal: write } = cpu;
    const tapRead = (addr: number): number => {
      const v = read(addr);
      tallyAccess(this.readTally!, addr, this.insnPc, v & 0xFF);
      return v;
    };
    const tapWrite = (addr: number, val: number): void => {
      tallyAccess(this.writeTally!, addr, this.insnPc, val & 0xFF);
      write(addr, val);
    };
    cpu.readExternal = tapRead;
    cpu.writeExternal = tapWrite;
    this.setTap(() => {
      if (cpu.readExternal === tapRead) cpu.readExternal = read;
      if (cpu.writeExternal === tapWrite) cpu.writeExternal = write;
    });
  }
}

/** Whether the conditional jump `op` would be taken now, or null for any other
 *  opcode. The pins are read as they stand before the instruction's cycles. */
export function branchTaken(op: number, cpu: Mcs48): boolean | null {
  if ((op & 0x1F) === 0x12) return ((cpu.a >> (op >> 5)) & 1) !== 0;
  if ((op & 0xF8) === 0xE8) return cpu.ram[cpu.regBase + (op & 7)] !== 1;
  switch (op) {
    case 0x16: return cpu.timerFlag;
    case 0x26: return !cpu.readT0();
    case 0x36: return cpu.readT0();
    case 0x46: return !cpu.readT1();
    case 0x56: return cpu.readT1();
    case 0x76: return cpu.f1;
    case 0x86: return cpu.intLow();
    case 0x96: return cpu.a !== 0;
    case 0xB6: return (cpu.psw & PSW_F0) !== 0;
    case 0xC6: return cpu.a === 0;
    case 0xE6: return (cpu.psw & PSW_CY) === 0;
    case 0xF6: return (cpu.psw & PSW_CY) !== 0;
    default: return null;
  }
}
