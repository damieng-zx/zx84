/**
 * TMS9900 disassembler, in TI's assembler syntax: `>` marks hexadecimal,
 * `*R1+` is indirect with auto-increment, `@>8300(R2)` is indexed, and a word
 * move is `MOV source,destination`.
 *
 * Instructions are one to three words. Operand words follow the opcode, the
 * source's first. Operand values carry the same \x01 (value) / \x02 (address)
 * markers as the other families' disassemblers, for the debugger pane.
 */

import { hex8 as h8, hex16 as h16 } from '@/utils/hex.ts';

export interface DisasmLine {
  addr: number;
  /** Bytes the instruction occupies: 2, 4 or 6. */
  length: number;
  text: string;
  /** Control never falls through to the next address (B, JMP, RTWP). */
  isTerminal: boolean;
}

function val(v: number): string { return `\x01>${h16(v & 0xFFFF)}\x01`; }
function adr(v: number): string { return `\x02>${h16(v & 0xFFFF)}\x02`; }

const DUAL = ['SZC', 'SZCB', 'S', 'SB', 'C', 'CB', 'A', 'AB', 'MOV', 'MOVB', 'SOC', 'SOCB'];
const REGISTER = ['COC', 'CZC', 'XOR', 'XOP', 'LDCR', 'STCR', 'MPY', 'DIV'];
const JUMP = [
  'JMP', 'JLT', 'JLE', 'JEQ', 'JHE', 'JGT', 'JNE', 'JNC', 'JOC', 'JNO', 'JL', 'JH', 'JOP',
  'SBO', 'SBZ', 'TB',
];
const SHIFT = ['SRA', 'SRL', 'SLA', 'SRC'];
const SINGLE = [
  'BLWP', 'B', 'X', 'CLR', 'NEG', 'INV', 'INC', 'INCT', 'DEC', 'DECT', 'BL', 'SWPB', 'SETO', 'ABS',
];
const IMMEDIATE = [
  'LI', 'AI', 'ANDI', 'ORI', 'CI', 'STWP', 'STST', 'LWPI', 'LIMI', '',
  'IDLE', 'RSET', 'RTWP', 'CKON', 'CKOF', 'LREX',
];

/** Mnemonic of an opcode, or '' for an undefined one. */
export function mnemonic(op: number): string {
  if (op >= 0x4000) return DUAL[(op >> 12) - 4];
  if (op >= 0x2000) return REGISTER[(op >> 10) & 7];
  if (op >= 0x1000) return op === 0x1000 ? 'NOP' : JUMP[(op >> 8) & 15];
  if (op >= 0x0C00) return '';
  if (op >= 0x0800) return SHIFT[(op >> 8) & 3];
  if (op >= 0x0400) return SINGLE[(op >> 6) & 15] ?? '';
  if (op >= 0x0200) return IMMEDIATE[(op >> 5) & 15];
  return '';
}

/** Decode the instruction at `addr` (its low bit is ignored, as on the chip). */
export function disasmOne(mem: Uint8Array, addr: number): DisasmLine {
  addr &= 0xFFFE;
  let next = addr;
  const word = (): number => {
    const v = (mem[next] << 8) | mem[(next + 1) & 0xFFFF];
    next = (next + 2) & 0xFFFF;
    return v;
  };
  const general = (field: number): string => {
    const r = field & 15;
    switch ((field >> 4) & 3) {
      case 0: return `R${r}`;
      case 1: return `*R${r}`;
      case 2: return `@${adr(word())}${r === 0 ? '' : `(R${r})`}`;
      default: return `*R${r}+`;
    }
  };

  const op = word();
  const name = mnemonic(op);
  let operands = '';
  let isTerminal = false;
  if (name === '') return { addr, length: 2, text: `DATA ${val(op)}`, isTerminal: false };

  if (op >= 0x4000) {
    const s = general(op & 0x3F);
    operands = `${s},${general((op >> 6) & 0x3F)}`;
  } else if (op >= 0x2000) {
    const kind = (op >> 10) & 7;
    const n = (op >> 6) & 15;
    const s = general(op & 0x3F);
    // XOP takes a number, LDCR and STCR a bit count (0 means 16).
    operands = `${s},${kind === 3 ? n : kind === 4 || kind === 5 ? n || 16 : `R${n}`}`;
  } else if (op >= 0x1000) {
    const disp = ((op & 0xFF) ^ 0x80) - 0x80;
    if (op >= 0x1D00) operands = String(disp);
    else if (op !== 0x1000) operands = adr(next + disp * 2);
    isTerminal = op < 0x1100 && op !== 0x1000;
  } else if (op >= 0x0800) {
    operands = `R${op & 15},${(op >> 4) & 15 || 'R0'}`;
  } else if (op >= 0x0400) {
    operands = general(op & 0x3F);
    isTerminal = name === 'B';
  } else {
    const kind = (op >> 5) & 15;
    if (kind <= 4) operands = `R${op & 15},${val(word())}`;
    else if (kind <= 6) operands = `R${op & 15}`;
    else if (kind <= 8) operands = val(word());
    isTerminal = name === 'RTWP';
  }
  const length = (next - addr) & 0xFFFF;
  return { addr, length, text: operands ? `${name} ${operands}` : name, isTerminal };
}

export function disassemble(mem: Uint8Array, startAddr: number, maxLines = 24): DisasmLine[] {
  const out: DisasmLine[] = [];
  let a = startAddr & 0xFFFE;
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
  for (let offset = before * 6; offset >= 2; offset -= 2) {
    const lines = disassemble(mem, (pc - offset) & 0xFFFF, totalLines + before + 4);
    const idx = lines.findIndex(l => l.addr === pc);
    if (idx >= 0 && idx <= before) return lines.slice(0, totalLines);
  }
  return disassemble(mem, pc, totalLines);
}

function colorize(text: string): string {
  return text
    .replace(/>/g, '&gt;')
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
    return `<div class="${cls}" data-addr="${l.addr}"><span class="d-off">${h16(l.addr)}</span> <span class="d-hex">${bytes.join(' ').padEnd(17)}</span> ${colorize(l.text)}</div>`;
  }).join('');
}
