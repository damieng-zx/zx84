/**
 * The 6507 makes a bus access on every cycle. The expected lists are the cycle
 * tables of MOS's programming manual (appendix A), and the instruction lengths
 * are the published ones, not the core's own count.
 */

import { describe, expect, it } from 'vitest';
import { M6507 } from '@/cores/m6507.ts';

/** Published cycles of every opcode, page not crossed and branch not taken,
 *  the undocumented ones included. 0: the ones that stop the CPU. */
const CYCLES = [
  7, 6, 0, 8, 3, 3, 5, 5, 3, 2, 2, 2, 4, 4, 6, 6,
  2, 5, 0, 8, 4, 4, 6, 6, 2, 4, 2, 7, 4, 4, 7, 7,
  6, 6, 0, 8, 3, 3, 5, 5, 4, 2, 2, 2, 4, 4, 6, 6,
  2, 5, 0, 8, 4, 4, 6, 6, 2, 4, 2, 7, 4, 4, 7, 7,
  6, 6, 0, 8, 3, 3, 5, 5, 3, 2, 2, 2, 3, 4, 6, 6,
  2, 5, 0, 8, 4, 4, 6, 6, 2, 4, 2, 7, 4, 4, 7, 7,
  6, 6, 0, 8, 3, 3, 5, 5, 4, 2, 2, 2, 5, 4, 6, 6,
  2, 5, 0, 8, 4, 4, 6, 6, 2, 4, 2, 7, 4, 4, 7, 7,
  2, 6, 2, 6, 3, 3, 3, 3, 2, 2, 2, 2, 4, 4, 4, 4,
  2, 6, 0, 6, 4, 4, 4, 4, 2, 5, 2, 5, 5, 5, 5, 5,
  2, 6, 2, 6, 3, 3, 3, 3, 2, 2, 2, 2, 4, 4, 4, 4,
  2, 5, 0, 5, 4, 4, 4, 4, 2, 4, 2, 4, 4, 4, 4, 4,
  2, 6, 2, 8, 3, 3, 5, 5, 2, 2, 2, 2, 4, 4, 6, 6,
  2, 5, 0, 8, 4, 4, 6, 6, 2, 4, 2, 7, 4, 4, 7, 7,
  2, 6, 2, 8, 3, 3, 5, 5, 2, 2, 2, 2, 4, 4, 6, 6,
  2, 5, 0, 8, 4, 4, 6, 6, 2, 4, 2, 7, 4, 4, 7, 7,
];

interface Setup { x?: number; y?: number; p?: number; sp?: number; at?: number; mem?: Record<number, number> }

/** Run one instruction and list its accesses: `R0200`, `W01FF=12`. */
function trace(bytes: number[], { x = 0, y = 0, p = 0x24, sp = 0xFF, at = 0x0200, mem = {} }: Setup = {}): string[] {
  const memory = new Uint8Array(0x10000);
  memory.set(bytes, at);
  for (const [addr, value] of Object.entries(mem)) memory[Number(addr)] = value;
  const cpu = new M6507();
  Object.assign(cpu, { pc: at, x, y, p, sp });
  const hex = (v: number, n: number): string => v.toString(16).toUpperCase().padStart(n, '0');
  const seen: string[] = [];
  cpu.read = (addr) => { seen.push(`R${hex(addr, 4)}`); return memory[addr]; };
  cpu.write = (addr, value) => { seen.push(`W${hex(addr, 4)}=${hex(value, 2)}`); memory[addr] = value; };
  cpu.step();
  return seen;
}

describe('6507 bus', () => {
  it('makes one access a cycle in every instruction that ends', () => {
    const wrong: string[] = [];
    for (let op = 0; op < 256; op++) {
      if (CYCLES[op] === 0) continue;
      // Each branch opcode tests a flag for 0 or 1: set it so none is taken.
      const taken = (op & 0x1F) === 0x10;
      const p = taken && (op & 0x20) === 0 ? 0xE7 : 0x24;
      const made = trace([op, 0x10, 0x03], { p }).length;
      if (made !== CYCLES[op]) wrong.push(`$${op.toString(16)}: ${made}, not ${CYCLES[op]}`);
    }
    expect(wrong).toEqual([]);
  });

  it('PLA reads the next byte, then the stack before moving the pointer', () => {
    expect(trace([0x68], { sp: 0xFD })).toEqual(['R0200', 'R0201', 'R01FD', 'R01FE']);
  });

  it('JSR pushes before it fetches the high byte of its target', () => {
    expect(trace([0x20, 0x34, 0x12]))
      .toEqual(['R0200', 'R0201', 'R01FF', 'W01FF=02', 'W01FE=02', 'R0202']);
  });

  it('a JSR whose own high byte is on the stack goes where the push put it', () => {
    const cpu = new M6507();
    const memory = new Uint8Array(0x10000);
    // The JSR ends at $01FF, where its return address's high byte (01) lands.
    memory.set([0x20, 0x55, 0x12], 0x01FD);
    cpu.read = (addr) => memory[addr];
    cpu.write = (addr, value) => { memory[addr] = value; };
    cpu.pc = 0x01FD;
    cpu.sp = 0xFF;
    cpu.step();
    expect(cpu.pc).toBe(0x0155);
  });

  it('RTS reads the last byte of the JSR before going on', () => {
    expect(trace([0x60], { sp: 0xFD, mem: { 0x01FE: 0x34, 0x01FF: 0x12 } }))
      .toEqual(['R0200', 'R0201', 'R01FD', 'R01FE', 'R01FF', 'R1234']);
  });

  it('BRK skips a byte, and pushes on cycles 3 to 5', () => {
    expect(trace([0x00])).toEqual(
      ['R0200', 'R0201', 'W01FF=02', 'W01FE=02', 'W01FD=34', 'RFFFE', 'RFFFF']);
  });

  it('a taken branch reads the next opcode, and the wrong page when it leaves it', () => {
    expect(trace([0xD0, 0x10])).toEqual(['R0200', 'R0201', 'R0202']);
    expect(trace([0xD0, 0x20], { at: 0x02F0 })).toEqual(['R02F0', 'R02F1', 'R02F2', 'R0212']);
  });

  it('INC writes the old value back before the new one', () => {
    expect(trace([0xEE, 0x00, 0x03], { mem: { 0x0300: 0x7F } }))
      .toEqual(['R0200', 'R0201', 'R0202', 'R0300', 'W0300=7F', 'W0300=80']);
  });

  it('page-zero indexing reads the address before indexing', () => {
    expect(trace([0xB5, 0xF0], { x: 0x20 })).toEqual(['R0200', 'R0201', 'R00F0', 'R0010']);
    expect(trace([0xA1, 0xF0], { x: 0x0F, mem: { 0xFF: 0x34, 0x00: 0x12 } }))
      .toEqual(['R0200', 'R0201', 'R00F0', 'R00FF', 'R0000', 'R1234']);
  });

  it('an indexed store reads before its carry even on the same page', () => {
    expect(trace([0x9D, 0x10, 0x03], { x: 1 })).toEqual(['R0200', 'R0201', 'R0202', 'R0311', 'W0311=00']);
    expect(trace([0xBD, 0xF0, 0x03], { x: 0x20 })).toEqual(['R0200', 'R0201', 'R0202', 'R0310', 'R0410']);
  });
});
