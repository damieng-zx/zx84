import type { MachineEntry, MachineLocale } from '@/machines/machine.ts';
import { DragonMachine } from './dragon-machine.ts';
import { Dragon64Machine } from './dragon64-machine.ts';
import type { MachineModel } from '@/models.ts';
import { dragonDescriptorFor } from './meta.ts';
import { dragonRomModel } from './memory.ts';

export const dragonEntry = {
  kind: 'dragon',
  models: ['dragon32', 'dragon64'] as const,
  descriptor: (model, locale?: MachineLocale) => dragonDescriptorFor(model, locale === 'us'),
  create: (model, display, locale?: MachineLocale) => model === 'dragon64'
    ? new Dragon64Machine(display, locale === 'us')
    : new DragonMachine(display, locale === 'us'),
  romSources: (model: MachineModel = 'dragon32') => model === 'dragon64' ? [
    'https://raw.githubusercontent.com/Abdess/retrobios/13c561888d4d0cc2f8e00e53fe91405cc09ab7f1/bios/Dragon/Dragon/dragon64.zip#d64_1.rom,d64_2.rom',
  ] : [
    'https://raw.githubusercontent.com/Abdess/retrobios/13c561888d4d0cc2f8e00e53fe91405cc09ab7f1/bios/Dragon/Dragon/d32.rom',
  ],
  detectModelForRom: dragonRomModel,
} satisfies MachineEntry;
