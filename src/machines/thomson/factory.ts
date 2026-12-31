import type { MachineFactory } from '@/machines/machine.ts';
import { Mo5Machine } from './mo5-machine.ts';
import { To770Machine } from './to770-machine.ts';

export const create = ((model, display) => model === 'to770'
  ? new To770Machine(display)
  : new Mo5Machine(display)) satisfies MachineFactory;
