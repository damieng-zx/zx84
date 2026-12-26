/**
 * CPC Z80 instruction timing on the Gate Array's 1µs /WAIT grid.
 *
 * Nothing below is derived from the implementation. There are two independent
 * sets of expectations:
 *
 *  1. Every opcode, worked out from Zilog's machine cycles. The Z80 CPU User
 *     Manual (UM008005-0205) lists the T states of each machine cycle of each
 *     instruction, e.g. LD (nn),A "4, 3, 3, 3", and says where a cycle samples
 *     /WAIT: in T2 of an opcode fetch, memory read or memory write (page 11), in
 *     the one automatic wait state of an I/O cycle (page 14), and after the two
 *     automatic wait states of an interrupt acknowledge begin (figure 9). The
 *     Gate Array lets one clock in four through, so each of those samples waits
 *     for it. {@link microseconds} adds that up.
 *  2. CPCWiki "Z80" page, the CPC µs ("NOP") timing table
 *     (https://www.cpcwiki.eu/index.php/Z80, section "Instruction timings on
 *     the CPC" — the `Instruction | µs | Size` table), for every documented
 *     mnemonic group. Row text is quoted in each case's label.
 *
 * The manual leaves out the undocumented opcodes. They follow from how the chip
 * decodes: DD or FD before an instruction that does not use HL is one more
 * opcode fetch, the gaps in the ED page are two fetches, and the DDCB forms
 * that also load a register take as long as those that do not.
 *
 * cpctech "Instruction timings" (cpctech.cpcwiki.de/docs/instrtim.html, Kevin
 * Thacker, measured) gives 5µs for an IM 1 interrupt response. It also lists
 * POP IX/IY = 5, CPI/CPD = 5 and CPIR/CPDR final = 5, where both sets here give
 * 4, and IM 2 = 19, which is Zilog's figure in T states.
 */

import { describe, it, expect } from 'vitest';
import { CpcMachine } from '@/machines/cpc/cpc-machine.ts';
import { cpcAcknowledgeInterrupt } from '@/machines/cpc/wait-states.ts';

// ── Machine cycles to microseconds ───────────────────────────────────────

/**
 * Machine cycles are written as a letter and Zilog's number of T states:
 *   f opcode fetch, r memory read, w memory write, p port (I/O) cycle,
 *   a interrupt acknowledge, i internal (no bus, so /WAIT is never sampled).
 * The value is the clock of the cycle, from 0, that samples /WAIT.
 */
const WAIT_SAMPLE: Readonly<Record<string, number>> = { f: 1, r: 1, w: 1, p: 2, a: 3 };

/** µs from where the next opcode fetch could have started to where the one after
 *  `cycles` does. The first cycle can start at `start`, counted from the first
 *  clock of a fetch that did not have to wait. */
function microseconds(cycles: string, start = 0): number {
  let clock = start;
  for (const cycle of cycles.split(' ')) {
    const sample = WAIT_SAMPLE[cycle[0]];
    // That fetch sampled on its clock 1, and the Gate Array lets one in four through.
    if (sample !== undefined) while ((clock + sample) % 4 !== 1) clock++;
    clock += Number(cycle[1]);
  }
  return Math.ceil(clock / 4) - Math.ceil(start / 4);
}

// ── Zilog's machine cycles, by opcode bits ───────────────────────────────

/** Opcode bits (a letter is either value), its machine cycles, and those when a
 *  condition holds or a block instruction repeats. */
type Row = readonly [bits: string, cycles: string, taken?: string];

