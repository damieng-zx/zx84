/**
 * Nick on its own, against the "Nick Chip Programmers Guide" (Enterprise
 * Technical Documentation, ep128.hu); section numbers below are the Guide's.
 * A line is 57 slots of 16 output pixels: 0-7 read the line parameter block
 * (LPB), 8-53 can display, 54-56 refresh the RAM. The frame shows slots 7-54.
 */

import { describe, it, expect } from 'vitest';
import { Nick, NICK_COLOURS } from '@/machines/enterprise/nick.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const VSYNC = 0, PIXEL = 1, ATTRIBUTE = 2, CH256 = 3, CH128 = 4, CH64 = 5, LPIXEL = 7;
const VRES = 0x10, VINT = 0x80, RELOAD = 0x01;
const COLOURS_256 = 3 << 5;

const RED = 0xFF0000FF, BLACK = 0xFF000000, WHITE = 0xFFFFFFFF;

interface Lpb { lines?: number; mode: number; flags?: number; lm?: number; rm?: number; ld1?: number; ld2?: number; palette?: number[] }

function putLpb(vram: Uint8Array, at: number, b: Lpb): void {
  const ld1 = b.ld1 ?? 0, ld2 = b.ld2 ?? 0;
  vram.set([
    (256 - (b.lines ?? 1)) & 0xFF, (b.mode << 1) | (b.flags ?? 0), b.lm ?? 63, b.rm ?? 0,
    ld1 & 0xFF, ld1 >> 8, ld2 & 0xFF, ld2 >> 8, ...(b.palette ?? [0, 0xFF, 0, 0, 0, 0, 0, 0]),
  ], at);
}

/** A Nick whose table, at 0, is these blocks. */
function nickWith(...lpbs: Lpb[]): { nick: Nick; vram: Uint8Array } {
  const vram = new Uint8Array(0x10000);
  lpbs.forEach((b, i) => putLpb(vram, i * 16, b));
  return { nick: new Nick(vram), vram };
}

const frame = new Uint32Array(768);
function line(nick: Nick): Uint32Array {
  nick.beginLine();
  nick.endLine(frame, 0);
  return frame.slice();
}
/** The first pixel of a slot. */
const slotX = (slot: number): number => (slot - 7) * 16;

describe('Nick colour table (12)', () => {
  it('weights red and green 4:2:1 out of 7 and blue 2:1 out of 3', () => {
    // 1/7 of 255 is 36.4, 2/7 is 72.9, 4/7 is 145.7; 1/3 is 85.
    expect(NICK_COLOURS[0x40]).toBe(0xFF000024);
    expect(NICK_COLOURS[0x08]).toBe(0xFF000049);
    expect(NICK_COLOURS[0x01]).toBe(0xFF000092);
    expect(NICK_COLOURS[0x80]).toBe(0xFF002400);
    expect(NICK_COLOURS[0x10]).toBe(0xFF004900);
    expect(NICK_COLOURS[0x02]).toBe(0xFF009200);
    expect(NICK_COLOURS[0x20]).toBe(0xFF550000);
    expect(NICK_COLOURS[0x04]).toBe(0xFFAA0000);
    expect(NICK_COLOURS[0x00]).toBe(BLACK);
    expect(NICK_COLOURS[0xFF]).toBe(WHITE);
  });
});

