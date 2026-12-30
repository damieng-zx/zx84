import type { FrameIndicators } from '@/machines/machine.ts';
import { SamFrameProbe } from '@/machines/shared/sam/frame-probe.ts';
import { sampleWdDrives, tickWdDrives } from '@/machines/shared/wd-disk-probe.ts';
import type { SamMachine } from './sam-machine.ts';
import type { SamMemory } from './memory.ts';
import type { WdDiskController } from '@/machines/shared/wd-disk-service.ts';

export class SamDiskProbe<M extends SamMachine<SamMemory> & { readonly fdcPresent: boolean }> extends SamFrameProbe<M> {
  constructor(m: M, private readonly controller: WdDiskController) { super(m); }

  override sample(out: FrameIndicators): void {
    super.sample(out);
    sampleWdDrives(out, this.controller, this.machine.fdcPresent);
  }

  /** Decay the controller's UI latches and surface a completed format. */
  frameTick(out: FrameIndicators): void { tickWdDrives(out, this.controller); }

  diskImageForSlot(slot: number) {
    return this.machine.fdcPresent && slot < 4 ? this.controller.fdc.getDiskImage(slot) : null;
  }
}