/** Unprefixed opcodes. The first row that fits an opcode is its row. */
const MAIN: readonly Row[] = [
  // 8-bit loads
  ['01110110', 'f4'],                             // HALT
  ['01rrr110', 'f4 r3'],                          // LD r,(HL)
  ['01110rrr', 'f4 w3'],                          // LD (HL),r
  ['01rrrsss', 'f4'],                             // LD r,s
  ['00110110', 'f4 r3 w3'],                       // LD (HL),n
  ['00rrr110', 'f4 r3'],                          // LD r,n
  ['000d0010', 'f4 w3'],                          // LD (BC),A  LD (DE),A
  ['000d1010', 'f4 r3'],                          // LD A,(BC)  LD A,(DE)
  ['00110010', 'f4 r3 r3 w3'],                    // LD (nn),A
  ['00111010', 'f4 r3 r3 r3'],                    // LD A,(nn)
  // 16-bit loads and exchanges
  ['00dd0001', 'f4 r3 r3'],                       // LD dd,nn
  ['00100010', 'f4 r3 r3 w3 w3'],                 // LD (nn),HL
  ['00101010', 'f4 r3 r3 r3 r3'],                 // LD HL,(nn)
  ['11111001', 'f6'],                             // LD SP,HL
  ['11qq0101', 'f5 w3 w3'],                       // PUSH qq
  ['11qq0001', 'f4 r3 r3'],                       // POP qq
  ['00001000', 'f4'],                             // EX AF,AF'
  ['11101011', 'f4'],                             // EX DE,HL
  ['11100011', 'f4 r3 r4 w3 w5'],                 // EX (SP),HL
  // Arithmetic
  ['10ooo110', 'f4 r3'],                          // ADD..CP A,(HL)
  ['10ooorrr', 'f4'],                             // ADD..CP A,r
  ['11ooo110', 'f4 r3'],                          // ADD..CP A,n
  ['0011010x', 'f4 r4 w3'],                       // INC (HL)  DEC (HL)
  ['00rrr10x', 'f4'],                             // INC r  DEC r
  ['00ss1001', 'f4 i4 i3'],                       // ADD HL,ss
  ['00ssx011', 'f6'],                             // INC ss  DEC ss
  ['00xxx111', 'f4'],                             // RLCA RRCA RLA RRA DAA CPL SCF CCF
  ['00000000', 'f4'],                             // NOP
  ['1111x011', 'f4'],                             // DI  EI
  // Jumps, calls and ports
  ['00010000', 'f5 r3', 'f5 r3 i5'],              // DJNZ e
  ['00011000', 'f4 r3 i5'],                       // JR e
  ['001cc000', 'f4 r3', 'f4 r3 i5'],              // JR cc,e
  ['11000011', 'f4 r3 r3'],                       // JP nn
  ['11ccc010', 'f4 r3 r3', 'f4 r3 r3'],           // JP cc,nn
  ['11101001', 'f4'],                             // JP (HL)
  ['11001101', 'f4 r3 r4 w3 w3'],                 // CALL nn
  ['11ccc100', 'f4 r3 r3', 'f4 r3 r4 w3 w3'],     // CALL cc,nn
  ['11001001', 'f4 r3 r3'],                       // RET
  ['11ccc000', 'f5', 'f5 r3 r3'],                 // RET cc
  ['11ttt111', 'f5 w3 w3'],                       // RST p
  ['11011001', 'f4'],                             // EXX
  ['11010011', 'f4 r3 p4'],                       // OUT (n),A
  ['11011011', 'f4 r3 p4'],                       // IN A,(n)
];

/** After DD or FD, the instructions that take (IX+d) in place of (HL). The
 *  rest are the unprefixed instruction after one more fetch. */
const INDEXED: readonly Row[] = [
  ['01110110', 'f4 f4'],                          // HALT
  ['01rrr110', 'f4 f4 r3 i5 r3'],                 // LD r,(IX+d)
  ['01110rrr', 'f4 f4 r3 i5 w3'],                 // LD (IX+d),r
  ['00110110', 'f4 f4 r3 r5 w3'],                 // LD (IX+d),n
  ['10ooo110', 'f4 f4 r3 i5 r3'],                 // ADD..CP A,(IX+d)
  ['0011010x', 'f4 f4 r3 i5 r4 w3'],              // INC (IX+d)  DEC (IX+d)
];

const CB: readonly Row[] = [
  ['01bbb110', 'f4 f4 r4'],                       // BIT b,(HL)
  ['xxxxx110', 'f4 f4 r4 w3'],                    // rotates, RES and SET on (HL)
  ['xxxxxrrr', 'f4 f4'],                          // the same on r
];

/** DD CB d op. The last byte is read, not fetched as an opcode. */
const INDEXED_CB: readonly Row[] = [
  ['01bbbxxx', 'f4 f4 r3 r5 r4'],                 // BIT b,(IX+d)
  ['xxxxxxxx', 'f4 f4 r3 r5 r4 w3'],              // rotates, RES and SET on (IX+d)
];

