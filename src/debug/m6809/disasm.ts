/**
 * Motorola 6809 disassembler.
 *
 * Decodes the instruction set the `MC6809` core executes, in Motorola
 * syntax: `LDA #$12`, `LDA <$12` (direct page), `LDA $1234`, `LDA $10,X`,
 * `LDA [,Y++]`, `BRA $E04C`, `PSHS A,B,X`, `TFR D,X`.
 *
 * Undocumented opcodes are named after the behaviour the core gives them
 * (hoglet67's names where he has one): XNC, XDEC, XCLRA/XCLRB, XANDCC, XRES,
 * XSWI2, XFIRQ, XADDD, XADDU, X18, HCF and the store-immediate forms
 * (XSTA #, XSTX #, …). Pure aliases ($01 NEG, $05 LSR, $1B NOP) read as the
 * instruction they alias. A run of $10/$11 prefixes decodes as the core does:
 * the first one picks the page and the rest are part of the instruction.
 *
 * Operand values carry the same \x01 (value) / \x02 (address) markers as the
 * other families' disassemblers, for the debugger pane's colouring.
 */

import { hex8 as h8, hex16 as h16 } from '@/utils/hex.ts';

export interface DisasmLine {
  addr: number;
  /** Bytes the instruction occupies, prefixes included. */
  length: number;
  text: string;
  /** Control never falls through to the next address (JMP, BRA, RTS, …). */
  isTerminal: boolean;
}

/** Addressing forms. `stkS`/`stkU` are PSHS/PULS and PSHU/PULU register
 *  lists (bit 6 names the *other* stack pointer). */
export type M6809Mode =
  | 'inh' | 'imm8' | 'imm16' | 'dir' | 'idx' | 'ext' | 'rel8' | 'rel16'
  | 'stkS' | 'stkU' | 'tfr' | 'hcf';

type Op = readonly [string, M6809Mode];

function val(s: string): string { return `\x01${s}\x01`; }
function adr(s: string): string { return `\x02${s}\x02`; }

const RMW = ['NEG', 'NEG', 'XNC', 'COM', 'LSR', 'LSR', 'ROR', 'ASR', 'ASL', 'ROL', 'DEC', 'XDEC', 'INC', 'TST', 'JMP', 'CLR'];
const BRANCH = ['BRA', 'BRN', 'BHI', 'BLS', 'BCC', 'BCS', 'BNE', 'BEQ', 'BVC', 'BVS', 'BPL', 'BMI', 'BGE', 'BLT', 'BGT', 'BLE'];
/** The 8-bit accumulator columns, by low nibble (16-bit columns are null). */
const ALU8 = ['SUB', 'CMP', 'SBC', null, 'AND', 'BIT', 'LD', 'ST', 'EOR', 'ADC', 'OR', 'ADD', null, null, null, null];
const MODES: readonly M6809Mode[] = ['imm8', 'dir', 'idx', 'ext'];

const MISC: Readonly<Record<number, Op>> = {
  0x12: ['NOP', 'inh'], 0x13: ['SYNC', 'inh'], 0x14: ['HCF', 'hcf'], 0x15: ['HCF', 'hcf'],
  0x16: ['LBRA', 'rel16'], 0x17: ['LBSR', 'rel16'], 0x18: ['X18', 'inh'], 0x19: ['DAA', 'inh'],
  0x1A: ['ORCC', 'imm8'], 0x1B: ['NOP', 'inh'], 0x1C: ['ANDCC', 'imm8'], 0x1D: ['SEX', 'inh'],
  0x1E: ['EXG', 'tfr'], 0x1F: ['TFR', 'tfr'],
  0x30: ['LEAX', 'idx'], 0x31: ['LEAY', 'idx'], 0x32: ['LEAS', 'idx'], 0x33: ['LEAU', 'idx'],
  0x34: ['PSHS', 'stkS'], 0x35: ['PULS', 'stkS'], 0x36: ['PSHU', 'stkU'], 0x37: ['PULU', 'stkU'],
  0x38: ['XANDCC', 'imm8'], 0x39: ['RTS', 'inh'], 0x3A: ['ABX', 'inh'], 0x3B: ['RTI', 'inh'],
  0x3C: ['CWAI', 'imm8'], 0x3D: ['MUL', 'inh'], 0x3E: ['XRES', 'inh'], 0x3F: ['SWI', 'inh'],
};

/** The 16-bit column mnemonics, per page: [A side, B side] for columns 3, C,
 *  E and F (D is BSR/JSR on the A side and STD on the B side). */
const COL16: Readonly<Record<number, Readonly<Record<number, readonly [string, string]>>>> = {
  0x00: { 0x3: ['SUBD', 'ADDD'], 0xC: ['CMPX', 'LDD'], 0xE: ['LDX', 'LDU'], 0xF: ['STX', 'STU'] },
  0x10: { 0x3: ['CMPD', 'XADDD'], 0xC: ['CMPY', 'LDD'], 0xE: ['LDY', 'LDS'], 0xF: ['STY', 'STS'] },
  0x11: { 0x3: ['CMPU', 'XADDU'], 0xC: ['CMPS', 'LDD'], 0xE: ['LDX', 'LDU'], 0xF: ['STX', 'STU'] },
};

