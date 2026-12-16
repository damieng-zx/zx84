/**
 * 6809 debug family module.
 *
 * The family-formatted register surface, step-into/over/out reasoning,
 * disassembly text and clipboard block for every 6809 machine. Mirrors
 * `debug/m6502/service.ts`; a 6809 machine wires `M6809DebugService` with its
 * concrete CPU and memory. Imports only cores, the sibling disassembler, and
 * the SPI *types* from machine.ts.
 */

import {
  MC6809, M6809State, CC_C, CC_E, CC_F, CC_H, CC_I, CC_N, CC_V, CC_Z,
} from '@/cores/mc6809.ts';
import { disasmOne, disassembleAroundPC, formatDisasmHtml, stripMarkers } from '@/debug/m6809/disasm.ts';
import { hex8, hex16 } from '@/utils/hex.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import type {
  CpuPorts, DebugPanelDescriptor, DebugService, DisasmRow, Machine, MachineTraceMode,
  RegisterDesc, RegisterSnapshot,
} from '@/machines/machine.ts';

/** The structural surface a 6809 machine offers its debug service. */
export interface M6809DebugTarget extends Machine {
  cpu: MC6809;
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

/** Family accessor: the 6809 CPU of a machine, or null for another family. */
export function m6809Cpu(m: Machine): MC6809 | null {
  return m.descriptor.cpuFamily === 'm6809' ? (m as M6809DebugTarget).cpu : null;
}

/** Condition-code bits, most significant first, with their letters. */
const CC_BITS: readonly (readonly [number, string])[] = [
  [CC_E, 'E'], [CC_F, 'F'], [CC_H, 'H'], [CC_I, 'I'],
  [CC_N, 'N'], [CC_Z, 'Z'], [CC_V, 'V'], [CC_C, 'C'],
];

export function ccString(cc: number): string {
  return CC_BITS.map(([bit, ch]) => (cc & bit) ? ch : '-').join('');
}

/** Opcodes that call a subroutine (page 1; a prefix leaves them as they are). */
function isCall(op: number): boolean {
  return op === 0x8D || op === 0x17 || op === 0x9D || op === 0xAD || op === 0xBD;
}

export class M6809DebugService implements DebugService {
  readonly cpuFamily = 'm6809' as const;

  /** The 6809 has no I/O-port space — hardware is memory-mapped. */
  readonly ports: CpuPorts | null = null;

  constructor(private readonly m: M6809DebugTarget) {}

  get pc(): number { return this.m.cpu.pc; }
  get tStates(): number { return this.m.cpu.tStates; }

  regs(): RegisterSnapshot {
    const cpu = this.m.cpu;
    const r8 = (name: string, value: number): RegisterDesc => ({ name, width: 8, value, group: 'main' });
    const r16 = (name: string, value: number): RegisterDesc => ({ name, width: 16, value, group: 'main' });
    return {
      pc: cpu.pc,
      sp: cpu.s,
      tStates: cpu.tStates,
      im: 0,
      // "EI" when IRQ is unmasked.
      iff1: (cpu.cc & CC_I) === 0,
      // Held by HALT, waiting in SYNC or CWAI, or stuck in halt-and-catch-fire.
      halted: cpu.halted || cpu.state !== M6809State.Run,
      flags: CC_BITS.map(([bit, name]) => ({ name, set: (cpu.cc & bit) !== 0 })),
      regs: [
        r8('A', cpu.a), r8('B', cpu.b), r16('D', cpu.d), r8('DP', cpu.dp),
        r16('X', cpu.x), r16('Y', cpu.y), r16('U', cpu.u), r8('CC', cpu.cc),
        r16('S', cpu.s), r16('PC', cpu.pc),
      ],
    };
  }

  getReg(name: string): number | null {
    const cpu = this.m.cpu;
    switch (name.toUpperCase()) {
      case 'A': return cpu.a;
      case 'B': return cpu.b;
      case 'D': return cpu.d;
      case 'X': return cpu.x;
      case 'Y': return cpu.y;
      case 'U': return cpu.u;
      case 'S': case 'SP': return cpu.s;
      case 'PC': return cpu.pc;
      case 'DP': return cpu.dp;
      case 'CC': case 'F': return cpu.cc;
      default: return null;
    }
  }

