/**
 * The MCP side of the beam log (docs/beam-debug-mcp-spec.md): arming a
 * machine's `BeamLog`, packing register snapshots into its entries, and turning
 * entries into text. The log itself, and the producers that fill it, live in
 * the machine (`src/debug/beam-log.ts`); this module only arms, filters and
 * formats.
 */

import {
  BeamLog, parseBeamRange, BEAM_DL, BEAM_DMA, BEAM_EFF, BEAM_IO, BEAM_IRQ, BEAM_PC, BEAM_KIND_NAMES,
  DL_FETCH, DL_VISIBLE, IRQ_CRITIC, IRQ_I_SET, type BeamEntry, type BeamInfo,
} from '../src/debug/beam-log.ts';
import type { Machine } from '../src/machines/machine.ts';
import { hex8 as h8, hex16 as h16 } from '../src/utils/hex.ts';

/** Why a machine could not be armed. */
export const NO_BEAM = 'This machine has no beam position to report (beam logging is not supported on it yet).';

/**
 * Make sure the machine has a beam log, and set its capture filters when the
 * caller gave any. Returns null on a machine that cannot report a beam.
 * Filters stay as they are when neither argument is given.
 */
export function armBeamLog(spec: Machine, frames?: string, lines?: string): BeamLog | null {
  const info = spec.beamInfo();
  if (info === null) return null;
  if (spec.beamLog === null) spec.beamLog = new BeamLog();
  if (frames !== undefined || lines !== undefined) {
    spec.beamLog.setFilter(parseBeamRange(frames), parseBeamRange(lines), info.cyclesPerLine);
  }
  return spec.beamLog;
}

// ── Trap labels ─────────────────────────────────────────────────────────────

/** `pc` entries carry their trap's label as an index into this table. */
const labels: string[] = [];
const labelIds = new Map<string, number>();

export function labelId(label: string): number {
  let id = labelIds.get(label);
  if (id === undefined) {
    id = labels.length;
    labels.push(label);
    labelIds.set(label, id);
  }
  return id;
}

// ── Register snapshots ──────────────────────────────────────────────────────

/** Entry flag: the entry carries a register snapshot. */
export const FLAG_REGS = 1;

/**
 * Pack the CPU's registers into the four words a `pc` entry has room for.
 * 6502: A, X, Y, SP in the first word, P in the second. 6809: D (A high) and
 * X, then Y and U, then S with DP and CC above it. 8048: A, PSW, T and P1, then
 * R0-R3, then R4-R7. TMS9900: WP and ST, then R0 to R4 and R11 (its other
 * registers are not captured). Z80: AF and BC, DE and HL, IX and IY, then SP with I and
 * IM above it (the shadow set is not captured).
 */
export function packRegs(spec: Machine): [number, number, number, number] {
  const dbg = spec.services.debug;
  const g = (n: string): number => dbg.getReg(n) ?? 0;
  if (dbg.cpuFamily === 'm6502') {
    return [(g('A') | (g('X') << 8) | (g('Y') << 16) | (g('S') << 24)) | 0, g('P'), 0, 0];
  }
  if (dbg.cpuFamily === 'm6809') {
    return [
      (g('D') | (g('X') << 16)) | 0,
      (g('Y') | (g('U') << 16)) | 0,
      (g('S') | (g('DP') << 16) | (g('CC') << 24)) | 0,
      0,
    ];
  }
  if (dbg.cpuFamily === 'tms9900') {
    return [
      (g('WP') | (g('ST') << 16)) | 0,
      (g('R0') | (g('R1') << 16)) | 0,
      (g('R2') | (g('R3') << 16)) | 0,
      (g('R4') | (g('R11') << 16)) | 0,
    ];
  }
  if (dbg.cpuFamily === 'mcs48') {
    const pack = (a: string, b: string, c: string, d: string): number =>
      g(a) | (g(b) << 8) | (g(c) << 16) | (g(d) << 24);
    return [pack('A', 'PSW', 'T', 'P1'), pack('R0', 'R1', 'R2', 'R3'), pack('R4', 'R5', 'R6', 'R7'), 0];
  }
  return [
    (g('AF') | (g('BC') << 16)) | 0,
    (g('DE') | (g('HL') << 16)) | 0,
    (g('IX') | (g('IY') << 16)) | 0,
    (g('SP') | ((g('I') & 0xFF) << 16) | ((g('IM') & 0x03) << 24)) | 0,
  ];
}

