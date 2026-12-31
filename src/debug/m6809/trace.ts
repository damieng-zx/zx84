/**
 * 6809 execution trace — the trace engine every 6809 machine drives.
 *
 * Modes:
 *  - 'full': one line per instruction — address, disassembly, the registers
 *    and cycle count as it starts, and the operand context (effective address
 *    and what is there, the value a store writes, whether a branch is taken,
 *    where an indexed or indirect jump goes). A step that enters an interrupt
 *    gets an `<NMI>`, `<FIRQ>` or `<IRQ>` line. Wait cycles in SYNC, CWAI and
 *    halt-and-catch-fire print nothing. A loop going round without changing a
 *    register folds into one "loops back to" line.
 *  - 'portio': the 6809 has no port space, so this tallies the CPU's reads and
 *    writes inside the machine's I/O window by address, with the instructions
 *    that made them and the values seen.
 *
 * The tally taps the CPU's `read`/`write` callbacks for the length of a portio
 * trace only.
 *
 * Debug substrate: imports cores, the sibling disassembler, utils and SPI
 * types only.
 */

import { CC_C, CC_F, CC_N, CC_V, CC_Z, M6809State, type MC6809 } from '@/cores/mc6809.ts';
import { disasmOne, opcodeInfo, stripMarkers, type M6809Mode } from '@/debug/m6809/disasm.ts';
import { MemoryMappedTrace, type MemoryTraceHost } from '@/debug/memory-mapped-trace.ts';
import { hex8, hex16 } from '@/utils/hex.ts';

export type { IoWindow, MemoryTraceOptions as M6809TraceOptions } from '@/debug/memory-mapped-trace.ts';
export type M6809TraceHost = MemoryTraceHost<MC6809>;

/** Mnemonics whose memory operand is 16 bits wide. */
const WIDE = new Set([
  'LDD', 'LDX', 'LDY', 'LDU', 'LDS', 'STD', 'STX', 'STY', 'STU', 'STS',
  'SUBD', 'ADDD', 'CMPD', 'CMPX', 'CMPY', 'CMPU', 'CMPS', 'XADDD', 'XADDU',
]);

/** Stores: the register value written. */
const STORES: Readonly<Record<string, (c: MC6809) => number>> = {
  STA: c => c.a, STB: c => c.b, STD: c => c.d,
  STX: c => c.x, STY: c => c.y, STU: c => c.u, STS: c => c.s,
};

/** Instructions that use the effective address itself rather than the
 *  memory there: the trace shows where they go (`→addr`). */
const ADDRESS_ONLY = new Set(['JMP', 'JSR', 'LEAX', 'LEAY', 'LEAS', 'LEAU']);

export class M6809Trace extends MemoryMappedTrace<MC6809> {
  /** A big-endian word, or -1 if either byte cannot be read. */
  private peek16(addr: number): number {
    const hi = this.peek(addr);
    const lo = this.peek(addr + 1);
    return hi < 0 || lo < 0 ? -1 : (hi << 8) | lo;
  }

  protected captureFull(pc: number): void {
    const cpu = this.host.cpu;
    if (cpu.interruptPending()) {
      this.flushLoop();
      const kind = cpu.nmiPending ? '<NMI>'
        : cpu.firqLine && (cpu.cc & CC_F) === 0 ? '<FIRQ>' : '<IRQ>';
      this.push(this.line(pc, kind, ''));
      return;
    }
    // A wait or HALT cycle: no instruction runs.
    if (cpu.halted || cpu.state !== M6809State.Run) return;
    let hash = cpu.a;
    hash = Math.imul(hash, 31) + cpu.b | 0;
    hash = Math.imul(hash, 31) + cpu.x | 0;
    hash = Math.imul(hash, 31) + cpu.y | 0;
    hash = Math.imul(hash, 31) + cpu.u | 0;
    hash = Math.imul(hash, 31) + cpu.s | 0;
    hash = Math.imul(hash, 31) + cpu.dp | 0;
    hash = Math.imul(hash, 31) + cpu.cc | 0;
    if (this.fold(pc, hash)) return;
    // Copy the instruction's bytes (at most five plus a prefix run) into a
    // scratch image so the disassembler never reads I/O.
    const buf = this.scratch;
    for (let i = 0; i < 8; i++) {
      const v = this.peek(pc + i);
      buf[(pc + i) & 0xFFFF] = v < 0 ? 0 : v;
    }
    const dl = disasmOne(buf, pc);
    let p = pc, page = 0;
    while ((buf[p] === 0x10 || buf[p] === 0x11) && p - pc < 4) { if (!page) page = buf[p]; p = (p + 1) & 0xFFFF; }
    const [mnem, mode] = opcodeInfo(buf[p], page);
    const ctx = this.operandContext(mnem, mode, buf, (p + 1) & 0xFFFF, (pc + dl.length) & 0xFFFF);
    this.push(this.line(pc, stripMarkers(dl.text), ctx));
  }