const ED: readonly Row[] = [
  ['01rrr00x', 'f4 f4 p4'],                       // IN r,(C)  OUT (C),r
  ['01ssx010', 'f4 f4 i4 i3'],                    // SBC HL,ss  ADC HL,ss
  ['01dd0011', 'f4 f4 r3 r3 w3 w3'],              // LD (nn),dd
  ['01dd1011', 'f4 f4 r3 r3 r3 r3'],              // LD dd,(nn)
  ['01xxx100', 'f4 f4'],                          // NEG
  ['01xxx101', 'f4 f4 r3 r3'],                    // RETN  RETI
  ['01xxx110', 'f4 f4'],                          // IM 0  IM 1  IM 2
  ['010xx111', 'f4 f5'],                          // LD I,A  LD R,A  LD A,I  LD A,R
  ['0110x111', 'f4 f4 r3 i4 w3'],                 // RRD  RLD
  ['1010x000', 'f4 f4 r3 w5'],                    // LDI  LDD
  ['1010x001', 'f4 f4 r3 i5'],                    // CPI  CPD
  // The manual prints 4, 5, 3, 4 for all of these; its text for INI has the port
  // read before the memory write, and for OUTI the memory read before the port.
  ['1010x010', 'f4 f5 p4 w3'],                    // INI  IND
  ['1010x011', 'f4 f5 r3 p4'],                    // OUTI  OUTD
  ['1011x000', 'f4 f4 r3 w5', 'f4 f4 r3 w5 i5'],  // LDIR  LDDR
  ['1011x001', 'f4 f4 r3 i5', 'f4 f4 r3 i5 i5'],  // CPIR  CPDR
  ['1011x010', 'f4 f5 p4 w3', 'f4 f5 p4 w3 i5'],  // INIR  INDR
  ['1011x011', 'f4 f5 r3 p4', 'f4 f5 r3 p4 i5'],  // OTIR  OTDR
  ['xxxxxxxx', 'f4 f4'],                          // no such instruction
];

function rowFor(table: readonly Row[], op: number): Row | undefined {
  const bits = op.toString(2).padStart(8, '0');
  return table.find(([pattern]) => [...pattern].every((c, i) => (c !== '0' && c !== '1') || c === bits[i]));
}

function mainRow(op: number): Row {
  const row = rowFor(MAIN, op);
  if (!row) throw new Error(`no row for opcode ${op.toString(16)}`);
  return row;
}

function indexedRow(op: number): Row {
  const row = rowFor(INDEXED, op);
  if (row) return row;
  const [bits, cycles, taken] = mainRow(op);
  return [bits, `f4 ${cycles}`, taken === undefined ? undefined : `f4 ${taken}`];
}

// ── Harness ──────────────────────────────────────────────────────────────

const CODE = 0x4000;
const DATA = 0x6000;   // HL, IX, IY and DE (+0x100) point here; filled with 0x55
const T0 = 4000;       // a µs boundary

/** Register scenarios, chosen to take / not take every condition:
 *  F=00 → NZ NC PO P true; F=FF → Z C PE M true. BC=FFFF → LDIR/CPIR/INIR/
 *  DJNZ repeat; BC=0001 → LDIR/CPIR stop (BC-1=0), INIR/DJNZ repeat (B 0→FF);
 *  BC=0101 → INIR/OTIR/DJNZ stop (B-1=0), LDIR repeats. A=00 ≠ (HL)=55. */
const SCENARIOS = [
  { f: 0x00, bc: 0xFFFF },
  { f: 0xFF, bc: 0x0001 },
  { f: 0x00, bc: 0x0101 },
] as const;
type Scenario = (typeof SCENARIOS)[number];

const m = new CpcMachine('cpc6128', null);
const cpu = m.cpu;

function prepare(bytes: readonly number[], s: Scenario): void {
  for (let i = 0; i < 8; i++) m.memory.writeByte(CODE + i, i < bytes.length ? bytes[i] : 0x00);
  for (let i = 0; i < 0x200; i++) m.memory.writeByte(DATA + i, 0x55);
  cpu.pc = CODE; cpu.sp = 0x8000;
  cpu.a = 0x00; cpu.f = s.f; cpu.bc = s.bc; cpu.de = DATA + 0x100; cpu.hl = DATA;
  cpu.ix = DATA; cpu.iy = DATA; cpu.i = 0x70;
  cpu.iff1 = false; cpu.iff2 = false; cpu.halted = false; cpu.im = 1;
}