function formatRegs(spec: Machine, e: BeamEntry): string {
  if (spec.services.debug.cpuFamily === 'm6502') {
    const a = e.regLo & 0xFF, x = (e.regLo >>> 8) & 0xFF, y = (e.regLo >>> 16) & 0xFF, s = (e.regLo >>> 24) & 0xFF;
    return `[A=${h8(a)} X=${h8(x)} Y=${h8(y)} SP=${h8(s)} P=${h8(e.regHi & 0xFF)}]`;
  }
  if (spec.services.debug.cpuFamily === 'm6809') {
    const d = e.regLo & 0xFFFF, x = (e.regLo >>> 16) & 0xFFFF, y = e.regHi & 0xFFFF, u = (e.regHi >>> 16) & 0xFFFF;
    const s = e.regX0 & 0xFFFF, dp = (e.regX0 >>> 16) & 0xFF, cc = (e.regX0 >>> 24) & 0xFF;
    return `[A=${h8(d >> 8)} B=${h8(d & 0xFF)} X=${h16(x)} Y=${h16(y)} U=${h16(u)} S=${h16(s)} DP=${h8(dp)} CC=${h8(cc)}]`;
  }
  if (spec.services.debug.cpuFamily === 'tms9900') {
    const lo = (v: number): string => h16(v & 0xFFFF), hi = (v: number): string => h16((v >>> 16) & 0xFFFF);
    return `[WP=${lo(e.regLo)} ST=${hi(e.regLo)} R0=${lo(e.regHi)} R1=${hi(e.regHi)} R2=${lo(e.regX0)} ` +
      `R3=${hi(e.regX0)} R4=${lo(e.regX1)} R11=${hi(e.regX1)}]`;
  }
  if (spec.services.debug.cpuFamily === 'mcs48') {
    const byte = (word: number, i: number): string => h8((word >>> (i * 8)) & 0xFF);
    const bank = [0, 1, 2, 3, 4, 5, 6, 7].map(i => byte(i < 4 ? e.regHi : e.regX0, i & 3)).join(' ');
    return `[A=${byte(e.regLo, 0)} R=${bank} PSW=${byte(e.regLo, 1)} T=${byte(e.regLo, 2)} P1=${byte(e.regLo, 3)}]`;
  }
  const af = e.regLo & 0xFFFF, bc = (e.regLo >>> 16) & 0xFFFF, de = e.regHi & 0xFFFF, hl = (e.regHi >>> 16) & 0xFFFF;
  const ix = e.regX0 & 0xFFFF, iy = (e.regX0 >>> 16) & 0xFFFF;
  const sp = e.regX1 & 0xFFFF, i = (e.regX1 >>> 16) & 0xFF, im = (e.regX1 >>> 24) & 0x03;
  return `[AF=${h16(af)} BC=${h16(bc)} DE=${h16(de)} HL=${h16(hl)} IX=${h16(ix)} IY=${h16(iy)} SP=${h16(sp)} I=${h8(i)} IM=${im}]`;
}

// ── Reading ─────────────────────────────────────────────────────────────────

export interface BeamReadOptions {
  offset: number;
  limit: number;
  /** Show the raw `t` as well as line and cycle. */
  showT: boolean;
  /** Count lines from the first display line instead of the frame start. */
  relDisplay: boolean;
  /** Only these kinds (names from BEAM_KIND_NAMES), or all. */
  kinds?: Set<number>;
}

/** Split `t` into line and cycle, optionally measured from the display start.
 *  A machine whose lines are not a whole number of cycles (the BBC splits its
 *  frame evenly) gets the whole cycle the line has reached. */
export function lineCycle(t: number, info: BeamInfo, relDisplay: boolean): { line: number; cycle: number } {
  const base = relDisplay ? t - info.displayStart : t;
  const line = Math.floor(base / info.cyclesPerLine);
  return { line, cycle: Math.floor(base - line * info.cyclesPerLine) };
}

/** A cycle count for text: whole, or to two places when a line is not a
 *  whole number of cycles. */
