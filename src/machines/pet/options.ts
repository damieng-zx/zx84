/**
 * PET hardware options: how much RAM a PET 2001 has, and the 64K board that
 * makes an 8032 an 8096. Read from the settings when the machine is prepared,
 * since RAM goes in with the power off.
 */

import type { SettingsView } from '@/machines/machine.ts';
import type { PetModel } from './models.ts';

/** The 2001 came with 4K (sold as the 2001-4) or 8K; the rest is expansion RAM. */
export const PET_RAM_CHOICES = ['4k', '8k', '16k', '32k'] as const;
export type PetRamChoice = typeof PET_RAM_CHOICES[number];

export const PET_RAM_BYTES: Readonly<Record<PetRamChoice, number>> = {
  '4k': 0x1000, '8k': 0x2000, '16k': 0x4000, '32k': 0x8000,
};

/** Where every PET's BASIC programs start. */
export const PET_BASIC_START = 0x0401;

/** Bytes of RAM fitted to `model`: the 2001's by the setting, else 32K. */
export function readPetRam(view: SettingsView, model: PetModel): number {
  if (model !== 'pet2001') return 0x8000;
  const raw = view.get<string>('pet-ram', '8k');
  return PET_RAM_BYTES[raw as PetRamChoice] ?? PET_RAM_BYTES['8k'];
}

export function readPet64K(view: SettingsView, model: PetModel): boolean {
  return model === 'pet8032' && view.get('pet-64k-board', false);
}

/** The least RAM that holds a program ending at `end`, or null when none does
 *  (or `have` will do). A quarter of the space is left for what it works with. */
export function petRamFor(end: number, have: number): PetRamChoice | null {
  if (end <= have || end > 0x8000) return null;
  const want = Math.min(0x8000, Math.ceil(end * 1.25));
  return PET_RAM_CHOICES.find((c) => PET_RAM_BYTES[c] >= want) ?? '32k';
}
