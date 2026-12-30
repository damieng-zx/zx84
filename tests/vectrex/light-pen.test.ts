/**
 * The Vectrex light pen, and the 2K of RAM in the Animaction cartridge.
 *
 * What is documented: the pen gives a negative edge on its port's button 4 when
 * it senses light, it has no switch, and it goes in port 2 (or port 1 for Engine
 * Analyzer). Button 4 of port 2 is VIA CA1 and that of port 1 is /FIRQ. The size
 * of its spot is ours, so only places well inside and well outside it are used.
 *
 * The Art Master tests run the real system ROM and cartridges from `mcp/.cache`
 * and skip without them.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { vectrexDescriptor } from '@/machines/vectrex/descriptor.ts';
import { lightPenPort } from '@/machines/vectrex/light-pen.ts';
import { VectrexMachine } from '@/machines/vectrex/vectrex-machine.ts';

const CACHE = join(process.cwd(), 'mcp', '.cache');
const ROM = join(CACHE, 'vectrex-system.rom');
const cart = (crc: string) => join(CACHE, 'vectrex', 'carts', `${crc}.bin`);
const ART_MASTER = cart('c8e2f247');
const ANIMACTION = cart('9f62e167');

const frames = (m: VectrexMachine, n: number) => { for (let i = 0; i < n; i++) m.tick(); };

/** Hold the pen at (x, y) in half screen widths from the centre, +y up. */
const aim = (m: VectrexMachine, x: number, y: number) =>
  m.services.input.lightSensor!.aim({ x: (x + 1) / 2, y: (1 - y / 1.25) / 2 });

/** A machine running NOPs whose beam rests at the centre of the screen. */
function beamAtCentre(port: 0 | 1 | null, { z = 0x7F, blanked = false } = {}): VectrexMachine {
  const m = new VectrexMachine('vectrex', null);
  const rom = new Uint8Array(0x2000).fill(0x12);
  rom[0x1FFE] = 0xF0; rom[0x1FFF] = 0x00;
  m.loadROM(rom);
  m.reset();
  m.plugLightPen(port);
  const via = (reg: number, val: number) => m.memory.writeByte(0xD000 + reg, val);
  via(3, 0xFF); via(2, 0x9F);        // ports A and B (less PB5, PB6) are outputs
  via(1, z);                         // the DAC...
  via(0, 0x84);                      // ...into the Z sample-and-hold; ramp off
  via(12, blanked ? 0xCC : 0xEC);    // CA2 low: /ZERO, at the centre; CB2 high: beam on
  return m;
}

describe('Vectrex light pen', () => {
  it('is offered for either port, and the setting says which', () => {
    const pens = vectrexDescriptor('vectrex').ui.lightSensorTypes!;
    expect(pens.map(p => [p.kind, lightPenPort(p.id)])).toEqual([['pen', 1], ['pen', 0]]);
    expect(lightPenPort('none')).toBeNull();
    expect(lightPenPort('magnum-aux')).toBeNull();
  });

  it('in port 2 pulls button 4 low under the beam: a CA1 edge and the PSG bit', () => {
    const m = beamAtCentre(1);
    aim(m, 0, 0);
    frames(m, 1);
    expect(m.via.ifr & 0x02).toBe(0x02);
    m.psg.ay.selectRegister(14);
    expect(m.psg.readSelected()).toBe(0x7F);
    expect(m.cpu.firqLine).toBe(false);
  });

  it('in port 1 pulls /FIRQ instead', () => {
    const m = beamAtCentre(0);
    aim(m, 0, 0);
    frames(m, 1);
    expect(m.cpu.firqLine).toBe(true);
    expect(m.via.ifr & 0x02).toBe(0);
    m.psg.ay.selectRegister(14);
    expect(m.psg.readSelected()).toBe(0xF7);
  });

  it.each([
    ['away to the side', 1, 0.2, 0, {}],
    ['away up the screen', 1, 0, 0.2, {}],
    ['over a blanked beam', 1, 0, 0, { blanked: true }],
    ['over a beam too weak to light the screen', 1, 0, 0, { z: 0x10 }],
    ['when no pen is plugged in', null, 0, 0, {}],
  ] as const)('sees nothing %s', (_what, port, x, y, beam) => {
    const m = beamAtCentre(port, beam);
    aim(m, x, y);
    frames(m, 2);
    expect(m.via.ifr & 0x02).toBe(0);
    expect(m.psg.buttonLines).toBe(0xFF);
  });

  it('sees nothing when it is taken off the screen, and lets go of the line', () => {
    const m = beamAtCentre(1);
    aim(m, 0, 0);
    frames(m, 1);
    expect(m.psg.buttonLines).toBe(0x7F);
    m.services.input.lightSensor!.aim(null);
    frames(m, 1);
    expect(m.psg.buttonLines).toBe(0xFF);
  });

  it('does not hide or release button 4 of its port, which shares the line', () => {
    const m = beamAtCentre(1);
    m.setButton(1, 4, true);
    aim(m, 0, 0);
    frames(m, 1);
    m.plugLightPen(null);
    expect(m.psg.buttonLines).toBe(0x7F);
    m.setButton(1, 4, false);
    expect(m.psg.buttonLines).toBe(0xFF);
  });
});

