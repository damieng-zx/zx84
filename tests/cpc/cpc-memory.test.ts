/**
 * CpcMemory — ROM image accessors used by the memory viewer.
 *
 * loadROM() splits a combined image into the lower (OS) ROM and the upper ROMs
 * (BASIC = select 0, AMSDOS = select 7). getLowerRom()/getUpperRom() expose
 * those images for the debug UI. Expectations are derived from the documented
 * CPC layout (32KB = OS+BASIC, 48KB = +AMSDOS), each ROM exactly 16KB.
 */

import { describe, it, expect } from 'vitest';
import { CpcMemory } from '@/machines/cpc/cpc-memory.ts';
import { createCpcConfig } from '@/machines/cpc/config.ts';

const SLOT = 0x4000;

/** Build a 48KB image whose three 16KB ROMs are filled with distinct bytes. */
function makeImage(lowerByte: number, basicByte: number, amsdosByte: number): Uint8Array {
  const img = new Uint8Array(SLOT * 3);
  img.fill(lowerByte, 0, SLOT);
  img.fill(basicByte, SLOT, SLOT * 2);
  img.fill(amsdosByte, SLOT * 2, SLOT * 3);
  return img;
}

describe('CpcMemory ROM accessors', () => {
  it('splits a 48KB image into lower/BASIC/AMSDOS, each 16KB', () => {
    const mem = new CpcMemory(createCpcConfig('cpc6128'));
    mem.loadROM(makeImage(0x11, 0x22, 0x33));

    const lower = mem.getLowerRom();
    const basic = mem.getUpperRom(0);
    const amsdos = mem.getUpperRom(7);

    expect(lower.length).toBe(SLOT);
    expect(basic?.length).toBe(SLOT);
    expect(amsdos?.length).toBe(SLOT);

    // Each ROM holds its own fill byte — proves the split offsets are right.
    expect(lower[0]).toBe(0x11);
    expect(lower[SLOT - 1]).toBe(0x11);
    expect(basic![0]).toBe(0x22);
    expect(amsdos![SLOT - 1]).toBe(0x33);
  });

  it('omits AMSDOS when only a 32KB image is supplied', () => {
    const mem = new CpcMemory(createCpcConfig('cpc6128'));
    mem.loadROM(makeImage(0x11, 0x22, 0x33).subarray(0, SLOT * 2));

    expect(mem.getLowerRom()[0]).toBe(0x11);
    expect(mem.getUpperRom(0)?.[0]).toBe(0x22);
    // No upper ROM 7 was loaded.
    expect(mem.getUpperRom(7)).toBeUndefined();
  });

  it('rejects an undersized image (< 32KB)', () => {
    const mem = new CpcMemory(createCpcConfig('cpc6128'));
    expect(() => mem.loadROM(new Uint8Array(SLOT))).toThrow(/too small/);
  });

  it('getLowerRom returns a live view that reflects the mapped OS ROM byte', () => {
    const mem = new CpcMemory(createCpcConfig('cpc6128'));
    mem.loadROM(makeImage(0xAB, 0x00, 0x00));
    // Lower ROM is enabled at reset and overlays slot 0, so readByte(0) hits it.
    expect(mem.readByte(0x0000)).toBe(0xAB);
    expect(mem.getLowerRom()[0]).toBe(mem.readByte(0x0000));
  });

  it('setUpperRom(7) overlays ParaDOS over AMSDOS without touching BASIC', () => {
    const mem = new CpcMemory(createCpcConfig('cpc6128'));
    mem.loadROM(makeImage(0x11, 0x22, 0x33)); // lower=0x11, BASIC=0x22, AMSDOS=0x33

    // Swap AMSDOS (ROM 7) for a ParaDOS image filled with 0x99.
    const parados = new Uint8Array(SLOT).fill(0x99);
    mem.setUpperRom(7, parados);

    // Selecting + enabling ROM 7 makes the CPU see ParaDOS at 0xC000.
    mem.selectUpperRom(7);
    expect(mem.readByte(0xC000)).toBe(0x99);
    expect(mem.getUpperRom(7)?.[0]).toBe(0x99);

    // BASIC (upper ROM 0) is unchanged.
    expect(mem.getUpperRom(0)?.[0]).toBe(0x22);
    mem.selectUpperRom(0);
    expect(mem.readByte(0xC000)).toBe(0x22);
  });

  it('setUpperRom pads a short ParaDOS image to a full 16KB bank', () => {
    const mem = new CpcMemory(createCpcConfig('cpc6128'));
    mem.loadROM(makeImage(0x11, 0x22, 0x33));
    mem.setUpperRom(7, new Uint8Array(100).fill(0x5A)); // undersized
    expect(mem.getUpperRom(7)?.length).toBe(SLOT);
    expect(mem.getUpperRom(7)?.[0]).toBe(0x5A);
    expect(mem.getUpperRom(7)?.[SLOT - 1]).toBe(0x00); // padded tail
  });
});

