import { afterEach, describe, expect, it } from 'vitest';
import { DragonMachine } from '@/machines/dragon/dragon-machine.ts';
import { Dragon64Machine } from '@/machines/dragon/dragon64-machine.ts';
import { decodeDragonPak } from '@/machines/dragon/snapshots/pak.ts';
import { restoreDragonLeaders } from '@/media/tape/dragon-cas.ts';
import { dragonPClear } from '@/machines/dragon/tape-loader.ts';
import { cocoCasRun, splitCocoCas } from '@/media/tape/coco-cas.ts';

// Synthetic PC-Dragon records. Register order checked against a stacked
// MC6809 IRQ in the collection: CC,A,B,DP,X,Y,U,PC on the 6809 stack,
// while the DOS file uses little-endian words and stores B before A.
function record() {
  const bytes = new Uint8Array(4 + 0x1800 + 65);
  bytes.set([0, 0x18, 0, 0]);
  bytes.set([0xB7, 0x11, 0x00, 0x20, 0xFE], 4 + 0x1000); // STA $1100 / BRA *
  bytes.set([
    0, 0x10, 0x34, 0x12, 0x78, 0x56, 0xBC, 0x9A, 0xFE, 0x7F,
    0, 0x25, 0x1D, 0x05, 0, 0, 0, 0, 0, 0, 0, 0x32, 0x93,
    0xD4, 0xDE, 0x7F, 0xB5, 0xFC, 0, 6, 0, 0x1E,
  ], bytes.length - 32);
  return bytes;
}

function compressed() {
  const bytes = new Uint8Array(11 + 11 + 457);
  // 3 zeroes, 2 ones, 4 copies of $42, a literal $92 and a literal $38.
  bytes.set([11, 0, 0xF5, 0xFF, 0, 0, 0x14, 0, 0x92, 0x93, 0x94,
    0x92, 2, 0x93, 1, 0x94, 3, 0x42, 0x94, 0, 0x92, 0x38]);
  bytes.set(record().subarray(-32), 22 + 33);
  return bytes;
}

let m: DragonMachine;
afterEach(() => m?.destroy());

describe('PC-Dragon snapshots', () => {
  it.each([DragonMachine, Dragon64Machine])('resumes the saved instruction on %s', async Machine => {
    m = new Machine();
    m.memory.ram.fill(0xAA);
    m.memory.writeByte(0xFFDF, 0);
    const result = await m.services.media.mount(record(), 'demo.PAK');
    expect(result).toMatchObject({ ok: true, target: 'snapshot' });
    expect(m.cpu).toMatchObject({
      pc: 0x1000, x: 0x1234, y: 0x5678, u: 0x9ABC, s: 0x7FFE, a: 5, b: 29, dp: 37, cc: 0x93,
    });
    expect(m.sam.ty).toBe(false);
    expect(m.memory.ram[0x1800]).toBe(0);
    m.tick();
    expect(m.memory.ram[0x1100]).toBe(5);
  });

  it('recreates the 6144-byte display and the keyboard column mask', async () => {
    m = new DragonMachine();
    await m.services.snapshots.apply(record(), 'screen.pak');
    expect(m.sam.displayBase).toBe(0x600);
    expect(m.sam.linesPerRow).toBe(1);
    expect(m.vdg.graphics).toBe(true);
    expect(m.pia0.orb).toBe(0x7F);
    expect(m.pia0.crb & 63).toBe(0x35);
  });

  it('decodes all three run markers, including a quoted marker in a sliced image', () => {
    const bytes = compressed();
    const box = new Uint8Array(bytes.length + 9);
    box.set(bytes, 9);
    expect([...decodeDragonPak(box.subarray(9)).ram.slice(0, 11)])
      .toEqual([0, 0, 0, 255, 255, 66, 66, 66, 66, 146, 56]);
  });

  it('rejects a run past the declared RAM length before touching the live machine', async () => {
    m = new Dragon64Machine();
    m.memory.ram[5] = 0x55;
    m.cpu.pc = 0x4567;
    const bytes = compressed();
    bytes[12] = 11;
    expect((await m.services.snapshots.apply(bytes, 'overflow.pak')).ok).toBe(false);
    expect(m.memory.ram[5]).toBe(0x55);
    expect(m.cpu.pc).toBe(0x4567);
  });

  it('rejects a missing screen bound instead of treating the file as a cartridge', async () => {
    m = new DragonMachine();
    const result = await m.services.media.mount(record().subarray(0, -1), 'short.pak');
    expect(result.ok).toBe(false);
    expect(m.cartridgeName).toBe('');
  });

  it('exports only the native state format', async () => {
    m = new DragonMachine();
    expect(m.services.snapshots.formats().filter(f => f.canSave).map(f => f.ext)).toEqual(['.dragonstate']);
    await expect(m.services.snapshots.save('.pak')).rejects.toThrow(/Unsupported/);
  });
});

