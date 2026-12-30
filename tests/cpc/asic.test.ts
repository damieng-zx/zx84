/**
 * Asic — Phase 1 skeleton (locked mode).
 *
 * In locked mode the ASIC must be indistinguishable from a discrete 40010 gate
 * array: every GA command byte (pen select, colour set, RMR mode/rom, RAM
 * config) and every HSYNC-driven raster-interrupt tick must produce identical
 * observable state. These tests assert that equivalence directly, by feeding
 * the same byte sequence to a `GateArray` and an `Asic` and comparing state —
 * so a future override that accidentally breaks locked-mode parity fails here.
 *
 * Reset must re-lock the ASIC (Phase 2's unlock sequence must be reversible).
 */

import { describe, it, expect } from 'vitest';
import { GateArray } from '@/machines/cpc/gate-array.ts';
import { Asic } from '@/machines/cpc/asic.ts';
import { CpcMachine } from '@/machines/cpc/cpc-machine.ts';

describe('Asic Phase 1 skeleton (locked-mode GA parity)', () => {
  it('constructs locked', () => {
    const a = new Asic();
    expect(a.locked).toBe(true);
  });

  it('reset re-locks the ASIC', () => {
    const a = new Asic();
    a.locked = false;       // simulate a future unlock
    a.reset();
    expect(a.locked).toBe(true);
  });

  it('matches GateArray state after a representative command stream', () => {
    // Drive both chips through the same sequence: pick pens, set colours,
    // toggle ROM enables, change mode, reset the raster counter, and step
    // a few HSYNCs. After every step the observable state must match exactly.
    const ga = new GateArray();
    const asic = new Asic();

    const sequence = [
      0x10,        // select pen 16 (border)
      0x54,        // set colour 0x14 (hardware value)
      0x00,        // select pen 0
      0x4F,        // set colour 0x0F
      0x05,        // select pen 5
      0x47,        // set colour 0x07
      0x8C,        // RMR: mode 0, lower ROM off, upper ROM on, clear raster IRQ
      0x89,        // RMR: mode 1, lower ROM on, upper ROM on
      0xC2,        // RAM config 2 (expansion banks)
      0xC7,        // RAM config 7
    ];

    const snapshot = (c: GateArray) => ({
      pens: Array.from(c.pens),
      mode: c.mode,
      selectedPen: c.selectedPenIndex,
      interruptRequested: c.interruptRequested,
    });

    for (const b of sequence) {
      ga.write(b);
      asic.write(b);
      expect(snapshot(asic)).toEqual(snapshot(ga));
    }
  });

  it('matches GateArray raster-interrupt cadence (52-HSYNC flyback)', () => {
    // The GA raises INT every 52 HSYNCs; the locked ASIC must do the same
    // at the same count, otherwise a CPC boot would mistime its vsync poll.
    const ga = new GateArray();
    const asic = new Asic();

    // Run 51 HSYNCs — no interrupt yet.
    for (let i = 0; i < 51; i++) { ga.onHSync(); asic.onHSync(); }
    expect(ga.interruptRequested).toBe(false);
    expect(asic.interruptRequested).toBe(false);

    // 52nd HSYNC raises the interrupt on both.
    ga.onHSync(); asic.onHSync();
    expect(ga.interruptRequested).toBe(true);
    expect(asic.interruptRequested).toBe(true);

    // Ack clears it on both.
    ga.acknowledgeInterrupt(); asic.acknowledgeInterrupt();
    expect(ga.interruptRequested).toBe(false);
    expect(asic.interruptRequested).toBe(false);
  });
});

describe('CpcMachine Plus integration (Phase 1 smoke)', () => {
  // The CpcMachine constructor must pick the ASIC subclass for Plus models
  // and the discrete GA for non-Plus. Phase 1's contract is "a Plus machine
  // boots identically to a 6128" — the ASIC arrives locked, so a single
  // tick must complete without touching any Plus-specific code path.
  it('instantiates an Asic for cpc6128plus', () => {
    const m = new CpcMachine('cpc6128plus', null);
    expect(m.gateArray).toBeInstanceOf(Asic);
    expect(m.config.isPlus).toBe(true);
    // CPCWiki "CRTC": type 3 is the AMS40489 inside the CPC+ ASIC.
    expect(m.crtc.type).toBe(3);
  });

  it('instantiates an Asic for gx4000', () => {
    const m = new CpcMachine('gx4000', null);
    expect(m.gateArray).toBeInstanceOf(Asic);
  });

  it('keeps the discrete GateArray on a non-Plus model', () => {
    const m = new CpcMachine('cpc6128', null);
    expect(m.gateArray).toBeInstanceOf(GateArray);
    expect(m.gateArray).not.toBeInstanceOf(Asic);
  });

  it('ticks one frame without throwing on a Plus model (locked ASIC path)', () => {
    const m = new CpcMachine('cpc6128plus', null);
    // No ROM loaded — the CPU executes 0xFF (RST 38h) bytes into the interrupt
    // vector. The point of this test is just that the per-scanline loop and the
    // Asic's locked-mode render path complete a frame without crashing.
    expect(() => m.tick()).not.toThrow();
  });
});

// ── Phase 2: ASIC unlock, register-window paging, palette decode ─────────────

/** The canonical 16-byte unlock key poked through &BC00 followed by a toggle
 *  byte ("Arnold V" specification, section 2.11). The first byte is 0xFF, as
 *  in the real Batman The Movie loader (which writes FF 00 FF 77 … CD EE). */
const UNLOCK_BYTES = [
  0xFF, 0x00, 0xFF, 0x77, 0xB3, 0x51, 0xA8, 0xD4,
  0x62, 0x39, 0x9C, 0x46, 0x2B, 0x15, 0x8A, 0xCD,
];