describe('CpcMemory pagingState (memory-layout pane)', () => {
  it('reports the reset configuration', () => {
    const mem = new CpcMemory(createCpcConfig('cpc6128'));
    const p = mem.pagingState();
    // At reset: standard config 0, both ROMs enabled, BASIC (0) selected upper.
    expect(p.ramConfig).toBe(0);
    expect(p.ram64kBlock).toBe(0);
    expect(p.slotBanks).toEqual([0, 1, 2, 3]);
    expect(p.lowerRomEnabled).toBe(true);
    expect(p.upperRomEnabled).toBe(true);
    expect(p.selectedUpperRom).toBe(0);
  });

  it('resolves RAM config 2 to the all-expansion bank set', () => {
    const mem = new CpcMemory(createCpcConfig('cpc6128'));
    // Gate-Array %11xxx010 — config 2 maps the four expansion banks (Dk'tronics).
    mem.setRamConfig(2);
    expect(mem.pagingState().slotBanks).toEqual([4, 5, 6, 7]);
  });

  it('resolves RAM config 3 (mixed base/expansion banks)', () => {
    const mem = new CpcMemory(createCpcConfig('cpc6128'));
    mem.setRamConfig(3);
    expect(mem.pagingState().slotBanks).toEqual([0, 3, 2, 7]);
  });

  it('tracks ROM enable bits and the selected upper ROM', () => {
    const mem = new CpcMemory(createCpcConfig('cpc6128'));
    mem.setLowerRomEnabled(false);
    mem.setUpperRomEnabled(false);
    mem.selectUpperRom(7);
    const p = mem.pagingState();
    expect(p.lowerRomEnabled).toBe(false);
    expect(p.upperRomEnabled).toBe(false);
    expect(p.selectedUpperRom).toBe(7);
  });
});

describe('CPC config (464/664)', () => {
  // Spec: both 64KB models have four 16KB banks; only the 664 carries a uPD765A.
  it('describes the 464 as 64KB, 4 banks, no disk controller', () => {
    const c = createCpcConfig('cpc464');
    expect(c.ramKB).toBe(64);
    expect(c.ramBanks).toBe(4);
    expect(c.hasFDC).toBe(false);
  });

  it('describes the 664 as 64KB, 4 banks, with a disk controller', () => {
    const c = createCpcConfig('cpc664');
    expect(c.ramKB).toBe(64);
    expect(c.ramBanks).toBe(4);
    expect(c.hasFDC).toBe(true);
  });
});