export function cyclesText(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

/** A header saying what the numbers mean on this machine. */
export function beamHeader(spec: Machine, log: BeamLog, opts: { relDisplay: boolean }): string {
  const info = spec.beamInfo();
  const lines = [`Beam log: ${log.length} entries held (capacity ${log.capacity}, dropped ${log.dropped}).`];
  if (info) {
    const { line: dl, cycle: dc } = lineCycle(info.displayStart, info, false);
    lines.push(
      `frame = frames completed since reset; line/cycle derived from t (cycles since frame start): ` +
      `${cyclesText(info.cyclesPerLine)} cycles/line, ${info.linesPerFrame} lines/frame; display starts at t=${info.displayStart} ` +
      `(line ${dl}, cycle ${dc})` +
      (opts.relDisplay ? '; line 0 = first display line.' : '.'));
    if (info.note) lines.push(`Note: ${info.note}.`);
  }
  if (spec.kind === 'atari') {
    lines.push('Atari: cycle 0 = the missile DMA slot at the start of the line, as in the Altirra manual. DMA takes its ' +
      'cycles where the manual puts them, and a WSYNC releases the CPU at cycle 105 (its next instruction counts from 104).');
  }
  if (info?.accessNote) {
    lines.push(info.accessNote);
  } else if (spec.services.debug.cpuFamily === 'm6502') {
    lines.push('6502 accesses: opcode and operand fetches, loads, stores and read-modify-write reads are stamped on ' +
      'their own cycle of the instruction; stack, vector and interrupt-entry accesses on its last.');
  } else if (spec.services.debug.cpuFamily === 'm6809') {
    lines.push('6809 accesses are stamped on their own bus cycle (the core counts each one as it makes it).');
  } else if (spec.services.debug.cpuFamily === 'mcs48') {
    lines.push('8048 cycles are machine cycles (15 clocks); a MOVX is stamped on the second cycle of its instruction, ' +
      'which makes the access.');
  } else if (spec.services.debug.cpuFamily === 'tms9900') {
    lines.push('TMS9900 accesses are stamped on the clock they start on, before any wait states of their own.');
  } else {
    lines.push('Z80 accesses are stamped at about the start of their machine cycle (the core counts each one as it goes).');
  }
  return lines.join('\n');
}

export function formatEntry(spec: Machine, e: BeamEntry, opts: BeamReadOptions): string {
  const info = spec.beamInfo();
  const { line, cycle } = info ? lineCycle(e.t, info, opts.relDisplay) : { line: 0, cycle: e.t };
  const stamp = `${e.frame} ${line} ${cycle}${opts.showT ? ` t=${e.t}` : ''}`;
  switch (e.kind) {
    case BEAM_PC: {
      const label = labels[e.addr] ?? '';
      const regs = (e.flags & FLAG_REGS) ? ` ${formatRegs(spec, e)}` : '';
      return `${stamp} ${h16(e.pc)} ${label}${regs}`;
    }
    case BEAM_IO: {
      const port = (e.flags & 2) !== 0;
      const write = (e.flags & 1) !== 0;
      return `${stamp} ${h16(e.pc)} ${h16(e.addr)} ${h8(e.value & 0xFF)} ${port ? (write ? 'out' : 'in') : (write ? 'w' : 'r')}`;
    }
    case BEAM_IRQ: {
      const nmi = (e.flags & 1) !== 0;
      const depth = e.flags >> 8;
      const kind = nmi ? 'NMI' : 'IRQ';
      if ((e.flags & 2) === 0) {
        const detail = spec.kind === 'atari' ? ` ${atariIrqType(nmi, e.value)}` : '';
        const skip = (e.flags & IRQ_CRITIC) !== 0 ? ' [deferred VBI skipped: CRITIC set]'
          : (e.flags & IRQ_I_SET) !== 0 ? ' [deferred VBI skipped: interrupted code had I set]' : '';
        return `${stamp} ${kind} enter${detail} handler=${h16(e.addr)} from=${h16(e.pc)} depth=${depth}${skip}`;
      }
      const entered = info ? lineCycle(e.regHi, info, opts.relDisplay) : { line: 0, cycle: e.regHi };
      return `${stamp} ${kind} end handler=${h16(e.addr)} to=${h16(e.pc)} cost=${e.value} cycles depth=${depth} ` +
        `(entered ${e.regLo} ${entered.line} ${entered.cycle})`;
    }
    case BEAM_DL: {
      if ((e.flags & DL_FETCH) !== 0) return `${stamp} dl fetch at=${h16(e.pc)} ${describeDlInstruction(e.value, e.addr)}`;
      return `${stamp} dl write ${h16(e.addr)}=${h8(e.value & 0xFF)} pc=${h16(e.pc)}` +
        ((e.flags & DL_VISIBLE) !== 0 ? ' VISIBLE: the display list restarts mid-frame' : '');
    }
    case BEAM_DMA:
      return `${stamp} dma total=${e.value} refresh=${e.regHi} dl=${e.regLo & 0xFF} screen=${(e.regLo >>> 8) & 0xFF} ` +
        `glyph=${(e.regLo >>> 16) & 0xFF} pm=${(e.regLo >>> 24) & 0xFF}`;
    case BEAM_EFF: return `${stamp} ${describeEffective(e)}`;
    default:
      return `${stamp} ${BEAM_KIND_NAMES[e.kind] ?? `kind${e.kind}`} pc=${h16(e.pc)} addr=${h16(e.addr)} value=${e.value} flags=${e.flags}`;
  }
}

const COLOUR_NAMES: Readonly<Record<number, string>> = {
  0x16: 'COLPF0', 0x17: 'COLPF1', 0x18: 'COLPF2', 0x19: 'COLPF3', 0x1A: 'COLBK',
};
const WIDTH_NAMES = ['none', 'narrow', 'normal', 'wide'];

/** The Atari register ids an `eff` entry can carry (the entry's addr). */
export const EFF_DMACTL = 0x20;
export const EFF_HSCROL = 0x24;
/** Pixels in a line of the Atari's picture: a cut past them shows on the next line. */
const ATARI_SCREEN_WIDTH = 336;

/** An `eff` entry in words: what the renderer or ANTIC decided for a register. */
export function describeEffective(e: BeamEntry): string {
  if (e.addr === EFF_HSCROL) {
    const source = (e.flags & 1) !== 0 ? `write at cycle ${e.regLo & 0xFFFF}` : 'carried from before the line';
    const late = e.flags >> 8;
    const lateText = late > 0
      ? ` late: ${late} write(s) after cycle ${e.regLo >>> 16}, the last ${h8(e.regHi & 0xFF)} at cycle ${e.regHi >>> 8}; takes effect next line`
      : '';
    return `HSCROL=${(e.value & 0x0F).toString(16).toUpperCase()} (${source})${lateText}`;
  }
  if (e.addr === EFF_DMACTL) {
    const was = e.regHi !== e.value ? `, was ${h8(e.regHi)}` : '';
    const late = (e.flags & 1) !== 0
      ? `; late: the register is ${h8(e.regLo & 0xFF)} by the end of the line, a write after ANTIC sampled it (cycle 16)`
      : '';
    return `DMACTL=${h8(e.value & 0xFF)} playfield ${WIDTH_NAMES[e.value & 3]} for the line${was}${late}`;
  }
  const colour = COLOUR_NAMES[e.addr];
  if (colour !== undefined) {
    const cycle = e.flags >> 8;
    const x = e.regLo;
    const from = x <= 8 ? 'the first pixel of the line'
      : x >= ATARI_SCREEN_WIDTH ? 'the next line'
        : `pixel x=${x} (colour clock ${48 + (x - 8) / 2})`;
    return `${colour}=${h8(e.value & 0xFF)} (was ${h8(e.regHi & 0xFF)}) written at cycle ${cycle}, drawn from ${from}`;
  }
  return `eff addr=${h16(e.addr)} value=${e.value}`;
}

/** `regs` for the summary: a comma list of hscrol, dmactl, colour (= colbk and
 *  colpf) or one colour register by name; null = all. */
export function effFilter(regs: string | undefined): ((addr: number) => boolean) | null {
  if (!regs) return null;
  const want = new Set(regs.toLowerCase().split(/[s,]+/).filter(Boolean));
  return (addr: number): boolean => {
    if (addr === EFF_HSCROL) return want.has('hscrol');
    if (addr === EFF_DMACTL) return want.has('dmactl');
    const name = COLOUR_NAMES[addr];
    return name !== undefined && (want.has('colour') || want.has('color') || want.has(name.toLowerCase()));
  };
}

/** Atari: what raised an interrupt, from the status register at entry (NMIST
 *  for an NMI; POKEY's IRQST, active low, for an IRQ). */
export function atariIrqType(nmi: boolean, status: number): string {
  if (nmi) {
    if ((status & 0x20) !== 0) return 'RESET';
    if ((status & 0x40) !== 0) return 'VBI';
    if ((status & 0x80) !== 0) return 'DLI';
    return 'NMI?';
  }
  const pending = ~status & 0xFF;
  const names: [number, string][] = [
    [0x80, 'BREAK'], [0x40, 'KEY'], [0x20, 'SERIN'], [0x10, 'SEROUT'], [0x08, 'SERDONE'],
    [0x04, 'TIMER4'], [0x02, 'TIMER2'], [0x01, 'TIMER1'],
  ];
  const hit = names.filter(([bit]) => (pending & bit) !== 0).map(([, n]) => n);
  return hit.length > 0 ? hit.join('+') : 'IRQ?';
}

/** A display-list instruction in words. */
export function describeDlInstruction(instr: number, operand: number): string {
  const mode = instr & 0x0F;
  const dli = (instr & 0x80) !== 0 ? ' DLI' : '';
  if (mode === 0) return `blank ${((instr >> 4) & 7) + 1}${dli}`;
  if (mode === 1) return `${(instr & 0x40) !== 0 ? 'JVB' : 'JMP'} ${h16(operand)}${dli}`;
  return `mode ${mode.toString(16).toUpperCase()}${(instr & 0x40) !== 0 ? ` LMS ${h16(operand)}` : ''}${dli}` +
    `${(instr & 0x20) !== 0 ? ' VSCROL' : ''}${(instr & 0x10) !== 0 ? ' HSCROL' : ''}`;
}

// ── Read-time views ─────────────────────────────────────────────────────────

/** Frame-relative cycles from one position to a later one. */
function cyclesBetween(info: BeamInfo, f0: number, t0: number, f1: number, t1: number): number {
  return (f1 - f0) * info.cyclesPerLine * info.linesPerFrame + (t1 - t0);
}

interface Acc { n: number; min: number; max: number; sum: number }
const acc = (): Acc => ({ n: 0, min: Infinity, max: -Infinity, sum: 0 });
const add = (a: Acc, v: number): void => { a.n++; a.sum += v; if (v < a.min) a.min = v; if (v > a.max) a.max = v; };
const range = (a: Acc, digits = 0): string =>
  a.n === 0 ? '-' : `${a.min.toFixed(digits)}/${(a.sum / a.n).toFixed(digits)}/${a.max.toFixed(digits)}`;

/**
 * Per interrupt type: how many, the line they start and end on and their cost
 * in cycles (min/avg/max), paired by stack depth (the log's end entries). On
 * the Atari the type is the NMI or IRQ source; elsewhere it is the vector.
 * Named spans (from `interrupt_log`) are reported the same way.
 */
export function interruptStats(spec: Machine, log: BeamLog): string {
  const info = spec.beamInfo();
  if (info === null) return NO_BEAM;
  type Group = { starts: Acc; ends: Acc; cost: Acc; critic: number; iSet: number; entries: number };
  const groups = new Map<string, Group>();
  const get = (k: string): Group => {
    let g = groups.get(k);
    if (!g) { g = { starts: acc(), ends: acc(), cost: acc(), critic: 0, iSet: 0, entries: 0 }; groups.set(k, g); }
    return g;
  };
  const open: string[] = [];
  const spanStart = new Map<string, { frame: number; t: number }>();
  for (let i = 0; i < log.length; i++) {
    const e = log.get(i);
    if (e.kind === BEAM_IRQ) {
      const nmi = (e.flags & 1) !== 0;
      if ((e.flags & 2) === 0) {
        const key = spec.kind === 'atari' ? `${nmi ? 'NMI' : 'IRQ'} ${atariIrqType(nmi, e.value)}` : `${nmi ? 'NMI' : 'IRQ'} ${h16(e.addr)}`;
        open.push(key);
        const g = get(key);
        add(g.starts, Math.floor(e.t / info.cyclesPerLine));
        g.entries++;
        if ((e.flags & IRQ_CRITIC) !== 0) g.critic++;
        else if ((e.flags & IRQ_I_SET) !== 0) g.iSet++;
      } else {
        const key = open.pop() ?? `${nmi ? 'NMI' : 'IRQ'} ${h16(e.addr)}`;
        const g = get(key);
        add(g.ends, Math.floor(e.t / info.cyclesPerLine));
        add(g.cost, e.value);
      }
    } else if (e.kind === BEAM_PC) {
      const label = labels[e.addr] ?? '';
      const m = /^(.*):(from|to)$/.exec(label);
      if (!m) continue;
      if (m[2] === 'from') spanStart.set(m[1], { frame: e.frame, t: e.t });
      else {
        const s = spanStart.get(m[1]);
        if (!s) continue;
        const g = get(`span ${m[1]}`);
        add(g.starts, Math.floor(s.t / info.cyclesPerLine));
        add(g.ends, Math.floor(e.t / info.cyclesPerLine));
        add(g.cost, cyclesBetween(info, s.frame, s.t, e.frame, e.t));
        spanStart.delete(m[1]);
      }
    }
  }
  if (groups.size === 0) return 'No interrupts or spans recorded.';
  const rows = [...groups.entries()].map(([k, g]) =>
    `${k.padEnd(18)} n=${String(g.ends.n || g.starts.n).padStart(5)}  start line min/avg/max ${range(g.starts, 1)}  ` +
    `end line ${range(g.ends, 1)}  cost cycles ${range(g.cost, 0)}` +
    // A VBI whose deferred stage the OS skipped: CRITIC set, or the interrupted code had I set.
    (spec.kind === 'atari' && k === 'NMI VBI'
      ? `  deferred VBI skipped ${g.critic + g.iSet}/${g.entries} (CRITIC ${g.critic}, I flag ${g.iSet})` : ''));
  return ['Interrupts and spans (paired by stack depth / named addresses):', ...rows].join('\n');
}

/**
 * `pairs`: for each time the `pc` log shows address A and then address B next
 * after it, how far apart the two were. A STA WSYNC and the instruction after
 * it show a caught WSYNC as +1 line and a slipped one as +2.
 */
export function pairDeltas(spec: Machine, log: BeamLog, pairs: Array<[number, number]>): string {
  const info = spec.beamInfo();
  if (info === null) return NO_BEAM;
  const out: string[] = [];
  for (const [a, b] of pairs) {
    const hist = new Map<number, number>();
    let open: BeamEntry | null = null;
    let n = 0;
    const examples: string[] = [];
    for (let i = 0; i < log.length; i++) {
      const e = log.get(i);
      if (e.kind !== BEAM_PC) continue;
      if (e.pc === a) { open = e; continue; }
      if (e.pc === b && open !== null) {
        const f = Math.floor(open.t / info.cyclesPerLine);
        const cyc = cyclesBetween(info, open.frame, open.t, e.frame, e.t);
        const lines = Math.floor((open.t % info.cyclesPerLine + cyc) / info.cyclesPerLine);
        hist.set(lines, (hist.get(lines) ?? 0) + 1);
        n++;
        if (examples.length < 3) examples.push(`frame ${open.frame} line ${f}: ${cyc} cycles, +${lines} line(s)`);
        open = null;
      }
    }
    const h = [...hist.entries()].sort((x, y) => x[0] - y[0]).map(([l, c]) => `+${l} line(s) x${c}`).join(', ');
    out.push(`${h16(a)} -> ${h16(b)}: ${n} pair(s)${h ? `: ${h}` : ''}${examples.length ? `\n  e.g. ${examples.join('; ')}` : ''}`);
  }
  return out.join('\n');
}

/** `at: N`: the HSCROL each line would have if the cutoff were cycle N,
 *  from the logged writes to $D404 (an experiment: not the renderer's rule). */
export function hscrolAt(spec: Machine, log: BeamLog, at: number): string {
  const info = spec.beamInfo();
  if (info === null) return NO_BEAM;
  const lines: string[] = [];
  for (let i = 0; i < log.length; i++) {
    const e = log.get(i);
    if (e.kind !== BEAM_IO || e.addr !== 0xD404 || (e.flags & 1) === 0) continue;
    const line = Math.floor(e.t / info.cyclesPerLine);
    const cycle = e.t - line * info.cyclesPerLine;
    // A write at or before the cutoff applies to its own line, a later one to the next.
    const effective = cycle <= at ? line : line + 1;
    lines.push(`${e.frame} ${effective} HSCROL=${(e.value & 0x0F).toString(16).toUpperCase()} (written at line ${line} cycle ${cycle})`);
  }
  return [`HSCROL by write, with the cutoff at cycle ${at} (an experiment: this is not the renderer's own rule):`, ...lines].join('\n');
}

/** Parse a comma list of kind names into kind numbers; null = all. */
export function parseKinds(spec: string | undefined): Set<number> | null {
  if (!spec) return null;
  const want = new Set(spec.split(/[\s,]+/).filter(Boolean).map(s => s.toLowerCase()));
  const out = new Set<number>();
  for (const k of [BEAM_PC, BEAM_IO, BEAM_IRQ, BEAM_DL, BEAM_DMA, BEAM_EFF]) {
    if (want.has(BEAM_KIND_NAMES[k])) out.add(k);
  }
  return out;
}

/** Entries matching the kind filter, oldest first, as indexes into the log. */
export function matchingIndexes(log: BeamLog, kinds: Set<number> | null | undefined): number[] {
  const out: number[] = [];
  for (let i = 0; i < log.length; i++) {
    if (!kinds || kinds.has(log.get(i).kind)) out.push(i);
  }
  return out;
}
