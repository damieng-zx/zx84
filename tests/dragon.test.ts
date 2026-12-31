/**
 * Dragon 32 board tests. Pin assignments and PAL padding from Inside the
 * Dragon and https://www.6809.org.uk/dragon/hardware.shtml. Token values
 * from https://archive.worldofdragon.org/index.php?title=Tokens.
 * The ROM tests use the MCP cache, never the network.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dragonEntry } from '@/machines/dragon/descriptor.ts';
import { DragonMachine } from '@/machines/dragon/dragon-machine.ts';
import { restoreDragonLeaders } from '@/media/tape/dragon-cas.ts';
import { cocoScreenCells } from '@/ocr/coco.ts';

const createDragon = await dragonEntry.load();

let m: DragonMachine;
beforeEach(() => { m = new DragonMachine(); });
afterEach(() => m.destroy());

describe('Dragon 32 motherboard', () => {
  it('mirrors the last 32 bytes of BASIC over the vectors, above the cartridge', () => {
    m.memory.rom.set([0x91, 0x23], 0x3FFE);
    m.memory.insertCartridge(new Uint8Array(8192).fill(0x42));
    m.reset();
    expect(m.cpu.pc).toBe(0x9123);
    expect(m.memory.readByte(0xFEFF)).toBe(0x42);
    expect(m.memory.readByte(0xFF40)).toBe(0xFF);
  });

  it('TY lets high writes copy ROM into the lower 32K, with ROM still selected', () => {
    const mem = m.memory;
    mem.rom[0x123] = 0xAB;
    mem.writeByte(0x0123, 0x11);
    mem.writeByte(0x8123, 0x22);
    expect(mem.readByte(0x0123)).toBe(0x11);
    mem.writeByte(0xFFDF, 0);
    mem.writeByte(0x8123, 0x33);
    expect(mem.readByte(0x0123)).toBe(0xAB);
    expect(mem.readByte(0x8123)).toBe(0xAB);
    expect(mem.ramBankCount).toBe(2);
  });

  it('straps PB2 low on PIA 1 even with the keyboard columns high', () => {
    m.memory.writeByte(0xFF23, 0x04);
    expect(m.memory.readByte(0xFF22) & 4).toBe(0);
  });

  it('scans U on PB5 / PA4, including through PIA mirrors', () => {
    m.memory.writeByte(0xFF02, 0xFF);
    m.memory.writeByte(0xFF03, 4);
    m.memory.writeByte(0xFF01, 4);
    m.keyboard.pressChar('u');
    m.memory.writeByte(0xFF1E, 0xDF);
    expect(m.memory.readByte(0xFF00) & 0x7F).toBe(0x6F);
    m.memory.writeByte(0xFF02, 0xFF);
    expect(m.memory.readByte(0xFF1C) & 0x7F).toBe(0x7F);
  });

  it('releases a shifted host @ even when keyup reports 2', () => {
    const input = m.services.input;
    const key = { code: 'Digit2', key: '@', shift: true, ctrl: false, alt: false };
    input.keyDown(key);
    expect(m.keyboard.rowsFor(0xFE)).toBe(0xFB);
    input.keyUp({ ...key, code: 'ShiftLeft', key: 'Shift', shift: false });
    input.keyUp({ ...key, key: '2', shift: false });
    expect(m.keyboard.anyPressed()).toBe(false);
  });

  it('does not clear the FS interrupt when inspecting the PIA', () => {
    m.reset();
    m.memory.writeByte(0xFF03, 5); // CB1 falling edge, interrupt enabled, peripheral register
    m.pia0.setCB1(false);
    expect(m.pia0.irq).toBe(true);
    m.memory.snapshot();
    expect(m.pia0.irq).toBe(true);
    m.memory.readByte(0xFF02);
    expect(m.pia0.irq).toBe(false);
  });

  it('executes a 6809 instruction from RAM and exposes it in the debugger', () => {
    m.cpu.pc = 0x2000;
    m.memory.ram.set([0x86, 0x42], 0x2000);
    expect(m.services.debug.disasm(0x2000, 1)[0].text).toMatch(/LDA.*42/);
    m.stepInstruction();
    expect(m.cpu.a).toBe(0x42);
  });

  it('uses a 312-line PAL field with 57 slow bus cycles per line', () => {
    expect(m.tStatesPerFrame).toBe(17784);
    expect(m.beamInfo().linesPerFrame).toBe(312);
  });

  it('rejects oversize cartridges without ejecting the current one', async () => {
    const media = m.services.media;
    await media.mount(Uint8Array.of(0x12), 'old.dgn');
    expect((await media.mount(new Uint8Array(16385), 'bad.rom')).ok).toBe(false);
    expect(m.cartridgeName).toBe('old.dgn');
  });
});

describe('Dragon text and BASIC', () => {
  it('uses Dragon function tokens and a big-endian line link', () => {
    m.memory.ram.set([0x1E, 1, 0x1E, 12], 0x19);
    m.memory.ram.set([0x1E, 10, 0, 10, 0x87, 32, 0xFF, 0x9B, 0, 0, 0], 0x1E01);
    expect(m.services.inspect.basicListing()).toEqual([{ lineNumber: 10, text: 'PRINT MEM' }]);
  });

  it('stops at a cyclic link in corrupted BASIC RAM', () => {
    m.memory.ram.set([0x1E, 1, 0x1E, 12], 0x19);
    m.memory.ram.set([0x1E, 1, 0, 10, 0x8F, 0], 0x1E01);
    expect(m.services.inspect.basicListing()).toEqual([]);
  });

  it('reads relocated text with the top RAM address bit disconnected', () => {
    m.sam.write(0xFFD3); // F6 = 1, display base $8000
    m.memory.ram.fill(0x60);
    m.memory.ram.set([0x41, 0x02, 0xBF, 0x43]);
    expect(m.ocrScreenForMcp()).toBe('Ab C');
    expect(m.ocrScreenStyled().mask.slice(0, 4)).toEqual([true, true, false, true]);
  });

  it('keeps mixed SG12 artwork under the overlay, even for a recognisable rounded O', () => {
    const ram = m.memory.ram;
    // Six two-line strips from different MC6847 glyphs, then a solid block in the next cell.
    [32, 3, 15, 15, 3, 32].forEach((ch, i) => { ram[i * 32] = ch; });
    ram[1] = 0xFF;
    const cells = cocoScreenCells(ram, 0, 2);
    expect(cells.chars.slice(0, 2)).toEqual(['o', ' ']);
    expect(cells.mask.slice(0, 2)).toEqual([false, false]);
  });

  it('leaves the bitmap untouched in graphics mode', () => {
    m.memory.writeByte(0xFF22, 0xF8);
    m.memory.writeByte(0xFF23, 4);
    m.memory.writeByte(0xFF22, 0xF0);
    expect(m.ocrScreenForMcp()).toBe('');
    expect(m.ocrScreenStyled().mask.some(Boolean)).toBe(false);
  });
});

const cache = join(process.cwd(), 'mcp', '.cache');
const rom = [join(cache, new URL(dragonEntry.romSources()[0]).pathname), join(cache, 'dragon', 'd32.rom')].find(existsSync);

function frames(n: number) {
  for (let i = 0; i < n; i++) m.tick();
}

function type(text: string, settle = 60) {
  m.typeText(text + '\n');
  for (let i = 0; m.pasteRemaining && i < 3000; i++) m.tick();
  frames(settle);
}

describe.skipIf(!rom)('Dragon Data 16K BASIC 1.0', () => {
  beforeEach(() => {
    m.loadROM(readFileSync(rom!));
    m.reset();
    frames(130);
  });

  it('boots to OK and reports the stock free RAM through OCR and TEXT', () => {
    // Dragon User, December 1983, p. 22.
    expect(m.ocrScreenForMcp()).toMatch(/1982 DRAGON DATA LTD[\s\S]*OK/);
    type('PRINT MEM');
    const text = m.services.probe.transcribe;
    text.activate();
    expect(text.run().text).toMatch(/PRINT MEM\s+24871\s+OK/);
    expect(text.run().html).toContain('24871');
    text.deactivate();
  });

  it('boots the NTSC ROM configuration and takes one IRQ per 60 Hz field', () => {
    m.destroy();
    m = createDragon('dragon32', null, 'us');
    m.loadROM(readFileSync(rom!));
    m.reset();
    frames(160);
    expect(m.ocrScreenForMcp()).toMatch(/1982 DRAGON DATA LTD[\s\S]*OK/);
    let irqs = 0;
    m.cpu.onInterrupt = vector => { if (vector === 0xFFF8) irqs++; };
    frames(60);
    expect(irqs).toBe(60);
  });

  it('takes one field IRQ per PAL field', () => {
    let irqs = 0;
    const log = m.cpu.onInterrupt;
    m.cpu.onInterrupt = (vector) => { if (vector === 0xFFF8) irqs++; log?.(vector); };
    frames(50);
    expect(irqs).toBe(50);
  });

  it('runs a pasted listing and exposes numeric, string and array variables', () => {
    type('10 LET A=6*7:PRINT A\n20 B$="DRAGON":DIM C(2,3)\nRUN');
    expect(m.ocrScreenForMcp()).toMatch(/RUN\s+42\s+OK/);
    expect(m.services.inspect.basicListing()).toEqual([
      { lineNumber: 10, text: 'LET A=6*7:PRINT A' },
      { lineNumber: 20, text: 'B$="DRAGON":DIM C(2,3)' },
    ]);
    expect(m.services.inspect.basicVars()).toEqual([
      { name: 'A', kind: 'number', value: '42' },
      { name: 'B$', kind: 'string', value: 'DRAGON' },
      { name: 'C(2,3)', kind: 'array' },
    ]);
  });

  it('reads the right joystick through the DAC and comparator', () => {
    m.joystickAnalog('x', -1, 0);
    m.joystickAnalog('y', 1, 0);
    type('PRINT JOYSTK(0),JOYSTK(1)');
    expect(m.ocrScreenForMcp()).toMatch(/\n 0 +63\s+OK/);
  });

  it('resumes a real CLOAD from a snapshot after the original cassette is ejected', async () => {
    type('10 PRINT "TEST"\nCSAVE"DEMO"', 400);
    const recording = m.services.tape.recordedBytes()!;
    expect(recording.filename).toBe('DEMO.cas');
    await m.services.media.mount(recording.data, recording.filename);
    type('NEW\nCLOAD', 60);
    expect(m.cassette.running).toBe(true);
    const state = await m.services.snapshots.save('.dragonstate');
    m.services.tape.eject();
    await m.services.snapshots.apply(state, 'load.dragonstate');
    frames(420);
    expect(m.services.inspect.basicListing()).toEqual([{ lineNumber: 10, text: 'PRINT "TEST"' }]);
  }, 15000);

  // A low-memory autorun image from $0100 through $35FF followed by
  // a BASIC file. 53 full 255-byte records plus 53 bytes span $3500.
  function pictureTape() {
    const bytes = [60, 0, 15, 65, ...new Uint8Array(7).fill(32), 2, 0, 0, 3, 2, 1, 0, 56];
    for (let i = 0; i < 53; i++) bytes.push(60, 1, 255, ...new Uint8Array(255), 0);
    bytes.push(60, 1, 53, ...new Uint8Array(53), 54, 60, 255, 0, 255,
      60, 0, 15, 65, ...new Uint8Array(7).fill(32), ...new Uint8Array(7), 48,
      60, 1, 2, 0, 0, 3, 60, 255, 0, 255);
    return Uint8Array.from(bytes);
  }

  it('queues PCLEAR at a clean boot prompt ahead of the next paste', async () => {
    const result = await m.services.media.mount(pictureTape(), 'picture.cas');
    expect(result.message).toContain('typing PCLEAR 8');
    type('PRINT 6*7');
    expect(m.ocrScreenForMcp()).toMatch(/PCLEAR 8\s+OK\s+PRINT 6\*7\s+42\s+OK/);
    expect([...m.memory.ram.slice(0x19, 0x1B)]).toEqual([0x36, 1]);
  });

  it.each(['A=42', '10 PRINT 1', 'PCLEAR 2'])('only suggests PCLEAR after %s', async command => {
    type(command);
    const result = await m.services.media.mount(pictureTape(), 'picture.cas');
    expect(result.message).toContain('recommended PCLEAR 8');
    expect(m.pasteRemaining).toBe(0);
  });

  it('leaves a partly typed command alone', async () => {
    m.typeText('PR');
    frames(70);
    const result = await m.services.media.mount(pictureTape(), 'picture.cas');
    expect(result.message).toContain('recommended PCLEAR 8');
    type('INT 42');
    expect(m.ocrScreenForMcp()).toMatch(/PRINT 42\s+42\s+OK/);
  });

  it('plays a compact CAS with two-byte leaders through the ROM', async () => {
    // 10 PRINT "TEST", with the next-line pointer at $1E0E. Checksums
    // are the sums of type, length and payload modulo 256.
    const image = Uint8Array.of(
      85, 85, 60, 0, 15, 68, 69, 77, 79, 32, 32, 32, 32, 0, 0, 0, 0, 0, 0, 0, 180,
      85, 85, 60, 1, 15, 30, 14, 0, 10, 135, 32, 34, 84, 69, 83, 84, 34, 0, 0, 0, 113,
      85, 60, 255, 0, 255, 85,
    );
    await m.services.media.mount(image, 'short.cas');
    type('CLOAD', 410);
    expect(m.services.inspect.basicListing()).toEqual([{ lineNumber: 10, text: 'PRINT "TEST"' }]);
    image[5] ^= 1;
    expect(restoreDragonLeaders(image)).toBe(image);
  });

  it('drives the audio mixer through the DAC during SOUND', () => {
    const levels = new Set<number>();
    const mix = m.mixer.accumulateAux.bind(m.mixer);
    m.mixer.accumulateAux = (value, elapsed) => { levels.add(value); mix(value, elapsed); };
    type('SOUND 160,5');
    expect(Math.min(...levels)).toBeLessThan(0);
    expect(Math.max(...levels)).toBeGreaterThan(0);
  });

  it('boots an autostart cartridge through CART/FIRQ', () => {
    // LDA #42 / STA $7000 / BRA *
    m.insertCartridge(Uint8Array.of(0x86, 42, 0xB7, 0x70, 0, 0x20, 0xFE), 'marker.rom');
    frames(250);
    expect(m.memory.ram[0x7000]).toBe(42);
    expect(m.cpu.pc).toBe(0xC005);
  });
});
