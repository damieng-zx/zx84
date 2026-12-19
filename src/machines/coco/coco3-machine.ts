/**
 * Tandy Color Computer 3 motherboard (26-3334).
 *
 * The CoCo 2's 6809E, two PIAs, analogue board, cassette, cartridge port and
 * keyboard, with the GIME (gime.ts) in place of the SAM's address decode, the
 * 6847 and the RAM: 128K (512K as an option) behind the GIME's MMU
 * (coco3-memory.ts), and the picture drawn by coco3-video.ts. The GIME still
 * answers the SAM's addresses: their V and F bits place the CoCo 1/2 picture,
 * $FFD8/$FFD9 set the CPU rate and $FFDE/$FFDF the map type, so the Mc6883
 * core keeps those bits here and draws nothing.
 *
 * The field is 263 lines (constants.ts); line 0 is the top of the top border.
 * HS falls at each line start, as on the CoCo 2, and raises the GIME's HBORD;
 * the first bottom-border line raises VBORD, and FS (PIA 0 CB1) is low for the
 * 6 lines after the bottom border. The GIME's IRQ joins PIA 0's on the CPU's
 * IRQ, its FIRQ PIA 1's on FIRQ.
 *
 * UNVERIFIED: the CPU rate follows R1 alone (1.79 MHz for every address with
 * it set, 0.89 MHz without), as Super Extended BASIC uses it; whether the
 * GIME keeps the SAM's address-dependent rate (R0) is not in the references
 * read. VBORD is raised at the start of the first bottom-border line, not the
 * few clocks into it the GIME may take.
 */

import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { BeamInfo } from '@/debug/beam-log.ts';
import type { BorderMode, SettingsView } from '@/machines/machine.ts';
import type { OcrResult } from '@/ocr/ocr.ts';
import { cocoScreenText } from '@/ocr/coco.ts';
import { CocoMachine } from './coco-machine.ts';
import type { CocoMemory } from './memory.ts';
import { Coco3Memory, type Coco3Ram } from './coco3-memory.ts';
import { Coco3Video, type Coco3Monitor } from './coco3-video.ts';
import { GIME_HBORD, GIME_VBORD, type Gime } from './gime.ts';
import { COCO3_KEY_MATRIX } from './keyboard.ts';
import {
  COCO3_BORDER_LEFT, COCO3_FRAME_HZ, COCO3_FS_HIGH_LINE,
  COCO3_FS_LOW_LINE, COCO3_LINES_PER_FRAME, COCO3_SCREEN_HEIGHT, COCO3_SCREEN_WIDTH,
  COCO3_TSTATES_PER_FRAME, COCO3_VISIBLE_LINES, COCO_CLOCK_PER_LINE,
} from './constants.ts';

/** The SAM's R1 bit ($FFD8 clears it, $FFD9 sets it). */
const SAM_R1 = 0x1000;

export class Coco3Machine extends CocoMachine {
  declare readonly memory: Coco3Memory;
  readonly gime: Gime;
  readonly video3 = new Coco3Video();
  /** The clock the fast timer was last brought up to. */
  private timerAt = 0;