  private line(pc: number, text: string, ctx: string): string {
    const c = this.host.cpu;
    const line = `${hex16(pc)}  ${text.padEnd(18)} A=${hex8(c.a)} B=${hex8(c.b)} X=${hex16(c.x)} ` +
      `Y=${hex16(c.y)} U=${hex16(c.u)} S=${hex16(c.s)} DP=${hex8(c.dp)} CC=${hex8(c.cc)} T=${c.tStates}`;
    return ctx ? `${line}  ${ctx}` : line;
  }

  /** The effective address of an indexed operand at `o` (its post-byte), read
   *  before the instruction runs, or -1 where it depends on an unreadable
   *  pointer. Auto-increment shows the address used, not the register after. */
  private indexedEa(buf: Uint8Array, o: number, next: number): number {
    const cpu = this.host.cpu;
    const post = buf[o];
    const reg = [cpu.x, cpu.y, cpu.u, cpu.s][(post >> 5) & 3];
    if ((post & 0x80) === 0) {
      const off = (post & 0x10) ? (post & 0x1F) - 0x20 : post & 0x1F;
      return (reg + off) & 0xFFFF;
    }
    const b1 = buf[(o + 1) & 0xFFFF];
    const w = (b1 << 8) | buf[(o + 2) & 0xFFFF];
    const s8 = (v: number): number => (v ^ 0x80) - 0x80;
    let ea: number;
    switch (post & 0x0F) {
      case 0x2: ea = reg - 1; break;
      case 0x3: ea = reg - 2; break;
      case 0x5: ea = reg + s8(cpu.b); break;
      case 0x6: ea = reg + s8(cpu.a); break;
      case 0x8: ea = reg + s8(b1); break;
      case 0x9: ea = reg + w; break;
      case 0xB: ea = reg + cpu.d; break;
      case 0xC: ea = next + s8(b1); break;
      case 0xD: ea = next + w; break;
      case 0xF: ea = w; break;
      default: ea = reg; break; // ,R ,R+ ,R++ and the undefined forms run as ,R
    }
    ea &= 0xFFFF;
    return (post & 0x10) ? this.peek16(ea) : ea;
  }

  /** What the instruction is about to touch. `o` is its first operand byte
   *  and `next` the address after it. */
  private operandContext(mnem: string, mode: M6809Mode, buf: Uint8Array, o: number, next: number): string {
    const cpu = this.host.cpu;
    let ea: number;
    switch (mode) {
      case 'rel8': case 'rel16':
        // Calls and the unconditional branches (BRA always, BRN never) say nothing.
        if (/^L?B(?:SR|RA|RN)$/.test(mnem)) return '';
        return branchTaken(mnem, cpu.cc) ? 'taken' : '--';
      case 'dir': ea = (cpu.dp << 8) | buf[o]; break;
      case 'ext': ea = (buf[o] << 8) | buf[(o + 1) & 0xFFFF]; break;
      case 'idx': ea = this.indexedEa(buf, o, next); break;
      default: return '';
    }
    if (ea < 0) return '(?)';
    if (ADDRESS_ONLY.has(mnem)) return mode === 'ext' ? '' : `→${hex16(ea)}`;
    const wide = WIDE.has(mnem);
    const store = STORES[mnem];
    if (store) return `${wide ? hex16(store(cpu)) : hex8(store(cpu))}→(${hex16(ea)})`;
    const v = wide ? this.peek16(ea) : this.peek(ea);
    if (v < 0) return `(${hex16(ea)})`;
    return `(${hex16(ea)})=${wide ? hex16(v) : hex8(v)}`;
  }
}

/** Whether a branch (short or long) is taken with condition codes `cc`. */
export function branchTaken(mnem: string, cc: number): boolean {
  const n = (cc & CC_N) !== 0, v = (cc & CC_V) !== 0, z = (cc & CC_Z) !== 0, c = (cc & CC_C) !== 0;
  switch (mnem.startsWith('LB') ? mnem.slice(1) : mnem) {
    case 'BRA': return true;
    case 'BRN': return false;
    case 'BHI': return !c && !z;
    case 'BLS': return c || z;
    case 'BCC': return !c;
    case 'BCS': return c;
    case 'BNE': return !z;
    case 'BEQ': return z;
    case 'BVC': return !v;
    case 'BVS': return v;
    case 'BPL': return !n;
    case 'BMI': return n;
    case 'BGE': return n === v;
    case 'BLT': return n !== v;
    case 'BGT': return !z && n === v;
    case 'BLE': return z || n !== v;
    default: return true;
  }
}
