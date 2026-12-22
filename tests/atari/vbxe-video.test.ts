/** Pixel expectations from the FX 1.26 Programmer's Manual, pp. 8-26.
 * A normal-width image starts eight GTIA pixels into the frame. */
import { expect, it } from 'vitest';
import { Vbxe } from '@/machines/atari/vbxe/vbxe.ts';
import { Gtia } from '@/machines/atari/gtia.ts';

const gtia = new Gtia();
const bits = new Uint8Array(336);

function display(list: number[], control = 1) {
  const v = new Vbxe(0xd640, new Uint32Array(256));
  // Label the 1024 entries with their indices so every pixel names its source.
  for (let i = 0; i < 1024; ++i) v.video.palette[i] = i;
  v.ram.set(list);
  v.write(0xd640, control);
  return v;
}

function line(v: Vbxe, y = 0, layer = 128) {
  v.video.beginLine(y);
  for (let x = 8; x < 10; x++) v.video.pixel(y * 336 + x, x, 42, layer, gtia, false, bits);
  return [...v.video.out.slice(672 * y + 16, 672 * y + 20)];
}

it('advances on blue and wraps colour 255 without changing palettes', () => {
  const v = new Vbxe(0xd640, new Uint32Array(256));
  v.write(0xd645, 2);
  v.write(0xd644, 255);
  v.write(0xd646, 255);
  v.write(0xd647, 1); // least significant bit ignored
  v.write(0xd648, 0);
  v.write(0xd648, 255);
  expect([v.video.palette[767], v.video.palette[512]]).toEqual([0xff0000ff, 0xffff0000]);
});

it.each([
  [0, [0x112,0x112,0x134,0x134]],
  [16, [0x101,0x102,0x103,0x104]],
  [32, [0x112,0x112,0x112,0x112]],
])('uses both horizontal samples at resolution flag %i', (mode, expected) => {
  const v = display([0x42, 128 | Number(mode), 0,1,0, 0,0]);
  v.ram.set([0x12, 0x34], 0x100);
  expect(line(v)).toEqual(expected);
});

it('repeats exactly count+1 lines and increments the 19-bit address across zero', () => {
  const v = display([0x62,0, 1, 255,255,7, 1,0, 4,128]);
  v.ram[0x7ffff] = 2;
  expect([line(v)[0], line(v, 1)[0], line(v, 2)[0]]).toEqual([258, 0x162, 42]);
});

it('keeps the final display instruction active through its last repeat', () => {
  const v = display([0x20,0, 1, 0x62,128, 1, 0,1,0, 2,0]);
  v.ram.set([1,2,3,4], 0x100);
  expect([0,1,2,3,4].map(y => line(v, y)[0])).toEqual([42,42,257,259,42]);
});

it.each([
  [1, [42,42,271,271]],
  [9, [42,42,42,42]],
  [13, [256,256,271,271]],
])('implements VIDEO_CONTROL transparency for %i', (control, expected) => {
  const v = display([0x42,128, 0,1,0, 0,0], Number(control));
  v.ram.set([0,15], 0x100);
  expect(line(v)).toEqual(expected);
});

it('wraps vertically scrolled text to a new character row', () => {
  const v = display([0xe1,0x81, 1, 0,1,0, 2,0, 1,7, 1]);
  v.ram.set([2,3, 4,0x85], 0x100);
  v.ram[0x817] = 0x40; // character 2, row 7, second pixel on
  v.ram[0x820] = 0x20; // character 4, row 0, third pixel on
  expect([line(v).slice(0,2), line(v,1).slice(0,2)]).toEqual([[259,42],[389,261]]);
});

it('latches a covered overlay collision independently of priority and clears on write', () => {
  const v = display([0x42,0x88, 0,1,0, 0,0, 0x11,128]);
  v.ram[0x100] = 32;
  v.write(0xd649, 2);
  const pixel = line(v, 0, 16)[0];
  const hit = v.read(0xd64a);
  v.write(0xd64a, 0);
  expect([pixel, hit, v.read(0xd64a)]).toEqual([42,16,0]);
});

it('uses local PF0, palette and priority from a four-byte attribute cell', () => {
  const v = display([0x4a,0x82, 0,1,0, 0,0, 0,2,0, 4,0]);
  v.ram.set([4,5], 0x100);
  v.ram.set([8,10,12,0x91], 0x200);
  v.write(0xd656, 0); // P1 behind every GTIA layer
  expect(line(v, 0, 16)).toEqual([520,520,520,520]);
});

it('changes red in the middle of a scanline before the green or blue write', () => {
  const v = new Vbxe(0xd640, new Uint32Array(256));
  v.write(0xd645, 1);
  v.write(0xd644, 3);
  v.ram.set([0x42,128, 0,1,0, 0,0]);
  v.ram.fill(3, 0x100, 0x240);
  v.write(0xd640, 1);
  v.video.beginLine(0);
  v.write(0xd646, 255, true);
  v.video.stamp(64);
  v.video.pixel(8, 8, 0, 128, gtia, false, bits);
  v.video.pixel(320, 320, 0, 128, gtia, false, bits);
  expect([v.video.out[16], v.video.out[640]]).toEqual([0xff000000, 0xff0000ff]);
});
