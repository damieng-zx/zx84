/** PAL Dragon 64. Both BASIC modes run directly from Dragon Data's
 * firmware. The ROM bootstrap does its own page switches and RAM copy. */
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { DragonMachine } from './dragon-machine.ts';
import { Dragon64Memory } from './dragon64-memory.ts';
import { dragon64Descriptor } from './meta.ts';

export class Dragon64Machine extends DragonMachine {
  declare readonly memory: Dragon64Memory;
  override get model() { return 'dragon64' as const; }
  override get descriptor() { return dragon64Descriptor; }
  protected override createMemory() { return new Dragon64Memory(this.sam, this.pia1); }

  override basicRam(): Uint8Array {
    const ram = this.memory.ram;
    return !this.sam.ty && this.sam.p1 ? ram.subarray(0x8000) : ram;
  }

  override chips() {
    const chips = super.chips();
    const { acia } = this.memory;
    chips.push({ name: 'acia', description: 'Rockwell R6551 serial port', dump: () => [
      `Status ${acia.peek(1).toString(16)} command ${acia.peek(2).toString(16)} control ${acia.peek(3).toString(16)}`,
      `Baud ${acia.txBaud(this.cpuClockHz) || 'external'}, IRQ ${Number(acia.irq)}`,
    ].join('\n') });
    return chips;
  }

  protected override drivePia1Pins(): void {
    super.drivePia1Pins();
    this.pia1.portBInput = 0xFF;
  }

  /** The two 25-line PAL extensions stop the VDG clock on the 64.
   * No HS edges during either pause. FS rises at the second one.
   * https://www.6809.org.uk/dragon/hardware.shtml */
  protected override lineStart(line: number): void {
    if (line >= 216 && line < 241) return;
    if (line >= this.fsHighLine && line < this.fsHighLine + 25) {
      if (line === this.fsHighLine) this.pia0.setCB1(true);
      return;
    }
    super.lineStart(line);
  }

  protected override resetHardware(): void {
    this.memory.acia.reset();
    super.resetHardware();
  }

  protected override updateInterrupts(): void {
    this.memory.acia.tick(this.clock);
    this.cpu.setIRQ(this.pia0.irq || this.memory.acia.irq);
    this.cpu.setFIRQ(this.pia1.irq);
  }

  override saveState(w: StateWriter, withMedia: boolean): void {
    super.saveState(w, withMedia);
    w.section('ACIA', () => this.memory.acia.saveState(w));
  }

  override loadState(r: StateReader): void {
    super.loadState(r);
    this.memory.acia.loadState(r.section('ACIA'));
    this.updateInterrupts();
  }
}
