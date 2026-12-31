/** The corrections laid over Libre99's console ROM and GROMs, run by its own
 *  interpreter where the ROMs have been fetched. */

import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ti99Entry } from '@/machines/ti99/descriptor.ts';
import type { Ti99Machine } from '@/machines/ti99/ti99-machine.ts';
import { patchConsoleGrom, patchConsoleRom } from '@/machines/ti99/console-firmware.ts';
import { MATHS_ADDRESS, radix100 } from '@/machines/ti99/console-maths.ts';

const createTi99 = await ti99Entry.load();

const ROM = 'mcp/.cache/ti99/libre99-console-rom.bin';
const GROM = 'mcp/.cache/ti99/libre99-console-grom.bin';
const have = existsSync(ROM) && existsSync(GROM);

it('any other firmware is left as it is', () => {
  const other = new Uint8Array(0x6000).fill(0x11);
  expect(patchConsoleGrom(other)).toEqual(new Uint8Array(0x6000).fill(0x11));
  expect(patchConsoleRom(other.subarray(0, 0x2000))).toEqual(new Uint8Array(0x2000).fill(0x11));
});

it.each([
  ['0', [0, 0, 0, 0, 0, 0, 0, 0]],
  ['1', [0x40, 1, 0, 0, 0, 0, 0, 0]],
  ['127', [0x41, 1, 27, 0, 0, 0, 0, 0]],
  ['0.5', [0x3F, 50, 0, 0, 0, 0, 0, 0]],
  ['0.05', [0x3F, 5, 0, 0, 0, 0, 0, 0]],
  ['0.00123', [0x3E, 12, 30, 0, 0, 0, 0, 0]],
  ['12.3456789012345', [0x40, 12, 34, 56, 78, 90, 12, 34]],  // cut at seven digits
  ['-1', [0xBF, 0xFF, 0, 0, 0, 0, 0, 0]],                    // -(>4001)
  ['-0.25', [0xC0, 0xE7, 0, 0, 0, 0, 0, 0]],                 // -(>3F19)
])('%s as BASIC holds it', (decimal, bytes) => { expect(radix100(decimal)).toEqual(bytes); });

