import { SamDiskProbe } from '@/machines/shared/sam/disk-probe.ts';
import type { CocoMachine } from '../coco-machine.ts';

export class CocoFrameProbe extends SamDiskProbe<CocoMachine> {
  constructor(m: CocoMachine) { super(m, m.fd500); }
}