describe('Nick line parameter table (2, 4)', () => {
  it('runs each block for its count of lines, then the next, back to the base after RELOAD', () => {
    const { nick } = nickWith({ lines: 3, mode: PIXEL }, { lines: 2, mode: PIXEL }, { lines: 1, mode: PIXEL, flags: RELOAD });
    const seen: number[] = [];
    for (let i = 0; i < 8; i++) { nick.beginLine(); seen.push(nick.lptAddr); nick.endLine(null, 0); }
    expect(seen).toEqual([0, 0, 0, 0x10, 0x10, 0x20, 0, 0]);
  });

  it('takes a line count byte of 0 as 256 lines', () => {
    const { nick } = nickWith({ lines: 256, mode: PIXEL }, { mode: PIXEL, flags: RELOAD });
    for (let i = 0; i < 255; i++) line(nick);
    nick.beginLine();
    expect(nick.lptAddr).toBe(0);
    expect(nick.blockLinesLeft).toBe(1);
    nick.endLine(null, 0);
    nick.beginLine();
    expect(nick.lptAddr).toBe(0x10);
  });

  it('wraps from the last block of video RAM to the first', () => {
    const { nick, vram } = nickWith({ mode: PIXEL, flags: RELOAD });
    putLpb(vram, 0xFFF0, { mode: PIXEL });
    nick.writePort(2, 0xFF); nick.writePort(3, 0x0F); nick.writePort(3, 0x4F); nick.writePort(3, 0xCF);
    line(nick);
    nick.beginLine(); expect(nick.lptAddr).toBe(0xFFF0); nick.endLine(null, 0);
    nick.beginLine(); expect(nick.lptAddr).toBe(0);
  });

  it('shows a palette change in a running block on its next line, without restarting the block', () => {
    const { nick, vram } = nickWith({ lines: 3, mode: PIXEL, lm: 8, rm: 54, ld1: 0x1000 }, { mode: PIXEL, flags: RELOAD });
    expect(line(nick)[slotX(8)]).toBe(BLACK);
    vram[8] = 0x49;
    expect(line(nick)[slotX(8)]).toBe(RED);
    expect(nick.blockLinesLeft).toBe(1);
  });
});

describe('Nick base pointer registers (3, 13)', () => {
  const at = (nick: Nick): number => { nick.beginLine(); const a = nick.lptAddr; nick.endLine(null, 0); return a; };

  it('waits for RELOAD to use a base written in normal running', () => {
    const { nick, vram } = nickWith({ lines: 2, mode: PIXEL }, { mode: PIXEL, flags: RELOAD });
    putLpb(vram, 0xA120, { mode: PIXEL, flags: RELOAD });
    expect(at(nick)).toBe(0);
    nick.writePort(2, 0x12); nick.writePort(3, 0xCA);
    expect(nick.lptBase).toBe(0xA120);
    expect([at(nick), at(nick), at(nick)]).toEqual([0, 0x10, 0xA120]);
  });

  it('starts the new table on the next line after the forced reload sequence', () => {
    const { nick, vram } = nickWith({ lines: 200, mode: PIXEL, flags: RELOAD });
    putLpb(vram, 0xA120, { mode: PIXEL });
    at(nick);
    nick.beginLine();
    nick.writePort(2, 0x12); nick.writePort(3, 0x0A); nick.writePort(3, 0x4A); nick.writePort(3, 0xCA);
    nick.writePort(2, 0x55);                              // after the load: only for the next RELOAD
    expect(nick.lptAddr).toBe(0);                         // this line's block is read already
    nick.endLine(null, 0);
    expect([at(nick), at(nick)]).toEqual([0xA120, 0xA130]);
  });

  it('stays on the first block while bit 7 is clear, and on any block while bit 6 is', () => {
    const { nick } = nickWith({ mode: PIXEL }, { mode: PIXEL }, { mode: PIXEL });
    at(nick);
    nick.writePort(3, 0x40);
    expect([at(nick), at(nick), at(nick)]).toEqual([0x10, 0, 0]);
    nick.writePort(3, 0xC0);
    expect([at(nick), at(nick)]).toEqual([0, 0x10]);
    nick.writePort(3, 0x80);
    expect([at(nick), at(nick)]).toEqual([0x20, 0x20]);
  });

  it('repeats the four registers up to 0x8F', () => {
    const { nick } = nickWith({ mode: PIXEL, flags: RELOAD });
    nick.writePort(0x8D, 0x49);
    expect(nick.border).toBe(0x49);
  });
});

