/**
 * Acorn's two 6502 boards for the Tube, each a 65C02 with 64K of RAM of its own,
 * a 4K boot ROM and the parasite's side of the Tube chip at &FEF8-&FEFF:
 *
 *   - the 6502 Second Processor, a box beside the BBC, at 3 MHz. Its CPU is GTE's
 *     G65SC02 (read off a board), with none of Rockwell's bit instructions;
 *   - the 65C102 Co-Processor, a board inside the Master (the "Turbo"), at 4 MHz, with
 *     Rockwell's R65C102, which has them.
 *
 * After a reset the ROM answers reads of the top 32K and writes go to the RAM
 * beneath it. The ROM's code copies itself down into the RAM. The first access to the
 * Tube (a read, on the 65C102 one) takes the ROM out of the map, until the next reset.
 * Until then the 6502 one runs at 3/16 MHz, and the 65C102 one, which has no slow
 * clock, waits a cycle for each read of the ROM.
 *
 * The RAM keeps its contents through a reset, so BREAK and OLD get a BASIC
 * program back.
 *
 * Three things hold the 6502 Second Processor back from its 3 MHz (Service Manual
 * 5.3, 7.5.1, figure 6 and the circuit diagram). A cycle is four of the 12 MHz
 * crystal's:
 *
 *   - **Refresh.** IC13 counts to ten, once every four of the CPU's cycles, and
 *     then holds the next opcode fetch for a cycle (RDY). It is loaded again at
 *     the end of that fetch, and loses the count that falls in the cycle after.
 *     So one cycle goes in every 40, or 44 when the fetch was two to five cycles
 *     in coming. The manual's "divide by 11" and 68 kHz are the second of these.
 *   - **Writes.** The clock is held for a fifth crystal cycle, for the RAM.
 *   - **The Tube.** The clock stops while the BBC is also at the chip.
 *
 * Its clock divider drives the refresh counter, so held time does not count.
 *
 * The 65C102 one has a 16 MHz crystal, and only refresh holds it: a cycle in every
 * 64, on a count that never stops, so that a late one does not put off the next. We
 * have no Acorn circuit for it. This is from the one Simon Inns drew from a board
 * (https://www.domesday86.com/?p=1962), where the BBC's side reaches only the Tube.
 */

import { M65C02 } from '@/cores/m65c02.ts';
import { accessTime } from '@/debug/m6502/bus-cycles.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import { TubeBoard } from './tube-board.ts';

export const TUBE_6502_ROM_SIZE = 0x1000;
const ROM_BASE = 0x8000;
const TUBE_FIRST = 0xFEF8;
const TUBE_LAST = 0xFEFF;

/** Crystal cycles in one of the CPU's, and in one while the 6502 board's ROM is
 *  in the map. */
const CYCLE = 4;
const SLOW_CYCLE = 64;
/** A Tube access is on the fourth cycle of LDA, BIT or STA absolute. */
const LEAD_CYCLES = 3;
/** Cycles from asking for one refresh to asking for the next: at least, on the 6502
 *  board, and always, on the 65C102 one. */
const REFRESH = 40;
const REFRESH_4MHZ = 64;

export class Tube6502 extends TubeBoard {
  readonly kind: '6502' | '65c102';
  /** Inside a Master, where ACCCON's ITU bit picks it, not on the Tube connector. */
  readonly internal: boolean;
  readonly cpu: M65C02;
  readonly ram = new Uint8Array(0x10000);
  readonly rom = new Uint8Array(TUBE_6502_ROM_SIZE);
  /** The boot ROM is in the map, and the 6502 board's CPU is slow. */
  romIn = true;
  /** CPU cycles until the next refresh is asked for; below zero while it waits for
   *  an opcode fetch. */
  private refreshIn = REFRESH;
  private nmiLatched = false;

  /** Crystal cycles in one of the CPU's now. */
  private cycle = CYCLE;
  /** Time the instruction in progress has been held for. */
  private held = 0;
  private insnPc = 0;
  /** What a write is held for, once the ROM is out, and a read of the ROM. */
  private readonly writeHold: number;
  private readonly romHold: number;

