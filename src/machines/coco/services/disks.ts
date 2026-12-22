import { SamDiskService } from '@/machines/shared/sam/disks.ts';
import type { CocoMachine } from '../coco-machine.ts';

export { parseCocoDisk, type ParsedCocoDisk } from '@/machines/shared/sam/disks.ts';

export const COCO_DRIVE_LABELS = ['Drive 0', 'Drive 1', 'Drive 2', 'Drive 3'] as const;

export class CocoDiskService extends SamDiskService {
  constructor(m: CocoMachine) { super(m, m.fd500, COCO_DRIVE_LABELS, 'jvc'); }
}
