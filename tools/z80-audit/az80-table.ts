/**
 * Interprets A-Z80's timing table (cpu/control/Timings.csv) one T-state at a
 * time and reports the bus activity it implies, to compare with our core.
 *
 *   tsx az80-table.ts <A-Z80 dir> groups <out.json>     one entry per block
 *   tsx az80-table.ts <A-Z80 dir> compare <runs>        table against our core
 *
 * A-Z80 is GPL v2. This file is our own reader; it holds none of the table,
 * and its output must be written outside this repository.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ours, rng, ioByte } from './harness.ts';
import type { Access } from './chip.ts';

const [dir, mode, arg] = process.argv.slice(2);

interface Row { m: string; t: string; valid: string; nextM: string; setM1: string; rd: string; wr: string; inc: string; latch: string; dwr: string; pads: string; special: string }
interface Block { cond: string; name: string; listed: string; rows: Row[] }

function parseTsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === '\t') { row.push(cell.trim()); cell = ''; }
    else if (c === '\n') { row.push(cell.trim()); out.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  return out;
}

const tsv = parseTsv(readFileSync(join(dir, 'cpu/control/Timings.csv'), 'utf8') + '\n');
const col = (n: string) => tsv[0].indexOf(n);
const C = { m: 1, t: 2, fn: 3, valid: col('valid'), nextM: col('nextM'), setM1: col('setM1'), rd: col('A:reg rd'), wr: col('A:reg wr'), inc: col('inc/dec'), latch: col('A:latch'), dwr: col('D:reg wr'), pads: col('DB pads'), special: col('Special') };
const blocks: Block[] = [];
for (const r of tsv.slice(1)) {
  const h = r[0] ?? '';
  if (h.startsWith('#if')) {
    const i = h.indexOf(':');
    blocks.push({ cond: h.slice(3, i).trim(), name: h.slice(i + 1).trim(), listed: r[C.fn], rows: [] });
  } else if (h.startsWith('#0') || h.startsWith('#always')) {
    const g = (k: keyof typeof C) => r[C[k]] ?? '';
    blocks.at(-1)!.rows.push({ m: h.startsWith('#always') ? '*' : g('m'), t: h.startsWith('#always') ? '*' : g('t'), valid: g('valid'), nextM: g('nextM'), setM1: g('setM1'), rd: g('rd'), wr: g('wr'), inc: g('inc'), latch: g('latch'), dwr: g('dwr'), pads: g('pads'), special: g('special') });
  }
}

// PLA: seven prefix columns, then the opcode pattern in readable form.
interface Pla { pre: string; pat: string }
const pla: Pla[] = [];
for (const l of readFileSync(join(dir, 'resources/z80-pla.txt'), 'utf8').split(/\r?\n/)) {
  const m = /^([.1]{7}) \S+\t(\S)\t(\d+)\t([01x]{8})/.exec(l);
  if (m) pla[+m[3]] = { pre: m[1], pat: m[4] };
}

interface St { op: number; table: 'xx' | 'cb' | 'ed'; ixiy: boolean; m: number; t: number }
function plaHit(n: number, s: St): boolean {
  const p = pla[n];
  // Column order: not-IX/IY, IX/IY, not-HALT, ALU operand, main table, CB table, ED table.
  const have = [!s.ixiy, s.ixiy, !(s.table === 'xx' && s.op === 0x76), false, s.table === 'xx', s.table === 'cb', s.table === 'ed'];
  for (let i = 0; i < 7; i++) if (p.pre[i] === '1' && !have[i]) return false;
  for (let i = 0; i < 8; i++) if (p.pat[i] !== 'x' && +p.pat[i] !== ((s.op >> (7 - i)) & 1)) return false;
  return true;
}
function active(b: Block, s: St): boolean {
  return b.cond.split('&').every((raw) => {
    let c = raw.trim();
    const neg = c.startsWith('~');
    if (neg) c = c.slice(1);
    let v: boolean;
    const p = /^pla\[(\d+)\]$/.exec(c);
    if (p) v = plaHit(+p[1], s);
    else if (c === 'use_ixiy') v = s.ixiy;
    else if (c === 'op3') v = (s.op & 8) !== 0;
    else if (c === '(M2 | M4)') v = s.m === 2 || s.m === 4;
    else return false; // ixy_d, setM1, 1 and ~validPLA are handled by name below
    return neg ? !v : v;
  });
}

interface World { mem: Uint8Array; a: number; f: number; bc: number; de: number; hl: number; ix: number; iy: number; sp: number; pc: number }
interface Result { accesses: { kind: Access['kind']; addr: number; t: number }[]; cycles: { len: number; kind: string }[]; t: number; w: World; blocks: string[]; opcode: number[] }

/** Run one whole instruction, prefixes included, from the table alone. */
function interpret(w0: World): Result {
  const w = { ...w0 };
  const s: St = { op: 0, table: 'xx', ixiy: false, m: 1, t: 1 };
  let iy = false;
  let time = 0;
  const accesses: Result['accesses'] = [];
  const cycles: Result['cycles'] = [];
  const used = new Set<string>();
  const opcode: number[] = [];
  const f = w0.f;
  const flag = (cc: number) => ((f & [0x40, 0x01, 0x04, 0x80][cc >> 1]) !== 0) === ((cc & 1) === 1);
  let al = 0, wz = 0, data = 0;
  const index = () => (iy ? w.iy : w.ix);
  const setIndex = (v: number) => { if (!s.ixiy) w.hl = v; else if (iy) w.iy = v; else w.ix = v; };
  for (;;) {
    // Opcode fetch.
    s.op = w.mem[w.pc];
    opcode.push(s.op);
    s.m = 1; s.t = 1;
    accesses.push({ kind: 'M1', addr: w.pc, t: time });
    w.pc = (w.pc + 1) & 0xFFFF;
    let kind = 'M1';
    let start = time;
    let next = -1;
    let ended = false;
    let cond = false;
    while (!ended) {
      let act = blocks.filter((b) => active(b, s));
      // The CB table is selected at M1/T2, which switches the plain prefix
      // block off before its T4 row; only the indexed one then remains.
      if (s.m === 1 && s.t > 2 && plaHit(49, s)) act = act.filter((b) => b.cond !== 'pla[44]');
      act.forEach((b) => used.add(b.name));
      const rows = act.flatMap((b) => b.rows.filter((r) => r.m === String(s.m) && r.t === String(s.t)));
      if (s.m === 1 && s.t === 4) {
        const jr = act.some((b) => b.rows.some((r) => r.special.includes('CondShort')));
        cond = flag(((s.op >> 3) & 7) - (jr ? 4 : 0));
        if (!rows.some((r) => r.valid === 'Y')) rows.push({ m: '1', t: '4', valid: 'Y', nextM: '', setM1: 'Y', rd: '', wr: '', inc: '', latch: '', dwr: '', pads: '', special: '' });
      }
      const nonRep = act.some((b) => b.rows.some((r) => r.special.includes('NonRep')));
      if (s.t === 1 && s.m > 1) data = 0;
      // Address latch and incrementer.
      const reg = (n: string): number | null => {
        switch (n) {
          case 'PC': return w.pc; case 'SP': return w.sp; case 'BC': return w.bc; case 'DE': return w.de; case 'WZ': return wz;
          case 'HL': return s.ixiy ? index() : w.hl;
          case 'WZ?': return cond ? wz : null;
          case 'A': return (w.a << 8) | data;
          case 'r16': return [w.bc, w.de, s.ixiy ? index() : w.hl, w.sp][(s.op >> 4) & 3];
          default: return null;
        }
      };
      const step = (r: Row) => (r.inc === '+' ? 1 : r.inc === '-' ? -1 : r.inc === 'op3' ? ((s.op & 8) ? -1 : 1) : 0);
      if (rows.some((r) => r.special.includes('WZ=IX+d')) && s.t === 5) wz = (index() + ((disp << 24) >> 24)) & 0xFFFF;
      if (rows.some((r) => /WZ=IX\+d/.test(r.special)) && s.t === 5) al = wz;
      const busKind = kind;
      const isIo = busKind === 'IR' || busKind === 'IW';
      // Data latched from the bus in the last T of a read.
      let pins = al;
      let redirected: number | null = null;
      for (const r of rows) {
        if (r.latch.split(',').includes('W')) { const v = reg(r.rd); if (v !== null) { al = v; redirected = v; } }
      }
      for (const r of rows) if (r.latch === 'P') pins = (al + step(r)) & 0xFFFF;
      if (!rows.some((r) => r.latch === 'P')) pins = al;
      if (s.m > 1 && s.t === 1 && busKind !== 'int') accesses.push({ kind: busKind as Access['kind'], addr: pins, t: time });
      if (s.m > 1 && busKind === 'MR' && s.t <= 3) data = w.mem[accesses.at(-1)!.addr];
      if (s.m > 1 && busKind === 'IR') data = ioByte(accesses.at(-1)!.addr);
      for (const r of rows) {
        if (!r.latch.split(',').includes('R') || !r.wr) continue;
        const v = (al + step(r)) & 0xFFFF;
        if (r.wr === 'PC') w.pc = v; else if (r.wr === 'SP') w.sp = v; else if (r.wr === 'BC') w.bc = v;
        else if (r.wr === 'DE') w.de = v; else if (r.wr === 'WZ') wz = v; else if (r.wr === 'HL') setIndex(v);
        else if (r.wr === 'r16') { const k = (s.op >> 4) & 3; if (k === 0) w.bc = v; else if (k === 1) w.de = v; else if (k === 2) setIndex(v); else w.sp = v; }
      }
      for (const r of rows) {
        if (r.dwr === 'B') w.bc = (w.bc - 0x100) & 0xFFFF;
        if (r.pads === 'R' && s.m > 1 && busKind === 'MR') {
          if (r.dwr === 'Z') wz = (wz & 0xFF00) | data;
          if (r.dwr === 'W' || (r.dwr === 'W?' && cond)) wz = (wz & 0xFF) | (data << 8);
        }
        // These two targets come out of the ALU, which this reader does not model.
        if (r.special.includes('RST_INT')) wz = s.op & 0x38;
        if (r.special.includes('?SF_NEG') && r.setM1 === 'Y') { wz = (w.pc + ((disp << 24) >> 24)) & 0xFFFF; al = wz; redirected = wz; }
      }
      if (s.m > 1 && busKind === 'MR' && s.m === 2 && s.t === 3) disp = data;
      // An address read in the same T as the byte that completes WZ sees the new value.
      for (const r of rows) if (r.latch.split(',').includes('W') && (r.rd === 'WZ' || (r.rd === 'WZ?' && cond))) { al = wz; redirected = wz; }
      for (const r of rows) if (r.rd === 'A' && r.latch.split(',').includes('W')) al = (w.a << 8) | (s.m === 3 ? lastOperand : data);
      if (busKind === 'MR') lastOperand = data;
      if (rows.some((r) => r.rd === 'A') && isIo && s.t === 1) accesses.at(-1)!.addr = al;

      let setM1 = false, nextM = '';
      for (const r of rows) {
        const e = r.setM1;
        if (e === 'Y' || e === 'INT') setM1 = true;
        else if (e === 'SS' || e === 'CC') setM1 ||= !cond;
        else if (e === 'ZF') setM1 ||= (w.bc >> 8) === 0;
        else if (e === 'BR') setM1 ||= nonRep || w.bc === 0;
        else if (e === 'BRZ') setM1 ||= nonRep || w.bc === 0 || cmp === w.a;
        else if (e === 'BZ') setM1 ||= nonRep || (w.bc >> 8) === 0;
        if (r.nextM && r.nextM !== 'CC' && r.nextM !== 'INT') nextM = r.nextM;
      }
      if (busKind === 'MR' && s.m === 2) cmp = data;
      time++;
      if (rows.some((r) => r.special.includes('NOT_PC!') || r.rd === 'WZ?') && setM1) next = redirected ?? -1;
      const clear = s.t === 5 && rows.some((r) => r.special.includes('WZ=IX+d'));
      if (setM1 || nextM) cycles.push({ len: time - start, kind });
      if (setM1) ended = true;
      else if (nextM) {
        kind = ({ mr: 'MR', mw: 'MW', ior: 'IR', iow: 'IW', Y: 'int' } as Record<string, string>)[nextM];
        s.m++; s.t = 1; start = time;
        if (clear) {
          if (act.some((b) => b.cond.includes('pla[49]'))) { s.op = data; opcode.push(disp, data); s.table = 'cb'; }
          s.ixiy = false;
        }
      } else s.t++;
      if (s.t > 7) throw new Error(`table runs away on ${opcode.map((x) => x.toString(16))} M${s.m}`);
    }
    // Prefixes chain into another fetch.
    if (s.table === 'xx' && (s.op === 0xDD || s.op === 0xFD)) { s.ixiy = true; iy = s.op === 0xFD; continue; }
    if (s.table === 'xx' && s.op === 0xED) { s.table = 'ed'; s.ixiy = false; continue; }
    if (s.table === 'xx' && s.op === 0xCB && !s.ixiy && opcode.at(-1) === 0xCB) { s.table = 'cb'; continue; }
    if (next >= 0) w.pc = next;
    return { accesses, cycles, t: time, w, blocks: [...used], opcode };
  }
}
let disp = 0, lastOperand = 0, cmp = 0;

