import { describe, expect, it } from 'vitest';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import { readPort, writePort } from '@/machines/sam-coupe/io.ts';

// SAM timing.md and video.md. Exercise the CPU's real bus hooks with a
// synthetic ROM so the disk, firmware and keyboard cannot change the phase.
function board(program: number[] | Uint8Array = []) {
  const m = new SamCoupeMachine('sam-coupe', null, 512);
  const rom = new Uint8Array(32768);
  rom.set(program);
  m.loadROM(rom);
  m.reset();
  writePort(m, 0xfc, 0x40, 0);
  return m;
}

describe('SAM display bus', () => {
  it('drives 192 Mode 3 stripes from LINE with one-dot detail on both display pages', () => {
    // Start after FRAME expires, select IM 1 and wait for row 0. B:C
    // addresses CLUT 0, D holds the next LINE, HL records HPEN in RAM.
    const rom = new Uint8Array(32768);
    rom.set([0xc3, 0x00, 0x01]); // JP 0100
    rom.set([
      0x31, 0x00, 0xc0, 0x01, 0xf8, 0x00, // LD SP,C000 / LD BC,00F8
      0x16, 0, 0x21, 0, 0x80,             // LD D,0 / LD HL,8000
      0xed, 0x56, 0xfb, 0x76, 0x18, 0xfd, // IM 1 / EI / HALT / JR HALT
    ], 0x120);
    rom.set([
      0x14, 0x7a, 0xd3, 0xf9, // INC D / LD A,D / OUT (LINE),A
      0x3e, 1, 0xdb, 0xf8,    // LD A,1 / IN A,(HPEN)
      0x77, 0x23, 0xed, 0x51, // LD (HL),A / INC HL / OUT (C),D
      0x3e, 8, 0x3d, 0x20, 0xfd, 0xfb, 0xc9, // wait past pulse, EI / RET
    ], 0x38);
    const m = board(rom);
    m.memory.ram[2].fill(0x11); // alternating indices 0 and 1
    m.memory.ram[3].fill(0x22); // alternating indices 0 and 2
    writePort(m, 0xfc, 0x42, 0);
    writePort(m, 0x1f8, 0x7f, 0);
    writePort(m, 0x2f8, 0x08, 0);
    writePort(m, 0xf9, 0, 0);
    m.runUntil(1);
    expect(m.cpu.d).toBe(192);
    expect([...m.memory.ram[0].slice(0, 192)]).toEqual(Array.from({ length: 192 }, (_, y) => y));
    const dots = new Uint32Array(m.pixels.buffer);
    for (const [row, ink] of [[0, 0xff490000], [1, 0xff000049], [127, 0xff000000],
      [128, 0xff490000], [191, 0xff009200]]) {
      const start = (48 + row) * 624 + 56;
      const other = row < 128 ? 0xffffffff : 0xff242424;
      expect([dots[start], dots[start + 1], dots[start + 510], dots[start + 511]], 'row ' + row)
        .toEqual([ink, other, ink, other]);
    }
    m.destroy();
  });

  // Reproduce the two close writes in the Kinetik credits on the upper
  // display page. Also test the last byte while it is still in the pipeline.
  const black = 0xff000000, white = 0xffffffff;
  it.each([
    { y: 155, x: 152, t: 85831, old: 0xfc, value: 0, visible: [black, black, black, black] },
    { y: 130, x: 292, t: 76311, old: 0xf0, value: 0x3c, visible: [white, white, black, black] },
    { y: 130, x: 300, t: 76311, old: 0xf0, value: 0x3c, visible: [white, white, black, black] },
  ])('latches Mode 3 dots at ($x, $y) across a store at T$t', ({ y, x, t, old, value, visible }) => {
    const m = board([0x77]); // LD (HL),A from ROM
    writePort(m, 0xfb, 30, 0);
    writePort(m, 0xfc, 0x5f, 0); // odd VMPR aliases pages 30 and 31
    writePort(m, 0x3f8, 0x7f, 0);
    const offset = (y - 128) * 128 + x / 4;
    m.memory.ram[31][offset] = old;
    m.cpu.hl = 0xc000 + offset;
    m.cpu.a = value;
    m.cpu.tStates = t - 7;
    m.cpu.step();
    expect(m.cpu.tStates).toBe(t);
    m.asic.flush(119808);
    const dots = new Uint32Array(m.pixels.buffer, ((48 + y) * 624 + 56 + x) * 4, 4);
    expect([...dots]).toEqual(visible);
    m.asic.beginFrame(1);
    m.asic.flush(119808);
    expect([...dots]).toEqual(value ? [black, white, white, black] : [black, black, black, black]);
    m.destroy();
  });

  it('captures the last Mode 4 byte between consecutive writes via slot C', () => {
    const m = board([0x77, 0x70]); // LD (HL),A / LD (HL),B
    writePort(m, 0xfb, 1, 0); // upper display page mapped at 8000
    writePort(m, 0xfc, 0x60, 0);
    writePort(m, 0x1f8, 0x7f, 0);
    m.cpu.hl = 0x9fff;
    m.cpu.a = 0x10;
    m.cpu.b = 0;
    // Row 191, group 31 fetch at 259 * 384 + 376 = 99832.
    // The stores finish at 99831 and 99839, before output at 99842.
    m.cpu.tStates = 99824;
    m.cpu.step();
    m.cpu.step();
    expect(m.cpu.tStates).toBe(99839);
    expect(m.memory.ram[1][0x1fff]).toBe(0);
    m.asic.flush(119808);
    const dots = new Uint32Array(m.pixels.buffer, (239 * 624 + 564) * 4, 4);
    expect([...dots]).toEqual([white, white, black, black]);
    m.destroy();
  });

  it('sweeps six register changes across all 32 fetch positions in Mode 3', () => {
    const m = board(Array.from({ length: 192 }, () => [0xed, 0x51]).flat()); // OUT (C),D
    for (const page of [0, 1]) m.memory.ram[page].fill(0x11);
    for (const page of [2, 3]) m.memory.ram[page].fill(0x55);
    writePort(m, 0xf8, 0x22, 0);
    for (const pen of [1, 4, 5]) writePort(m, (pen << 8) | 0xf8, 0x44, 0);

    const red = 0xff0000db, green = 0xff00db00;
    const probes = [
      { port: 0xf8, value: 0x44, restore: 0x22, delay: 0, colour: green },
      { port: 0xfb, value: 0x20, restore: 0, delay: 0, colour: green },
      { port: 0xfc, value: 0x42, restore: 0x40, delay: 4, colour: green },
      { port: 0xfc, value: 0x60, restore: 0x40, delay: 4, colour: green },
      { port: 0xfe, value: 0x80, restore: 0, delay: 0, colour: black },
      { port: 0xfc, value: 0x41, restore: 0x40, delay: 0, colour: null },
    ];
    const dots = new Uint32Array(m.pixels.buffer);
    for (let y = 0; y < 192; y++) {
      const { port, value, restore, delay, colour } = probes[y % 6];
      const line = (68 + y) * 384;
      const phase = 128 + Math.floor(y / 6) * 8;
      m.cpu.bc = port;
      m.cpu.d = value;
      m.cpu.tStates = line + phase - 12;
      m.cpu.step();
      expect(m.cpu.tStates).toBe(line + phase);
      writePort(m, port, restore, line + 416); // after the last border dot

      // Output begins at T132. At the T128 strobe only the border has
      // reached the DAC. The last group spans the counter wrap at T384.
      const edge = (phase + delay - 132) * 2;
      const start = (48 + y) * 624 + 56;
      const mismatch = dots.subarray(start, start + 512).findIndex((dot, x) => {
        const normal = x & 1 ? green : red;
        return dot !== (x >= edge && colour !== null ? colour : normal);
      });
      expect(mismatch, 'first differing dot on row ' + y + ' at T' + phase).toBe(-1);
    }
    m.destroy();
  });

  it.each([
    [2, 3], [3, 2], [3, 4], [4, 3], [2, 4], [4, 2],
  ] as const)('separates fetch and output when switching Mode %i to %i', (from, to) => {
    const m = board([0xed, 0x51]); // OUT (C),D from ROM
    // Row 128 uses the upper page of a packed pair. Odd VMPR aliases
    // must still select the pair. Each mode has a distinct ATTR value.
    const modes = {
      2: { vmpr: 0x24, attr: 0x2c, pens: [4, 4, 5, 5] },
      3: { vmpr: 0x41, attr: 0x1b, pens: [0, 1, 2, 3] },
      4: { vmpr: 0x63, attr: 0xa3, pens: [10, 10, 3, 3] },
    };
    m.memory.ram[4].fill(0xaa, 0x1000, 0x1020);
    m.memory.ram[4].fill(0x2c, 0x3000, 0x3020);
    m.memory.ram[1].fill(0x1b, 0, 128);
    m.memory.ram[3].fill(0xa3, 0, 128);
    // Tag each pen distinctly to inspect indices independently of the DAC.
    for (let i = 0; i < 16; i++) m.asic.palette[i] = 0xff000000 + i;
    writePort(m, 0xfc, modes[from].vmpr, 0);
    m.cpu.bc = 0xfc;
    m.cpu.d = modes[to].vmpr;
    const edge = 196 * 384 + 256;
    m.cpu.tStates = edge - 12;
    m.cpu.step();
    expect(m.cpu.tStates).toBe(edge);

    // Independent observations at the same strobe, not additional CPU
    // instructions. At T256 ATTR already selects group 16. LPEN and
    // the DAC still see the last eight dots of group 15 through T259.
    expect(readPort(m, 0xff, edge)).toBe(modes[to].attr);
    for (let dt = 0; dt < 8; dt++) {
      const mode = dt < 4 ? from : to;
      expect(readPort(m, 0xf8, edge + dt) & 1, 'LPEN at +' + dt).toBe(modes[mode].pens[(dt * 2) % 4] & 1);
    }
    m.asic.flush(edge + 8);
    const dots = new Uint32Array(m.pixels.buffer, ((48 + 128) * 624 + 56 + 248) * 4, 16);
    expect(Array.from(dots, dot => dot & 15)).toEqual([
      ...modes[from].pens, ...modes[from].pens, ...modes[to].pens, ...modes[to].pens,
    ]);
    m.destroy();
  });

  it('applies the Big Scroller palette edge to the last eight dots before the bottom border', () => {
    const m = board([0xed, 0x51]); // OUT (C),D
    writePort(m, 0xfc, 0x7e, 0);
    writePort(m, 0x1f8, 0x7f, 0);
    m.memory.ram[31].set([0, 0, 0x10, 0], 0x1ffc);
    m.cpu.bc = 0x00f8;
    m.cpu.d = 7;
    // Request at T99832, commit at 260 * 384. Four T of picture
    // remain, with the first doubled pixel using unaffected pen 1.
    m.cpu.tStates = 99824;
    m.cpu.step();
    expect(m.cpu.tStates).toBe(99840);
    m.asic.flush(119808);
    const dots = new Uint32Array(m.pixels.buffer, (239 * 624 + 558) * 4, 12);
    const grey = 0xff494949;
    expect([...dots]).toEqual([black, black, white, white, grey, grey, grey, grey, grey, grey, grey, grey]);
    m.destroy();
  });

  it.each([16, 46, 127, 191])('polls HPEN through the last T of row %i before writing the palette', y => {
    // A synthetic wait loop with the T383 / T31 read pair seen in the demos.
    // Run from internal RAM and pass a nonzero alias in the high port byte.
    const m = board();
    writePort(m, 0xfc, 0x42, 0);
    m.memory.ram[0].set([
      0xed, 0x78, 0xba, 0xc2, 0, 0x80, // IN A,(C) / CP D / JP NZ,8000
      0xed, 0x59,                      // OUT (C),E
    ]);
    m.cpu.bc = 0x03f8; // Big Scroller also selects HPEN via A8 at this address
    m.cpu.d = y + 1;
    m.cpu.e = 0x7f;
    m.cpu.pc = 0x8000;
    const edge = (69 + y) * 384;
    m.cpu.tStates = edge - 24;
    m.cpu.step();
    expect(m.cpu.tStates).toBe(edge);
    expect(m.cpu.a).toBe(y);
    for (let i = 0; i < 3; i++) m.cpu.step(); // compare, branch, sample again
    expect(m.cpu.tStates).toBe(edge + 32);
    expect(m.cpu.a).toBe(y + 1);
    for (let i = 0; i < 3; i++) m.cpu.step(); // compare, fall through, write CLUT
    expect(m.cpu.tStates).toBe(edge + 64);
    expect(m.asic.palette[3]).toBe(white);
    m.destroy();
  });

  it('wraps HPEN from the lower border to the top blank level during an IN', () => {
    // The Entropy Experience polls across frame INT. The final interval
    // is 311, so the last lower-border counter value is 311 - 68 = 243.
    const m = board([
      0xdb, 0xf8, // sample at T119775
      0x01, 0, 0, 0x01, 0, 0, 0x01, 0, 0, // three LD BC,0 take 30 T
      0xdb, 0xf8, // A8 is still high, sample at T15 of the next frame
    ]);
    m.cpu.a = 1;
    m.cpu.tStates = 119765;
    m.cpu.step();
    expect(m.cpu.a).toBe(243);
    for (let i = 0; i < 3; i++) m.cpu.step();
    expect(m.cpu.tStates).toBe(119806);
    m.cpu.step();
    expect(m.cpu.tStates).toBe(119824);
    expect(m.cpu.a).toBe(255);
    m.destroy();
  });

  it.each([3, 4])('distinguishes LPEN output from ATTR fetches in Mode %i at every I/O slot', mode => {
    const m = board([0xed, 0x78]); // IN A,(C) from ROM
    writePort(m, 0xfc, mode === 3 ? 0x41 : 0x61, 0);
    writePort(m, 0xfe, 1, 0);
    for (const y of [0, 127, 128, 191]) {
      const bank = m.memory.ram[y < 128 ? 0 : 1];
      for (let group = 0; group < 32; group++) {
        bank.set([0x11, group & 1 ? 0x11 : 0x44, y ^ group, 0x88], (y % 128) * 128 + group * 4);
      }
    }
    // Probe each port independently at the same slot. Only LPEN advances
    // the display, so the second probe does not rewind the beam.
    function sample(port: number, t: number) {
      m.cpu.pc = 0;
      m.cpu.bc = port;
      m.cpu.tStates = t - 11;
      m.cpu.step();
      return m.cpu.a;
    }
    for (const y of [-1, 0, 127, 128, 191, 192]) {
      for (let phase = 7; phase < 384; phase += 8) {
        const t = (68 + y) * 384 + phase;
        const group = (phase - 135) / 8;
        const active = y >= 0 && y < 192 && group >= 0;
        // At T135 the output is at dot 6 (second byte). With $44,
        // Mode 3 shows index 1, Mode 4 shows 4. ATTR reads byte three.
        const penBit = mode === 3 ? 1 - (group & 1) : group & 1;
        const pen = sample(0xfef8, t);
        const attr = sample(0xffff, t);
        expect([pen & 1, attr], 'row ' + y + ' T' + phase)
          .toEqual(active ? [penBit, y ^ group] : [1, 255]);
      }
    }
    m.destroy();
  });

  it('samples the displayed CLUT address on LPEN, independent of the RGB value', () => {
    const m = board([0xdb, 0xf8, 0xdb, 0xf8]); // IN A,(F8) twice
    // Every pair in group 0 is index 1, group 2 is index 0. Both are black.
    m.memory.ram[0].fill(0x55, 0, 4);
    m.cpu.tStates = 26236;
    m.cpu.a = 0;
    m.cpu.step();
    const first = m.cpu.a & 1;
    m.cpu.a = 0;
    m.cpu.step();
    expect([first, m.cpu.a & 1]).toEqual([1, 0]);
  });

  it('reads the fetched Mode 3 group after a RAM overwrite, then the border', () => {
    const m = board();
    m.memory.ram[0].fill(0x55, 0, 4);
    m.asic.flush(26243);
    m.memory.ram[0].fill(0);
    expect(readPort(m, 0xf8, 26247) & 1).toBe(1);
    writePort(m, 0xfe, 1, 26256);
    expect(readPort(m, 0xf8, 26263) & 1).toBe(0);
    expect(readPort(m, 0xf8, 26503) & 1).toBe(1);
  });

  it('keeps the last four T of row 191 in the LPEN picture window', () => {
    const m = board();
    m.memory.ram[1].fill(0x55, 0x1ffc, 0x2000);
    expect(readPort(m, 0xf8, 99843) & 1).toBe(1);
    expect(readPort(m, 0xf8, 99844) & 1).toBe(0);
  });

  it('holds both coordinates during SOFF without stopping LINE interrupts', () => {
    const m = board();
    writePort(m, 0xf9, 1, 0);
    writePort(m, 0xfe, 0x80, 26256);
    // T144 on picture row 0, 16 T after the first fetch.
    expect(readPort(m, 0xf8, 26263) & 0xfc).toBe(16);
    expect(readPort(m, 0xf9, 26496) & 1).toBe(0);
    writePort(m, 0xfe, 0x83, 26528); // still off
    expect(readPort(m, 0xf8, 26599) & 0xfc).toBe(16);
    expect(readPort(m, 0x1f8, 26599)).toBe(0);
    writePort(m, 0xfe, 0, 26600);
    expect(readPort(m, 0x1f8, 26607)).toBe(1);
  });

  it('freezes only when D7 is effective, including entry and exit through VMPR', () => {
    const m = board();
    writePort(m, 0xfc, 0x20, 0); // Mode 2
    writePort(m, 0xfe, 0x80, 26240);
    expect(readPort(m, 0x1f8, 26503)).toBe(1);
    writePort(m, 0xfc, 0x60, 26512); // Mode 4
    writePort(m, 0xfc, 0x42, 26912); // still disabled
    expect(readPort(m, 0x1f8, 27271)).toBe(1);
    writePort(m, 0xfc, 0x20, 27280);
    expect(readPort(m, 0x1f8, 27287)).toBe(3);
  });

  it.each([
    { mode: 1, vmpr: 0x00, addr: 0x1802 },
    { mode: 2, vmpr: 0x20, addr: 0x2002 },
    { mode: 3, vmpr: 0x41, addr: 10 },
    { mode: 4, vmpr: 0x61, addr: 10 },
  ])('keeps the Mode $mode ATTR fetch when INI overwrites its byte', ({ vmpr, addr }) => {
    // Group 1 supplies INI at T143. Group 2 fetches at T144, then
    // INI replaces its attribute at T151. Observe the bus at that stop
    // without executing another guest instruction.
    const m = board();
    m.memory.page(0x20, 2);
    writePort(m, 0xfc, vmpr, 0);
    const stride = vmpr < 0x40 ? 1 : 4;
    m.memory.ram[0][addr - stride] = 0xaa;
    m.memory.ram[0][addr] = 0x11;
    m.memory.ram[0][addr + stride] = 0x22;
    m.memory.ram[2].set([0xed, 0xa2]); // INI
    m.cpu.pc = 0x8000;
    m.cpu.bc = 0x01ff;
    m.cpu.hl = addr;
    m.cpu.tStates = 26112 + 124;
    m.cpu.step();
    expect(m.cpu.tStates).toBe(26112 + 151);
    expect(m.memory.ram[0][addr]).toBe(0xaa);
    expect(readPort(m, 0xffff, 26112 + 151)).toBe(0x11);
    expect(readPort(m, 0x00ff, 26112 + 152)).toBe(0x22);
    m.destroy();
  });

  it('retains a fetched Mode 3 byte through a page change until the next group', () => {
    const m = board();
    m.memory.ram[1][2] = 0x44;
    m.memory.ram[2][0x3000] = 0x55;
    m.memory.ram[2][0x3001] = 0x66;
    // Row 128 starts on page 1. Change to Mode 2, page 2, between
    // fetches, as a bus probe independent of CPU I/O alignment.
    writePort(m, 0xfc, 0x22, 75396);
    expect(readPort(m, 0xff, 75399)).toBe(0x44);
    expect(readPort(m, 0xff, 75407)).toBe(0x66);
    m.destroy();
  });

  it('returns blank for a group missed during SOFF and resumes at the next fetch', () => {
    const m = board();
    m.memory.ram[0].set([0, 0, 0x44, 0, 0, 0, 0x22, 0]);
    writePort(m, 0xfe, 0x80, 26240);
    writePort(m, 0xfe, 0, 26244); // re-enable between T128 and T136
    expect(readPort(m, 0xff, 26247)).toBe(0xff);
    expect(readPort(m, 0xff, 26248)).toBe(0x22);
    m.asic.beginFrame(1);
    expect(readPort(m, 0xff, 26247)).toBe(0x44);
    m.destroy();
  });

  it('ends ATTR at the last fetch boundary while the final dots are still leaving the ASIC', () => {
    const m = board([0x77]); // LD (HL),A
    m.memory.page(0, 1);
    m.memory.ram[1][0x1ffe] = 0xaa;
    m.cpu.hl = 0x9ffe;
    m.cpu.a = 0x11;
    m.cpu.tStates = 99832;
    m.cpu.step();
    expect(m.cpu.tStates).toBe(99839);
    expect(m.memory.ram[1][0x1ffe]).toBe(0x11);
    expect(readPort(m, 0xffff, 99839)).toBe(0xaa);
    expect(readPort(m, 0xffff, 99840)).toBe(0xff);
    m.destroy();
  });

  it('reads the third packed byte at every CPU lead-in across the page boundary', () => {
    for (const residue of [0, 1, 2, 3, 4, 5, 6, 7]) {
      const m = board([0xdb, 0xff, 0xed, 0x78]); // IN A,(FF), IN A,(C)
      m.memory.ram[0].set([0x11, 0x22, 0x44, 0x88], 0x3ffc);
      m.memory.ram[1].set([0x11, 0x22, 0x77, 0x88], 0);
      // Row 127 group 31 begins at 195*384+376. IN samples after 10 T.
      m.cpu.tStates = 75256 - 10 + residue;
      m.cpu.step();
      const last = m.cpu.a;
      // Row 128 group 0 begins at 196*384+128. Register IN samples after 11 T.
      m.cpu.bc = 0x00ff;
      m.cpu.tStates = 75392 - 11 + residue;
      m.cpu.step();
      expect([last, m.cpu.a], 'lead-in ' + residue).toEqual([0x44, 0x77]);
      m.destroy();
    }
  });
});
