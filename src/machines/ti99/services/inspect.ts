/** The Memory Layout pane, what the CPU sees and where the console ROM has got to
 *  in GROM, and the BASIC panes. */

import type { MachineInspection, MemoryMapSnapshot } from '@/machines/machine.ts';
import { parseTi99Basic, parseTi99BasicVariables, type Ti99BasicMemory } from '@/basic/ti99-basic-parser.ts';
import { hex16 } from '@/utils/hex.ts';
import type { Ti99Machine } from '../ti99-machine.ts';

const EMPTY = '(not fitted)';

/** What is in the cartridge port, as one line. */
function cartridgeLine(m: Ti99Machine): string {
  const c = m.memory.cartridge;
  if (!c.fitted) return `Cartridge ROM ${EMPTY}`;
  const bank = c.banks === 1 ? '' : `, bank ${c.bank} of ${c.banks}`;
  const ram = c.ram.length === 0 ? '' : ` + ${c.ram.length / 1024}K RAM`;
  return `Cartridge ROM${bank}${ram}`;
}

export class Ti99Inspection implements MachineInspection {
  constructor(private readonly machine: Ti99Machine) {}

  private get basic(): Ti99BasicMemory {
    const { memory, vdp } = this.machine;
    return { pad: memory.pad, vram: vdp.vram, cpu: (addr) => memory.readByte(addr) };
  }

  basicListing() { return parseTi99Basic(this.basic); }

  basicVars() { return parseTi99BasicVariables(this.basic); }

  memoryMap(): MemoryMapSnapshot {
    const { cpu, memory, disk } = this.machine;
    const expansion = `Expansion RAM${memory.expansionFitted ? '' : ` ${EMPTY}`}`;
    return {
      slots: [
        { range: 'A000-FFFF', read: expansion },
        { range: '8400-9FFF', read: 'Sound, video, speech and GROM ports' },
        { range: '8000-83FF', read: 'Scratch-pad RAM (256 bytes ×4)' },
        { range: '6000-7FFF', read: cartridgeLine(this.machine) },
        { range: '4000-5FFF', read: `Disk controller ROM${disk.present ? disk.paged ? '' : ' (switched out)' : ` ${EMPTY}`}` },
        { range: '2000-3FFF', read: expansion },
        { range: '0000-1FFF', read: 'Console ROM' },
      ],
      registers: [
        { name: 'Workspace', value: hex16(cpu.wp) },
        { name: 'GROM address', value: hex16(memory.grom.readAddress) },
      ],
    };
  }
}
