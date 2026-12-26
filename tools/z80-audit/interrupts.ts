/**
 * Interrupt behaviour, chip against core.
 *   tsx interrupts.ts <Z80Explorer dir> scenarios
 *   tsx interrupts.ts <Z80Explorer dir> after-every <shard> <shards> <variants>
 *   tsx interrupts.ts <Z80Explorer dir> im0 <shard> <shards> <variants>   every byte on the bus in IM 0
 *   tsx interrupts.ts <Z80Explorer dir> ack-bus                           address bus through each acknowledge
 */
import { Chip, type Access, type Regs } from './chip.ts';
import { Pair, rng, showAccess, type Setup } from './harness.ts';

const [dir, mode, a1, a2, a3] = process.argv.slice(2);
const pair = new Pair(new Chip(dir));

interface Scenario {
  name: string; code: number[]; im?: 0 | 1 | 2; ei?: boolean; vector?: number;
  /** T-state at which the line goes low; INT stays low until acknowledged. */
  int?: number; nmi?: number; steps: number; setup?: Partial<Setup>; at66?: number[]; at38?: number[]; poke?: [number, number[]][];
}

function run(s: Scenario, base: Setup, image: Uint8Array) {
  const st: Setup = { ...base, im: s.im ?? 1, ei: s.ei ?? true, ...s.setup };
  s.code.forEach((b, i) => { image[(st.pc + i) & 0xFFFF] = b; });
  pair.start(image, st);
  const { chip, ours } = pair;
  const poke = (a: number, bytes: number[]) => bytes.forEach((b, i) => { chip.mem[(a + i) & 0xFFFF] = b; ours.mem[(a + i) & 0xFFFF] = b; });
  poke(0x38, s.at38 ?? [0x37, 0xF5, 0x00]);         // SCF : PUSH AF, so the hidden Q latch shows
  poke(0x66, s.at66 ?? [0x37, 0xF5, 0x00]);
  s.poke?.forEach(([a, b]) => poke(a, b));
  const vector = s.vector ?? 0xFF;
  chip.vector = vector;

  // Ours, driven as the machines do: finish an instruction, then offer the lines.
  let t = 0;
  let nmi = s.nmi, int = s.int;
  const mine: Access[] = [];
  const add = (r: { accesses: Access[]; tStates: number }) => { for (const a of r.accesses) mine.push({ ...a, t: a.t + t }); t += r.tStates; };
  for (let i = 0; i < s.steps; i++) {
    add(ours.step());
    if (nmi !== undefined && t > nmi) { nmi = undefined;
      const r = ours.run(() => ours.cpu.nmi());
      r.accesses[0].kind = 'M1'; // the discarded read; the fetch counter does not tag it
      add(r);
    }
    else if (int !== undefined && t > int) {
      const pc = ours.cpu.pc;
      let taken = 0;
      const r = ours.run(() => { taken = ours.cpu.interruptWithVector(vector); });
      if (taken) { mine.push({ kind: 'IA', addr: pc, data: vector, t }); add(r); int = undefined; }
    }
  }
  const end = t;

  // Chip: T1 of the first instruction has already run.
  const theirs: Access[] = [{ ...chip.accesses.at(-1)!, t: 0 }];
  chip.mark();
  chip.t = 1;
  let acked = false;
  const low = (at: number | undefined, now: number) => at !== undefined && now >= at;
  for (let now = 1; now <= end; now++) {
    chip.pin('_nmi', !low(s.nmi, now));
    chip.pin('_int', !(low(s.int, now) && !acked));
    chip.tick();
    const ack = chip.accesses.find((a) => a.kind === 'IA');
    if (ack) acked = true;
    if (ack && s.im === 0 && chip.t > ack.t + 3) chip.vector = 0xFF; // one byte per interrupt
  }
  for (const a of chip.accesses) theirs.push(a.kind === 'IA' ? { ...a, t: a.t - 2 } : a);
  if (s.im === 0) { // our core has no hook for the acknowledge that follows a prefix
    const first = theirs.findIndex((a) => a.kind === 'IA');
    for (let i = theirs.length - 1; i > first; i--) if (theirs[i].kind === 'IA') theirs.splice(i, 1);
  }
  // The chip has just begun the next instruction if both sides agree on time.
  const last = theirs.pop()!;
  const cr: Regs = chip.peekRegs(2).regs;
  const or = ours.regs();
  const diffs: string[] = [];
  if (last.kind !== 'M1' || last.t !== end) { diffs.push(`next fetch: ours @${end} ${or.pc.toString(16)}, chip last ${showAccess(last)}`); theirs.push(last); }
  else if (last.addr !== or.pc) diffs.push(`pc ours ${or.pc.toString(16)} chip ${last.addr.toString(16)}`);
  const so = mine.map(showAccess), sc = theirs.map(showAccess);
  for (let i = 0; i < Math.max(so.length, sc.length); i++) {
    if (so[i] !== sc[i]) { diffs.push(`bus from #${i}: ours ${so.slice(i, i + 5).join(' ')}  |  chip ${sc.slice(i, i + 5).join(' ')}`); break; }
  }
  for (const k of Object.keys(or) as (keyof Regs)[]) {
    if (k === 'pc' || k === 'r') continue;
    if (or[k] !== cr[k]) diffs.push(`${k} ours ${or[k].toString(16)} chip ${cr[k].toString(16)}`);
  }
  return { diffs, mine: so, theirs: sc };
}