describe('Nick data pointers', () => {
  /** What LD1 and LD2 start each of a block's first three lines at. */
  function starts(mode: number, flags: number): { ld1: number[]; ld2: number[] } {
    const { nick } = nickWith({ lines: 3, mode, flags: flags | RELOAD, lm: 10, rm: 20, ld1: 0x1000, ld2: 0x0200 });
    const ld1: number[] = [], ld2: number[] = [];
    for (let i = 0; i < 3; i++) { nick.beginLine(); ld1.push(nick.ld1); ld2.push(nick.ld2); nick.endLine(null, 0); }
    return { ld1, ld2 };
  }

  it('PIXEL (7): VRES set runs on, two bytes a slot; clear repeats the line', () => {
    expect(starts(PIXEL, VRES).ld1).toEqual([0x1000, 0x1014, 0x1028]);
    expect(starts(PIXEL, 0).ld1).toEqual([0x1000, 0x1000, 0x1000]);
  });

  it('LPIXEL (7): one byte a slot', () => {
    expect(starts(LPIXEL, VRES).ld1).toEqual([0x1000, 0x100A, 0x1014]);
    expect(starts(LPIXEL, 0).ld1).toEqual([0x1000, 0x1000, 0x1000]);
  });

  it('ATTRIBUTE (9): the bitmap always runs on, the attributes only with VRES', () => {
    expect(starts(ATTRIBUTE, VRES)).toEqual({ ld1: [0x1000, 0x100A, 0x1014], ld2: [0x0200, 0x020A, 0x0214] });
    expect(starts(ATTRIBUTE, 0)).toEqual({ ld1: [0x1000, 0x1000, 0x1000], ld2: [0x0200, 0x020A, 0x0214] });
  });

  it.each([['CH256', CH256], ['CH128', CH128], ['CH64', CH64]])(
    '%s (8): the codes repeat and the font moves on one set a line', (_name, mode) => {
      expect(starts(mode, 0)).toEqual({ ld1: [0x1000, 0x1000, 0x1000], ld2: [0x0200, 0x0201, 0x0202] });
    });

  it('CH128 (8): the font holds 128 top lines, then 128 second lines', () => {
    const { nick, vram } = nickWith({ lines: 2, mode: CH128, flags: RELOAD, lm: 10, rm: 11, ld1: 0x1000, ld2: 0x4000 >> 7 });
    vram[0x1000] = 0x41;
    vram[0x4041] = 0x80;                                  // top: leftmost pixel
    vram[0x40C1] = 0x01;                                  // second: rightmost
    const top = line(nick), second = line(nick);
    expect([top[slotX(10)], top[slotX(10) + 15]]).toEqual([WHITE, BLACK]);
    expect([second[slotX(10)], second[slotX(10) + 15]]).toEqual([BLACK, WHITE]);
  });
});

describe('Nick margins (5)', () => {
  /** The colours of the frame's 48 slots, in runs of [colour, slots]. */
  function runs(lm: number, rm: number, mode = LPIXEL): [number, number][] {
    const { nick, vram } = nickWith({ mode, flags: RELOAD | COLOURS_256, lm, rm, ld1: 0x1000 });
    vram.fill(0xFF, 0x1000, 0x1100);
    nick.writePort(1, 0x49);
    const px = line(nick);
    const out: [number, number][] = [];
    for (let x = 0; x < 768; x++) {
      const last = out[out.length - 1];
      if (last && last[0] === px[x]) last[1] += 1 / 16;
      else out.push([px[x], 1 / 16]);
    }
    return out;
  }

  it('displays from the left margin up to the right, border outside', () => {
    expect(runs(10, 52)).toEqual([[RED, 3], [WHITE, 42], [RED, 3]]);
  });

  it('is all border when the right margin is below the left, or the same', () => {
    expect(runs(40, 20)).toEqual([[RED, 48]]);
    expect(runs(20, 20)).toEqual([[RED, 48]]);
  });

  it('has data for 46 slots at most, and shows no border inside wider margins', () => {
    expect(runs(8, 54)).toEqual([[RED, 1], [WHITE, 46], [RED, 1]]);
    expect(runs(6, 63)).toEqual([[BLACK, 1], [WHITE, 46], [BLACK, 1]]);
  });

  it('holds a VSYNC line at the blanking level whatever the margins (10)', () => {
    expect(runs(63, 0, VSYNC)).toEqual([[BLACK, 48]]);
    expect(runs(6, 63, VSYNC)).toEqual([[BLACK, 48]]);
  });

  it('draws into the row it is given and nothing else', () => {
    const { nick } = nickWith({ mode: LPIXEL, flags: RELOAD, lm: 6, rm: 63 });
    const rows = new Uint32Array(768 * 3).fill(0x12345678);
    nick.beginLine();
    nick.endLine(rows, 768);
    expect(rows.subarray(0, 768).every(p => p === 0x12345678)).toBe(true);
    expect(rows.subarray(768, 1536).includes(0x12345678)).toBe(false);
    expect(rows.subarray(1536).every(p => p === 0x12345678)).toBe(true);
  });
});

