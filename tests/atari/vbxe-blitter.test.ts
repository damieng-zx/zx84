/** FX 1.26 pp. 30-37. BCB offsets and pixel examples are specified
 * directly here, independent of the decoder. */
import { expect, it } from 'vitest';
import { Vbxe } from '@/machines/atari/vbxe/vbxe.ts';

function board() {
  const v = new Vbxe(0xd640, new Uint32Array(256));
  // One byte from $100 to $200. Pitch 4, unit horizontal steps.
  v.ram.set([0,1,0,4,0,1, 0,2,0,4,0,1, 0,0,0, 255,0,0,0,0,0]);
  return v;
}

function run(v: Vbxe, mode = 0) {
  v.ram[20] = mode;
  v.write(0xd653, 1);
  v.blitter.advance(32);
}

it.each([
  [0, 0x31], [1, 0x31], [2, 0x23], [3, 0xf3], [4, 0x30], [5, 0xc3],
])('mode %i combines the masked source and destination', (mode, result) => {
  const v = board();
  v.ram[0x100] = 0xbe;
  v.ram[0x200] = 0xf2;
  v.ram[15] = 0x3f;
  v.ram[16] = 0x0f; // (BE & 3F) ^ 0F = 31
  run(v, mode);
  expect(v.ram[0x200]).toBe(result);
});

it('handles independent nibble transparency in mode 6', () => {
  const v = board();
  v.ram.set([0x07, 0xb0], 0x100);
  v.ram.set([0x83, 0x5f], 0x200);
  v.ram[12] = 1;
  run(v, 6);
  expect([...v.ram.slice(0x200, 0x202)]).toEqual([0x87, 0xbf]);
});

it('latches the first collision in a selected 32-colour group', () => {
  const v = board();
  v.ram.fill(1, 0x100, 0x103);
  v.ram.set([31, 32, 33], 0x200);
  v.ram[12] = 2;
  v.ram[17] = 2;
  run(v, 1);
  expect(v.read(0xd650)).toBe(32);
});

it('steps backwards across the end of VRAM with a negative row pitch', () => {
  const v = board();
  v.ram.set([1,0,0,0xfe,0x1f,0xff]);
  v.ram[12] = v.ram[14] = 1;
  v.ram.set([0x66, 0x77], 0x7fffe);
  run(v);
  expect([...v.ram.slice(0x204, 0x206)]).toEqual([0x77, 0x66]);
});

it('repeats a two-byte pattern before zooming and clips the last repetition', () => {
  const v = board();
  v.ram.set([3,4,5], 0x100);
  v.ram[9] = 6;
  v.ram[12] = 2;
  v.ram[18] = 0x11;
  v.ram[19] = 0x81;
  run(v);
  expect([...v.ram.slice(0x200, 0x20c)]).toEqual([3,3,4,4,3,3,3,3,4,4,3,3]);
});

it('reads overlapping source bytes in bus order', () => {
  const v = board();
  v.ram.set([1,1], 6); // destination $101
  v.ram[12] = 3;
  v.ram[0x100] = 9;
  run(v);
  expect([...v.ram.slice(0x101, 0x105)]).toEqual([9,9,9,9]);
});

it('chains packed 21-byte commands and acknowledges the completion IRQ', () => {
  const v = board();
  v.ram.copyWithin(21, 0, 21);
  v.ram[21 + 6] = 1;
  v.ram[21 + 15] = 0;
  v.ram[21 + 16] = 42;
  v.ram[0x100] = 13;
  v.write(0xd654, 1);
  run(v, 8);
  const irq = v.read(0xd654);
  v.write(0xd654, 1);
  expect([v.ram[0x200], v.ram[0x201], irq, v.read(0xd654)]).toEqual([13,42,1,0]);
});

it('can abort a long transfer while busy without generating an interrupt', () => {
  const v = board();
  v.ram[12] = 255;
  v.write(0xd654, 1);
  v.write(0xd653, 1);
  const fetching = v.read(0xd653);
  v.blitter.advance(4);
  const drawing = v.read(0xd653);
  v.write(0xd653, 0);
  expect([fetching, drawing, v.read(0xd653), v.read(0xd654)]).toEqual([1,2,0,0]);
});