describe('PC-Dragon cartridge headers', () => {
  it('maps the first instruction at $C000 and mirrors the payload as an 8 KiB chip', async () => {
    m = new Dragon64Machine();
    const bytes = new Uint8Array(16 + 8192);
    bytes.set([0xA1, 65, 66, 67, 32, 32, 32, 32, 32, 2, 0, 0, 0xC0, 0, 0xC0, 0, 0x20, 0xFE]);
    await m.services.media.mount(bytes, 'test.DGN');
    expect(m.memory.readByte(0xC000)).toBe(0x20);
    expect(m.memory.readByte(0xE001)).toBe(0xFE);
  });

  it('requires the controller for a disk ROM and restores the original on removal', async () => {
    m = new Dragon64Machine();
    m.loadDiskRom(new Uint8Array(8192).fill(0xAA));
    const bytes = new Uint8Array(8208);
    bytes.set([0xA1, 65, 66, 67, 32, 32, 32, 32, 32, 2, 0, 0, 0xC0, 0, 0xC0, 0, 0x44, 0x4B, 0x20, 0x26]);
    expect((await m.services.media.mount(bytes, 'dos.dgn')).ok).toBe(false);
    m.setFdcFitted(true);
    await m.services.media.mount(bytes, 'dos.dgn');
    expect(m.memory.readByte(0xC001)).toBe(0x4B);
    const snapshot = await m.services.snapshots.save('.dragonstate');
    m.setFdcFitted(false);
    m.setFdcFitted(true);
    expect(m.memory.readByte(0xC001)).toBe(0xAA);
    expect((await m.services.snapshots.apply(snapshot, 'other.dgn.dragonstate')).ok).toBe(false);
  });

  it('preserves a raw DGN even when its first opcode is $A1', () => {
    m = new DragonMachine();
    const image = new Uint8Array(8192);
    image[0] = 0xA1;
    m.insertCartridge(image, 'raw.dgn');
    expect(m.memory.readByte(0xC000)).toBe(0xA1);
  });
});

