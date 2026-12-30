/**
 * 8048 (MCS-48) debug family module.
 *
 * The family-formatted register surface, step-into/over/out reasoning,
 * disassembly text and clipboard block for every 8048 machine. Mirrors
 * `debug/m6809/service.ts`.
 *
 * The 8048 has separate program, internal and external memories. The machine's
 * `memory` lays them out in one 64K space for the memory tools, with program
 * memory at 0, so a pc is an address there. External data (MOVX) is the CPU's
 * port space here: that is where these machines keep their hardware.
 *
 * Imports only cores, the sibling disassembler, and the SPI *types*.
 */

import { Mcs48, Mcs48Count, PSW_AC, PSW_BS, PSW_CY, PSW_F0 } from '@/cores/mcs48.ts';
import { disasmOne, disassembleAroundPC, formatDisasmHtml, stripMarkers } from '@/debug/mcs48/disasm.ts';
import { hex8, hex16 } from '@/utils/hex.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import type {
  CpuPorts, DebugPanelDescriptor, DebugService, DisasmRow, Machine, MachineTraceMode,
  RegisterDesc, RegisterSnapshot,
} from '@/machines/machine.ts';

/** The structural surface an 8048 machine offers its debug service. */
export interface Mcs48DebugTarget extends Machine {
  cpu: Mcs48;
  startTrace(mode?: string): void;
  stopTrace(): string;
  traceSession(): MachineTraceMode | null;
  /** Execute one instruction inside the machine's frame loop (chips clocked),
   *  when it has one. */
  stepInstruction?(): void;
  chips?(): readonly ChipSection[];
  ocrScreenForMcp(mode?: string): string;
  resolveMemoryRegion?(value: string): { data: Uint8Array; baseAddr: number } | null;
  ramExportBytes?(): { data: Uint8Array; filename: string } | null;
}

/** Family accessor: the 8048 of a machine, or null for another family. */
export function mcs48Cpu(m: Machine): Mcs48 | null {
  return m.descriptor.cpuFamily === 'mcs48' ? (m as Mcs48DebugTarget).cpu : null;
}

/** C, AC, F0 and BS from the PSW, F1, the selected memory bank and, in an
 *  interrupt routine, I. */
export function mcs48Flags(cpu: Mcs48): string {
  const flag = (on: boolean, ch: string): string => (on ? ch : '-');
  return flag((cpu.psw & PSW_CY) !== 0, 'C') + flag((cpu.psw & PSW_AC) !== 0, 'A')
    + flag((cpu.psw & PSW_F0) !== 0, '0') + flag(cpu.f1, '1')
    + flag((cpu.psw & PSW_BS) !== 0, 'B') + flag(cpu.bank !== 0, 'M') + flag(cpu.inInterrupt, 'I');
}

const isCall = (op: number): boolean => (op & 0x1F) === 0x14;
const isReturn = (op: number): boolean => op === 0x83 || op === 0x93;

export class Mcs48DebugService implements DebugService {
  readonly cpuFamily = 'mcs48' as const;
  readonly ports: CpuPorts;

  constructor(private readonly m: Mcs48DebugTarget) {
    this.ports = {
      in: port => this.m.cpu.readExternal(port & 0xFF),
      out: (port, value) => this.m.cpu.writeExternal(port & 0xFF, value & 0xFF),
    };
  }

  get pc(): number { return this.m.cpu.pc; }
  get tStates(): number { return this.m.cpu.tStates; }

  /** The byte the CPU would fetch at `addr`, without side effects. */
  private program(addr: number): number {
    const mem = this.m.memory;
    return mem.peekByte?.(addr) ?? mem.readByte(addr);
  }

  regs(): RegisterSnapshot {
    const { cpu } = this.m;
    const r8 = (name: string, value: number): RegisterDesc => ({ name, width: 8, value, group: 'main' });
    const bank = Array.from({ length: 8 }, (_, i) => r8(`R${i}`, cpu.ram[cpu.regBase + i]));
    return {
      pc: cpu.pc,
      sp: cpu.sp,
      tStates: cpu.tStates,
      im: 0,
      iff1: cpu.intEnabled,
      halted: false,
      flags: [
        { name: 'C', set: (cpu.psw & PSW_CY) !== 0 },
        { name: 'AC', set: (cpu.psw & PSW_AC) !== 0 },
        { name: 'F0', set: (cpu.psw & PSW_F0) !== 0 },
        { name: 'F1', set: cpu.f1 },
        { name: 'BS', set: (cpu.psw & PSW_BS) !== 0 },
        { name: 'MB', set: cpu.bank !== 0 },
      ],
      regs: [
        r8('A', cpu.a), r8('PSW', cpu.psw | 0x08), r8('T', cpu.timer), ...bank,
        r8('P1', cpu.p1), r8('P2', cpu.p2), r8('SP', cpu.sp),
        { name: 'PC', width: 16, value: cpu.pc, group: 'main' },
      ],
    };
  }

  getReg(name: string): number | null {
    const { cpu } = this.m;
    const key = name.toUpperCase();
    if (/^R[0-7]$/.test(key)) return cpu.ram[cpu.regBase + Number(key[1])];
    switch (key) {
      case 'A': return cpu.a;
      case 'PSW': case 'F': return cpu.psw | 0x08;
      case 'T': return cpu.timer;
      case 'P1': return cpu.p1;
      case 'P2': return cpu.p2;
      case 'SP': return cpu.sp;
      case 'PC': return cpu.pc;
      default: return null;
    }
  }

