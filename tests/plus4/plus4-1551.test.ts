/**
 * The Commodore 1551 as hardware: its 6523s, its memory map, the plug's two
 * addresses, and where a 1551 may be fitted. No ROM is needed.
 *
 * Expectations come from Commodore's schematics of the drive (251860) and its
 * paddle (251925), the MPS 6523 data sheet and the Plus/4 KERNAL's own test for
 * the drive ($EDA9): store $55 in the plug's port A, read it back, and find
 * STATUS bit 1 low.
 */

import { describe, it, expect, vi } from 'vitest';
import { Drive1551 } from '@/machines/plus4/drive-1551.ts';
import { Mos6523 } from '@/machines/plus4/mos6523.ts';
import { Plus4Machine } from '@/machines/plus4/plus4-machine.ts';
import { C64Machine } from '@/machines/c64/c64-machine.ts';
import { CbmSerialBus } from '@/machines/shared/cbm/serial-bus.ts';
import { registry } from '@/machines/registry.ts';
import { parseD64 } from '@/media/floppy/c64-disk.ts';
import { d64WithFiles } from '../c64/d64-helper.ts';

/** What a hardware test pokes at inside the drive. */
interface Internals {
  busRead(addr: number): number;
  busWrite(addr: number, value: number): void;
  advanceHead(cycles: number): void;
  clockBit(): void;
  bitPos: number;
  track: { bits: Uint8Array; length: number } | null;
  writeShift: number;
}
const internals = (d: Drive1551): Internals => d as unknown as Internals;

/** A drive that has run no firmware, with a disk in and its port set as the DOS sets it. */
function bareDrive(): { d: Drive1551; i: Internals } {
  const d = new Drive1551();
  d.insertDisk(parseD64(d64WithFiles([])), false, 'bare.d64', true);
  const i = internals(d);
  i.busWrite(0x01, 0x68);
  i.busWrite(0x00, 0x6F);
  return { d, i };
}

/** Port C as the DOS sets it up: bits 0-4 outputs, all high but STATUS. */
function dosPortC(i: Internals, value = 0x1C): void {
  i.busWrite(0x4002, value);
  i.busWrite(0x4005, 0x1F);
}

describe('MOS 6523', () => {
  it('has three data and three direction registers, and all pins inputs after a reset', () => {
    const t = new Mos6523();
    for (let r = 0; r < 6; r++) t.write(r, 0x11 * (r + 1));
    expect([3, 4, 5].map(r => t.read(r))).toEqual([0x44, 0x55, 0x66]);
    t.reset();
    expect([3, 4, 5].map(r => t.read(r))).toEqual([0, 0, 0]);
    expect([0, 1, 2].map(r => t.read(r)), 'inputs with nothing on them are pulled up').toEqual([0xFF, 0xFF, 0xFF]);
  });

  it('reads the pins, not the latch: outputs as written, inputs as the board has them', () => {
    const t = new Mos6523();
    t.write(3, 0xF0);
    t.write(0, 0xA5);
    t.input[0] = 0xF3;
    expect(t.read(0)).toBe(0xA3);                   // $A from the latch, 3 from the board
    t.write(3, 0xFF);
    t.input[0] = 0xFF;
    expect(t.read(0), 'the latch kept all eight bits').toBe(0xA5);
  });

  it('reads low on a line both ends drive and one pulls low', () => {
    const t = new Mos6523();
    t.write(3, 0xFF);
    t.write(0, 0xFF);
    t.input[0] = 0x7F;
    expect(t.read(0)).toBe(0x7F);
  });
});