/** Mnemonic and addressing form of `op` on `page` (0, $10 or $11). Exported
 *  for the trace, which needs the form to work out the operand's address. */
export function opcodeInfo(op: number, page = 0): Op {
  op &= 0xFF;
  if (page === 0x10 && op >= 0x20 && op <= 0x2F) return ['L' + BRANCH[op & 0x0F], 'rel16'];
  if (page !== 0 && op === 0x3F) return [page === 0x10 ? 'SWI2' : 'SWI3', 'inh'];
  if (page !== 0 && op === 0x3E) return [page === 0x10 ? 'XSWI2' : 'XFIRQ', 'inh'];

  if (op < 0x10) return [RMW[op], 'dir'];
  if (op < 0x20) return MISC[op] ?? ['???', 'inh'];
  if (op < 0x30) return [BRANCH[op & 0x0F], 'rel8'];
  if (op < 0x40) return MISC[op];
  if (op < 0x60) {
    const k = op & 0x0F;
    const r = op < 0x50 ? 'A' : 'B';
    if (k === 0x0E) return ['XCLR' + r, 'inh'];
    return [RMW[k] + r, 'inh'];
  }
  if (op < 0x80) return [RMW[op & 0x0F], op < 0x70 ? 'idx' : 'ext'];

  const bSide = (op & 0x40) !== 0;
  const col = op & 0x0F;
  const mode = MODES[(op >> 4) & 3];
  const imm = mode === 'imm8';
  if (col === 0xD) {
    if (!bSide) return imm ? ['BSR', 'rel8'] : ['JSR', mode];
    return imm ? ['HCF', 'hcf'] : ['STD', mode];
  }
  const wide = COL16[page][col];
  if (wide) {
    const m = wide[bSide ? 1 : 0];
    if (col === 0xF && imm) return ['X' + m, 'imm16'];
    return [m, imm ? 'imm16' : mode];
  }
  const m = ALU8[col]! + (bSide ? 'B' : 'A');
  return [col === 0x7 && imm ? 'X' + m : m, mode];
}

const IDX_REG = ['X', 'Y', 'U', 'S'];
const TFR_REG = ['D', 'X', 'Y', 'U', 'S', 'PC', '?', '?', 'A', 'B', 'CC', 'DP', '?', '?', '?', '?'];

function signedHex8(v: number): string {
  const s = (v ^ 0x80) - 0x80;
  return s < 0 ? `-$${h8(-s)}` : `$${h8(s)}`;
}

function signedHex5(v: number): string {
  const s = (v & 0x10) ? (v & 0x1F) - 0x20 : v & 0x1F;
  return s < 0 ? `-$${h8(-s)}` : `$${h8(s)}`;
}

/** Bytes an indexed post-byte adds after itself (matching the core's fetches). */
function idxExtra(post: number): number {
  if ((post & 0x80) === 0) return 0;
  switch (post & 0x0F) {
    case 0x8: case 0xC: return 1;
    case 0x9: case 0xD: case 0xF: return 2;
    default: return 0;
  }
}

/** Indexed operand text. `next` is the address after the whole instruction
 *  (the PC that PC-relative offsets add to). Undefined forms the core runs as
 *  something else are marked `?`. */
function idxText(mem: Uint8Array, at: number, next: number): string {
  const post = mem[at & 0xFFFF];
  const r = IDX_REG[(post >> 5) & 3];
  if ((post & 0x80) === 0) return `${val(signedHex5(post))},${r}`;
  const b1 = mem[(at + 1) & 0xFFFF];
  const w = (b1 << 8) | mem[(at + 2) & 0xFFFF];
  const ind = (post & 0x10) !== 0;
  let t: string;
  switch (post & 0x0F) {
    case 0x0: t = `,${r}+`; break;
    case 0x1: t = `,${r}++`; break;
    case 0x2: t = `,-${r}`; break;
    case 0x3: t = `,--${r}`; break;
    case 0x4: t = `,${r}`; break;
    case 0x5: t = `B,${r}`; break;
    case 0x6: t = `A,${r}`; break;
    case 0x8: t = `${val(signedHex8(b1))},${r}`; break;
    case 0x9: t = `${val('$' + h16(w))},${r}`; break;
    case 0xB: t = `D,${r}`; break;
    case 0xC: t = `${adr('$' + h16((next + ((b1 ^ 0x80) - 0x80)) & 0xFFFF))},PCR`; break;
    case 0xD: t = `${adr('$' + h16((next + w) & 0xFFFF))},PCR`; break;
    case 0xF: return ind ? `[${adr('$' + h16(w))}]` : `?${adr('$' + h16(w))}`;
    default: t = `?,${r}`; break; // 7, A, E: undefined (the core runs ,R)
  }
  // Single increment/decrement have no indirect form on real silicon.
  if (ind && ((post & 0x0F) === 0x0 || (post & 0x0F) === 0x2)) return `?[${t}]`;
  return ind ? `[${t}]` : t;
}

