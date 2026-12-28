/**
 * Acorn Electron motherboard.
 *
 * A 2 MHz 6502 with 32K RAM and a 32K ROM holding the OS and BASIC, all run by
 * one custom chip, the ULA (see `electron-ula.ts`): it draws the picture,
 * decides who may use RAM, pages the ROMs, reads the keyboard, makes the sound
 * and drives the cassette. The frame loop runs the CPU a scanline (128 cycles)
 * at a time, drawing each line as it finishes so mid-frame mode and palette
 * changes show.
 *
 * Memory timing follows the ElectrEm notes: ROM runs at 2 MHz; any RAM access
 * drops the CPU to the 1 MHz clock (costing a cycle, plus another when the
 * 2 MHz and 1 MHz clocks are out of step); and in modes 0-3, while the ULA is
 * fetching display bytes (the first 40 µs of each of the 256 picture lines),
 * a RAM access waits for the fetch to finish. FRED and JIM (0xFC/0xFD) are
 * also 1 MHz.
 */

import type { HardwareColors } from '@/display/recolor.ts';
import {
  AcornMachineBase, acornRomRequest, VIDEO_HIGH, VIDEO_LOW,
} from '@/machines/shared/acorn/acorn-machine.ts';
import type { AcornTextLayout } from '@/machines/shared/acorn/text-layout.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import { electronChips } from './chip-dump.ts';
import type { BeamInfo } from '@/debug/beam-log.ts';
import { accessTime } from '@/debug/m6502/bus-cycles.ts';
import { M6502Trace } from '@/debug/m6502/trace.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  AuxRomRequest, Machine, MachineDescriptor, MachineKind, SettingsView,
} from '@/machines/machine.ts';
import { trimmedText } from '@/ocr/acorn-bitmap.ts';
import type { OcrResult } from '@/ocr/ocr.ts';
import {
  ocrElectronBitmap, findElectronFont, ELECTRON_MODE_COLS, ELECTRON_MODE_ROWS,
} from '@/ocr/electron.ts';
import { ELECTRON_ROM_SIZE, type ElectronModel } from './models.ts';
import { ElectronMemory } from './electron-memory.ts';
import { ElectronKeyboard } from './electron-keyboard.ts';
import {
  ElectronUla, INT_DISPLAY_END, INT_RTC, MODE_DISPEND, MODE_MAX_RA,
} from './electron-ula.ts';
import { wireElectronIo } from './electron-io.ts';
import { ElectronPlus1, PLUS1_ROM_PAGE, CART_PAGES } from './peripherals/plus1.ts';
import { ADFS_SECTORS_PER_TRACK } from '@/media/floppy/adfs.ts';
import { SSD_SECTORS_PER_TRACK } from '@/media/floppy/ssd.ts';
import { DFS_ROM_PAGE, ElectronPlus3, PLUS3_ROM_PAGE } from './peripherals/plus3.ts';
import { electronDescriptor } from './descriptor.ts';
import { createElectronServices, type ElectronServices } from './services/index.ts';
import {
  ELECTRON_ACTIVE_WIDTH, ELECTRON_BORDER_LEFT, ELECTRON_BORDER_TOP,
  ELECTRON_CYCLES_PER_LINE, ELECTRON_FETCH_CYCLES, ELECTRON_LINES_PER_FRAME,
  ELECTRON_SCREEN_HEIGHT, ELECTRON_SCREEN_WIDTH, ELECTRON_TSTATES_PER_FRAME,
} from './constants.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';

/** First line of the display-end interrupt window: the interrupt fires at the
 *  line equal to the mode's last displayed line (250 or 256). */
const PICTURE_LINES = 256;
const RTC_LINE = 100;
/** What each accuracy means for reading a beam position against the picture. */
const VIDEO_NOTES: Readonly<Record<'high' | 'mid' | 'low', string>> = {
  high: 'At High accuracy the picture is drawn as the beam goes (8 pixels a cycle, to within a couple of cycles), so a palette, mode or screen-memory write shows from the pixel the beam had reached',
  mid: 'At Mid accuracy each scanline is drawn whole when the beam reaches its end, with the state as it is then',
  low: 'At Low accuracy the picture is drawn at the end of the frame, so a mid-frame mode or palette change shows for the whole frame',
};
/** Pixels of the 640-wide picture the beam draws in a CPU cycle (the 80-cycle
 *  display fetch window spans the line). */
