/**
 * TMS9900 debug family module.
 *
 * The family-formatted register surface, step-into/over/out reasoning,
 * disassembly text and clipboard block for every TMS9900 machine. Mirrors
 * `debug/m6809/service.ts`. Imports only cores, the sibling disassembler, and
 * the SPI *types* from machine.ts.
 *
 * Two things differ from the other families. R0-R15 are words of memory at the
 * workspace pointer, so showing them reads memory. And there is no stack, so
 * "has this routine returned?" is answered from the core's `contextDepth` and
 * from the return address in R11.
 */

import {
  TMS9900, Linkage, ST_AGT, ST_C, ST_EQ, ST_LGT, ST_MASK, ST_OP, ST_OV, ST_X,
} from '@/cores/tms9900.ts';
import { disasmOne, disassembleAroundPC, formatDisasmHtml, stripMarkers } from '@/debug/tms9900/disasm.ts';
import { hex8, hex16 } from '@/utils/hex.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import type {
  CpuPorts, DebugPanelDescriptor, DebugService, DisasmRow, Machine, MachineTraceMode,
  RegisterDesc, RegisterSnapshot,
} from '@/machines/machine.ts';

/** The structural surface a TMS9900 machine offers its debug service. */
export interface Tms9900DebugTarget extends Machine {
  cpu: TMS9900;
  startTrace(mode?: string): void;
  stopTrace(): string;
  traceSession(): MachineTraceMode | null;
  /** Execute one instruction inside the machine's frame loop (chips clocked),
   *  when it has one. */
  stepInstruction?(): void;
  /** The machine's custom chips (see DebugService.chips). */
  chips?(): readonly ChipSection[];
  ocrScreenForMcp(mode?: string): string;
  resolveMemoryRegion?(value: string): { data: Uint8Array; baseAddr: number } | null;
  screenExportBytes?(): Uint8Array | null;
  ramExportBytes?(): { data: Uint8Array; filename: string } | null;
}

/** Family accessor: the TMS9900 of a machine, or null for another family. */
export function tms9900Cpu(m: Machine): TMS9900 | null {
  return m.descriptor.cpuFamily === 'tms9900' ? (m as Tms9900DebugTarget).cpu : null;
}

/** Status bits, most significant first, with a letter for the flag string and
 *  the name TI gives them. */
const ST_BITS: readonly (readonly [bit: number, letter: string, name: string])[] = [
  [ST_LGT, 'L', 'L>'], [ST_AGT, 'A', 'A>'], [ST_EQ, 'E', 'EQ'], [ST_C, 'C', 'C'],
  [ST_OV, 'O', 'OV'], [ST_OP, 'P', 'OP'], [ST_X, 'X', 'X'],
];

export function stString(st: number): string {
  return ST_BITS.map(([bit, ch]) => (st & bit) ? ch : '-').join('');
}

/** How far past the call a routine may return and still count as returning.
 *  Inline DATA after BL and BLWP is the usual way to pass parameters here, and
 *  the routine steps its return address over them. */
const MAX_INLINE_DATA = 16;

const isBranch = (op: number): boolean => (op & 0xFFC0) === 0x0440;
const isRtwp = (op: number): boolean => (op & 0xFFE0) === 0x0380;
/** BL, BLWP or XOP. */
const isCall = (op: number): boolean =>
  (op & 0xFFC0) === 0x0680 || (op & 0xFFC0) === 0x0400 || (op & 0xFC00) === 0x2C00;

export class Tms9900DebugService implements DebugService {
  readonly cpuFamily = 'tms9900' as const;

  /** The CRU: 4096 one-bit ports, by bit number (half the address in R12). */
  readonly ports: CpuPorts = {
    in: (port) => this.m.cpu.cruIn(port & 0xFFF) & 1,
    out: (port, value) => this.m.cpu.cruOut(port & 0xFFF, value & 1),
  };

  constructor(private readonly m: Tms9900DebugTarget) {}

  get pc(): number { return this.m.cpu.pc; }
  get tStates(): number { return this.m.cpu.tStates; }

  /** Memory without side effects: a workspace pointer may lie anywhere. */
  private peek(addr: number): number {
    const mem = this.m.memory;
    return mem.peekByte?.(addr & 0xFFFF) ?? mem.readByte(addr & 0xFFFF);
  }
  private peekWord(addr: number): number {
    return (this.peek(addr & 0xFFFE) << 8) | this.peek(addr | 1);
  }
  private reg(r: number, wp = this.m.cpu.wp): number { return this.peekWord(wp + r * 2); }