describe('1551 memory map', () => {
  it('shows its 2K of RAM twice, as A11 is not decoded, and nothing up to the TIA', () => {
    const { i } = bareDrive();
    i.busWrite(0x0234, 0x5A);
    expect(i.busRead(0x0A34)).toBe(0x5A);
    i.busWrite(0x0FFF, 0xA5);
    expect(i.busRead(0x07FF)).toBe(0xA5);
    i.busWrite(0x1000, 0x00);
    expect(i.busRead(0x1000)).toBe(0xFF);
  });

  it('answers with the TIA\'s registers every eight bytes from $4000 to $7FFF', () => {
    const { i } = bareDrive();
    i.busWrite(0x7FFB, 0x3C);                       // DDRA, at the far end
    expect(i.busRead(0x4003)).toBe(0x3C);
    expect(i.busRead(0x5553)).toBe(0x3C);
    expect(i.busRead(0x8003)).toBe(0xFF);
  });

  it('has the 16K ROM at $C000', () => {
    const { d, i } = bareDrive();
    const rom = new Uint8Array(0x4000).fill(0xEA);
    rom[0] = 0x12; rom[0x3FFF] = 0x34;
    d.loadRom(rom);
    expect([i.busRead(0xC000), i.busRead(0xFFFF)]).toEqual([0x12, 0x34]);
    expect(d.hasRom).toBe(true);
  });

  it('will not start on half a ROM', () => {
    const d = new Drive1551();
    d.loadRom(new Uint8Array(0x2000));
    expect(d.hasRom).toBe(false);
  });
});

describe('1551 mechanism on the CPU port', () => {
  it('steps, runs the motor and lights the LED with a low bit 3', () => {
    const { d, i } = bareDrive();
    expect([d.motorOn, d.ledOn], 'as the DOS leaves it').toEqual([false, false]);
    const start = d.currentHalfTrack;
    i.busWrite(0x01, 0x69);
    i.busWrite(0x01, 0x6A);
    expect(d.currentHalfTrack).toBe(start + 2);
    i.busWrite(0x01, 0x66);                         // motor on, LED bit low
    expect([d.motorOn, d.ledOn]).toEqual([true, true]);
  });

  it('turns a track in 200 ms, which is 400,000 cycles at 2 MHz', () => {
    const { i } = bareDrive();
    // The head starts over track 18, in speed zone 2 (3.5 us a bit).
    i.busWrite(0x01, 0x4C);
    i.bitPos = 0;
    i.advanceHead(200_000);
    const half = i.bitPos / i.track!.length;
    expect(half).toBeGreaterThan(0.495);
    expect(half).toBeLessThan(0.505);
  });

  it('feels the write-protect tab on bit 4', () => {
    const { d, i } = bareDrive();
    const writable = (): boolean => (i.busRead(0x01) & 0x10) !== 0;
    d.cpu.tStates = 1_000_000;
    expect(writable()).toBe(true);
    d.setWriteProtect(true);
    d.cpu.tStates += 200_000;
    expect(writable()).toBe(false);
  });

  it('latches a byte on bit 7 until anything in the TIA\'s range is touched', () => {
    const { i } = bareDrive();
    dosPortC(i);
    i.busWrite(0x01, 0x4C);
    i.track!.bits.fill(0x55);
    const nextByte = (): void => { for (let b = 0; b < 8; b++) i.clockBit(); };
    const waiting = (): boolean => (i.busRead(0x01) & 0x80) !== 0;
    expect(waiting()).toBe(false);
    nextByte();
    expect(waiting()).toBe(true);
    expect(waiting(), 'looking does not clear it').toBe(true);
    expect([0x55, 0xAA]).toContain(i.busRead(0x4001));
    expect(waiting(), 'reading the byte does').toBe(false);
    nextByte();
    i.busRead(0x4000);                              // the DOS's dummy BIT $4000
    expect(waiting(), 'and so does any other register').toBe(false);
    nextByte();
    i.busWrite(0x4001, 0x55);
    expect(waiting(), 'or a write').toBe(false);
  });

  it('shows sync as port C bit 6 low', () => {
    const { i } = bareDrive();
    i.busWrite(0x01, 0x4C);
    i.track!.bits.fill(0);
    i.track!.bits[0] = 0xFF; i.track!.bits[1] = 0xFF; i.track!.bits[2] = 0x55;
    i.bitPos = 0;
    for (let b = 0; b < 12; b++) i.clockBit();
    expect(i.busRead(0x4002) & 0x40).toBe(0);
    for (let b = 0; b < 5; b++) i.clockBit();
    expect(i.busRead(0x4002) & 0x40).toBe(0x40);
  });

  it('writes port B to the disk while port C bit 4 is low, and only then', () => {
    const { d, i } = bareDrive();
    i.busWrite(0x01, 0x4C);
    i.busWrite(0x4004, 0xFF);
    i.busWrite(0x4001, 0xA5);
    i.track!.bits.fill(0);
    dosPortC(i);                                    // bit 4 high: reading
    i.bitPos = 80;
    for (let b = 0; b < 16; b++) i.clockBit();
    expect([d.dirty, i.track!.bits[10], i.track!.bits[11]]).toEqual([false, 0, 0]);

    dosPortC(i, 0x0C);                              // bit 4 low: writing
    i.bitPos = 160;
    for (let b = 0; b < 16; b++) i.clockBit();
    expect(d.dirty).toBe(true);
    expect(i.track!.bits[21], 'the byte on the port, from the next byte boundary').toBe(0xA5);
  });
});