describe('Nick FIXBIAS (6)', () => {
  it('gives palette entries 8-15 its low five bits above their own low three', () => {
    // 16 colours, byte 0x02: pixel 0 is b1,b5,b3,b7 = 1000, entry 8.
    const { nick, vram } = nickWith({ mode: LPIXEL, flags: RELOAD | (2 << 5), lm: 10, rm: 11, ld1: 0x1000 });
    vram[0x1000] = 0x02;
    nick.writePort(0, 0xE9);                              // bias 01001: colour 0x48
    expect(line(nick)[slotX(10)]).toBe(NICK_COLOURS[0x48]);
    vram[0x1000] = 0xAB;                                  // pixel 0 all ones (15), pixel 1 only b0 (8)
    const px = line(nick);
    expect(px[slotX(10)]).toBe(NICK_COLOURS[0x4F]);
    expect(px[slotX(10) + 8]).toBe(NICK_COLOURS[0x48]);
  });
});

describe('Nick display slots (6-9)', () => {
  const C2 = 0, C4 = 1 << 5, C16 = 2 << 5, C256 = COLOURS_256;
  /** Flags in the top bits of the margins. */
  const MSBALT = 0x80, LSBALT = 0x40, ALTIND0 = 0x80, ALTIND1 = 0x40;
  const DATA = 0x1000;
  /** A different colour for each entry; with a FIXBIAS of 0x1F, 8-15 are 0xF8-0xFF. */
  const PALETTE = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40];
  const ENTRY_COLOURS = [...PALETTE, 0xF8, 0xF9, 0xFA, 0xFB, 0xFC, 0xFD, 0xFE, 0xFF].map(c => NICK_COLOURS[c]);

  interface Slot { mode: number; colours?: number; left?: number; right?: number; ld1?: number; ld2?: number; at?: Record<number, number>; slots?: number }

  function setUp(s: Slot): Nick {
    const { nick, vram } = nickWith({
      mode: s.mode, flags: RELOAD | (s.colours ?? C2), lm: 10 | (s.left ?? 0), rm: (10 + (s.slots ?? 1)) | (s.right ?? 0),
      ld1: s.ld1 ?? DATA, ld2: s.ld2, palette: PALETTE,
    });
    for (const [a, byte] of Object.entries(s.at ?? {})) vram[Number(a)] = byte;
    nick.writePort(0, 0x1F);
    return nick;
  }
  /** The slot's 16 pixels. */
  const pixels = (s: Slot): number[] => [...line(setUp(s)).subarray(slotX(10), slotX(10) + 16)];
  /** The same as palette entries, a hex digit each. */
  const entries = (s: Slot): string => pixels(s).map(p => ENTRY_COLOURS.indexOf(p).toString(16)).join('');

  describe('colour modes', () => {
    // 0x1B = 00011011 and 0x2D = 00101101.
    // 4 colours, b3b7 b2b6 b1b5 b0b4: 10 00 10 11 and 10 10 01 10.
    // 16 colours, b1b5b3b7 b0b4b2b6: 1010 1100 and 0110 1010.
    const at = { [DATA]: 0x1B, [DATA + 1]: 0x2D };

    it.each([
      ['2', C2, '0001101100101101'],
      ['4', C4, '2200223322221122'],
      ['16', C16, 'aaaacccc6666aaaa'],
    ])('PIXEL in %s colours draws two bytes', (_n, colours, expected) => {
      expect(entries({ mode: PIXEL, colours, at })).toBe(expected);
    });

    it.each([
      ['2', C2, '0000001111001111'],
      ['4', C4, '2222000022223333'],
      ['16', C16, 'aaaaaaaacccccccc'],
    ])('LPIXEL in %s colours draws one byte twice as wide', (_n, colours, expected) => {
      expect(entries({ mode: LPIXEL, colours, at })).toBe(expected);
    });

    it('256 colours puts the byte out as the colour, whatever the palette', () => {
      const a = NICK_COLOURS[0x1B], b = NICK_COLOURS[0x2D];
      expect(pixels({ mode: PIXEL, colours: C256, at })).toEqual([...Array(8).fill(a), ...Array(8).fill(b)]);
      expect(pixels({ mode: LPIXEL, colours: C256, at })).toEqual(Array(16).fill(a));
    });

    it('takes each 4-colour pixel from b3,b7 b2,b6 b1,b5 b0,b4', () => {
      const seen = [7, 6, 5, 4, 3, 2, 1, 0].map(b => entries({ mode: LPIXEL, colours: C4, at: { [DATA]: 1 << b } }));
      expect(seen).toEqual([
        '1111000000000000', '0000111100000000', '0000000011110000', '0000000000001111',
        '2222000000000000', '0000222200000000', '0000000022220000', '0000000000002222',
      ]);
    });

    it('takes each 16-colour pixel from b1,b5,b3,b7 b0,b4,b2,b6', () => {
      const seen = [7, 6, 5, 4, 3, 2, 1, 0].map(b => entries({ mode: LPIXEL, colours: C16, at: { [DATA]: 1 << b } }));
      expect(seen).toEqual([
        '1111111100000000', '0000000011111111', '4444444400000000', '0000000044444444',
        '2222222200000000', '0000000022222222', '8888888800000000', '0000000088888888',
      ]);
    });

    it('goes on through the line in the order of the data', () => {
      const px = line(setUp({ mode: LPIXEL, colours: C16, slots: 2, at: { [DATA]: 0x80, [DATA + 1]: 0x20 } }));
      expect(ENTRY_COLOURS.indexOf(px[slotX(10)])).toBe(1);
      expect(ENTRY_COLOURS.indexOf(px[slotX(11)])).toBe(4);
    });
  });

  describe('MSBALT and LSBALT (7)', () => {
    // 0xB3 = 10110011 has both bits set, 0x12 = 00010010 neither.
    it.each([
      ['neither', 0, '1011001100010010'],
      ['MSBALT', MSBALT, '2233223300010010'],
      ['LSBALT', LSBALT, '5455445400010010'],
      ['both', MSBALT | LSBALT, '6677667600010010'],
    ])('PIXEL with %s', (_n, left, expected) => {
      expect(entries({ mode: PIXEL, left, at: { [DATA]: 0xB3, [DATA + 1]: 0x12 } })).toBe(expected);
    });

    it('each looks at its own bit only', () => {
      const at = { [DATA]: 0x81 & ~0x01, [DATA + 1]: 0x81 & ~0x80 };   // 10000000 00000001
      expect(entries({ mode: PIXEL, left: MSBALT, at })).toBe('2222222200000001');
      expect(entries({ mode: PIXEL, left: LSBALT, at })).toBe('1000000044444444');
    });

    it('LPIXEL has them too', () => {
      expect(entries({ mode: LPIXEL, left: MSBALT | LSBALT, at: { [DATA]: 0xB3 } })).toBe('6666777766667766');
    });

    it.each([['PIXEL', PIXEL], ['LPIXEL', LPIXEL]])('%s ignores them in 4, 16 and 256 colours', (_n, mode) => {
      // 0x83 = 10000011: 01 00 10 10 in 4 colours, 1001 1000 in 16.
      const at = { [DATA]: 0x83, [DATA + 1]: 0x83 }, left = MSBALT | LSBALT;
      expect(entries({ mode, colours: C4, left, at })).toBe(mode === PIXEL ? '1100222211002222' : '1111000022222222');
      expect(entries({ mode, colours: C16, left, at })).toBe(mode === PIXEL ? '9999888899998888' : '9999999988888888');
      expect(pixels({ mode, colours: C256, left, at })).toEqual(Array(16).fill(NICK_COLOURS[0x83]));
    });

    it('the pixel modes ignore the character flags', () => {
      expect(entries({ mode: PIXEL, right: ALTIND0 | ALTIND1, at: { [DATA]: 0xC1, [DATA + 1]: 0xC1 } })).toBe('1100000111000001');
    });
  });

  describe('ATTRIBUTE (9)', () => {
    const at = { [DATA]: 0x2D, 0x2000: 0xA1 };            // background 2, foreground 13; 10100001

    it('draws 0 bits in the high four bits\' entry and 1 bits in the low four\'s', () => {
      expect(entries({ mode: ATTRIBUTE, ld2: 0x2000, at })).toBe('dd22dd22222222dd');
      expect(entries({ mode: ATTRIBUTE, ld2: 0x2000, at: { ...at, [DATA]: 0xF0 } })).toBe('00ff00ffffffff00');
    });

    it('ignores all four ALT flags', () => {
      expect(entries({ mode: ATTRIBUTE, ld2: 0x2000, at, left: MSBALT | LSBALT, right: ALTIND0 | ALTIND1 })).toBe('dd22dd22222222dd');
    });
  });

  describe('character modes (8)', () => {
    // LD2 of 0xFF45 above code 0xC5: its low 8, 9 and 10 bits are 0x45, 0x145 and 0x345.
    const modes: [string, number, number][] = [
      ['CH256', CH256, 0x45C5], ['CH128', CH128, 0xA2C5], ['CH64', CH64, 0xD145],
    ];

    describe.each(modes)('%s', (_n, mode, font) => {
      const ch = (colours: number, byte: number, right = 0, left = 0): Slot =>
        ({ mode, colours, left, right, ld2: 0xFF45, at: { [DATA]: 0xC5, [font]: byte } });

      it('finds its font byte, and draws it in each colour mode', () => {
        expect(entries(ch(C2, 0x1B))).toBe('0000001111001111');
        expect(entries(ch(C4, 0x1B))).toBe('2222000022223333');
        expect(entries(ch(C16, 0x1B))).toBe('aaaaaaaacccccccc');
        expect(pixels(ch(C256, 0x1B))).toEqual(Array(16).fill(NICK_COLOURS[0x1B]));
      });

      it('has ALTIND1 look at code bit 7 and ALTIND0 at bit 6', () => {
        // The same font byte, 10000001, for codes with the bits 00, 01, 10 and 11.
        const nick = (code: number, right: number): string => {
          const low = mode === CH256 ? code : mode === CH128 ? code & 0x7F : code & 0x3F;
          const base = mode === CH256 ? 0x4500 : mode === CH128 ? 0xA280 : 0xD140;
          return entries({ mode, right, ld2: 0xFF45, at: { [DATA]: code, [base + low]: 0x81 } });
        };
        const plain = '1100000000000011', pair2 = '3322222222222233', pair4 = '5544444444444455', pair6 = '7766666666666677';
        const all = (right: number): string[] => [0x05, 0x45, 0x85, 0xC5].map(code => nick(code, right));
        expect(all(0)).toEqual([plain, plain, plain, plain]);
        expect(all(ALTIND1)).toEqual([plain, plain, pair2, pair2]);
        expect(all(ALTIND0)).toEqual([plain, pair4, plain, pair4]);
        expect(all(ALTIND0 | ALTIND1)).toEqual([plain, pair4, pair2, pair6]);
      });

      it('ignores ALTIND0 and ALTIND1 in 4, 16 and 256 colours', () => {
        const right = ALTIND0 | ALTIND1;
        expect(entries(ch(C4, 0x1B, right))).toBe('2222000022223333');
        expect(entries(ch(C16, 0x1B, right))).toBe('aaaaaaaacccccccc');
        expect(pixels(ch(C256, 0x1B, right))).toEqual(Array(16).fill(NICK_COLOURS[0x1B]));
      });

      it('ignores MSBALT and LSBALT', () => {
        expect(entries(ch(C2, 0x81, 0, MSBALT | LSBALT))).toBe('1100000000000011');
      });
    });
  });

  it('draws the unused mode 6 black and moves LD1 a byte a slot', () => {
    const nick = setUp({ mode: 6, colours: C256, slots: 3, at: { [DATA]: 0xFF, [DATA + 2]: 0x77 } });
    nick.writePort(1, 0x49);
    const px = line(nick);
    expect(px.subarray(slotX(10), slotX(13)).every(p => p === BLACK)).toBe(true);
    expect([nick.ld1, nick.dataBus]).toEqual([DATA + 3, 0x77]);
  });

  // The table itself is at 0, so the byte after 0xFFFF is its line count, 0xFF for one line.
  it('wraps LD1 and LD2 from 0xFFFF to 0', () => {
    expect(entries({ mode: PIXEL, ld1: 0xFFFF, at: { 0xFFFF: 0x80 } })).toBe('1000000011111111');
    const after = (s: Slot): number[] => { const nick = setUp(s); line(nick); return [nick.ld1, nick.ld2]; };
    expect(after({ mode: PIXEL, ld1: 0xFFFF, ld2: 0x2000 })).toEqual([0x0001, 0x2000]);
    expect(after({ mode: LPIXEL, ld1: 0xFFFF, ld2: 0x2000 })).toEqual([0x0000, 0x2000]);
    expect(after({ mode: ATTRIBUTE, ld1: 0xFFFF, ld2: 0xFFFF, slots: 2 })).toEqual([0x0001, 0x0001]);
    expect(after({ mode: CH64, ld1: 0xFFFF, ld2: 0xFFFF })).toEqual([0x0000, 0xFFFF]);
  });

  it.each([
    ['PIXEL', PIXEL, DATA + 4, 0x2000, 0x14],
    ['LPIXEL', LPIXEL, DATA + 2, 0x2000, 0x12],
    ['ATTRIBUTE', ATTRIBUTE, DATA + 2, 0x2002, 0x22],
    ['CH256', CH256, DATA + 2, 0x2000, 0x33],
  ])('%s with no row still moves the pointers and leaves the last byte on the bus', (_n, mode, ld1, ld2, bus) => {
    // LD2 of 0x2000 loses its high bits in CH256: code 0x12 is at 0x0012.
    const at = { [DATA]: 0x11, [DATA + 1]: 0x12, [DATA + 2]: 0x13, [DATA + 3]: 0x14, 0x2000: 0x21, 0x2001: 0x22, 0x0012: 0x33 };
    for (const row of [null, new Uint32Array(768)]) {
      const nick = setUp({ mode, ld2: 0x2000, slots: 2, at });
      nick.beginLine();
      nick.endLine(row, 0);
      expect([nick.ld1, nick.ld2, nick.dataBus]).toEqual([ld1, ld2, bus]);
    }
  });
});

