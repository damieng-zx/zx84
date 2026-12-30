/** What the debugger is shown: the chips, and the memory map. */

import { describe, expect, it } from 'vitest';
import type { Atari2600Machine } from '@/machines/atari2600/atari2600-machine.ts';
import { boot, COLUP0, everyLine, firstPixel, jmp, lda, ORG, sta, wait, WSYNC } from './program.ts';

const NUSIZ0 = 0x04, RESP0 = 0x10, RESM0 = 0x12, GRP0 = 0x1B, ENAM0 = 0x1D, HMP0 = 0x20, HMM0 = 0x22, HMOVE = 0x2A;

const chip = (m: Atari2600Machine, name: string): string => m.chips().find(c => c.name === name)!.dump();
const pixelOf = (m: Atari2600Machine, name: string): number =>
  Number(new RegExp(`^${name} +pixel (\\d+)`, 'm').exec(chip(m, 'tia'))![1]);

/** Once, the object is put somewhere; then every line shows it in colour $0E. */
function placed(strobe: number, cycle: number, setup: number[]): Atari2600Machine {
  return boot(everyLine([...lda(0x0E), ...sta(COLUP0), ...setup, ...sta(WSYNC), ...wait(cycle - 3), ...sta(strobe)], []));
}

describe('chip_state', () => {
  // Strobes in the picture, near its right-hand edge, and in the blanking.
  it.each([
    ['P0', RESP0, 40, [...lda(0x80), ...sta(GRP0)]],
    ['P0', RESP0, 74, [...lda(0x80), ...sta(GRP0)]],
    ['P0', RESP0, 10, [...lda(0x80), ...sta(GRP0)]],
    ['P0', RESP0, 40, [...lda(0x80), ...sta(GRP0), ...lda(5), ...sta(NUSIZ0)]],
    ['P0', RESP0, 40, [...lda(0x80), ...sta(GRP0), ...lda(7), ...sta(NUSIZ0)]],
    ['M0', RESM0, 40, [...lda(2), ...sta(ENAM0)]],
    ['M0', RESM0, 10, [...lda(2), ...sta(ENAM0)]],
  ])('gives %s the pixel it is drawn at (register $%i, cycle %i)', (name, strobe, cycle, setup) => {
    const m = placed(strobe, cycle, setup);
    m.tick();
    const drawn = firstPixel(m, 100, 0x0E);
    expect(drawn).toBeGreaterThanOrEqual(0);
    // At several places along a line: the pixel is the object's, not the beam's.
    for (let i = 0; i < 12; i++) { m.stepInstruction(); expect(pixelOf(m, name)).toBe(drawn); }
  });

  it('gives the pixel as soon as the strobe has landed', () => {
    const m = placed(RESM0, 40, [...lda(2), ...sta(ENAM0)]);
    while (m.tia.m0.count >= 0) m.stepInstruction();
    const said = pixelOf(m, 'M0');
    m.tick();
    expect(said).toBe(firstPixel(m, 100, 0x0E));
  });

  it('follows an HMOVE', () => {
    const still = placed(RESM0, 40, [...lda(2), ...sta(ENAM0)]);
    still.tick();
    const m = boot(everyLine([
      ...lda(2), ...sta(ENAM0), ...lda(0x30), ...sta(HMM0), ...sta(WSYNC), ...wait(37), ...sta(RESM0),
      ...sta(WSYNC), ...sta(HMOVE),
    ], []));
    m.tick();
    expect(pixelOf(m, 'M0')).toBe(pixelOf(still, 'M0') - 3);
  });

  it('reads the HM registers as signed: 7 is seven left, 8 eight right', () => {
    const m = boot(jmp(ORG));
    m.tia.regs[HMP0] = 0x70;
    expect(chip(m, 'tia')).toMatch(/^P0 .*motion 7 left/m);
    m.tia.regs[HMP0] = 0x80;
    expect(chip(m, 'tia')).toMatch(/^P0 .*motion 8 right/m);
  });

  it('shows the switches, the timer and the cartridge, and clears no flag by looking', () => {
    const m = boot([...lda(1), 0x8D, 0x94, 0x02, ...wait(20), ...jmp(ORG + 25)]);
    m.controls.setSwitch('select', true);
    for (let i = 0; i < 12; i++) m.stepInstruction();
    const riot = chip(m, 'riot');
    expect(riot).toContain('SWCHB $0282 = $3D');
    expect(riot).toContain('select pressed');
    expect(chip(m, 'riot'), 'a second look is the same').toBe(riot);
    expect(m.riot.peek(0x05, m.cpu.tStates) & 0x80, 'the timer has run out').toBe(0x80);
    expect(chip(m, 'cartridge')).toContain('4096 bytes on No bank switching');
  });
});

describe('memory map', () => {
  it('shows the banks that are in, and the RAM twice', () => {
    const m = boot([]);
    m.memory.cart.insert(new Uint8Array(8192), 'test', 'f8sc', 1);
    const { slots, registers } = m.services.inspect!.memoryMap!()!;
    expect(slots.map(s => `${s.range} ${s.read} / ${s.write}`)).toEqual([
      'F100-FFFF ROM bank 1 / -',
      'F080-F0FF Cartridge RAM / -',
      'F000-F07F (writes the RAM) / Cartridge RAM',
      '0280-029F 6532 ports and timer / 6532 ports and timer',
      '0080-00FF RAM (6532) / RAM (6532)',
      '0000-007F TIA / TIA',
    ]);
    expect(registers).toEqual([{ name: 'Cartridge', value: 'Atari 8K + RAM (F8SC)' }, { name: 'Bank', value: '1 of 2' }]);
  });

  it('says so when the slot is empty', () => {
    const m = boot([]);
    m.memory.cart.eject();
    expect(m.services.inspect!.memoryMap!()!.slots[0]).toEqual({ range: 'F000-FFFF', read: '(empty)', write: '(empty)' });
    expect(chip(m, 'cartridge')).toBe('No cartridge');
  });
});
