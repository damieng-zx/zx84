/**
 * On-demand inspection for the machines that run BBC BASIC II: the tokenised
 * program in main RAM from PAGE, and its variables in the heap above TOP plus
 * the resident A%-Z%.
 */

import type { MachineInspection } from '@/machines/machine.ts';
import { parseBbcBasic, parseBbcBasicVariables } from '@/basic/bbc-basic-parser.ts';

export class BbcBasicInspection implements MachineInspection {
  constructor(private readonly machine: { readonly memory: { readonly ram: Uint8Array } }) {}

  basicListing() { return parseBbcBasic(this.machine.memory.ram); }

  basicVars() { return parseBbcBasicVariables(this.machine.memory.ram); }
}