describe('Nick VINT (11)', () => {
  it('holds the output for the whole block, and across two VINT blocks in a row', () => {
    const { nick } = nickWith(
      { mode: PIXEL }, { lines: 2, mode: PIXEL, flags: VINT }, { mode: PIXEL, flags: VINT }, { mode: PIXEL, flags: RELOAD },
    );
    const seen: [number, boolean][] = [];
    let n = 0;
    nick.onInterrupt = (on) => seen.push([n, on]);
    for (; n < 10; n++) line(nick);
    expect(seen).toEqual([[1, true], [4, false], [6, true], [9, false]]);
  });
});

describe('Nick saved state', () => {
  const load = (nick: Nick, bytes: Uint8Array): void => nick.loadState(new StateReader(bytes));

  it('carries on from the middle of a block with a forced reload pending', () => {
    const table: Lpb[] = [{ lines: 5, mode: CH64, flags: VINT, lm: 10, rm: 40, ld1: 0x1000, ld2: 0x80 }, { mode: PIXEL, flags: RELOAD }];
    const a = nickWith(...table), b = nickWith(...table);
    for (const v of [a.vram, b.vram]) for (let i = 0x1000; i < 0x4000; i++) v[i] = (i * 37) & 0xFF;
    a.nick.writePort(0, 0x15); a.nick.writePort(1, 0x49);
    line(a.nick); line(a.nick);
    a.nick.beginLine();
    a.nick.writePort(3, 0x00); a.nick.writePort(3, 0xC0);
    const w = new StateWriter();
    a.nick.saveState(w);
    load(b.nick, w.finish());
    expect(b.nick.interruptFlag).toBe(true);
    const ra = new Uint32Array(768), rb = new Uint32Array(768);
    a.nick.endLine(ra, 0); b.nick.endLine(rb, 0);
    expect(rb).toEqual(ra);
    for (let i = 0; i < 8; i++) {
      expect(line(b.nick)).toEqual(line(a.nick));
      expect(b.nick.lptAddr).toBe(a.nick.lptAddr);
    }
  });

  it('loads the 46-byte layout', () => {
    const vram = new Uint8Array(0x10000);
    putLpb(vram, 0x0230, { lines: 9, mode: CH128, flags: VINT, lm: 0x0B, rm: 0x33, ld1: 0x1234, ld2: 0x0080 });
    putLpb(vram, 0x0240, { mode: PIXEL, flags: RELOAD });
    const w = new StateWriter();
    w.u8(0x15); w.u8(0x49); w.u16(0x0200); w.u8(0xC0); w.u8(0);
    w.u16(0x0230); w.i32(4); w.u16(9);                    // four of nine lines to run
    w.bool(true); w.bool(false); w.bool(false);           // VINT, VRES, RELOAD
    w.u8(0); w.u8(CH128); w.u8(0x0B); w.u8(0x33);
    w.bool(false); w.bool(false); w.bool(true); w.bool(false);
    w.u16(0x1234); w.u16(0x0084);
    for (let i = 0; i < 16; i++) w.u8(i < 8 ? 0x10 + i : 0xA8 + i - 8);
    w.u8(0x5A);
    const bytes = w.finish();
    expect(bytes.length).toBe(46);
    const nick = new Nick(vram);
    load(nick, bytes);
    expect([nick.fixBias, nick.border, nick.lptBase, nick.port3]).toEqual([0x15, 0x49, 0x0200, 0xC0]);
    expect([nick.lptAddr, nick.blockLinesLeft, nick.ld1, nick.ld2, nick.videoMode, nick.dataBus])
      .toEqual([0x0230, 4, 0x1234, 0x0084, CH128, 0x5A]);
    expect(nick.interruptFlag).toBe(true);
    nick.beginLine();
    expect(nick.ld2).toBe(0x0085);                        // the sixth line of the block
    nick.endLine(null, 0);
    for (let i = 0; i < 3; i++) line(nick);
    nick.beginLine();
    expect(nick.lptAddr).toBe(0x0240);
  });

  it('refuses a version it does not know', () => {
    const { nick } = nickWith({ mode: PIXEL });
    expect(() => load(nick, Uint8Array.from([99, ...new Array(28).fill(0)]))).toThrow();
  });
});
