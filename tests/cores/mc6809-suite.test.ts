/**
 * The MC6809 core against reyco2000's 6809 test suite
 * (github.com/reyco2000/6809_6309_code_tester): self-checking programs in the
 * style of Klaus Dormann's 6502 tests, written from the Motorola data sheet
 * and validated against XRoar's bus-cycle-exact core.
 *
 *   6809_functional_test  every documented instruction × addressing mode
 *   6809_interrupt_test   IRQ/FIRQ/NMI, priority, NMI arming, CWAI, SYNC
 *   6809_cycle_test       data-sheet cycle counts, every indexed mode
 *
 * The programs are GPL-3.0, so they are not in this repository: put the
 * prebuilt `bin/*.s19` (and `.lst`, to look up a trap) in
 * `mcp/.cache/6809-tests/`. Without them the suite is skipped.
 *
 * The test device at $FF00-$FF0F is modelled as the suite's README specifies.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MC6809, M6809State } from '@/cores/mc6809.ts';

const DIR = resolve(__dirname, '../../mcp/.cache/6809-tests');

/** Load Motorola S1 records into a 64K image. */
function loadS19(text: string, mem: Uint8Array): void {
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('S1')) continue;
    const count = parseInt(line.slice(2, 4), 16);
    const addr = parseInt(line.slice(4, 8), 16);
    for (let i = 0; i < count - 3; i++) mem[(addr + i) & 0xFFFF] = parseInt(line.slice(8 + i * 2, 10 + i * 2), 16);
  }
}

interface SuiteResult { exit: number | null; pc: number; testCase: number; sub: number; console: string; cycles: number }

function runSuite(file: string, cycleLimit = 400_000_000): SuiteResult {
  const mem = new Uint8Array(0x10000);
  loadS19(readFileSync(resolve(DIR, file), 'utf8'), mem);
  const cpu = new MC6809();

  // ── The test device ────────────────────────────────────────────────────
  let lines = 0;          // $FF00: bit 0 IRQ, bit 1 FIRQ, bit 2 NMI
  let pendingLines = 0;   // $FF01
  let delay = 0;          // $FF02-$FF03
  let due = -1;           // cycle at which pendingLines load, -1 = idle
  let start = 0, end = 0; // $FF04 / $FF05 latches
  let exit: number | null = null;
  let consoleText = '';

  const setLines = (v: number): void => {
    const rising = (v & ~lines) & 0x04;
    lines = v & 0x07;
    cpu.setIRQ((lines & 1) !== 0);
    cpu.setFIRQ((lines & 2) !== 0);
    if (rising) cpu.nmi();
  };
  const tick = (): void => {
    if (due >= 0 && cpu.tStates >= due) { due = -1; setLines(pendingLines); }
  };

  cpu.read = (addr) => {
    tick();
    if ((addr & 0xFFF0) === 0xFF00) {
      switch (addr & 0x0F) {
        case 0x0: return lines;
        case 0x1: return pendingLines;
        case 0x6: return ((end - start) >> 8) & 0xFF;
        case 0x7: return (end - start) & 0xFF;
        default: return mem[addr];
      }
    }
    return mem[addr];
  };
  cpu.write = (addr, val) => {
    tick();
    if ((addr & 0xFFF0) === 0xFF00) {
      switch (addr & 0x0F) {
        case 0x0: setLines(val); return;
        case 0x1: pendingLines = val; return;
        case 0x2: delay = (val << 8) | (delay & 0xFF); return;
        case 0x3: delay = (delay & 0xFF00) | val; due = cpu.tStates + delay; return;
        case 0x4: start = cpu.tStates; return;
        case 0x5: end = cpu.tStates; return;
        case 0x8: consoleText += String.fromCharCode(val); return;
        case 0xF: exit = val; return;
        default: mem[addr] = val; return;
      }
    }
    mem[addr] = val;
  };

  cpu.reset();
  let stuck = 0;
  while (exit === null && cpu.tStates < cycleLimit) {
    tick();
    const pc = cpu.pc;
    cpu.step();
    // A failing check branches to itself; a wait state legitimately repeats.
    if (cpu.pc === pc && cpu.state === M6809State.Run && due < 0) {
      if (++stuck > 4) break;
    } else stuck = 0;
  }
  return { exit, pc: cpu.pc, testCase: mem[0x0100], sub: mem[0x0101], console: consoleText, cycles: cpu.tStates };
}

function describeFailure(r: SuiteResult): string {
  return `exit=${r.exit} test $${r.testCase.toString(16)} sub $${r.sub.toString(16)} PC=$${r.pc.toString(16).padStart(4, '0')} ` +
    `after ${r.cycles} cycles\n${r.console}`;
}

const HAVE = existsSync(resolve(DIR, '6809_functional_test.s19'));

describe.skipIf(!HAVE)('MC6809 against reyco2000 6809 test suite', () => {
  it('passes the functional test', () => {
    const r = runSuite('6809_functional_test.s19');
    expect(r.exit, describeFailure(r)).toBe(0);
  }, 120_000);

  it('passes the interrupt test', () => {
    const r = runSuite('6809_interrupt_test.s19');
    expect(r.exit, describeFailure(r)).toBe(0);
  }, 60_000);

  it('passes the cycle test', () => {
    const r = runSuite('6809_cycle_test.s19');
    expect(r.exit, describeFailure(r)).toBe(0);
  }, 60_000);
});
