/** The SC-3000's on-screen keyboard: 64 keys, as Sega gave them. */

import { describe, expect, it } from 'vitest';
import { SG_POWER_PLATE, SG_SCENE, sgCaps } from '@/machines/sg1000/ui/keyboard/layout.ts';
import { Sg1000Keyboard } from '@/machines/sg1000/sg1000-keyboard.ts';

const caps = sgCaps(true);

describe('SC-3000 on-screen keyboard', () => {
  it('has 64 keys, of which only RESET is outside the matrix', () => {
    expect(caps).toHaveLength(64);
    expect(new Set(caps.map(c => c.id)).size).toBe(64);
    expect(caps.filter(c => c.cells.length === 0).map(c => c.main)).toEqual(['RESET']);
    // Two SHIFTs share a switch, and nothing else does.
    expect(new Set(caps.flatMap(c => c.cells.map(String))).size).toBe(62);
  });

  it('puts every character on the switch that types it', () => {
    for (const cap of sgCaps(false)) {
      if (cap.main.length !== 1 || cap.style !== 'main') continue;
      const keyboard = new Sg1000Keyboard();
      keyboard.handleEvent({ code: '', key: cap.main, shift: false, ctrl: false, alt: false }, true);
      const [row, column] = cap.cells[0];
      expect(keyboard.readRow(row) & (1 << column), cap.main).toBe(0);
    }
  });

  const seconds = (exported: boolean) => sgCaps(exported).flatMap(c => c.second ?? []);

  it('has the kana where JIS X 6002 puts them', () => {
    expect(seconds(false).join('')).toBe('ヌフアウエオヤユヨワホヘー' + 'タテイスカンナニラセ゛゜' + 'チトシハキクマノリレケム' + 'ツサソヒコミモネルメロ');
  });

  it("has the letters the export machine's BASIC types with ENG/DIER'S held", () => {
    // Read from the BASIC Level III export cartridge's character set, 0xA0 to 0xCF.
    expect(seconds(true).slice(0, 13)).toEqual(['Â', 'Ǎ', 'Ê', 'Ě', 'Ë', 'Ē', 'Û', 'Ǔ', 'Ǐ', 'Ô', 'Ǒ', 'O̧', '£']);
    expect(seconds(true).slice(13, 25)).toEqual(['Á', 'À', 'É', 'È', 'Ñ', 'N̂', 'Ú', 'Ù', 'Ì', 'Ó', 'Ò', 'ϕ']);
    expect(seconds(true).slice(25, 37)).toEqual(['Ä', 'Å', 'Ã', 'Ā', 'α', 'β', 'θ', 'Ü', 'Í', 'Ï', 'Ö', 'Σ']);
    expect(seconds(true).slice(37)).toEqual(['μ', 'Λ', 'Ç', '¿', '¡', 'Æ', 'Ω', 'Ū', 'Î', 'Ī', 'Õ']);
  });

  it('has the calendar kanji on the Japanese caps only', () => {
    const last = (exported: boolean, ids: string) => [...ids].map(id => sgCaps(exported).find(c => c.id === id)!.graphics?.at(-1));
    expect(last(false, 'L;:UIOP@')).toEqual(['year', 'moon', 'sun', 'fire', 'water', 'wood', 'metal', 'earth']);
    expect(last(true, 'L;:UIOP@')).toEqual([undefined, undefined, undefined, 'circle', undefined, undefined, undefined, undefined]);
  });

  it('keeps every key inside the case and off its neighbours', () => {
    const boxes = [...caps.map(c => ({ id: c.id, ...c.box })), { id: 'power', ...SG_POWER_PLATE }];
    for (const [i, a] of boxes.entries()) {
      expect(a.x >= 0 && a.y >= 0 && a.x + a.width <= SG_SCENE.width && a.y + a.height <= SG_SCENE.height, a.id).toBe(true);
      for (const b of boxes.slice(i + 1)) {
        const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
        expect(apart, `${a.id} and ${b.id}`).toBe(true);
      }
    }
  });
});
