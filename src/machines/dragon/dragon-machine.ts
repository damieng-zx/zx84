/** Dragon 32. See https://www.6809.org.uk/dragon/hardware.shtml.
 * The PAL circuit pads the 262-line VDG field with two sets of 25 lines.
 * Model continuous HS through padding, as observed on Dragon 32 boards.
 * The first pause extends FS low. The second extends the top border. */
import type { BeamInfo } from '@/debug/beam-log.ts';
import { M6809Trace } from '@/debug/m6809/trace.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import { resolveDriveCount, restoreWriteProtect } from '@/machines/shared/drive-count.ts';
import { DragonDos, DRAGON_DRIVES, dragonDosRom } from './dragondos.ts';
import type { Machine, SettingsView, AuxRomRequest } from '@/machines/machine.ts';
import { SAM_CLOCK_PER_LINE } from '@/machines/shared/sam/constants.ts';
import { SamMachine } from '@/machines/shared/sam/sam-machine.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import { readTapeBlocks, writeTapeBlocks } from '@/media/tape/tape-block-state.ts';
import { DragonKeyboard } from './keyboard.ts';
import { dragonCartridgeRom, DragonMemory } from './memory.ts';
import { dragonDescriptorFor } from './meta.ts';
import { createDragonServices, type DragonServices } from './services/index.ts';
import { dragonChips } from './chip-dump.ts';

export class DragonMachine extends SamMachine<DragonMemory> implements Machine {
  readonly kind = 'dragon';
  get model(): 'dragon32' | 'dragon64' { return 'dragon32'; }
  get descriptor() { return dragonDescriptorFor(this.model, this.ntsc); }
  get standard() { return this.ntsc ? 'NTSC' : 'PAL'; }
  get name(): string { return this.model === 'dragon64' ? 'Dragon 64' : 'Dragon 32'; }
  get romSizeError(): string { return `${this.name} BASIC requires a ${this.memory.rom.length / 1024} KiB ROM image`; }
  readonly services: DragonServices;

  readonly dos = new DragonDos(this.cpu, this.pia1);
  fdcFitted = false;
  driveCount = DRAGON_DRIVES;
  get fdcPresent(): boolean { return this.fdcFitted && this.dos.romLoaded; }
  protected override get cartridgeBusy(): boolean { return this.fdcPresent; }

  constructor(display?: IScreenRenderer | null, readonly ntsc = false) {
    super(new DragonKeyboard(), display);
    this.memory.scsRead = addr => this.fdcPresent ? this.dos.read(addr) : 0xFF;
    this.memory.scsPeek = addr => this.fdcPresent ? this.dos.peek(addr) : 0xFF;
    this.memory.scsWrite = (addr, value) => { if (this.fdcPresent) this.dos.write(addr, value); };
    this.video.artifact = ntsc ? 'red-blue' : 'off';
    this.services = createDragonServices(this);
  }

  prepare(view: SettingsView): AuxRomRequest[] {
    this.driveCount = resolveDriveCount(view, this.kind, DRAGON_DRIVES);
    for (let u = 0; u < DRAGON_DRIVES; u++) {
      this.dos.fdc.connected[u] = u < this.driveCount;
    }
    restoreWriteProtect(this.services.disks, view, DRAGON_DRIVES);
    this.fdcFitted = view.get('dragon-fdc', false);
    this.syncPort();
    return this.fdcFitted && !this.dos.romLoaded ? [dragonDosRom(this)] : [];
  }

  override applySettings(view: SettingsView): void {
    super.applySettings(view);
    if (this.ntsc) {
      const phase = view.get<string>('dragon-artifact', 'red-blue');
      this.video.artifact = phase === 'off' || phase === 'blue-red' ? phase : 'red-blue';
    }
    if (this.fdcFitted && !view.get('dragon-fdc', false)) this.setFdcFitted(false);
  }

  loadDiskRom(data: Uint8Array): void {
    if (data.length !== this.dos.rom.length) throw new Error('DragonDOS requires an 8 KiB ROM');
    this.dos.rom.set(data);
    this.dos.romLoaded = true;
    this.syncPort();
  }

  /** A user-supplied disk ROM lasts until the controller is removed.
   * Keep the downloaded firmware available for the next insertion. */
  private diskOverride: { data: Uint8Array; name: string } | null = null;
  get diskRomName(): string { return this.diskOverride?.name ?? 'DragonDOS 1.0'; }
  private get diskRom(): Uint8Array { return this.diskOverride?.data ?? this.dos.rom; }

  replaceDiskRom(rom: Uint8Array, name: string): void {
    if (!this.fdcPresent || rom.length !== this.dos.rom.length) throw new Error('Expected an 8 KiB DragonDOS ROM');
    this.powerCycle(() => {
      this.diskOverride = { data: new Uint8Array(rom), name };
      this.syncPort();
    });
  }

  setFdcFitted(on: boolean): void {
    if (on === this.fdcFitted) return;
    this.powerCycle(() => {
      if (!on) this.diskOverride = null;
      this.fdcFitted = on;
      this.syncPort();
    });
  }

  private syncPort(): void {
    if (this.fdcPresent) {
      this.cartAutostart = false;
      this.cartridgeName = '';
      this.memory.insertCartridge(this.diskRom);
    } else if (!this.cartridgeName) this.memory.ejectCartridge();
  }