const PIXELS_PER_CYCLE = 8;

/** The Electron has no sound chip to feed: the ULA's beeper goes through the mixer. */
const NO_CHIP = { setSampleRate(): void {} };

export class ElectronMachine extends AcornMachineBase implements Machine {
  readonly kind: MachineKind = 'electron';
  readonly model: ElectronModel;
  readonly services: ElectronServices;

  readonly memory = new ElectronMemory();
  readonly keyboard = new ElectronKeyboard();
  readonly ula = new ElectronUla(this.cassette);

  /** Frame buffer, one RGBA pixel per ULA pixel across a 640-pixel line. */
  readonly pixels = new Uint8Array(ELECTRON_SCREEN_WIDTH * ELECTRON_SCREEN_HEIGHT * 4);
  private readonly pixels32 = new Uint32Array(this.pixels.buffer);

  /** Per-frame activity counters for the frame probe. */
  readonly activity = { beeperToggles: 0 };

  // ── Expansions (Hardware pane) ───────────────────────────────────────────
  /** Plus 1: cartridge slots, analogue ports, printer port, expansion ROM. */
  readonly plus1 = new ElectronPlus1();
  /** Plus 3: WD1770 disc interface and ADFS ROM; its DRQ/INTRQ drive the NMI. */
  readonly plus3 = new ElectronPlus3((asserted) => { if (asserted) this.cpu.nmi(); });
  plus1Fitted = false;
  plus3Fitted = false;
  /** The Plus 3's drives run the ACP 1770 DFS (Acorn DFS discs) instead of ADFS. */
  dfsFitted = false;
  /** Name of the cartridge in the Plus 1's front slot, '' when empty. */
  cartridgeName = '';
  private discAccum = 0;

  /** Nominal start cycle of the current scanline, for the display-fetch halt. */
  private lineStart = 0;
  /** The ULA is fetching display bytes on this line (modes 0-3, picture lines). */
  private fetchLine = false;
  /** The start of line `fLine` (its interrupts and fetch window) is done, so
   *  a frame resumed part-way through the line does not repeat it. */
  private lineLive = false;
  private prevSound = 0;

  /** The Plus 3 while one is fitted. */
  get disc(): ElectronPlus3 | null { return this.plus3Fitted ? this.plus3 : null; }

  protected readonly shiftCell = [13, 3] as const;
  protected get stickInputs() { return { channels: this.plus1.adc, max: 0xFF }; }
  protected setFire(player: number, pressed: boolean): void { this.plus1.fire[player] = pressed; }
  protected get physicalColours(): Uint32Array { return this.ula.colours; }
  protected get audioChip(): { setSampleRate(rate: number): void } { return NO_CHIP; }

  get descriptor(): MachineDescriptor { return electronDescriptor(this.model); }
  get frameWidth(): number { return ELECTRON_SCREEN_WIDTH; }
  get frameHeight(): number { return ELECTRON_SCREEN_HEIGHT; }
  get tStatesPerFrame(): number { return ELECTRON_TSTATES_PER_FRAME; }

