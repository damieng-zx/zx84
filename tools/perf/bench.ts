/** Headless, ROM-free benchmarks. See README.md for the measurement protocol. */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { MachineModel } from '@/models.ts';
import { installTrapHook } from '../../mcp/traps.ts';
import { Apple1Machine } from '@/machines/apple1/apple1-machine.ts';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';
import { setMachine } from '@/shell/context.ts';
import { onFrame } from '@/frame-bridge.ts';
import { DEV_PANES, isPaneUserHidden, togglePaneVisibility } from '@/ui/panes.ts';

const { values } = parseArgs({ options: {
  z80: { type: 'boolean' },
  save: { type: 'string' }, compare: { type: 'string' },
} });
const warmups = 3;
const samples = 9;
interface Result { frames: number; usPerFrame: number[] }
interface Report {
  node: string; warmups: number;
  results: Record<string, Result>;
}
const report: Report = {
  node: process.version, warmups, results: {},
};
const reference: Report | undefined = values.compare
  ? JSON.parse(readFileSync(values.compare, 'utf8')) : undefined;
if (reference && reference.node !== report.node) console.warn('Different Node version. Rerun the baseline locally.');

function median(times: number[]): number {
  return [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)];
}

const batches: Array<(record: boolean) => void> = [];
const cleanup: Array<() => void> = [];
function measure(name: string, frames: number, batch: () => void): void {
  const usPerFrame: number[] = [];
  report.results[name] = { frames, usPerFrame };
  batches.push(record => {
    const start = process.hrtime.bigint();
    batch();
    const us = Number(process.hrtime.bigint() - start) / (1000 * frames);
    if (record) usPerFrame.push(+us.toFixed(4));
  });
}

function print(name: string, { frames, usPerFrame }: Result): void {
  const time = median(usPerFrame);
  const old = reference?.results[name];
  if (reference && old?.frames !== frames) throw new Error('Incompatible baseline for ' + name);
  const delta = old ? (100 * (time / median(old.usPerFrame) - 1)).toFixed(1) + '%' : '';
  console.log(name.padEnd(24), time.toFixed(3).padStart(10), 'us/frame', delta);
}

// INC B / INC C / ADD A,B / XOR C / JP 0. The memory loop walks a page
// at $8000 with LD A,(HL) / ADD A,(HL) / LD (HL),A / INC L / JP 3.
const registers = [0x04, 0x0c, 0x80, 0xa9, 0xc3, 0, 0];
const memory = [0x21, 0, 0x80, 0x7e, 0x86, 0x77, 0x2c, 0xc3, 3, 0];
// INX / INY / TXA / EOR #$55 / JMP $FF00
const apple = [0xe8, 0xc8, 0x8a, 0x49, 0x55, 0x4c, 0, 0xff];

function run(name: string, model: 'zx48k' | 'ts2068' | 'apple1', program: number[], mcp = false): void {
  const machine = model === 'apple1' ? new Apple1Machine(model, null) : new Spectrum(model, null);
  const rom = new Uint8Array(model === 'apple1' ? 256 : model === 'ts2068' ? 24576 : 16384);
  rom.set(program);
  const base = model === 'apple1' ? 0xff00 : 0;
  if (model === 'apple1') rom[0xfd] = 0xff; // reset vector
  machine.loadROM(rom);
  machine.reset();
  if (model === 'ts2068' && machine instanceof Spectrum) {
    machine.cpu.portOutHandler!(0xff, 0x80);
    machine.cpu.portOutHandler!(0xf4, 4); // EXROM covers the first 8K of screen RAM
  }
  if (mcp) installTrapHook(machine);
  const frames = model === 'apple1' ? 700 : model === 'ts2068' ? 80 : 200;
  measure(name, frames, () => {
    const done = machine.runUntil(frames);
    const pc = machine.cpu.pc;
    if (done !== frames || machine.stopReason || pc < base || pc >= base + program.length) {
      throw new Error(name + ' stopped early or left its instruction loop at ' + pc);
    }
  });
  cleanup.push(() => machine.destroy());
}

