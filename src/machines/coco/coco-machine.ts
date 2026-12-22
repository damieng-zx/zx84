/**
 * Tandy TRS-80 Color Computer 2 motherboard.
 *
 * An MC6809E clocked by an MC6883 SAM, 64K of dynamic RAM, an MC6847 VDG and
 * two MC6821 PIAs. See docs/plans/coco.md.
 *
 * PIA 0 ($FF00) joins the keyboard matrix (rows on port A, columns on port B)
 * and takes the VDG's HS on CA1 and FS on CB1; its interrupt line is the
 * CPU's IRQ, which Color BASIC's 60 Hz TIMER runs off. PIA 1 ($FF20) holds
 * the DAC and cassette lines on port A and the VDG mode pins on port B
 * (PB3 CSS, PB4 GM0 and INT/EXT, PB5 GM1, PB6 GM2, PB7 A/G); its interrupt
 * line is FIRQ. Each display byte's bit 7 drives the VDG's A/S pin and bit 6
 * its INV pin.
 *
 * The frame loop runs the 262-line NTSC field on a clock of SAM half-cycles
 * (8 master ticks, 114 a line). Each CPU bus cycle adds 2 at the slow rate
 * and 1 at the fast one, as the SAM's rate bits and the address decide, so
 * the POKE 65495 (address-dependent) and POKE 65497 (fast) speed-ups run
 * more instructions in the same field. At each line start HS falls (rising
 * again 8 half-cycles later), an active line is drawn from the SAM's display
 * counter, and FS falls after the last active line. UNVERIFIED: in the fast
 * rate a real CoCo 2's SAM stops feeding the VDG and refreshing RAM; here the
 * picture and RAM carry on.
 *
 * Sound and the joysticks go through the analogue board (analog.ts): the
 * multiplexer's output (the DAC for SOUND and PLAY) gated by SNDEN plays on the
 * mixer's DAC channel, the single-bit sound (PIA 1 PB1) on its beeper channel,
 * and PIA 0 PA7 compares the selected joystick axis with the DAC.
 *
 * The cassette (cassette.ts) runs off PIA 1: CA2 is the motor relay, PA0 the
 * tape input, and the DAC its output, which CSAVE writes a sine wave through.
 *
 * A Program Pak plugs into the cartridge port: its ROM fills $C000-$FEFF,
 * and an autostart pak ties the CART line (PIA 1 CB1) to the Q clock. Color
 * BASIC enables that edge as FIRQ at reset ($A00F) and its FIRQ handler
 * ($A0F6) restarts into the cartridge, so here CART rises once a line while
 * an autostart pak is in.
 *
 * The FD-500 disk controller (fd500.ts) is a cartridge too: fitted, it fills
 * the port, Disk BASIC sits in the $C000 window, and its WD1793 and drive latch
 * answer in the port's I/O space ($FF40-$FF5F). Extended BASIC's cold start
 * finds Disk BASIC by the "DK" at $C000 ($80A9), so it has no CART line.
 */

import { SamMachine } from '@/machines/shared/sam/sam-machine.ts';
export { cssColour, type SamTextField as CocoTextField } from '@/machines/shared/sam/sam-machine.ts';
import { M6809Trace } from '@/debug/m6809/trace.ts';
import type { BeamInfo } from '@/debug/beam-log.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { AuxRomRequest, Machine, MachineDescriptor, SettingsView } from '@/machines/machine.ts';
import { CocoKeyboard } from './keyboard.ts';
import { cocoChips } from './chip-dump.ts';
import { COCO_CLOCK_PER_LINE, COCO_FS_HIGH_LINE, COCO_LINES_PER_FRAME } from './constants.ts';
import { CocoMemory } from './memory.ts';
import { resolveDriveCount, restoreWriteProtect } from '@/machines/shared/drive-count.ts';
import { cocoModelInfo, type CocoModel } from './models.ts';
import { cocoBlkinAddress, cocoFastBlkin } from './fast-load.ts';
import { COCO_DRIVES, CocoFd500 } from './fd500.ts';
import { cocoDiskAuxRom } from './aux-roms.ts';
import { cocoDescriptor } from './meta.ts';
import { createCocoServices, type CocoServices } from './services/index.ts';

/** PIA 1 PB2 senses the RAM chips; on a 64K board it follows PIA 0 PB6
 *  (Color BASIC's reset code reads it with PIA 0 PB at $F8, then at $00, and
 *  sets the SAM to 64K when it reads 1 then 0). */
