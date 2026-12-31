/**
 * Z80 PIO, from Zilog's Z80 PIO Technical Manual: which control word a byte is,
 * which lines each mode drives, what a read returns, and what a reset leaves. The
 * handshake and the interrupts are not modelled.
 */

import { describe, expect, it } from 'vitest';
import { PIO_PORT_A as A, PIO_PORT_B as B, Z80Pio } from '@/cores/z80-pio.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const OUTPUT = 0x0F, INPUT = 0x4F, BIT_CONTROL = 0xCF;

function setup(): { pio: Z80Pio; lines: [number, number, number][] } {
  const pio = new Z80Pio();
  const lines: [number, number, number][] = [];
  pio.onLines = (port, levels, driven) => { lines.push([port, levels, driven]); };
  return { pio, lines };
}

describe('Z80 PIO', () => {
  it('drives nothing after a reset, and reads its lines', () => {
    const { pio, lines } = setup();
    pio.writeControl(B, OUTPUT);
    pio.writeData(B, 0xA5);
    lines.length = 0;
    pio.reset();
    expect(lines).toEqual([[A, 0, 0], [B, 0, 0]]);
    pio.inputs[B] = () => 0x3C;
    expect(pio.readData(B)).toBe(0x3C);
    pio.writeControl(B, OUTPUT);
    expect(lines.at(-1)).toEqual([B, 0x00, 0xFF]);      // the output register was cleared
  });

  it('keeps the output register while the port is an input, and drives it on the change to output', () => {
    const { pio, lines } = setup();
    pio.writeControl(B, INPUT);
    pio.writeData(B, 0x5A);
    expect(lines.every(([, , driven]) => driven === 0)).toBe(true);
    pio.writeControl(B, OUTPUT);
    expect(lines.at(-1)).toEqual([B, 0x5A, 0xFF]);
  });

  it('reads back its output register in output mode, not the lines', () => {
    const { pio } = setup();
    pio.inputs[A] = () => 0x00;
    pio.writeControl(A, OUTPUT);
    pio.writeData(A, 0x81);
    expect(pio.readData(A)).toBe(0x81);
  });

  it('takes the byte after a mode 3 word as the direction, even one that looks like a mode', () => {
    const { pio, lines } = setup();
    pio.writeData(B, 0xFF);
    pio.writeControl(B, BIT_CONTROL);
    pio.writeControl(B, 0x4F);                          // b7, b5, b4 outputs
    expect(lines.at(-1)).toEqual([B, 0xB0, 0xB0]);
    pio.writeControl(B, OUTPUT);                        // and the next is a mode again
    expect(lines.at(-1)).toEqual([B, 0xFF, 0xFF]);
  });

  it('mixes the output register and the lines in a mode 3 read', () => {
    const { pio } = setup();
    pio.inputs[B] = () => 0x55;
    pio.writeData(B, 0xAA);
    pio.writeControl(B, BIT_CONTROL);
    pio.writeControl(B, 0x0F);                          // low half in, high half out
    expect(pio.readData(B)).toBe(0xA5);
  });

  it('takes the byte after an interrupt word with bit 4 set as the mask', () => {
    const { pio, lines } = setup();
    pio.writeControl(B, 0x97);
    lines.length = 0;
    pio.writeControl(B, OUTPUT);                        // the mask, so still an input
    expect(lines).toEqual([]);
    expect(pio.debugState(B)).toMatchObject({ mask: 0x0F, driven: 0 });
    pio.writeControl(B, OUTPUT);
    expect(lines).toEqual([[B, 0, 0xFF]]);
  });

  it('has no mask after an interrupt word without bit 4', () => {
    const { pio } = setup();
    pio.writeControl(B, 0x87);
    pio.writeControl(B, OUTPUT);
    expect(pio.debugState(B).driven).toBe(0xFF);
  });

  it('takes an even byte as the vector and leaves the mode alone', () => {
    const { pio } = setup();
    pio.writeControl(B, OUTPUT);
    pio.writeControl(B, 0x4E);
    expect(pio.debugState(B)).toMatchObject({ vector: 0x4E, mode: 0 });
  });

  it('changes only the enable with a word ending in 0011', () => {
    const { pio } = setup();
    pio.writeControl(B, 0xE7);                          // enable, AND, active high
    pio.writeControl(B, 0x03);
    expect(pio.debugState(B).interruptControl).toBe(0x60);
    pio.writeControl(B, 0x83);
    expect(pio.debugState(B).interruptControl).toBe(0xE0);
  });

  it('keeps the ports apart', () => {
    const { pio } = setup();
    pio.writeControl(A, BIT_CONTROL);
    pio.writeControl(B, OUTPUT);                        // B's mode, not A's direction
    pio.writeData(A, 0x12);
    pio.writeData(B, 0x34);
    expect(pio.debugState(B)).toMatchObject({ mode: 0, output: 0x34 });
    expect(pio.debugState(A)).toMatchObject({ mode: 3, output: 0x12, direction: 0xFF });
  });

  it('is restored between a mode 3 word and its direction', () => {
    const { pio } = setup();
    pio.writeData(B, 0xFF);
    pio.writeControl(B, BIT_CONTROL);
    const w = new StateWriter();
    pio.saveState(w);
    const other = new Z80Pio();
    other.loadState(new StateReader(w.finish()));
    other.writeControl(B, OUTPUT);                      // the direction: b7-b4 outputs
    expect(other.debugState(B)).toMatchObject({ mode: 3, output: 0xFF, driven: 0xF0 });
  });
});
