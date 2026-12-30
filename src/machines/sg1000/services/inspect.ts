/** SC-3000 on-demand inspection: the program in BASIC Level II, Level III or Disk
 *  BASIC. The console has no BASIC to run, so it has none of this. */

import type { MachineInspection } from '@/machines/machine.ts';
import { parseSegaBasic } from '@/basic/sega-basic-parser.ts';
import type { Sg1000Machine } from '../sg1000-machine.ts';

export class Sc3000Inspection implements MachineInspection {
  constructor(private readonly m: Sg1000Machine) {}

  basicListing() { return parseSegaBasic(this.m.memory.snapshot()); }
}
