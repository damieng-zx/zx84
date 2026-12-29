/**
 * The MCP library loader and Timex 2068 dock cartridges (.dck): a bank header of an id
 * (0 = DOCK) and eight chunk types (2 = ROM with an 8K image), then the images.
 */
import { describe, it, expect } from 'vitest';
import { Spectrum, type SpectrumModel } from '@/machines/spectrum/spectrum.ts';
import { mountAndArm } from '../../mcp/spectrum-loader.ts';

function make(model: SpectrumModel, romSize: number): Spectrum {
  const s = new Spectrum(model, null, 'uk');
  s.start = async () => {};
  s.loadROM(new Uint8Array(romSize));
  s.reset();
  return s;
}

function dck(): Uint8Array {
  const file = new Uint8Array(9 + 0x2000).fill(0x5A, 9);
  file[1 + 4] = 2;   // chunk 4: 0x8000-0x9FFF
  return file;
}

/** What the CPU reads at 0x8000 with the dock switched in there. */
function dockByte(s: Spectrum): number {
  s.cpu.portOutHandler!(0x00FF, 0);
  s.cpu.portOutHandler!(0x00F4, 0x10);
  return s.cpu.read8(0x8000);
}

describe('mountAndArm with a dock cartridge', () => {
  it('fits it on a 2068, and takes it out again for a tape', () => {
    const s = make('ts2068', 0x6000);
    mountAndArm(s, dck(), 'game.dck', 'rom');
    expect(s.services.roms.cartridge?.name).toBe('game.dck');
    expect(dockByte(s)).toBe(0x5A);

    mountAndArm(s, new Uint8Array([3, 0, 0xFF, 0x01, 0xFE]), 'next.tap', 'rom48k');
    expect(s.services.roms.cartridge?.name).toBe('');
    expect(dockByte(s)).toBe(0xFF);
  });

  it('refuses it on a TC2048, which has no dock', () => {
    const s = make('tc2048', 0x4000);
    expect(mountAndArm(s, dck(), 'game.dck', 'rom')).toBe('Dock cartridges need a Timex 2068');
  });
});
