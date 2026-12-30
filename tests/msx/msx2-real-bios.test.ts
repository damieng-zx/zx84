/**
 * The Philips NMS 8245 against its real ROMs. The BIOS is the reference: it finds
 * its own sub-ROM and RAM by scanning the slots and sizing the mapper, so it only
 * reaches BASIC 2.1 if both are where the hardware has them.
 *
 * ROMs, not redistributable, read from MSX_ROM_DIR or mcp/.cache/msx (where the MCP
 * server keeps them); skipped without them:
 *   nms-8245_basic-bios2.rom  SHA-1 6103b39f1e38d1aa2d84b1c3219c44f1abb5436e
 *   nms-8245_msx2sub.rom      SHA-1 5c1f9c7fb655e43d38e5dd1fcc6b942b2ff68b02
 *   msx1_disk-basic.rom       (the disk tests only)
 * and, for the MSX-DOS test, a bootable MSX-DOS 1 disk image named by MSX_DOS_DISK.
 */
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MachineHost, SettingsView } from '@/machines/machine.ts';
import { MsxMachine } from '@/machines/msx/msx-machine.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { blankMsxDisk, parseMsxFloppy, serializeMsxRaw } from '@/media/floppy/msx-disk.ts';

const DIR = process.env.MSX_ROM_DIR ?? join(import.meta.dirname, '../../mcp/.cache/msx');
const BIOS = join(DIR, 'nms-8245_basic-bios2.rom');
const SUB = join(DIR, 'nms-8245_msx2sub.rom');
const DISK = join(DIR, 'msx1_disk-basic.rom');
const read = (path: string) => new Uint8Array(readFileSync(path));

const DOS_DISK = process.env.MSX_DOS_DISK;

/** A 720K disk with 0x3C in every byte: no volume on it, and easy to spot. */
function junkDisk(): DskImage {
  const image = blankMsxDisk(0xF9);
  for (const track of image.tracks.flat(2)) for (const s of track?.sectors ?? []) s.data.fill(0x3C);
  return image;
}

/** The files on a 720K MSX-DOS volume, read from the FAT12 layout alone: boot
 *  sector, two FATs, 112 root entries, 1KB clusters from number 2. */
function files(raw: Uint8Array): Map<string, Uint8Array> {
  const word = (at: number) => raw[at] | (raw[at + 1] << 8);
  expect([word(0x0B), raw[0x0D], word(0x0E), raw[0x10], word(0x11), word(0x13), raw[0x15]])
    .toEqual([512, 2, 1, 2, 112, 1440, 0xF9]);
  const fatBytes = word(0x16) * 512, root = 512 + 2 * fatBytes, data = root + 112 * 32;
  const fat = raw.subarray(512, 512 + fatBytes);
  expect(raw.subarray(512 + fatBytes, root)).toEqual(fat);
  const out = new Map<string, Uint8Array>();
  for (let at = root; at < data && raw[at] !== 0; at += 32) {
    if (raw[at] === 0xE5) continue;
    const size = word(at + 28) | (word(at + 30) << 16), content: number[] = [];
    for (let c = word(at + 26); c >= 2 && c < 0xFF0;) {
      content.push(...raw.subarray(data + (c - 2) * 1024, data + (c - 1) * 1024));
      const pair = fat[(c * 3) >> 1] | (fat[((c * 3) >> 1) + 1] << 8);
      c = c & 1 ? pair >> 4 : pair & 0xFFF;
    }
    out.set(String.fromCharCode(...raw.subarray(at, at + 11)), Uint8Array.from(content.slice(0, size)));
  }
  return out;
}

/** Host keys for the characters typed (the 8245 has the international layout). */
const KEYS: Record<string, [code: string, shift: boolean]> = {
  ' ': ['Space', false], '\n': ['Enter', false], ',': ['Comma', false], '=': ['Equal', false],
  '+': ['Equal', true], ':': ['Semicolon', true], '"': ['Quote', true], '$': ['Digit4', true],
  '.': ['Period', false], '*': ['Digit8', true],
  '(': ['Digit9', true], ')': ['Digit0', true], '`': ['IntlRo', false], '~': ['IntlRo', true],
};