const EXPAND: number[][] = [];
for (const p of [[], [0xDD], [0xFD], [0xCB], [0xED], [0xDD, 0xCB, -1], [0xFD, 0xCB, -1]]) {
  for (let op = 0; op < 256; op++) {
    if (p.length < 2 && p[0] !== 0xCB && p[0] !== 0xED && [0xCB, 0xDD, 0xED, 0xFD].includes(op)) continue;
    EXPAND.push([...p, op]);
  }
}
const h2 = (v: number) => v.toString(16).padStart(2, '0').toUpperCase();
const label = (c: number[]) => c.map((b) => (b < 0 ? 'd' : h2(b))).join(' ');

function world(r: () => number, code: number[]): World {
  const mem = new Uint8Array(0x10000);
  for (let i = 0; i < 0x10000; i++) mem[i] = r() >>> 8;
  const v = () => (r() % 4 === 0 ? [0, 1, 0x0100, 0x0101, 0xFFFF][r() % 5] : r() & 0xFFFF);
  const w: World = { mem, a: r() & 0xFF, f: r() & 0xFF, bc: v(), de: v(), hl: v(), ix: v(), iy: v(), sp: v(), pc: 0x100 + (r() % 0xFE00) };
  code.forEach((b, i) => { mem[(w.pc + i) & 0xFFFF] = b < 0 ? r() & 0xFF : b; });
  return w;
}