  constructor(model: ElectronModel, display?: IScreenRenderer | null) {
    super(display);
    this.model = model;
    this.cpu.read = (addr) => {
      this.contend(addr);
      const value = this.memory.readByte(addr);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, value, 'read');
      return value;
    };
    this.cpu.write = (addr, val) => {
      this.contend(addr);
      // High accuracy: draw up to the beam with things as they were before a
      // write to screen memory, the mode or the palette changes them.
      if (this.frameVideo === VIDEO_HIGH && (addr < 0x8000 || (addr >= 0xFE07 && addr < 0xFF00 && (addr & 0x0F) >= 7))) {
        this.catchUpVideo(addr);
      }
      this.memory.writeByte(addr, val);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr & 0xFFFF, val & 0xFF, 'write');
    };
    // Beeper-only machine: nothing to balance against.
    this.mixer.beeperGain = 1;
    this.mixer.psgGain = 0;
    this.ula.onCapsLock = (on) => { this.keyboard.capsLock = on; };
    wireElectronIo(this);
    this.services = createElectronServices(this);
    this.ula.clear(this.pixels32);
  }

  loadROM(data: Uint8Array): void {
    this.memory.loadRom(data);
    this.setStatus(`Electron ROM loaded (${Math.min(data.length, 0x8000)} bytes)`);
  }

  /** Fit a ROM image into a paged window (Plus 1 slots, sideways sockets). */
  loadPagedRom(page: number, data: Uint8Array): void {
    this.memory.loadPagedRom(page, data);
  }

  /** Fit or remove the expansions and return the ROM loads they need. The ROMs
   *  are fitted at build time, so toggling a peripheral rebuilds the machine. */
  prepare(view: SettingsView): AuxRomRequest[] {
    this.setExpansions(
      view.get('electron-plus1', false), view.get('electron-plus3', false), view.get('electron-dfs', false),
    );
    this.prepareDrives(view);
    const requests: AuxRomRequest[] = [];
    if (this.plus1Fitted) {
      requests.push(acornRomRequest({
        cacheKey: 'electron-plus1-100', source: 'electron/plus1.rom',
        name: 'Electron Plus 1', failId: 'electron-plus1',
        apply: (data) => this.installPlus1Rom(data),
      }));
    }
    if (this.plus3Fitted) {
      requests.push(acornRomRequest(this.dfsFitted ? {
        cacheKey: 'electron-plus3-acpdfs200', source: 'electron/dfs.rom',
        name: 'Electron ACP 1770 DFS', failId: 'electron-dfs',
        apply: (data) => this.installDfsRom(data),
      } : {
        cacheKey: 'electron-plus3-adfs100', source: 'electron/plus3.rom',
        name: 'Electron Plus 3 ADFS', failId: 'electron-plus3',
        apply: (data) => this.installPlus3Rom(data),
      }));
    }
    return requests;
  }

  /** Fit the first `count` Plus 3 drives. */
  setDriveCount(count: number): void {
    this.driveCount = count;
    this.plus3.setDriveCount(count);
  }

  /** `dfs` swaps the Plus 3's ADFS ROM for the ACP 1770 DFS: the same WD1770
   *  interface, but Acorn DFS discs (.ssd/.dsd) instead of ADFS ones. */
  setExpansions(plus1: boolean, plus3: boolean, dfs = false): void {
    this.plus1Fitted = plus1;
    this.plus3Fitted = plus3;
    this.dfsFitted = plus3 && dfs;
    this.plus3.setFormatSectors(this.dfsFitted ? SSD_SECTORS_PER_TRACK : ADFS_SECTORS_PER_TRACK);
    if (!plus1) {
      this.memory.setExpansionRom(PLUS1_ROM_PAGE, null);
      this.ejectCartridge();
    }
    if (!plus3 || dfs) this.memory.setExpansionRom(PLUS3_ROM_PAGE, null);
    if (!plus3 || !dfs) this.memory.setExpansionRom(DFS_ROM_PAGE, null);
    if (!plus3) {
      this.plus3.ejectDisk(0);
      this.plus3.ejectDisk(1);
    }
  }

  installPlus1Rom(data: Uint8Array): void { this.memory.setExpansionRom(PLUS1_ROM_PAGE, data); }
  installPlus3Rom(data: Uint8Array): void { this.memory.setExpansionRom(PLUS3_ROM_PAGE, data); }
  installDfsRom(data: Uint8Array): void { this.memory.setExpansionRom(DFS_ROM_PAGE, data); }

  /** Put a cartridge in the Plus 1's front slot (its two 16K banks are ROMs 2
   *  and 3). The caller resets the machine so the OS finds it. */
  insertCartridge(data: Uint8Array, name: string): void {
    const [lo, hi] = ElectronPlus1.cartridgeBanks(data);
    this.memory.setExpansionRom(CART_PAGES[0], lo);
    this.memory.setExpansionRom(CART_PAGES[1], hi);
    this.cartridgeName = name;
  }

  ejectCartridge(): void {
    this.memory.setExpansionRom(CART_PAGES[0], null);
    this.memory.setExpansionRom(CART_PAGES[1], null);
    this.cartridgeName = '';
  }

  applySettings(view: SettingsView): void {
    this.applyShared(view);
    this.ula.paletteMode = view.get<'pal' | 'measured'>('bbc-color-map', 'pal');
  }

  // ── Reset ────────────────────────────────────────────────────────────────

  /** The BREAK key: reset the CPU and ULA modes but leave RAM, and the ULA's
   *  power-on flag, alone so the OS recognises a warm start. Safe while running. */
  breakReset(): void {
    this.resetHardware(false);
    this.setStatus('BREAK');
  }

  /** With `power`, the ULA flags a cold start so the OS clears memory and shows
   *  its banner. */
  protected resetHardware(power: boolean): void {
    this.resetShared();
    this.memory.reset();
    if (power) this.ula.reset(); else this.ula.breakReset();
    this.plus1.reset();
    this.plus3.reset();
    this.discAccum = 0;
    this.keyboard.reset();
    this.keyboard.capsLock = false;
    this.lineLive = false;
    this.lineStart = this.cpu.tStates;
    this.fetchLine = false;
    this.activity.beeperToggles = 0;
    this.prevSound = 0;
    this.ula.clear(this.pixels32);
  }

  get hardwareColors(): HardwareColors | undefined { return this.ula.hardwareColors; }

  // ── Memory timing ────────────────────────────────────────────────────────

  /** Charge the CPU for the speed of the memory it is about to touch. */
  private contend(addr: number): void {
    const cpu = this.cpu;
    if (addr < 0x8000) {
      let t = cpu.tStates;
      if (this.fetchLine && (this.ula.dispMode & 4) === 0) {
        // The ULA owns RAM until it has fetched this line's bytes.
        const end = this.lineStart + ELECTRON_FETCH_CYCLES;
        if (t < end) t = end;
      }
      cpu.tStates = t + 1 + (t & 1);                // 1 MHz access, aligned to its clock
    } else if (addr >= 0xFC00 && addr < 0xFE00) {
      cpu.tStates += 1 + (cpu.tStates & 1);          // FRED / JIM
    } else if (addr < 0xC000 && (this.memory.romPage & 0x0E) === 8) {
      cpu.tStates += 1 + (cpu.tStates & 1);          // keyboard pages
    }
  }

  // ── Beam ─────────────────────────────────────────────────────────────────

  /** Frame line 0 is the first line of the 256-line picture; the RTC
   *  interrupt is raised at the start of line 100 and display end at the
   *  start of line 250 or 256. Each line is drawn when the CPU reaches its end. */
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: ELECTRON_CYCLES_PER_LINE,
      linesPerFrame: ELECTRON_LINES_PER_FRAME,
      displayStart: 0,
      note: 'line 0 is the first line of the picture, whose bytes the ULA fetches in the first 80 cycles of each line; the RTC interrupt is raised at the start of line 100 and display end at the start of line 256 (250 in modes 3 and 6). '
        + VIDEO_NOTES[this.videoAccuracy],
    };
  }
  /** An opcode is never read from the hardware pages, where reads have side effects. */
  protected override peekOpcode(addr: number): number {
    return addr >= 0xFC00 && addr < 0xFF00 ? -1 : this.memory.peekByte(addr);
  }

  // ── Frame ────────────────────────────────────────────────────────────────

  /** Draw the scanline in progress up to where the beam is for a write the CPU
   *  is making to `addr` now (the 6502 core calls its bus before it counts the
   *  instruction's cycles, so the access's own cycle is worked out). */
  private catchUpVideo(addr: number): void {
    if (!this.frameOpen || this.fLine >= PICTURE_LINES) return;
    const pc = this.insnPc;
    const t = accessTime(this.cpu.tStates, this.peekOpcode(pc), pc, addr, true, false);
    const x = Math.floor(t - this.lineStart) * PIXELS_PER_CYCLE;
    if (x > 0) {
      this.ula.drawTo(this.fLine, this.memory.ram, this.pixels32, ELECTRON_BORDER_TOP + this.fLine, x);
    }
  }

  protected execCpu(): void { this.cpu.step(); }

  /** Run the cassette, the ULA and the disc interface for the CPU cycles just
   *  executed and put the ULA's interrupt line on the CPU. */
  protected tickChips(elapsed: number): void {
    const now = this.cpu.tStates;
    this.cassette.step(elapsed, now);
    this.ula.tick(elapsed, now);
    if (this.plus3Fitted) {
      this.discAccum += elapsed;
      const disc = this.discAccum >> 1;                   // 1 MHz disc clock
      this.discAccum &= 1;
      if (disc > 0) this.plus3.tick(disc);
    }
    this.cpu.setIRQ(this.ula.irq);
  }

  protected runFrame(): void {
    const skipAudio = this.speedMultiplier !== 1 || this.cassette.turboActive;
    const cpu = this.cpu;
    const ula = this.ula;
    // A frame a stop left part-way carries on from the line it was in.
    if (!this.openFrame(ELECTRON_TSTATES_PER_FRAME)) {
      this.activity.beeperToggles = 0;
      ula.startFrame();
      this.fLine = 0;
      this.lineLive = false;
      this.frameVideo = this.chosenVideo();
    }
    this.memWatchHit = null;

    for (; this.fLine < ELECTRON_LINES_PER_FRAME; this.fLine++) {
      const line = this.fLine;
      const lineEnd = this.frameStartT + (line + 1) * ELECTRON_CYCLES_PER_LINE;
      if (!this.lineLive) {
        this.lineLive = true;
        this.lineStart = lineEnd - ELECTRON_CYCLES_PER_LINE;
        const mode = ula.dispMode;
        if (line === RTC_LINE) ula.raise(INT_RTC);
        if ((line === 250 || line === PICTURE_LINES) && line === MODE_DISPEND[mode]) {
          ula.raise(INT_DISPLAY_END);
        }
        this.fetchLine = line < MODE_DISPEND[mode] && ula.screenRa < 8;
        cpu.setIRQ(ula.irq);
      }

      while (cpu.tStates < lineEnd) {
        if (this.checkStops(cpu.pc)) { this.leaveFrameOpen(); return; }
        const before = cpu.tStates;
        this.beforeInsn(cpu.pc);
        cpu.step();
        const stopped = this.afterInsn();
        const elapsed = cpu.tStates - before;
        this.tickChips(elapsed);
        if (!skipAudio) {
          this.mixer.accumulate(ula.soundLevel, elapsed);
          this.mixer.generateSamples(this.audio, null, false);
          if (ula.soundLevel !== this.prevSound) {
            this.prevSound = ula.soundLevel;
            this.activity.beeperToggles++;
          }
        }
        // Stop on the instruction that tripped a memory watchpoint, with the
        // frame open.
        if (stopped) { this.leaveFrameOpen(); return; }
      }
      this.lineLive = false;
      // Mid and High draw the line (what High has not drawn already) as it
      // ends; Low only moves the counters on and draws the frame at its end.
      if (line < PICTURE_LINES) {
        if (this.frameVideo === VIDEO_LOW) ula.advanceLine(line);
        else ula.renderLine(line, this.memory.ram, this.pixels32, ELECTRON_BORDER_TOP + line);
      }
    }
    if (this.frameVideo === VIDEO_LOW) ula.renderFrame(this.memory.ram, this.pixels32, ELECTRON_BORDER_TOP);

    this.finishFrame();
  }

  /** What the Plus 1's printer port has been sent, for the Save menu's printer
   *  entry; null while nothing has been printed or no Plus 1 is fitted. */
  printerExportBytes(): { data: Uint8Array; filename: string } | null {
    const printed = this.plus1Fitted ? this.plus1.printed : [];
    return printed.length > 0 ? { data: Uint8Array.from(printed), filename: 'electron-printer.txt' } : null;
  }

  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.ram.slice(), filename: `${this.model}-ram-32k.bin` };
  }

  /** Execution trace: BaseMachine's startTrace/stopTrace drive it and
   *  beforeInsn feeds it (debug/m6502/trace.ts). */
  protected override tracer = new M6502Trace(this, { io: [[0xFC00, 0xFEFF]], ioLabel: electronIoLabel });

  // ── Text recognition ─────────────────────────────────────────────────────

  /** Where the current mode's character grid sits in the frame buffer. */
  textLayout(): AcornTextLayout {
    const mode = this.ula.dispMode;
    const cols = ELECTRON_MODE_COLS[mode];
    const rows = ELECTRON_MODE_ROWS[mode];
    return {
      cols, rows,
      x: ELECTRON_BORDER_LEFT,
      y: ELECTRON_BORDER_TOP,
      cellW: ELECTRON_ACTIVE_WIDTH / cols,
      cellH: MODE_MAX_RA[mode],
      glyphH: 8,
    };
  }

  private ocrInput() {
    return {
      ram: this.memory.ram,
      screenStart: this.ula.screenStart,
      mode: this.ula.dispMode,
      font: findElectronFont(this.memory.osRom),
      pens: this.ula.pens,
      palette: this.ula.colours,
    };
  }

  /** The chips, for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return electronChips(this); }

  /** Screen text for the MCP `ocr` tool, read by matching the OS font. */
  ocrScreenForMcp(_mode?: string): string {
    return trimmedText(ocrElectronBitmap(this.ocrInput()).text);
  }

  /** Styled OCR (text + coloured HTML + match mask + paper) for the TEXT overlay. */
  ocrScreenStyled(): OcrResult { return ocrElectronBitmap(this.ocrInput()); }

  // ── Snapshots (.elkstate; see shared/native-state.ts for the container) ──

  /** CRC-32s of the BASIC and OS ROMs and of what each of the sixteen paged
   *  windows holds besides a cartridge (which is in the state itself; an
   *  empty window counts as 0), for the snapshot header. */
  stateRomCrcs(): number[] {
    const mem = this.memory;
    const crcs = [crc32(mem.basicRom), crc32(mem.osRom)];
    for (let page = 0; page < mem.roms.length; page++) {
      const rom = (CART_PAGES as readonly number[]).includes(page) ? mem.roms[page] : mem.expansion[page] ?? mem.roms[page];
      crcs.push(rom ? crc32(rom) : 0);
    }
    return crcs;
  }

  /** The expansions fitted, as the Hardware pane names them. */
  private static expansionsName(plus1: boolean, plus3: boolean, dfs: boolean): string {
    return `${plus1 ? 'a Plus 1' : 'no Plus 1'} and ${plus3 ? `a Plus 3 (${dfs ? 'DFS' : 'ADFS'})` : 'no Plus 3'}`;
  }

  /**
   * Write the machine's state between frames: the CPU, the RAM and paging,
   * the ULA, the cassette, the expansions (with the joysticks on the Plus 1's
   * analogue port as held) and a Plus 1 cartridge. `withMedia`
   * adds the discs and the tape; the refresh path leaves them to the shell.
   * Host input (held keys) is live state, not machine state.
   */
  saveState(w: StateWriter, withMedia: boolean): void {
    this.completeFrame();
    // The expansions first, so a restore can refuse a mismatch before it
    // changes anything.
    w.section('CONF', () => {
      w.bool(this.plus1Fitted); w.bool(this.plus3Fitted); w.bool(this.dfsFitted); w.u8(this.driveCount);
    });
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameNumber); w.f64(this.frameStartT); w.f64(this.frameEndT);
      w.u32(this.bootShiftFrames); w.u8(this.discAccum);
      w.f64(this.lineStart); w.bool(this.fetchLine); w.u8(this.prevSound);
    });
    w.section('MEM ', () => {
      w.raw(this.memory.ram);
      w.u8(this.memory.romPage);
    });
    w.section('CART', () => {
      const lo = this.memory.expansion[CART_PAGES[0]];
      const hi = this.memory.expansion[CART_PAGES[1]];
      w.bool(lo !== null && hi !== null);
      if (!lo || !hi) return;
      w.str(this.cartridgeName);
      w.raw(lo); w.raw(hi);
    });
    w.section('ULA ', () => this.ula.saveState(w));
    w.section('TAPE', () => this.cassette.saveState(w, withMedia));
    w.section('PLS1', () => {
      this.plus1.saveState(w);
      this.sticks.saveState(w);
      this.plus1.saveBusy(w);
    });
    this.saveMedia(w, withMedia);
    w.section('PLS3', () => this.plus3.saveState(w));
  }

  /**
   * Restore a state written by `saveState` into this machine, which has the
   * same model; one saved with other expansions or another drive count is
   * refused before anything changes. The frame loop must be stopped. The ROMs, settings and, for a state without media, the
   * drives and tape stay as they are.
   */
  loadState(r: StateReader): void {
    {
      const s = r.section('CONF');
      const plus1 = s.bool(), plus3 = s.bool(), dfs = s.bool(), drives = s.u8();
      if (plus1 !== this.plus1Fitted || plus3 !== this.plus3Fitted || dfs !== this.dfsFitted) {
        throw new Error(`This snapshot was saved with ${ElectronMachine.expansionsName(plus1, plus3, dfs)} and this Electron has ${ElectronMachine.expansionsName(this.plus1Fitted, this.plus3Fitted, this.dfsFitted)}; change it in the Hardware pane and load it again`);
      }
      if (plus3) this.checkDriveCount(drives, 'Electron');
    }
    this.abandonFrame();
    this.lineLive = false;
    this.cpu.loadState(r.section('CPU '));
    {
      const s = r.section('MACH');
      this.frameNumber = s.f64(); this.frameStartT = s.f64(); this.frameEndT = s.f64();
      this.bootShiftFrames = s.u32(); this.discAccum = s.u8();
      this.lineStart = s.f64(); this.fetchLine = s.bool(); this.prevSound = s.u8();
    }
    {
      const s = r.section('MEM ');
      s.rawInto(this.memory.ram);
      this.memory.romPage = s.u8() & 0x0F;
    }
    {
      const s = r.section('CART');
      if (s.bool()) {
        const name = s.str();
        const lo = new Uint8Array(ELECTRON_ROM_SIZE);
        const hi = new Uint8Array(ELECTRON_ROM_SIZE);
        s.rawInto(lo); s.rawInto(hi);
        this.memory.setExpansionRom(CART_PAGES[0], lo);
        this.memory.setExpansionRom(CART_PAGES[1], hi);
        this.cartridgeName = name;
      } else {
        this.ejectCartridge();
      }
    }
    this.ula.loadState(r.section('ULA '));
    this.cassette.loadState(r.section('TAPE'));
    {
      const s = r.section('PLS1');
      this.plus1.loadState(s);
      this.sticks.loadState(s);
      this.plus1.loadBusy(s);
    }
    const withMedia = this.loadMedia(r);
    this.plus3.loadState(r.section('PLS3'));

    this.settleAfterLoad(withMedia);
    this.keyboard.capsLock = this.ula.capsLock;
    this.activity.beeperToggles = 0;
    this.repaint();
    this.needsDisplay = true;
  }

  /** Draw the picture from the restored memory and ULA, as the next frame
   *  will, without moving the ULA's display counters. */
  private repaint(): void {
    const ula = this.ula;
    const addr = ula.screenAddr;
    const ra = ula.screenRa;
    ula.clear(this.pixels32);
    ula.startFrame();
    for (let line = 0; line < PICTURE_LINES; line++) {
      ula.renderLine(line, this.memory.ram, this.pixels32, ELECTRON_BORDER_TOP + line);
    }
    ula.screenAddr = addr;
    ula.screenRa = ra;
  }
}

/** Portio-trace names for the Electron's FRED, JIM and SHEILA (the ULA) pages. */
function electronIoLabel(addr: number): string {
  return addr < 0xFD00 ? 'FRED' : addr < 0xFE00 ? 'JIM' : 'ULA';
}