  regs(): RegisterSnapshot {
    const cpu = this.m.cpu;
    const r16 = (name: string, value: number): RegisterDesc => ({ name, width: 16, value, group: 'main' });
    const regs = [r16('PC', cpu.pc), r16('WP', cpu.wp), r16('ST', cpu.st)];
    for (let i = 0; i < 16; i++) regs.push(r16(`R${i}`, this.reg(i)));
    return {
      pc: cpu.pc,
      // No stack: the workspace is the nearest thing to where a routine is.
      sp: cpu.wp,
      tStates: cpu.tStates,
      im: cpu.st & ST_MASK,
      iff1: (cpu.st & ST_MASK) !== 0,
      halted: cpu.idle,
      flags: ST_BITS.map(([bit, , name]) => ({ name, set: (cpu.st & bit) !== 0 })),
      regs,
    };
  }

  /** R0-R15 of the current workspace, or -1 for any other name. */
  private registerNumber(name: string): number {
    const m = /^R(\d|1[0-5])$/.exec(name);
    return m ? Number(m[1]) : -1;
  }

  getReg(name: string): number | null {
    const cpu = this.m.cpu;
    const n = name.toUpperCase();
    switch (n) {
      case 'PC': return cpu.pc;
      case 'WP': return cpu.wp;
      case 'ST': case 'F': return cpu.st;
      default: {
        const r = this.registerNumber(n);
        return r < 0 ? null : this.reg(r);
      }
    }
  }

  setReg(name: string, value: number): boolean {
    const cpu = this.m.cpu;
    const n = name.toUpperCase();
    switch (n) {
      case 'PC': cpu.pc = value & 0xFFFE; return true;
      case 'WP': cpu.wp = value & 0xFFFE; return true;
      case 'ST': case 'F': cpu.st = value & 0xFE0F; return true;
      default: {
        const r = this.registerNumber(n);
        if (r < 0) return false;
        const at = (cpu.wp + r * 2) & 0xFFFF;
        this.m.memory.writeByte(at, (value >> 8) & 0xFF);
        this.m.memory.writeByte(at + 1, value & 0xFF);
        return true;
      }
    }
  }

  disasm(addr: number, lines: number): DisasmRow[] {
    const snap = this.m.memory.snapshot();
    const out: DisasmRow[] = [];
    let a = addr & 0xFFFE;
    for (let i = 0; i < lines; i++) {
      const dl = disasmOne(snap, a);
      const bytes = Array.from({ length: dl.length }, (_, j) => hex8(snap[(a + j) & 0xFFFF])).join(' ');
      out.push({ addr: dl.addr, bytes, text: stripMarkers(dl.text), length: dl.length, isTerminal: dl.isTerminal });
      a = (a + dl.length) & 0xFFFF;
    }
    return out;
  }

  disasmPaneHtml(lines: number): string {
    const snap = this.m.memory.snapshot();
    const pc = this.m.cpu.pc;
    return formatDisasmHtml(disassembleAroundPC(snap, pc, lines, 6), snap, pc, this.m.breakpoints);
  }

  /** One instruction: through the machine's frame loop when it has one, so
   *  the chips keep time; else the bare CPU. */
  private step1(): void {
    if (this.m.stepInstruction) this.m.stepInstruction();
    else this.m.cpu.step();
  }

  stepOne(): void { this.step1(); }

  stepInto(): void { this.step1(); }

  /** Step over BL, BLWP or XOP: run until a branch or RTWP comes back to just
   *  after the call, allowing for inline DATA, in the same context. */
  stepOver(): void {
    const cpu = this.m.cpu;
    const { pc, wp } = cpu;
    if (cpu.idle || cpu.interruptPending() || !isCall(this.peekWord(pc))) { this.step1(); return; }
    const bytes = new Uint8Array(0x10000);
    for (let i = 0; i < 6; i++) bytes[(pc + i) & 0xFFFF] = this.peek(pc + i);
    const back = (pc + disasmOne(bytes, pc).length) & 0xFFFF;
    const depth = cpu.contextDepth;
    this.step1();
    this.runUntil(10_000_000, (op) =>
      (isBranch(op) || isRtwp(op)) && cpu.contextDepth === depth && cpu.wp === wp
      && ((cpu.pc - back) & 0xFFFF) < MAX_INLINE_DATA);
  }