describe('CPC Plus config (464Plus / 6128Plus / GX4000)', () => {
  // Spec: every Plus model uses the Amstrad 40489 ASIC (CPCWiki "CRTC" type 3;
  // the .SNA v3 CRTC byte's "6845 in CPC+ ASIC" is 3 too). The 6128Plus has
  // 128KB (8 banks) and the 6128's banking scheme; the 464Plus and GX4000 have
  // 64KB and no disc controller.
  it('describes the 464Plus as ASIC-based, 64KB, with tape and no disk', () => {
    const c = createCpcConfig('cpc464plus');
    expect(c.isPlus).toBe(true);
    expect(c.crtcType).toBe(3);
    expect(c.ramKB).toBe(64);
    expect(c.ramBanks).toBe(4);
    expect(c.hasFDC).toBe(false);
    expect(c.hasTape).toBe(true);
  });

  it('describes the 6128Plus as ASIC-based, 128KB, with disk + tape', () => {
    const c = createCpcConfig('cpc6128plus');
    expect(c.isPlus).toBe(true);
    expect(c.crtcType).toBe(3);
    expect(c.ramKB).toBe(128);
    expect(c.ramBanks).toBe(8);
    expect(c.hasFDC).toBe(true);
    expect(c.hasTape).toBe(true);
  });

  it('describes the GX4000 as ASIC-based, 64KB, no disk and no tape', () => {
    const c = createCpcConfig('gx4000');
    expect(c.isPlus).toBe(true);
    expect(c.crtcType).toBe(3);
    expect(c.ramKB).toBe(64);
    expect(c.ramBanks).toBe(4);
    expect(c.hasFDC).toBe(false);
    expect(c.hasTape).toBe(false);
  });

  it('leaves non-Plus models on the discrete gate array', () => {
    expect(createCpcConfig('cpc6128').isPlus).toBe(false);
    expect(createCpcConfig('cpc664').isPlus).toBe(false);
    expect(createCpcConfig('cpc464').isPlus).toBe(false);
  });
});