describe('compact Dragon cassettes', () => {
  // Type + length + payload mod 256. One-byte payload $41 has checksum $43.
  const name = [60, 0, 15, 65, 32, 32, 32, 32, 32, 32, 32, 0, 0, 0, 0, 0, 0, 0, 48];
  const block = [60, 1, 1, 65, 67];
  const end = [60, 255, 0, 255];
  it('restores both leader tones on the second file without padding continuous blocks', () => {
    const data = Uint8Array.of(...name, ...block, ...block, ...end, 85, ...name, ...block, ...end);
    const restored = restoreDragonLeaders(data);
    expect(splitCocoCas(restored).map(b => b.sync)).toEqual([128, 276, 281, 286, 419, 567, 572]);
    expect(restoreDragonLeaders(restored)).toBe(restored);
  });
  it('inserts motor leaders between data blocks and before EOF for a gapped recording', () => {
    const gapped = [...name];
    gapped[13] = 255;
    gapped[18] = 47;
    const data = Uint8Array.of(...gapped, ...block, ...block, ...end);
    expect(splitCocoCas(restoreDragonLeaders(data)).map(b => b.sync)).toEqual([128, 276, 410, 544]);
  });
  it('keeps the loader bytes in an extended name block and restores its missing leaders', () => {
    // Length 16 with a final $FF. +1 in length cancels -1 in data.
    const long = [60, 0, 16, ...name.slice(3, -1), 255, 48];
    const image = restoreDragonLeaders(Uint8Array.of(...long, ...block, ...end));
    expect([...image.slice(128, 148)]).toEqual(long);
    expect(image[277]).toBe(60);
  });

  it('allows two ROM motor starts before a headerless stage', () => {
    const image = Uint8Array.of(...name, ...block, ...end, 85, ...block, ...block, ...end);
    const bytes = restoreDragonLeaders(image);
    // The EOF finishes at 285. One trailer and two 128-byte leaders.
    expect(splitCocoCas(bytes).map(b => b.sync)).toEqual([128, 276, 281, 542, 547, 552]);
    expect(restoreDragonLeaders(bytes)).toBe(bytes);
  });

  it.each([0x87, 0x2A])('leaves copy time between custom type %i blocks', type => {
    const chunk = [60, type, 128, ...new Uint8Array(128), (type + 128) & 255];
    const image = Uint8Array.of(...name, ...block, ...end, ...chunk, ...chunk);
    const bytes = restoreDragonLeaders(image);
    expect([...bytes.slice(542)]).toEqual([...chunk, 85, 85, 85, 85, ...chunk]);
  });

  it('leaves an invalid custom block and all following bytes intact', () => {
    const bad = [60, 135, 128, ...new Uint8Array(128), 8]; // correct checksum is 7
    const image = Uint8Array.of(...name, ...block, ...end, ...bad, ...block);
    expect([...restoreDragonLeaders(image).slice(285)]).toEqual([...bad, ...block]);
  });

  it('preserves the zero checksum marker only recognised after an extended name', () => {
    const long = [60, 0, 16, ...name.slice(3, -1), 255, 48];
    const marker = [60, 255, 0, 0];
    const image = Uint8Array.of(...long, ...block, ...marker, ...block);
    const bytes = restoreDragonLeaders(image);
    expect([...bytes.slice(282, 286)]).toEqual(marker);
    expect(bytes[543]).toBe(60);
    const damaged = Uint8Array.of(...name, ...block, ...marker, ...block);
    expect([...restoreDragonLeaders(damaged).slice(281)]).toEqual([...marker, ...block]);
  });

  it('keeps a false name in a custom payload in the same uninterrupted recording', async () => {
    m = new DragonMachine();
    const bad = [...name];
    bad[18] = 0;
    const image = Uint8Array.of(...name, ...block, ...end, 85, 85, ...bad, 85, 85, ...block);
    await m.services.media.mount(image, 'custom.cas');
    const runs = m.cassette.deck.blocks.map(cocoCasRun).filter(run => run !== undefined);
    expect(runs).toHaveLength(2);
    expect([...runs[1].image.slice(runs[1].to - 26, runs[1].to)]).toEqual([...bad, 85, 85, ...block]);
  });

  it('allows BASIC to initialise before opening a gapped data file', () => {
    const dataName = [...name];
    dataName.splice(11, 3, 1, 255, 255);
    dataName[18] = 47;
    const bytes = Uint8Array.of(...name, ...block, ...end, ...dataName, ...block, ...end);
    const image = restoreDragonLeaders(bytes);
    // The first file ends at 285. 1024 alternating bytes last 5.12 s.
    expect(image.indexOf(60, 285)).toBe(1309);
    expect(restoreDragonLeaders(image)).toBe(image);
  });

  it('supplies a clean trailer at later dirty name boundaries', () => {
    const file = [...name, 0xD5, 0x54, ...new Uint8Array(128).fill(85), ...block, ...end];
    const image = restoreDragonLeaders(Uint8Array.of(85, 85, ...file, ...new Uint8Array(130).fill(85), ...file));
    const headers = splitCocoCas(image).filter(b => b.type === 0);
    expect(headers.map(b => image[b.endBit / 8])).toEqual([85, 85]);
  });

  it('keeps a bit-shifted name intact across the post-name pause', () => {
    const bytes = Uint8Array.of(85, 85, 85, ...name, 85, 85, 85, 85, ...block, ...end, 85);
    // Delay the entire recording by one bit. CAS is LSB first.
    const shifted = bytes.map((v, i) => (v << 1) | (i ? bytes[i - 1] >> 7 : 0));
    const blocks = splitCocoCas(restoreDragonLeaders(shifted));
    expect(blocks[0].syncBit).toBe(128 * 8 + 1);
    expect(blocks[0].checksumOk).toBe(true);
    expect([...blocks[1].data]).toEqual([65]);
  });

  it('leaves a damaged name checksum untouched', () => {
    const broken = Uint8Array.of(...name, ...block, ...end);
    broken[18]++;
    expect(restoreDragonLeaders(broken)).toBe(broken);
  });
});

describe('Dragon BASIC cassette memory', () => {
  // Each line takes 100 bytes including its link, line number and NUL.
  function basic(size: number, base = 0x1201) {
    const body = new Uint8Array(size + 2);
    for (let i = 0; i < size; i += 100) {
      const next = base + i + 100;
      const line = i / 100 + 1;
      body.set([next >> 8, next & 255, line >> 8, line & 255, 135, 34], i);
      body.fill(65, i + 6, i + 98);
      body[i + 98] = 34;
    }
    const bytes = [85, 85, 60, 0, 15, 65, ...new Uint8Array(7).fill(32), ...new Uint8Array(7), 48, 85, 85];
    for (let i = 0; i < body.length; i += 255) {
      const chunk = body.subarray(i, i + 255);
      bytes.push(60, 1, chunk.length, ...chunk, chunk.reduce((a, b) => a + b, 1 + chunk.length) & 255);
    }
    bytes.push(60, 255, 0, 255);
    return splitCocoCas(Uint8Array.from(bytes));
  }

  it('reclaims pages only when the default allocation would overflow', () => {
    const blocks = basic(26000);
    expect(dragonPClear(blocks, false)).toBe(2);
    expect(dragonPClear(blocks, true)).toBeNull();
    expect(dragonPClear(basic(24000), false)).toBeNull();
    expect(dragonPClear(basic(28000, 0xC01), false)).toBe(1);
    expect(dragonPClear(basic(26000, 0x1234), false)).toBeNull();
    expect(dragonPClear(basic(32000), false)).toBeNull();
  });

  it('requires a complete, checksummed program', () => {
    const blocks = basic(26000);
    expect(dragonPClear(blocks.slice(0, -1), false)).toBeNull();
    blocks[2].checksumOk = false;
    expect(dragonPClear(blocks, false)).toBeNull();
  });
});