if (mode === 'groups') {
  const groups: Record<string, { listed: string; opcodes: string[]; cycles: string[] }> = {};
  for (const b of blocks) groups[b.name] ??= { listed: b.listed, opcodes: [], cycles: [] };
  EXPAND.forEach((code, i) => {
    for (let k = 0; k < 6; k++) {
      const w = world(rng(i * 97 + k), code);
      if (k === 1) w.bc = 0x0101;
      if (k === 2) w.bc = 0x0001;
      const r = interpret(w);
      const names = (a: number) => {
        const o: string[] = [];
        for (const [n, v] of Object.entries({ 'BC': w.bc, 'B-1:C': (w.bc - 0x100) & 0xFFFF, 'DE': w.de, 'HL': w.hl, 'IX+d': (w.ix + ((disp << 24) >> 24)) & 0xFFFF, 'IY+d': (w.iy + ((disp << 24) >> 24)) & 0xFFFF, 'SP': w.sp, 'SP+1': (w.sp + 1) & 0xFFFF, 'SP-1': (w.sp - 1) & 0xFFFF, 'SP-2': (w.sp - 2) & 0xFFFF })) if (v === a) o.push(n);
        for (let j = 0; j < 5; j++) if (((w.pc + j) & 0xFFFF) === a) o.push(j ? `PC+${j}` : 'PC');
        return o.join('/') || 'nn';
      };
      let n = 0;
      const text = r.cycles.map((c) => { if (c.kind === 'int') return `int(${c.len})`; const x = r.accesses[n++]; return `${c.kind}(${c.len})@${names(x.addr)}`; }).join(' ');
      for (const b of r.blocks) {
        const g = groups[b];
        if (!g) continue;
        if (!g.opcodes.includes(label(code))) g.opcodes.push(label(code));
        const y = `${text} = ${r.t}T`;
        if (g.cycles.length < 40 && !g.cycles.includes(y)) g.cycles.push(y);
      }
    }
  });
  writeFileSync(arg, JSON.stringify(groups, null, 1));
  console.log(`${Object.keys(groups).length} blocks, ${Object.values(groups).filter((g) => g.opcodes.length).length} with opcodes`);
} else {
  const runs = +arg;
  const bad: Record<string, { n: number; ex: string }> = {};
  const lengths: Record<string, Set<number>> = {};
  let n = 0;
  const seen = new Set<string>();
  const ours = new Ours();
  EXPAND.forEach((code, i) => {
    for (let k = 0; k < runs; k++) {
      const w = world(rng(i * 131 + k * 7919), code);
      if (k % 5 === 1) w.bc = 0x0101;
      if (k % 5 === 2) w.bc = 0x0001;
      if (k % 5 === 3) w.a = w.mem[w.hl]; // CPIR/CPDR find a match
      ours.mem.set(w.mem);
      const c = ours.cpu;
      c.reset();
      c.a = w.a; c.f = w.f; c.bc = w.bc; c.de = w.de; c.hl = w.hl; c.ix = w.ix; c.iy = w.iy; c.sp = w.sp; c.pc = w.pc;
      const o = ours.step();
      const r = interpret(w);
      // Planted faults, to show that each kind of difference is noticed.
      if (process.env.AUDIT_FAULT === 'len' && code[0] === 0xE3) o.tStates++;
      if (process.env.AUDIT_FAULT === 'addr' && code[0] === 0xED && code[1] === 0xA3) o.accesses.at(-1)!.addr ^= 0x100;
      if (process.env.AUDIT_FAULT === 'order' && code[0] === 0xC5) o.accesses.reverse();
      n++;
      (lengths[label(code)] ??= new Set()).add(r.t);
      r.blocks.forEach((b) => seen.add(b));
      const show = (a: { kind: string; addr: number; t: number }) => `${a.kind}@${a.t}:${a.addr.toString(16)}`;
      const diffs: string[] = [];
      if (o.tStates !== r.t) diffs.push(`T ours ${o.tStates} table ${r.t}`);
      const x = o.accesses.map(show).join(' '), y = r.accesses.map(show).join(' ');
      if (x !== y) diffs.push(`bus ours ${x} table ${y}`);
      if (c.pc !== r.w.pc) diffs.push(`nextPC ours ${c.pc.toString(16)} table ${r.w.pc.toString(16)}`);
      for (const d of diffs) { const e = bad[`${label(code)}|${d.split(' ')[0]}`] ??= { n: 0, ex: d }; e.n++; }
    }
  });
  const keys = Object.keys(bad);
  console.log(`${n} runs over ${EXPAND.length} opcodes, ${seen.size} of ${new Set(blocks.map((b) => b.name)).size} blocks exercised, ${keys.length} mismatch classes`);
  console.log(`not exercised: ${[...new Set(blocks.map((b) => b.name))].filter((b) => !seen.has(b)).join(' ; ')}`);
  const two = Object.entries(lengths).filter(([, v]) => v.size > 1);
  console.log(`${two.length} opcodes seen with both outcomes: ${two.filter(([k]) => !/^(DD|FD)/.test(k)).map(([k, v]) => `${k}=${[...v].sort((a, b) => a - b).join('/')}`).join(' ')}`);
  for (const k of keys.filter((x) => !process.argv[5] || new RegExp(process.argv[5]).test(x)).slice(0, 60)) console.log(`${k} x${bad[k].n}: ${bad[k].ex}`);
}