  /** Writing S here does not arm NMI: only the CPU loading S does. */
  setReg(name: string, value: number): boolean {
    const cpu = this.m.cpu;
    switch (name.toUpperCase()) {
      case 'A': cpu.a = value & 0xFF; break;
      case 'B': cpu.b = value & 0xFF; break;
      case 'D': cpu.d = value & 0xFFFF; break;
      case 'X': cpu.x = value & 0xFFFF; break;
      case 'Y': cpu.y = value & 0xFFFF; break;
      case 'U': cpu.u = value & 0xFFFF; break;
      case 'S': case 'SP': cpu.s = value & 0xFFFF; break;
      case 'PC': cpu.pc = value & 0xFFFF; break;
      case 'DP': cpu.dp = value & 0xFF; break;
      case 'CC': case 'F': cpu.cc = value & 0xFF; break;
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

  /** Step over BSR/LBSR/JSR: run until control comes back to the next
   *  instruction with the stack where it was. */
  stepOver(): void {
    const cpu = this.m.cpu;
    const mem = this.m.memory;
    let p = cpu.pc;
    while (mem.readByte(p) === 0x10 || mem.readByte(p) === 0x11) p = (p + 1) & 0xFFFF;
    if (cpu.halted || cpu.state !== M6809State.Run || !isCall(mem.readByte(p))) { this.step1(); return; }
    const snap = new Uint8Array(0x10000);
    for (let i = 0; i < 8; i++) snap[(cpu.pc + i) & 0xFFFF] = mem.readByte(cpu.pc + i);
    const back = (cpu.pc + disasmOne(snap, cpu.pc).length) & 0xFFFF;
    const targetS = cpu.s;
    const limit = cpu.tStates + 10_000_000;
    this.step1();
    while (!(cpu.pc === back && cpu.s === targetS) && cpu.tStates < limit) this.step1();
  }

  /** Run until a return (RTS, RTI, or a PULS/PULU that pulls PC) leaves the
   *  stack above where it is now. */
  stepOut(): void {
    const cpu = this.m.cpu;
    const mem = this.m.memory;
    const startS = cpu.s;
    const limit = cpu.tStates + 20_000_000;
    while (cpu.tStates < limit) {
      const op = mem.readByte(cpu.pc);
      const ret = !cpu.halted && cpu.state === M6809State.Run && !cpu.interruptPending() && (
        op === 0x39 || op === 0x3B
        || ((op === 0x35 || op === 0x37) && (mem.readByte((cpu.pc + 1) & 0xFFFF) & 0x80) !== 0));
      this.step1();
      if (ret && cpu.s > startS) return;
    }
  }

  cpuStateText(): string {
    const cpu = this.m.cpu;
    const lines = [
      `A   ${hex8(cpu.a)}   B   ${hex8(cpu.b)}   D   ${hex16(cpu.d)}   DP  ${hex8(cpu.dp)}`,
      `X   ${hex16(cpu.x)} Y   ${hex16(cpu.y)} U   ${hex16(cpu.u)} S   ${hex16(cpu.s)}`,
      `PC  ${hex16(cpu.pc)} CC  ${hex8(cpu.cc)}  ${ccString(cpu.cc)}`,
      `T-states: ${cpu.tStates}`,
      '',
      'Disassembly:',
    ];
    const snap = this.m.memory.snapshot();
    let addr = cpu.pc;
    for (let i = 0; i < 16; i++) {
      const dl = disasmOne(snap, addr);
      const bytesStr = Array.from({ length: dl.length }, (_, j) => hex8(snap[(addr + j) & 0xFFFF]))
        .join(' ')
        .padEnd(14, ' ');
      lines.push(`${dl.addr === cpu.pc ? '>' : ' '} ${hex16(addr)}  ${bytesStr}  ${stripMarkers(dl.text)}`);
      addr = (addr + dl.length) & 0xFFFF;
    }
    return lines.join('\n');
  }

  stepLine(): string {
    const cpu = this.m.cpu;
    const mnem = this.disasm(cpu.pc, 1)[0].text.padEnd(20);
    return `${hex16(cpu.pc)}  ${mnem}${this.regsSummary()} DP=${hex8(cpu.dp)}  T=${cpu.tStates}`;
  }

  regsText(): string {
    const cpu = this.m.cpu;
    return [
      `A  ${hex8(cpu.a)}  B  ${hex8(cpu.b)}  D  ${hex16(cpu.d)}  DP ${hex8(cpu.dp)}  CC ${hex8(cpu.cc)}  Flags: ${ccString(cpu.cc)}`,
      `X  ${hex16(cpu.x)}  Y  ${hex16(cpu.y)}  U  ${hex16(cpu.u)}  S  ${hex16(cpu.s)}  PC ${hex16(cpu.pc)}`,
      `T-states: ${cpu.tStates}`,
    ].join('\n');
  }

  regsSummary(): string {
    const cpu = this.m.cpu;
    return `A=${hex8(cpu.a)} B=${hex8(cpu.b)} X=${hex16(cpu.x)} Y=${hex16(cpu.y)} ` +
      `U=${hex16(cpu.u)} S=${hex16(cpu.s)} CC=${hex8(cpu.cc)}`;
  }

  /** Big-endian words from S upward — the RTS chain, innermost first (JSR
   *  pushes the low byte first, so the high byte sits at S). */
  returnStack(depth: number): number[] {
    const mem = this.m.memory;
    const s = this.m.cpu.s;
    const out: number[] = [];
    for (let i = 0; i < depth; i++) {
      const a = (s + i * 2) & 0xFFFF;
      out.push((mem.readByte(a) << 8) | mem.readByte((a + 1) & 0xFFFF));
    }
    return out;
  }

  /** Synthetic RTS: pull PC from S. */
  returnFromCall(): void {
    const cpu = this.m.cpu;
    const mem = this.m.memory;
    cpu.pc = (mem.readByte(cpu.s) << 8) | mem.readByte((cpu.s + 1) & 0xFFFF);
    cpu.s = (cpu.s + 2) & 0xFFFF;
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
