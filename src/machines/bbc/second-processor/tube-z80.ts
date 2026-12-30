/**
 * Acorn's Z80 Second Processor: a Z80B at 6 MHz with 64K of RAM of its own, a 4K
 * boot ROM and the parasite's side of the Tube chip on its I/O ports. It runs
 * CP/M.
 *
 * The ROM hides the RAM from reads, and comes and goes with where the CPU fetches
 * its instructions (Z80 Second Processor Service Manual, 5.3):
 *
 *  - a reset puts it in, and the ROM copies itself to the top of the RAM;
 *  - an instruction fetched from &8000 or above takes it out;
 *  - one fetched from &0066, where the Z80 goes for an NMI, puts it back. CP/M
 *    keeps a program's file details there, so the ROM supplies the jump instead,
 *    and the jump takes it out again.
 *
 * An interrupt finds &FE on the bus (5.6), and the ROM sets IM 2 with I at &FF, so
 * the handler's address is at &FFFE. The chip answers every port, repeating
 * every eight.
 *
 * The RAM keeps its contents through a reset. The Z80 refreshes it by itself, at no
 * cost.
 *
 * An access to the Tube that starts while the BBC is there gets wait states until it
 * has gone. One that started first carries on (5.9).
 */

import { Z80 } from '@/cores/z80.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import { TubeBoard } from './tube-board.ts';

export const TUBE_Z80_ROM_SIZE = 0x1000;
/** Time is counted in half cycles of the CPU's 6 MHz. */
const CYCLE = 2;
const HOST_CYCLE = 6;
/** The port is on the bus from the second cycle of the machine cycle that uses it,
 *  the eighth of IN A,(n) and OUT (n),A. */
const LEAD = 8 * CYCLE;
/** The core reads a port three cycles into that machine cycle, and writes as it
 *  begins. */
const READ_AT = 2 * CYCLE;
const WRITE_AT = -CYCLE;
/** WAIT is looked at this long after the port is put on the bus. */
const WAIT_SAMPLE = 3;
const NMI_ENTRY = 0x0066;
const HIGH_RAM = 0x8000;
const INTERRUPT_VECTOR = 0xFE;

export class TubeZ80 extends TubeBoard {
  readonly kind = 'z80';
  /** It goes on the Tube connector, not inside a Master. */
  readonly internal = false;
  readonly cpu = new Z80();
  readonly ram = new Uint8Array(0x10000);
  readonly rom = new Uint8Array(TUBE_Z80_ROM_SIZE);
  /** The boot ROM is in the map. */
  romIn = true;
  /** The NMI line has been asserted since the CPU last took one. */
  private nmiLatched = false;
  /** The IRQ line, as the CPU sees it. */
  private irq = false;
  private insnStart = 0;
  /** Wait states the instruction in progress has had. */
  private waits = 0;

  constructor(rom: Uint8Array) {
    super(HOST_CYCLE);
    this.rom.set(rom.subarray(0, TUBE_Z80_ROM_SIZE));
    const { cpu, ram, tube } = this;
    cpu.read8 = (addr) => {
      if (!this.romIn) return ram[addr];
      cpu.tStates++;                               // the ROM needs a wait state
      return this.rom[addr & (TUBE_Z80_ROM_SIZE - 1)];
    };
    cpu.write8 = (addr, value) => { ram[addr] = value; };
    cpu.portInHandler = (port) => {
      this.meetHost(READ_AT);
      return tube.parasiteRead(port & 7);
    };
    cpu.portOutHandler = (port, value) => {
      this.meetHost(WRITE_AT);
      tube.parasiteWrite(port & 7, value & 0xFF);
    };
    this.reset();
  }

  protected resetCpu(): void {
    this.romIn = true;
    this.nmiLatched = this.irq = false;
    this.cpu.reset();
  }
  protected nmiAsserted(): void { this.nmiLatched = true; }
  protected irqChanged(asserted: boolean): void { if (!asserted) this.irq = false; }

  /** The CPU's access to the Tube, put on the bus `ago` before now. One of the
   *  BBC's that began before it goes first. */
  private meetHost(ago: number): void {
    const left = this.behind - (this.cpu.tStates + this.waits - this.insnStart) * CYCLE + ago;
    if (!this.hostWaiting || left > this.hostCycle) return;
    this.letHostIn();
    // WAIT is let go at the first rising edge of the clock after the BBC has gone.
    const gone = Math.ceil(left / CYCLE) * CYCLE;
    if (gone > WAIT_SAMPLE) this.waits += Math.ceil((gone - WAIT_SAMPLE) / CYCLE);
  }

  protected advance(): void {
    const { cpu, tube } = this;
    while (this.behind > LEAD && !tube.parasiteHeld) {
      const start = this.insnStart = cpu.tStates;
      this.waits = 0;
      // An interrupt has to be there by the last cycle of an instruction.
      if (this.behind + CYCLE <= this.lineAge) this.irq = tube.irq;
      if (this.nmiLatched && this.behind + CYCLE <= this.lineAge) {
        this.nmiLatched = false;
        cpu.nmi();
      } else if (this.irq) {
        cpu.interruptWithVector(INTERRUPT_VECTOR); // does nothing while they are off
      }
      // The address of the instruction about to be fetched works the ROM's latch.
      if (cpu.pc >= HIGH_RAM) this.romIn = false;
      else if (cpu.pc === NMI_ENTRY) this.romIn = true;
      cpu.step();
      this.behind -= (cpu.tStates - start + this.waits) * CYCLE;
    }
  }

  saveState(w: StateSink): void {
    this.cpu.saveState(w);
    w.bool(this.romIn);
    w.bool(this.nmiLatched);
    w.bool(this.irq);
    this.saveTiming(w);
    w.raw(this.ram);
    this.tube.saveState(w);
  }

  loadState(r: StateSource): void {
    this.cpu.loadState(r);
    this.romIn = r.bool();
    this.nmiLatched = r.bool();
    this.irq = r.bool();
    this.loadTiming(r);
    r.rawInto(this.ram);
    this.tube.loadState(r);
  }
}
