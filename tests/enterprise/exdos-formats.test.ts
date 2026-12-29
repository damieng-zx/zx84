/**
 * The disk files EXDOS takes, and the card's control latch and status byte.
 *
 * EXDOS disks are PC-compatible FAT12 volumes of 512-byte sectors numbered from
 * 1. A raw dump is every sector in cylinder-major, head-minor order; its
 * geometry comes from the boot sector's BIOS parameter block (sectors per
 * track at offset 24, heads at 26, total sectors at 19). An MSX `.img` is the
 * same dump after one header byte (1 or 2 sides). Containers (HFE, SCP, CPC
 * DSK) are recognised by their signatures.
 *
 * The latch and status bits, their polarity and the ports are from Intelligent
 * Software's description of the card (PER-18, issue 10, 1985) and its circuit
 * diagram ("Enterprise 64/128 Disk Controller Module, Schematic", drawing
 * A3PER-6, issue 3, 1985). When a drive is ready, and when disk change sets and
 * clears, is from the Sony OA-D32W OEM manual (September 1983), sections
 * 4-3-2-3, 4-3-2-4, 4-3-2-7 and 4-3-2-8 and figure 4-15: ready 400 ms after
 * MOTOR ON and 1.6 s after a disk goes in. An empty drive showing track 0,
 * write protect and disk change at power-on is from the service manual
 * (November 1983), page 16. INTRQ, MOTOR ON (off after nine idle turns, 1.8 s at
 * 300 rpm), the six index pulses of a spin-up and those a command waits for are
 * from the WD1770 data sheet.
 */

import { describe, it, expect } from 'vitest';
import { blankFatImage, parseFatFloppy, serializeFatImage } from '@/media/floppy/fat-image.ts';
import { serializeDSK } from '@/media/floppy/dsk.ts';
import { encodeHFE } from '@/media/floppy/hfe.ts';
import { EnterpriseMachine } from '@/machines/enterprise/enterprise-machine.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

describe('parseFatFloppy', () => {
  it.each([
    [40, 2, 9], [80, 1, 9], [40, 1, 8], [80, 2, 18],
  ])('lays out a raw %i-track, %i-sided, %i-sector dump by its boot sector', (tracks, sides, spt) => {
    const raw = serializeFatImage(blankFatImage(tracks, sides, spt));
    const img = parseFatFloppy(raw)!;
    expect([img.numTracks, img.numSides, img.tracks[0][0]!.sectors.length]).toEqual([tracks, sides, spt]);
    expect(img.tracks[tracks - 1][sides - 1]!.sectors.map(s => s.r)).toEqual(Array.from({ length: spt }, (_, i) => i + 1));
  });

  it('drops the header byte of an MSX .img', () => {
    const raw = serializeFatImage(blankFatImage(80, 2, 9));
    const withHeader = new Uint8Array(raw.length + 1);
    withHeader[0] = 2;
    withHeader.set(raw, 1);
    const img = parseFatFloppy(withHeader)!;
    expect(img.numTracks).toBe(80);
    expect(img.tracks[0][0]!.sectors[0].data).toEqual(raw.subarray(0, 512));
  });

  it('reads a CPC-style DSK and an HFE by their signatures', () => {
    const blank = blankFatImage(80, 2, 9);
    for (const data of [serializeDSK(blank), encodeHFE(blank)]) {
      const img = parseFatFloppy(data)!;
      expect(img.numTracks).toBe(80);
      expect(img.numSides).toBe(2);
      expect(img.tracks[0][0]!.sectors[0].data).toEqual(blank.tracks[0][0]!.sectors[0].data);
    }
  });

  it('returns null for something that is no disk', () => {
    expect(parseFatFloppy(new Uint8Array(1000))).toBeNull();
  });
});