describe('Asic unlock state machine', () => {
  it('unlocks after the full 16-byte sequence plus the 0xEE unlock byte', () => {
    const a = new Asic();
    expect(a.locked).toBe(true);
    for (const b of UNLOCK_BYTES) a.snoopRegisterSelect(b);
    // 16 bytes matched; not yet unlocked.
    expect(a.locked).toBe(true);
    a.snoopRegisterSelect(0xEE);
    expect(a.locked).toBe(false);
  });

  it('a non-0xEE 17th byte locks (matters when already unlocked)', () => {
    const a = new Asic();
    for (const b of UNLOCK_BYTES) a.snoopRegisterSelect(b);
    a.snoopRegisterSelect(0xEE);
    expect(a.locked).toBe(false);
    for (const b of UNLOCK_BYTES) a.snoopRegisterSelect(b);
    a.snoopRegisterSelect(0x00);   // anything but 0xEE locks
    expect(a.locked).toBe(true);
  });

  it('re-sending the sequence + 0xEE while already unlocked stays unlocked (no toggle)', () => {
    // The 17th byte's VALUE decides the resulting state, independent of the
    // current one — it does not flip whatever state the ASIC was already in.
    const a = new Asic();
    for (const b of UNLOCK_BYTES) a.snoopRegisterSelect(b);
    a.snoopRegisterSelect(0xEE);
    expect(a.locked).toBe(false);
    for (const b of UNLOCK_BYTES) a.snoopRegisterSelect(b);
    a.snoopRegisterSelect(0xEE);
    expect(a.locked).toBe(false);
  });

  // The key without its two synchronising bytes, and the unlock byte.
  const KEY_AND_UNLOCK = [...UNLOCK_BYTES.slice(2), 0xEE];
  const lockedAfter = (...bytes: number[]): boolean => {
    const a = new Asic();
    for (const b of bytes) a.snoopRegisterSelect(b);
    return a.locked;
  };

  it('synchronises on any non-zero byte then a zero, not only 0xFF', () => {
    // As World of Sports, Tennis Cup 2, Skeet Shoot, The Enforcer, Panza Kick
    // Boxing and Super Pinball Magic send it.
    expect(lockedAfter(0x01, 0x00, ...KEY_AND_UNLOCK)).toBe(false);
  });

  it('stays synchronised through further zeros', () => {
    // As Switchblade sends it, once.
    expect(lockedAfter(0xFF, 0x00, 0x00, ...KEY_AND_UNLOCK)).toBe(false);
  });

  it('does not take the key without a non-zero byte before the zero', () => {
    expect(lockedAfter(...KEY_AND_UNLOCK)).toBe(true);
    expect(lockedAfter(0x00, ...KEY_AND_UNLOCK)).toBe(true);
  });

  it('does not take the key without the zero', () => {
    expect(lockedAfter(0x01, ...KEY_AND_UNLOCK)).toBe(true);
  });

  it('takes a key that follows a broken one', () => {
    // The wrong byte is itself the non-zero synchronising byte.
    expect(lockedAfter(...UNLOCK_BYTES.slice(0, 8), 0x01, 0x00, ...KEY_AND_UNLOCK)).toBe(false);
  });

  it('ignores a wrong byte in the middle of the sequence (matcher resets)', () => {
    const a = new Asic();
    // First 8 bytes correct, then a wrong byte at position 8 (expects 0x62).
    for (let i = 0; i < 8; i++) a.snoopRegisterSelect(UNLOCK_BYTES[i]);
    a.snoopRegisterSelect(0xEE);   // wrong — resets to 0
    // Now feed the rest of the sequence; nothing should unlock.
    for (let i = 8; i < 16; i++) a.snoopRegisterSelect(UNLOCK_BYTES[i]);
    a.snoopRegisterSelect(0xEE);
    expect(a.locked).toBe(true);
  });

  it('restarts the matcher from the byte after a mismatch', () => {
    const a = new Asic();
    for (let i = 0; i < 5; i++) a.snoopRegisterSelect(UNLOCK_BYTES[i]);
    a.snoopRegisterSelect(0x00);   // mismatch
    a.snoopRegisterSelect(0xFF);   // the new non-zero synchronising byte
    // Continue with SEQ[1..15] from here.
    for (let i = 1; i < 16; i++) a.snoopRegisterSelect(UNLOCK_BYTES[i]);
    a.snoopRegisterSelect(0xEE);
    expect(a.locked).toBe(false);
  });
});

describe('Asic RMR2 escape (Plus banking surface)', () => {
  it('treats a %101xxxxx byte as plain RMR while locked', () => {
    const a = new Asic();
    // 0xA9 = %10101001 — would be RMR2 if unlocked. Locked: bit-5 escape is
    // ignored, so it lands as FN_RMR with mode 1, lower ROM on, upper ROM on.
    a.write(0xA9);
    expect(a.mode).toBe(1);
    // The ASIC window must NOT be visible — locked mode never pages it in.
    expect(a.asicPageVisible).toBe(false);
  });

  it('enables the ASIC window only when RMR2 D4=D3=1 (not bit 4 alone)', () => {
    const a = new Asic();
    for (const b of UNLOCK_BYTES) a.snoopRegisterSelect(b);
    a.snoopRegisterSelect(0xEE);
    expect(a.locked).toBe(false);

    // D4=D3=1 (%10111000 = 0xB8): register page on.
    a.write(0xB8);
    expect(a.asicPageVisible).toBe(true);

    // D4=1,D3=0 (%10110000 = 0xB0): lower ROM to &8000, register page OFF —
    // a bit-4-only test would wrongly keep it visible.
    a.write(0xB0);
    expect(a.asicPageVisible).toBe(false);

    // D4=D3=0 (%10100000 = 0xA0) also hides it.
    a.write(0xB8);
    a.write(0xA0);
    expect(a.asicPageVisible).toBe(false);
  });

  it('drives lower-ROM cartridge banking from RMR2 D2–D0 / D4–D3', () => {
    const a = new Asic();
    for (const b of UNLOCK_BYTES) a.snoopRegisterSelect(b);
    a.snoopRegisterSelect(0xEE);
    const banks: Array<[number, number]> = [];
    a.onLowerRomBank = (page, slot) => banks.push([page, slot]);
    a.write(0xA1);   // D4D3=00, page 1 → cartridge page 1 at &0000 (slot 0)
    a.write(0xA9);   // D4D3=01, page 1 → &4000 (slot 1)
    a.write(0xB2);   // D4D3=10, page 2 → &8000 (slot 2)
    a.write(0xB8);   // D4D3=11, page 0 → &0000 (slot 0) + register page
    expect(banks).toEqual([[1, 0], [1, 1], [2, 2], [0, 0]]);
  });

  it('re-locking the ASIC immediately hides the window', () => {
    const a = new Asic();
    for (const b of UNLOCK_BYTES) a.snoopRegisterSelect(b);
    a.snoopRegisterSelect(0xEE);
    expect(a.locked).toBe(false);

    a.write(0xB8);              // page in (D4=D3=1)
    expect(a.asicPageVisible).toBe(true);

    // Re-run the sequence with a non-0xEE 17th byte to lock again.
    for (const b of UNLOCK_BYTES) a.snoopRegisterSelect(b);
    a.snoopRegisterSelect(0x00);
    expect(a.locked).toBe(true);
    expect(a.asicPageVisible).toBe(false);
  });
});