const PB6 = 0x40;
const PB2 = 0x04;

export class CocoMachine extends SamMachine<CocoMemory> implements Machine {
  readonly kind = 'coco';
  readonly services: CocoServices;
  readonly fd500 = new CocoFd500(this.cpu);
  /** Read cassette blocks at once ('tape-instant-rom', fast-load.ts). */
  private tapeFastRom = true;
  /** Color BASIC's block reader (BLKIN), or -1 for a ROM we do not know. */
  private blkinAddr = -1;

  /** The Peripherals pane's disk controller switch. The controller is in the
   *  port once its ROM is in too (see fdcPresent). */
  fdcFitted = false;
  /** Drives on the controller's cable (the Drives pane's count). */
  driveCount = COCO_DRIVES;

  protected get fieldLines(): number { return COCO_LINES_PER_FRAME; }
  protected get fsHighLine(): number { return COCO_FS_HIGH_LINE; }
  protected override get cartridgeBusy(): boolean { return this.fdcPresent; }
  protected createMemory(): CocoMemory { return new CocoMemory(this.sam); }
  get descriptor(): MachineDescriptor { return cocoDescriptor(this.model); }

  constructor(readonly model: CocoModel, display?: IScreenRenderer | null) {
    super(new CocoKeyboard(), display);
    const memory = this.memory;
    memory.scsRead = (addr) => (this.fdcPresent ? this.fd500.read(addr, this.clock) : 0xFF);
    memory.scsPeek = (addr) => (this.fdcPresent ? this.fd500.peek(addr) : 0xFF);
    memory.scsWrite = (addr, value) => { if (this.fdcPresent) this.fd500.write(addr, value, this.clock); };
    this.services = createCocoServices(this);
  }

  /** PIA 1's inputs: the cassette comparator on PA0 (high with no tape
   *  moving); PB0 (RS-232 in) idles high; PB2 is the 64K RAM sense. */
  protected drivePia1Pins(): void {
    const { pia0, pia1, cassette } = this;
    const pb6 = (pia0.orb & pia0.ddrb & PB6) !== 0 || (pia0.ddrb & PB6) === 0;
    pia1.portAInput = !cassette.running || cassette.level ? 0xFF : 0xFE;
    pia1.portBInput = pb6 ? 0xFF : (0xFF & ~PB2);
  }

  // ── Disk controller ───────────────────────────────────────────────────
  /** The controller is in the cartridge port: switched on, with its ROM. */
  get fdcPresent(): boolean { return this.fdcFitted && this.fd500.romLoaded; }

  /** Plug the controller in or take it out, with the power off: Extended
   *  BASIC only looks for Disk BASIC at a cold start. Fitting it takes out
   *  any Program Pak. */
  setFdcFitted(on: boolean): void {
    if (on === this.fdcFitted) return;
    this.powerCycle(() => {
      this.fdcFitted = on;
      if (on) { this.cartridgeName = ''; this.cartAutostart = false; }
      this.syncCartridgePort();
    });
  }

  /** Disk BASIC's ROM has arrived. */
  loadDiskRom(data: Uint8Array): void {
    this.fd500.loadRom(data);
    this.syncCartridgePort();
  }

  /** Put Disk BASIC in the $C000 window while the controller is in. */
  private syncCartridgePort(): void {
    if (this.fdcPresent) this.memory.insertCartridge(this.fd500.rom);
    else if (this.cartridgeName === '') this.memory.ejectCartridge();
  }

  /** Configure the controller from settings; its ROM is returned for the
   *  shell to fetch before the machine is reset. */
  prepare(view: SettingsView): AuxRomRequest[] {
    this.driveCount = resolveDriveCount(view, 'coco', COCO_DRIVES);
    const fdc = this.fd500.fdc;
    for (let u = 0; u < COCO_DRIVES; u++) {
      fdc.connected[u] = u < this.driveCount;
    }
    restoreWriteProtect(this.services.disks, view, COCO_DRIVES);
    this.fdcFitted = view.get('coco-fdc', false);
    if (this.fdcFitted) { this.cartridgeName = ''; this.cartAutostart = false; }
    this.syncCartridgePort();
    return this.fdcFitted && !this.fd500.romLoaded ? [cocoDiskAuxRom(this)] : [];
  }

  loadROM(data: Uint8Array): void {
    if (!this.memory.loadRom(data)) {
      this.setStatus(`CoCo ROM image has an unrecognised size (${data.length} bytes)`);
      return;
    }
    this.blkinAddr = cocoBlkinAddress(this.memory.basicRom);
    this.setStatus(`${cocoModelInfo(this.model).label} ROM loaded (${data.length} bytes)`);
  }

