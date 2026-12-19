import type { MachineEntry } from '@/machines/machine.ts';
import { DragonMachine } from './dragon-machine.ts';
import { dragonDescriptor } from './meta.ts';
import { isDragonRom } from './memory.ts';

export const dragonEntry = {
  kind: 'dragon',
  models: ['dragon32'] as const,
  descriptor: () => dragonDescriptor,
  create: (_model, display) => new DragonMachine(display),
  romSources: () => [
    'https://raw.githubusercontent.com/Abdess/retrobios/13c561888d4d0cc2f8e00e53fe91405cc09ab7f1/bios/Dragon/Dragon/d32.rom',
  ],
  detectModelForRom: (data) => isDragonRom(data) ? 'dragon32' : null,
} satisfies MachineEntry;