describe('Asic 12-bit palette decode', () => {
  it('decodes the even byte into R (high nibble) and B (low nibble)', () => {
    const a = new Asic();
    // Pen 5, even byte. &6400 + 5*2 = &640A → ASIC-RAM offset 0x240A.
    // Write R=0xA (→ 0xAA), B=0x3 (→ 0x33): byte = 0xA3.
    a.cpuWrite(0x240A, 0xA3);
    // Packed little-endian RGBA: A<<24 | B<<16 | G<<8 | R (matches packRgb).
    const rgba = a.asicPalette[5];
    const r = rgba & 0xFF, b = (rgba >>> 16) & 0xFF, alpha = (rgba >>> 24) & 0xFF;
    expect(r).toBe(0xAA);
    expect(b).toBe(0x33);
    expect(alpha).toBe(0xFF);   // opaque — a 0 alpha renders black/transparent
  });

  it('decodes the odd byte into G (low nibble) and preserves R/B', () => {
    const a = new Asic();
    // Pen 5: set R=0xF (→ 0xFF), B=0x0 (→ 0x00): byte 0xF0.
    a.cpuWrite(0x240A, 0xF0);
    // Then odd byte at &640B → offset 0x240B: G=0x7 (→ 0x77): byte 0x77.
    a.cpuWrite(0x240B, 0x77);
    // Packed little-endian RGBA: A<<24 | B<<16 | G<<8 | R.
    const rgba = a.asicPalette[5];
    const r = rgba & 0xFF, g = (rgba >>> 8) & 0xFF, b = (rgba >>> 16) & 0xFF;
    expect(r).toBe(0xFF);
    expect(g).toBe(0x77);
    expect(b).toBe(0x00);
  });

  it('leaves un-programmed pens at black (palette defaults to zero)', () => {
    const a = new Asic();
    expect(a.asicPalette[0]).toBe(0);
    expect(a.asicPalette[31]).toBe(0);
  });

  it('stores the raw byte in registerPage so reads mirror back', () => {
    const a = new Asic();
    a.cpuWrite(0x240A, 0xA3);
    expect(a.registerPage[0x240A]).toBe(0xA3);
  });

  it('reset() initialises the palette to hardware colour 0, not literal black', () => {
    // GateArray.reset() sets every pen to hardware colour 0 directly (not
    // through FN_COLOUR, so it doesn't go through the mirror path below) —
    // asicPalette must start consistent with that, not alpha=0 (which
    // renders transparent/black and is why unlocked-but-uncoloured Plus
    // screens used to come out blank).
    const a = new Asic();
    a.reset();
    for (let pen = 0; pen < 32; pen++) expect(a.asicPalette[pen]).toBe(CPC_PALETTES.basic[0]);
  });

  it('a classic FN_COLOUR write mirrors into the ASIC palette, locked or not', () => {
    // Real hardware translates &7Fxx colour writes into the same 12-bit
    // palette RAM &6400 writes — so a game that unlocks for sprites/DMA but
    // sets colours only via the classic firmware still renders correctly.
    const a = unlockedAsic();
    a.write(0x04);   // select pen 4
    a.write(0x54);   // FN_COLOUR: hardware colour 0x14
    expect(a.asicPalette[4]).toBe(CPC_PALETTES.basic[0x14]);
  });

  it('mirrors the border pen (16) too, and works while still locked', () => {
    const a = new Asic();   // locked
    a.write(0x10);   // select the border pen
    a.write(0x47);   // FN_COLOUR: hardware colour 0x07
    expect(a.asicPalette[16]).toBe(CPC_PALETTES.basic[0x07]);
  });
});

describe('CpcMachine ASIC integration (Phase 2: unlock + window paging)', () => {
  it('unlocks via the CRTC register-select port (&BC00) writes', () => {
    const m = new CpcMachine('cpc6128plus', null);
    const asic = m.gateArray as unknown as Asic;
    expect(asic.locked).toBe(true);
    // Poke the sequence + unlock byte through the real port decode.
    for (const b of UNLOCK_BYTES) m.cpu.portOut(0xBC00, b);
    m.cpu.portOut(0xBC00, 0xEE);
    expect(asic.locked).toBe(false);
  });

  it('pages the ASIC window into &4000–&7FFF via RMR2 (port &7Fxx)', () => {
    const m = new CpcMachine('cpc6128plus', null);
    const asic = m.gateArray as unknown as Asic;

    // Unlock first.
    for (const b of UNLOCK_BYTES) m.cpu.portOut(0xBC00, b);
    m.cpu.portOut(0xBC00, 0xEE);
    expect(asic.locked).toBe(false);

    // Page the ASIC window in via RMR2: OUT (&7FB8), 0xB8 (D4=D3=1).
    // (Port decode: (port & 0xC000) === 0x4000 → GA port. Value 0xB8 = RMR2.)
    m.cpu.portOut(0x7FB8, 0xB8);
    expect(asic.asicPageVisible).toBe(true);

    // A CPU write inside the window must land in the ASIC register page and
    // be visible to a subsequent read of the same address.
    m.cpu.write8(0x6400, 0x5A);
    expect(asic.registerPage[0x2400]).toBe(0x5A);
  });

  it('does not page in the ASIC window when locked (RMR2 escape suppressed)', () => {
    const m = new CpcMachine('cpc6128plus', null);
    const asic = m.gateArray as unknown as Asic;
    m.cpu.portOut(0x7FB8, 0xB8);   // would-be RMR2 page-in (D4=D3=1)
    expect(asic.asicPageVisible).toBe(false);
  });
});

// ── Phase 3: sprites, scroll, split, raster IRQ ──────────────────────────────

import { CPC_SCREEN_WIDTH, CPC_SCREEN_HEIGHT, CPC_BORDER_LEFT, CPC_BORDER_TOP, CPC_PALETTES } from '@/machines/cpc/constants.ts';
import type { CrtcLine } from '@/cores/crtc-6845.ts';

/** Build an unlocked Asic with the ASIC window paged into a throwaway machine
 *  — so registerPage writes go through the public `cpuWrite` path. */
function unlockedAsic(): Asic {
  const a = new Asic();
  for (const b of UNLOCK_BYTES) a.snoopRegisterSelect(b);
  a.snoopRegisterSelect(0xEE);
  expect(a.locked).toBe(false);
  return a;
}

/** Sprites live in ASIC RAM: pixel data at offset 0x0000+, attrs at 0x2000+. */
const SPRITE_PIXELS = 0x0000;
const SPRITE_ATTRS = 0x2000;

