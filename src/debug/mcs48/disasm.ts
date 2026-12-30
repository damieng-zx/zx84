/**
 * Intel 8048 (MCS-48) disassembler.
 *
 * Decodes the instruction set the `Mcs48` core executes, in Intel's syntax
 * with `$` hex: `MOV A,#$12`, `MOVX @R0,A`, `JNT1 $034`, `ANL P1,#$F7`.
 * Opcodes the manual leaves out read `DB $xx` (the core runs them as NOPs).
 *
 * JMP and CALL carry eleven address bits. Bit 11 comes from the SEL MB
 * flip-flop when the instruction runs, so the text gives it as the bank the
 * instruction itself is in, which is right unless a SEL MB came just before.
 *
 * Operand values carry the same \x01 (value) / \x02 (address) markers as the
 * other families' disassemblers, for the debugger pane's colouring.
 */

import { hex8 as h8, hex16 as h16 } from '@/utils/hex.ts';

export interface DisasmLine {
  addr: number;
  length: number;
  text: string;
  /** Control never falls through to the next address (JMP, JMPP, RET, RETR). */
  isTerminal: boolean;
}

function val(s: string): string { return `\x01${s}\x01`; }
function adr(s: string): string { return `\x02${s}\x02`; }
function h12(v: number): string { return h16(v).slice(1); }

/** What follows the opcode byte. */
type Operand = 'none' | 'imm' | 'page' | 'long';

function operandOf(op: number): Operand {
  const col = op & 0x0F;
  if (col === 0x4) return 'long';
  if (col === 0x2 && (op & 0x10) !== 0) return 'page';                        // JBb
  if (col === 0x6 && NAMES[op] !== undefined) return 'page';
  if (op >= 0xE8 && op <= 0xEF) return 'page';                                // DJNZ
  switch (op) {
    case 0x03: case 0x13: case 0x23: case 0x43: case 0x53: case 0xD3:
    case 0x88: case 0x89: case 0x8A: case 0x98: case 0x99: case 0x9A:
    case 0xB0: case 0xB1: return 'imm';
    default: return op >= 0xB8 && op <= 0xBF ? 'imm' : 'none';
  }
}

/** Mnemonics by opcode; an immediate or target goes where `*` is. */
const NAMES: Record<number, string> = {
  0x00: 'NOP', 0x02: 'OUTL BUS,A', 0x03: 'ADD A,#*', 0x05: 'EN I', 0x07: 'DEC A', 0x08: 'INS A,BUS',
  0x09: 'IN A,P1', 0x0A: 'IN A,P2', 0x13: 'ADDC A,#*', 0x15: 'DIS I', 0x16: 'JTF *', 0x17: 'INC A',
  0x23: 'MOV A,#*', 0x25: 'EN TCNTI', 0x26: 'JNT0 *', 0x27: 'CLR A', 0x35: 'DIS TCNTI', 0x36: 'JT0 *',
  0x37: 'CPL A', 0x39: 'OUTL P1,A', 0x3A: 'OUTL P2,A', 0x42: 'MOV A,T', 0x43: 'ORL A,#*',
  0x45: 'STRT CNT', 0x46: 'JNT1 *', 0x47: 'SWAP A', 0x53: 'ANL A,#*', 0x55: 'STRT T', 0x56: 'JT1 *',
  0x57: 'DA A', 0x62: 'MOV T,A', 0x65: 'STOP TCNT', 0x67: 'RRC A', 0x75: 'ENT0 CLK', 0x76: 'JF1 *',
  0x77: 'RR A', 0x83: 'RET', 0x85: 'CLR F0', 0x86: 'JNI *', 0x88: 'ORL BUS,#*', 0x89: 'ORL P1,#*',
  0x8A: 'ORL P2,#*', 0x93: 'RETR', 0x95: 'CPL F0', 0x96: 'JNZ *', 0x97: 'CLR C', 0x98: 'ANL BUS,#*',
  0x99: 'ANL P1,#*', 0x9A: 'ANL P2,#*', 0xA3: 'MOVP A,@A', 0xA5: 'CLR F1', 0xA7: 'CPL C',
  0xB3: 'JMPP @A', 0xB5: 'CPL F1', 0xB6: 'JF0 *', 0xC5: 'SEL RB0', 0xC6: 'JZ *', 0xC7: 'MOV A,PSW',
  0xD3: 'XRL A,#*', 0xD5: 'SEL RB1', 0xD7: 'MOV PSW,A', 0xE3: 'MOVP3 A,@A', 0xE5: 'SEL MB0',
  0xE6: 'JNC *', 0xE7: 'RL A', 0xF5: 'SEL MB1', 0xF6: 'JC *', 0xF7: 'RLC A',
};
// The regular columns: @R0/@R1, R0-R7, the expander ports, and the address
// bits or bit number held in the opcode's top three bits.
for (let r = 0; r < 2; r++) {
  const x = `@R${r}`;
  const row: Record<number, string> = {
    0x10: `INC ${x}`, 0x20: `XCH A,${x}`, 0x30: `XCHD A,${x}`, 0x40: `ORL A,${x}`, 0x50: `ANL A,${x}`,
    0x60: `ADD A,${x}`, 0x70: `ADDC A,${x}`, 0x80: `MOVX A,${x}`, 0x90: `MOVX ${x},A`, 0xA0: `MOV ${x},A`,
    0xB0: `MOV ${x},#*`, 0xD0: `XRL A,${x}`, 0xF0: `MOV A,${x}`,
  };
  for (const [op, name] of Object.entries(row)) NAMES[Number(op) + r] = name;
}
for (let r = 0; r < 8; r++) {
  const x = `R${r}`;
  const row: Record<number, string> = {
    0x18: `INC ${x}`, 0x28: `XCH A,${x}`, 0x48: `ORL A,${x}`, 0x58: `ANL A,${x}`, 0x68: `ADD A,${x}`,
    0x78: `ADDC A,${x}`, 0xA8: `MOV ${x},A`, 0xB8: `MOV ${x},#*`, 0xC8: `DEC ${x}`, 0xD8: `XRL A,${x}`,
    0xE8: `DJNZ ${x},*`, 0xF8: `MOV A,${x}`,
  };
  for (const [op, name] of Object.entries(row)) NAMES[Number(op) + r] = name;
  NAMES[0x04 | (r << 5)] = 'JMP *';
  NAMES[0x14 | (r << 5)] = 'CALL *';
  NAMES[0x12 | (r << 5)] = `JB${r} *`;
}
for (let p = 0; p < 4; p++) {
  NAMES[0x0C + p] = `MOVD A,P${p + 4}`;
  NAMES[0x3C + p] = `MOVD P${p + 4},A`;
  NAMES[0x8C + p] = `ORLD P${p + 4},A`;
  NAMES[0x9C + p] = `ANLD P${p + 4},A`;
}

