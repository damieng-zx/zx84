/**
 * Commodore PET descriptor: pure metadata plus the machine factory.
 *
 * Imported only by `registry.ts`; stays headless-safe (no solid-js, no
 * reactive state).
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type { MachineDescriptor, MachineEntry, MachineUiCapabilities } from '@/machines/machine.ts';
import { CBM_UI } from '@/machines/shared/cbm/ui-capabilities.ts';
import type { MachineModel } from '@/models.ts';
import { petAddOns } from './add-ons.ts';
import { petScreen } from './constants.ts';
import { PET_BOARDS, PET_MODELS, isPetModel, petRomSize, petRomSources, type PetModel } from './models.ts';
import { PetMachine } from './pet-machine.ts';

function petUi(model: PetModel): MachineUiCapabilities {
  // The first BASIC has no disk commands, and its IEEE-488 code has faults that
  // Commodore's own drives needed the next ROMs to get past.
  const disk = PET_BOARDS[model].basic !== 1;
  return {
    ...CBM_UI,
    builtinDisk: disk,
    ...(disk ? { requires: { builtinDisk: 'pet-drive' } } : {}),
    driveModels: [{ value: '2031', label: '2031', title: 'A 1541 with an IEEE-488 port: .d64, .g64' }],
    defaultDriveModels: ['2031'],
    joystick: false,
    joystickPlayers: 1,
    mouseTypes: [],
    cartridge: false,
    bootCartridge: false,
    systemRomLabel: 'BASIC + editor + KERNAL + characters',
    soundChip: 'CB2',
    statusLeds: disk ? ['kbd', 'load', 'dsk', 'chip', 'text'] : ['kbd', 'load', 'chip', 'text'],
    peripherals: petAddOns(model),
    typedCharacters: true,
    memoryRegions: [
      { value: 'rom-basic', label: 'BASIC ROM' },
      { value: 'rom-editor', label: 'Editor ROM' },
      { value: 'rom-kernal', label: 'KERNAL ROM' },
      { value: 'rom-chargen', label: 'Character ROM' },
      { value: 'screen', label: 'Screen RAM', ram: true },
      ...(model === 'pet8032' ? [{ value: 'ram-64k', label: '64K RAM board', ram: true, needs: 'pet-64k-board' }] : []),
    ],
  };
}

export function petDescriptor(model: MachineModel): MachineDescriptor {
  const pet = isPetModel(model) ? model : 'pet3032';
  const { width, height, pixelAspectX, activeWidth, activeHeight, borderLeft, borderTop } = petScreen(PET_BOARDS[pet]);
  return {
    kind: 'pet',
    model,
    locale: 'uk',
    cpuFamily: 'm6502',
    screen: { width, height, pixelAspectX, activeWidth, activeHeight, borderLeft, borderTop },
    ui: petUi(pet),
  };
}

export const petEntry = {
  kind: 'pet',
  models: PET_MODELS,
  descriptor: petDescriptor,
  create(model: MachineModel, display: IScreenRenderer | null) { return new PetMachine(model as PetModel, display); },
  romSources(model: MachineModel) { return [...petRomSources(model as PetModel)]; },
  /** A whole set of ROMs has the same size as other machines' and other PETs',
   *  so it stays with the PET that is there. */
  detectModelForRom(data: Uint8Array, current: MachineModel): MachineModel | null {
    return isPetModel(current) && data.length === petRomSize(current) ? current : null;
  },
} satisfies MachineEntry;
