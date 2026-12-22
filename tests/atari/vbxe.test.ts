/** FX 1.26 Programmer's Manual pp. 7, 27-29, 38-46. Use distinct values
 * behind each mapping so reads from the wrong device cannot pass. */
import { afterEach, describe, expect, it } from 'vitest';
import { AtariMachine } from '@/machines/atari/atari-machine.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const machines: AtariMachine[] = [];
afterEach(() => { for (const m of machines.splice(0)) m.destroy(); });

function settings(fit: string, aspect?: string) {
  const values: Record<string, string | undefined> = { 'atari-vbxe': fit, 'atari-vbxe-aspect': aspect };
  return { get: <T>(key: string, fallback: T) => (values[key] ?? fallback) as T };
}

function boot(fit: string, model: 'atari130xe' | 'atari800' = 'atari130xe', aspect?: string) {
  const m = new AtariMachine(model, null);
  machines.push(m);
  m.prepare(settings(fit, aspect));
  m.reset();
  return m;
}

describe('VBXE installation', () => {
  it.each(['atari800', 'atari130xe'] as const)('leaves both probes open on stock %s', model => {
    const mem = boot(model === 'atari800' ? 'd640' : 'none', model).memory;
    expect([mem.readByte(0xd640), mem.readByte(0xd740)]).toEqual([255, 255]);
  });

  it('decodes only the selected address, including after VIDEO_CONTROL writes', () => {
    const mem = boot('d740').memory;
    mem.writeByte(0xd740, 7);
    expect([mem.readByte(0xd640), mem.readByte(0xd740), mem.peekByte(0xd741)]).toEqual([255, 16, 38]);
  });

  it('defaults to a 2x2 block per pixel of a 320x192 game at 2x', () => {
    const m = boot('d640');
    const s = m.descriptor.screen;
    expect([m.frameWidth, s.activeWidth * s.pixelAspectX * 2, s.activeHeight * 2]).toEqual([672, 640, 384]);
  });

  it('starts in the saved TV aspect with a 4:3 playfield', () => {
    const s = boot('d740', 'atari130xe', 'tv').descriptor.screen;
    expect([s.activeWidth * s.pixelAspectX * 2, s.activeHeight * 2]).toEqual([512, 384]);
  });

  it('publishes live aspect changes without resetting the game', () => {
    const m = boot('d640');
    const widths: number[] = [];
    m.onScreenChange = () => {
      const s = m.descriptor.screen;
      widths.push(s.activeWidth * s.pixelAspectX * 2);
    };
    m.vbxe!.ram[123] = 42;
    m.applySettings(settings('d640', 'tv'));
    m.applySettings(settings('d640', 'tv'));
    m.applySettings(settings('d640', 'square'));
    expect(widths).toEqual([512, 640]);
    expect(m.vbxe!.ram[123]).toBe(42);
  });

  it('offers the aspect control only while the board is present', () => {
    const m = boot('d640');
    expect(m.descriptor.screen.aspectChoice?.setting).toBe('atari-vbxe-aspect');
    m.prepare(settings('none', 'square'));
    expect(m.descriptor.screen.aspectChoice).toBeUndefined();
    expect(m.descriptor.screen.pixelAspectX).toBe(0.8);
  });
});

describe('MEMAC', () => {
  it('aligns the VRAM bank to window size, retaining the low bits when shrunk', () => {
    const m = boot('d640'), mem = m.memory;
    mem.writeByte(0xd65e, 0x39); // 8K at $3000, CPU only
    mem.writeByte(0xd65f, 0xff);
    mem.writeByte(0x3000, 0x21);
    mem.writeByte(0x4fff, 0x42);
    mem.writeByte(0xd65e, 0x38);
    mem.writeByte(0x3000, 0x63);
    const v = m.vbxe!.ram;
    expect([v[0x7e000], v[0x7ffff], v[0x7f000]]).toEqual([0x21, 0x42, 0x63]);
  });

  it('maps the XEX upload window at $B000 without modifying main RAM', () => {
    const m = boot('d640'), mem = m.memory;
    mem.writeByte(0xbfff, 0x33);
    mem.writeByte(0xd65e, 0xb8);
    mem.writeByte(0xd65f, 0x82);
    mem.writeByte(0xbfff, 0x55);
    expect([m.vbxe!.ram[0x2fff], mem.snapshot()[0xbfff], mem.readRam(0xbfff)]).toEqual([0x55, 0x55, 0x33]);
  });

  it('prioritises A over B separately for the CPU and ANTIC', () => {
    const m = boot('d640'), mem = m.memory;
    mem.writeByte(0xd65d, 0xc1); // both see bank 1
    mem.writeByte(0x4000, 0x97);
    mem.writeByte(0xd65e, 0x44); // ANTIC only
    mem.writeByte(0xd65f, 0x80);
    m.vbxe!.ram[0] = 0x68;
    expect([mem.readByte(0x4000), mem.readRam(0x4000)]).toEqual([0x97, 0x68]);
  });

  it('uses bit 7 of MEMB for the CPU and leaves ANTIC reading main RAM', () => {
    const mem = boot('d740').memory;
    mem.writeByte(0x7fff, 2);
    mem.writeByte(0xd75d, 0x9f);
    mem.writeByte(0x7fff, 7);
    expect([mem.readByte(0x7fff), mem.readRam(0x7fff)]).toEqual([7, 2]);
  });

  it('honours internal XE expansion RAM ahead of MEMAC on the selected bus', () => {
    const mem = boot('d640').memory;
    mem.writeByte(0xd65d, 0xc1);
    mem.writeByte(0x4000, 8);
    mem.setPortB(0xef);
    mem.writeByte(0x4000, 9);
    expect([mem.readByte(0x4000), mem.readRam(0x4000)]).toEqual([9, 8]);
  });

  it('releases mapped RAM and stops an active blit on reset', () => {
    const m = boot('d640'), mem = m.memory;
    mem.writeByte(0xd65e, 0x88);
    mem.writeByte(0xd65f, 0x80);
    mem.writeByte(0xd653, 1);
    m.reset();
    expect([mem.readByte(0xd65e), mem.readByte(0xd65f), mem.readByte(0xd653)]).toEqual([0, 0, 0]);
  });
});

describe('Atari native state', () => {
  it('resumes a partially fetched fill on the saved board, including its window', () => {
    const m = boot('d740');
    m.memory.writeByte(0xd75e, 0xb8);
    m.memory.writeByte(0xd75f, 0x80);
    const v = m.vbxe!;
    v.ram.set([0,0,0,0,0,0, 0,2,0,0,0,1, 3,0,0, 0,0x37,0,0,0,0]);
    m.memory.writeByte(0xd753, 1);
    v.blitter.advance(2);
    const w = new StateWriter();
    m.saveState(w, false);
    const other = boot('none');
    other.loadState(new StateReader(w.finish()));
    other.vbxe!.blitter.advance(2);
    expect([...other.memory.readBlock(0xb200, 5)]).toEqual([55,55,55,55,0]);
  });

  it('restores a stock snapshot without leaving a phantom board', () => {
    const w = new StateWriter();
    boot('none').saveState(w, false);
    const m = boot('d640');
    m.loadState(new StateReader(w.finish()));
    expect([m.frameWidth, m.memory.readByte(0xd640)]).toEqual([336, 255]);
  });
});
