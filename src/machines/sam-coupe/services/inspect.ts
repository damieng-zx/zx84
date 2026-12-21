import { samListing, samVariables } from '@/basic/sam-coupe.ts';
import type { TranscribeDriver } from '@/machines/machine.ts';
import { samScreen } from '@/ocr/sam-coupe.ts';
import type { SamCoupeMachine } from '../sam-coupe.ts';

export class SamInspection implements TranscribeDriver {
  active = false;

  constructor(private readonly m: SamCoupeMachine) {}

  // In the MGT 3.0 workspace the system page is physical page zero.
  // A transient mapping of a different page in B must not change inspection.
  private get ready(): boolean {
    const { ram, mgt30 } = this.m.memory;
    return mgt30 && !!(ram[0][0x1100] & 64) && ram[0][0x1120] === 255;
  }

  listing() { return this.ready ? samListing(this.m.memory.ram) : []; }
  variables() { return this.ready ? samVariables(this.m.memory.ram) : []; }

  private read(overlay: boolean) {
    const { memory, pixels, asic } = this.m;
    const page = memory.ram[0];
    // MGT 3.0 stores the CSIZE line pitch at $5A36 in the system page.
    return samScreen(pixels, page.subarray(0x1190, 0x1490), asic.mode, overlay, page[0x1a36]);
  }

  text(): string { return this.ready ? this.read(false).text : ''; }
  activate(): void { this.active = true; }
  deactivate(): void {
    this.active = false;
    this.m.display?.updateTexture(this.m.pixels);
  }

  run() {
    if (!this.ready) return { text: '', html: '', grid: '32x21' as const };
    const { clean, text, html, grid } = this.read(true);
    if (clean) this.m.display?.updateTexture(clean);
    return { text, html, grid };
  }
}