// Exercise the real UI bridge independently of CPU speed. Advance its clock
// by 20 ms per call so the throttled BASIC refresh sees a normal 50 Hz cadence.
// Elapsed time is always measured with the separate monotonic hrtime clock.
function bridge(): void {
  const machine = new Spectrum('zx128k', null);
  setMachine(machine);
  const clock = globalThis.performance;
  let now = 0;
  const frames = 20_400; // 400 complete refresh periods (>1000 ms each)
  for (const visible of [false, true]) {
    measure(visible ? 'bridge-visible' : 'bridge-hidden', frames, () => {
      for (const pane of DEV_PANES) {
        if (isPaneUserHidden(pane) === visible) togglePaneVisibility(pane);
      }
      try {
        globalThis.performance = { now: () => now } as Performance;
        for (let i = 0; i < frames; i++) {
          now += 20;
          onFrame();
        }
      } finally {
        globalThis.performance = clock;
      }
    });
  }
  cleanup.push(() => {
    setMachine(null);
    machine.destroy();
  });
}

// ROM-free comparison across Z80 boards. Select writable RAM in the MSX,
// Enterprise and NC100 with a paging port write before loading the loop.
async function z80Boards(): Promise<void> {
  const { entryForModel } = await import('@/machines/registry.ts');
  const { Z80MachineBase } = await import('@/machines/shared/z80-machine-base.ts');
  const cases: [MachineModel, number, [number, number]?][] = [
    ['cpc6128', 0x8000], ['hx-10', 0x8000, [0xa8, 0x20]], ['einstein-tc01', 0x8000],
    ['zx81', 0x4000], ['mtx512', 0x8000], ['lynx48', 0x8000],
    ['jupiter-ace', 0x3000], ['sam-coupe', 0x8000], ['pcw8256', 0x8000],
    ['ep128', 0x8000, [0xb2, 0xf8]], ['trs80m1', 0x4000], ['nc100', 0x8000, [0x12, 0x40]],
    ['osborne1', 0x8000], ['mz80k', 0x8000], ['colecovision', 0x6000],
    ['sg1000', 0xc000], ['zx48k', 0x8000],
  ];
  for (const [model, base, paging] of cases) {
    const make = await entryForModel(model).load();
    const m = make(model, null);
    if (!(m instanceof Z80MachineBase)) throw Error('Expected a Z80 in ' + model);
    cleanup.push(() => m.destroy());
    m.reset();
    const cpu = m.cpu;
    if (paging) cpu.portOut(...paging);
    // Walk a page in RAM. ADD A,(IX+7) and a taken DJNZ both hold an
    // address on the bus for five internal cycles.
    const loop = [
      0x7e, 0x81, 0x0f, 0xad, 0x77, 0x2c, 0x0c, // LD A,(HL) / ADD A,C / RRCA / XOR L / LD (HL),A / INC L / INC C
      0xdd, 0x86, 0x07, 0x57, 0x10, 0xf3,       // ADD A,(IX+7) / LD D,A / DJNZ loop
      0xc3, base & 255, base >> 8,              // JP loop
    ];
    loop.forEach((v, i) => cpu.write8(base + i, v));
    if (loop.some((v, i) => cpu.read8(base + i) !== v)) throw Error(model + ' missing RAM');
    cpu.pc = base;
    cpu.hl = cpu.ix = base + 256;
    cpu.bc = 0;
    cpu.iff1 = cpu.iff2 = false;
    const frames = 100;
    measure(model, frames, () => {
      const end = m.frameNumber + frames;
      m.runUntil(frames);
      if (m.frameNumber !== end || m.stopReason || cpu.pc < base || cpu.pc >= base + loop.length) {
        throw Error(model + ' stopped or left the loop at ' + cpu.pc.toString(16));
      }
    });
  }
}

if (values.z80) {
  await z80Boards();
} else {
  run('zx48k-registers', 'zx48k', registers);
  run('zx48k-memory', 'zx48k', memory);
  run('ts2068-overlay', 'ts2068', registers);
  run('apple1', 'apple1', apple);
  run('mcp-zx48k-registers', 'zx48k', registers, true);
  run('mcp-zx48k-memory', 'zx48k', memory, true);
  run('mcp-apple1', 'apple1', apple, true);
  bridge();
}
// Interleave cases so a short burst of host load doesn't skew a single case.
try {
  for (let i = -warmups; i < samples; i++) {
    for (const batch of batches) batch(i >= 0);
  }
} finally {
  for (const close of cleanup) close();
}
for (const [name, result] of Object.entries(report.results)) print(name, result);
if (values.save) writeFileSync(values.save, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
