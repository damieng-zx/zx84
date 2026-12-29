import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createFrameIndicators, joystickFireButtonCount } from '@/machines/machine.ts';
import { readPort } from '@/machines/sam-coupe/io.ts';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';

function board() {
  const m = new SamCoupeMachine('sam-coupe', null, 512);
  m.reset();
  return m;
}

describe('SAM joystick splitter', () => {
  // interfaces.md: on both rows K1 through K5 are fire, up, down, right, left.
  it.each([
    ['left', 0x0f], ['right', 0x17], ['down', 0x1b], ['up', 0x1d], ['fire', 0x1e],
  ] as const)('puts %s on the selected player’s row only', (dir, expected) => {
    const m = board();
    const joy = m.services.input.joystick!;
    for (const player of [0, 1]) {
      joy.press(dir, true, 'fixed', player);
      expect(readPort(m, 0xeffe, 0) & 31).toBe(player === 0 ? expected : 31);
      expect(readPort(m, 0xf7fe, 0) & 31).toBe(player === 1 ? expected : 31);
      expect(readPort(m, 0xfffe, 0) & 31).toBe(31);
      joy.press(dir, false, 'fixed', player);
    }
    m.destroy();
  });

  it('releases Fire only after the last keyboard, gamepad or pointer hold', () => {
    const m = board();
    const joy = m.services.input.joystick!;
    const fire = (source: string, down: boolean) => joy.press('fire', down, 'fixed', 0, source);
    fire('Space', true);
    fire('AltRight', true);
    fire('Space', false);
    expect(readPort(m, 0xeffe, 0) & 1).toBe(0);
    fire('gamepad', true);
    fire('AltRight', false);
    fire('pad', false); // pointer leaves an unpressed button
    expect(m.keyboard.joystickActive).toBe(true);
    expect(readPort(m, 0xeffe, 0) & 1).toBe(0);
    fire('gamepad', false);
    expect(readPort(m, 0xeffe, 0) & 1).toBe(1);
    expect(m.keyboard.joystickActive).toBe(false);
    m.destroy();
  });

  it('keeps the two fire buttons independent of held 0 and 1 keys', () => {
    const m = board();
    const input = m.services.input;
    const joy = input.joystick!;
    expect(joystickFireButtonCount(m.descriptor.ui)).toBe(1);
    input.charDown!('0');
    input.keyMatrix!.setKey(3, 0, true); // 1
    joy.press('fire', true, 'fixed', 0);
    joy.press('fire', true, 'fixed', 1);
    joy.press('left', true, 'fixed', 0);
    expect(readPort(m, 0xeffe, 0) & 31).toBe(0x0e);
    joy.press('fire', false, 'fixed', 0);
    input.keyMatrix!.setKey(3, 0, false);
    expect(readPort(m, 0xeffe, 0) & 31).toBe(0x0e);
    expect(readPort(m, 0xf7fe, 0) & 31).toBe(0x1e);
    input.charUp!('0');
    expect(readPort(m, 0xe7fe, 0) & 31).toBe(0x0e);
    input.releaseAll();
    expect(readPort(m, 0xe7fe, 0) & 31).toBe(31);
    m.destroy();
  });
});

function reads(m: SamCoupeMachine, start: number, count: number) {
  return Array.from({ length: count }, (_, i) => readPort(m, 0xfffe, start + 48 * i) & 15);
}