function stackList(post: number, other: string): string {
  const names = ['CC', 'A', 'B', 'DP', 'X', 'Y', other, 'PC'];
  const out: string[] = [];
  for (let i = 0; i < 8; i++) if (post & (1 << i)) out.push(names[i]);
  return out.join(',');
}

const TERMINAL = new Set([
  'JMP', 'BRA', 'LBRA', 'RTS', 'RTI', 'SWI', 'SWI2', 'SWI3', 'XRES', 'XSWI2', 'XFIRQ', 'HCF',
]);

/** Decode the instruction at `addr`. */
export function disasmOne(mem: Uint8Array, addr: number): DisasmLine {
  addr &= 0xFFFF;
  let p = addr;
  let page = 0;
  let op = mem[p];
  // The core takes any run of prefixes; cap it so a page of $10s still
  // decodes as a list of short lines rather than one huge one.
  let prefixes = 0;
  while ((op === 0x10 || op === 0x11) && prefixes < 4) {
    if (page === 0) page = op;
    prefixes++;
    p = (p + 1) & 0xFFFF;
    op = mem[p];
  }
  if (op === 0x10 || op === 0x11) {
    return { addr, length: prefixes, text: `FCB ${val('$' + h8(mem[addr]))}`, isTerminal: false };
  }
  const [mnem, mode] = opcodeInfo(op, page);
  const o = (p + 1) & 0xFFFF; // first operand byte
  const b1 = mem[o];
  const w = (b1 << 8) | mem[(o + 1) & 0xFFFF];
  let len: number;
  let operand: string;
  switch (mode) {
    case 'inh': case 'hcf': len = 0; operand = ''; break;
    case 'imm8': len = 1; operand = `#${val('$' + h8(b1))}`; break;
    case 'imm16': len = 2; operand = `#${val('$' + h16(w))}`; break;
    case 'dir': len = 1; operand = `<${adr('$' + h8(b1))}`; break;
    case 'ext': len = 2; operand = adr('$' + h16(w)); break;
    case 'rel8': len = 1; operand = adr('$' + h16((o + 1 + ((b1 ^ 0x80) - 0x80)) & 0xFFFF)); break;
    case 'rel16': len = 2; operand = adr('$' + h16((o + 2 + w) & 0xFFFF)); break;
    case 'stkS': len = 1; operand = stackList(b1, 'U'); break;
    case 'stkU': len = 1; operand = stackList(b1, 'S'); break;
    case 'tfr': len = 1; operand = `${TFR_REG[b1 >> 4]},${TFR_REG[b1 & 0x0F]}`; break;
    default: { // idx
      len = 1 + idxExtra(b1);
      operand = idxText(mem, o, (o + len) & 0xFFFF);
      break;
    }
  }
  const length = prefixes + 1 + len;
  let terminal = TERMINAL.has(mnem);
  // PULS/PULU with PC in the list, and TFR/EXG into PC, transfer control.
  if ((mode === 'stkS' || mode === 'stkU') && mnem.startsWith('PUL') && (b1 & 0x80)) terminal = true;
  if (mode === 'tfr' && ((b1 & 0x0F) === 5 || (mnem === 'EXG' && (b1 >> 4) === 5))) terminal = true;
  return { addr, length, text: operand ? `${mnem} ${operand}` : mnem, isTerminal: terminal };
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

/** Disassembly with `pc` about `before` lines down. Instructions run to five
 *  bytes (a prefix, opcode, post-byte and a 16-bit offset), so the search for
 *  a start that lands on `pc` steps back further than the 6502's. */
export function disassembleAroundPC(
  mem: Uint8Array, pc: number, totalLines = 24, before = 6,
): DisasmLine[] {
  // Prefer the furthest-back start that syncs to pc, so more context shows.
  for (let offset = before * 5; offset >= 1; offset--) {
    const start = (pc - offset) & 0xFFFF;
    const lines = disassemble(mem, start, totalLines + before + 4);
    const idx = lines.findIndex(l => l.addr === pc);
    if (idx >= 0 && idx <= before) {
      const startIdx = idx - Math.min(before, idx, Math.max(0, totalLines - 1));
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
  lines: DisasmLine[], mem: Uint8Array, pc: number,
  breakpoints?: Set<number>,
): string {
  return lines.map(l => {
    const cur = l.addr === pc;
    const bp = breakpoints?.has(l.addr);
    const cls = 'd-line' + (cur ? ' d-cur' : '') + (bp ? ' d-bp' : '');
    const bytes: string[] = [];
    for (let i = 0; i < l.length; i++) bytes.push(h8(mem[(l.addr + i) & 0xFFFF]));
    const bytesStr = bytes.join(' ').padEnd(14);
    return `<div class="${cls}" data-addr="${l.addr}"><span class="d-off">${h16(l.addr)}</span> <span class="d-hex">${bytesStr}</span> ${colorize(l.text)}</div>`;
  }).join('');
}