/** Length in bytes of the instruction starting with `op`. */
export function opcodeLength(op: number): number { return operandOf(op) === 'none' ? 1 : 2; }

/** Decode the instruction at `addr`. */
export function disasmOne(mem: Uint8Array, addr: number): DisasmLine {
  addr &= 0xFFFF;
  const op = mem[addr];
  const name = NAMES[op];
  if (name === undefined) return { addr, length: 1, text: `DB ${val('$' + h8(op))}`, isTerminal: false };
  const operand = operandOf(op);
  const isTerminal = (op & 0x1F) === 0x04 || op === 0xB3 || op === 0x83 || op === 0x93;
  if (operand === 'none') return { addr, length: 1, text: name, isTerminal };
  const at = (addr + 1) & 0xFFFF;
  const b = mem[at];
  const text = operand === 'imm' ? val('$' + h8(b))
    : operand === 'page' ? adr('$' + h12((at & 0xF00) | b))
      : adr('$' + h12((at & 0x800) | ((op & 0xE0) << 3) | b));
  return { addr, length: 2, text: name.replace('*', text), isTerminal };
}

export function disassemble(mem: Uint8Array, startAddr: number, maxLines = 24): DisasmLine[] {
  const out: DisasmLine[] = [];
  let a = startAddr & 0xFFFF;
  for (let i = 0; i < maxLines; i++) {
    const dl = disasmOne(mem, a);
    out.push(dl);
    a = (a + dl.length) & 0xFFFF;
  }
  return out;
}

/** Disassembly with `pc` about `before` lines down. */
export function disassembleAroundPC(
  mem: Uint8Array, pc: number, totalLines = 24, before = 6,
): DisasmLine[] {
  // Prefer the furthest-back start that syncs to pc, so more context shows.
  for (let offset = Math.min(pc, before * 2); offset >= 1; offset--) {
    const lines = disassemble(mem, pc - offset, totalLines + before + 4);
    const idx = lines.findIndex(l => l.addr === pc);
    if (idx >= 0 && idx <= before) {
      const startIdx = idx - Math.min(idx, Math.max(0, totalLines - 1));
      return lines.slice(startIdx, startIdx + totalLines);
    }
  }
  return disassemble(mem, pc, totalLines);
}

function colorize(text: string): string {
  return text
    .replace(/\x01([^\x01]*)\x01/g, '<span class="d-val">$1</span>')
    .replace(/\x02([^\x02]*)\x02/g, '<span class="d-adr">$1</span>');
}

export function stripMarkers(text: string): string {
  return text.replace(/[\x01\x02]/g, '');
}

export function formatDisasmHtml(
  lines: DisasmLine[], mem: Uint8Array, pc: number, breakpoints?: Set<number>,
): string {
  return lines.map(l => {
    const cls = 'd-line' + (l.addr === pc ? ' d-cur' : '') + (breakpoints?.has(l.addr) ? ' d-bp' : '');
    const bytes: string[] = [];
    for (let i = 0; i < l.length; i++) bytes.push(h8(mem[(l.addr + i) & 0xFFFF]));
    return `<div class="${cls}" data-addr="${l.addr}"><span class="d-off">${h16(l.addr)}</span> <span class="d-hex">${bytes.join(' ').padEnd(5)}</span> ${colorize(l.text)}</div>`;
  }).join('');
}