describe('SAMCo mouse', () => {
  it('clocks only on FFFE and combines cursor contacts without disturbing EAR or D4', () => {
    const m = board();
    const input = m.services.input;
    const mouse = input.mice!;
    mouse.setMode('samco');
    mouse.button(1, true, 'samco');
    input.charDown!('Control');
    input.charDown!('ArrowRight');
    expect(readPort(m, 0xfffe, 0)).toBe(0x4e);
    readPort(m, 0xfff9, 24);
    readPort(m, 0x7ffe, 48);
    expect(readPort(m, 0xfffe, 72)).toBe(0x4e);
    expect(readPort(m, 0xfffe, 120)).toBe(0x4c);
    mouse.setMode(null);
    expect(readPort(m, 0xfffe, 168)).toBe(0x4e);
    input.releaseAll();
    expect(reads(m, 216, 10)).toEqual(Array(10).fill(15));
    m.destroy();
  });

  it('latches buttons and signed Y then X, including movement arriving mid-packet', () => {
    const m = board();
    const mouse = m.services.input.mice!;
    mouse.setMode('samco');
    mouse.motion(0x123, 0x234, 'samco'); // Y = -564 = $DCC
    mouse.button(0, true, 'samco');
    mouse.button(2, true, 'samco');
    expect(reads(m, 0, 2)).toEqual([15, 15]);
    mouse.button(0, false, 'samco');
    mouse.motion(-2, -3, 'samco');
    expect(reads(m, 96, 8)).toEqual([10, 13, 12, 12, 1, 2, 3, 15]);
    expect(reads(m, 480, 10)).toEqual([15, 15, 11, 0, 0, 3, 15, 15, 14, 15]);
    m.services.input.releaseAll();
    expect(reads(m, 960, 10)).toEqual([15, 15, 15, 0, 0, 0, 0, 0, 0, 15]);
    m.destroy();
  });

  it('restarts at 180 T, retains aborted motion and accepts a missing terminator', () => {
    const m = board();
    const mouse = m.services.input.mice!;
    mouse.setMode('samco');
    mouse.motion(4097, 1, 'samco');
    mouse.button(0, true, 'samco');
    expect(reads(m, 0, 2)).toEqual([15, 15]);
    expect(readPort(m, 0xfffe, 48 + 179) & 15).toBe(14);
    expect(reads(m, 227 + 180, 9)).toEqual([15, 15, 14, 15, 15, 15, 0, 0, 1]);
    // The SAMCo driver finishes at X low. A later keyboard read is a strobe.
    expect(reads(m, 1500, 10)).toEqual([15, 15, 14, 0, 0, 0, 0, 0, 0, 15]);
    m.destroy();
  });

  it('distinguishes a ROM scan from packet activity and leaves the packet alone during probes', () => {
    const m = board();
    const frame = createFrameIndicators();
    m.services.input.mice!.setMode('samco');
    reads(m, 0, 1);
    m.services.probe.sample(frame);
    expect(frame.mouse).toBe(0);
    reads(m, 40, 2);
    m.services.probe.sample(frame);
    expect(frame.mouse).toBe(1);
    expect(readPort(m, 0xfffe, 128) & 15).toBe(0);
    m.destroy();
  });

  it.each(['portable', 'refresh'])('resumes an in-flight %s packet across frame INT without sticking buttons', async kind => {
    const m = board(), n = board();
    const mouse = m.services.input.mice!;
    mouse.setMode('samco');
    mouse.motion(0x456, -0x123, 'samco');
    mouse.button(1, true, 'samco');
    // Complete a frame with the last two reads just before the boundary.
    m.cpu.halted = true;
    reads(m, m.tStatesPerFrame - 80, 2);
    m.runUntil(1);
    mouse.motion(1, 0, 'samco');
    const from = m.services.snapshots!, to = n.services.snapshots!;
    if (kind === 'portable') {
      expect((await to.apply!(await from.save('samstate'), 'test.samstate')).ok).toBe(true);
    } else {
      expect(await to.restoreSync!(from.saveSync!()!)).toBe(true);
    }
    expect(reads(n, n.frameTime + 16, 8)).toEqual([13, 1, 2, 3, 4, 5, 6, 15]);
    expect(reads(n, n.frameTime + 500, 10)).toEqual([15, 15, 15, 0, 0, 0, 0, 0, 1, 15]);
    m.destroy();
    n.destroy();
  });
});

const rom = process.env.SAM_ROM ?? join(import.meta.dirname, '../../mcp/.cache/mgt/sam30-plc.rom');
const disk = process.env.SAM_MOUSE_DISK;

it.skipIf(!existsSync(rom) || !disk)('draws and clears with the SAMCo v1.2 BASIC mouse driver', async () => {
  const m = board();
  m.loadROM(new Uint8Array(readFileSync(rom)));
  const mouse = m.services.input.mice!;
  mouse.setMode('samco');
  expect((await m.services.media.mount(new Uint8Array(readFileSync(disk!)), 'mouse.dsk')).ok).toBe(true);
  m.armBootTrap('disk');
  function tap(key: string) {
    m.keyboard.charDown(key);
    m.runUntil(4);
    m.keyboard.charUp(key);
    m.runUntil(5);
  }
  m.runUntil(410);
  tap('2');
  m.runUntil(120);
  tap(' ');
  m.runUntil(35);
  // MOUSE starts at (128,95) and draws to XMOUSE,YMOUSE with BUTTON 3.
  expect(m.inspection.text()).toMatch(/y=95\s+x=128/);
  mouse.button(2, true, 'samco');
  for (let i = 0; i < 10; i++) {
    mouse.motion(4, -3, 'samco');
    m.runUntil(1);
  }
  mouse.button(2, false, 'samco');
  m.runUntil(12);
  expect(m.inspection.text()).toMatch(/y=125\s+x=168/);
  const dots = new Uint32Array(m.pixels.buffer);
  const end = (48 + 191 - 125) * 624 + 56 + 2 * 168;
  expect(dots[end]).not.toBe(dots[end + 2]);
  mouse.button(0, true, 'samco');
  m.runUntil(10);
  mouse.button(0, false, 'samco');
  m.runUntil(10);
  expect(m.inspection.text()).toMatch(/y=95\s+x=128/);
  expect(dots[end]).toBe(dots[end + 2]);
  m.destroy();
}, 15_000);
