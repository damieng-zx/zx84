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

import type { HardwareColors } from '@/display/recolor.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { BeamInfo } from '@/debug/beam-log.ts';
import type { BorderMode, MachineDescriptor, SettingsView } from '@/machines/machine.ts';
import type { OcrGridName, OcrResult } from '@/ocr/ocr.ts';
import { cocoOcrResult, cocoScreenCells, cocoScreenText, type CocoOcrCells } from '@/ocr/coco.ts';
import { CocoMachine, cssColour, type CocoTextField } from './coco-machine.ts';
import { cocoDescriptor, type Coco3Picture } from './meta.ts';
import type { CocoMemory } from './memory.ts';
import { Coco3Memory, type Coco3Ram } from './coco3-memory.ts';
import { Coco3Video, type Coco3Monitor } from './coco3-video.ts';
import { GIME_HBORD, GIME_VBORD, type Gime } from './gime.ts';
import { COCO3_KEY_MATRIX } from './keyboard.ts';
import {
  COCO3_FRAME_HZ, COCO3_FS_HIGH_LINE,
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
  private borderMode: BorderMode = 2;
  /** The picture's place as the screen was last told it. */
  private shownPicture = '';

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
  override get hardwareColors(): HardwareColors | undefined { return this.video3.monitorColors; }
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
    if (line === 0) {
      video3.startField(gime, this.sam);
      this.pictureMoved();
    }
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

  // ── The picture's place, the border and the descriptor ────────────────

  /** This field's picture: its place moves with the mode (a CoCo 1/2 or
   *  512-wide mode is 128 pixels in, a 640-wide one 64; the body starts 25,
   *  23 or 8 lines down). */
  private get picture(): Coco3Picture {
    const v = this.video3;
    if (v === undefined) return { left: 128, width: 512, top: 25, height: 192 };
    return { left: v.pictureLeft, width: v.pictureWidth, top: v.topBorder, height: v.bodyLines };
  }

  /** The descriptor's active area is this field's picture, so the border
   *  crop and the TEXT overlay measure from where the picture really is. */
  override get descriptor(): MachineDescriptor {
    return cocoDescriptor(this.model, 'us', this.picture);
  }

  /** At the top of a field: when the picture has moved, crop the frame to it
   *  again and tell the host the screen's shape changed. */
  private pictureMoved(): void {
    const p = this.picture;
    const key = `${p.left},${p.width},${p.top},${p.height}`;
    if (key === this.shownPicture) return;
    this.shownPicture = key;
    this.applyViewport();
    this.onScreenChange?.();
  }

  /** Normal shows the whole frame, Small half of each border, None the
   *  picture alone. The crop is the one the TEXT overlay works out from the
   *  descriptor, so the overlay stays on the characters. */
  override setBorderSize(mode: BorderMode): void {
    this.borderMode = mode;
    this.applyViewport();
  }

  private applyViewport(): void {
    if (!this.display) return;
    const frac = this.borderMode === 2 ? 1 : this.borderMode === 1 ? 0.5 : 0;
    const p = this.picture;
    const right = COCO3_SCREEN_WIDTH - p.left - p.width;
    const bottom = COCO3_SCREEN_HEIGHT - p.top - p.height;
    const x = Math.round(p.left * (1 - frac));
    const y = Math.round(p.top * (1 - frac));
    const w = COCO3_SCREEN_WIDTH - x - Math.round(right * (1 - frac));
    const h = COCO3_SCREEN_HEIGHT - y - Math.round(bottom * (1 - frac));
    this.display.setViewport(x, y, w, h);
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
    // The RAM the state was saved with is fitted now: record it, or the next
    // settings push would change it back and power-cycle the machine.
    this.host?.setFlagSetting?.('coco3-512k', this.memory.ramSize === 512);
  }

  // ── Debug, OCR, export ────────────────────────────────────────────────

  override basicRam(): Uint8Array { return this.memory.mappedRam(); }

  /** The text on screen: the 32x16 CoCo 1/2 screen, or a 32-80 column CoCo 3
   *  text screen. Empty in a graphics mode. */
  override ocrScreenForMcp(_mode?: string): string {
    if (this.gime.cocoMode) {
      if (this.vdg.graphics) return '';
      return cocoScreenText(this.compatRam(), this.sam.displayBase);
    }
    const t = this.nativeText();
    if (t === null) return '';
    const lines: string[] = [];
    for (let r = 0; r < t.rows; r++) {
      lines.push(t.cells.chars.slice(r * t.cols, (r + 1) * t.cols).join('').replace(/\s+$/, ''));
    }
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    return lines.join('\n');
  }

  /** The 64K the CoCo 1/2 picture is drawn from, as the GIME reads it: the
   *  SAM's offset counts from the GIME's video start, and the address folds
   *  into the RAM fitted (the top 128K, $60000-$7FFFF, on a 128K machine).
   *  Only the text screen's 512 bytes are copied. */
  private compatRam(): Uint8Array {
    const { memory } = this;
    const view = this.compatView;
    const base = this.gime.videoBase;
    const from = this.sam.displayBase;
    for (let i = 0; i < 512; i++) {
      const a = (from + i) & 0xFFFF;
      view[a] = memory.ram[((base + a) & memory.physMask) | memory.physFill];
    }
    return view;
  }
  private readonly compatView = new Uint8Array(0x10000);

  /** A CoCo 3 text screen as cells: each character, its attribute (0 without
   *  attributes), and whether it is text the overlay takes over. Null in a
   *  graphics mode or a CoCo 1/2 mode. */
  private nativeText(): {
    cols: number; rows: number; lpr: number; cellWidth: number;
    cells: CocoOcrCells; attrs: Uint8Array;
  } | null {
    const { gime, memory, video3 } = this;
    if (gime.cocoMode || (gime.vmode & 0x80) !== 0) return null;
    const hres = (gime.vres >> 2) & 7;
    const wide = (hres & 1) !== 0;
    const cols = (hres & 4 ? 64 : 32) + (wide ? (hres & 4 ? 16 : 8) : 0);
    const lpr = Math.min([1, 2, 3, 8, 9, 10, 11, 192][gime.vmode & 7], video3.bodyLines);
    const rows = Math.floor(video3.bodyLines / lpr);
    const attrOn = (gime.vres & 1) !== 0;
    const chars: string[] = [];
    const mask: boolean[] = [];
    const attrs = new Uint8Array(cols * rows);
    let at = gime.videoBase;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = at + c * 2;
        const ch = memory.ram[(a & memory.physMask) | memory.physFill] & 0x7F;
        attrs[r * cols + c] = attrOn ? memory.ram[((a + 1) & memory.physMask) | memory.physFill] : 0;
        const printable = ch >= 0x20 && ch < 0x7F;
        chars.push(printable ? String.fromCharCode(ch) : ' ');
        mask.push(printable && ch !== 0x20);
      }
      at += (gime.hofs & 0x80) !== 0 ? 256 : cols * 2;
    }
    return {
      cols, rows, lpr, cellWidth: video3.pictureWidth / cols,
      cells: { chars, mask, cols, rows } as CocoOcrCells, attrs,
    };
  }

  /** Where the text grid sits in the frame: the CoCo 1/2 screen fills the
   *  picture; a CoCo 3 one is its rows of LPR lines from the body's top. */
  override get textField(): CocoTextField | undefined {
    const t = this.nativeText();
    const v = this.video3;
    return {
      x: v.pictureLeft, y: v.topBorder, width: v.pictureWidth,
      height: t === null ? v.bodyLines : t.rows * t.lpr,
    };
  }

  /** The text screen for the TEXT overlay, each cell in its ink: read off the
   *  picture in a CoCo 1/2 mode, from the attribute byte's foreground (palette
   *  8-15) in a CoCo 3 mode. */
  override ocrScreenStyled(): OcrResult {
    if (this.gime.cocoMode) {
      const cells = cocoScreenCells(this.compatRam(), this.sam.displayBase);
      if (this.vdg.graphics) cells.mask.fill(false);
      const px = this.video3.pixels32;
      const top = this.video3.topBorder;
      const ink = (i: number): string => {
        const x0 = this.video3.pictureLeft + (i % 32) * 16;
        const y0 = top + Math.floor(i / 32) * 12;
        const paper = px[y0 * COCO3_SCREEN_WIDTH + x0];
        for (let y = 0; y < 12; y++) {
          for (let x = 0; x < 16; x++) {
            const c = px[(y0 + y) * COCO3_SCREEN_WIDTH + x0 + x];
            if (c !== paper) return cssColour(c);
          }
        }
        return cssColour(paper ^ 0x00FFFFFF);
      };
      return cocoOcrResult(cells, ink);
    }
    const t = this.nativeText();
    if (t === null) {
      return { text: '', html: '', mask: [], grid: '32x16', cellWidth: 8, cellHeight: 8, cols: 0, rows: 0 };
    }
    const colours = this.video3.colours;
    const result = cocoOcrResult(t.cells, (i) => cssColour(colours[8 + ((t.attrs[i] >> 3) & 7)]));
    return {
      ...result,
      grid: `${t.cols}x${t.rows}` as OcrGridName,
      cellWidth: t.cellWidth, cellHeight: t.lpr,
    };
  }

  /** Paint the cells the TEXT overlay has taken over in their paper. */
  override blankTextCells(result: OcrResult): void {
    const px = this.video3.pixels32;
    const v = this.video3;
    if (this.gime.cocoMode) {
      for (let i = 0; i < result.mask.length; i++) {
        if (!result.mask[i]) continue;
        const x0 = v.pictureLeft + (i % 32) * 16;
        const y0 = v.topBorder + Math.floor(i / 32) * 12;
        const paper = px[y0 * COCO3_SCREEN_WIDTH + x0];
        for (let y = 0; y < 12; y++) {
          const at = (y0 + y) * COCO3_SCREEN_WIDTH + x0;
          px.fill(paper, at, at + 16);
        }
      }
    } else {
      const t = this.nativeText();
      if (t === null) return;
      for (let i = 0; i < result.mask.length && i < t.attrs.length; i++) {
        if (!result.mask[i]) continue;
        const paper = v.colours[t.attrs[i] & 7];
        const x0 = v.pictureLeft + (i % t.cols) * t.cellWidth;
        const y0 = v.topBorder + Math.floor(i / t.cols) * t.lpr;
        for (let y = 0; y < t.lpr; y++) {
          const at = (y0 + y) * COCO3_SCREEN_WIDTH + x0;
          px.fill(paper, at, at + t.cellWidth);
        }
      }
    }
    this.display?.updateTexture(v.pixels);
  }

  override ramExportBytes(): { data: Uint8Array; filename: string } {
    const m = this.memory;
    return { data: m.ram.slice(m.physFill, m.physFill + m.ramSize * 1024), filename: 'coco3-ram.bin' };
  }
}
