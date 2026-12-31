import { factoryFor } from '../machine-factories.ts';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BeamLog } from '@/debug/beam-log.ts';
import { entryForModel } from '@/machines/registry.ts';
import type { SamRamKb } from '@/machines/sam-coupe/models.ts';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import {
  attrDisk, beamDisk, blankingDisk, fetchRaceDisk, interruptDisk, linePulseDisk, modeSweepDisk, rasterDisk, registerDisk,
} from './raster-disk.ts';

// Populate the same cache as the headless host with
// pnpm exec tsx tools/machine-images.ts screen sam-coupe
const path = process.env.SAM_ROM ?? join(import.meta.dirname, '../../mcp/.cache/mgt/sam30-plc.rom');

describe.skipIf(!existsSync(path))('MGT 3.0 cold boot', () => {
  const sizes = [256, 512] as const;

  async function bootDisk(ramKb: SamRamKb, disk: Uint8Array, expectedMode = 3) {
    const m = new SamCoupeMachine('sam-coupe', null, ramKb);
    m.loadROM(new Uint8Array(readFileSync(path)));
    m.reset();
    expect((await m.services.media.mount(disk, 'diagnostic.dsk')).ok).toBe(true);
    m.runUntil(220);
    for (const key of [' ', 'F9']) {
      m.keyboard.charDown(key);
      m.runUntil(4);
      m.keyboard.charUp(key);
      m.runUntil(20);
    }
    m.runUntil(160);
    expect(m.asic.mode).toBe(expectedMode);
    return m;
  }

  function checkPicture(m: SamCoupeMachine, frame: number, rows: Uint32Array[]) {
    const dots = new Uint32Array(m.pixels.buffer);
    for (let y = 0; y < 192; y++) {
      const row = rows[Math.floor(y * rows.length / 192)];
      const start = (y + 48) * 624 + (624 - row.length) / 2;
      const mismatch = row.findIndex((colour, x) => dots[start + x] !== colour);
      expect(mismatch, 'first differing dot on frame ' + frame + ' row ' + y).toBe(-1);
    }
  }

  for (const control of [false, true]) {
    const port = control ? 'CLUT 0' : 'BORDER';
    it.each(sizes)(`sweeps ${port} pulses through the right border in Modes 3, 4 and 2 on %iK`, async ramKb => {
      const m = await bootDisk(ramKb, blankingDisk(control), 2);
      const log = m.beamLog = new BeamLog(256);
      m.portLogPorts.add(control ? 0xf8 : 0xfe);
      const strobes: number[] = [];
      const red = 0xff0000db, green = 0xff00db00, blue = 0xffdb0000, black = 0xff000000;
      const rows = Array.from({ length: 192 }, (_, y) => {
        const row = new Uint32Array(624).fill(blue);
        for (let x = 0; x < 512; x++) {
          // Mode 3 has one green dot per quartet. The other modes double it.
          row[56 + x] = x % 4 < (y < 64 ? 3 : 2) ? red : green;
        }
        if (y & 1) return row; // undisturbed reference line

        // From T160, JP (HL), N NOPs and ED 59 need N+3 RAM fetches.
        // With video active 28 fit before T384. All others take 4 T.
        // Allow 4 T for OUT and round its end up to an ASIC slot.
        const blank = !control && y < 128;
        const fetches = 3 + (y % 64) / 2;
        const slow = blank ? 0 : Math.min(28, fetches);
        const end = 160 + 8 * slow + 4 * (fetches - slow) + 4;
        const restore = Math.ceil(end / 8) * 8;
        const line = (68 + y) * 384;
        strobes.push(line + 160, line + restore);

        // Visible border starts at T104. SOFF forces black immediately,
        // then the first new fetch takes 4 T to reach the output.
        const start = 2 * (160 - 104), stop = 2 * (restore - 104);
        if (blank) row.fill(black, start, stop + 8);
        else if (control) {
          for (let x = start; x < stop; x++) if (row[x] === red) row[x] = black;
        } else {
          // Mode 2 ignores D7. Pen 0 replaces pen 10 in the border only.
          if (stop > 568) row.fill(red, 568, stop);
        }
        return row;
      });
      for (let frame = 0; frame < 2; frame++) {
        log.clear();
        m.runUntil(1);
        expect(log.dropped).toBe(0);
        expect(Array.from({ length: log.length }, (_, i) => log.get(i).t)).toEqual(strobes);
        checkPicture(m, frame, rows);
      }
      m.destroy();
    }, 15_000);
  }

  it.each(sizes)('matches the beam readout stripes on consecutive Mode 3 rows on %iK', async ramKb => {
    const m = await bootDisk(ramKb, beamDisk());
    // $11 $44 $22 $88. Only pen 0 carries the sample results.
    const pens = [0, 1, 0, 1, 1, 0, 1, 0, 0, 2, 0, 2, 2, 0, 2, 0];
    const reference = new Uint32Array(512);
    for (let x = 0; x < 512; x++) reference[x] = pens[x % 16] === 1 ? 0xff242424 : 0xff000000;
    const stripe = reference.slice();
    // On picture rows both paths write at T192, T280 and T304. Output starts at T132.
    for (let x = 120; x < 344; x++) {
      if (pens[x % 16] === 0) stripe[x] = x < 296 ? 0xff00db00 : 0xff0000db;
    }
    const rows = [reference, ...Array<Uint32Array>(191).fill(stripe)];
    for (let frame = 0; frame < 2; frame++) {
      m.runUntil(1);
      checkPicture(m, frame, rows);
      // The last pair of HPEN results crosses into the bottom border.
      expect([m.cpu.d, m.cpu.e]).toEqual([191, 192]);
    }
    m.destroy();
  }, 15_000);

  it.each(sizes)('re-enters LINE across the first Mode 3 fetch on %iK', async ramKb => {
    const m = await bootDisk(ramKb, interruptDisk());
    // After EI / NOP the second acknowledge starts at T108 or T112.
    // IM 2 pushes two bytes and reads two vector bytes. The ASIC owns
    // T128, so the final vector byte gets T132 or T140. Handler fetch
    // slots are T140/148 or T148/156, with OUT ending at T160 or T168.
    const rows = [160, 168, 160].map(strobe => {
      const start = (strobe - 132) * 2;
      const row = new Uint32Array(512);
      for (let x = 0; x < 512; x += 2) {
        row[x] = x < start || x >= start + 96 ? 0xff000000 : x < start + 48 ? 0xff0000db : 0xff00db00;
        row[x + 1] = 0xff242424;
      }
      return row;
    });
    for (let frame = 0; frame < 2; frame++) {
      m.runUntil(1);
      checkPicture(m, frame, rows);
      expect(m.cpu.sp).toBe(0xbff0);
    }
    m.destroy();
  }, 15_000);

  it.each(sizes)('samples LINE around the trailing edge on every Mode 3 row on %iK', async ramKb => {
    const m = await bootDisk(ramKb, linePulseDisk());
    // Red marks a released second sample. Green marks an active first
    // sample. The two paths straddle T128 at T119/135 and T127/151.
    const rows = [200, 216, 200].map(strobe => {
      const first = (strobe - 132) * 2;
      const row = new Uint32Array(512);
      for (let x = 0; x < 512; x += 2) {
        row[x] = x < first || x >= first + 192 ? 0xff000000 : x < first + 144 ? 0xff0000db : 0xff00db00;
        row[x + 1] = 0xff242424;
      }
      return row;
    });
    for (let frame = 0; frame < 2; frame++) {
      m.runUntil(1);
      checkPicture(m, frame, rows);
    }
    m.destroy();
  }, 15_000);

  it.each(sizes)('separates output and fetch timing at the same Mode 3 strobe on %iK', async ramKb => {
    const m = await bootDisk(ramKb, registerDisk());
    const rows = Array.from({ length: 6 }, (_, band) => {
      const row = new Uint32Array(512);
      for (let x = 0; x < 512; x++) row[x] = x & 1 ? 0xff00db00 : 0xff0000db;
      // Strobes at T256 and T320. Output starts at T132, fetch at T128.
      if (band < 2) row.fill(0xff00db00, 248, 376); // CLUT and HMPR
      else if (band < 4) row.fill(0xff00db00, 256, 384); // VMPR page and mode
      // SOFF releases the bus. The restore moves to T288 and the first
      // re-enabled fetch reaches the output at T292. Band 5 is the control.
      else if (band === 4) row.fill(0xff000000, 248, 320);
      return row;
    });
    for (let frame = 0; frame < 2; frame++) {
      m.runUntil(1);
      checkPicture(m, frame, rows);
    }
    m.destroy();
  }, 15_000);

  for (const extraNop of [false, true]) {
    const last = extraNop ? 384 : 376;
    it.each(sizes)('sweeps VMPR through T' + last + ' in three mode pairs on %iK', async ramKb => {
      const m = await bootDisk(ramKb, modeSweepDisk(extraNop));
      const black = 0xff000000, red = 0xff0000db, green = 0xff00db00, white = 0xffffffff;
      const blue = 0xffdb0000, yellow = 0xff00dbdb, cyan = 0xffdbdb00;
      // $1B gives single dots 0,1,2,3 in Mode 3 and doubled 1,B in
      // Mode 4. Mode 2 uses bitmap $AA with attribute $2C (ink 4,
      // paper 5). Mode 3 on the second page reverses the pairs ($E4).
      const patterns = [
        [black, red, green, white], [red, red, blue, blue],
        [yellow, yellow, cyan, cyan], [white, green, red, black],
      ];
      const rows = Array.from({ length: 192 }, (_, y) => {
        const band = Math.floor(y / 64);
        // Even rows switch one group later on every pair. Odd rows
        // keep the destination mode, including after a T384 write.
        const split = y & 1 ? 0 : 16 * ((y % 64) / 2 + Number(extraNop));
        return Uint32Array.from({ length: 512 }, (_, x) => patterns[x < split ? band : band + 1][x % 4]);
      });
      for (let frame = 0; frame < 2; frame++) {
        m.runUntil(1);
        checkPicture(m, frame, rows);
      }
      m.destroy();
    }, 15_000);
  }

  it.each(sizes)('copies ATTR into the Mode 3 row between fetches on %iK', async ramKb => {
    const m = await bootDisk(ramKb, attrDisk());
    // T143 samples byte 6. INI writes at T151 and LD (HL),D restores
    // at T175. Only groups 3, 4 and 5 fetch inside that interval.
    const rows = Array.from({ length: 192 }, (_, y) => {
      const row = new Uint32Array(512);
      for (let x = 0; x < 512; x++) row[x] = x & 1 ? 0xff242424 : 0xff000000;
      const colour = y & 1 ? 0xff0000db : 0xff00db00;
      row.fill(colour, 24, 28);
      const group = 2 + (y >> 5);
      if (group >= 3 && group <= 5) row.fill(colour, group * 16 + 8, group * 16 + 12);
      return row;
    });
    for (let frame = 0; frame < 2; frame++) {
      m.runUntil(1);
      checkPicture(m, frame, rows);
      const ram = m.memory.readBlock(0, 24576);
      const mismatch = ram.findIndex((value, i) => {
        const source = i & 128 ? 0xff : 0xaa;
        return value !== ((i & 127) === 6 ? source : 0x11);
      });
      expect(mismatch, 'first unrestored byte on frame ' + frame).toBe(-1);
    }
    m.destroy();
  }, 15_000);

  it.each(sizes)('preserves short Mode 3 screen writes only at fetch time on %iK', async ramKb => {
    const m = await bootDisk(ramKb, fetchRaceDisk());
    // For each band the fetch advances by 8 T, from T144 through T184.
    // White lasts from T143 to T175 and green from T151 to T183.
    const rows = Array.from({ length: 6 }, (_, band) => {
      const row = new Uint32Array(512);
      for (let x = 0; x < 512; x++) row[x] = x & 1 ? 0xff242424 : 0xff000000;
      const left = 32 + band * 16;
      if (band >= 1 && band <= 4) row.fill(0xff00db00, left, left + 4);
      if (band <= 3) row.fill(0xffffffff, left + 4, left + 8);
      return row;
    });
    for (let frame = 0; frame < 2; frame++) {
      m.runUntil(1);
      expect(m.memory.readBlock(0, 24576).every(v => v === 0x11)).toBe(true);
      checkPicture(m, frame, rows);
    }
    m.destroy();
  }, 15_000);

  it.each(sizes)('boots the Mode 3 raster disk on %iK', async ramKb => {
    const m = await bootDisk(ramKb, rasterDisk());
    // First colour strobe at T144, twelve T after picture output begins.
    // Eight 24-T stripes are followed by black. The odd dots stay grey.
    const row = new Uint32Array(512);
    for (let x = 0; x < 512; x += 2) {
      row[x] = x < 24 || x >= 408 ? 0xff000000 : (x - 24) % 96 < 48 ? 0xff0000db : 0xff00db00;
      row[x + 1] = 0xff242424;
    }
    for (let frame = 0; frame < 3; frame++) {
      m.runUntil(1);
      checkPicture(m, frame, [row]);
    }
    m.destroy();
  }, 15_000);

  for (const [ramKb, screenPage] of [[256, 14], [512, 30]] as const) {
    it(ramKb + 'K sizes RAM, scans the matrix and evaluates PRINT in BASIC', () => {
      const m = factoryFor(entryForModel('sam-coupe'))('sam-coupe', null);
      m.applySettings({ get: <T>(key: string, fallback: T) => key === 'sam-ram' ? ramKb + 'k' as T : fallback });
      m.services.roms.installSystemRom(new Uint8Array(readFileSync(path)));
      m.reset();
      m.runUntil(200);
      // The ROM allocates a two-page mode 4 screen at the top of installed RAM.
      expect(m).toBeInstanceOf(SamCoupeMachine);
      expect((m as SamCoupeMachine).asic.vmpr).toBe(0x60 | screenPage);
      const counter = m.memory.readByte(0x5c78);
      m.runUntil(5);
      expect(m.memory.readByte(0x5c78)).toBe((counter + 5) & 255);

      // Space dismisses the startup stripes. Correct a deliberate typo.
      const input = m.services.input;
      for (const key of ' PRINT 2+23\b\n') {
        const backspace = { code: 'Backspace', key: 'Backspace', shift: false, ctrl: false, alt: false };
        const pressed = key === '\b' ? input.keyDown(backspace) : input.charDown!(key);
        expect(pressed).toBe(true);
        m.runUntil(4);
        if (key === '\b') input.keyUp(backspace);
        else input.charUp!(key);
        m.runUntil(4);
      }
      m.runUntil(15);

      // Compare the visible result with the firmware's live character '4'.
      // Check each of the two output dots, independent of palette brightness.
      const glyph = m.memory.readBlock(0x5190 + ('4'.charCodeAt(0) - 32) * 8, 8);
      expect(glyph.some(Boolean)).toBe(true);
      const pixels = new Uint32Array(m.pixels.buffer);
      const paper = pixels[48 * 624 + 56];
      for (let y = 0; y < 8; y++) {
        const start = (48 + y) * 624 + 56;
        for (let x = 0; x < 16; x++) {
          expect(pixels[start + x] !== paper, `dot ${x}, row ${y}`).toBe(!!(glyph[y] & (128 >> (x >> 1))));
        }
      }
      m.destroy();
    }, 15_000);
  }
});

it('runs a synthetic ROM through both sockets and a frame interrupt', () => {
  const m = new SamCoupeMachine('sam-coupe', null, 256);
  const rom = new Uint8Array(32768);
  rom.set([
    0x31, 0x00, 0x80, // LD SP,8000
    0x3e, 0x40, 0xd3, 0xfa, // page ROM1 into D
    0xc3, 0x00, 0xc0, // JP C000
  ]);
  rom.set([0xed, 0x56, 0xfb, 0x76, 0x18, 0xfd], 0x4000); // IM 1, EI, HALT loop
  rom.set([0x21, 0x00, 0x40, 0x34, 0x06, 0x10, 0x10, 0xfe, 0xfb, 0xc9], 0x38); // increment (4000), wait past INT, EI, RET
  m.loadROM(rom);
  m.reset();
  m.runUntil(3);
  expect(m.memory.readByte(0x4000)).toBe(3);
  expect(m.cpu.tStates).toBeGreaterThanOrEqual(359424);
  expect(m.cpu.tStates).toBeLessThan(359428);
});