/** Execute one instruction starting on a µs boundary; return its length in µs
 *  (the next opcode fetch waits for the following boundary, hence the ceil). */
function nops(bytes: readonly number[], s: Scenario = SCENARIOS[0]): number {
  prepare(bytes, s);
  cpu.tStates = T0;
  cpu.step();
  return Math.ceil((cpu.tStates - T0) / 4);
}

// ── Which way a conditional instruction goes ─────────────────────────────

/** JR, JP, CALL and RET cc, and DJNZ. Condition codes come in pairs, false then
 *  true, and a scenario's flags are all clear or all set. */
function branches(op: number, s: Scenario): boolean {
  if (op === 0x10) return s.bc >> 8 !== 1;              // DJNZ stops as B reaches 0
  return ((op >> 3) & 1) === (s.f === 0xFF ? 1 : 0);
}

/** LDIR and CPIR stop as BC reaches 0, INIR and OTIR as B does. CPIR never
 *  finds its byte here: A is 00 and memory is 55. */
function repeats(op: number, s: Scenario): boolean {
  return op & 2 ? s.bc >> 8 !== 1 : s.bc !== 1;
}

/** Run every scenario over one opcode page; collect disagreements so a
 *  failure lists every wrong opcode at once. */
function sweep(
  prefix: readonly number[],
  row: (op: number) => Row,
  taken: (op: number, s: Scenario) => boolean = () => false,
  skip: readonly number[] = [],
): string[] {
  const bad: string[] = [];
  for (let op = 0; op < 256; op++) {
    if (skip.includes(op)) continue;
    const [, cycles, ifTaken] = row(op);
    for (const s of SCENARIOS) {
      const want = microseconds(ifTaken !== undefined && taken(op, s) ? ifTaken : cycles);
      const bytes = [...prefix, op, 0x05, 0x05];
      const got = nops(bytes, s);
      if (got !== want) {
        const hex = bytes.slice(0, prefix.length + 1).map((b) => b.toString(16).padStart(2, '0')).join(' ');
        bad.push(`${hex} F=${s.f.toString(16)} BC=${s.bc.toString(16)}: ${got}µs, want ${want}`);
      }
    }
  }
  return bad;
}

const PREFIXES = [0xCB, 0xDD, 0xED, 0xFD];

describe('CPC /WAIT grid — every opcode, from Zilog\'s machine cycles', () => {
  it('unprefixed', () => {
    expect(sweep([], mainRow, branches, PREFIXES)).toEqual([]);
  });
  it('CB', () => {
    expect(sweep([0xCB], (op) => rowFor(CB, op)!)).toEqual([]);
  });
  it('ED', () => {
    expect(sweep([0xED], (op) => rowFor(ED, op)!, repeats)).toEqual([]);
  });
  it.each([['DD', 0xDD], ['FD', 0xFD]])('%s', (_name, prefix) => {
    expect(sweep([prefix], indexedRow, branches, PREFIXES)).toEqual([]);
  });
  it.each([['DDCB', 0xDD], ['FDCB', 0xFD]])('%s', (_name, prefix) => {
    expect(sweep([prefix, 0xCB, 0x05], (op) => rowFor(INDEXED_CB, op)!)).toEqual([]);
  });
  it('a further DD or FD costs 1µs, being one more 4T fetch', () => {
    expect(nops([0xDD, 0xDD, 0x00])).toBe(3);         // DD DD NOP
    expect(nops([0xFD, 0xDD, 0x7E, 0x05])).toBe(6);   // FD, then LD A,(IX+5) in 5
    expect(nops([0xDD, 0xED, 0xA0])).toBe(6);         // DD, then LDI in 5
  });
});

// ── CPCWiki µs table (documented instructions) ───────────────────────────

const [S_TAKEN, S_ALT, S_B1] = SCENARIOS;  // S_ALT: F=FF, BC=0001; S_B1: BC=0101