describe('Asic hardware sprites', () => {
  // Sprite (x, y) is in mode-2 pixels with the origin at the active area's
  // top-left, so it lands in the framebuffer at (CPC_BORDER_LEFT + x,
  // CPC_BORDER_TOP + y). Magnification %01 = 1× → mag byte 0x05 for 1×1.
  const bx = (x: number) => CPC_BORDER_LEFT + x;
  const by = (y: number) => CPC_BORDER_TOP + y;

  it('renders a sprite pixel at its (x, y) position in the framebuffer', () => {
    const a = unlockedAsic();
    // Program sprite 0: a single opaque pixel at (0, 0) of its 16×16 cell.
    a.cpuWrite(SPRITE_PIXELS + (0 << 8) + (0 << 4) + 0, 0x01);  // pen 1
    // Place the sprite at active-area (10, 20).
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 0, 10);        // X lo
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 1, 0);         // X hi
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 2, 20);        // Y lo
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 3, 0);         // Y hi
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 4, 0x05);      // mag = 1×1
    // Program pen 1 (sprite pen) to red.
    a.cpuWrite(0x2400 + (17 * 2), 0xF0);   // R=0xF, B=0
    a.cpuWrite(0x2400 + (17 * 2) + 1, 0x00);

    const px = new Uint32Array(CPC_SCREEN_WIDTH * CPC_SCREEN_HEIGHT);
    a.drawSprites(px, by(20));
    const expected = a.asicPalette[17];
    expect(px[by(20) * CPC_SCREEN_WIDTH + bx(10)]).toBe(expected);
    // Adjacent pixels stay cleared.
    expect(px[by(20) * CPC_SCREEN_WIDTH + bx(11)]).toBe(0);
    expect(px[by(21) * CPC_SCREEN_WIDTH + bx(10)]).toBe(0);
  });

  it('X/Y registers are only 10/9 bits — garbage in the unused high bits does not shift the sprite', () => {
    // Real hardware's X register is 10 bits (Y: 9), not the full 16 the
    // attribute bytes span. xHi bits 2-7 (X) / yHi bits 1-7 (Y) are unused
    // and must be ignored, not folded into the sign as if this were a full
    // 16-bit two's-complement coordinate.
    const a = unlockedAsic();
    a.cpuWrite(SPRITE_PIXELS + (0 << 8) + (0 << 4) + 0, 0x01); // pen 1
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 0, 10);   // X lo = 10
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 1, 0xFC); // X hi: garbage above bit 1
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 2, 20);   // Y lo = 20
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 3, 0xFE); // Y hi: garbage above bit 0
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 4, 0x05); // mag = 1×1
    a.cpuWrite(0x2400 + (17 * 2), 0xF0);
    a.cpuWrite(0x2400 + (17 * 2) + 1, 0x00);

    const px = new Uint32Array(CPC_SCREEN_WIDTH * CPC_SCREEN_HEIGHT);
    a.drawSprites(px, by(20));
    // Still renders at (10, 20) — the high garbage bits are outside the
    // real 10/9-bit registers and must not shift it off-screen.
    expect(px[by(20) * CPC_SCREEN_WIDTH + bx(10)]).toBe(a.asicPalette[17]);
  });

  it('X sign-extends from bit 9 (10-bit register), not bit 15', () => {
    // xHi bit1 set, rest 0 -> raw combined value 0x0200. As a 10-bit signed
    // register this is -512 (bit 9 is the sign bit) — off-screen to the
    // left, so nothing should render. The old (buggy) 16-bit sign-extend
    // read bit 15 instead: 0x0200's bit 15 is clear, so it stayed +512 and
    // rendered visibly on-screen at CPC_BORDER_LEFT+512 — the two
    // interpretations disagree observably, which is what this pins.
    const a = unlockedAsic();
    a.cpuWrite(SPRITE_PIXELS + (0 << 8) + (0 << 4) + 0, 0x01);
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 0, 0x00);  // X lo
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 1, 0x02);  // X hi bit1 set -> raw 0x200
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 2, 20);
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 3, 0);
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 4, 0x05);
    a.cpuWrite(0x2400 + (17 * 2), 0xF0);
    a.cpuWrite(0x2400 + (17 * 2) + 1, 0x00);

    const px = new Uint32Array(CPC_SCREEN_WIDTH * CPC_SCREEN_HEIGHT);
    a.drawSprites(px, by(20));
    expect(px.includes(a.asicPalette[17])).toBe(false); // off-screen, not at +512
  });

  it('treats pen value 0 as transparent (does not overwrite the framebuffer)', () => {
    const a = unlockedAsic();
    const px = new Uint32Array(CPC_SCREEN_WIDTH * CPC_SCREEN_HEIGHT);
    // Pre-fill the pixel the sprite will overlap.
    px[by(5) * CPC_SCREEN_WIDTH + bx(5)] = 0xDEADBEEF;
    // Sprite 0 with pen 0 at (5, 5) — should NOT overwrite.
    a.cpuWrite(SPRITE_PIXELS + 0, 0x00);
    a.cpuWrite(SPRITE_ATTRS + 0, 5);
    a.cpuWrite(SPRITE_ATTRS + 1, 0);
    a.cpuWrite(SPRITE_ATTRS + 2, 5);
    a.cpuWrite(SPRITE_ATTRS + 3, 0);
    a.cpuWrite(SPRITE_ATTRS + 4, 0x05);
    a.drawSprites(px, by(5));
    expect(px[by(5) * CPC_SCREEN_WIDTH + bx(5)]).toBe(0xDEADBEEF);
  });

  it('sprite 0 wins over sprite 15 at the same pixel (priority order)', () => {
    const a = unlockedAsic();
    // Sprite 15: opaque pixel pen 1, positioned at (10, 10).
    a.cpuWrite(SPRITE_PIXELS + (15 << 8), 0x01);
    a.cpuWrite(SPRITE_ATTRS + (15 << 3) + 0, 10);
    a.cpuWrite(SPRITE_ATTRS + (15 << 3) + 2, 10);
    a.cpuWrite(SPRITE_ATTRS + (15 << 3) + 4, 0x05);
    // Sprite 0: opaque pixel pen 2 at the same position.
    a.cpuWrite(SPRITE_PIXELS + (0 << 8), 0x02);
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 0, 10);
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 2, 10);
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 4, 0x05);
    // Program sprite pens 1 and 2 to distinct colours.
    a.cpuWrite(0x2400 + (17 * 2), 0x0F);     // pen 1: blue
    a.cpuWrite(0x2400 + (18 * 2), 0xF0);     // pen 2: red

    const px = new Uint32Array(CPC_SCREEN_WIDTH * CPC_SCREEN_HEIGHT);
    a.drawSprites(px, by(10));
    // Pen 2 (sprite 0) wins over pen 1 (sprite 15).
    expect(px[by(10) * CPC_SCREEN_WIDTH + bx(10)]).toBe(a.asicPalette[18]);
  });

  it('magnifies the sprite by 2× when the magnification field is %10', () => {
    const a = unlockedAsic();
    // Sprite 0: one opaque pixel at (0, 0); mag byte 0x0A = X:%10 (2×), Y:%10.
    a.cpuWrite(SPRITE_PIXELS + 0, 0x01);
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 0, 10);
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 2, 10);
    a.cpuWrite(SPRITE_ATTRS + (0 << 3) + 4, 0x0A);   // bits 3:2 = 10 (x 2×), bits 1:0 = 10 (y 2×)
    a.cpuWrite(0x2400 + (17 * 2), 0xF0);

    const px = new Uint32Array(CPC_SCREEN_WIDTH * CPC_SCREEN_HEIGHT);
    // 2×2 magnified: active rows 10 and 11, columns 10 and 11 should be lit.
    a.drawSprites(px, by(10));
    a.drawSprites(px, by(11));
    const expected = a.asicPalette[17];
    expect(px[by(10) * CPC_SCREEN_WIDTH + bx(10)]).toBe(expected);
    expect(px[by(10) * CPC_SCREEN_WIDTH + bx(11)]).toBe(expected);
    expect(px[by(11) * CPC_SCREEN_WIDTH + bx(10)]).toBe(expected);
    expect(px[by(11) * CPC_SCREEN_WIDTH + bx(11)]).toBe(expected);
    // Outside the 2×2 box stays cleared.
    expect(px[by(10) * CPC_SCREEN_WIDTH + bx(12)]).toBe(0);
    expect(px[by(12) * CPC_SCREEN_WIDTH + bx(10)]).toBe(0);
  });

  it('draws every pixel on the last framebuffer scanline (bufferY = height-1)', () => {
    // The buffer-overrun guard must reject only out-of-range rows, not clip the
    // final valid scanline. Two adjacent opaque pixels on row height-1 must both
    // render — the bug dropped everything past bufferX 0 on the last row.
    const a = unlockedAsic();
    const lastY = CPC_SCREEN_HEIGHT - 1;               // 271
    const activeY = lastY - CPC_BORDER_TOP;            // sprite Y that lands on row 271
    a.cpuWrite(SPRITE_PIXELS + (0 << 8) + 0, 0x01);   // sprite 0, row 0, col 0 → pen 1
    a.cpuWrite(SPRITE_PIXELS + (0 << 8) + 1, 0x01);   // row 0, col 1 → pen 1
    a.cpuWrite(SPRITE_ATTRS + 0, 10);                 // X lo
    a.cpuWrite(SPRITE_ATTRS + 1, 0);                  // X hi
    a.cpuWrite(SPRITE_ATTRS + 2, activeY & 0xFF);     // Y lo
    a.cpuWrite(SPRITE_ATTRS + 3, (activeY >> 8) & 0xFF); // Y hi
    a.cpuWrite(SPRITE_ATTRS + 4, 0x05);               // mag 1×1
    a.cpuWrite(0x2400 + (17 * 2), 0xF0);              // pen 1 → red
    a.cpuWrite(0x2400 + (17 * 2) + 1, 0x00);

    const px = new Uint32Array(CPC_SCREEN_WIDTH * CPC_SCREEN_HEIGHT);
    a.drawSprites(px, lastY);
    const expected = a.asicPalette[17];
    expect(px[lastY * CPC_SCREEN_WIDTH + bx(10)]).toBe(expected);
    expect(px[lastY * CPC_SCREEN_WIDTH + bx(11)]).toBe(expected);
  });

  it('does nothing while locked', () => {
    const a = new Asic();   // locked
    const px = new Uint32Array(CPC_SCREEN_WIDTH * CPC_SCREEN_HEIGHT);
    a.drawSprites(px, 0);
    // Every pixel stays zero.
    expect(px.every(v => v === 0)).toBe(true);
  });
});