describe('1551 interrupt', () => {
  it('comes from a free-running 555, every 8.33 ms for 7 us', () => {
    // 555 astable, R1 120K, R2 100 ohms, C 0.1 uF: high ln2 (R1 + R2) C, low ln2 R2 C.
    const highUs = Math.LN2 * 120_100 * 0.1;
    const lowUs = Math.LN2 * 100 * 0.1;
    const { d } = bareDrive();
    const edges: number[] = [];
    let was = false;
    let low = 0;
    for (d.cpu.tStates = 0; d.cpu.tStates < 100_000; d.cpu.tStates++) {
      if (d.irq) low++;
      if (d.irq && !was) edges.push(d.cpu.tStates);
      was = d.irq;
    }
    expect(edges.length).toBe(6);
    expect((edges[5] - edges[0]) / 5 / 2).toBeCloseTo(highUs + lowUs, 0);
    expect(low / 6 / 2).toBeCloseTo(lowUs, 0);
  });
});

describe('1551 and the computer', () => {
  it('joins the plug\'s chip to the drive\'s line for line', () => {
    const { d, i } = bareDrive();
    dosPortC(i, 0x1C);
    // The computer's port A is the drive's.
    d.writePaddle(3, 0xFF);
    d.writePaddle(0, 0x83);
    expect(i.busRead(0x4000)).toBe(0x83);
    d.writePaddle(3, 0x00);
    i.busWrite(0x4003, 0xFF);
    i.busWrite(0x4000, 0x42);
    expect(d.readPaddle(0)).toBe(0x42);
    // STATUS: the drive's port C bits 0-1 on the plug's port B; the rest float high.
    for (const status of [0, 1, 2, 3]) {
      i.busWrite(0x4002, 0x1C | status);
      expect(d.readPaddle(1)).toBe(0xFC | status);
    }
    // DAV: the plug's port C bit 6 on the drive's bit 7.
    d.writePaddle(5, 0x40);
    d.writePaddle(2, 0x00);
    expect(i.busRead(0x4002) & 0x80).toBe(0);
    d.writePaddle(2, 0x40);
    expect(i.busRead(0x4002) & 0x80).toBe(0x80);
    // ACK: the drive's port C bit 3 on the plug's bit 7.
    i.busWrite(0x4002, 0x14);
    expect(d.readPaddle(2) & 0x80).toBe(0);
    i.busWrite(0x4002, 0x1C);
    expect(d.readPaddle(2) & 0x80).toBe(0x80);
  });

  it('reads its jumper on port C bit 5: closed for device 8, open for 9', () => {
    const { d, i } = bareDrive();
    d.unit = 0;
    expect(i.busRead(0x4002) & 0x20).toBe(0);
    d.unit = 1;
    expect(i.busRead(0x4002) & 0x20).toBe(0x20);
  });

  /** A Plus/4 with bare 1551s (no DOS), their DEV lines as given. */
  function plus4(...dev: number[]): Plus4Machine {
    const m = new Plus4Machine('plus4', null);
    m.fitDrives(dev.map(() => '1551'));
    m.drives.forEach((d, n) => dosPortC(internals(d as Drive1551), 0x18 | (dev[n] === 8 ? 4 : 0)));
    return m;
  }
  /** The KERNAL's test for a 1551 at this address. */
  const detects = (m: Plus4Machine, base: number): boolean => {
    m.memory.writeByte(base + 3, 0xFF);
    m.memory.writeByte(base, 0x55);
    return m.memory.readByte(base) === 0x55 && (m.memory.readByte(base + 1) & 2) === 0;
  };

  it('answers at $FEE0-$FEFF as device 8 and $FEC0-$FEDF as device 9, by its DEV line', () => {
    const eight = plus4(8);
    expect([detects(eight, 0xFEF0), detects(eight, 0xFEC0)]).toEqual([true, false]);
    for (const mirror of [0xFEE0, 0xFEE8, 0xFEF8]) expect(eight.memory.readByte(mirror)).toBe(0x55);
    expect(eight.memory.readByte(0xFEDF)).toBe(0xFF);
    const nine = plus4(9);
    expect([detects(nine, 0xFEF0), detects(nine, 0xFEC0)]).toEqual([false, true]);
    const both = plus4(8, 9);
    expect([detects(both, 0xFEF0), detects(both, 0xFEC0)]).toEqual([true, true]);
    for (const m of [eight, nine, both]) m.destroy();
  });

  it('is not found with no DOS running, so the KERNAL goes on to the serial bus', () => {
    const m = new Plus4Machine('plus4', null);
    m.fitDrives(['1551']);
    expect([detects(m, 0xFEF0), detects(m, 0xFEC0)]).toEqual([false, false]);
    m.fitDrives(['1541']);
    expect([detects(m, 0xFEF0), detects(m, 0xFEC0)]).toEqual([false, false]);
    m.destroy();
  });

  it('is off the serial bus: ATN does not move it and it pulls no line', () => {
    const m = plus4(8);
    m.memory.writeByte(0, 0x0F);
    m.memory.writeByte(1, 0x04);
    expect([m.iec.clkLow, m.iec.dataLow]).toEqual([false, false]);
    m.destroy();
  });
});

