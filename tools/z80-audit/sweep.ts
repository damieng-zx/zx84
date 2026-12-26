/**
 * Differential sweep: every opcode of every prefix table, then random code.
 *   tsx sweep.ts <Z80Explorer dir> <shard> <shards> <variants> <fuzz cases> [seed]
 * Prints one JSON line: counts, and mismatches grouped by opcode and field.
 */
import { Chip } from './chip.ts';
import { Pair, rng, type Setup } from './harness.ts';

const [dir, shardS, shardsS, variantsS, fuzzS, seedS] = process.argv.slice(2);
const shard = +shardS, shards = +shardsS, variants = +variantsS, fuzz = +fuzzS, seed = +(seedS ?? 1);
const pair = new Pair(new Chip(dir));
// Planted faults, to prove the harness notices. AUDIT_FAULT=<name>.
const cpu = pair.ours.cpu;
switch (process.env.AUDIT_FAULT) {
  case 'xy': { const f = cpu.cp8; cpu.cp8 = function (v) { f.call(this, v); this.f = (this.f & ~0x28) | ((this.a - v) & 0x28); }; break; }
  case 'q': { const f = cpu.inc8; cpu.inc8 = function (v) { const x = f.call(this, v); this._qReg = 0; return x; }; break; }
  case 'wz': { const f = cpu.add16; cpu.add16 = function (a, b) { const x = f.call(this, a, b); this.memptr = a; return x; }; break; }
  case 'order': cpu.push16 = function (v) { this.sp = (this.sp - 2) & 0xFFFF; this.write16(this.sp, v); }; break;
  case 'r': { const f = cpu.executeCB; cpu.executeCB = function () { f.call(this); this.r = (this.r & 0x80) | ((this.r - 1) & 0x7F); }; break; }
}
const EDGE = [0x0000, 0x0001, 0x0100, 0x0101, 0x7FFF, 0x8000, 0xFFFF, 0xFFFE, 0x00FF, 0x0FFF, 0x2800, 0xD7FF];

interface Hit { n: number; ours: string; chip: string; ctx: string }
const found: Record<string, Hit> = {};
let steps = 0;
let cases = 0;
const covered = new Set<string>();

function name(b: number[]): string {
  const h = (v: number) => v.toString(16).padStart(2, '0').toUpperCase();
  let i = 0;
  while ((b[i] === 0xDD || b[i] === 0xFD) && (b[i + 1] === 0xDD || b[i + 1] === 0xFD) && i < b.length - 5) i++;
  const p = b.slice(i);
  const chain = i ? 'chain+' : '';
  if (p[0] === 0xDD || p[0] === 0xFD) {
    if (p[1] === 0xCB) return `${chain}${h(p[0])}CB ${h(p[3])}`;
    if (p[1] === 0xED) return `${chain}${h(p[0])}ED ${h(p[2])}`;
    return `${chain}${h(p[0])} ${h(p[1])}`;
  }
  return p[0] === 0xCB || p[0] === 0xED ? `${h(p[0])} ${h(p[1])}` : h(p[0]);
}

function setup(r: () => number): Setup {
  const v = () => (r() % 3 === 0 ? EDGE[r() % EDGE.length] : r() & 0xFFFF);
  return {
    af: v(), bc: v(), de: v(), hl: v(), af_: v(), bc_: v(), de_: v(), hl_: v(), ix: v(), iy: v(), sp: v(), wz: 0,
    i: r() & 0xFF, r: r() & 0xFF, im: (r() % 3) as 0 | 1 | 2, ei: (r() & 1) === 1, pc: 0x0100 + (r() % 0xFE00),
  };
}

function runCase(r: () => number, code: number[], n: number): void {
  const image = new Uint8Array(0x10000);
  for (let i = 0; i < 0x10000; i += 4) { const x = r(); image[i] = x; image[i + 1] = x >> 8; image[i + 2] = x >> 16; image[i + 3] = x >>> 24; }
  const s = setup(r);
  code.forEach((b, i) => { image[(s.pc + i) & 0xFFFF] = b; });
  pair.start(image, s);
  cases++;
  let prev = 'start';
  for (let i = 0; i < n; i++) {
    const pc = pair.ours.cpu.pc;
    const bytes = Array.from({ length: 12 }, (_, k) => pair.ours.mem[(pc + k) & 0xFFFF]);
    const halted = pair.ours.cpu.halted;
    const before = pair.ours.regs();
    const res = pair.step();
    steps++;
    const op = halted ? 'halted' : name(bytes);
    covered.add(op);
    for (const d of res.diffs) {
      const key = `${op}|${d.field}`;
      const hit = found[key] ??= { n: 0, ours: d.ours, chip: d.chip, ctx: `after ${prev}; ${Object.entries(before).map(([k, x]) => `${k}=${x.toString(16)}`).join(' ')}` };
      hit.n++;
    }
    // Once state has diverged the next instructions prove nothing.
    if (res.diffs.some((d) => d.field !== 'internalLow' && d.field !== 'internal' && d.field !== 'rawaddr')) return;
    prev = op;
    if (halted) return;
  }
}

const list: number[][] = [];
for (let op = 0; op < 256; op++) {
  if (![0xCB, 0xDD, 0xED, 0xFD].includes(op)) list.push([op], [0xDD, op], [0xFD, op]);
  list.push([0xCB, op], [0xED, op], [0xDD, 0xCB, -1, op], [0xFD, 0xCB, -1, op]);
}
list.forEach((code, i) => {
  if (i % shards !== shard) return;
  for (let v = 0; v < variants; v++) {
    const r = rng(seed * 1_000_003 + i * 131 + v);
    const bytes = code.map((b) => (b < 0 ? r() & 0xFF : b));
    // Follow with SCF or CCF: it exposes the hidden Q latch the instruction left behind.
    if (v % 2 === 0 && code[0] !== 0x76) {
      const probe = v % 4 === 0 ? 0x37 : 0x3F;
      while (bytes.length < 6) bytes.push(probe);
    }
    runCase(r, bytes, 3);
  }
});
for (let i = shard; i < fuzz; i += shards) runCase(rng(seed * 7_000_003 + i), [], 25);
console.log(JSON.stringify({ shard, cases, steps, covered: [...covered], found }));