describe('EXDOS card latch and status', () => {
  const SEL_A = 0x01, SEL_B = 0x02, SEL_C = 0x04, SEL_D = 0x08;
  const SIDE_1 = 0x10, SINGLE = 0x20, CHANGE_RESET = 0x40, IN_USE = 0x80;
  const NOT_READY = 0x01, INTRQ = 0x02, NOT_CHANGED = 0x40, DRQ = 0x80;
  /** Bits 2-5 have nothing behind them, so they are left out of comparisons. */
  const DRIVEN = 0xC3;
  const RESTORE = 0x08, READ_SECTOR = 0x88, WRITE_SECTOR = 0xA8, FORCE_INTERRUPT = 0xD0;

  function fitted(drives = 4): EnterpriseMachine {
    const m = new EnterpriseMachine('ep128', null);
    const values: Record<string, unknown> = { 'enterprise-exdos': true, 'drive-count:enterprise': drives };
    m.prepare({ get: <T>(key: string, fallback: T): T => (key in values ? values[key] as T : fallback) });
    return m;
  }
  const out = (m: EnterpriseMachine, port: number, v: number): void => m.cpu.portOutHandler!(port, v);
  const inp = (m: EnterpriseMachine, port: number): number => m.cpu.portInHandler!(port);
  const status = (m: EnterpriseMachine): number => inp(m, 0x18) & DRIVEN;
  /** Time passing on the 4 MHz CPU clock, in 50 Hz frames. */
  const run = (m: EnterpriseMachine, ms: number): void => {
    for (let t = 0; t < ms; t += 20) { m.cpu.tStates += 80000; m.exdos!.tickFrame(); }
  };
  const insertNow = (m: EnterpriseMachine, id: string): void => m.services.disks.insert(id, blankFatImage(80, 2, 9), `${id}.img`);
  /** A disk that has been in long enough to be used. */
  const insert = (m: EnterpriseMachine, id: string): void => { insertNow(m, id); run(m, 2000); };
  /** Start the motor (RESTORE with the h bit, as EXDOS does) and let it get up to speed. */
  const spin = (m: EnterpriseMachine): void => { out(m, 0x10, RESTORE); run(m, 500); };

  it('selects drives 0-3 with latch bits 0-3', () => {
    const m = fitted();
    [SEL_A, SEL_B, SEL_C, SEL_D].forEach((bit, unit) => {
      out(m, 0x18, bit);
      expect(m.exdos!.fdc.currentDrive).toBe(unit);
    });
  });

  it('works on the lowest drive when several are selected', () => {
    const m = fitted();
    out(m, 0x18, SEL_D | SEL_B);
    expect(m.exdos!.fdc.currentDrive).toBe(1);
  });

  it('takes the side from bit 4 and single density from bit 5, with or without a drive selected', () => {
    const m = fitted();
    const fdc = m.exdos!.fdc;
    for (const drive of [SEL_A, 0]) {
      out(m, 0x18, drive | SIDE_1);
      expect([fdc.side, fdc.singleDensity]).toEqual([1, false]);
      out(m, 0x18, drive | SINGLE);
      expect([fdc.side, fdc.singleDensity]).toEqual([0, true]);
      out(m, 0x18, drive | CHANGE_RESET | IN_USE);
      expect([fdc.side, fdc.singleDensity]).toEqual([0, false]);
    }
  });

  it('answers at 0x18-0x1F, and the WD1770 at 0x10-0x17', () => {
    const m = fitted();
    for (let port = 0x18; port <= 0x1F; port++) {
      out(m, 0x18, 0);
      out(m, port, SEL_C | SIDE_1);
      expect(m.exdos!.control).toBe(SEL_C | SIDE_1);
      expect(inp(m, port) & NOT_CHANGED).toBe(0);     // C: is empty
    }
    // Track and sector registers written at one copy, read at the other.
    out(m, 0x15, 0x27); out(m, 0x12, 0x09);
    expect([inp(m, 0x11), inp(m, 0x16)]).toEqual([0x27, 0x09]);
    expect(m.exdos!.control).toBe(SEL_C | SIDE_1);
  });

  it('is cleared by the machine reset, which does not move the heads', () => {
    const m = fitted();
    insert(m, 'b');
    out(m, 0x18, SEL_B | SIDE_1 | SINGLE);
    out(m, 0x13, 12); out(m, 0x10, 0x18);             // SEEK 12
    m.reset();
    const fdc = m.exdos!.fdc;
    expect([m.exdos!.control, fdc.side, fdc.singleDensity]).toEqual([0, 0, false]);
    expect(fdc.getUnitTrack(1)).toBe(12);
    expect(status(m)).toBe(NOT_READY | NOT_CHANGED);
  });

  it('reads both drive lines high with no drive selected and with none fitted on the line', () => {
    const m = fitted(2);
    insert(m, 'a');
    out(m, 0x18, 0);
    expect(status(m)).toBe(NOT_READY | NOT_CHANGED);
    out(m, 0x18, SEL_C);
    expect(status(m)).toBe(NOT_READY | NOT_CHANGED);
    out(m, 0x18, SEL_D | CHANGE_RESET);
    expect(status(m)).toBe(NOT_READY | NOT_CHANGED);
  });

  it('has an empty drive not ready, and its disk change held low through a reset', () => {
    const m = fitted();
    out(m, 0x18, SEL_A);
    out(m, 0x10, RESTORE); inp(m, 0x10);
    expect(status(m)).toBe(NOT_READY);
    out(m, 0x18, SEL_A | CHANGE_RESET); out(m, 0x18, SEL_A);
    expect(status(m)).toBe(NOT_READY);
  });

  it('powers on with an empty drive at track 0, write-protected and changed', () => {
    const m = fitted();
    out(m, 0x18, SEL_A);
    expect(status(m)).toBe(NOT_READY);                // disk change is low: changed
    out(m, 0x10, RESTORE);
    expect(inp(m, 0x10) & 0x44).toBe(0x44);           // WRITE PROTECT, TRACK 0
    insertNow(m, 'a');
    out(m, 0x10, RESTORE);
    expect(inp(m, 0x10) & 0x44).toBe(0x04);
    out(m, 0x18, 0);                                  // no drive drives the lines
    out(m, 0x10, RESTORE);
    expect(inp(m, 0x10) & 0x44).toBe(0);
  });

  it('refuses a write to an empty drive as write-protected', () => {
    const m = fitted();
    out(m, 0x18, SEL_A);
    out(m, 0x12, 1); out(m, 0x10, WRITE_SECTOR);
    expect(status(m) & (INTRQ | DRQ)).toBe(INTRQ);
    expect(inp(m, 0x10) & 0x41).toBe(0x40);           // WRITE PROTECT, not busy
  });

  it('is ready 400 ms after the motor starts', () => {
    const m = fitted();
    insert(m, 'a');
    out(m, 0x18, SEL_A);
    run(m, 1000);
    expect(status(m) & NOT_READY).toBe(NOT_READY);    // the motor is off
    out(m, 0x10, RESTORE);
    expect(status(m) & NOT_READY).toBe(NOT_READY);
    run(m, 380);
    m.cpu.tStates += 19.9 * 4000;                     // 399.9 ms, between two frames
    expect(status(m) & NOT_READY).toBe(NOT_READY);
    m.cpu.tStates += 0.1 * 4000;
    expect(status(m) & NOT_READY).toBe(0);
  });

  it('is ready 1.6 s after a disk goes in with the motor turning', () => {
    const m = fitted();
    out(m, 0x18, SEL_A);
    out(m, 0x12, 1); out(m, 0x10, READ_SECTOR);       // busy, so the motor stays on
    run(m, 5000);
    insertNow(m, 'a');
    run(m, 1580);
    expect(status(m) & NOT_READY).toBe(NOT_READY);
    run(m, 60);
    expect(status(m) & NOT_READY).toBe(0);
  });

  it('is ready only on the selected drive', () => {
    const m = fitted();
    insert(m, 'a');
    out(m, 0x18, SEL_A);
    spin(m);
    expect(status(m) & NOT_READY).toBe(0);
    out(m, 0x18, SEL_B);                              // B: is empty
    expect(status(m) & NOT_READY).toBe(NOT_READY);
    out(m, 0x18, SEL_A | SEL_B);                      // open collector: either pulls it low
    expect(status(m) & NOT_READY).toBe(0);
  });

  it('holds disk change low from an insert until a reset, and again from the eject', () => {
    const m = fitted();
    insert(m, 'a'); insert(m, 'b');
    out(m, 0x18, SEL_A);
    expect(status(m) & NOT_CHANGED).toBe(0);
    expect(status(m) & NOT_CHANGED).toBe(0);          // reading it is no acknowledge
    out(m, 0x18, SEL_A | CHANGE_RESET); out(m, 0x18, SEL_A);
    expect(status(m) & NOT_CHANGED).toBe(NOT_CHANGED);
    out(m, 0x18, SEL_B);                              // only the selected drive was reset
    expect(status(m) & NOT_CHANGED).toBe(0);
    out(m, 0x18, SEL_A);
    m.services.disks.eject('a');
    expect(status(m) & NOT_CHANGED).toBe(0);
    out(m, 0x18, SEL_A | CHANGE_RESET); out(m, 0x18, SEL_A);
    insert(m, 'a');
    expect(status(m) & NOT_CHANGED).toBe(0);
  });

  it('raises INTRQ at the end of a command, until the WD1770 status is read or a command written', () => {
    const m = fitted();
    insert(m, 'a');
    out(m, 0x18, SEL_A);
    spin(m);
    expect(status(m) & INTRQ).toBe(INTRQ);
    expect(status(m) & INTRQ).toBe(INTRQ);            // the card's status is no acknowledge
    inp(m, 0x10);
    expect(status(m) & INTRQ).toBe(0);
    out(m, 0x10, RESTORE);
    out(m, 0x12, 1); out(m, 0x10, READ_SECTOR);
    expect(status(m) & (INTRQ | DRQ)).toBe(DRQ);
    for (let i = 0; i < 512; i++) inp(m, 0x17);       // the copy EXDOS reads from
    expect(status(m) & (INTRQ | DRQ)).toBe(INTRQ);
  });

  it('stays busy without INTRQ on a read from an empty drive, until a Force Interrupt', () => {
    const m = fitted(2);
    for (const select of [SEL_A, SEL_C, 0]) {         // empty, not fitted, none selected
      out(m, 0x18, select);
      out(m, 0x10, READ_SECTOR);
      expect(inp(m, 0x10)).toBe(0x81);                // MOTOR ON, BUSY
      out(m, 0x10, RESTORE);                          // ignored while busy
      expect(inp(m, 0x10)).toBe(0x81);
      expect(status(m) & (INTRQ | DRQ)).toBe(0);
      out(m, 0x10, FORCE_INTERRUPT);
      expect(inp(m, 0x10) & 0x01).toBe(0);
      expect(status(m) & INTRQ).toBe(0);
    }
  });

  it('goes on with the read when a disk goes in', () => {
    const m = fitted();
    out(m, 0x18, SEL_A);
    out(m, 0x12, 1); out(m, 0x10, READ_SECTOR);
    insertNow(m, 'a');
    expect(status(m) & DRQ).toBe(0);                  // not up to speed yet
    run(m, 1700);
    expect(status(m) & DRQ).toBe(DRQ);
    expect(inp(m, 0x13)).toBe(0xEB);                  // a FAT boot sector's jump
  });

  it('writes to no disk with no drive selected', () => {
    const m = fitted();
    insert(m, 'a');
    out(m, 0x18, SEL_A); out(m, 0x18, 0);
    out(m, 0x12, 1); out(m, 0x10, WRITE_SECTOR);
    for (let i = 0; i < 512; i++) out(m, 0x13, 0x55);
    const boot = m.services.disks.image('a')!.tracks[0][0]!.sectors.find(s => s.r === 1)!;
    expect(boot.data[0]).toBe(0xEB);
    expect(m.exdos!.fdc.isDirty(0)).toBe(false);
  });

  it('steps no head with no drive selected', () => {
    const m = fitted();
    out(m, 0x18, SEL_B);
    out(m, 0x13, 12); out(m, 0x10, 0x18);             // SEEK 12
    out(m, 0x18, 0);
    out(m, 0x10, 0x58);                               // STEP IN, updating the track register
    expect(inp(m, 0x10) & 0x04).toBe(0);              // nothing drives TRACK 0
    expect([inp(m, 0x11), m.exdos!.fdc.getUnitTrack(1)]).toEqual([13, 12]);
    out(m, 0x10, RESTORE);
    expect(m.exdos!.fdc.getUnitTrack(1)).toBe(12);
  });

  it('counts six turns before a command that starts the motor without the h bit', () => {
    const m = fitted();
    insert(m, 'a');
    out(m, 0x18, SEL_A);
    out(m, 0x10, 0x00);                               // RESTORE, h clear
    run(m, 1200);
    expect(inp(m, 0x10) & 0x81).toBe(0x81);           // MOTOR ON, BUSY
    run(m, 500);
    expect(inp(m, 0x10) & 0x81).toBe(0x80);
    out(m, 0x10, 0x00);                               // the motor is on: at once
    expect(inp(m, 0x10) & 0x81).toBe(0x80);
  });

  it('never spins up with no disk in the drive', () => {
    const m = fitted();
    out(m, 0x18, SEL_A);
    out(m, 0x10, 0x00);
    run(m, 10000);
    expect(inp(m, 0x10) & 0x81).toBe(0x81);
    expect(status(m) & INTRQ).toBe(0);
  });

  it('shows the motor stopping in the WD1770 status, 1.8 s after the last command', () => {
    const m = fitted();
    insert(m, 'a');
    out(m, 0x18, SEL_A);
    out(m, 0x10, RESTORE);
    run(m, 1780);
    expect(inp(m, 0x10) & 0x80).toBe(0x80);
    run(m, 40);
    expect(inp(m, 0x10) & 0x80).toBe(0);
  });

  it('peeks the same byte the CPU reads and disturbs nothing', () => {
    const m = fitted();
    insert(m, 'a');
    const card = m.exdos!;
    const check = (): void => {
      const before = card.fdc.debugState();
      const peeked = [card.peekStatus(), card.peekStatus()];
      expect(card.fdc.debugState()).toEqual(before);
      expect(inp(m, 0x18)).toBe(peeked[0]);
      expect(peeked[1]).toBe(peeked[0]);
    };
    check();
    out(m, 0x18, SEL_A); check();
    out(m, 0x10, RESTORE); check();
    run(m, 500); check();
    out(m, 0x12, 1); out(m, 0x10, READ_SECTOR); check();
    inp(m, 0x13); check();
    // A search for a track in the other density counts looks at the lines.
    m.services.disks.image('a')!.tracks[0][0]!.encoding = 'fm';
    out(m, 0x10, FORCE_INTERRUPT); out(m, 0x10, READ_SECTOR);
    for (let i = 0; i < 20; i++) card.peekStatus();
    expect(card.fdc.debugState().status & 0x01).toBe(0x01);
  });

  it('saves the latch, the disk changes and a command waiting for a disk', () => {
    const src = fitted(), dst = fitted();
    insert(src, 'a'); insert(src, 'b'); insert(dst, 'a'); insert(dst, 'b');
    out(src, 0x18, SEL_B | CHANGE_RESET);
    out(src, 0x18, SEL_C | SEL_B | SIDE_1 | IN_USE);
    out(src, 0x18, SEL_C | SIDE_1 | IN_USE);
    out(src, 0x10, READ_SECTOR);
    run(src, 300);
    const w = new StateWriter();
    src.exdos!.saveState(w);
    dst.exdos!.loadState(new StateReader(w.finish()));
    expect(dst.exdos!.control).toBe(SEL_C | SIDE_1 | IN_USE);
    expect(inp(dst, 0x10)).toBe(0x81);
    out(dst, 0x10, FORCE_INTERRUPT);
    const changes = [SEL_A, SEL_B].map(d => { out(dst, 0x18, d); return status(dst) & NOT_CHANGED; });
    expect(changes).toEqual([0, NOT_CHANGED]);
    // B: is selected, and the motor had been on for 300 of its 400 ms.
    expect(status(dst) & NOT_READY).toBe(NOT_READY);
    run(dst, 140);
    expect(status(dst) & NOT_READY).toBe(0);
  });

  it('loads a state that ends at "a drive is selected"', () => {
    for (const selected of [true, false]) {
      const m = fitted();
      insert(m, 'a'); insert(m, 'b');
      out(m, 0x18, SEL_B | SIDE_1 | SINGLE);
      const w = new StateWriter();
      m.exdos!.fdc.saveState(w);
      for (const changed of [true, false, false, false]) w.bool(changed);
      w.bool(selected);
      out(m, 0x18, 0);
      m.exdos!.loadState(new StateReader(w.finish()));
      expect(m.exdos!.control).toBe((selected ? SEL_B : 0) | SIDE_1 | SINGLE);
      expect(status(m)).toBe(NOT_READY | NOT_CHANGED);
      out(m, 0x18, SEL_A);
      expect(status(m)).toBe(NOT_READY);
    }
  });

  it('names the latch and the status bits in the chip dump', () => {
    const m = fitted();
    insert(m, 'a');
    const dump = (): string => m.chips().find(c => c.name === 'fdc')!.dump();
    expect(dump()).toContain('no drive selected, side 0, double density');
    out(m, 0x18, SEL_A | SIDE_1 | SINGLE);
    spin(m);
    expect(dump()).toContain('A: selected, side 1, single density');
    expect(dump()).toContain('drive ready, INTRQ set, disk changed, DRQ clear');
    out(m, 0x18, SEL_B); out(m, 0x10, READ_SECTOR);
    expect(dump()).toContain('busy with command 0x88');
    expect(dump()).toContain('drive not ready, INTRQ clear, disk changed, DRQ clear');
  });
});