describe('Asic raster interrupt (Plus programmable scanline IRQ)', () => {
  it('uses the legacy 52-line flyback while rasterInterruptLine === 0', () => {
    const a = unlockedAsic();
    a.rasterInterruptLine = 0;
    for (let i = 0; i < 51; i++) a.onHSync();
    expect(a.interruptRequested).toBe(false);
    a.onHSync();
    expect(a.interruptRequested).toBe(true);
  });

  it('suppresses the 52-line flyback and fires at the programmed scanline', () => {
    const a = unlockedAsic();
    a.beginFrame(new Uint32Array(1));
    a.rasterInterruptLine = 100;
    // The compared line is the CRTC's (row << 3) | raster, 0 on the frame's
    // first line (cpctech, "Furthur ASIC Information"), and the interrupt comes
    // at the end of that line ("Arnold V" 2.4): line N is the (N+1)th HSYNC.
    // The 52-line counter wraps once in the first 100 HSYNCs, but does not
    // interrupt while a raster interrupt line is set.
    for (let i = 0; i < 100; i++) {
      a.onHSync();
      expect(a.interruptRequested).toBe(false);
    }
    a.onHSync();   // 101st HSYNC — frameLine reaches 100
    expect(a.interruptRequested).toBe(true);
  });

  it('resets the per-frame scanline counter at beginFrame', () => {
    const a = unlockedAsic();
    a.rasterInterruptLine = 50;
    a.beginFrame(new Uint32Array(1));
    for (let i = 0; i < 50; i++) a.onHSync();
    expect(a.interruptRequested).toBe(false);
    a.onHSync();   // 51st since beginFrame — frameLine reaches 50
    expect(a.interruptRequested).toBe(true);
  });

  it('leaves the 52-line counter wrapping normally when the line coincides with the wrap', () => {
    // Line 51 ends with the 52nd HSYNC, which takes the counter from 51 to 0.
    // The acknowledge then clears bit 5 of 0. One line early it would clear
    // bit 5 of 51 instead, leaving 19 and moving every later 52-line interrupt:
    // Burnin' Rubber's title screen has its bands flicker when that happens.
    const a = unlockedAsic();
    a.beginFrame(new Uint32Array(1));
    a.rasterInterruptLine = 51;
    for (let i = 0; i < 52; i++) a.onHSync();
    expect(a.interruptRequested).toBe(true);
    expect(a.rasterCount).toBe(0);
    a.acknowledgeInterrupt();
    expect(a.rasterCount).toBe(0);
  });

  it('fires without touching the 52-line counter; the acknowledge clears its bit 5', () => {
    // cpctech, "Interrupts in the CPC+": bit 5 is reset when the interrupt is
    // acknowledged. After the HSYNC of line 40 the counter is 41 = 32 + 9.
    const a = unlockedAsic();
    a.beginFrame(new Uint32Array(1));
    a.rasterInterruptLine = 40;
    for (let i = 0; i < 41; i++) a.onHSync();
    expect(a.interruptRequested).toBe(true);
    expect(a.rasterCount).toBe(41);
    a.acknowledgeInterrupt();
    expect(a.interruptRequested).toBe(false);
    expect(a.rasterCount).toBe(9);
  });

  it('resumes 52-line interrupts in step when the line goes back to 0', () => {
    // Acknowledged at counter 11 (bit 5 already clear), the counter carries on:
    // the next 52-line interrupt is still the 52nd HSYNC.
    const a = unlockedAsic();
    a.beginFrame(new Uint32Array(1));
    a.rasterInterruptLine = 10;
    for (let i = 0; i < 11; i++) a.onHSync();
    a.acknowledgeInterrupt();
    a.rasterInterruptLine = 0;
    for (let i = 11; i < 51; i++) a.onHSync();
    expect(a.interruptRequested).toBe(false);
    a.onHSync();
    expect(a.interruptRequested).toBe(true);
  });

  it('compares 8 bits, so line 10 also interrupts at line 266', () => {
    // CPCWiki, "ASIC", "Programmable raster interrupt".
    const a = unlockedAsic();
    a.beginFrame(new Uint32Array(1));
    a.rasterInterruptLine = 10;
    const fired: number[] = [];
    for (let line = 0; line < 312; line++) {
      a.onHSync();
      if (a.interruptRequested) { fired.push(line); a.acknowledgeInterrupt(); }
    }
    expect(fired).toEqual([10, 266]);
  });

  it('keeps an interrupt that is still waiting when the line is reprogrammed', () => {
    const a = unlockedAsic();
    a.beginFrame(new Uint32Array(1));
    a.rasterInterruptLine = 5;
    for (let i = 0; i < 6; i++) a.onHSync();
    a.rasterInterruptLine = 200;
    a.onHSync();
    a.onVSyncResync();
    expect(a.interruptRequested).toBe(true);
  });

  it('restarts the 52-line counter at VSYNC without its interrupt while a line is set', () => {
    // At 40 (bit 5 set) a CPC interrupts and restarts the count. With a raster
    // interrupt line set the count restarts and no interrupt is requested.
    for (const [sl, requested] of [[200, false], [0, true]] as const) {
      const a = unlockedAsic();
      a.beginFrame(new Uint32Array(1));
      a.rasterInterruptLine = sl;
      for (let i = 0; i < 40; i++) a.onHSync();
      a.onVSyncResync();
      expect(a.interruptRequested).toBe(requested);
      expect(a.rasterCount).toBe(0);
    }
  });

  it('gives the raster vector, and sets DCSR bit 7 when it is acknowledged', () => {
    // "Arnold V" specification, section 2.7: bit D7 is set if the last interrupt
    // acknowledge cycle was for a raster interrupt.
    const a = unlockedAsic();
    a.beginFrame(new Uint32Array(1));
    a.interruptVectorBase = 0x40;
    a.rasterInterruptLine = 1;
    a.onHSync();
    expect(a.registerPage[0x2C0F] & 0x80).toBe(0);
    a.onHSync();
    expect(a.interruptRequested).toBe(true);
    expect(a.registerPage[0x2C0F] & 0x80, 'not acknowledged yet').toBe(0);
    expect(a.interruptVector()).toBe(0x46);
    a.acknowledgeInterrupt();
    expect(a.interruptRequested).toBe(false);
    expect(a.registerPage[0x2C0F] & 0x80).toBe(0x80);
  });

  it('is cleared by bit 4 of the mode and ROM enable register', () => {
    const a = unlockedAsic();
    a.beginFrame(new Uint32Array(1));
    a.rasterInterruptLine = 1;
    a.onHSync(); a.onHSync();
    expect(a.interruptRequested).toBe(true);
    a.write(0x90);
    expect(a.interruptRequested).toBe(false);
    a.onHSync();
    expect(a.interruptRequested).toBe(false);
  });

  it('still takes a new screen mode at each HSYNC', () => {
    const a = unlockedAsic();
    a.beginFrame(new Uint32Array(1));
    a.rasterInterruptLine = 100;
    a.write(0x80 | 2);
    expect(a.mode).toBe(1);
    a.onHSync();
    expect(a.mode).toBe(2);
  });

  it('is not disturbed by a write to the split-screen line register', () => {
    const a = unlockedAsic();
    a.beginFrame(new Uint32Array(1));
    a.rasterInterruptLine = 60;
    for (let i = 0; i < 40; i++) a.onHSync();
    a.cpuWrite(0x2801, 60);
    expect(a.splitLine).toBe(60);
    expect(a.rasterInterruptLine).toBe(60);
    expect(a.rasterCount).toBe(40);
    expect(a.interruptRequested).toBe(false);
    for (let i = 40; i < 60; i++) a.onHSync();
    expect(a.interruptRequested).toBe(false);
    a.onHSync();
    expect(a.interruptRequested).toBe(true);
  });

  it('falls back to legacy flyback when locked', () => {
    const a = new Asic();   // locked
    a.rasterInterruptLine = 100;    // would-be raster IRQ
    a.beginFrame(new Uint32Array(1));
    // Locked → legacy flyback at 52.
    for (let i = 0; i < 51; i++) a.onHSync();
    expect(a.interruptRequested).toBe(false);
    a.onHSync();
    expect(a.interruptRequested).toBe(true);
  });
});