describe('CpcMemory Plus ROM-select (logical → physical mapping)', () => {
  // Spec: the Plus's ROM-select byte uses bit 7 to distinguish logical (0)
  // from physical (0x80 | n). Logical 0 = BASIC (physical 1), logical 7 =
  // AMSDOS (physical 3) — the Burnin' Rubber cartridge layout.
  it('maps logical 0 to physical page 1 (BASIC)', () => {
    const mem = new CpcMemory(createCpcConfig('cpc6128plus'));
    mem.loadROM(makeImage(0x11, 0x22, 0x33));   // OS=0x11, BASIC=0x22, AMSDOS=0x33
    // After loadROM, BASIC is mirrored to physical slot 1.
    expect(mem.getUpperRom(1)?.[0]).toBe(0x22);
    mem.selectUpperRom(0);   // logical 0
    expect(mem.readByte(0xC000)).toBe(0x22);
  });

  it('maps logical 7 to physical page 3 (AMSDOS)', () => {
    const mem = new CpcMemory(createCpcConfig('cpc6128plus'));
    mem.loadROM(makeImage(0x11, 0x22, 0x33));
    expect(mem.getUpperRom(3)?.[0]).toBe(0x33);
    mem.selectUpperRom(7);   // logical 7
    expect(mem.readByte(0xC000)).toBe(0x33);
  });

  // Page 3 holds the cartridge's f1/f2 menu as well as AMSDOS, and Amstrad's
  // 464 Plus / 6128 Plus manual (chapter 1, pages 3-4) shows that menu on both
  // machines, so the 464Plus maps it as ROM 7 with no disc controller fitted.
  it.each(['cpc464plus', 'gx4000'] as const)('%s: logical 7 gives page 3 without a disc controller', (model) => {
    const mem = new CpcMemory(createCpcConfig(model));
    mem.loadCartridge([0x11, 0x22, 0x44, 0x33].map(v => new Uint8Array(SLOT).fill(v)));
    mem.selectUpperRom(7);
    expect(mem.readByte(0xC000)).toBe(0x33);
  });

  // With 64K the ASIC's copy of the 6128's banking PAL is off.
  it.each(['cpc464plus', 'gx4000'] as const)('%s: the RAM bank command changes nothing', (model) => {
    const mem = new CpcMemory(createCpcConfig(model));
    for (let config = 0; config < 8; config++) {
      mem.setRamConfig(0xC0 | config);
      expect(mem.pagingState().slotBanks).toEqual([0, 1, 2, 3]);
    }
  });

  it('addresses a cartridge page directly with the 0x80 bit set', () => {
    const mem = new CpcMemory(createCpcConfig('cpc6128plus'));
    mem.loadROM(makeImage(0x11, 0x22, 0x33));
    // Load a 5-page cartridge where page 5 is filled with 0x55.
    const pages: (Uint8Array | undefined)[] = new Array(32).fill(undefined);
    pages[5] = new Uint8Array(SLOT).fill(0x55);
    mem.loadCartridge(pages);
    mem.selectUpperRom(0x80 | 5);   // direct physical
    expect(mem.readByte(0xC000)).toBe(0x55);
  });

  it('non-Plus models pass the select byte through unchanged', () => {
    const mem = new CpcMemory(createCpcConfig('cpc6128'));
    mem.loadROM(makeImage(0x11, 0x22, 0x33));
    mem.selectUpperRom(0);
    expect(mem.readByte(0xC000)).toBe(0x22);   // BASIC at upper ROM 0
    mem.selectUpperRom(7);
    expect(mem.readByte(0xC000)).toBe(0x33);   // AMSDOS at upper ROM 7
  });

  it('selecting an unmapped upper ROM number falls back to on-board BASIC, not open bus', () => {
    // Real hardware's ROM-select routine relies on an out-of-range number
    // recovering to the on-board firmware rather than reading open bus.
    const mem = new CpcMemory(createCpcConfig('cpc6128'));
    mem.loadROM(makeImage(0x11, 0x22, 0x33)); // only ROM 0 (BASIC) and 7 (AMSDOS) exist
    mem.selectUpperRom(3); // never loaded
    expect(mem.readByte(0xC000)).toBe(0x22); // BASIC, not 0xFF
  });

  it('loadCartridge replaces the lower ROM with cartridge page 0', () => {
    const mem = new CpcMemory(createCpcConfig('cpc6128plus'));
    mem.loadROM(makeImage(0x11, 0x22, 0x33));
    expect(mem.readByte(0x0000)).toBe(0x11);   // OS lower ROM
    const pages: (Uint8Array | undefined)[] = new Array(32).fill(undefined);
    pages[0] = new Uint8Array(SLOT).fill(0x77);
    mem.loadCartridge(pages);
    expect(mem.readByte(0x0000)).toBe(0x77);
  });

  it('ejectCartridge clears upper-ROM slots 1..31', () => {
    const mem = new CpcMemory(createCpcConfig('cpc6128plus'));
    const pages: (Uint8Array | undefined)[] = new Array(32).fill(undefined);
    pages[1] = new Uint8Array(SLOT).fill(0xBB);
    pages[5] = new Uint8Array(SLOT).fill(0x55);
    mem.loadCartridge(pages);
    expect(mem.getUpperRom(1)?.[0]).toBe(0xBB);
    mem.ejectCartridge();
    expect(mem.getUpperRom(1)).toBeUndefined();
    expect(mem.getUpperRom(5)).toBeUndefined();
  });

  it('ejectCartridge drops the lower ROM to open bus (0xFF) immediately', () => {
    // Ejecting the cartridge physically removes all ROM access — the lower ROM
    // must not keep serving the ejected cartridge's page 0.
    const mem = new CpcMemory(createCpcConfig('cpc6128plus'));
    const pages: (Uint8Array | undefined)[] = new Array(32).fill(undefined);
    pages[0] = new Uint8Array(SLOT).fill(0x77);
    mem.loadCartridge(pages);
    expect(mem.readByte(0x0000)).toBe(0x77);
    mem.ejectCartridge();
    expect(mem.readByte(0x0000)).toBe(0xFF);
  });

  it('direct page select &80 puts cartridge page 0 at &C000', () => {
    // Bit 7 of the ROM number addresses a physical page, and page 0 is one of
    // them. Pang does OUT &DF80 and then jumps to &C039.
    const mem = new CpcMemory(createCpcConfig('gx4000'));
    mem.loadCartridge([0x11, 0x22].map(v => new Uint8Array(SLOT).fill(v)));
    mem.selectUpperRom(0x80);
    expect(mem.readByte(0xC000)).toBe(0x11);
  });

  it('a page the cartridge does not have reads as open bus, not page 0', () => {
    const mem = new CpcMemory(createCpcConfig('gx4000'));
    mem.loadCartridge([0x11, 0x22].map(v => new Uint8Array(SLOT).fill(v)));
    mem.selectUpperRom(0x85);
    expect(mem.readByte(0xC000)).toBe(0xFF);
  });

  it('a Plus resets with the upper ROM on', () => {
    // World of Sports selects a page and jumps to &C000 without ever writing
    // the ROM enable bits.
    const mem = new CpcMemory(createCpcConfig('gx4000'));
    mem.loadCartridge([0x11, 0x22, 0x33].map(v => new Uint8Array(SLOT).fill(v)));
    mem.setUpperRomEnabled(false);
    mem.reset();
    mem.selectUpperRom(0x82);
    expect(mem.readByte(0xC000)).toBe(0x33);
  });

  it('reset selects ROM 0, which is cartridge page 1', () => {
    // The ROM number latch powers on at 0 = BASIC = page 1 on a Plus.
    const mem = new CpcMemory(createCpcConfig('cpc464plus'));
    mem.loadCartridge([0x11, 0x22, 0x44, 0x33].map(v => new Uint8Array(SLOT).fill(v)));
    mem.selectUpperRom(0x82);
    mem.reset();
    expect(mem.readByte(0xC000)).toBe(0x22);
  });

  it('reset after ejectCartridge boots to open bus, not the stale cartridge', () => {
    // reset() re-maps cartPages[0] as the lower ROM; if eject left cartPages
    // populated, the machine would boot the just-ejected firmware.
    const mem = new CpcMemory(createCpcConfig('cpc6128plus'));
    const pages: (Uint8Array | undefined)[] = new Array(32).fill(undefined);
    pages[0] = new Uint8Array(SLOT).fill(0x77);
    mem.loadCartridge(pages);
    mem.ejectCartridge();
    mem.reset();
    expect(mem.readByte(0x0000)).toBe(0xFF);
  });

  it('an unmapped upper ROM stays open bus on GX4000/Plus after a system cartridge load', () => {
    // A system cartridge (page 0 present) replaces every upper-ROM slot; slot 0
    // becomes the cartridge's own page 0. A console cartridge may supply no
    // BASIC at all, so unlike the classic CPC there's no on-board firmware to
    // fall back to.
    const mem = new CpcMemory(createCpcConfig('cpc6128plus'));
    mem.loadROM(makeImage(0x11, 0x22, 0x33)); // BASIC loaded initially...
    const pages: (Uint8Array | undefined)[] = new Array(32).fill(undefined);
    pages[0] = new Uint8Array(SLOT).fill(0x77); // system cartridge
    mem.loadCartridge(pages);
    expect(mem.getUpperRom(0)![0]).toBe(0x77); // ...replaced by the load
    mem.selectUpperRom(0x80 | 9); // direct physical page 9, never provided
    expect(mem.readByte(0xC000)).toBe(0xFF);
  });
});