/** The system ROM's title screens, then the cartridge's first screen. */
function boot(image: string): VectrexMachine {
  const m = new VectrexMachine('vectrex', null);
  m.loadROM(new Uint8Array(readFileSync(ROM)));
  m.memory.cart.insert(new Uint8Array(readFileSync(image)), image);
  m.reset();
  m.plugLightPen(1);
  frames(m, 1000);
  return m;
}

/** Distance from the pen to the centre of what is drawn round it, or null. */
function drawnBy(m: VectrexMachine, x: number, y: number): number | null {
  const px = (x + 1) * 320, py = 400 - y * 320, reach = 60;
  let sx = 0, sy = 0, sum = 0;
  for (let j = Math.round(py) - reach; j < py + reach; j++) {
    for (let i = Math.round(px) - reach; i < px + reach; i++) {
      const v = m.pixels[(j * 640 + i) * 4];
      if (v > 60) { sx += v * i; sy += v * j; sum += v; }
    }
  }
  return sum === 0 ? null : Math.hypot(sx / sum - px, sy / sum - py) / 320;
}

describe.skipIf(!existsSync(ROM) || !existsSync(ART_MASTER))('Art Master', { timeout: 60_000 }, () => {
  it('opens SKETCH when the pen points at it, and its crosshair follows the pen', () => {
    const m = boot(ART_MASTER);
    aim(m, 0, 0.45);                 // the word SKETCH
    frames(m, 60);
    m.setButton(0, 3, true);         // move without drawing
    let [x, y] = [0, 0];             // where SKETCH puts the crosshair
    aim(m, x, y);
    frames(m, 20);
    // Right, up, left, down and home: a crosshair that took the wrong side of its
    // ring for the pen would go the wrong way on one of them.
    for (const [tx, ty] of [[0.3, 0], [0.3, 0.3], [-0.3, 0.3], [-0.3, -0.3], [0, 0]]) {
      for (let i = 1; i <= 40; i++) { aim(m, x + (tx - x) * i / 40, y + (ty - y) * i / 40); frames(m, 1); }
      [x, y] = [tx, ty];
      frames(m, 10);
      expect(drawnBy(m, x, y), `crosshair at ${x}, ${y}`).toBeLessThan(0.05);
    }
  });
});

describe('cartridge RAM', () => {
  it('an ordinary cartridge repeats its ROM at $2000 and ignores writes', () => {
    const m = beamAtCentre(null);
    m.memory.cart.insert(new Uint8Array(0x2000).fill(0x55), 'plain');
    m.memory.writeByte(0x2000, 0xAA);
    expect(m.memory.readByte(0x2000)).toBe(0x55);
  });

  it.skipIf(!existsSync(ANIMACTION))('Animaction has 2K at $2000-$27FF, and ROM on either side', () => {
    const m = beamAtCentre(null);
    const image = new Uint8Array(readFileSync(ANIMACTION));
    m.memory.cart.insert(image, 'animaction');
    m.memory.writeByte(0x2000, 0xA5);
    m.memory.writeByte(0x27FF, 0x5A);
    m.memory.writeByte(0x1FFF, image[0x1FFF] ^ 0xFF);
    m.memory.writeByte(0x2800, image[0x0800] ^ 0xFF);
    expect(m.memory.readByte(0x2000)).toBe(0xA5);
    expect(m.memory.readByte(0x27FF)).toBe(0x5A);
    expect(m.memory.readByte(0x1FFF)).toBe(image[0x1FFF]);
    expect(m.memory.readByte(0x2800)).toBe(image[0x0800]);
  });
});