describe('Plus/4 serial port', () => {
  // The KERNAL drives DATA with $01 bit 0 ($E2CD), CLK with bit 1 ($E2BF) and
  // ATN with bit 2 ($E233), a set bit pulling the line low, and reads CLK on
  // bit 6 and DATA on bit 7, high when the line is.
  const bus = (value: number): { atn: boolean; clk: boolean; data: boolean; pins: number } => {
    const m = new Plus4Machine('plus4', null);
    m.fitDrives(['1541']);
    const lines = vi.spyOn(m.drives[0], 'setHostLines');
    m.memory.writeByte(0, 0x0F);
    m.memory.writeByte(1, value);
    const [atn, clk, data] = lines.mock.lastCall!;
    const pins = m.memory.readByte(1) & 0xC0;
    m.destroy();
    return { atn, clk, data, pins };
  };

  it('has DATA, CLK and ATN out on bits 0 to 2, and CLK and DATA in on 6 and 7', () => {
    expect(bus(0x08)).toEqual({ atn: false, clk: false, data: false, pins: 0xC0 });
    expect(bus(0x09)).toEqual({ atn: false, clk: false, data: true, pins: 0x40 });
    expect(bus(0x0A)).toEqual({ atn: false, clk: true, data: false, pins: 0x80 });
    expect(bus(0x0C)).toEqual({ atn: true, clk: false, data: false, pins: 0xC0 });
  });
});

