/**
 * Nc100Inspection — on-demand views for the debug panes: the four paged windows
 * and the gate array's registers.
 */

import type { MachineInspection, MemoryMapSnapshot } from '@/machines/machine.ts';
import { Nc100Video } from '../nc100-video.ts';
import type { Nc100Machine } from '../nc100-machine.ts';

const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, '0');
const hex4 = (n: number): string => n.toString(16).toUpperCase().padStart(4, '0');

function nc100MemoryMap(m: Nc100Machine): MemoryMapSnapshot {
  const labels = m.memory.slotLabels;
  const slots = [];
  for (let slot = 3; slot >= 0; slot--) {
    const base = slot * 0x4000;
    slots.push({ range: `${hex4(base)}-${hex4(base + 0x3fff)}`, read: labels[slot] });
  }
  const ports = Array.from(m.memory.ports, hex2).join(' ');
  return {
    slots,
    registers: [
      { name: 'Paging 10-13', value: ports },
      { name: 'LCD start', value: hex4(Nc100Video.displayStart(m.asic.displayPort)) },
      { name: 'IRQ mask', value: hex2(m.asic.irqMask) },
      { name: 'Card', value: m.memory.card ? `${m.memory.card.length >> 10}K` : 'none' },
    ],
  };
}

export class Nc100Inspection implements MachineInspection {
  constructor(private readonly machine: Nc100Machine) {}

  memoryMap(): MemoryMapSnapshot { return nc100MemoryMap(this.machine); }
}
