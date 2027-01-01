/**
 * The 9512's printer controller, against John Elliott's PCW hardware guide §6.2
 * and §6.3: a command is a byte to &01FC and one to &00FC; bit 0 of &FD says an
 * answer waits at &00FC; "initialise" (&12) answers 0 for OK; &01FC reads the
 * printer's condition, where bits 7, 6 and 1 are faults and bits 5-2 are ribbon,
 * paper, cover and bail bar in place.
 */
import { describe, expect, it } from 'vitest';
import { PcwMachine } from '@/machines/pcw/pcw-machine.ts';

const DATA = 0x0FC, COMMAND = 0x1FC, STATUS = 0x0FD;

describe('PCW 9512 printer controller', () => {
  it('answers the first thing the 9512\'s CP/M sends it', () => {
    const { cpu } = new PcwMachine('pcw9512');
    expect(cpu.portIn(STATUS) & 0x01).toBe(0);
    cpu.portOut(COMMAND, 0x12); cpu.portOut(DATA, 0);
    expect(cpu.portIn(STATUS) & 0x01).toBe(1);
    expect(cpu.portIn(DATA)).toBe(0);
    expect(cpu.portIn(STATUS) & 0x01).toBe(0);
  });

  it('says nothing back to a command that has no answer', () => {
    const { cpu } = new PcwMachine('pcw9512');
    cpu.portOut(COMMAND, 0xC0); cpu.portOut(DATA, 0x41);
    expect(cpu.portIn(STATUS) & 0x01).toBe(0);
  });

  it('has ribbon, paper, cover and bail bar in place and no fault', () => {
    const { cpu } = new PcwMachine('pcw9512');
    expect(cpu.portIn(COMMAND) & 0b1111_1110).toBe(0b0011_1100);
  });

  it('looks finished to an 8256\'s CP/M until software for it initialises it', () => {
    const { cpu } = new PcwMachine('pcw9512');
    expect(cpu.portIn(STATUS) & 0x40).toBe(0x40);
    cpu.portOut(COMMAND, 0x12); cpu.portOut(DATA, 0);
    expect(cpu.portIn(STATUS) & 0x40).toBe(0);
  });

  it('is not in a matrix PCW, which has no command port', () => {
    const { cpu } = new PcwMachine('pcw8256');
    cpu.portOut(COMMAND, 0x12); cpu.portOut(DATA, 0);
    expect(cpu.portIn(STATUS)).toBe(0xC4);
  });
});
