/**
 * Commodore PET models: four boards, sold under more names than that.
 *
 *  - `pet2001`  the PET 2001 of 1977: BASIC 1, the small graphics keyboard, a
 *               blue-white screen and 4K or 8K of RAM.
 *  - `pet3032`  the 3000 series of 1979 (in America the 2001-N): BASIC 2, a full
 *               size graphics keyboard, a green screen and 32K.
 *  - `pet4032`  the 4000 series with the 12" screen: BASIC 4 and a 6845.
 *  - `pet8032`  the 8000 series: BASIC 4, 80 columns and the business keyboard.
 *               With the 64K board fitted it is an 8096.
 */

import type { MachineModel } from '@/models.ts';

export type PetModel = 'pet2001' | 'pet3032' | 'pet4032' | 'pet8032';
export const PET_MODELS = ['pet2001', 'pet3032', 'pet4032', 'pet8032'] as const;

export const PET_NAMES: Readonly<Record<PetModel, string>> = {
  pet2001: 'Commodore PET 2001',
  pet3032: 'Commodore PET 3032',
  pet4032: 'Commodore PET 4032',
  pet8032: 'Commodore PET 8032',
};

export function isPetModel(model: MachineModel | string): model is PetModel {
  return (PET_MODELS as readonly string[]).includes(model);
}

/** What differs from board to board. */
export interface PetBoard {
  /** The BASIC in ROM: 1, 2 or 4. */
  readonly basic: 1 | 2 | 4;
  readonly columns: 40 | 80;
  /** A 6845 makes the video (else counters do). */
  readonly crtc: boolean;
  /** The PET 2001's own way with CA2 of the first PIA: low blanks the screen. */
  readonly blanks: boolean;
  /** The typewriter-style business keyboard, rather than the graphics one. */
  readonly business: boolean;
  /** The first model's white tube. */
  readonly white: boolean;
  /** The first character ROM has the capitals of its second half where every
   *  later one has the lower case, and the other way about: SHIFT gives the
   *  small letters. */
  readonly swappedCase: boolean;
}

export const PET_BOARDS: Readonly<Record<PetModel, PetBoard>> = {
  pet2001: { basic: 1, columns: 40, crtc: false, blanks: true, business: false, white: true, swappedCase: true },
  pet3032: { basic: 2, columns: 40, crtc: false, blanks: false, business: false, white: false, swappedCase: false },
  pet4032: { basic: 4, columns: 40, crtc: true, blanks: false, business: false, white: false, swappedCase: false },
  pet8032: { basic: 4, columns: 80, crtc: true, blanks: false, business: true, white: false, swappedCase: false },
};

/** One chip, or set of chips, of the firmware: where it goes in the address
 *  space (the character ROM is not in it) and its file on the ROM host. */
export interface PetRom {
  readonly label: string;
  readonly size: number;
  /** Null for the character ROM, which only the video sees. */
  readonly base: number | null;
  readonly source: string;
}

const CHARACTERS: PetRom = { label: 'Character ROM', size: 0x800, base: null, source: 'pet/characters-901447-10.rom' };

const editor = (source: string): PetRom => ({ label: 'Editor', size: 0x800, base: 0xE000, source });
const kernal = (source: string): PetRom => ({ label: 'KERNAL', size: 0x1000, base: 0xF000, source });

const BASIC4: PetRom = {
  label: 'BASIC', size: 0x3000, base: 0xB000, source: 'pet/basic4-901465-23-901465-20-901465-21.rom',
};
const KERNAL4 = kernal('pet/kernal4-901465-22.rom');

/** Each model's ROMs, in the order they lie in the system ROM image. The 4032
 *  and 8032 are the European 50 Hz ones. */
export const PET_ROMS: Readonly<Record<PetModel, readonly PetRom[]>> = {
  pet2001: [
    { label: 'BASIC', size: 0x2000, base: 0xC000, source: 'pet/basic1-901447-01-02-03-04.rom' },
    editor('pet/edit1g-901447-05.rom'),
    kernal('pet/kernal1-901447-06-07.rom'),
    CHARACTERS,
  ],
  pet3032: [
    { label: 'BASIC', size: 0x2000, base: 0xC000, source: 'pet/basic2-901465-01-02.rom' },
    editor('pet/edit2g-901447-24.rom'),
    kernal('pet/kernal2-901465-03.rom'),
    CHARACTERS,
  ],
  pet4032: [BASIC4, editor('pet/edit4g40-50hz-901498-01.rom'), KERNAL4, CHARACTERS],
  pet8032: [BASIC4, editor('pet/edit4b80-50hz-901474-04.rom'), KERNAL4, CHARACTERS],
};

export function petRomSources(model: PetModel): readonly string[] {
  return PET_ROMS[model].map((rom) => rom.source);
}

/** Where the ROM of socket `page` starts in the system ROM image. */
export function petRomOffset(model: PetModel, page: number): number {
  return PET_ROMS[model].slice(0, page).reduce((sum, rom) => sum + rom.size, 0);
}

export function petRomSize(model: PetModel): number { return petRomOffset(model, PET_ROMS[model].length); }
