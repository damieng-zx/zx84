/**
 * Dragon Data's Dragon 64 Supplement (EXEC 48000 and PRINT MEM),
 * Inside the Dragon appendix 5 (serial default and warm start),
 * https://dragon32.info/info/memmap.html (PB2 polarity and vectors)
 * and https://www.6809.org.uk/dragon/hardware.shtml (PAL padding).
 * Real-ROM cases read the MCP cache only.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registry } from '@/machines/registry.ts';
import { dragonEntry } from '@/machines/dragon/descriptor.ts';
import { Dragon64Machine } from '@/machines/dragon/dragon64-machine.ts';
import { DRAGON_DOS_ROM } from '@/machines/dragon/dragondos.ts';
import { unwrapRomArchive } from '@/managers/rom-manager.ts';
import { formattedDragonDisk } from '@/media/floppy/dragon-disk.ts';

let m: Dragon64Machine;
beforeEach(() => { m = new Dragon64Machine(); });
afterEach(() => m.destroy());

function frames(count: number) {
  for (let i = 0; i < count; i++) m.tick();
}

function type(line: string, settle = 60) {
  m.typeText(line + '\n');
  for (let i = 0; m.pasteRemaining && i < 3000; i++) m.tick();
  frames(settle);
}

describe('Dragon 64 motherboard', () => {
  it('selects both ROM and vector bytes with PIA1 PB2 and restores ROM 1 on reset', () => {
    const mem = m.memory;
    mem.rom[0] = 0xAA;
    mem.rom[0x4000] = 0xBB;
    mem.rom.set([0x89, 0x01], 0x3FFE);
    mem.rom.set([0x91, 0x23], 0x7FFE);
    expect(mem.readByte(0x8000)).toBe(0xAA);
    mem.writeByte(0xFF22, 4); // DDRB bit 2 output
    mem.writeByte(0xFF23, 4); // select peripheral register
    mem.writeByte(0xFF22, 0);
    expect(mem.readByte(0x8000)).toBe(0xBB);
    expect(mem.readByte(0xFFFE)).toBe(0x91);
    m.reset();
    expect(m.cpu.pc).toBe(0x8901);
  });

  it('pages upper RAM into the low half with P1 and maps both halves independently with TY', () => {
    const mem = m.memory;
    mem.writeByte(0x1234, 0xA1);
    mem.writeByte(0xFFD5, 0);
    mem.writeByte(0x1234, 0xB2);
    mem.writeByte(0xFFDF, 0);
    expect(mem.readByte(0x1234)).toBe(0xA1);
    expect(mem.readByte(0x9234)).toBe(0xB2);
    mem.writeByte(0xFEFF, 0x33);
    expect(mem.readByte(0xFEFF)).toBe(0x33);
    expect(mem.readByte(0x7EFF)).toBe(0);
    mem.writeByte(0xFFDE, 0);
    expect(mem.readByte(0xFEFF)).toBe(0xFF);
    expect(mem.readByte(0x1234)).toBe(0xB2);
  });

  it('shows the upper physical display page in OCR regardless of CPU mapping', () => {
    m.memory.ram.fill(0x60);
    m.memory.ram[0] = 0x41;
    m.memory.ram[0x8000] = 0x42;
    m.sam.write(0xFFD3);
    expect(m.ocrScreenForMcp()).toBe('B');
    expect(m.ocrScreenStyled().text.trim()).toBe('B');
  });

  it('does not generate horizontal sync during the two 25-line PAL pauses', () => {
    m.memory.ram.set([0x20, 0xFE], 0x2000);
    m.cpu.pc = 0x2000;
    let pulses = 0;
    const edge = m.pia0.setCA1.bind(m.pia0);
    m.pia0.setCA1 = level => { if (!level) pulses++; edge(level); };
    frames(1);
    expect(pulses).toBe(262);
  });

  it('clocks R6551 receive at 1200 baud and leaves its IRQ intact on debug reads', () => {
    const mem = m.memory;
    mem.writeByte(0xFF07, 0x98); // 1200 baud, 8 data, 2 stop bits
    mem.writeByte(0xFF06, 0x09); // DTR, receiver IRQ enabled
    mem.acia.receive(0x51);
    // 11 bits at 1200 baud on the 14318180/8 Hz clock is 16406.25 ticks.
    mem.acia.tick(16405);
    expect(mem.peekByte(0xFF05) & 8).toBe(0);
    mem.acia.tick(16407);
    expect(mem.peekByte(0xFF05) & 0x88).toBe(0x88);
    expect(mem.peekByte(0xFF04)).toBe(0x51);
    expect(mem.acia.irq).toBe(true);
    expect(mem.readByte(0xFF05) & 0x88).toBe(0x88);
    expect(mem.acia.irq).toBe(false);
    expect(mem.readByte(0xFF04)).toBe(0x51);
    expect(mem.readByte(0xFF05) & 8).toBe(0);
  });

  it('rejects an incomplete system ROM without overwriting either socket', async () => {
    expect((await m.services.media.mount(new Uint8Array(16384), 'partial.rom', 'rom')).ok).toBe(false);
    expect(m.memory.rom.every(b => b === 0xFF)).toBe(true);
  });

  it('keeps the RAM interpreter and an in-flight receive byte in a native snapshot', async () => {
    const mem = m.memory;
    mem.writeByte(0xFFDF, 0);
    mem.writeByte(0xC000, 0x4C);
    mem.writeByte(0xFF07, 0x98);
    mem.writeByte(0xFF06, 9);
    mem.acia.receive(0xA5);
    const saved = await m.services.snapshots.save('.dragonstate');
    mem.ram.fill(0);
    m.reset();
    expect((await m.services.snapshots.apply(saved, '64.dragonstate')).ok).toBe(true);
    expect(mem.readByte(0xC000)).toBe(0x4C);
    mem.acia.tick(16407);
    expect(mem.readByte(0xFF04)).toBe(0xA5);
  });
});

const source = dragonEntry.romSources('dragon64')[0];
const cached = (url: string) => join(process.cwd(), 'mcp', '.cache', new URL(url).pathname);
describe.skipIf(!existsSync(cached(source)))('Dragon Data 64K BASIC', () => {
  beforeEach(async () => {
    const rom = await unwrapRomArchive(readFileSync(cached(source)), source);
    const detector = registry.find(entry => entry.detectModelForRom?.(rom, 'zx128k'));
    expect(detector?.detectModelForRom?.(rom, 'zx128k')).toBe('dragon64');
    m.loadROM(rom);
    m.reset();
    frames(130);
  });

  it('enters native 64K BASIC with NTSC field interrupts', () => {
    const rom = m.memory.rom.slice();
    m.destroy();
    m = new Dragon64Machine(null, true);
    m.loadROM(rom);
    m.reset();
    frames(160);
    type('EXEC 48000', 260);
    type('PRINT MEM');
    expect(m.ocrScreenForMcp()).toMatch(/PRINT MEM\s+41241\s+OK/);
    let irqs = 0;
    m.cpu.onInterrupt = vector => { if (vector === 0xFFF8) irqs++; };
    frames(60);
    expect(irqs).toBe(60);
  }, 15000);

  it('switches from 24871 to 41241 free bytes through the real ROM bootstrap', () => {
    type('PRINT MEM');
    expect(m.ocrScreenForMcp()).toMatch(/PRINT MEM\s+24871\s+OK/);
    type('EXEC 48000', 220);
    type('PRINT MEM');
    expect(m.ocrScreenForMcp()).toMatch(/1983 DRAGON DATA[\s\S]*PRINT MEM\s+41241\s+OK/);
    expect(m.sam.ty).toBe(true);
    expect(m.memory.acia.txBaud(m.cpuClockHz)).toBe(1200);
  }, 15000);

  it('inspects a variable table extending above $8000 and retains the program on warm reset', () => {
    type('EXEC', 220);
    type('10 A$="HELLO"+" WORLD":PRINT A$\n20 DIM X(60,100):B=42\nRUN', 180);
    expect(m.services.inspect.basicVars()).toEqual([
      { name: 'A$', kind: 'string', value: 'HELLO WORLD' },
      { name: 'B', kind: 'number', value: '42' },
      { name: 'X(60,100)', kind: 'array' },
    ]);
    m.reset();
    frames(160);
    expect(m.sam.ty).toBe(true);
    expect(m.services.inspect.basicListing()[1]).toEqual({ lineNumber: 20, text: 'DIM X(60,100):B=42' });
  }, 15000);

  it.skipIf(!existsSync(cached(DRAGON_DOS_ROM)))('runs DragonDOS on a cold boot and returns to compatible BASIC on removal', () => {
    m.loadDiskRom(readFileSync(cached(DRAGON_DOS_ROM)));
    m.setFdcFitted(true);
    frames(150);
    m.services.disks.insert('a', formattedDragonDisk(), 'empty.vdk');
    type('DIR', 150);
    expect(m.ocrScreenForMcp()).toMatch(/DRAGONDOS 1.0[\s\S]*175104 FREE BYTES/);
    m.setFdcFitted(false);
    frames(150);
    expect(m.ocrScreenForMcp()).toContain('1982 DRAGON DATA LTD');
  }, 15000);
});
