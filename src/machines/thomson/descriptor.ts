import type { MachineEntry } from '@/machines/machine.ts';
import { mo5Descriptor, to770Descriptor } from './meta.ts';
import { isMo5Rom, MO5_ROM_SIZE } from './mo5-memory.ts';
import { isTo770Rom, TO770_ROM_SIZE } from './to770-memory.ts';

export const thomsonEntry = {
  kind: 'thomson',
  models: ['mo5', 'to770'] as const,
  descriptor: (model) => model === 'to770' ? to770Descriptor : mo5Descriptor,
  async load() {
    return (await import('./factory.ts')).create;
  },
  romSources: (model) => [model === 'to770' ? 'thomson/to770.rom' : 'thomson/mo5.rom'],
  bootCartridgeSource: (model) => model === 'to770' ? 'thomson/to7-basic.rom' : undefined,
  /** Other machines have ROMs of these sizes too, so away from a Thomson only the
   *  known images are claimed. */
  detectModelForRom: (data, current) => {
    if (isMo5Rom(data) || (current === 'mo5' && data.length === MO5_ROM_SIZE)) return 'mo5';
    if (isTo770Rom(data) || (current === 'to770' && data.length === TO770_ROM_SIZE)) return 'to770';
    return null;
  },
} satisfies MachineEntry;