const base: Setup = { af: 0x12D7, bc: 0x0003, de: 0x9000, hl: 0xA000, af_: 0, bc_: 0, de_: 0, hl_: 0, ix: 0xB000, iy: 0xB100, sp: 0xC100, wz: 0, i: 0x80, r: 0x10, im: 1, ei: true, pc: 0x4000 };

if (mode === 'scenarios') {
  const N = 0x00;
  const list: Scenario[] = [
    { name: 'IM1 INT during NOP', code: [N, N, N], int: 1, steps: 4 },
    { name: 'IM2 INT, vector FF (odd)', code: [N, N, N], im: 2, int: 1, steps: 3, poke: [[0x80FF, [0x34, 0x12]]] },
    { name: 'IM2 INT, vector 40', code: [N, N, N], im: 2, vector: 0x40, int: 1, steps: 3, poke: [[0x8040, [0x34, 0x12]]] },
    { name: 'IM0 INT, bus FF (RST 38)', code: [N, N, N], im: 0, int: 1, steps: 3 },
    { name: 'IM0 INT, bus D7 (RST 10)', code: [N, N, N], im: 0, vector: 0xD7, int: 1, steps: 3, poke: [[0x10, [0x37, 0xF5]]] },
    { name: 'IM0 INT, bus 3C (INC A)', code: [N, N, N], im: 0, vector: 0x3C, int: 1, steps: 3 },
    { name: 'EI then NOP, INT held', code: [0xFB, N, N, N], ei: false, int: 1, steps: 4 },
    { name: 'EI EI EI NOP, INT held', code: [0xFB, 0xFB, 0xFB, N, N], ei: false, int: 1, steps: 6 },
    { name: 'EI then DI, INT held', code: [0xFB, 0xF3, N, N], ei: false, int: 1, steps: 4 },
    { name: 'DI, INT arrives during it', code: [0xF3, N, N, N], int: 1, steps: 3 },
    { name: 'EI already enabled, INT during EI', code: [0xFB, N, N, N], int: 1, steps: 4 },
    { name: 'NMI during EI', code: [0xFB, N, N, N], ei: false, nmi: 1, steps: 3 },
    { name: 'NMI during DI', code: [0xF3, N, N, N], nmi: 1, steps: 3 },
    { name: 'NMI during NOP', code: [N, N, N], nmi: 1, steps: 3 },
    { name: 'NMI and INT together', code: [N, N, N], nmi: 1, int: 1, steps: 4 },
    { name: 'HALT, then INT', code: [0x76, N, N], int: 13, steps: 6 },
    { name: 'HALT, then NMI', code: [0x76, N, N], nmi: 13, steps: 6 },
    { name: 'HALT with DI, INT ignored', code: [0x76, N, N], ei: false, int: 13, steps: 8 },
    { name: 'LD A,I then INT (P/V)', code: [0xED, 0x57, N, N], int: 1, steps: 3 },
    { name: 'LD A,R then INT (P/V)', code: [0xED, 0x5F, N, N], int: 1, steps: 3 },
    { name: 'LD A,I : NOP then INT', code: [0xED, 0x57, N, N], int: 10, steps: 4 },
    { name: 'LD A,I then NMI (P/V)', code: [0xED, 0x57, N, N], nmi: 1, steps: 3 },
    { name: 'DD run then NOP, INT held', code: [0xDD, 0xFD, 0xDD, N, N], int: 1, steps: 3 },
    { name: 'DD run then NOP, NMI', code: [0xDD, 0xFD, 0xDD, N, N], nmi: 1, steps: 3 },
    { name: 'LDIR mid-run, INT', code: [0xED, 0xB0, N, N], int: 5, steps: 3 },
    { name: 'CPIR mid-run, INT', code: [0xED, 0xB1, N, N], int: 5, steps: 3 },
    { name: 'INIR mid-run, INT', code: [0xED, 0xB2, N, N], int: 5, steps: 3, setup: { bc: 0x0520 } },
    { name: 'OTIR mid-run, NMI', code: [0xED, 0xB3, N, N], nmi: 5, steps: 3, setup: { bc: 0x0520 } },
    ...[0x45, 0x4D, 0x55, 0x5D, 0x65, 0x6D, 0x75, 0x7D].map((op): Scenario => ({
      name: `NMI handler ED ${op.toString(16).toUpperCase()}, INT held (IFF1=0, IFF2=1)`, code: [N, N, N, N, N], nmi: 1, int: 5, steps: 6, at66: [0xED, op],
    })),
    { name: 'RETN with IFF1=IFF2=1, INT held', code: [0xED, 0x45, N, N], int: 1, steps: 3, poke: [[0xC100, [0x00, 0x50]], [0x5000, [N, N, N]]] },
    { name: 'RETI with IFF1=IFF2=1, INT held', code: [0xED, 0x4D, N, N], int: 1, steps: 3, poke: [[0xC100, [0x00, 0x50]], [0x5000, [N, N, N]]] },
    { name: 'NMI handler LD A,I (IFF2 kept)', code: [N, N, N], nmi: 1, steps: 4, at66: [0xED, 0x57, N, N] },
    { name: 'POP AF : SCF', code: [0xF1, 0x37, N], steps: 2, ei: false, poke: [[0xC100, [0x00, 0x00]]] },
    { name: "EX AF,AF' : SCF", code: [0x08, 0x37, N], steps: 2, ei: false },
  ];
  let bad = 0;
  for (const s of list) {
    const r = run(s, base, new Uint8Array(0x10000));
    if (r.diffs.length) bad++;
    console.log(`${r.diffs.length ? 'DIFF' : 'same'}  ${s.name}`);
    if (r.diffs.length) { r.diffs.forEach((d) => console.log(`        ${d}`)); console.log(`        ours ${r.mine.join(' ')}\n        chip ${r.theirs.join(' ')}`); }
  }
  console.log(`${list.length} scenarios, ${bad} differ`);
} else if (mode === 'im0') {
  const shard = +a1, shards = +a2, variants = +a3;
  const hx = (x: number) => x.toString(16).padStart(2, '0').toUpperCase();
  let n = 0, bad = 0;
  for (let op = shard; op < 256; op += shards) {
    for (let v = 0; v < variants; v++) {
      const r = rng(op * 977 + v * 31);
      const image = new Uint8Array(0x10000);
      for (let k = 0; k < 0x10000; k++) image[k] = r();
      const w = () => 0x1000 + (r() % 0xE000);
      const st: Setup = { af: r() & 0xFFFF, bc: r() & 0xFFFF, de: w(), hl: w(), af_: 0x1234, bc_: 0x5678, de_: 0x9ABC, hl_: 0xDEF0, ix: w(), iy: w(), sp: w(), wz: 0, i: 0x20 + (r() % 0xC0), r: r() & 0xFF, im: 0, ei: true, pc: 0x0200 + (r() % 0xF000) };
      const res = run({ name: '', code: [0x00], im: 0, vector: op, int: 1, steps: 3 }, st, image);
      n++;
      if (res.diffs.length === 0) continue;
      bad++;
      const at = [1, 2, 3, 4].map((k) => hx(image[(st.pc + k) & 0xFFFF])).join(' ');
      console.log(`bus ${hx(op)}, memory at PC ${at}: ${res.diffs.join('; ')}`);
    }
  }
  console.log(`${n} cases, ${bad} differ`);
} else if (mode === 'ack-bus') {
  for (const [name, im, line] of [['NMI', 1, '_nmi'], ['INT IM 0', 0, '_int'], ['INT IM 1', 1, '_int'], ['INT IM 2', 2, '_int']] as const) {
    pair.start(new Uint8Array(0x10000), { ...base, im });
    const { chip } = pair;
    chip.pin(line, false);
    const seen: string[] = [];
    for (let t = 1; t < 22; t++) seen.push(`${t - 4}:${chip.tick().ab.toString(16).padStart(4, '0')}`);
    chip.pin(line, true);
    console.log(`${name.padEnd(9)} I:R before ${'80' + (base.r + 1).toString(16)}  ${seen.slice(3, 16).join(' ')}`);
  }
} else {
  const shard = +a1, shards = +a2, variants = +a3;
  const hits: Record<string, { n: number; ex: string }> = {};
  let n = 0, i = 0;
  for (const pre of [[], [0xDD], [0xFD], [0xCB], [0xED], [0xDD, 0xCB, 5], [0xFD, 0xCB, 5]]) {
    for (let op = 0; op < 256; op++) {
      if (pre.length < 2 && pre[0] !== 0xCB && pre[0] !== 0xED && [0xCB, 0xDD, 0xED, 0xFD].includes(op)) continue;
      if (i++ % shards !== shard) continue;
      for (let v = 0; v < variants; v++) {
        for (const line of ['int', 'nmi'] as const) {
          const r = rng(i * 977 + v * 31 + (line === 'int' ? 0 : 7));
          const image = new Uint8Array(0x10000);
          for (let k = 0; k < 0x10000; k++) image[k] = r();
          const w = () => 0x1000 + (r() % 0xE000);
          const st: Setup = { af: r() & 0xFFFF, bc: r() & 0xFFFF, de: w(), hl: w(), af_: 0x1234, bc_: 0x5678, de_: 0x9ABC, hl_: 0xDEF0, ix: w(), iy: w(), sp: w(), wz: 0, i: 0x20 + (r() % 0xC0), r: r() & 0xFF, im: 1, ei: true, pc: 0x0200 + (r() % 0xF000) };
          const im = (1 + (r() & 1)) as 1 | 2;
          const res = run({ name: '', code: [...pre, op], im, [line]: 1, steps: 2 }, st, image);
          n++;
          const hx = (x: number) => x.toString(16).padStart(2, '0').toUpperCase();
          for (const d of res.diffs) {
            const h = hits[`${line}|${d.split(' ')[0]}`] ??= { n: 0, ex: '' };
            h.n++;
            if (h.n <= 12) h.ex += `\n    ${[...pre, op].map(hx).join(' ')} im${im}: ${d}`;
          }
        }
      }
    }
  }
  console.log(JSON.stringify({ n, hits }));
}
