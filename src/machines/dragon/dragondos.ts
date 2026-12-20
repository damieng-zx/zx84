/** Dragon Data disk cartridge. The WD2797 sends DRQ to the CART pin
 * (PIA 1 CB1). INTRQ pulses NMI when the latch enables it. The ROM
 * waits for individual bytes with SYNC, so the two edges must be distinct.
 * https://www.kernelcrash.com/blog/emulating-roms-and-floppy-disks-on-the-dragon-32/2021/09/26/
 */
import { WD179x } from '@/cores/wd179x.ts';
import type { MC6809 } from '@/cores/mc6809.ts';
import type { M6820 } from '@/cores/m6820.ts';
import { SAM_CLOCK_HZ } from '@/machines/shared/sam/constants.ts';
import type { AuxRomRequest } from '@/machines/machine.ts';
import type { DragonMachine } from './dragon-machine.ts';

export const DRAGON_DOS_ROM = 'https://raw.githubusercontent.com/Abdess/retrobios/13c561888d4d0cc2f8e00e53fe91405cc09ab7f1/bios/Dragon/Dragon/ddos10.rom';
export const DRAGON_DRIVES = 4;

export function dragonDosRom(m: DragonMachine): AuxRomRequest {
  return {
    expectedBytes: m.dos.rom.length,
    cacheKey: 'dragon-dos10-rom', source: DRAGON_DOS_ROM,
    fetchingMsg: 'Fetching DragonDOS 1.0…',
    loadedMsg: (n) => `DragonDOS 1.0 loaded (${n} bytes)`,
    failMsg: 'Failed to load DragonDOS 1.0', failId: 'dragondos',
    apply: data => m.loadDiskRom(data), awaitLoad: true,
  };
}

const MOTOR = 0x04;
const SINGLE_DENSITY = 0x08;
const NMI_ENABLE = 0x20;

export class DragonDos {
  readonly rom = new Uint8Array(0x2000);
  romLoaded = false;
  latch = 0;
  accesses = 0;
  readonly fdc: WD179x;

  constructor(private readonly cpu: MC6809, pia: M6820) {
    this.fdc = new WD179x({
      statusBit7: 'not-ready', formatSectorsPerTrack: 18, sideCompare: false,
      deferFirstDrq: true,
      byteCycles: Math.round(SAM_CLOCK_HZ * 32e-6), // MFM at 250 kbit/s
      onInterrupt: high => {
        const done = high && this.fdc.interruptRequest;
        pia.setCB1(high && !done);
        if (done && (this.latch & NMI_ENABLE)) cpu.nmi();
      },
    });
  }

  get selectedDrive(): number { return this.latch & 3; }
  get motorOn(): boolean { return !!(this.latch & MOTOR); }

  reset(): void {
    this.fdc.reset();
    this.writeLatch(0);
    this.accesses = 0;
  }

  private writeLatch(value: number): void {
    const enable = (value & NMI_ENABLE) && !(this.latch & NMI_ENABLE);
    this.latch = value & 0x3F;
    this.fdc.selectDrive(this.selectedDrive);
    this.fdc.motorOn = this.motorOn;
    this.fdc.singleDensity = !!(value & SINGLE_DENSITY);
    if (enable && this.fdc.interruptRequest) this.cpu.nmi();
  }

  read(addr: number): number {
    if (addr & 8) return 0xFF;
    this.accesses++;
    switch (addr & 3) {
      case 0: return this.fdc.readStatus();
      case 1: return this.fdc.readTrack();
      case 2: return this.fdc.readSectorReg();
      default: return this.fdc.readData();
    }
  }

  peek(addr: number): number {
    if (addr & 8) return 0xFF;
    switch (addr & 3) {
      case 0: return this.fdc.debugState().status;
      case 1: return this.fdc.readTrack();
      case 2: return this.fdc.readSectorReg();
      default: return this.fdc.debugState().data;
    }
  }

  write(addr: number, value: number): void {
    if (addr & 8) { this.writeLatch(value); return; }
    this.accesses++;
    switch (addr & 3) {
      case 0:
        // WD2797 Type II/III bit 1 drives the side select output.
        if (value >= 0x80 && (value >> 4) !== 0xD) this.fdc.setSide((value >> 1) & 1);
        this.fdc.writeCommand(value);
        break;
      case 1: this.fdc.writeTrack(value); break;
      case 2: this.fdc.writeSectorReg(value); break;
      case 3: this.fdc.writeData(value); break;
    }
  }
}