describe('where a 1551 can be fitted', () => {
  const rom = (fill: number, size = 0x4000): Uint8Array => new Uint8Array(size).fill(fill);
  const view = (models: string[]) => ({ get: <T>(key: string, fallback: T): T => (key === 'drive-models:plus4' ? models as T : fallback) });
  const models = (m: Plus4Machine): string[] => m.drives.map(d => d.model);

  function fitted(...want: ('1551' | '1541' | '1571')[]): Plus4Machine {
    const m = new Plus4Machine('plus4', null);
    m.fitDrives(want);
    for (const w of new Set(want)) m.installDriveRom(w, rom(0xEA, w === '1571' ? 0x8000 : 0x4000));
    return m;
  }

  it('is offered on the Plus/4 and C16 for the first two drives, and on no other machine', () => {
    const offering = registry.flatMap(e => e.models.map(model => e.descriptor(model)))
      .filter(d => d.ui.driveModels?.some(o => o.value === '1551'));
    expect(offering.map(d => d.model).sort()).toEqual(['c16', 'plus4']);
    for (const d of offering) expect(d.ui.driveModels!.find(o => o.value === '1551')!.firstDrives).toBe(2);
  });

  it('is a 1541 in a saved list where it cannot be, so the other drives keep their numbers', () => {
    expect(new CbmSerialBus(() => 0, () => new Drive1551()).normalizeModels(['1551', '1551', '1551', '1581'])).toEqual(['1551', '1551', '1541', '1581']);
    expect(new CbmSerialBus(() => 0).normalizeModels(['1551', '1571'])).toEqual(['1541', '1571']);
    const m = new C64Machine('c64', null);
    expect(() => m.fitDrives(['1551'])).toThrow(/1551/);
    m.destroy();
  });

  it('asks for its own ROM, and has a socket after the others', () => {
    const m = new Plus4Machine('plus4', null);
    const requests = m.prepare(view(['1551', '1541']));
    expect(requests.map(r => r.source)).toEqual(['c64/dos1551-318008-01.rom', 'c64/dos1541-325302-01-901229-05.rom']);
    requests[0].apply(rom(0x51));
    expect(m.drives.map(d => d.hasRom)).toEqual([true, false]);
    expect(m.services.roms.sidewaysSlots!.map(s => `${s.index}:${s.title}`)).toEqual(['0:1541 DOS', '4:1551 DOS']);
    m.destroy();
  });

  it('never ends up below device 9 when drives are added', () => {
    const m = fitted('1551', '1541');
    const disks = m.services.disks!;
    expect(disks.addDrive!(0)).toBe(true);
    expect(models(m), 'a second one, of the same model').toEqual(['1551', '1551', '1541']);
    expect(disks.addDrive!(0)).toBe(true);
    expect(models(m), 'there is no third address: a serial drive below them').toEqual(['1551', '1551', '1541', '1541']);
    m.destroy();

    const other = fitted('1541', '1551');
    expect(other.services.disks!.addDrive!(0)).toBe(true);
    expect(models(other), 'the 1551 stays at device 9').toEqual(['1541', '1551', '1541']);
    other.services.disks!.setDriveModel!(2, '1551');
    expect(models(other)).toEqual(['1541', '1551', '1541']);
    other.destroy();
  });

  it('fetches a 1541\'s ROM to add a drive below two 1551s', async () => {
    const m = fitted('1551', '1551');
    const rebuild = vi.fn(async () => {});
    m.attachHost({ roms: { rebuild } } as never);
    expect(m.services.disks!.addDrive!(1)).toBe(true);
    expect(m.services.disks!.driveModels).toEqual(['1551', '1551', '1541']);
    await Promise.resolve();
    expect(rebuild).toHaveBeenCalledOnce();
    m.destroy();
  });

  it('takes the 1541\'s disks, and says what it reads when given another', async () => {
    const m = fitted('1551');
    expect(await m.services.media.mount(d64WithFiles([]), 'a.d64')).toMatchObject({ ok: true, target: 'a' });
    const wrong = await m.services.media.mount(new Uint8Array(819_200), 'b.d81');
    expect(wrong).toMatchObject({ ok: false, needsDriveModel: { index: 0, model: '1581' } });
    expect(wrong.message).toContain('is a 1551, which reads .d64 and .g64 disks');
    m.destroy();
  });
});