  override applySettings(view: SettingsView): void {
    super.applySettings(view);
    const artifact = view.get<string>('coco-artifact', 'red-blue');
    this.video.artifact = artifact === 'off' || artifact === 'blue-red' ? artifact : 'red-blue';
    this.tapeFastRom = view.get('tape-instant-rom', true);
    // The pane's reset turns the switch off under a fitted controller: take it
    // out (fitting is prepare()'s job, as it needs the ROM).
    if (this.fdcFitted && !view.get('coco-fdc', false)) this.setFdcFitted(false);
  }

  protected override resetHardware(): void {
    this.fd500.reset();
    super.resetHardware();
  }

  protected override beginField(): void { this.fd500.accesses = 0; }

  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: COCO_CLOCK_PER_LINE,
      linesPerFrame: COCO_LINES_PER_FRAME,
      displayStart: 0,
      note: 'Time is in SAM half-cycles (8 master ticks, 1.79 MHz): a CPU cycle is 2 at the slow rate and 1 at the fast rate. The 6847 field is 262 lines of 114. Line 0 is the first of the 192 active lines; FS (PIA 0 CB1) is low from line 192 to 223, and HS (PIA 0 CA1) is low for the first 8 half-cycles of each line.',
    };
  }

  /** One instruction (or interrupt entry, or halted cycle) with the line
   *  events and interrupt lines brought up to date. */
  protected override stepCpu(): void {
    if (this.cpu.pc === this.blkinAddr && this.tapeFastRom && this.fastBlkin()) {
      this.runLineEvents();
      return;
    }
    this.cpu.step();
    if (this.fdcPresent) this.fd500.tick(this.clock);
    this.runLineEvents();
  }

  /** BLKIN at once, when the CPU is about to run it (not take an interrupt
   *  first) and the code there is still Color BASIC's. */
  private fastBlkin(): boolean {
    if (this.cpu.halted || this.cpu.interruptPending()) return false;
    const at = this.blkinAddr;
    for (let i = 0; i < 3; i++) if (this.memory.peekByte(at + i) !== this.memory.basicRom[at - 0xA000 + i]) return false;
    return cocoFastBlkin(this);
  }

  stateRomCrcs(): number[] {
    return [crc32(this.memory.extBasicRom), crc32(this.memory.basicRom)];
  }

  override saveState(w: StateWriter, withMedia: boolean): void {
    super.saveState(w, withMedia);
    w.section('FDC ', () => {
      w.bool(this.fdcPresent);
      if (!this.fdcPresent) return;
      w.u32(crc32(this.fd500.rom));
      this.fd500.saveState(w);
      this.services.disks.saveState(w);
    });
  }

  override loadState(r: StateReader): void {
    super.loadState(r);
    {
      const s = r.section('FDC ');
      if (s.bool()) {
        if (!this.fdcPresent) throw new Error('This snapshot has the disk controller in: fit it in the Peripherals pane first');
        s.u32(); // Disk BASIC's CRC: a different ROM is the user's choice, as for the system ROM
        this.fd500.loadState(s);
        this.services.disks.loadState(s);
      } else if (this.fdcPresent) {
        throw new Error('This snapshot was taken without the disk controller: take it out in the Peripherals pane first');
      }
      this.syncCartridgePort();
    }
  }

  /** The chips, for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return cocoChips(this); }

  protected override tracer = new M6809Trace(this, {
    io: [[0xFF00, 0xFFDF]],
    ioLabel: cocoIoLabel,
  });
}

const PIA_REGS = ['DA', 'CRA', 'DB', 'CRB'];
const FDC_REGS = ['STATUS', 'TRACK', 'SECTOR', 'DATA'];

/** Portio-trace names for the CoCo's I/O page. */
function cocoIoLabel(addr: number): string {
  if (addr >= 0xFF00 && addr < 0xFF20) return `PIA0.${PIA_REGS[addr & 3]}`;
  if (addr >= 0xFF20 && addr < 0xFF40) return `PIA1.${PIA_REGS[addr & 3]}`;
  if (addr >= 0xFF40 && addr < 0xFF60) return (addr & 8) === 0 ? 'DSKREG' : `FDC.${FDC_REGS[addr & 3]}`;
  if (addr >= 0xFFC0 && addr < 0xFFE0) return 'SAM';
  return '';
}
