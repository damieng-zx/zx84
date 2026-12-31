import type { MachineFactory, MachineLocale } from '@/machines/machine.ts';
import { DragonMachine } from './dragon-machine.ts';
import { Dragon64Machine } from './dragon64-machine.ts';

export const create = ((model, display, locale?: MachineLocale) => model === 'dragon64'
  ? new Dragon64Machine(display, locale === 'us')
  : new DragonMachine(display, locale === 'us')) satisfies MachineFactory;
