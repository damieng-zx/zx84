/** Deterministic TEXT check. Run with tsx and the source revision's tsconfig. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';

const { values } = parseArgs({ options: {
  capture: { type: 'string' }, compare: { type: 'string' },
} });
if (Boolean(values.capture) === Boolean(values.compare)) throw Error('Choose --capture DIR or --compare DIR');
if (values.capture) mkdirSync(values.capture, { recursive: true });

let pixels = 0, frames = 0, now = 0;
function run(blend) {
  const machine = new Spectrum('zx128k', null);
  const rom = new Uint8Array(32768);
  rom.set([0x18, 0xfe]); // JR -2
  const font = rom.subarray(0x7d00);
  let seed = 1234;
  for (let i = 8; i < font.length; i++) {
    seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
    font[i] = (seed >>> 24) & 126;
  }
  machine.loadROM(rom);
  machine.reset();
  machine.setFrameBlend(blend);
  const driver = machine.services.probe.transcribe;
  const screen = machine.textScreen;
  for (let n = 0; n < 768; n++) {
    screen[6144 + n] = (n % 7 + 1) | (n % 3 ? 0 : 0x90);
    for (let y = 0; y < 8; y++) {
      screen[(n & 255) + ((n & 768) << 3) + (y << 8)] = font[8 * (1 + n % 26) + y];
    }
  }

  // Copy on submission, since the overlay writes back to the same framebuffer.
  let final, overlay;
  machine.display = {
    needsRefresh: false, submissionId: 0,
    updateTexture(data) { this.submissionId++; final = Buffer.from(data); },
  };
  machine.running = true;
  machine.lastFrameTime = now;
  machine.onFrame = () => { overlay = driver.active ? driver.run() : null; };
  let previous, changes = 0;
  for (let i = 0; i < 48; i++) {
    if (i === 2 || i === 32) driver.activate();
    if (i === 28 || i === 46) driver.deactivate();
    // Start static, then mix changing graphics and attributes with matched text.
    if (i >= 8) {
      screen[(i * 17) & 255] ^= 0x55;
      screen[6144 + i] ^= 0x38;
    }
    now += 20;
    final = undefined;
    machine.frameLoop();
    if (!final || !final.length) throw Error('No picture at frame ' + i);
    if (driver.active && !overlay.text.trim()) throw Error('No recognized text at frame ' + i);
    if (previous && !previous.equals(final)) changes++;
    previous = final;
    const name = (blend ? 'blend-' : 'raw-') + i;
    const data = Buffer.concat([final, Buffer.from(JSON.stringify(overlay))]);
    if (values.capture) writeFileSync(join(values.capture, name), data);
    if (values.compare && !data.equals(readFileSync(join(values.compare, name)))) {
      throw Error('Picture or overlay changed at ' + name);
    }
    frames++;
    pixels += final.length / 4;
  }
  if (changes < 10) throw Error('Moving scene stalled');
  console.log(blend ? 'Blended' : 'Raw', machine.display.submissionId, 'submissions for 48 frames');
  machine.destroy();
}

const clock = globalThis.performance;
const request = globalThis.requestAnimationFrame;
try {
  globalThis.performance = { now: () => now };
  globalThis.requestAnimationFrame = () => 0;
  run(false);
  run(true);
  console.log(values.capture ? 'Captured' : 'Matched', frames, 'frames and overlays,', pixels, 'pixels');
} finally {
  globalThis.performance = clock;
  globalThis.requestAnimationFrame = request;
}