describe('Enterprise disk save', () => {
  function machineWithDisk(): EnterpriseMachine {
    const m = new EnterpriseMachine('ep128', null);
    const view = { get: <T>(key: string, fallback: T): T => (key === 'enterprise-exdos' ? true as unknown as T : fallback) };
    m.prepare(view);
    return m;
  }

  it('saves a plain FAT layout as .img and an HFE-sourced disk as .hfe', () => {
    const m = machineWithDisk();
    m.services.disks.insert('a', blankFatImage(80, 2, 9), 'plain.img');
    expect(m.services.disks.save('a')!.name).toBe('plain.img');
    m.services.disks.insert('b', parseFatFloppy(encodeHFE(blankFatImage(80, 2, 9)))!, 'bits.hfe');
    const saved = m.services.disks.save('b')!;
    expect(saved.name).toBe('bits.hfe');
    expect(String.fromCharCode(...saved.data.subarray(0, 8))).toBe('HXCPICFE');
    m.destroy();
  });

  it('saves a disk a raw dump cannot hold (a deleted-data sector) as .hfe', () => {
    const m = machineWithDisk();
    const img = blankFatImage(80, 2, 9);
    img.tracks[3][1]!.sectors[2].st2 = 0x40;
    m.services.disks.insert('a', img, 'odd.dsk');
    const saved = m.services.disks.save('a')!;
    expect(saved.name).toBe('odd.hfe');
    expect(parseFatFloppy(saved.data)!.tracks[3][1]!.sectors[2].st2).toBe(0x40);
    m.destroy();
  });
});