  protected override resetHardware(): void {
    this.dos.reset();
    super.resetHardware();
  }

  protected override beginField(): void { this.dos.accesses = 0; }

  protected override stepCpu(): void {
    const before = this.clock;
    this.cpu.step();
    if (this.fdcPresent) this.dos.fdc.tick(this.clock - before);
    this.runLineEvents();
  }

  protected get fieldLines(): number { return this.ntsc ? 262 : 312; }
  protected get fsHighLine(): number { return this.ntsc ? 224 : 224 + 25; }
  protected createMemory(): DragonMemory { return new DragonMemory(this.sam); }

  protected drivePia1Pins(): void {
    const { pia1, cassette } = this;
    pia1.portAInput = !cassette.running || cassette.level ? 0xFF : 0xFE;
    // PB2 strapped low for 32K. The disconnected printer's BUSY input is high.
    pia1.portBInput = 0xFB;
  }

  /** PCLEAR discards variables. Only type it at an untouched startup
   * prompt with an empty BASIC workspace and no keyboard activity. */
  prepareGraphicsPages(pages: number): boolean {
    if (this.cassette.motor || this.fdcPresent || this.cartridgeName || this.pasteRemaining
        || this.keyboard.rowsFor(0) !== 0xFF || this.cpu.pc < 0x8000 || this.sam.p1) return false;
    const ram = this.memory.ram;
    const word = (a: number) => ram[a] << 8 | ram[a + 1];
    if (word(0x19) !== 0x1E01 || word(0x1B) !== 0x1E03 || word(0x1D) !== 0x1E03
        || word(0x1F) !== 0x1E03 || word(0x1E01) !== 0 || word(0x88) !== 0x04A0) return false;
    const year = this.sam.ty ? '1983' : '1982';
    if (this.ocrScreenForMcp().trim() !==
        `(C) ${year} DRAGON DATA LTD\n16K BASIC INTERPRETER 1.0\n(C) ${year} BY MICROSOFT\n\nOK`) return false;
    this.queueSetupCommand(`PCLEAR ${pages}`);
    return true;
  }

  override insertCartridge(data: Uint8Array, name: string, autostart = true): boolean {
    return super.insertCartridge(dragonCartridgeRom(data, name), name, autostart);
  }

  loadROM(data: Uint8Array): void {
    this.setStatus(this.memory.loadRom(data) ? `${this.name} BASIC loaded` : this.romSizeError);
  }

  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: SAM_CLOCK_PER_LINE, linesPerFrame: this.fieldLines, displayStart: 0,
      note: `${this.standard} ${this.name}. SAM half-cycles, 114 per line. Lines 0–191 active, HS on CA1, FS on CB1.`,
    };
  }

  stateRomCrcs(): number[] { return [crc32(this.memory.rom)]; }

  override saveState(w: StateWriter, withMedia: boolean): void {
    super.saveState(w, withMedia);
    if (this.fdcPresent) w.section('FDC ', () => {
      w.u32(crc32(this.diskRom));
      w.u8(this.dos.latch);
      w.bool(withMedia);
      if (withMedia) this.services.disks.saveState(w);
      this.dos.fdc.saveState(w);
    });
    const tape = this.services.tape;
    if (withMedia) w.section('TAPE', () => {
      w.str(tape.name);
      w.bool(this.cassette.userOverride);
      writeTapeBlocks(w, this.cassette.deck.blocks);
      this.cassette.deck.saveState(w);
    });
  }

  override loadState(r: StateReader): void {
    super.loadState(r);
    if (r.peekSection('FDC ')) {
      if (!this.fdcPresent) throw new Error('Fit DragonDOS before loading this snapshot');
      const disk = r.section('FDC ');
      if (disk.u32() !== crc32(this.diskRom)) throw new Error('DragonDOS ROM mismatch');
      this.dos.latch = disk.u8();
      if (disk.bool()) this.services.disks.loadState(disk);
      this.dos.fdc.loadState(disk);
      this.syncPort();
    } else if (this.fdcPresent) {
      throw new Error('Remove DragonDOS before loading this snapshot');
    }
    if (!r.peekSection('TAPE')) return;
    const s = r.section('TAPE');
    const name = s.str();
    const override = s.bool();
    const blocks = readTapeBlocks(s);
    if (blocks.length) this.services.tape.mountBlocks(blocks, name);
    else this.services.tape.eject();
    this.cassette.userOverride = override;
    this.cassette.deck.loadState(s);
    this.cassette.rebase(this.clock);
  }

  chips() { return dragonChips(this); }

  protected override tracer = new M6809Trace(this, {
    io: [[0xFF00, 0xFFDF]],
    ioLabel: (addr) => this.model === 'dragon64' && (addr & 0xFFE4) === 0xFF04
      ? `ACIA.${['DATA', 'STATUS', 'COMMAND', 'CONTROL'][addr & 3]}`
      : addr < 0xFF40
      ? `PIA${(addr >> 5) & 1}.${['DA', 'CRA', 'DB', 'CRB'][addr & 3]}`
      : addr >= 0xFFC0 ? 'SAM'
      : addr < 0xFF60 && this.fdcPresent
        ? (addr & 8) ? 'Drive latch' : `FDC.${['STATUS', 'TRACK', 'SECTOR', 'DATA'][addr & 3]}`
        : 'Expansion',
  });
}