  constructor(rom: Uint8Array, kind: '6502' | '65c102' = '6502') {
    super(kind === '65c102' ? 8 : 6);              // of 16 MHz, or of 12
    this.kind = kind;
    this.internal = kind === '65c102';
    this.writeHold = this.internal ? 0 : 1;
    this.romHold = this.internal ? CYCLE : 0;
    this.rom.set(rom.subarray(0, TUBE_6502_ROM_SIZE));
    const cpu = this.cpu = new M65C02(this.internal ? 'r65c02' : 'g65sc02');
    const { ram, tube } = this;
    cpu.read = (addr) => {
      if (addr >= TUBE_FIRST && addr <= TUBE_LAST) {
        this.meetHost(addr, false);
        return tube.parasiteRead(addr & 7);
      }
      if (!this.romIn || addr < ROM_BASE) return ram[addr];
      this.held += this.romHold;
      return this.rom[addr & (TUBE_6502_ROM_SIZE - 1)];
    };
    cpu.write = (addr, value) => {
      if (addr >= TUBE_FIRST && addr <= TUBE_LAST) {
        this.meetHost(addr, true);
        tube.parasiteWrite(addr & 7, value & 0xFF);
        return;
      }
      if (!this.romIn) this.held += this.writeHold;
      ram[addr] = value;
    };
    this.reset();
  }

  protected resetCpu(): void {
    this.romIn = true;
    this.cycle = this.internal ? CYCLE : SLOW_CYCLE;
    this.nmiLatched = false;
    this.cpu.reset();
    this.cpu.setIRQ(false);
  }
  protected nmiAsserted(): void { this.nmiLatched = true; }
  protected irqChanged(asserted: boolean): void { if (!asserted) this.cpu.setIRQ(false); }

  /** The CPU's access to the Tube. The boot ROM goes, and the BBC goes first if it
   *  got there first, or on the 65C102 board if it is done first: only the 6502 one
   *  stops the CPU's clock while both are there. */
  private meetHost(addr: number, write: boolean): void {
    const pc = this.insnPc;
    const opcode = this.romIn && pc >= ROM_BASE ? this.rom[pc & (TUBE_6502_ROM_SIZE - 1)] : this.ram[pc];
    const before = accessTime(0, opcode, pc, addr, write, this.cpu.part);
    if (this.romIn && !(this.internal && write)) {
      this.romIn = false;
      this.held += before * (this.cycle - CYCLE);  // on the 6502 board, those before it were slow
      this.held += this.romHold;                   // and the 65C102 one still waited for this
      this.cycle = CYCLE;
    }
    // From the start of this cycle to the end of the BBC's.
    const left = this.behind - before * CYCLE - this.held;
    if (write) this.held += this.writeHold;
    if (!this.hostWaiting) return;
    if (this.internal) {
      if (left <= CYCLE) this.letHostIn();
    } else if (left < this.hostCycle + CYCLE + (write ? this.writeHold : 0)) {
      this.letHostIn();
      if (left > 0) this.held += Math.min(left, this.hostCycle);
    }
  }

  protected advance(): void {
    const { cpu, tube } = this;
    while (this.behind > LEAD_CYCLES * this.cycle && !tube.parasiteHeld) {
      if (this.refreshIn <= 0) {
        this.refreshIn += this.internal ? REFRESH_4MHZ : REFRESH + 4 * ((2 - this.refreshIn) >> 2);
        this.refreshIn--;
        this.behind -= this.cycle;
        continue;
      }
      // An interrupt has to be there before the last cycle of an instruction.
      if (this.behind + this.cycle <= this.lineAge) {
        if (this.nmiLatched) { this.nmiLatched = false; cpu.nmi(); }
        cpu.setIRQ(tube.irq);
      }
      const start = cpu.tStates;
      this.insnPc = cpu.pc;
      this.held = 0;
      cpu.step();
      const cycles = cpu.tStates - start;
      this.behind -= cycles * this.cycle + this.held;
      this.refreshIn -= this.internal ? cycles + (this.held >> 2) : cycles;
    }
  }

  saveState(w: StateSink): void {
    this.cpu.saveState(w);
    w.bool(this.romIn);
    w.bool(this.nmiLatched);
    w.i32(this.refreshIn);
    this.saveTiming(w);
    w.raw(this.ram);
    this.tube.saveState(w);
  }

  loadState(r: StateSource): void {
    this.cpu.loadState(r);
    this.romIn = r.bool();
    this.nmiLatched = r.bool();
    this.refreshIn = r.i32();
    this.loadTiming(r);
    this.cycle = this.romIn && !this.internal ? SLOW_CYCLE : CYCLE;
    r.rawInto(this.ram);
    this.tube.loadState(r);
  }
}