describe.skipIf(!have)('Libre99’s console GROMs', () => {
  /** The console's GROMs as the machine loads them. */
  function patched(): Ti99Machine['memory']['grom'] { return run([0x05, 0x60, 0x20]).memory.grom; }

  /** A console with a cartridge of GPL code, run as a power-up program. */
  function run(gpl: number[], rom: number[] = []): Ti99Machine {
    const m = createTi99('ti99-4a', null, 'us') as Ti99Machine;
    const image = new Uint8Array(0x8000);
    image.set(readFileSync(ROM));
    image.set(readFileSync(GROM), 0x2000);
    m.loadROM(image);
    const grom = new Uint8Array(0x1800);
    // Header, with a power-up list of one entry at >6010: the code at >6020.
    grom.set([0xAA, 1, 0, 0, 0x60, 0x10]);
    grom.set([0, 0, 0x60, 0x20, 0], 0x10);
    grom.set(gpl, 0x20);
    m.insertCartridge({ board: 'standard', rom: Uint8Array.from(rom), grom, ram: null, note: '' }, 'test');
    m.reset();
    for (let i = 0; i < 40; i++) m.tick();
    return m;
  }

  /** Numbers as BASIC holds them: an exponent of 100 plus >40, then seven digits
   *  in base 100. The first word of a negative one is negated. */
  const CASES: [string, number[], number[]][] = [
    ['0', [0, 0, 0, 0, 0, 0, 0, 0], [0, 0]],
    ['0.5', [0x3F, 50, 0, 0, 0, 0, 0, 0], [0, 0]],
    ['99.99', [0x40, 99, 99, 0, 0, 0, 0, 0], [0x40, 99, 0, 0]],
    ['123456.789', [0x42, 12, 34, 56, 78, 90, 0, 0], [0x42, 12, 34, 56, 0, 0]],
    ['12345678901234, all digits used', [0x46, 12, 34, 56, 78, 90, 12, 34], [0x46, 12, 34, 56, 78, 90, 12, 34]],
    ['1.23E30', [0x4F, 1, 23, 0, 0, 0, 0, 0], [0x4F, 1, 23]],
    // -(>4001) = >BFFF
    ['-1', [0xBF, 0xFF, 0, 0, 0, 0, 0, 0], [0xBF, 0xFF, 0]],
    ['-0.0001 is -1', [0xC1, 0xFF, 0, 0, 0, 0, 0, 0], [0xBF, 0xFF, 0]],
    ['-1.5 is -2', [0xBF, 0xFF, 50, 0, 0, 0, 0, 0], [0xBF, 0xFE, 0]],
    // -(>4063) = >BF9D; -100 is -(>4101) = >BEFF
    ['-99.5 is -100, a place more', [0xBF, 0x9D, 50, 0, 0, 0, 0, 0], [0xBE, 0xFF, 0, 0]],
    // -(>4163) = >BE9D
    ['-9999.01 is -10000', [0xBE, 0x9D, 99, 1, 0, 0, 0, 0], [0xBD, 0xFF, 0, 0, 0]],
  ];
  it.each(CASES)('the integer part of %s', (_name, fac, want) => {
    const m = run([
      ...[0, 2, 4, 6].flatMap(i => [0xBF, 0x4A + i, fac[i], fac[i + 1]]), // DST @>834A+i,imm
      0x06, 0x00, 0x22,   // CALL >0022
      0xBE, 0x5C, 0x77,   // ST   @>835C,>77: it came back
      0x05, 0x60, 0x36,   // B    itself
    ]);
    expect(m.memory.pad[0x5C]).toBe(0x77);
    expect([...m.memory.pad.subarray(0x4A, 0x52)]).toEqual([...want, ...new Array(8 - want.length).fill(0)]);
  });

  it('keep the video chip on 16K when a program writes register 1 without that bit', () => {
    const m = run([
      0x39, 0x00, 0x01, 0x01, 0x60, 0x2F,   // MOVE 1 byte from GROM >602F to register 1
      0x39, 0x00, 0x01, 0x07, 0x60, 0x30,   // and one from >6030 to register 7, which is left alone
      0x05, 0x60, 0x2C,                     // B    itself
      0x62, 0x17,
    ]);
    expect([m.vdp.regs[1], m.vdp.regs[7]]).toEqual([0xE2, 0x17]);
    expect(m.memory.pad[0xD4]).toBe(0xE2);  // the copy the keyboard scan puts back
  });

  it.each([
    ['GROM', 0x30, new Uint8Array(0)],                        // >6030: B itself
    ['ROM', 0x00, Uint8Array.from([0x10, 0xFF])],             // >6000: JMP $
  ])('clear the menu before they start a program in %s', (_kind, start, rom) => {
    const m = run([0x05, 0x60, 0x20]);
    const list = new Uint8Array(0x1800);
    const name = [...new TextEncoder().encode('MENU TEST')];
    list.set([0xAA, 1, 0, 0, 0, 0, 0x60, 0x10], 0);
    list.set([0, 0, 0x60, start, name.length, ...name], 0x10);
    list.set([0x05, 0x60, 0x30], 0x30);
    if (rom.length > 0) {
      // A cartridge ROM has a header of its own, and its code at >6020.
      const image = new Uint8Array(0x2000);
      image.set(list.subarray(0, 0x20));
      image.set([0x60, 0x20], 0x12);
      image.set(rom, 0x20);
      m.insertCartridge({ board: 'standard', rom: image, grom: new Uint8Array(0), ram: null, note: '' }, 'test');
    } else m.insertCartridge({ board: 'standard', rom, grom: list, ram: null, note: '' }, 'test');
    m.reset();
    const names = () => String.fromCharCode(...m.vdp.vram.subarray(0, 0x300));
    m.services.input.charDown!(' ');
    for (let i = 0; i < 60 && !names().includes('MENU TEST'); i++) m.tick();
    m.services.input.charUp!(' ');
    for (let i = 0; i < 60; i++) m.tick();
    expect(names()).toContain('MENU TEST');
    m.services.input.charDown!('2');
    for (let i = 0; i < 10; i++) m.tick();
    m.services.input.charUp!('2');                          // the menu waits for this
    for (let i = 0; i < 60; i++) m.tick();
    expect(names()).toBe(' '.repeat(0x300));
  });

  it.each([
    ['>00CE', 0xCE, 1],
    ['>006A', 0x6A, 0],
  ])('machine code that goes back to GPL at %s answers a BS', (_name, entry, taken) => {
    // The code is at >8300, by the table of XML >F0, and starts with the other answer.
    const m = run([
      0xBF, 0x00, 0x83, 0x02,                               // DST  @>8300,>8302
      0xBF, 0x02, 0x04, 0x60,                               // DST  @>8302,>0460    B @entry
      0xBF, 0x04, 0x00, entry,                              // DST  @>8304,entry
      0xBE, 0x10, 0x55,                                     // ST   @>8310,>55
      0xD6, 0x10, taken ? 0x54 : 0x55,                      // CEQ  @>8310,...
      0x0F, 0xF0,                                           // XML  >F0
      0x60, 0x3A,                                           // BS   >603A
      0xBE, 0x10, 0x00, 0x05, 0x60, 0x37,                   // ST   @>8310,0; B itself, >6037
      0xBE, 0x10, 0x01, 0x05, 0x60, 0x3D,                   // >603A ST @>8310,1; B itself
    ]);
    expect(m.memory.pad[0x10]).toBe(taken);
  });

  it('pick the routine for a GPL instruction with carry and overflow clear', () => {
    // The status byte at >837C takes them in, so what the last instruction left must
    // not show: carry was the opcode's lowest bit once, and Video Chess went wrong.
    const { cpu, memory } = run([0x05, 0x60, 0x20]);
    const rom = readFileSync(ROM);
    for (let op = 0xA0; op <= 0xFF; op++) {
      cpu.wp = 0x83E0;
      memory.pad[0xF2] = op;                                // R9, the instruction
      cpu.st = 0x1800;                                      // carry and overflow, interrupts off
      cpu.pc = 0x00C0;
      for (let i = 0; i < 12 && cpu.pc >= 0xC0 && cpu.pc < 0x100; i++) cpu.step();
      // The table at >0C9E has a routine for each four opcodes.
      expect([op, cpu.pc, cpu.st & 0x1800]).toEqual([op, rom.readUInt16BE(0x0C9E + (op - 0xA0 >> 2) * 2), 0]);
    }
  });

  it('let machine code call GPL and come back', () => {
    // The steps of the GPLLNK that programs carry with them, in a cartridge ROM.
    const rom = [
      0xC1, 0x20, 0x00, 0x50, 0x06, 0x94,       // >6000 MOV  @>0050,R4; BL *R4     save the GROM address
      0xC9, 0x20, 0x60, 0x26, 0x83, 0x02,       //       MOV  @>6026,@>8302(R4)     come back by way of >6050
      0x05, 0xE0, 0x83, 0x73,                   //       INCT @>8373
      0x02, 0x06, 0x60, 0x40,                   //       LI   R6,>6040              the GPL to call
      0x04, 0x60, 0x00, 0x60,                   //       B    @>0060
      0xC1, 0x20, 0x16, 0x6C, 0x06, 0x94,       // >6018 MOV  @>166C,R4; BL *R4     put it back
      0x04, 0x60, 0x00, 0x70, 0, 0, 0, 0,       //       B    @>0070
      0x60, 0x50,
    ];
    const gpl = new Array<number>(0x40).fill(0);
    const at = (address: number, bytes: number[]) => { gpl.splice(address - 0x6020, bytes.length, ...bytes); };
    at(0x6020, [
      0xBF, 0x00, 0x60, 0x00, 0xBF, 0x02, 0x60, 0x18, // DST @>8300,>6000; DST @>8302,>6018
      0xBE, 0x10, 0x01, 0x0F, 0xF0,             // ST   @>8310,1; XML >F0
      0xBE, 0x12, 0x03, 0x05, 0x60, 0x30,       // ST   @>8312,3; >6030 B itself
    ]);
    at(0x6040, [0xBE, 0x11, 0x02, 0x00]);       // ST   @>8311,2; RTN
    at(0x6050, [0x0F, 0xF1]);                   // XML  >F1
    const m = run(gpl, rom);
    expect([...m.memory.pad.subarray(0x10, 0x13)]).toEqual([1, 2, 3]);
  });

  it('leave the data stack below the interpreter’s workspace', () => {
    // What a cartridge finds; the power-up program itself is one CALL further in.
    const m = run([0x05, 0x60, 0x20]);
    expect(m.memory.pad[0x72]).toBeGreaterThanOrEqual(0x9E);
    expect(m.memory.pad[0x72]).toBeLessThanOrEqual(0xA0);
  });

  it('keep the speech synthesizer’s ports at >0046, counted from >8300', () => {
    const { contents } = run([0x05, 0x60, 0x20]).memory.grom;
    const word = (a: number) => contents[a] << 8 | contents[a + 1];
    expect([0x8300 + word(0x46), 0x8300 + word(0x48)]).toEqual([0x9000, 0x9400]);
  });

  it('say at >004C where the title’s capitals are, eight bytes to a shape', () => {
    // The loader on Modules Disk 06 copies the 64 shapes from there itself.
    const { contents } = run([0x05, 0x60, 0x20]).memory.grom;
    const at = contents[0x4C] << 8 | contents[0x4D];
    const shape = (char: string) => [...contents.slice(at + (char.charCodeAt(0) - 32) * 8, at + (char.charCodeAt(0) - 31) * 8)];
    expect(shape(' ')).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    // The large ones of the console's own title, which CALL >0016 loads.
    expect(shape('A')).toEqual([...contents.slice(0x1000 + 33 * 8, 0x1000 + 34 * 8)]);
    expect(shape('_')).toEqual([...contents.slice(0x1000 + 63 * 8, 0x1000 + 64 * 8)]);
  });

  it('still load the three character sets', () => {
    // CALL >0016, >0018 and >004A, each to its own place in video RAM
    const at = [0x2000, 0x2800, 0x3000];
    const m = run([
      ...[0x16, 0x18, 0x4A].flatMap((vector, i) => [0xBF, 0x4A, at[i] >> 8, 0, 0x06, 0x00, vector]),
      0x05, 0x60, 0x35,
    ]);
    const { contents } = m.memory.grom;
    const video = (a: number, n: number) => m.vdp.vram.slice(a, a + n);
    expect(video(at[0], 0x200)).toEqual(contents.slice(0x1000, 0x1200));
    expect(video(at[1], 0x200)).toEqual(contents.slice(0x4000, 0x4200));
    expect(video(at[2], 0xF8)).toEqual(contents.slice(0x4200, 0x42F8));
  });

  describe('the numbers for BASIC’s functions', () => {
    let contents: Uint8Array;
    // Not while the tests are being listed: that happens without the ROMs too.
    beforeAll(() => { ({ contents } = patched()); });
    /** The number at a place in the table, or null at the end of a polynomial. */
    const number = (at: number): number | null => {
      const b = contents.subarray(MATHS_ADDRESS + at, MATHS_ADDRESS + at + 8);
      if (b[0] === 0x80) return null;
      const word = b[0] << 8 | b[1];
      const size = word & 0x8000 ? 0x10000 - word : word;
      const digits = [size & 0xFF, ...b.subarray(2)].reduce((sum, d, i) => sum + d * 100 ** -i, 0);
      return (word & 0x8000 ? -1 : 1) * digits * 100 ** ((size >> 8) - 0x40);
    };
    const poly = (at: number, x: number): number => {
      let sum = 0;
      for (let n = number(at); n !== null; n = number(at += 8)) sum = sum * x + n;
      return sum;
    };
    const close = (got: number, want: number) => { expect(Math.abs(got - want)).toBeLessThanOrEqual(2e-12 * Math.max(1, Math.abs(want))); };
    const steps = (from: number, to: number) => Array.from({ length: 21 }, (_, i) => from + (to - from) * i / 20);

    it('single ones are where Extended BASIC reads them', () => {
      const want = [127, 0.5, Math.sqrt(10), Math.LOG10E, Math.LN10, Math.PI / 2, 2 / Math.PI, Math.PI / 4, Math.tan(Math.PI / 8), Math.tan(3 * Math.PI / 8)];
      want.forEach((w, i) => { close(number(i * 8)!, w); });
      expect(number(0x6A)).toBe(1);
    });
    it('SQR’s first guess is near enough for three steps of Newton’s method', () => {
      for (const x of steps(0.01, 1)) expect(Math.abs(poly(0x50, x) / poly(0x6A, x) / Math.sqrt(x) - 1)).toBeLessThan(0.025);
    });
    it('EXP', () => {
      for (const f of steps(0, 0.5)) {
        const p = f * poly(0x7C, f * f), q = poly(0x96, f * f);
        close((q + p) / (q - p), 10 ** f);
      }
    });
    it('LOG', () => {
      for (const x of steps(1 / Math.sqrt(10), Math.sqrt(10))) {
        const z = (x - 1) / (x + 1);
        close(z * poly(0xB8, z * z) / poly(0xE2, z * z), Math.log(x));
      }
    });
    it('SIN', () => { for (const x of steps(0, 1)) close(x * poly(0x10C, x * x), Math.sin(x * Math.PI / 2)); });
    it('ATN', () => { for (const x of steps(0, Math.SQRT2 - 1)) close(x * poly(0x14E, x * x), Math.atan(x)); });
  });

  describe('the cassette recorder', () => {
    const DATA = 0x2000;
    const program = Array.from({ length: 128 }, (_, i) => (i * 37 + 11) & 0xFF);
    const LEADER = 768;
    const RECORD = 8 + 1 + 64 + 1;
    const LOOP = (at: number) => [0x05, 0x60, 0x20 + at];

    /** Runs GPL's own I/O on a table for 128 bytes at DATA: 4 writes, 5 reads. It
     *  starts once the last byte of the page is not 0. */
    function io(operation: number): Ti99Machine {
      const code = [0x86, 0x31, 0xBF, 0x20, 0, 128, 0xBF, 0x22, DATA >> 8, 0, 0xF6, 0x20, operation, 0xBC, 0x30, 0x7C, 0xBE, 0x31, 1];
      const wait = [0x8E, 0xAF, DATA >> 8, 0xFF, 0x60, 0x20];  // CZ V@>20FF; BS >6020
      return run([...wait, ...code, ...LOOP(wait.length + code.length)]);
    }
    const finish = (m: Ti99Machine): number => {
      for (let i = 0; i < 1500 && m.memory.pad[0x31] !== 1; i++) m.tick();
      expect(m.memory.pad[0x31]).toBe(1);
      return m.memory.pad[0x30] & 0x20;
    };
    function save(): Ti99Machine {
      const m = io(4);
      m.vdp.vram.set(program, DATA);
      m.vdp.vram[DATA + 0xFF] = 1;
      finish(m);
      return m;
    }
    /** The bits of a recording: every one begins with a change, and a 1 has another half way. */
    function bytes(pulses: readonly number[]): number[] {
      const bits: number[] = [];
      for (let i = 0; i < pulses.length; i++) {
        if (pulses[i] > 1632) { bits.push(0); } else { bits.push(1); i++; }
      }
      const out: number[] = [];
      for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8).join(''), 2));
      return out;
    }

    it('writes TI’s format: a leader, the number of records twice, and each record twice', () => {
      const m = save();
      const { recorder } = m.cassette;
      const pulses = Array.from(recorder.pulses(m.cpu.tStates));
      const leader = pulses.findIndex(p => p < 1632);  // up to the first 1
      const got = bytes(pulses.slice(leader));
      const record = (at: number) => {
        const data = program.slice(at, at + 64);
        return [0, 0, 0, 0, 0, 0, 0, 0, 0xFF, ...data, data.reduce((a, b) => a + b) & 0xFF];
      };
      // The first bit has no change to begin it when the level was there already.
      expect([LEADER * 8 - 1, LEADER * 8]).toContain(leader);
      expect(got.slice(0, 3 + 4 * RECORD)).toEqual([0xFF, 2, 2, ...record(0), ...record(0), ...record(64), ...record(64)]);
    });

    it('reads it back, also where either copy of a record is damaged', async () => {
      const saved = save().services.tape.recordedBytes()!.data;
      const wave = new DataView(saved.buffer, saved.byteOffset);
      let first = 44;
      while (wave.getInt16(first, true) === wave.getInt16(first + 2, true)) first += 2;
      const byteOfWave = 8 * 2176 / 3_000_000 * 44100;
      for (const copy of [null, 0, 1, 2, 3]) {
        const data = saved.slice();
        if (copy !== null) {
          const at = first + 2 * Math.round((LEADER + 3 + copy * RECORD + 40) * byteOfWave);
          new Int16Array(data.buffer, at, 200).fill(0);
        }
        const m = io(5);
        await m.services.media.mount(data, 'tape.wav');
        m.services.tape.play();
        m.vdp.vram[DATA + 0xFF] = 1;
        expect(finish(m)).toBe(0);
        expect([...m.vdp.vram.subarray(DATA, DATA + 128)]).toEqual(program);
      }
    });

    /** Calls the device in a request at >1000 of video RAM, by its name there. */
    function request(operation: number, flags: number, length: number): Ti99Machine {
      const pab = [operation, flags, DATA >> 8, 0, length, 0, 0, 128, 0, 3, 0x43, 0x53, 0x31];
      const code = [
        0x86, 0x31, 0x31, 0, pab.length, 0xAF, 0x10, 0x00, 0x60, 0x60,  // CLR @>8331; MOVE the request, V@>1000, G@>6060
        0xBF, 0x56, 0x10, 0x09, 0x06, 0x00, 0x10, 0x08,           // DST @>8356,>1009; CALL >0010, 8 for a device
        0xBE, 0x31, 1,
      ];
      const all = [...code, ...LOOP(code.length)];
      return run([...all, ...new Array(0x40 - all.length).fill(0), ...pab]);
    }
    const line = (m: Ti99Machine, row: number) => String.fromCharCode(...m.vdp.vram.subarray(row * 32, row * 32 + 32)).trim();
    /** Runs to a text on one of the bottom lines, then presses a key. */
    function answer(m: Ti99Machine, text: string, key: string, row = 22): void {
      for (let i = 0; i < 1500 && line(m, row) !== text; i++) m.tick();
      expect(line(m, row)).toBe(text);
      for (let i = 0; i < 5; i++) m.tick();
      m.services.input.charDown(key);
      for (let i = 0; i < 5; i++) m.tick();
      m.services.input.charUp(key);
      for (let i = 0; i < 5; i++) m.tick();
    }

    it('is the device CS1, which saves and loads a program', async () => {
      const a = request(6, 0, 0);
      a.vdp.vram.set(program, DATA);
      answer(a, '* REWIND CASSETTE TAPE   CS1', '\n');
      answer(a, '* PRESS CASSETTE RECORD  CS1', '\n');
      answer(a, '* PRESS CASSETTE STOP    CS1', '\n');
      answer(a, '* CHECK TAPE (Y OR N)?', 'n', 23);
      expect(a.memory.pad[0x31]).toBe(1);
      expect(a.vdp.vram[0x1001] >> 5).toBe(0);

      const b = request(5, 0, 0);
      await b.services.media.mount(a.services.tape.recordedBytes()!.data, 'tape.wav');
      answer(b, '* REWIND CASSETTE TAPE   CS1', '\n');
      b.services.tape.play();
      answer(b, '* PRESS CASSETTE PLAY    CS1', '\n');
      answer(b, '* PRESS CASSETTE STOP    CS1', '\n');
      expect(line(b, 21)).toBe('* DATA OK');
      expect(b.memory.pad[0x31]).toBe(1);
      expect([...b.vdp.vram.subarray(DATA, DATA + 128)]).toEqual(program);
    });

    it.each([
      ['records of varying length', 0, 0x12, 80, 2],
      ['records in any order', 0, 0x03, 64, 2],
      ['reading and writing at once', 0, 0x00, 64, 2],
      ['records longer than 192', 0, 0x02, 193, 2],
      ['deleting', 7, 0, 0, 3],
    ])('refuses %s', (_name, operation, flags, length, error) => {
      const m = request(operation, flags, length);
      expect(m.memory.pad[0x31]).toBe(1);
      expect(m.vdp.vram[0x1001]).toBe(error << 5 | flags);
    });
  });
});