  setReg(name: string, value: number): boolean {
    const { cpu } = this.m;
    const key = name.toUpperCase();
    const v = value & 0xFF;
    if (/^R[0-7]$/.test(key)) { cpu.ram[cpu.regBase + Number(key[1])] = v; return true; }
    switch (key) {
      case 'A': cpu.a = v; break;
      case 'PSW': case 'F': cpu.psw = v & 0xF7; break;
      case 'T': cpu.timer = v; break;
      case 'P1': cpu.p1 = v; cpu.writePort(1, v); break;
      case 'P2': cpu.p2 = v; cpu.writePort(2, v); break;
      case 'SP': cpu.sp = v; break;
      case 'PC': cpu.pc = value & 0xFFF; break;
      default: return false;
    }
    return true;
  }

  disasm(addr: number, lines: number): DisasmRow[] {
    const snap = this.m.memory.snapshot();
    const out: DisasmRow[] = [];
    let a = addr & 0xFFFF;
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
    const { pc } = this.m.cpu;
    return formatDisasmHtml(disassembleAroundPC(snap, pc, lines, 6), snap, pc, this.m.breakpoints);
  }

  private step1(): void {
    if (this.m.stepInstruction) this.m.stepInstruction();
    else this.m.cpu.step();
  }

  stepOne(): void { this.step1(); }
  stepInto(): void { this.step1(); }

  /** Step over CALL: run until control comes back to the next instruction with
   *  the stack where it was. */
  stepOver(): void {
    const { cpu } = this.m;
    if (cpu.interruptPending() || !isCall(this.program(cpu.pc))) { this.step1(); return; }
    const back = (cpu.pc & 0x800) | ((cpu.pc + 2) & 0x7FF);
    const { sp } = cpu;
    const limit = cpu.tStates + 5_000_000;
    this.step1();
    while (!(cpu.pc === back && cpu.sp === sp) && cpu.tStates < limit) this.step1();
  }

  /** Run until a RET or RETR takes the stack below where it is now. */
  stepOut(): void {
    const { cpu } = this.m;
    const { sp } = cpu;
    const limit = cpu.tStates + 10_000_000;
    while (cpu.tStates < limit) {
      const leaving = cpu.sp === sp && !cpu.interruptPending() && isReturn(this.program(cpu.pc));
      this.step1();
      if (leaving) return;
    }
  }

  private bankText(): string {
    const { cpu } = this.m;
    return Array.from({ length: 8 }, (_, i) => `R${i}=${hex8(cpu.ram[cpu.regBase + i])}`).join(' ');
  }

  cpuStateText(): string {
    const rows = this.disasm(this.m.cpu.pc, 16).map((r, i) =>
      `${i === 0 ? '>' : ' '} ${hex16(r.addr)}  ${r.bytes.padEnd(5)}  ${r.text}`);
    return [this.regsText(), '', 'Disassembly:', ...rows].join('\n');
  }

  stepLine(): string {
    const { cpu } = this.m;
    return `${hex16(cpu.pc)}  ${this.disasm(cpu.pc, 1)[0].text.padEnd(16)}${this.regsSummary()} T=${cpu.tStates}`;
  }

  regsText(): string {
    const { cpu } = this.m;
    const counting = cpu.counting === Mcs48Count.Timer ? 'timer'
      : cpu.counting === Mcs48Count.Counter ? 'counter' : 'stopped';
    return [
      `A ${hex8(cpu.a)}  PSW ${hex8(cpu.psw | 0x08)}  Flags: ${mcs48Flags(cpu)}  SP ${cpu.sp}  PC ${hex16(cpu.pc)}`,
      this.bankText(),
      `P1 ${hex8(cpu.p1)}  P2 ${hex8(cpu.p2)}  T ${hex8(cpu.timer)} (${counting})  ` +
        `INT ${cpu.intEnabled ? 'on' : 'off'}  TCNTI ${cpu.timerIntEnabled ? 'on' : 'off'}`,
      `T-states: ${cpu.tStates}`,
    ].join('\n');
  }

  regsSummary(): string {
    const { cpu } = this.m;
    return `A=${hex8(cpu.a)} ${this.bankText()} SP=${cpu.sp} ${mcs48Flags(cpu)}`;
  }

  /** The return addresses in the internal stack, innermost first. */
  returnStack(depth: number): number[] {
    const { ram, sp } = this.m.cpu;
    return Array.from({ length: Math.min(depth, 8) }, (_, i) => {
      const at = 8 + ((sp - 1 - i) & 7) * 2;
      return ((ram[at + 1] & 0x0F) << 8) | ram[at];
    });
  }

  /** Synthetic RET. */
  returnFromCall(): void {
    const { cpu } = this.m;
    cpu.pc = this.returnStack(1)[0];
    cpu.sp--;
  }

  startTrace(mode?: string): void { this.m.startTrace(mode); }
  stopTrace(): string { return this.m.stopTrace(); }
  traceSession(): MachineTraceMode | null { return this.m.traceSession(); }
  ocr(mode?: string): string { return this.m.ocrScreenForMcp(mode); }

  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    return this.m.resolveMemoryRegion?.(value) ?? null;
  }

  screenExport(): Uint8Array | null { return null; }
  ramExport(): { data: Uint8Array; filename: string } | null { return this.m.ramExportBytes?.() ?? null; }
  panels(): DebugPanelDescriptor[] { return []; }
  chips(): readonly ChipSection[] { return this.m.chips?.() ?? []; }
}