  /** Run until the current routine returns: RTWP leaves this context, or a
   *  branch in it goes to the address R11 held at the start. */
  stepOut(): void {
    const cpu = this.m.cpu;
    const { wp, contextDepth: depth } = cpu;
    const back = this.reg(11);
    this.runUntil(20_000_000, (op) =>
      cpu.contextDepth < depth
      || (isBranch(op) && cpu.contextDepth === depth && cpu.wp === wp
        && ((cpu.pc - back) & 0xFFFF) < MAX_INLINE_DATA));
  }

  /** Step until `done`, given the opcode just run (0 for an interrupt entry). */
  private runUntil(clocks: number, done: (op: number) => boolean): void {
    const cpu = this.m.cpu;
    const limit = cpu.tStates + clocks;
    while (cpu.tStates < limit) {
      const op = cpu.idle || cpu.interruptPending() ? 0 : this.peekWord(cpu.pc);
      this.step1();
      if (done(op)) return;
    }
  }

  private registerRows(): string[] {
    const rows: string[] = [];
    for (let r = 0; r < 16; r += 4) {
      rows.push([0, 1, 2, 3].map(i => `${`R${r + i}`.padEnd(3)} ${hex16(this.reg(r + i))}`).join('  '));
    }
    return rows;
  }

  private statusRow(): string {
    const cpu = this.m.cpu;
    return `PC  ${hex16(cpu.pc)}  WP  ${hex16(cpu.wp)}  ST  ${hex16(cpu.st)}  Flags: ${stString(cpu.st)}  Mask: ${cpu.st & ST_MASK}`;
  }

  cpuStateText(): string {
    const cpu = this.m.cpu;
    const lines = [this.statusRow(), ...this.registerRows(), `T-states: ${cpu.tStates}`, '', 'Disassembly:'];
    for (const row of this.disasm(cpu.pc, 16)) {
      lines.push(`${row.addr === cpu.pc ? '>' : ' '} ${hex16(row.addr)}  ${row.bytes.padEnd(17)}  ${row.text}`);
    }
    return lines.join('\n');
  }

  stepLine(): string {
    const cpu = this.m.cpu;
    return `${hex16(cpu.pc)}  ${this.disasm(cpu.pc, 1)[0].text.padEnd(24)}${this.regsSummary()}  T=${cpu.tStates}`;
  }

  regsText(): string {
    return [this.statusRow(), ...this.registerRows(), `T-states: ${this.m.cpu.tStates}`].join('\n');
  }

  regsSummary(): string {
    const cpu = this.m.cpu;
    return `WP=${hex16(cpu.wp)} ST=${hex16(cpu.st)} R0=${hex16(this.reg(0))} R1=${hex16(this.reg(1))} ` +
      `R2=${hex16(this.reg(2))} R11=${hex16(this.reg(11))}`;
  }

  /** The return addresses that can be found without a stack: R11 of each
   *  workspace, and between them the PC each BLWP or interrupt saved in R14.
   *  An R11 that has been reused for something else shows up as nonsense. */
  returnStack(depth: number): number[] {
    const cpu = this.m.cpu;
    const out = [this.reg(11)];
    let wp = cpu.wp;
    for (let c = cpu.contextDepth; c > 0 && out.length < depth; c--) {
      out.push(this.reg(14, wp));
      wp = this.reg(13, wp) & 0xFFFE;
      out.push(this.reg(11, wp));
    }
    return out.slice(0, depth);
  }

  /** Synthetic return, for a trap on a routine's first instruction: B *R11
   *  after a BL, RTWP after a BLWP, XOP or interrupt. */
  returnFromCall(): void {
    const cpu = this.m.cpu;
    if (cpu.lastLinkage !== Linkage.Context) { cpu.pc = this.reg(11) & 0xFFFE; return; }
    const { wp } = cpu;
    cpu.st = this.reg(15, wp) & 0xFE0F;
    cpu.pc = this.reg(14, wp) & 0xFFFE;
    cpu.wp = this.reg(13, wp) & 0xFFFE;
    cpu.contextDepth--;
  }

  startTrace(mode?: string): void { this.m.startTrace(mode); }
  stopTrace(): string { return this.m.stopTrace(); }
  traceSession(): MachineTraceMode | null { return this.m.traceSession(); }
  ocr(mode?: string): string { return this.m.ocrScreenForMcp(mode); }

  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    return this.m.resolveMemoryRegion?.(value) ?? null;
  }

  screenExport(): Uint8Array | null { return this.m.screenExportBytes?.() ?? null; }
  ramExport(): { data: Uint8Array; filename: string } | null { return this.m.ramExportBytes?.() ?? null; }

  panels(): DebugPanelDescriptor[] { return []; }

  chips(): readonly ChipSection[] { return this.m.chips?.() ?? []; }
}