  constructor(display?: IScreenRenderer | null) {
    super('coco3', display);
    this.gime = this.memory.gime;
    this.keyboard.addKeys(COCO3_KEY_MATRIX);
    const { cpu, memory, sam } = this;
    // A bus cycle is 1 half-cycle at 1.79 MHz and 2 at 0.89 MHz.
    cpu.read = (addr) => {
      const value = memory.readByte(addr);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, value, 'read');
      this.clock += (sam.reg & SAM_R1) !== 0 ? 1 : 2;
      return value;
    };
    cpu.write = (addr, val) => {
      memory.writeByte(addr, val);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, val & 0xFF, 'write');
      this.clock += (sam.reg & SAM_R1) !== 0 ? 1 : 2;
    };
  }

  protected override createMemory(): CocoMemory { return new Coco3Memory(this.sam); }
  protected override get maxCartridgeBytes(): number { return 0x8000; }
  protected override get fieldLines(): number { return COCO3_LINES_PER_FRAME; }
  protected override get frameHz(): number { return COCO3_FRAME_HZ; }

  override get pixels(): Uint8Array { return this.video3.pixels; }
  protected override framePixels(): Uint8Array { return this.video3.pixels; }
  override get frameWidth(): number { return COCO3_SCREEN_WIDTH; }
  override get frameHeight(): number { return COCO3_SCREEN_HEIGHT; }
  override get tStatesPerFrame(): number { return COCO3_TSTATES_PER_FRAME; }

  /** Kilobytes of RAM fitted. Changing it power-cycles the machine. */
  get ramSize(): Coco3Ram { return this.memory.ramSize; }
  setRamSize(kb: Coco3Ram): void {
    if (kb === this.memory.ramSize) return;
    const wasActive = this.running || this.starting;
    this.stop();
    this.memory.ramSize = kb;
    this.memory.ram.fill(0);
    this.memory.remap();
    this.reset();
    if (wasActive) void this.start();
  }

  override applySettings(view: SettingsView): void {
    super.applySettings(view);
    const monitor = view.get<string>('coco3-monitor', 'cmp');
    this.setMonitor(monitor === 'rgb' ? 'rgb' : 'cmp');
    this.setRamSize(view.get('coco3-512k', false) ? 512 : 128);
  }

  setMonitor(monitor: Coco3Monitor): void {
    this.video3.monitor = monitor;
    this.gime.coloursDirty = true;
    this.needsDisplay = true;
  }

  // ── Interrupts and the timer ──────────────────────────────────────────

  /** Bring the fast timer up to now, then drive the CPU's lines. The frame
   *  loop calls this after every instruction, so the timer's TMR lands within
   *  an instruction of when it falls due. */
  protected override updateInterrupts(): void {
    const gime = this.gime;
    if (gime === undefined) return; // the base constructor, before the GIME is wired
    const elapsed = this.clock - this.timerAt;
    this.timerAt = this.clock;
    // A half-cycle is 8 master ticks: two counts of the 279 ns clock.
    if (gime.fastTimer && elapsed > 0) gime.count(elapsed * 2);
    this.cpu.setIRQ(this.pia0.irq || gime.irq);
    this.cpu.setFIRQ(this.pia1.irq || gime.firq);
  }

  protected override resetHardware(): void {
    this.gime.reset();
    this.timerAt = this.clock;
    super.resetHardware();
    // The SAM's reset put the map type back to ROM: the slots follow it.
    this.memory.remap();
  }

  // ── The field ─────────────────────────────────────────────────────────

  protected override lineStart(line: number): void {
    const { gime, pia0, video3 } = this;
    pia0.setCA1(false);
    gime.raise(GIME_HBORD);
    gime.lineTick();
    if (this.cartAutostart) {
      this.pia1.setCB1(false);
      this.pia1.setCB1(true);
    }
    if (line === 0) video3.startField(gime, this.sam);
    if (line < COCO3_VISIBLE_LINES) {
      const mem = this.memory;
      video3.line(line, gime, this.vdg, this.sam, mem.ram, mem.physMask, mem.physFill);
      if (line === video3.topBorder + video3.bodyLines) gime.raise(GIME_VBORD);
    } else if (line === COCO3_FS_LOW_LINE) {
      pia0.setCB1(false);
    } else if (line === COCO3_FS_HIGH_LINE) {
      pia0.setCB1(true);
    }
  }

  override beamInfo(): BeamInfo {
    return {
      cyclesPerLine: COCO_CLOCK_PER_LINE,
      linesPerFrame: COCO3_LINES_PER_FRAME,
      displayStart: 0,
      note: 'Time is in half-cycles of 8 master ticks (1.79 MHz): a CPU cycle is 2 at 0.89 MHz and 1 at 1.79 MHz. The GIME field is 263 lines of 114. Line 0 is the first top-border line; the body starts at line 25 (192 or CoCo 1/2 lines), 23 (200) or 8 (225); FS (PIA 0 CB1) is low from line 244 to 249.',
    };
  }

  override setBorderSize(mode: BorderMode): void {
    const frac = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(COCO3_BORDER_LEFT * (1 - frac));
    const cropY = Math.round(8 * (1 - frac));
    this.display?.setViewport(
      cropX, cropY, COCO3_SCREEN_WIDTH - cropX * 2, COCO3_SCREEN_HEIGHT - cropY * 2,
    );
  }

  // ── Snapshots ─────────────────────────────────────────────────────────

  override stateRomCrcs(): number[] { return [crc32(this.memory.rom)]; }

  override saveState(w: StateWriter, withMedia: boolean): void {
    super.saveState(w, withMedia);
    w.section('GIME', () => {
      w.u16(this.memory.ramSize);
      this.gime.saveState(w);
    });
  }

  override loadState(r: StateReader): void {
    super.loadState(r);
    const s = r.section('GIME');
    const kb = s.u16();
    this.memory.ramSize = kb === 512 ? 512 : 128;
    this.gime.loadState(s);
    this.timerAt = this.clock;
    this.updateInterrupts();
  }

  // ── Debug, OCR, export ────────────────────────────────────────────────

  override basicRam(): Uint8Array { return this.memory.mappedRam(); }

  /** The text on screen: the 32x16 CoCo 1/2 screen, or a 32-80 column CoCo 3
   *  text screen. Empty in a graphics mode. */
  override ocrScreenForMcp(_mode?: string): string {
    const { gime, memory } = this;
    if (gime.cocoMode) {
      if (this.vdg.graphics) return '';
      const at = gime.videoBase;
      return cocoScreenText(memory.ram.subarray(at, at + 0x10000), this.sam.displayBase);
    }
    if ((gime.vmode & 0x80) !== 0) return '';
    const hres = (gime.vres >> 2) & 7;
    const cols = (hres & 4 ? 64 : 32) + ((hres & 1) !== 0 ? (hres & 4 ? 16 : 8) : 0);
    const lpr = [1, 2, 3, 8, 9, 10, 11, 192][gime.vmode & 7];
    const rows = Math.floor(this.video3.bodyLines / lpr);
    const lines: string[] = [];
    let at = gime.videoBase;
    for (let r = 0; r < rows; r++) {
      let line = '';
      for (let c = 0; c < cols; c++) {
        const ch = memory.ram[((at + c * 2) & memory.physMask) | memory.physFill] & 0x7F;
        line += ch >= 0x20 && ch < 0x7F ? String.fromCharCode(ch) : ' ';
      }
      lines.push(line.replace(/\s+$/, ''));
      at += (gime.hofs & 0x80) !== 0 ? 256 : cols * 2;
    }
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    return lines.join('\n');
  }

  /** The TEXT overlay takes over no cells on the CoCo 3 yet: its text comes
   *  back unstyled. */
  override ocrScreenStyled(): OcrResult {
    const text = this.ocrScreenForMcp();
    const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return {
      text, html: escaped, mask: [], grid: '32x16',
      cellWidth: 8, cellHeight: 12, cols: 0, rows: 0,
    };
  }

  override blankTextCells(_result: OcrResult): void {}

  override ramExportBytes(): { data: Uint8Array; filename: string } {
    const m = this.memory;
    return { data: m.ram.slice(m.physFill, m.physFill + m.ramSize * 1024), filename: 'coco3-ram.bin' };
  }
}
