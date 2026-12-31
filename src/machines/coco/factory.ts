import type { MachineFactory } from '@/machines/machine.ts';
import type { CocoModel } from './models.ts';
import { CocoMachine } from './coco-machine.ts';
import { Coco3Machine } from './coco3-machine.ts';

export const create = ((model, display) => model === 'coco3'
  ? new Coco3Machine(display)
  : new CocoMachine(model as CocoModel, display)) satisfies MachineFactory;
