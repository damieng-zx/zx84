/** UK PAL Dragon 32. See https://www.6809.org.uk/dragon/hardware.shtml.
 * The PAL circuit pads the 262-line VDG field with two sets of 25 lines.
 * Model continuous HS through padding, as observed on Dragon 32 boards.
 * The first pause extends FS low. The second extends the top border. */
import type { BeamInfo } from '@/debug/beam-log.ts';
import { M6809Trace } from '@/debug/m6809/trace.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { Machine } from '@/machines/machine.ts';
import { SAM_CLOCK_PER_LINE } from '@/machines/shared/sam/constants.ts';
import { SamMachine } from '@/machines/shared/sam/sam-machine.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import { readTapeBlocks, writeTapeBlocks } from '@/media/tape/tape-block-state.ts';
import { DragonKeyboard } from './keyboard.ts';
import { DragonMemory } from './memory.ts';
import { dragonDescriptor } from './meta.ts';
import { createDragonServices, type DragonServices } from './services/index.ts';
import { dragonChips } from './chip-dump.ts';

export class DragonMachine extends SamMachine<DragonMemory> implements Machine {
  readonly kind = 'dragon';
  readonly model = 'dragon32';
  readonly descriptor = dragonDescriptor;
  readonly services: DragonServices;

  constructor(display?: IScreenRenderer | null) {
    super(new DragonKeyboard(), display);
    this.video.artifact = 'off';
    this.services = createDragonServices(this);
  }

  protected get fieldLines(): number { return 312; }
  protected get fsHighLine(): number { return 224 + 25; }
  protected createMemory(): DragonMemory { return new DragonMemory(this.sam); }

  protected drivePia1Pins(): void {
    const { pia1, cassette } = this;
    pia1.portAInput = !cassette.running || cassette.level ? 0xFF : 0xFE;
    // PB2 strapped low for 32K. The disconnected printer's BUSY input is high.
    pia1.portBInput = 0xFB;
  }

  loadROM(data: Uint8Array): void {
    this.setStatus(this.memory.loadRom(data) ? 'Dragon 32 BASIC loaded' : 'Dragon 32 BASIC requires a 16 KiB ROM');
  }

  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: SAM_CLOCK_PER_LINE, linesPerFrame: this.fieldLines, displayStart: 0,
      note: 'PAL Dragon 32. SAM half-cycles, 114 per line. Lines 0–191 active, HS on CA1, FS on CB1.',
    };
  }

  stateRomCrcs(): number[] { return [crc32(this.memory.rom)]; }

  override saveState(w: StateWriter, withMedia: boolean): void {
    super.saveState(w, withMedia);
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
    ioLabel: (addr) => addr < 0xFF40
      ? `PIA${(addr >> 5) & 1}.${['DA', 'CRA', 'DB', 'CRB'][addr & 3]}`
      : addr >= 0xFFC0 ? 'SAM' : 'Expansion',
  });
}