describe('Asic soft scroll + split screen (applyScrollAndSplit)', () => {
  function lineAt(maRow: number): CrtcLine {
    return { maRow, ra: 0, hDisplayed: 40, vDisplay: true };
  }

  it('returns the line unchanged while locked', () => {
    const a = new Asic();   // locked
    const l = lineAt(0x1000);
    expect(a.applyScrollAndSplit(l)).toBe(l);
  });

  it('vertical soft scroll offsets the byte address, NOT maRow', () => {
    // Real hardware adds scrollLines<<11 to the byte address computed from
    // MA/RA, letting the carry ripple naturally into higher bits. MA itself
    // must stay untouched: gate-array.ts's address formula masks away MA
    // bits 10-11 (`ma & 0x3000` / `ma & 0x3FF`), so an offset added to MA
    // there would be silently dropped for scrollLines=1 and wrap into the wrong
    // 16K bank for scrollLines>=2.
    const a = unlockedAsic();
    a.scrollLines = 3;
    const l = lineAt(0x1000);
    const out = a.applyScrollAndSplit(l);
    expect(out.maRow).toBe(0x1000); // unchanged

    const seen: number[] = [];
    a.renderScanline(new Uint32Array(CPC_SCREEN_WIDTH), 100, out, (addr) => { seen.push(addr); return 0; });
    // Base byte address for ma=0x1000, ra=0: (0x1000&0x3000)<<2 = 0x4000.
    // scrollLines 3 adds 3<<11 = 0x1800 to that address (not to MA).
    expect(seen[0]).toBe(0x4000 + 0x1800);
  });

  it('a large scrollLines lets the carry ripple into the bank-select bits, like real hardware', () => {
    const a = unlockedAsic();
    a.scrollLines = 4; // 4<<11 = 0x2000 — pushes a carry into bit 13
    const out = a.applyScrollAndSplit(lineAt(0x1000));
    const seen: number[] = [];
    a.renderScanline(new Uint32Array(CPC_SCREEN_WIDTH), 100, out, (addr) => { seen.push(addr); return 0; });
    expect(seen[0]).toBe(0x4000 + 0x2000);
  });

  it('scrolls the lines below the split as well', () => {
    // "Arnold V" specification, section 2.5: the soft scroll affects the whole of
    // the main screen, regardless of the split screen facility.
    const a = unlockedAsic();
    a.splitLine = 10;
    a.splitStartAddress = 0x2000;                 // byte address &8000
    a.scrollLines = 3;
    a.beginFrame(new Uint32Array(1));
    for (let i = 0; i < 11; i++) { a.applyScrollAndSplit(lineAt(0x1000)); a.onHSync(); }
    const out = a.applyScrollAndSplit(lineAt(0x1000));
    const seen: number[] = [];
    a.renderScanline(new Uint32Array(CPC_SCREEN_WIDTH), 100, out, (addr) => { seen.push(addr); return 0; });
    expect(seen[0]).toBe(0x8000 + 3 * 0x800);
  });

  it('tracks the CRTC address as an offset from splitStartAddress past the split', () => {
    const a = unlockedAsic();
    a.splitLine = 50;
    a.splitStartAddress = 0x2000;
    a.beginFrame(new Uint32Array(1));
    // Drive the render loop's order: apply for the current frameLine, then
    // onHSync advances it. The CRTC's natural maRow grows 0x40 per scanline
    // here (arbitrary but monotonic).
    const results: Record<number, number> = {};
    for (let fl = 0; fl <= 55; fl++) {
      results[fl] = a.applyScrollAndSplit(lineAt(0x1000 + fl * 0x40)).maRow;
      a.onHSync();
    }
    // The split engages the line after splitLine and starts exactly at splitStartAddress.
    expect(results[51]).toBe(0x2000);
    // Later lines follow the CRTC delta: splitStartAddress + (fl-51)*0x40.
    expect(results[52]).toBe(0x2000 + 0x40);
    expect(results[55]).toBe(0x2000 + 4 * 0x40);
    // Before the split the address is untouched.
    expect(results[50]).toBe(0x1000 + 50 * 0x40);
  });

  it('does not apply the split before splitLine is reached', () => {
    const a = unlockedAsic();
    a.splitLine = 50;
    a.splitStartAddress = 0x2000;
    a.beginFrame(new Uint32Array(1));
    for (let i = 0; i < 20; i++) a.onHSync();
    const out = a.applyScrollAndSplit(lineAt(0x1234));
    expect(out.maRow).toBe(0x1234);
  });
});

