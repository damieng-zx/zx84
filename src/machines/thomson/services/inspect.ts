import type { BasicListingLine, BasicVariable } from '@/basic/types.ts';
import { parseThomsonBasic, parseThomsonVariables, type ThomsonBasic } from '@/basic/thomson-basic-parser.ts';
import type { MachineInspection, MemoryMapSnapshot } from '@/machines/machine.ts';
import type { ThomsonMachine } from '../thomson-machine.ts';

export class ThomsonInspection implements MachineInspection {
  constructor(private readonly machine: ThomsonMachine) {}

  private get basic(): ThomsonBasic { return this.machine.descriptor.model === 'mo5' ? 'mo5' : 'to770'; }

  basicListing(): BasicListingLine[] { return parseThomsonBasic(this.machine.memory.snapshot(), this.basic); }

  basicVars(): BasicVariable[] { return parseThomsonVariables(this.machine.memory.snapshot(), this.basic); }

  memoryMap(): MemoryMapSnapshot { return this.machine.memoryMap(); }
}