/** [CPCWiki row = µs, bytes, scenario, µs]. */
const WIKI: readonly [string, number[], Scenario, number][] = [
  ['ADC/ADD/SBC/SUB A, (HL) = 2', [0x86], S_TAKEN, 2],
  ['ADC/ADD/SBC/SUB A, (IX/IY+d) = 5', [0xDD, 0x9E, 0x05], S_TAKEN, 5],
  ['ADC/ADD/SBC/SUB A, A/B/C/D/E/H/L = 1', [0x88], S_TAKEN, 1],
  ['ADC/ADD/SBC/SUB A, HX/LX/HY/LY = 2', [0xFD, 0x95], S_TAKEN, 2],
  ['ADC/ADD/SBC/SUB A, d = 2', [0xD6, 0x05], S_TAKEN, 2],
  ['ADD/SUB HL, BC/DE/HL/SP = 3', [0x39], S_TAKEN, 3],
  ['ADD/SUB IX/IY, BC/DE/HL/SP = 4', [0xDD, 0x09], S_TAKEN, 4],
  ['AND/OR/XOR A, (IX/IY+d) = 5', [0xFD, 0xAE, 0x05], S_TAKEN, 5],
  ['BIT x, (HL) = 3', [0xCB, 0x46], S_TAKEN, 3],
  ['BIT x, (IX/IY+d) = 6', [0xDD, 0xCB, 0x05, 0x7E], S_TAKEN, 6],
  ['BIT x, A/B/C/D/E/H/L = 2', [0xCB, 0x47], S_TAKEN, 2],
  ['CALL cond, aa = 5 (taken)', [0xC4, 0x05, 0x05], S_TAKEN, 5],
  ['CALL cond, aa = 3 (not taken)', [0xC4, 0x05, 0x05], S_ALT, 3],
  ['CALL aa = 5', [0xCD, 0x05, 0x05], S_TAKEN, 5],
  ['CCF/SCF = 1', [0x37], S_TAKEN, 1],
  ['CP A, (IX/IY+d) = 5', [0xDD, 0xBE, 0x05], S_TAKEN, 5],
  ['CPD/CPI = 4', [0xED, 0xA1], S_TAKEN, 4],
  ['CPDR/CPIR = 6 (repeat)', [0xED, 0xB9], S_TAKEN, 6],
  ['CPDR/CPIR = 4 (BC-1=0)', [0xED, 0xB1], S_ALT, 4],
  ['CPL = 1', [0x2F], S_TAKEN, 1],
  ['DAA = 1', [0x27], S_TAKEN, 1],
  ['DEC/INC (HL) = 3', [0x34], S_TAKEN, 3],
  ['DEC/INC (IX/IY+d) = 6', [0xFD, 0x35, 0x05], S_TAKEN, 6],
  ['DEC/INC A/B/C/D/E/H/L = 1', [0x3C], S_TAKEN, 1],
  ['DEC/INC HX/LX/HY/LY = 2', [0xDD, 0x24], S_TAKEN, 2],
  ['DEC/INC BC/DE/HL/SP = 2', [0x0B], S_TAKEN, 2],
  ['DEC/INC IX/IY = 3', [0xDD, 0x23], S_TAKEN, 3],
  ['DI/EI = 1', [0xFB], S_TAKEN, 1],
  ['DJNZ = 4 (taken)', [0x10, 0x05], S_TAKEN, 4],
  ['DJNZ = 3 (B-1=0)', [0x10, 0x05], S_B1, 3],
  ['EX (SP), HL = 6', [0xE3], S_TAKEN, 6],
  ['EX (SP), IX/IY = 7', [0xDD, 0xE3], S_TAKEN, 7],
  ['EX AF, AF\' = 1', [0x08], S_TAKEN, 1],
  ['EX DE, HL = 1', [0xEB], S_TAKEN, 1],
  ['EXX = 1', [0xD9], S_TAKEN, 1],
  ['HALT = 1', [0x76], S_TAKEN, 1],
  ['IM m = 2', [0xED, 0x5E], S_TAKEN, 2],
  ['IN A/B/C/D/E/H/L, (C) = 4', [0xED, 0x78], S_TAKEN, 4],
  ['IN A, (d) = 3', [0xDB, 0xFF], S_TAKEN, 3],
  ['IN F = 4', [0xED, 0x70], S_TAKEN, 4],
  ['IND/INI = 5', [0xED, 0xA2], S_TAKEN, 5],
  ['INDR/INIR = 6 (repeat)', [0xED, 0xBA], S_TAKEN, 6],
  ['INDR/INIR = 5 (B-1=0)', [0xED, 0xB2], S_B1, 5],
  ['JP aa = 3', [0xC3, 0x05, 0x05], S_TAKEN, 3],
  ['JP cond, aa = 3 (taken)', [0xC2, 0x05, 0x05], S_TAKEN, 3],
  ['JP cond, aa = 3 (not taken)', [0xC2, 0x05, 0x05], S_ALT, 3],
  ['JP (HL) = 1', [0xE9], S_TAKEN, 1],
  ['JP (IX/IY) = 2', [0xFD, 0xE9], S_TAKEN, 2],
  ['JR a = 3', [0x18, 0x05], S_TAKEN, 3],
  ['JR cond, a = 3 (taken)', [0x20, 0x05], S_TAKEN, 3],
  ['JR cond, a = 2 (not taken)', [0x20, 0x05], S_ALT, 2],
  ['LD (BC/DE), A = 2', [0x12], S_TAKEN, 2],
  ['LD (HL), A/B/C/D/E/H/L = 2', [0x77], S_TAKEN, 2],
  ['LD (HL),d = 3', [0x36, 0x05], S_TAKEN, 3],
  ['LD (IX/IY+d), A/B/C/D/E/H/L = 5', [0xDD, 0x77, 0x05], S_TAKEN, 5],
  ['LD (IX/IY+d), d = 6', [0xFD, 0x36, 0x05, 0x05], S_TAKEN, 6],
  ['LD (aa), A = 4', [0x32, 0x05, 0x60], S_TAKEN, 4],
  ['LD (aa), BC/DE/SP/IX/IY = 6', [0xED, 0x43, 0x05, 0x60], S_TAKEN, 6],
  ['LD (aa), BC/DE/SP/IX/IY = 6 (IX)', [0xDD, 0x22, 0x05, 0x60], S_TAKEN, 6],
  ['LD (aa), HL = 5', [0x22, 0x05, 0x60], S_TAKEN, 5],
  ['LD A, (BC/DE) = 2', [0x1A], S_TAKEN, 2],
  ['LD A/B/C/D/E/H/L, (HL) = 2', [0x7E], S_TAKEN, 2],
  ['LD A/B/C/D/E/H/L, (IX/IY+d) = 5', [0xFD, 0x46, 0x05], S_TAKEN, 5],
  ['LD A,(aa) = 4', [0x3A, 0x05, 0x60], S_TAKEN, 4],
  ['LD A/B/C/D/E/H/L, A/B/C/D/E/H/L = 1', [0x41], S_TAKEN, 1],
  ['LD A/B/C/D/E/H/L, d = 2', [0x06, 0x05], S_TAKEN, 2],
  ['LD HX/LX, A/B/C/D/E/HX/LX = 2', [0xDD, 0x67], S_TAKEN, 2],
  ['LD BC/DE/HL/SP, dd = 3', [0x31, 0x05, 0x80], S_TAKEN, 3],
  ['LD IX/IY, dd = 4', [0xDD, 0x21, 0x05, 0x05], S_TAKEN, 4],
  ['LD SP, IX/IY = 3', [0xFD, 0xF9], S_TAKEN, 3],
  ['LD SP, HL = 2', [0xF9], S_TAKEN, 2],
  ['LD HX/LX/HY/LY, d = 3', [0xDD, 0x26, 0x05], S_TAKEN, 3],
  ['LD BC/DE/HL/SP/IX/IY, (aa) = 6', [0xED, 0x7B, 0x05, 0x60], S_TAKEN, 6],
  ['LD BC/DE/HL/SP/IX/IY, (aa) = 6 (IY)', [0xFD, 0x2A, 0x05, 0x60], S_TAKEN, 6],
  ['LD HL, (aa) = 5', [0x2A, 0x05, 0x60], S_TAKEN, 5],
  ['LD A, I/R = 3', [0xED, 0x5F], S_TAKEN, 3],
  ['LD I/R, A = 3', [0xED, 0x47], S_TAKEN, 3],
  ['LDD/LDI = 5', [0xED, 0xA0], S_TAKEN, 5],
  ['LDDR/LDIR = 6 (repeat)', [0xED, 0xB8], S_TAKEN, 6],
  ['LDDR/LDIR = 5 (BC-1=0)', [0xED, 0xB0], S_ALT, 5],
  ['NEG = 2', [0xED, 0x44], S_TAKEN, 2],
  ['NOP = 1', [0x00], S_TAKEN, 1],
  ['OUT (C), A/B/C/D/E/H/L = 4', [0xED, 0x79], S_TAKEN, 4],
  ['OUT (C), 0 = 4', [0xED, 0x71], S_TAKEN, 4],
  ['OUT (d), A = 3', [0xD3, 0xFF], S_TAKEN, 3],
  ['OUTD/OUTI = 5', [0xED, 0xA3], S_TAKEN, 5],
  ['OTDR/OTIR = 6 (repeat)', [0xED, 0xBB], S_TAKEN, 6],
  ['OTDR/OTIR = 5 (B-1=0)', [0xED, 0xB3], S_B1, 5],
  ['POP AF/BC/DE/HL = 3', [0xF1], S_TAKEN, 3],
  ['POP IX/IY = 4', [0xDD, 0xE1], S_TAKEN, 4],
  ['PUSH AF/BC/DE/HL = 4', [0xC5], S_TAKEN, 4],
  ['PUSH IX/IY = 5', [0xFD, 0xE5], S_TAKEN, 5],
  ['RES/SET x, (HL) = 4', [0xCB, 0xC6], S_TAKEN, 4],
  ['RES/SET x, (IX/IY+d) = 7', [0xDD, 0xCB, 0x05, 0x86], S_TAKEN, 7],
  ['RES/SET x, (IX/IY+d), A/B/C/D/E/H/L = 7', [0xFD, 0xCB, 0x05, 0xC7], S_TAKEN, 7],
  ['RES/SET x, A/B/C/D/E/H/L = 2', [0xCB, 0x80], S_TAKEN, 2],
  ['RET = 3', [0xC9], S_TAKEN, 3],
  ['RET cond = 4 (taken)', [0xC0], S_TAKEN, 4],
  ['RET cond = 2 (not taken)', [0xC0], S_ALT, 2],
  ['RETI/RETN = 4', [0xED, 0x4D], S_TAKEN, 4],
  ['RL/RLC/RR/RRC/SLA/SLL/SRA/SRL (HL) = 4', [0xCB, 0x16], S_TAKEN, 4],
  ['RL/RLC/RR/RRC/SLA/SLL/SRA/SRL (IX/IY+d) = 7', [0xDD, 0xCB, 0x05, 0x3E], S_TAKEN, 7],
  ['RL/RLC/RR/RRC/SLA/SLL/SRA/SRL (IX/IY+d), A/B/C/D/E/H/L = 7', [0xFD, 0xCB, 0x05, 0x00], S_TAKEN, 7],
  ['RL/RLC/RR/RRC/SLA/SLL/SRA/SRL A/B/C/D/E/H/L = 2', [0xCB, 0x38], S_TAKEN, 2],
  ['RLA/RLCA/RRA/RRCA = 1', [0x17], S_TAKEN, 1],
  ['RLD/RRD = 5', [0xED, 0x6F], S_TAKEN, 5],
  ['RST 0/8/10h/18h/20h/28h/30h/38h = 4', [0xFF], S_TAKEN, 4],
];

