/** Cross-machine suites construct boards synchronously after test discovery. */
import { registry } from '@/machines/registry.ts';
import type { MachineEntry } from '@/machines/machine.ts';

const factories = new Map(await Promise.all(registry.map(async entry =>
  [entry, await entry.load()] as const)));

export function factoryFor(entry: MachineEntry) {
  return factories.get(entry)!;
}
