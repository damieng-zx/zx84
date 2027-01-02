/** Headless TMS9918A scanlines and optional ColecoVision cartridge replays. */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { Tms9918a, VDP_HEIGHT, VDP_WIDTH, type VdpMode } from '@/cores/tms9918a.ts';
import { ColecovisionMachine } from '@/machines/colecovision/colecovision-machine.ts';
import { crc32 } from '@/utils/crc32.ts';

export const colecoGames = {
  'Antarctic Adventure': '275c800e', Frogger: '20502339', Galaxian: '987bc7ac', 'Donkey Kong': '3c77198c',
};

interface Workload {
  name: string;
  batch: number;
  replay: number;
  vdp: Tms9918a;
  pixels: Uint8Array;
  run(frames: number): void;
  destroy(): void;
}

function scene(mode: VdpMode): Workload {
  const vdp = new Tms9918a();
  const pixels = new Uint32Array(VDP_WIDTH * VDP_HEIGHT);
  // Separate name, pattern, colour and sprite tables. End the sprite list
  // immediately so these cases isolate the background renderer.
  const graphics2 = mode === 'graphics2';
  const r1 = mode === 'text' ? 0x50 : mode === 'multicolor' ? 0x48 : 0x40;
  vdp.regs.set([graphics2 ? 2 : 0, r1, 6, graphics2 ? 0xff : 0x80, graphics2 ? 3 : 0, 0x3e, 0, 0xf4]);
  let seed = 42;
  for (let i = 0; i < vdp.vram.length; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    vdp.vram[i] = seed >>> 24;
  }
  vdp.vram[0x1f00] = 0xd0;
  if (vdp.mode() !== mode) throw Error(mode);
  let frame = 0;
  return {
    name: mode, batch: 200, replay: 32, vdp, pixels: new Uint8Array(pixels.buffer),
    run(frames: number) {
      for (let f = 0; f < frames; f++) {
        vdp.regs[7] = 0xf0 | (frame++ & 15);
        for (let y = 0; y < VDP_HEIGHT; y++) vdp.renderScanline(pixels, y * VDP_WIDTH, y);
      }
    },
    destroy() {},
  };
}

// Pairs overlap horizontally and start every 12 lines. Magnified 16×16
// patterns also exercise the four-sprite limit and fifth-sprite status.
function spriteScene(size: 8 | 16, magnified = false): Workload {
  const c = scene('graphics2');
  const { regs, vram } = c.vdp;
  regs[1] |= (size === 16 ? 2 : 0) | (magnified ? 1 : 0);
  regs[6] = 7; // Sprite patterns at 0x3800, beyond the Graphics II colours.
  for (let s = 0; s < 32; s++) {
    const pair = s >> 1;
    const x = pair * 37 + (s & 1) * 5;
    vram.set([pair * 12 - 1, x, s * 4, (s % 15) + 1], 0x1f00 + s * 4);
  }
  return { ...c, name: 'sprites-' + size + (magnified ? '-double' : '') };
}

export async function bootCartridge(dir: string, name: string, checksum: string, mode: 'none' | 'bandlimited') {
  const data = readFileSync(join(dir, checksum + '.col'));
  if (crc32(data) !== parseInt(checksum, 16)) throw Error('Wrong cartridge for ' + name);
  const m = new ColecovisionMachine('colecovision', null);
  m.services.roms.installSystemRom(readFileSync(join(dir, 'ntsc-bios.rom')));
  const result = await m.services.media.mount(data, name + '.col');
  if (!result.ok) throw Error('Cannot mount ' + name);
  m.reset();
  m.ay.antialias = m.psg.antialias = mode;
  // Follow the library's controller sequence through both selection screens.
  const { input } = m.services;
  const key = { code: 'Digit1', key: '1', shift: false, ctrl: false, alt: false };
  m.runUntil(900);
  for (let i = 0; i < 2; i++) {
    input.keyDown(key); m.runUntil(8); input.keyUp(key); m.runUntil(206);
  }
  input.joystick!.press('fire', true, 'auto', 0);
  input.joystick!.press('right', true, 'auto', 0);
  if (m.stopReason || m.frameNumber !== 1328) throw Error(name + ' stopped during startup');
  return m;
}

async function cartridge(dir: string, name: string, checksum: string): Promise<Workload> {
  const m = await bootCartridge(dir, name, checksum, 'none');
  function run(frames: number) {
    const end = m.frameNumber + frames;
    m.runUntil(frames);
    if (m.stopReason || m.frameNumber !== end) throw Error(name + ' stopped');
  }
  return { name, batch: 50, replay: 600, vdp: m.vdp, pixels: m.pixels, run, destroy: () => m.destroy() };
}

export async function workloads(dir?: string, sprites = false) {
  const cases = [scene('graphics1'), scene('graphics2'), scene('text'), scene('multicolor')];
  if (sprites) cases.push(spriteScene(8), spriteScene(16), spriteScene(16, true));
  if (dir) for (const [name, checksum] of Object.entries(colecoGames)) cases.push(await cartridge(dir, name, checksum));
  return cases;
}

interface Result {
  samples: number[];
  frames: number;
  changedFrames: number;
  digest: string;
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

async function main() {
  const { values } = parseArgs({ options: {
    sprites: { type: 'boolean' }, games: { type: 'string' }, save: { type: 'string' }, compare: { type: 'string' },
  } });
  const before: Record<string, Result> | undefined = values.compare
    ? JSON.parse(readFileSync(values.compare, 'utf8')) : undefined;
  const results: Record<string, Result> = {};
  const cases = await workloads(values.games, values.sprites);
  for (const c of cases) results[c.name] = { samples: [], frames: c.replay, changedFrames: 0, digest: '' };
  if (before && Object.keys(before).join() !== Object.keys(results).join()) throw Error('Different workloads');

  for (let round = 0; round < 12; round++) {
    for (let j = 0; j < cases.length; j++) {
      const c = cases[(round + j) % cases.length];
      const start = performance.now();
      c.run(c.batch);
      const us = (performance.now() - start) * 1000 / c.batch;
      if (round >= 3) results[c.name].samples.push(us);
    }
  }
  for (const c of cases) c.destroy();

  // Replay from the same initial state. Hashing and the activity check are untimed.
  for (const c of await workloads(values.games, values.sprites)) {
    const result = results[c.name];
    const hash = createHash('sha256');
    const previous = Buffer.alloc(c.pixels.length);
    for (let i = 0; i < result.frames; i++) {
      c.run(1);
      hash.update(c.pixels);
      hash.update(Uint8Array.of(c.vdp.statusRegister));
      if (i && !previous.equals(c.pixels)) result.changedFrames++;
      previous.set(c.pixels);
    }
    c.destroy();
    result.digest = hash.digest('hex');
    if (!result.changedFrames) throw Error(c.name + ' has a static display');
    const ref = before?.[c.name];
    if (ref && ref.digest !== result.digest) throw Error(c.name + ' pixels or status changed');
    const us = median(result.samples);
    const delta = ref ? ' (' + ((us / median(ref.samples) - 1) * 100).toFixed(2) + '%)' : '';
    console.log(c.name, us.toFixed(2) + ' µs/frame' + delta, result.changedFrames + ' changed frames');
  }
  if (values.save) writeFileSync(values.save, JSON.stringify(results, null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
