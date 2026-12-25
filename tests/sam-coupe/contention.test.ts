import { describe, expect, it } from 'vitest';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import { writePort } from '@/machines/sam-coupe/io.ts';

// timing.md, "Timing sanity checks" and verification.md T1/T2. The steady
// cadence is a comparison target. The absolute grant phase is provisional.
function ramProgram(bytes: number[]) {
  const m = new SamCoupeMachine('sam-coupe', null, 512);
  m.reset();
  m.memory.page(0x20, 0);
  m.memory.ram[0].set(bytes);
  writePort(m, 0xfc, 0x42, 0); // Mode 3 on pages 2/3, code and data on 0/1
  return m;
}

describe('SAM internal bus arbitration', () => {
  it.each([
    { name: 'NOP', code: [0x00], border: 4, picture: 8 },
    { name: 'HALT fetch', code: [0x76], border: 4, picture: 8 },
    { name: 'LD A,(HL)', code: [0x7e], border: 8, picture: 16 },
    { name: 'LD (HL),A', code: [0x77], border: 8, picture: 16 },
    { name: 'OUT (F8),A', code: [0xd3, 0xf8], border: 16, picture: 24 },
  ])('maintains $name cadence at all eight starting offsets', ({ code, border, picture }) => {
    const m = ramProgram(Array.from({ length: 6 }, () => code).flat());
    for (const [region, start, expected] of [
      ['vertical border', 22016, border], ['picture', 26240, picture], ['SOFF', 26240, border],
    ] as const) {
      for (let offset = 0; offset < 8; offset++) {
        m.cpu.reset();
        m.asic.beginFrame(0);
        writePort(m, 0xfe, region === 'SOFF' ? 0x80 : 0, 0);
        m.cpu.hl = 0x4000;
        m.cpu.tStates = start + offset;
        m.cpu.step(); // let the first access align the stream
        for (let i = 1; i < 6; i++) {
          const t = m.cpu.tStates;
          m.cpu.step();
          expect(m.cpu.tStates - t, region + ' offset ' + offset + ' instruction ' + i).toBe(expected);
        }
      }
    }
    m.destroy();
  });

  it.each(['BORDER', 'VMPR'])('releases and reclaims RAM slots as %s toggles SOFF', port => {
    const m = ramProgram([0xed, 0x51, 0xed, 0x59, 0]); // OUT (C),D / OUT (C),E / NOP
    writePort(m, 0xf8, 0x22, 0); // pen 0 red, including in Mode 2
    if (port === 'VMPR') {
      writePort(m, 0xfc, 0x24, 0); // Mode 2 ignores the pending BORDER D7
      writePort(m, 0xfe, 0x80, 0);
      m.cpu.bc = 0xfc;
      m.cpu.de = 0x4224; // Mode 3 then Mode 2
    } else {
      m.cpu.bc = 0xfe;
      m.cpu.de = 0x8000;
    }
    const line = 68 * 384;
    m.cpu.tStates = line + 136;
    m.cpu.step(); // grants at T140 and T148, OUT ends at T160
    expect(m.cpu.tStates - line).toBe(160);
    expect(m.asic.readPen(false, line + 167)).toBe(32);
    m.cpu.step(); // grants at T160 and T164, OUT ends at T176
    expect(m.cpu.tStates - line).toBe(176);
    m.cpu.step(); // T176 taken by display, NOP starts at T180
    expect(m.cpu.tStates - line).toBe(184);
    m.asic.flush(line + 184);
    const dots = new Uint32Array(m.pixels.buffer, (48 * 624 + 56) * 4, 104);
    // T160 cuts the previous group short. The T176 fetch appears at T180.
    const expected = new Uint32Array(104).fill(0xff0000db);
    expected.fill(0xff000000, 56, 96);
    expect(dots).toEqual(expected);
    m.destroy();
  });

  it('checks the upcoming memory slot on either side of the display window', () => {
    const m = ramProgram([]);
    // T128 is the first display fetch, so the next CPU slot is T132.
    // T384 is available again, even to a request started inside the picture.
    for (const [request, grant] of [[26236, 26236], [26237, 26244], [26244, 26244],
      [26245, 26252], [26493, 26496], [99839, 99840]]) {
      m.cpu.tStates = request;
      m.cpu.read8(0x4000);
      expect(m.cpu.tStates, 'request at ' + request).toBe(grant);
    }
    m.destroy();
  });

  it('leaves ROM fetches and F7 free while aligning F8 I/O to the ASIC', () => {
    const m = ramProgram([]);
    m.memory.page(0, 0);
    // OUT (F7),A, OUT (F8),A. F7 is the data latch of the idle second drive.
    m.memory.rom[0].set([0xd3, 0xf7, 0xd3, 0xf8]);
    m.cpu.tStates = 26240;
    m.cpu.step();
    expect(m.cpu.tStates).toBe(26251);
    m.cpu.step();
    // The second transaction requests I/O at T+18 and finishes at T+24.
    expect(m.cpu.tStates).toBe(26264);
    m.destroy();
  });

  it('accounts for the data read before OUTI selects the decremented CLUT index', () => {
    const m = ramProgram([0xed, 0xa3, 0xed, 0xa3]);
    m.memory.ram[1].set([0x22, 0x44]);
    m.memory.ram[2].fill(0x11);
    m.cpu.bc = 0x02f8;
    m.cpu.hl = 0x4000;
    m.cpu.tStates = 26240;
    m.cpu.step();
    m.cpu.step();
    m.asic.flush(119808);
    // Each OUTI has two opcode fetches and one data read before I/O.
    // Strobes at T160 and T192 fall at picture dots 56 and 120.
    const dots = new Uint32Array(m.pixels.buffer);
    const row = 48 * 624 + 56;
    expect([55, 57, 118, 120, 121].map(x => dots[row + x]))
      .toEqual([0xff000000, 0xff0000db, 0xff000000, 0xff00db00, 0xff0000db]);
    m.destroy();
  });

  it('samples HPEN before INI decrements B and waits for the RAM write', () => {
    const m = ramProgram([0xed, 0xa2]);
    m.cpu.bc = 0x01f8;
    m.cpu.hl = 0x4000;
    m.cpu.tStates = 26240 + 42 * 384;
    m.cpu.step();
    // Sample at T151. The destination then waits for T156 and uses 3 T.
    expect(m.memory.ram[1][0]).toBe(42);
    expect(m.cpu.tStates).toBe(110 * 384 + 159);
    m.destroy();
  });

  it('changes alternate Mode 3 dots every 48 dots in an unrolled register OUT loop', () => {
    // OUT (C),D / OUT (C),E repeated. The two opcode fetches take
    // successive RAM slots. The first strobe completes at line T152.
    const m = ramProgram(Array.from({ length: 5 }, () => [0xed, 0x51, 0xed, 0x59]).flat());
    m.memory.ram[2].fill(0x11); // single dots with alternating pens 0 and 1
    m.cpu.bc = 0x00f8;
    m.cpu.de = 0x2244;
    m.cpu.tStates = 26240;
    for (let i = 0; i < 10; i++) m.cpu.step();
    m.asic.flush(119808);
    const dots = new Uint32Array(m.pixels.buffer);
    const row = 48 * 624 + 56;
    // Picture output starts at T132. The last write occurs at T368.
    const changes = [];
    for (let x = 2; x < 512; x += 2) {
      if (dots[row + x] !== dots[row + x - 2]) changes.push(x);
    }
    expect(changes).toEqual([40, 88, 136, 184, 232, 280, 328, 376, 424, 472]);
    expect([...dots.slice(row + 40, row + 44)]).toEqual([0xff0000db, 0xff000000, 0xff0000db, 0xff000000]);
    m.destroy();
  });
});