describe('CPC /WAIT grid — CPCWiki µs table', () => {
  it.each(WIKI)('%s', (_row, bytes, s, us) => {
    expect(nops(bytes, s)).toBe(us);
  });

  it('ED "nop" (ED 00 - ED 3F) = 2 (cpctech)', () => {
    expect(nops([0xED, 0x00])).toBe(2);
    expect(nops([0xED, 0x3F])).toBe(2);
  });
});

// ── Interrupts and HALT ──────────────────────────────────────────────────

/** Run `bytes` from a µs boundary, then accept an interrupt; return the µs
 *  from where the next instruction would have started to the ISR's first
 *  opcode fetch. */
function intAckNops(bytes: readonly number[], im: number, vector = -1): number {
  prepare(bytes, SCENARIOS[0]);
  cpu.im = im; cpu.iff1 = true; cpu.iff2 = true;
  m.memory.writeByte(0x70FF, 0x00); m.memory.writeByte(0x7100, 0x50);   // IM 2 table → 0x5000
  cpu.tStates = T0;
  cpu.step();
  const slot = Math.ceil(cpu.tStates / 4) * 4;
  cpcAcknowledgeInterrupt(cpu, vector);
  return (Math.ceil(cpu.tStates / 4) * 4 - slot) / 4;
}