function type(m: MsxMachine, text: string): void {
  for (const ch of text) {
    const [code, shift] = KEYS[ch] ?? [/[0-9]/.test(ch) ? `Digit${ch}` : `Key${ch.toUpperCase()}`, false];
    if (shift) m.keyboard.handleKeyEvent('ShiftLeft', true);
    m.keyboard.handleKeyEvent(code, true);
    for (let i = 0; i < 4; i++) m.tick();
    m.keyboard.handleKeyEvent(code, false);
    if (shift) m.keyboard.handleKeyEvent('ShiftLeft', false);
    for (let i = 0; i < 4; i++) m.tick();
  }
}

function until(m: MsxMachine, frames: number, done: () => boolean): boolean {
  for (let i = 1; i <= frames; i++) {
    m.tick();
    if ((i % 5 === 0 || i === frames) && done()) return true;
  }
  return false;
}

const lines = (m: MsxMachine) => m.ocrScreenForMcp().split('\n').map(l => l.trim());

describe.skipIf(!existsSync(BIOS) || !existsSync(SUB))('NMS 8245 real BIOS', () => {
  function machine(): MsxMachine {
    const m = new MsxMachine('nms-8245');
    m.loadSubRom(read(SUB));
    m.loadROM(read(BIOS));
    m.turbo = true;
    m.reset();
    return m;
  }

  function booted(): MsxMachine {
    const m = machine();
    expect(until(m, 600, () => lines(m).includes('Ok'))).toBe(true);
    return m;
  }

  it('boots to MSX BASIC 2.1 at 50 Hz with the RAM segments counted down from page 0', () => {
    const m = booted();
    try {
      expect(m.ocrScreenForMcp()).toContain('MSX BASIC version 2.1');
      expect(m.tStatesPerFrame).toBe(71364);
      expect([0, 1, 2, 3].map(p => m.memory.getMapper(p) & 7)).toEqual([3, 2, 1, 0]);
      type(m, 'print 2+2\n');
      expect(until(m, 30, () => lines(m).includes('4'))).toBe(true);
    } finally { m.destroy(); }
  });

  it('gets no further than the BIOS without its sub-ROM', () => {
    const m = new MsxMachine('nms-8245');
    try {
      m.loadROM(read(BIOS));
      m.turbo = true;
      m.reset();
      expect(until(m, 600, () => lines(m).includes('Ok'))).toBe(false);
    } finally { m.destroy(); }
  });

  it('switches to 80 columns, where listing and variables read through the mapper', () => {
    const m = booted();
    try {
      type(m, 'width 80\n');
      expect(until(m, 60, () => m.vdp.mode() === 'text2' && lines(m).includes('Ok'))).toBe(true);
      type(m, '10 print "a line that is longer than forty columns"\nlist\n');
      expect(until(m, 60, () => lines(m).includes('10 PRINT "a line that is longer than forty columns"'))).toBe(true);
      expect(m.services.inspect.basicListing()).toMatchObject([{ lineNumber: 10 }]);
    } finally { m.destroy(); }
  });

  it('reads today\'s date from the clock', () => {
    const m = booted();
    try {
      type(m, 'cls:get date d$:print "is ":print d$\n');
      const now = new Date();
      const two = (n: number) => String(n % 100).padStart(2, '0');
      const parts = [two(now.getDate()), two(now.getMonth() + 1), two(now.getFullYear())].sort();
      expect(until(m, 60, () => lines(m).some(l => /^\d\d\/\d\d\/\d\d$/.test(l)))).toBe(true);
      // The order of the fields is the BIOS's; which three they are is ours to get right.
      expect(lines(m).find(l => /^\d\d\/\d\d\/\d\d$/.test(l))!.split('/').sort()).toEqual(parts);
    } finally { m.destroy(); }
  });

  it('has a dead key where the HX-10 has its pound sign', () => {
    const m = booted();
    try {
      type(m, 'cls:print asc("`a")\n');               // grave + a = à, code 0x85 in the MSX set
      expect(until(m, 60, () => lines(m).includes('133'))).toBe(true);
      type(m, 'cls:print asc("~e")\n');               // with SHIFT, acute + e = é, code 0x82
      expect(until(m, 60, () => lines(m).includes('130'))).toBe(true);
    } finally { m.destroy(); }
  });

  it('auto-runs an MSX1 cartridge in slot 1', () => {
    const m = machine();
    try {
      // INIT: print a message through CHPUT (0x00A2), then stay there.
      const cart = new Uint8Array(0x4000).fill(0xFF);
      const text = 'MSX1 CART';
      cart.set([0x41, 0x42, 0x10, 0x40], 0);
      cart.set([0x21, 0x20, 0x40, 0x7E, 0xB7, 0x28, 0xFE, 0xCD, 0xA2, 0x00, 0x23, 0x18, 0xF6], 0x10);
      cart.set([...text].map(c => c.charCodeAt(0)).concat(0), 0x20);
      m.insertCartridge(cart, 'test.rom');
      m.reset();
      expect(until(m, 600, () => m.ocrScreenForMcp().includes(text))).toBe(true);
    } finally { m.destroy(); }
  });

  it.each([['the BIOS traps', true], ['the tape signal', false]])('saves a .cas and loads it back through %s', (_how, fast) => {
    const saver = booted();
    let cas: Uint8Array;
    try {
      type(saver, '10 print 4242\ncsave "msx2"\n');
      // The Ok below the command: the one above it was there all along.
      expect(until(saver, 600, () => /csave "msx2"\s+Ok/.test(saver.ocrScreenForMcp()))).toBe(true);
      cas = saver.services.tape.recordedBytes()!.data;
    } finally { saver.destroy(); }

    const m = booted();
    try {
      m.tapeFastRom = fast;
      m.services.tape.mount(cas, 'msx2.cas');
      const trap = vi.spyOn(m.cassette, 'findHeader');
      type(m, 'cload\n');
      expect(until(m, fast ? 60 : 1500, () => /Found:\s*msx2[\s\S]*Ok/i.test(m.ocrScreenForMcp()))).toBe(true);
      expect(trap.mock.calls.length > 0).toBe(fast);
      type(m, 'run\n');
      expect(until(m, 30, () => lines(m).includes('4242'))).toBe(true);
    } finally { m.destroy(); }
  });

  it('has its SET TITLE and SET PROMPT after being switched off and on', async () => {
    const store = new Map<string, Uint8Array>();
    const host: MachineHost = {
      setStatus() {}, requestModel: async () => false,
      persistMedia(key, data) { if (data) store.set(key, data); },
      restoreMedia: async key => { const data = store.get(key); return data ? { data, name: '' } : null; },
    };
    async function switchedOn(): Promise<MsxMachine> {
      const m = new MsxMachine('nms-8245');
      m.attachHost(host);
      await m.restorePersisted();
      m.loadSubRom(read(SUB));
      m.loadROM(read(BIOS));
      m.turbo = true;
      m.reset();
      return m;
    }
    /** The boot logo, which is where the title goes. */
    function logo(m: MsxMachine): Uint8Array {
      expect(until(m, 300, () => m.vdp.mode() === 'graphic5')).toBe(true);
      for (let i = 0; i < 140; i++) m.tick();                   // the logo drops in first
      expect(m.vdp.mode()).toBe('graphic5');
      return m.pixels.slice();
    }
    async function session(line: string): Promise<Uint8Array> {
      const m = await switchedOn();
      try {
        const picture = logo(m);
        expect(until(m, 600, () => lines(m).includes('Ok'))).toBe(true);
        type(m, line);
        for (let i = 0; i < 20; i++) m.tick();
        return picture;
      } finally { m.destroy(); }
    }
    const plain = await session('set title "zx"\n');
    const titled = await session('set prompt "ready"\n');
    expect(Buffer.compare(plain, titled)).not.toBe(0);
    const m = await switchedOn();
    try {
      expect(Buffer.compare(plain, logo(m))).toBe(0);          // a prompt takes the title's place
      expect(until(m, 600, () => lines(m).includes('ready'))).toBe(true);
      expect(lines(m)).not.toContain('Ok');
    } finally { m.destroy(); }
  });

  describe.skipIf(!existsSync(DISK))('with its disk ROM', () => {
    function withDrives(count: number): MsxMachine {
      const m = new MsxMachine('nms-8245');
      const view = { get: (key: string, def: unknown) => (key === 'drive-count:msx' ? count : def) } as SettingsView;
      m.loadSubRom(read(SUB));
      m.loadDiskRom(read(DISK));
      expect(m.prepare(view)).toEqual([]);
      m.loadROM(read(BIOS));
      m.turbo = true;
      m.reset();
      return m;
    }

    it('formats a disk, saves to it and copies to the second drive', () => {
      const m = withDrives(2);
      try {
        m.loadDisk(junkDisk(), 0);
        m.loadDisk(junkDisk(), 1);
        expect(until(m, 1500, () => lines(m).includes('Ok'))).toBe(true);
        expect(m.ocrScreenForMcp()).toContain('Disk BASIC version 1.0');
        for (const drive of ['a', 'b']) {
          type(m, `cls:call format\n`);
          expect(until(m, 60, () => m.ocrScreenForMcp().includes('Drive name?'))).toBe(true);
          type(m, drive);
          expect(until(m, 60, () => m.ocrScreenForMcp().includes('2 - Double sided'))).toBe(true);
          type(m, '2');
          expect(until(m, 60, () => m.ocrScreenForMcp().includes('Strike a key'))).toBe(true);
          type(m, ' ');
          expect(until(m, 3000, () => m.ocrScreenForMcp().includes('Format complete'))).toBe(true);
        }
        const blank = serializeMsxRaw(m.fdc.getDiskImage(1)!);
        expect(files(blank).size).toBe(0);
        // Every sector was written, on both sides of all 80 tracks.
        for (let s = 0; s < 1440; s++) if (blank[s * 512] === 0x3C) throw new Error(`sector ${s} was not formatted`);

        type(m, 'cls\n10 rem 4242\nsave "a:one.bas"\n');
        expect(until(m, 400, () => /one.bas"\s+Ok/.test(m.ocrScreenForMcp()))).toBe(true);
        type(m, 'cls:copy "a:one.bas" to "b:two.bas"\n');
        expect(until(m, 400, () => lines(m).includes('Ok'))).toBe(true);
        const a = files(serializeMsxRaw(m.fdc.getDiskImage(0)!)), b = files(serializeMsxRaw(m.fdc.getDiskImage(1)!));
        expect([...a.keys(), ...b.keys()]).toEqual(['ONE     BAS', 'TWO     BAS']);
        // Tokenised BASIC: FF, then a next-line link, line 10, REM (8F), its text, 0.
        const saved = a.get('ONE     BAS')!;
        expect(saved[0]).toBe(0xFF);
        expect([...saved.subarray(3, 6)]).toEqual([10, 0, 0x8F]);
        expect(b.get('TWO     BAS')).toEqual(saved);
      } finally { m.destroy(); }
    }, 30000);

    it('starts with a new blank disk in its one drive, and shares that between A: and B:', () => {
      const m = withDrives(1);
      try {
        m.loadDisk(blankMsxDisk(0xF9), 0);
        expect(until(m, 1500, () => lines(m).includes('Ok'))).toBe(true);
        type(m, 'files "b:"\n');
        expect(until(m, 200, () => /diskette for drive B/i.test(m.ocrScreenForMcp()))).toBe(true);
      } finally { m.destroy(); }
    });

    it.skipIf(!DOS_DISK || !existsSync(DOS_DISK))('boots MSX-DOS, formats B: and copies COMMAND.COM to it', () => {
      const m = withDrives(2);
      try {
        m.loadDisk(parseMsxFloppy(read(DOS_DISK!)), 0);
        m.loadDisk(junkDisk(), 1);
        expect(until(m, 1500, () => m.ocrScreenForMcp().includes('MSX-DOS version') && /A>\s*$/.test(m.ocrScreenForMcp().trimEnd()))).toBe(true);
        type(m, 'format\n');
        expect(until(m, 200, () => m.ocrScreenForMcp().includes('Drive name?'))).toBe(true);
        type(m, 'b2 ');
        expect(until(m, 3000, () => m.ocrScreenForMcp().includes('Format complete'))).toBe(true);
        type(m, 'copy command.com b:\n');
        expect(until(m, 900, () => m.ocrScreenForMcp().includes('1 file'))).toBe(true);
        const copy = files(serializeMsxRaw(m.fdc.getDiskImage(1)!));
        expect([...copy.keys()]).toEqual(['COMMAND COM']);
        expect(copy.get('COMMAND COM')).toEqual(files(serializeMsxRaw(m.fdc.getDiskImage(0)!)).get('COMMAND COM'));
      } finally { m.destroy(); }
    }, 30000);
  });
});