// ── Phase 5: DMA sound ───────────────────────────────────────────────────────

/** DMA register file in ASIC RAM (offsets within registerPage). */
const DMA_CHAN_BASE = 0x2C00;
const DMA_DCSR = 0x2C0F;

describe('Asic DMA sound', () => {
  /** Wire an unlocked Asic to in-memory RAM and AY-register capture. */
  function wiredAsic(ram: Uint8Array): { asic: Asic; ayWrites: [number, number][] } {
    const a = unlockedAsic();
    const ayWrites: [number, number][] = [];
    a.readRam16 = (addr) => ram[addr & 0xFFFF] | ((ram[(addr + 1) & 0xFFFF] << 8));
    a.writeAy = (reg, val) => ayWrites.push([reg, val]);
    return { asic: a, ayWrites };
  }

  /** DMA instruction encoders — independent of the implementation.
   *  Top 4 bits = opcode: 0x0 LOAD, 0x1 PAUSE, 0x2 REPEAT, 0x4 control group. */
  const LOAD = (reg: number, data: number) => ((reg & 0x0F) << 8) | (data & 0xFF);
  const PAUSE = (n: number) => (0x1 << 12) | (n & 0x0FFF);
  const STOP = (0x4 << 12) | 0x20;
  const INT = (0x4 << 12) | 0x10;
  const REPEAT = (n: number) => (0x2 << 12) | (n & 0x0FFF);
  const LOOP = (0x4 << 12) | 0x01;

  /** An unlocked ASIC with `program` at &0000 on channel `channel`, enabled. */
  function running(program: number[], channel = 0) {
    const ram = new Uint8Array(0x10000);
    program.forEach((w, i) => { ram[i * 2] = w & 0xFF; ram[i * 2 + 1] = w >>> 8; });
    const w = wiredAsic(ram);
    w.asic.cpuWrite(DMA_DCSR, 1 << channel);
    return w;
  }

  it('LOAD writes the PSG register from RAM-instruction data', () => {
    const ram = new Uint8Array(0x10000);
    // Channel 0 source = 0x1000. Instruction: LOAD reg=5, data=0xAB.
    ram[0x1000] = LOAD(5, 0xAB) & 0xFF;
    ram[0x1001] = (LOAD(5, 0xAB) >>> 8) & 0xFF;
    const { asic, ayWrites } = wiredAsic(ram);

    // Program channel 0: source = 0x1000, prescaler = 0, then enable via DCSR.
    asic.cpuWrite(DMA_CHAN_BASE, 0x00);          // src lo
    asic.cpuWrite(DMA_CHAN_BASE + 1, 0x10);      // src hi
    asic.cpuWrite(DMA_CHAN_BASE + 2, 0x00);      // prescaler
    asic.cpuWrite(DMA_DCSR, 0x01);               // enable ch0

    asic.stepDma();
    expect(ayWrites).toEqual([[5, 0xAB]]);
    // Source advanced past the consumed 2-byte instruction.
    expect(asic.debugDma().channels[0].source).toBe(0x1002);
  });

  it('reads the DCSR at every address from &6C00 to &6C0F', () => {
    // Revised "Arnold V" specification: "DCSR is readable in the range 6c00-6c0f".
    const { asic } = running([PAUSE(9)], 1);
    asic.cpuWrite(DMA_CHAN_BASE + 4, 0x34);
    asic.cpuWrite(DMA_CHAN_BASE + 6, 0x12);
    expect([...asic.registerPage.subarray(DMA_CHAN_BASE, DMA_CHAN_BASE + 16)]).toEqual(new Array(16).fill(0x02));
    expect(asic.registerPage[DMA_CHAN_BASE + 16]).toBe(0);
  });

  it('LOOP goes back N times for REPEAT N, up to 4095', () => {
    // "Arnold V" specification, section 2.6: 0<N<=4095, and the block between
    // REPEAT and LOOP is executed N+1 times.
    for (const n of [1, 2047, 2048, 4095]) {
      const { asic, ayWrites } = running([REPEAT(n), LOAD(0, 1), LOOP, STOP]);
      for (let i = 0; i < 2 * 4096 + 2; i++) asic.stepDma();
      expect(ayWrites.length, `REPEAT ${n}`).toBe(n + 1);
      expect(asic.debugDma().channels[0].enabled, 'reached STOP').toBe(false);
    }
  });

  it('REPEAT 0 does nothing', () => {
    const { asic, ayWrites } = running([REPEAT(0), LOAD(0, 1), LOOP, STOP]);
    for (let i = 0; i < 10; i++) asic.stepDma();
    expect(ayWrites.length).toBe(1);
  });

  it('ignores the top bit of an instruction', () => {
    // cpctech, "Furthur ASIC Information": bit 3 of the opcode is not used.
    const { asic, ayWrites } = running([0x8000 | LOAD(5, 0xAB), 0x8000 | STOP, LOAD(6, 1)]);
    for (let i = 0; i < 4; i++) asic.stepDma();
    expect(ayWrites).toEqual([[5, 0xAB]]);
  });

  it('PAUSE holds the channel for N ticks before the next instruction', () => {
    const ram = new Uint8Array(0x10000);
    // PAUSE 3, then LOAD reg 0 with 0x42.
    ram[0x0000] = PAUSE(3) & 0xFF; ram[0x0001] = (PAUSE(3) >>> 8) & 0xFF;
    ram[0x0002] = LOAD(0, 0x42) & 0xFF; ram[0x0003] = (LOAD(0, 0x42) >>> 8) & 0xFF;
    const { asic, ayWrites } = wiredAsic(ram);
    asic.cpuWrite(DMA_CHAN_BASE, 0x00);
    asic.cpuWrite(DMA_CHAN_BASE + 1, 0x00);
    asic.cpuWrite(DMA_DCSR, 0x01);

    asic.stepDma();   // consumes PAUSE 3
    expect(ayWrites).toEqual([]);
    asic.stepDma();   // tick 1 of 3
    asic.stepDma();   // tick 2 of 3
    asic.stepDma();   // tick 3 of 3 — channel unpaused, but no instruction yet
    expect(ayWrites).toEqual([]);
    asic.stepDma();   // LOAD fires
    expect(ayWrites).toEqual([[0, 0x42]]);
  });

  it('PAUSE scales by the channel prescaler: N x (PPR+1) ticks', () => {
    // With PPR=1, PAUSE 3 must hold for 3 x (1+1) = 6 ticks, not 3 — DMA
    // soundtracks that set a non-zero prescaler otherwise play at the wrong
    // tempo (the wait was hardcoded to N ticks regardless of PPR).
    const ram = new Uint8Array(0x10000);
    ram[0x0000] = PAUSE(3) & 0xFF; ram[0x0001] = (PAUSE(3) >>> 8) & 0xFF;
    ram[0x0002] = LOAD(0, 0x42) & 0xFF; ram[0x0003] = (LOAD(0, 0x42) >>> 8) & 0xFF;
    const { asic, ayWrites } = wiredAsic(ram);
    asic.cpuWrite(DMA_CHAN_BASE, 0x00);
    asic.cpuWrite(DMA_CHAN_BASE + 1, 0x00);
    asic.cpuWrite(DMA_CHAN_BASE + 2, 0x01);  // prescaler (PPR) = 1
    asic.cpuWrite(DMA_DCSR, 0x01);

    asic.stepDma();          // consumes PAUSE 3 -> pauseLeft = 3*(1+1) = 6
    for (let i = 0; i < 5; i++) asic.stepDma();
    expect(ayWrites).toEqual([]);   // still paused after 5 of 6 ticks
    asic.stepDma();          // 6th tick — channel unpaused, no instruction yet
    expect(ayWrites).toEqual([]);
    asic.stepDma();          // LOAD fires
    expect(ayWrites).toEqual([[0, 0x42]]);
  });

  it('STOP disables the channel — subsequent cycles are no-ops', () => {
    const ram = new Uint8Array(0x10000);
    ram[0x0000] = STOP & 0xFF; ram[0x0001] = (STOP >>> 8) & 0xFF;
    ram[0x0002] = LOAD(0, 0x99) & 0xFF; ram[0x0003] = (LOAD(0, 0x99) >>> 8) & 0xFF;
    const { asic, ayWrites } = wiredAsic(ram);
    asic.cpuWrite(DMA_CHAN_BASE, 0x00);
    asic.cpuWrite(DMA_CHAN_BASE + 1, 0x00);
    asic.cpuWrite(DMA_DCSR, 0x01);

    asic.stepDma();   // STOP — channel disabled
    asic.stepDma();   // channel off — no instruction consumed
    expect(ayWrites).toEqual([]);
  });

  // The DCSR and the vectors, from the revised "Arnold V" specification: D6, D5
  // and D4 are the interrupts of channels 0, 1 and 2, and D2-D1 of the vector are
  // 10, 01 and 00 for them and 11 for the raster interrupt.
  const CHANNELS = [
    { channel: 0, bit: 0x40, vector: 4 },
    { channel: 1, bit: 0x20, vector: 2 },
    { channel: 2, bit: 0x10, vector: 0 },
  ];

  it.each(CHANNELS)('INT on channel $channel sets its own DCSR bit, vector and interrupt line', ({ channel, bit, vector }) => {
    const { asic } = running([INT], channel);
    asic.cpuWrite(0x2805, 0x41);
    asic.stepDma();
    expect(asic.registerPage[DMA_DCSR]).toBe(bit | (1 << channel));
    expect(asic.interruptRequested).toBe(true);
    expect(asic.interruptVector()).toBe(0x40 | vector);
  });

  it.each(CHANNELS)('a 1 in its DCSR bit clears channel $channel\'s interrupt, and no other bit does', ({ channel, bit }) => {
    const { asic } = running([INT], channel);
    asic.stepDma();
    asic.cpuWrite(DMA_DCSR, 0xF8 & ~bit);
    expect(asic.registerPage[DMA_DCSR]).toBe(bit);
    expect(asic.interruptRequested).toBe(true);
    asic.cpuWrite(DMA_DCSR, bit);
    expect(asic.registerPage[DMA_DCSR]).toBe(0);
    expect(asic.interruptRequested).toBe(false);
  });

  /** All four sources waiting at once. */
  function allWaiting(ivr: number): Asic {
    const { asic } = running([INT]);
    asic.cpuWrite(0x2805, ivr);
    asic.cpuWrite(DMA_DCSR, 0x07);
    asic.stepDma();
    asic.beginFrame(new Uint32Array(1));
    asic.rasterInterruptLine = 1;
    asic.onHSync(); asic.onHSync();
    return asic;
  }

  it('answers the raster interrupt first, then channels 2, 1 and 0', () => {
    const asic = allWaiting(0x40);                // IVR bit 0 clear: cleared as they are answered
    const answered: number[] = [];
    while (asic.interruptRequested) {
      answered.push(asic.interruptVector());
      asic.acknowledgeInterrupt();
    }
    expect(answered).toEqual([0x46, 0x40, 0x42, 0x44]);
  });

  it('keeps a DMA interrupt waiting through the raster one, until the DCSR clears it', () => {
    const asic = allWaiting(0x41);                // IVR bit 0 set: software clears them
    asic.acknowledgeInterrupt();
    expect(asic.registerPage[DMA_DCSR]).toBe(0x80 | 0x70 | 0x07);
    expect(asic.interruptRequested, 'the channels are still waiting').toBe(true);
    asic.acknowledgeInterrupt();
    expect(asic.registerPage[DMA_DCSR], 'the last one was not the raster').toBe(0x70 | 0x07);
    expect(asic.interruptRequested).toBe(true);
    asic.cpuWrite(DMA_DCSR, 0x70);
    expect(asic.interruptRequested).toBe(false);
  });

  it('powers on without clearing DMA interrupts by itself', () => {
    const { asic } = running([INT]);
    asic.stepDma();
    asic.acknowledgeInterrupt();
    expect(asic.registerPage[DMA_DCSR] & 0x40).toBe(0x40);
  });

  it('stepDma is a no-op while locked', () => {
    const a = new Asic();   // locked
    const ram = new Uint8Array(0x10000).fill(0xFF);
    const ayWrites: [number, number][] = [];
    a.readRam16 = (addr) => ram[addr & 0xFFFF] | (ram[(addr + 1) & 0xFFFF] << 8);
    a.writeAy = (reg, val) => ayWrites.push([reg, val]);
    a.stepDma();
    expect(ayWrites).toEqual([]);
  });
});