/** Mode 1 is a restart, two clocks longer than RST's 5, 3, 3 for the automatic
 *  wait states (manual page 25). Mode 2 takes 19: seven for the acknowledge, six
 *  to save PC and six to read the address from the table (page 26). */
const IM1_RESPONSE = 'a7 w3 w3', IM2_RESPONSE = 'a7 w3 w3 r3 r3';

describe('CPC /WAIT grid — interrupt acknowledge and HALT', () => {
  it('is what the machine cycles come to', () => {
    // The acknowledge samples /WAIT two clocks later than a fetch does, so after
    // a 5T or 6T instruction it starts before the next µs.
    const after = [4, 5, 6, 7];   // the T states of the instruction before
    expect(after.map(t => microseconds(IM1_RESPONSE, t))).toEqual([5, 4, 4, 5]);
    expect(after.map(t => microseconds(IM2_RESPONSE, t))).toEqual([7, 6, 6, 7]);
  });

  it('IM 1 takes 5µs (cpctech "Mode 1: 5")', () => {
    expect(intAckNops([0x00], 1)).toBe(5);        // after NOP (ends on a boundary)
    expect(intAckNops([0x3E, 0x05], 1)).toBe(5);  // after LD A,n (ends 1T short)
  });

  it('IM 1 takes 4µs after an instruction that leaves two or three T states of its last µs', () => {
    expect(intAckNops([0x03], 1)).toBe(4);        // INC BC
    expect(intAckNops([0xF9], 1)).toBe(4);        // LD SP,HL
    expect(intAckNops([0xE3], 1)).toBe(4);        // EX (SP),HL
    expect(intAckNops([0xC8], 1)).toBe(4);        // RET Z, not taken
  });

  it('IM 2 takes 7µs, and 6µs after the same instructions', () => {
    expect(intAckNops([0x00], 2)).toBe(7);
    expect(cpu.pc).toBe(0x5000);
    expect(intAckNops([0x03], 2)).toBe(6);
  });

  it('IM 2 with a Plus ASIC vector byte takes the same 7µs', () => {
    m.memory.writeByte(0x7004, 0x00); m.memory.writeByte(0x7005, 0x51);
    expect(intAckNops([0x00], 2, 0x04)).toBe(7);
    expect(cpu.pc).toBe(0x5100);
  });

  it('a HALTed CPU burns exactly 1µs per re-fetch (cpctech "HALT 1")', () => {
    prepare([0x76], SCENARIOS[0]);
    cpu.tStates = T0;
    cpu.step();
    expect(cpu.halted).toBe(true);
    for (let i = 1; i <= 5; i++) {
      cpu.step();
      expect(cpu.tStates - T0).toBe(4 * (i + 1));
    }
  });

  it('an opcode fetch that would start off the grid waits for the next µs', () => {
    prepare([0x00], SCENARIOS[0]);
    cpu.tStates = T0 + 1;       // e.g. straight after a 5T internal-cycle tail
    cpu.step();
    expect(cpu.tStates).toBe(T0 + 8);   // fetch held to T0+4, NOP ends T0+8
  });
});