describe('CpcMemory on a 64KB machine (464/664)', () => {
  it('allocates only four RAM banks', () => {
    const mem = new CpcMemory(createCpcConfig('cpc464'));
    // Banks 4-7 don't physically exist; getRamBank falls back to bank 0.
    expect(mem.getRamBank(4)).toBe(mem.getRamBank(0));
  });

  it('ignores every RAM-config command (the 464/664 have no banking PAL)', () => {
    // On a 6128, config 3 maps [0,3,2,7] and config 4 maps [0,4,2,3]; the 64KB
    // machines have no PAL decoding &7F C0-FF at all, so the map never moves.
    for (const model of ['cpc464', 'cpc664'] as const) {
      const mem = new CpcMemory(createCpcConfig(model));
      for (let cfg = 0xC0; cfg <= 0xFF; cfg++) {
        mem.setRamConfig(cfg);
        expect(mem.pagingState().slotBanks, `${model} &${cfg.toString(16)}`).toEqual([0, 1, 2, 3]);
      }
      expect(mem.pagingState().ramConfig).toBe(0);
    }
  });

  it('boots the 464 ROM set with no AMSDOS (upper ROM 7 absent)', () => {
    const mem = new CpcMemory(createCpcConfig('cpc464'));
    // 32KB image: OS + BASIC only, like the real 464.
    mem.loadROM(makeImage(0x11, 0x22, 0x33).subarray(0, SLOT * 2));
    expect(mem.getUpperRom(0)?.[0]).toBe(0x22); // BASIC present
    expect(mem.getUpperRom(7)).toBeUndefined(); // AMSDOS absent
  });
});