// ── Frame cadence ────────────────────────────────────────────────────────

describe('CPC /WAIT grid — frame cadence', () => {
  it('keeps frames at exactly 19968µs even when instructions overshoot a frame end', () => {
    const fm = new CpcMachine('cpc6128', null);
    // Standard firmware CRTC setup: 64 chars × 312 lines.
    const regs: [number, number][] = [
      [0, 63], [1, 40], [2, 46], [3, 0x8E], [4, 38], [5, 0], [6, 25], [7, 30], [9, 7],
    ];
    for (const [r, v] of regs) { fm.crtc.selectRegister(r); fm.crtc.writeRegister(v); }
    fm.gateArray.write(0x8C);   // RMR: both ROMs off → RAM everywhere
    // Fill RAM with EX (SP),HL (6µs): 64µs lines and 19968µs frames are not
    // multiples of 6, so each frame's last instruction overshoots its end.
    for (let a = 0; a < 0x10000; a++) fm.memory.writeByte(a, 0xE3);
    fm.cpu.tStates = 0; fm.cpu.pc = 0; fm.cpu.sp = 0x8000;
    const FRAME_T = 19968 * 4;
    for (let n = 1; n <= 10; n++) {
      fm.tick();
      // The clock ends within one instruction (24T) past the n-th frame end —
      // the overshoot is carried into the next frame, never added to it.
      expect(fm.cpu.tStates - n * FRAME_T).toBeGreaterThanOrEqual(0);
      expect(fm.cpu.tStates - n * FRAME_T).toBeLessThan(24);
    }
  });
});
