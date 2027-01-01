import type { HardwareColors } from '@/display/recolor.ts';
import { Z80 } from '@/cores/z80.ts';
import { AY3891x } from '@/cores/ay-3-8910.ts';
import { Audio } from '@/audio.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { Z80MachineBase } from '@/machines/shared/z80-machine-base.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import { Z80Trace } from '@/debug/z80/trace.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import { zx8xChips } from './chip-dump.ts';
import type {
  AuxRomRequest, BorderMode, Machine, MachineDescriptor, MachineHost, MachineKind, SettingsView,
} from '@/machines/machine.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { OcrGridName, OcrResult } from '@/ocr/ocr.ts';
import { isZx81Class, isZx8xNtsc, type Zx8xModel } from './models.ts';
import { Zx8xMemory } from './memory.ts';
import { Zx8xKeyboard } from './keyboard.ts';
import { zx8xDescriptor } from './descriptor.ts';
import { Zx8xScreenText } from './screen-text.ts';
import { Zx81TapeShelf, zx81NameToAscii, type Zx81Program } from './tape-shelf.ts';
import { Zx8xCassette } from './cassette.ts';
import { ZxPrinter } from './zx-printer.ts';
import { Chroma81, CHROMA_PALETTE, CHROMA_PORT, CHROMA_RAM_BASE } from './chroma81.ts';
import { PulseRecorder } from '@/media/tape/pulse-recorder.ts';
import { soundDeviceGains } from '@/machines/machine.ts';
import { createZx8xServices, type Zx8xServices } from './services/index.ts';
import {
  ZX8X_ACTIVE_HEIGHT, ZX8X_ACTIVE_WIDTH, ZX8X_BORDER_LEFT, ZX8X_BORDER_TOP,
  ZX8X_CPU_CLOCK, ZX8X_SCREEN_HEIGHT, ZX8X_SCREEN_WIDTH, ZX8X_T_PER_LINE,
  zx8xLinesPerFrame, zx8xTStatesPerFrame,
} from './constants.ts';

const WHITE = 0xffffffff;
const BLACK = 0xff000000;
const PSEUDO_HIRES_ROW_BYTES = 32;
const PSEUDO_HIRES_MAX_ROWS = 192;
const PSEUDO_HIRES_TEXT_MAX_ROWS = 64;
// A normal ZX81 scanline is 207T. Software-only hi-res rows are accepted only
// when their 32 display M1 fetches are contiguous 4T NOP cycles and bracketed
// by the program's sync pulses; this rejects arbitrary high-memory execution.
const PSEUDO_HIRES_SYNC_MAX_AGE_T = 207;
const PSEUDO_HIRES_FRAME_GAP_T = 512;
const ZX81_CDFLAG = 0x403b;
/**
 * Where each ROM's cassette routines sit. Both save RAM from `base` up to, not
 * including, E_LINE, and both finish through the same end test (LOAD/SAVE),
 * which drops its own return address and continues at `resume`.
 */
interface TapeRomMap {
  /** SAVE, stack as the end test leaves it (ZX81: after NAME, DE -> name). */
  readonly save: number;
  /** LOAD's first instruction after setup (ZX81: after NAME; D bit 7 = ""). */
  readonly load: number;
  /** A point LOAD keeps returning to while no signal arrives. */
  readonly loadWait: number;
  /** LOAD's code range, to tell that the ROM is waiting for a tape. */
  readonly loadFrom: number;
  readonly loadTo: number;
  /** Where the LOAD/SAVE end test continues. */
  readonly resume: number;
  /** First byte on tape, and the E_LINE system variable ending the image. */
  readonly base: number;
  readonly eLine: number;
  /** ZX81 programs carry a name; the ZX80 LOADs whatever comes next. */
  readonly named: boolean;
  /** The page of the character set, which start-up puts in I for the ULA. */
  readonly charPage: number;
  /** The machine stack while LOAD, typed at the prompt, runs: the words from
   *  the top of RAM down. The first is start-up's end marker for the GOSUB
   *  stack, whose high byte RETURN looks for. */
  readonly stack: readonly number[];
  /** Byte sequences identifying the stock routines, so a replaced ROM is
   *  never trapped. */
  readonly signature: readonly (readonly [number, readonly number[]])[];
}

const ZX81_TAPE: TapeRomMap = {
  save: 0x02fb,      // SAVE: `EX DE,HL`, just after NAME (JR C rejects "")
  load: 0x0347,      // NEXT-PROG: `CALL IN-BYTE`, just after RL D / RRC D
  loadWait: 0x0366,  // IN-NAME, re-entered after every IN-BYTE timeout
  loadFrom: 0x0340, loadTo: 0x03a8,
  resume: 0x0207,    // SLOW/FAST
  base: 0x4009,      // VERSN
  eLine: 0x4014,
  named: true,
  charPage: 0x1e,           // LD I,A at $03F4
  stack: [0x3e00, 0x0676],  // marker ($03E9); the return from CALL LINE-RUN at $0673
  signature: [
    [0x0340, [0xcd, 0xa8, 0x03, 0xcb, 0x12, 0xcb, 0x0a, 0xcd, 0x4c, 0x03]],
    [0x0364, [0x62, 0x6b, 0xcd, 0x4c, 0x03]],
    [0x02f6, [0xcd, 0xa8, 0x03, 0x38, 0xf9, 0xeb]],
    [0x0207, [0x21, 0x3b, 0x40]],
  ],
};

const ZX80_TAPE: TapeRomMap = {
  save: 0x01b7,      // SAVE, after POP DE dropped the command's return
  load: 0x0207,      // LOAD, after POP DE: the wait for silence
  loadWait: 0x0222,  // the wait for a bit's first edge
  loadFrom: 0x0206, loadTo: 0x0256,
  resume: 0x0283,    // `JP 0283` at 0x0203, the end test's exit
  base: 0x4000,
  eLine: 0x400a,
  named: false,
  charPage: 0x0e,           // LD I,A at $026F
  stack: [0x3f00],          // marker (PUSH AF at $026C); LOAD has dropped its return address
  signature: [
    [0x01b6, [0xd1, 0x11, 0xcb, 0x12]],
    [0x01f8, [0x23, 0xeb, 0x2a, 0x0a, 0x40, 0x37, 0xed, 0x52, 0xeb, 0xd0, 0xe1, 0xc3, 0x83, 0x02]],
    [0x0206, [0xd1, 0x11, 0x12, 0x57, 0x3e, 0x7f]],
    [0x0222, [0x3e, 0x7f, 0xdb, 0xfe, 0x1f, 0x30, 0x24]],
  ],
};
/** The add-ons a `.zx8xstate` records, by bit of its PERI flags. */
const PERIPHERAL_NAMES = ['ZON X-81', 'ZX Printer', 'Chroma 81'];
const MEMOTECH_DFILE = 0x407b;
const MEMOTECH_ROW_BYTES = 33;
const MEMOTECH_PIXEL_BYTES = 31;
const QUICKSILVA_RAM = 0xa000;
const MEMOTECH_ROM_SOURCE = 'https://raw.githubusercontent.com/charlierobson/EightyOne/master/Source/ROMs/Graphics/memotechhrg.rom';
const QUICKSILVA_ROM_SOURCE = 'https://raw.githubusercontent.com/charlierobson/EightyOne/master/Source/ROMs/Graphics/quicksilvahires.rom';

export class Zx8xMachine extends Z80MachineBase implements Machine {
  protected get audioChip(): AY3891x { return this.ay; }
  readonly kind: MachineKind = 'zx8x';
  readonly model: Zx8xModel;
  /** The ZX81 ROM, NMI display and expansion hardware (every model but the ZX80). */
  private readonly zx81Class: boolean;
  /** The US models' 60 Hz picture: 262 lines, and port FE bit 6 reads low. */
  private readonly ntsc: boolean;
  private readonly linesPerFrame: number;
  readonly cpu = new Z80();
  readonly memory: Zx8xMemory;
  readonly keyboard = new Zx8xKeyboard();
  readonly screenText = new Zx8xScreenText();
  /** The ZON X-81's AY-3-8912, clocked at the CPU clock / 2 into one speaker. */
  readonly ay = new AY3891x(ZX8X_CPU_CLOCK / 2, 48000, 'MONO');
  readonly audio = new Audio();
  readonly mixer = new AudioMixer(ZX8X_CPU_CLOCK);
  readonly services: Zx8xServices;
  /** Per-frame activity for the status LEDs. */
  readonly activity = { kbdReads: 0, earReads: 0, tapePolls: 0, ayWrites: 0 };
  /** Programs SAVEd this session (and any put here directly), read by the
   *  instant LOAD trap after the cassette in the deck. */
  readonly tapeShelf = new Zx81TapeShelf();
  /** The cassette deck: its level is bit 7 of a keyboard read. */
  readonly cassette: Zx8xCassette;
  /** The MIC line (the ULA's vertical sync), edge by edge: what SAVE wrote. */
  readonly micRecorder = new PulseRecorder();
  readonly printer = new ZxPrinter();
  readonly chroma = new Chroma81();
  /** Instant LOAD/SAVE traps (the Tape pane's "Fast ROM loading"). */
  tapeFastRom = true;
  /** Turbo while the deck plays into a loader (the Tape pane's option). */
  tapeTurboEnabled = true;
  tapeTurboActive = false;
  private tapeTurboCooldown = 0;
  /** CPU time the deck has been run up to. */
  private tapeLastT = 0;
  zonxFitted = false;
  printerFitted = false;
  chromaFitted = false;
  /** Mix the MIC/vertical-sync line into the sound (the TV-sync buzz). */
  vsyncSound = false;
  /** The ULA's vertical sync: started by a keyboard read, ended by any OUT.
   *  The MIC output is low while it is on. */
  private vsync = false;
  /** The most recent SAVE since the last reset — what the Save menu's
   *  "Saved tape" entry downloads (as a .p / .o image). */
  lastSave: Zx81Program | null = null;
  host: MachineHost | null = null;
  display: IScreenRenderer | null;

  private readonly frame = new Uint8Array(ZX8X_SCREEN_WIDTH * ZX8X_SCREEN_HEIGHT * 4);
  private readonly frame32 = new Uint32Array(this.frame.buffer);
  private nmiEnabled = false;
  private memotechMode = 0;
  private quickSilvaMode = false;
  private m1ReadPending = false;
  /** Set when the CPU fetched an opcode from the A15-high display echo, i.e.
   *  the ULA actually generated a picture this frame. */
  private displayFetched = false;
  /** The ROM carries the stock LOAD/SAVE routines we trap (null = none). */
  private tapeRom: TapeRomMap | null = null;
  private lastTapeStatus = '';
  private readonly pseudoHiresRow = new Uint8Array(PSEUDO_HIRES_ROW_BYTES);
  private readonly pseudoHiresBuilding = new Uint8Array(PSEUDO_HIRES_ROW_BYTES * PSEUDO_HIRES_MAX_ROWS);
  private readonly pseudoHiresFrame = new Uint8Array(PSEUDO_HIRES_ROW_BYTES * PSEUDO_HIRES_MAX_ROWS);
  private readonly pseudoHiresBuildingWidths = new Uint8Array(PSEUDO_HIRES_MAX_ROWS);
  private readonly pseudoHiresFrameWidths = new Uint8Array(PSEUDO_HIRES_MAX_ROWS);
  private readonly pseudoHiresTextBuilding = new Uint8Array(PSEUDO_HIRES_ROW_BYTES * PSEUDO_HIRES_TEXT_MAX_ROWS);
  private readonly pseudoHiresTextFrame = new Uint8Array(PSEUDO_HIRES_ROW_BYTES * PSEUDO_HIRES_TEXT_MAX_ROWS);
  private pseudoHiresRunLength = 0;
  private pseudoHiresRunValid = false;
  private pseudoHiresRunIsText = false;
  private pseudoHiresRunCommitOnFinish = false;
  private pseudoHiresRunIsUdg = false;
  private pseudoHiresRunIsWrx = false;
  private pseudoHiresRunGlyphRow = 0;
  private pseudoHiresRowWidth = PSEUDO_HIRES_ROW_BYTES;
  private pseudoHiresRowReady = false;
  private pseudoHiresRowIsText = false;
  private pseudoHiresBuildingRows = 0;
  private pseudoHiresBuildingMode: 'software' | 'udg' | 'wrx' | null = null;
  private pseudoHiresFrameRows = 0;
  private pseudoHiresTextBuildingRows = 0;
  private pseudoHiresTextFrameRows = 0;
  private pseudoHiresLastSyncT = -1;
  private pseudoHiresLastCommittedRowT = -1;
  private pseudoHiresLastTextRowT = -1;
  private pseudoHiresLastTextRunT = -1;
  private pseudoHiresTextLineCounter = 0;
  private pseudoHiresLastFetchT = -1;

  constructor(model: Zx8xModel, display: IScreenRenderer | null = null) {
    super();
    this.model = model;
    this.zx81Class = isZx81Class(model);
    this.ntsc = isZx8xNtsc(model);
    this.linesPerFrame = zx8xLinesPerFrame(model);
    this.display = display;
    this.memory = new Zx8xMemory(model);
    this.cassette = new Zx8xCassette(model);
    this.mixer.beeperGain = 0;
    this.mixer.ayGain = 0;
    this.cpu.onInterrupt = (handler, nmi) => this.noteInterrupt(handler, nmi);
    this.installCpuBus();
    this.installCpuStep();
    this.services = createZx8xServices(this);
  }

  attachHost(host: MachineHost): void { this.host = host; }
  get descriptor(): MachineDescriptor { return zx8xDescriptor(this.model); }
  get pixels(): Uint8Array { return this.frame; }
  get frameWidth(): number { return ZX8X_SCREEN_WIDTH; }
  get frameHeight(): number { return ZX8X_SCREEN_HEIGHT; }
  /** Wall-clock pacing: 60 Hz for the US models' picture, else 50. */
  protected override get frameHz(): number { return this.ntsc ? 60 : 50; }
  get tStatesPerFrame(): number { return zx8xTStatesPerFrame(this.model); }
  get cpuClockHz(): number { return ZX8X_CPU_CLOCK; }

  private installCpuBus(): void {
    this.cpu.read8 = (addr: number): number => {
      addr &= 0xffff;
      const m1 = this.m1ReadPending;
      if (m1) this.m1ReadPending = false;
      if (this.memory.hasQuickSilvaHrg && addr >= 0x2000 && addr < 0x4000) {
        this.quickSilvaMode = true;
      }
      let value = this.memory.hasMemotechHrg && (this.cpu.i & 1) !== 0 && addr < 0x400
        ? this.memory.readMemotechOverlay(addr)
        : this.chromaFitted && addr >= CHROMA_RAM_BASE && !m1
          // The Chroma's RAM answers data reads; a display opcode fetch
          // still sees the display file echoed from $4000.
          ? this.chroma.ram[addr - CHROMA_RAM_BASE]
          : this.memory.readByte(addr);
      // During an opcode fetch from the echoed display file the ULA presents a
      // NOP for a character byte; a 0x76 line terminator remains HALT.
      if (m1 && addr >= 0x8000) {
        this.displayFetched = true;
        if ((value & 0x40) === 0) value = 0x00;
      }
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr, value, 'read');
      return value;
    };
    this.cpu.write8 = (addr: number, value: number): void => {
      addr &= 0xffff;
      if (this.memory.hasQuickSilvaHrg && addr >= 0x2000 && addr < 0x4000) {
        this.quickSilvaMode = false;
      }
      if (this.chromaFitted && addr >= CHROMA_RAM_BASE) this.chroma.ram[addr - CHROMA_RAM_BASE] = value;
      else this.memory.writeByte(addr, value);
      if (this.memWatchpoints.length > 0 && this.memWatchHit === null) this.recordMemWatch(addr, value & 0xff, 'write');
    };
    this.cpu.portInHandler = (port: number): number => {
      const low = port & 0xff;
      if (this.memory.hasMemotechHrg && low === 0x5f) {
        this.memotechMode = (port >> 8) & 0xff;
        return 0xff;
      }
      let value: number;
      if (this.chromaFitted && (port & 0xffff) === CHROMA_PORT) {
        value = this.chroma.read();
      } else if (this.printerFitted && (low & 0x05) === 0x01) {
        // A2 low selects the printer (A0 high: not the ULA's keyboard read).
        value = this.printer.read(this.cpu.tStates);
      } else {
        this.activity.kbdReads++;
        // Bit 6 is the ULA's 50/60 Hz strap: high for the British picture, low for the US one.
        value = (this.ntsc ? 0x20 : 0x60) | this.keyboard.read((port >> 8) & 0xff);
        // The ULA's read (A0 low) starts vertical sync — on the ZX81 only
        // while the NMI generator is off, as the ROM arranges before it.
        if ((low & 0x01) === 0 && (this.model === 'zx80' || !this.nmiEnabled)) this.setVsync(true);
        if (this.cassette.running) {
          this.advanceTape();
          this.activity.earReads++;
          if (this.cassette.deck.earBit) value |= 0x80;
        }
      }
      if (this.portWatchpoints.size > 0) this.recordPortWatch(port & 0xffff, value, 'in');
      return value;
    };
    this.cpu.portOutHandler = (port: number, value: number): void => {
      const low = port & 0xff;
      // Any OUT ends vertical sync.
      this.setVsync(false);
      if (this.zx81Class) {
        this.observeZx81SyncStart();
        if (low === 0xfe) this.nmiEnabled = true;
        else if (low === 0xfd) this.nmiEnabled = false;
      }
      // ZON X-81: A0-A3 high and A4 low select it, A7 picks register/data.
      if (this.zonxFitted && (low & 0x1f) === 0x0f) {
        if (low & 0x80) this.ay.selectRegister(value & 0xff);
        else {
          this.ay.writeRegister(this.ay.selectedReg, value & 0xff);
          this.activity.ayWrites++;
        }
      }
      if (this.printerFitted && (low & 0x04) === 0) this.printer.write(value & 0xff, this.cpu.tStates);
      if (this.chromaFitted && (port & 0xffff) === CHROMA_PORT) this.chroma.write(value & 0xff);
      if (this.portWatchpoints.size > 0) this.recordPortWatch(port & 0xffff, value & 0xff, 'out');
    };
  }

  /** Mark the first memory read of every CPU step as its M1 opcode fetch.
   * This keeps ZX81 video interception machine-local and also covers debugger
   * stepping, whose debug service calls cpu.step() directly. */
  private installCpuStep(): void {
    const step = this.cpu.step.bind(this.cpu);
    this.cpu.step = (): void => {
      this.observePseudoHiresM1();
      this.m1ReadPending = true;
      try { step(); } finally { this.m1ReadPending = false; }
    };
  }

  loadROM(data: Uint8Array): void {
    this.memory.loadROM(data);
    const map = this.romMap;
    const stock = map.signature.every(([addr, bytes]) => bytes.every((b, i) => data[addr + i] === b));
    this.tapeRom = stock ? map : null;
  }

  private get romMap(): TapeRomMap { return this.zx81Class ? ZX81_TAPE : ZX80_TAPE; }

  /** True while the ROM's LOAD is waiting for a tape signal: a program mounted
   *  now is what the user is playing into it. */
  get awaitingTapeLoad(): boolean {
    const map = this.tapeRom;
    return map !== null && this.cpu.pc >= map.loadFrom && this.cpu.pc < map.loadTo;
  }

  private tapeStatus(msg: string): void {
    if (msg === this.lastTapeStatus) return;
    this.lastTapeStatus = msg;
    this.host?.setStatus(msg);
  }

  /** Read the NAME routine's result: a ZX81-coded string whose last character
   *  has bit 7 set. */
  private readTapeName(addr: number): string {
    const codes: number[] = [];
    for (let i = 0; i < 128; i++) {
      const code = this.memory.readByte((addr + i) & 0xffff);
      codes.push(code);
      if (code & 0x80) break;
    }
    return zx81NameToAscii(codes).trim();
  }

  /** Vertical sync on or off; the MIC output (low during sync) is recorded. */
  private setVsync(on: boolean): void {
    if (on === this.vsync) return;
    this.vsync = on;
    this.micRecorder.observe(on ? 0 : 1, this.cpu.tStates);
  }

  /** The MIC line's level: high except during vertical sync. */
  get micLevel(): number { return this.vsync ? 0 : 1; }

  /** Run the deck up to the CPU's current T-state. */
  private advanceTape(): void {
    const delta = this.cpu.tStates - this.tapeLastT;
    if (delta > 0) this.cassette.deck.advance(delta);
    this.tapeLastT = this.cpu.tStates;
  }

  /** Start the deck in real time for a loader (the ROM's LOAD, or the user's
   *  PLAY), from the current position. */
  playTape(): void {
    const deck = this.cassette.deck;
    deck.paused = false;
    if (!deck.playing) deck.startPlayback();
    this.tapeLastT = this.cpu.tStates;
  }

  /** Copy a program image into RAM for LOAD, or say why it cannot. */
  private deliverProgram(map: TapeRomMap, program: Zx81Program): boolean {
    if (program.data.length > this.memory.ramSize - (map.base - 0x4000)) {
      this.tapeStatus(`${program.name || 'Program'} needs 16KB RAM`);
      return false;
    }
    this.finishLoad(map, program.data, map.base);
    this.lastTapeStatus = '';
    this.tapeStatus(map.named ? `Loaded "${program.name}" (${program.data.length} bytes)` : `Loaded program (${program.data.length} bytes)`);
    return true;
  }

  /** The end of LOAD: the image is in RAM and the end test goes to `resume`. */
  private finishLoad(map: TapeRomMap, data: Uint8Array, address: number): void {
    this.memory.loadRamImage(data, address);
    this.cpu.pc = map.resume;
  }

  /**
   * Take the machine from reset to where a LOAD typed at the prompt stands:
   * what the ROM's start-up and the command line have set by then and later
   * code reads. The rest is as reset leaves it: interrupts and the NMI
   * generator off (LOAD runs in FAST) and RAM zero, as after the RAM test.
   */
  private enterLoad(map: TapeRomMap): void {
    const { cpu, memory } = this;
    const ramTop = 0x4000 + memory.ramSize;   // where the ROM's RAM test ends
    cpu.i = map.charPage;
    cpu.im = 1;
    cpu.iy = 0x4000;                          // the system variables, as (IY+n)
    cpu.sp = ramTop;
    for (const word of map.stack) {
      cpu.sp -= 2;
      this.write16(cpu.sp, word);
    }
    // The ZX80's system variables are all in the tape image. The ZX81's image
    // starts at VERSN, so those below it are the running machine's own.
    if (!this.zx81Class) return;
    memory.writeByte(0x4000, 0xff);           // ERR_NR: no error, carry on
    memory.writeByte(0x4001, 0x80);           // FLAGS: bit 7, running not checking syntax
    this.write16(0x4002, cpu.sp);             // ERR_SP: where an error report unwinds to
    this.write16(0x4004, ramTop);             // RAMTOP
    this.write16(0x4007, 0xfffe);             // PPC: -2, a line typed without a number
  }

  /**
   * The ROM has reached its SAVE, or its LOAD is listening for a tape.
   *
   * With "Fast ROM loading" on, SAVE records the program image directly and
   * LOAD reads the next program (or the named one) from the cassette's index,
   * then from the SAVEd shelf — on completion resuming where LOAD/SAVE's end
   * test goes (its own return address already dropped: the ZX81's SLOW/FAST
   * then returns from the command, the ZX80 re-enters its editor). Whatever
   * the trap cannot serve is left to the real routines: LOAD starts the deck
   * playing (unless the user stopped it) and reads its pulses through the EAR
   * bit; SAVE writes its pulses on the MIC line.
   */
  private serviceTapeTrap(map: TapeRomMap, pc: number): void {
    if (pc === map.save) {
      if (!this.tapeFastRom) {
        // The real SAVE is about to write: start the MIC capture afresh, so
        // what it holds is this program (a long real-time LOAD before it
        // toggles sync at every sample and could have filled it).
        this.micRecorder.reset();
        return;
      }
      const name = map.named ? this.readTapeName((this.cpu.d << 8) | this.cpu.e) : 'PROGRAM';
      const end = this.read16(map.eLine);
      if (end <= map.base || end > 0x8000) return;
      const data = new Uint8Array(end - map.base);
      for (let i = 0; i < data.length; i++) data[i] = this.memory.readByte(map.base + i);
      this.tapeShelf.record(name, data);
      this.lastSave = { name, data };
      // Nothing was written on the MIC line: an older capture is not newer
      // than this SAVE.
      this.micRecorder.reset();
      this.cpu.pc = map.resume;
      this.lastTapeStatus = '';
      this.tapeStatus(map.named ? `Saved "${name}" (${data.length} bytes)` : `Saved program (${data.length} bytes)`);
      return;
    }
    this.activity.tapePolls++;
    const cassette = this.cassette;
    // The deck is already feeding the real LOAD: leave it to it.
    if (cassette.running) return;
    // ZX81: D bit 7 marks LOAD "" (see LOAD at $0340: RL D / RRC D).
    const name = !map.named || (this.cpu.d & 0x80)
      ? null
      : this.readTapeName(((this.cpu.d & 0x7f) << 8) | this.cpu.e);
    if (this.tapeFastRom) {
      const fromTape = cassette.take(name);
      if (fromTape) { this.deliverProgram(map, fromTape); return; }
    }
    if (cassette.loaded && cassette.unplayed && !cassette.userHold) {
      this.playTape();
      return;
    }
    if (this.tapeFastRom) {
      const shelved = this.tapeShelf.take(name);
      if (shelved) { this.deliverProgram(map, shelved); return; }
    }
    const label = !map.named ? 'LOAD' : name === null ? 'LOAD ""' : `LOAD "${name}"`;
    const ext = map.named ? '.p' : '.o';
    this.tapeStatus(`${label}: waiting for tape - insert a ${ext}, .tzx or .wav (SPACE to break)`);
  }

  applySettings(view: SettingsView): void {
    this.memory.set16kExpansion(view.get('zx8x-16k-ram', false));
    this.memory.setUdgRam(false);
    this.memory.setUdg128Ram(false);
    this.memory.setWrxRam(false);
    this.memory.setMemotechHrg(false);
    this.memory.setQuickSilvaHrg(false);
    if (this.zx81Class) {
      if (view.get('zx81-quicksilva-hrg', false)) this.memory.setQuickSilvaHrg(true);
      else if (view.get('zx81-memotech-hrg', false)) this.memory.setMemotechHrg(true);
      else if (view.get('zx81-wrx-hires', false)) this.memory.setWrxRam(true);
      else if (view.get('zx81-udg128-ram', false)) this.memory.setUdg128Ram(true);
      else if (view.get('zx81-udg-ram', false)) this.memory.setUdgRam(true);
    }
    this.printerFitted = this.zx81Class && view.get('zx81-zx-printer', false);
    this.chromaFitted = this.zx81Class && view.get('zx81-chroma81', false);
    this.zonxFitted = view.get('zx8x-zonx', false);
    this.vsyncSound = view.get('zx8x-vsync-sound', false);
    this.tapeFastRom = view.get('tape-instant-rom', true);
    this.tapeTurboEnabled = view.get('tape-turbo-load', true);
    if (!this.tapeTurboEnabled) this.tapeTurboActive = false;
    const gains = soundDeviceGains(zx8xDescriptor(this.model).ui.soundDevices, view);
    this.mixer.beeperGain = this.vsyncSound ? gains.beeper ?? 1 : 0;
    this.mixer.ayGain = this.zonxFitted ? gains.psg ?? 1 : 0;
    this.audio.setVolume(view.get('volume', 70) / 100);
  }

  prepare(view: SettingsView): AuxRomRequest[] {
    this.applySettings(view);
    if (this.memory.hasMemotechHrg) return [this.hrgAuxRom('memotech')];
    if (this.memory.hasQuickSilvaHrg) return [this.hrgAuxRom('quicksilva')];
    return [];
  }

  private hrgAuxRom(board: 'memotech' | 'quicksilva'): AuxRomRequest {
    const label = board === 'memotech' ? 'Memotech HRG' : 'QuickSilva HRG';
    return {
      cacheKey: `zx81-${board}-hrg-rom`,
      source: board === 'memotech' ? MEMOTECH_ROM_SOURCE : QUICKSILVA_ROM_SOURCE,
      fetchingMsg: `Fetching ${label} ROM…`,
      loadedMsg: bytes => `${label} ROM loaded (${bytes} bytes)`,
      failMsg: `Failed to load ${label} ROM`,
      failId: `zx81-${board}-hrg`,
      apply: data => this.memory.loadHrgROM(data),
      awaitLoad: true,
    };
  }

  /** Start a program image as if the ROM's own LOAD had just read it. Nothing
   *  here depends on the ROM being the stock one the tape traps need. */
  loadProgram(data: Uint8Array, address: number): void {
    this.stop();
    // Mounting a program is not a power cycle from the user's point of view:
    // what they SAVEd before it stays downloadable.
    const saved = this.lastSave;
    this.reset();
    this.lastSave = saved;
    this.enterLoad(this.romMap);
    // The image goes in last, as from tape: one that reaches the top of RAM
    // replaces the stack, and the ROM returns through the program's own words.
    this.finishLoad(this.romMap, data, address);
    this.renderCurrentVideo();
    this.needsDisplay = true;
    // Browser loads resume the live frame loop; the headless MCP deliberately
    // advances with tick()/runUntil() and has no requestAnimationFrame.
    if (this.display) void this.start();
  }

  private read16(addr: number): number {
    return this.memory.readByte(addr) | (this.memory.readByte(addr + 1) << 8);
  }

  private write16(addr: number, value: number): void {
    this.memory.writeByte(addr, value & 0xff);
    this.memory.writeByte(addr + 1, value >> 8);
  }

  reset(): void {
    this.stop();
    this.cpu.powerOn();
    this.memory.reset();
    this.keyboard.reset();
    this.lastSave = null;
    this.nmiEnabled = false;
    // Neither hi-res board shows its picture until software selects it.
    this.memotechMode = 0;
    this.quickSilvaMode = false;
    this.displayFetched = false;
    this.vsync = false;
    this.micRecorder.reset();
    this.ay.reset();
    this.chroma.reset();
    this.printer.reset(this.cpu.tStates);
    // The tape stays in the deck, stopped where it was.
    if (this.cassette.deck.playing) this.cassette.deck.stopPlayback();
    this.tapeTurboActive = false;
    this.tapeTurboCooldown = 0;
    this.tapeLastT = this.cpu.tStates;
    this.audio.reset();
    this.mixer.reset();
    this.resetPseudoHires();
    this.frame32.fill(WHITE);
    this.resetFrameCount();
    this.needsDisplay = true;
  }

  setBorderSize(mode: BorderMode): void {
    const fraction = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(ZX8X_BORDER_LEFT * (1 - fraction));
    const cropY = Math.round(ZX8X_BORDER_TOP * (1 - fraction));
    this.display?.setViewport(cropX, cropY, ZX8X_SCREEN_WIDTH - cropX * 2, ZX8X_SCREEN_HEIGHT - cropY * 2);
  }

  get hardwareColors(): HardwareColors | undefined { return [BLACK, WHITE]; }
  protected framePixels(): Uint8Array { return this.frame; }
  /** Manual turbo, or the automatic turbo while the deck feeds a loader. */
  protected inTurbo(): boolean { return this.turbo || this.tapeTurboActive; }

  // ── Beam ───────────────────────────────────────────────────────────────

  /** The next line of the frame in progress to run (it carries over a stop). */
  private fLine = 0;

  /** The CPU makes the picture itself, so the frame here is a fixed slice of
   *  CPU time: 312 lines of 207T (262 on the US models), each opened by the ZX81's NMI generator
   *  while it is on. Where the picture falls in it is up to the software. */
  beam(): BeamPos { return this.gridBeam(); }

  /** The video logic's state as the debugger shows it (read, not changed). */
  get videoState(): { zx81: boolean; ntsc: boolean; nmiOn: boolean; vsync: boolean; line: number; linesPerFrame: number } {
    return {
      zx81: this.zx81Class, ntsc: this.ntsc, nmiOn: this.nmiEnabled, vsync: this.vsync,
      line: this.fLine, linesPerFrame: this.linesPerFrame,
    };
  }

  /** The chips, for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return zx8xChips(this); }

  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: ZX8X_T_PER_LINE,
      linesPerFrame: this.linesPerFrame,
      displayStart: 0,
      note: `the CPU generates the picture, so a frame is a fixed slice of ${this.linesPerFrame} lines of 207T counted from reset, not the TV frame: on the ZX81 each line starts with an NMI while the NMI generator is on (OUT (0xFE)); vertical sync and the position of the picture are made by the ROM or program (IN from 0xFE starts VSYNC), so line 0 is not the top of the picture and displayStart is 0 only nominally; the ZX80 has no NMI generator and its lines are just 207T of CPU time. The display file is drawn once at the end of the frame (pseudo-hi-res rows as the CPU fetches them)`,
    };
  }

  protected runFrame(): void {
    const debugStep = this.needsInstructionChecks();
    // A frame a stop left part-way carries on from the line it was in, whose
    // NMI has already been raised.
    let resumed = this.openFrame(this.tStatesPerFrame);
    if (!resumed) {
      this.activity.kbdReads = 0;
      this.activity.earReads = 0;
      this.activity.tapePolls = 0;
      this.activity.ayWrites = 0;
      this.fLine = 0;
    }
    // A deck that is not running has nothing to catch up on.
    if (!this.cassette.running) this.tapeLastT = this.cpu.tStates;
    const skipAudio = this.turbo || this.tapeTurboActive;
    this.portWatchHit = null;
    this.memWatchHit = null;
    const lineT = ZX8X_T_PER_LINE;
    let lastAudio = this.cpu.tStates;
    let broke = false;
    for (; this.fLine < this.linesPerFrame; this.fLine++) {
      const lineEnd = this.frameStartT + (this.fLine + 1) * lineT;
      if (!resumed && this.zx81Class && this.nmiEnabled) this.cpu.nmi();
      resumed = false;
      while (this.cpu.tStates < lineEnd) {
        if (debugStep && this.checkStops(this.cpu.pc)) { broke = true; break; }
        const tapeRom = this.tapeRom;
        if (tapeRom !== null) {
          const pc = this.cpu.pc;
          if (pc === tapeRom.load || pc === tapeRom.loadWait || pc === tapeRom.save) this.serviceTapeTrap(tapeRom, pc);
        }
        // EI suppresses interrupts for one instruction; step() itself resets
        // and re-arms eiDelay per-instruction (see core.ts), so a plain
        // post-step check is enough here.
        if (debugStep) this.beforeInsn(this.cpu.pc);
        this.cpu.step();
        const stopped = debugStep && this.afterInsn();
        // /INT is wired to A6. During each M1 refresh the low address byte
        // carries R, so the line is low when the instruction's final refresh
        // address (R before its increment) has bit 6 clear. The ROM loads R
        // so this happens exactly 207T after each scanline starts, however
        // short the (collapsed) display row is — the CPU just HALTs until
        // then. The Z80 samples the level at the end of every instruction.
        // (R-1 is the last refresh for every instruction except LD R,A, which
        // software always follows with EI, whose one-instruction delay hides it.)
        if (this.cpu.iff1 && !this.cpu.eiDelay && ((this.cpu.r - 1) & 0x40) === 0) this.cpu.interrupt();
        const elapsed = this.cpu.tStates - lastAudio;
        if (!skipAudio && elapsed > 0) {
          // The speaker path: the MIC/vertical-sync line when "VSYNC sound"
          // is on (beeperGain is 0 otherwise), and the ZON X-81's AY.
          this.mixer.accumulate(this.vsync ? 0 : 1, elapsed);
          this.mixer.generateSamples(this.audio, this.zonxFitted ? this.ay : null, this.zonxFitted);
          lastAudio = this.cpu.tStates;
        }
        // Stop on the instruction that tripped a watchpoint once /INT has
        // been sampled after it: A6 is only low for this one refresh, so a
        // resume that skipped the check would lose the interrupt.
        if (stopped) {
          broke = true;
          break;
        }
      }
      if (broke) {
        // The frame stays open; the next call carries on in this line.
        this.midFrame = true;
        this.needsDisplay = true;
        return;
      }
    }
    this.renderCurrentVideo();
    this.displayFetched = false;
    this.needsDisplay = true;
    this.endFramePeripherals();
  }

  /** Bring the deck and printer up to the end of the frame and decide the
   *  loading turbo: on while the deck plays into something polling the EAR
   *  bit hard (a loader samples thousands of times a frame; the keyboard
   *  scan a handful), off a little after it stops. */
  private endFramePeripherals(): void {
    if (this.cassette.running) this.advanceTape();
    if (this.printerFitted) this.printer.advance(this.cpu.tStates);
    const deck = this.cassette.deck;
    const loading = this.cassette.running && !deck.finished && this.activity.earReads > 100;
    if (loading) {
      if (this.tapeTurboEnabled) this.tapeTurboActive = true;
      this.tapeTurboCooldown = 25;
    } else if (this.tapeTurboCooldown > 0) {
      if (--this.tapeTurboCooldown === 0) { this.tapeTurboActive = false; this.mixer.reset(); }
    } else if (this.tapeTurboActive) {
      this.tapeTurboActive = false;
      this.mixer.reset();
    }
  }

  /** Capture the video byte selected during this M1 fetch.
   *
   * Software-only hi-res temporarily points I at a nonstandard ROM page and
   * executes a 32-byte display stream in the A15-high memory echo. The ULA
   * gives the CPU NOPs while latching one 8-pixel pattern per 4T fetch. The
   * program restores I before the frame ends, so this must happen alongside
   * CPU execution rather than in the post-frame D_FILE renderer. */
  private observePseudoHiresM1(): void {
    const pc = this.cpu.pc & 0xffff;
    const raw = this.memory.readByte(pc);
    const fontPage = this.cpu.i & 0xff;
    const patternBase = (fontPage & 0xfe) << 8;
    const wrxAddress = (fontPage << 8) | (this.cpu.r & 0xff);
    const isUdg = this.memory.isUdgPatternAddress(patternBase);
    const isUdg128 = this.memory.isUdg128PatternAddress(patternBase);
    const isWrx = this.memory.isWrxBitmapAddress(wrxAddress);
    const isPseudoHires = this.zx81Class
      && (pc & 0x8000) !== 0
      && (raw & 0x40) === 0
      && (fontPage < 0x20 || isUdg || isWrx);

    if (!isPseudoHires) {
      this.finishPseudoHiresRow();
      return;
    }

    const now = this.cpu.tStates;
    if (this.pseudoHiresRunLength === 0) {
      // A fresh display stream must follow a software-generated sync pulse.
      // Any unconsumed row means another stream began without the delimiter
      // that real pseudo-hires routines use, so discard it.
      this.pseudoHiresRowReady = false;
      const followsSync = this.pseudoHiresLastSyncT >= 0
        && now - this.pseudoHiresLastSyncT <= PSEUDO_HIRES_SYNC_MAX_AGE_T;
      // The first visible row after vertical blank can begin more than one
      // scanline after the preceding OUT. Once a real row has established the
      // stream, accept that frame boundary as well as an immediately preceding
      // horizontal sync pulse.
      const followsFrameGap = this.pseudoHiresLastCommittedRowT >= 0
        && now - this.pseudoHiresLastCommittedRowT > PSEUDO_HIRES_FRAME_GAP_T;
      // Explicit UDG/WRX hardware supplies its own qualified video source.
      // ROM pseudo-hires still needs the software sync contract to distinguish
      // it from arbitrary high-memory execution.
      this.pseudoHiresRunValid = isUdg || isWrx || followsSync || followsFrameGap;
      this.pseudoHiresRunIsText = fontPage === 0x1e;
      this.pseudoHiresRunCommitOnFinish = this.pseudoHiresRunIsText || isUdg || isWrx;
      this.pseudoHiresRunIsUdg = isUdg;
      this.pseudoHiresRunIsWrx = isWrx;
      if ((this.pseudoHiresRunIsText || isUdg) && !isWrx) {
        if (this.pseudoHiresLastTextRunT >= 0
            && now - this.pseudoHiresLastTextRunT <= PSEUDO_HIRES_SYNC_MAX_AGE_T) {
          this.pseudoHiresTextLineCounter = (this.pseudoHiresTextLineCounter + 1) & 7;
        } else {
          this.pseudoHiresTextLineCounter = 0;
        }
        this.pseudoHiresLastTextRunT = now;
        this.pseudoHiresRunGlyphRow = this.pseudoHiresTextLineCounter;
      } else {
        // Pseudo-hires resets the modulo-8 line counter for every raster row.
        this.pseudoHiresRunGlyphRow = 0;
      }
      this.pseudoHiresRow.fill(0);
    } else if (now - this.pseudoHiresLastFetchT !== 4) {
      this.pseudoHiresRunValid = false;
    }

    if (this.pseudoHiresRunLength < PSEUDO_HIRES_ROW_BYTES) {
      const charIndex = (raw & 0x3f) | (isUdg128 ? ((raw & 0x80) >> 1) : 0);
      const glyph = patternBase | (charIndex << 3) | this.pseudoHiresRunGlyphRow;
      let bits = this.pseudoHiresRunIsWrx
        ? this.memory.readByte(wrxAddress)
        : this.memory.readByte(glyph);
      if ((raw & 0x80) && !isUdg128) bits ^= 0xff;
      this.pseudoHiresRow[this.pseudoHiresRunLength] = bits;
    }
    this.pseudoHiresRunLength++;
    this.pseudoHiresLastFetchT = now;
  }

  private finishPseudoHiresRow(): void {
    if (this.pseudoHiresRunLength === 0) return;
    const commitOnFinish = this.pseudoHiresRunCommitOnFinish;
    const mainMode = this.pseudoHiresRunIsWrx ? 'wrx' : this.pseudoHiresRunIsUdg ? 'udg' : 'software';
    const runLength = this.pseudoHiresRunLength;
    this.pseudoHiresRowReady = this.pseudoHiresRunValid
      && (runLength === PSEUDO_HIRES_ROW_BYTES
        || (this.pseudoHiresRunIsWrx && runLength > 0 && runLength < PSEUDO_HIRES_ROW_BYTES));
    this.pseudoHiresRowWidth = Math.min(runLength, PSEUDO_HIRES_ROW_BYTES);
    this.pseudoHiresRowIsText = this.pseudoHiresRunIsText;
    this.pseudoHiresRunLength = 0;
    this.pseudoHiresRunValid = false;
    this.pseudoHiresRunIsText = false;
    this.pseudoHiresRunCommitOnFinish = false;
    this.pseudoHiresRunIsUdg = false;
    this.pseudoHiresRunIsWrx = false;
    // Standard-font scanlines are paced by the ZX81's NMI display cycle and
    // UDG/WRX hardware rows likewise do not use pseudo-hires' software OUT
    // delimiter. WRX1K programs use miniature rows from 1 to 31 bytes wide;
    // WRX16 and UDG normally use the full 32 bytes.
    if (this.pseudoHiresRowReady && commitOnFinish) {
      if (this.pseudoHiresRowIsText) this.commitPseudoHiresTextRow();
      else this.commitPseudoHiresMainRow(mainMode);
      this.pseudoHiresRowReady = false;
      this.pseudoHiresRowIsText = false;
    }
  }

  private commitPseudoHiresMainRow(mode: 'software' | 'udg' | 'wrx'): void {
    const now = this.cpu.tStates;
    if (this.pseudoHiresBuildingRows > 0 && this.pseudoHiresBuildingMode !== mode) {
      this.finishPseudoHiresFrame();
    }
    if (this.pseudoHiresBuildingRows > 0 && this.pseudoHiresLastCommittedRowT >= 0) {
      const delta = now - this.pseudoHiresLastCommittedRowT;
      if (mode === 'wrx') {
        // Compact WRX1K routines may omit completely blank scanlines. Preserve
        // their beam positions when the next run is an exact 207T multiple;
        // a gap over 32 lines is vertical blank and starts the next frame.
        const lines = Math.round(delta / PSEUDO_HIRES_SYNC_MAX_AGE_T);
        const timingError = Math.abs(delta - lines * PSEUDO_HIRES_SYNC_MAX_AGE_T);
        if (lines > 1 && lines <= 32 && timingError <= 8) {
          for (let line = 1; line < lines && this.pseudoHiresBuildingRows < PSEUDO_HIRES_MAX_ROWS; line++) {
            const offset = this.pseudoHiresBuildingRows * PSEUDO_HIRES_ROW_BYTES;
            this.pseudoHiresBuilding.fill(0, offset, offset + PSEUDO_HIRES_ROW_BYTES);
            this.pseudoHiresBuildingWidths[this.pseudoHiresBuildingRows] = this.pseudoHiresRowWidth;
            this.pseudoHiresBuildingRows++;
          }
        } else if (delta > PSEUDO_HIRES_FRAME_GAP_T) {
          this.finishPseudoHiresFrame();
        }
      } else if (delta > PSEUDO_HIRES_FRAME_GAP_T) {
        this.finishPseudoHiresFrame();
      }
    }
    if (this.pseudoHiresBuildingRows === PSEUDO_HIRES_MAX_ROWS) this.finishPseudoHiresFrame();
    if (this.pseudoHiresBuildingRows === 0) this.pseudoHiresBuildingMode = mode;
    this.pseudoHiresBuilding.set(
      this.pseudoHiresRow,
      this.pseudoHiresBuildingRows * PSEUDO_HIRES_ROW_BYTES,
    );
    this.pseudoHiresBuildingWidths[this.pseudoHiresBuildingRows] = this.pseudoHiresRowWidth;
    this.pseudoHiresBuildingRows++;
    this.pseudoHiresLastCommittedRowT = now;
  }

  private commitPseudoHiresTextRow(): void {
    const now = this.cpu.tStates;
    if (this.pseudoHiresTextBuildingRows > 0 && this.pseudoHiresLastTextRowT >= 0
        && now - this.pseudoHiresLastTextRowT > PSEUDO_HIRES_FRAME_GAP_T) {
      this.finishPseudoHiresTextFrame();
    }
    if (this.pseudoHiresTextBuildingRows === PSEUDO_HIRES_TEXT_MAX_ROWS) {
      this.finishPseudoHiresTextFrame();
    }
    this.pseudoHiresTextBuilding.set(
      this.pseudoHiresRow,
      this.pseudoHiresTextBuildingRows * PSEUDO_HIRES_ROW_BYTES,
    );
    this.pseudoHiresTextBuildingRows++;
    this.pseudoHiresLastTextRowT = now;
  }

  /** Every ZX81 OUT begins a sync interval. Pseudo-hires software issues one
   * after each RET-terminated raster row; using that real delimiter prevents
   * ordinary high-memory instruction streams from becoming bitmap noise. */
  private observeZx81SyncStart(): void {
    const now = this.cpu.tStates;
    if (this.pseudoHiresTextBuildingRows > 0 && this.pseudoHiresLastTextRowT >= 0
        && now - this.pseudoHiresLastTextRowT > PSEUDO_HIRES_FRAME_GAP_T) {
      this.finishPseudoHiresTextFrame();
    }
    if (this.pseudoHiresRowReady) {
      // Only a sync pulse that actually terminates a qualified display row can
      // delimit frames. Control OUTs elsewhere in the program must not publish
      // a one-row partial frame over the last complete raster.
      this.commitPseudoHiresMainRow('software');
    }
    this.pseudoHiresRowReady = false;
    this.pseudoHiresRowIsText = false;
    this.pseudoHiresLastSyncT = now;
  }

  private finishPseudoHiresFrame(): void {
    if (this.pseudoHiresBuildingRows === 0) return;
    // Manic Miner (and similar routines) performs an isolated display-shaped
    // transfer between its real raster passes. It is valid bus traffic, but
    // not a replacement frame. Debounce that solitary row once a multi-row
    // raster is established so it cannot flash as bitmap noise.
    if (this.pseudoHiresBuildingRows === 1 && this.pseudoHiresFrameRows > 1) {
      this.pseudoHiresBuildingRows = 0;
      this.pseudoHiresBuildingMode = null;
      return;
    }
    const length = this.pseudoHiresBuildingRows * PSEUDO_HIRES_ROW_BYTES;
    this.pseudoHiresFrame.fill(0);
    this.pseudoHiresFrame.set(this.pseudoHiresBuilding.subarray(0, length));
    this.pseudoHiresFrameWidths.fill(0);
    this.pseudoHiresFrameWidths.set(this.pseudoHiresBuildingWidths.subarray(0, this.pseudoHiresBuildingRows));
    this.pseudoHiresFrameRows = this.pseudoHiresBuildingRows;
    this.pseudoHiresBuildingRows = 0;
    this.pseudoHiresBuildingMode = null;
  }

  private finishPseudoHiresTextFrame(): void {
    if (this.pseudoHiresTextBuildingRows === 0) return;
    const length = this.pseudoHiresTextBuildingRows * PSEUDO_HIRES_ROW_BYTES;
    this.pseudoHiresTextFrame.fill(0);
    this.pseudoHiresTextFrame.set(this.pseudoHiresTextBuilding.subarray(0, length));
    this.pseudoHiresTextFrameRows = this.pseudoHiresTextBuildingRows;
    this.pseudoHiresTextBuildingRows = 0;
  }

  private pseudoHiresActive(): boolean {
    if (this.pseudoHiresFrameRows === 0) return false;
    if (this.pseudoHiresLastFetchT >= 0
        && this.cpu.tStates - this.pseudoHiresLastFetchT <= this.tStatesPerFrame * 2) return true;
    this.pseudoHiresFrameRows = 0;
    return false;
  }

  private renderPseudoHires(): boolean {
    if (!this.pseudoHiresActive()) return false;
    if (this.pseudoHiresTextBuildingRows > 0 && this.pseudoHiresLastTextRowT >= 0
        && this.cpu.tStates - this.pseudoHiresLastTextRowT > PSEUDO_HIRES_FRAME_GAP_T) {
      this.finishPseudoHiresTextFrame();
    }
    this.frame32.fill(WHITE);
    const textRows = Math.min(
      this.pseudoHiresTextFrameRows,
      ZX8X_ACTIVE_HEIGHT - this.pseudoHiresFrameRows,
    );
    const totalRows = this.pseudoHiresFrameRows + textRows;
    const top = ZX8X_BORDER_TOP + ((ZX8X_ACTIVE_HEIGHT - totalRows) >> 1);
    for (let y = 0; y < this.pseudoHiresFrameRows; y++) {
      const width = this.pseudoHiresFrameWidths[y] || PSEUDO_HIRES_ROW_BYTES;
      const left = ZX8X_BORDER_LEFT + ((ZX8X_ACTIVE_WIDTH - width * 8) >> 1);
      const dest = (top + y) * ZX8X_SCREEN_WIDTH + left;
      const source = y * PSEUDO_HIRES_ROW_BYTES;
      for (let col = 0; col < width; col++) {
        const bits = this.pseudoHiresFrame[source + col];
        const px = dest + col * 8;
        for (let bit = 0; bit < 8; bit++) {
          this.frame32[px + bit] = bits & (0x80 >> bit) ? BLACK : WHITE;
        }
      }
    }
    for (let y = 0; y < textRows; y++) {
      const dest = (top + this.pseudoHiresFrameRows + y) * ZX8X_SCREEN_WIDTH + ZX8X_BORDER_LEFT;
      const source = y * PSEUDO_HIRES_ROW_BYTES;
      for (let col = 0; col < PSEUDO_HIRES_ROW_BYTES; col++) {
        const bits = this.pseudoHiresTextFrame[source + col];
        const px = dest + col * 8;
        for (let bit = 0; bit < 8; bit++) {
          this.frame32[px + bit] = bits & (0x80 >> bit) ? BLACK : WHITE;
        }
      }
    }
    return true;
  }

  private resetPseudoHires(): void {
    this.pseudoHiresRow.fill(0);
    this.pseudoHiresBuilding.fill(0);
    this.pseudoHiresFrame.fill(0);
    this.pseudoHiresBuildingWidths.fill(0);
    this.pseudoHiresFrameWidths.fill(0);
    this.pseudoHiresTextBuilding.fill(0);
    this.pseudoHiresTextFrame.fill(0);
    this.pseudoHiresRunLength = 0;
    this.pseudoHiresRunValid = false;
    this.pseudoHiresRunIsText = false;
    this.pseudoHiresRunCommitOnFinish = false;
    this.pseudoHiresRunIsUdg = false;
    this.pseudoHiresRunIsWrx = false;
    this.pseudoHiresRunGlyphRow = 0;
    this.pseudoHiresRowWidth = PSEUDO_HIRES_ROW_BYTES;
    this.pseudoHiresRowReady = false;
    this.pseudoHiresRowIsText = false;
    this.pseudoHiresBuildingRows = 0;
    this.pseudoHiresBuildingMode = null;
    this.pseudoHiresFrameRows = 0;
    this.pseudoHiresTextBuildingRows = 0;
    this.pseudoHiresTextFrameRows = 0;
    this.pseudoHiresLastSyncT = -1;
    this.pseudoHiresLastCommittedRowT = -1;
    this.pseudoHiresLastTextRowT = -1;
    this.pseudoHiresLastTextRunT = -1;
    this.pseudoHiresTextLineCounter = 0;
    this.pseudoHiresLastFetchT = -1;
  }

  /** Render software-generated pixels in either ZX81 mode. Ordinary display-
   * file video appears only when the CPU actually executed the display file
   * this frame: always in SLOW, and in FAST only while the ROM runs its
   * display loop (awaiting a key, PAUSE). Frames spent computing in FAST
   * produce no picture. Without a display pass, SLOW (CDFLAG bit 7) still
   * renders so a render outside a frame (program load) is not blanked. */
  private renderCurrentVideo(): void {
    if (this.renderMemotechHrg() || this.renderQuickSilvaHrg()) return;
    if (this.renderPseudoHires()) return;
    const colour = this.chromaFitted && this.chroma.colourOn;
    if (this.zx81Class && !this.displayFetched
        && (this.memory.readByte(ZX81_CDFLAG) & 0x80) === 0) {
      this.frame32.fill(colour ? this.chroma.border : WHITE);
      return;
    }
    if (colour) this.renderDisplayFileChroma();
    else this.renderDisplayFile();
  }

  private renderMemotechHrg(): boolean {
    if (!this.memory.hasMemotechHrg || (this.cpu.i & 1) === 0
        || (this.memotechMode !== 2 && this.memotechMode !== 3)) return false;
    const pointer = this.read16(MEMOTECH_DFILE);
    if (pointer < 0x4000 || pointer > 0x7fff) return false;
    this.frame32.fill(WHITE);
    const inverse = this.memotechMode === 3;
    const left = ZX8X_BORDER_LEFT + 4;
    for (let y = 0; y < ZX8X_ACTIVE_HEIGHT; y++) {
      const source = pointer + y * MEMOTECH_ROW_BYTES + 2;
      const dest = (ZX8X_BORDER_TOP + y) * ZX8X_SCREEN_WIDTH + left;
      for (let col = 0; col < MEMOTECH_PIXEL_BYTES; col++) {
        const bits = this.memory.readByte(source + col) ^ (inverse ? 0xff : 0);
        for (let bit = 0; bit < 8; bit++) {
          this.frame32[dest + col * 8 + bit] = bits & (0x80 >> bit) ? BLACK : WHITE;
        }
      }
    }
    return true;
  }

  private renderQuickSilvaHrg(): boolean {
    if (!this.memory.hasQuickSilvaHrg || !this.quickSilvaMode) return false;
    this.frame32.fill(WHITE);
    for (let y = 0; y < ZX8X_ACTIVE_HEIGHT; y++) {
      const source = QUICKSILVA_RAM + y * PSEUDO_HIRES_ROW_BYTES;
      const dest = (ZX8X_BORDER_TOP + y) * ZX8X_SCREEN_WIDTH + ZX8X_BORDER_LEFT;
      for (let col = 0; col < PSEUDO_HIRES_ROW_BYTES; col++) {
        const bits = this.memory.readByte(source + col);
        for (let bit = 0; bit < 8; bit++) {
          this.frame32[dest + col * 8 + bit] = bits & (0x80 >> bit) ? BLACK : WHITE;
        }
      }
    }
    return true;
  }

  /** Render the current 32x24 display file with the character page selected by I. */
  private renderDisplayFile(): void {
    this.frame32.fill(WHITE);
    let ptr = this.read16(0x400c);
    if (ptr < 0x4000 || ptr > 0x7fff) return;
    if (this.memory.readByte(ptr) === 0x76) ptr++;
    const fontPage = this.cpu.i || (this.model === 'zx80' ? 0x0e : 0x1e);
    for (let row = 0; row < 24; row++) {
      let col = 0;
      while (col < 32) {
        const code = this.memory.readByte(ptr++);
        if (code === 0x76) break;
        const udg128 = this.memory.isUdg128PatternAddress(fontPage << 8);
        const inverse = (code & 0x80) !== 0 && !udg128;
        const charIndex = (code & 0x3f) | (udg128 ? ((code & 0x80) >> 1) : 0);
        const glyph = (fontPage << 8) + (charIndex << 3);
        for (let gy = 0; gy < 8; gy++) {
          const bits = this.memory.readByte(glyph + gy);
          const base = (ZX8X_BORDER_TOP + row * 8 + gy) * ZX8X_SCREEN_WIDTH + ZX8X_BORDER_LEFT + col * 8;
          for (let gx = 0; gx < 8; gx++) {
            const ink = ((bits >> (7 - gx)) & 1) !== 0;
            this.frame32[base + gx] = ink !== inverse ? BLACK : WHITE;
          }
        }
        col++;
      }
      // A collapsed display file uses an immediate newline for blank rows.
      if (col === 32 && this.memory.readByte(ptr) === 0x76) ptr++;
    }
  }

  /**
   * The display file in Chroma 81 colour: the same walk as renderDisplayFile,
   * each cell's pixels in its ink, the rest in its paper, from the character
   * code table at $C000 (one byte per character line) or the attribute file
   * 32K above the display file. Where no character is generated — the border,
   * and the tail of a collapsed row — is the border colour.
   */
  private renderDisplayFileChroma(): void {
    const chroma = this.chroma;
    const ram = chroma.ram;
    this.frame32.fill(chroma.border);
    let ptr = this.read16(0x400c);
    if (ptr < 0x4000 || ptr > 0x7fff) return;
    if (this.memory.readByte(ptr) === 0x76) ptr++;
    const fontPage = this.cpu.i || 0x1e;
    const udg128 = this.memory.isUdg128PatternAddress(fontPage << 8);
    const attributes = chroma.attributeMode;
    for (let row = 0; row < 24; row++) {
      let col = 0;
      while (col < 32) {
        const cell = ptr;
        const code = this.memory.readByte(ptr++);
        if (code === 0x76) break;
        const inverse = (code & 0x80) !== 0 && !udg128;
        const charIndex = (code & 0x3f) | (udg128 ? ((code & 0x80) >> 1) : 0);
        const glyph = (fontPage << 8) + (charIndex << 3);
        // Character code mode: normal codes first, inverse codes after them.
        const table = ((code & 0x3f) | ((code & 0x80) >> 1)) << 3;
        const attr = attributes ? ram[(cell | CHROMA_RAM_BASE) - CHROMA_RAM_BASE] : 0;
        for (let gy = 0; gy < 8; gy++) {
          const colours = attributes ? attr : ram[table + gy];
          const ink = CHROMA_PALETTE[colours & 0x0f];
          const paper = CHROMA_PALETTE[colours >> 4];
          const bits = this.memory.readByte(glyph + gy);
          const base = (ZX8X_BORDER_TOP + row * 8 + gy) * ZX8X_SCREEN_WIDTH + ZX8X_BORDER_LEFT + col * 8;
          for (let gx = 0; gx < 8; gx++) {
            const set = ((bits >> (7 - gx)) & 1) !== 0;
            this.frame32[base + gx] = set !== inverse ? ink : paper;
          }
        }
        col++;
      }
      if (col === 32 && this.memory.readByte(ptr) === 0x76) ptr++;
    }
  }

  // ── Snapshot state (.zx8xstate) ───────────────────────────────────────

  /** CRC-32s of the system ROM and of the HRG board's ROM (0 when none). */
  stateRomCrcs(): number[] {
    const hrg = this.memory.getHrgRom();
    return [crc32(this.memory.getRom()), hrg.length ? crc32(hrg) : 0];
  }

  /**
   * Write the machine's sections of a `.zx8xstate` (see
   * snapshots/zx8x-state.ts): the RAM size and graphics board first, so a
   * restore can refuse a mismatch before it changes anything, then the CPU,
   * the frame grid, the RAM, the ZX81's NMI generator and HRG latches and the
   * software-video capture that spans frames. There are no disks, so
   * `withMedia` changes nothing; the program "tape" shelf is not state.
   */
  saveState(w: StateWriter, _withMedia: boolean): void {
    this.completeFrame();
    w.section('CONF', () => { w.u8(this.ramKb()); w.u8(this.memory.boardId); });
    w.section('PERI', () => {
      w.u8(this.peripheralFlags());
      w.bool(this.vsync);
      if (this.zonxFitted) this.ay.saveState(w);
      if (this.printerFitted) this.printer.saveState(w);
      if (this.chromaFitted) this.chroma.saveState(w);
    });
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameStartT); w.f64(this.frameEndT); w.f64(this.frameNumber);
      w.bool(this.nmiEnabled); w.u8(this.memotechMode); w.bool(this.quickSilvaMode);
      w.bool(this.displayFetched);
    });
    w.section('MEM ', () => this.memory.saveState(w));
    w.section('VID ', () => this.savePseudoHires(w));
  }

  /** Restore a state written by {@link saveState}. The frame loop must be
   *  stopped. Throws before changing anything if the RAM or board differs. */
  loadState(r: StateReader): void {
    const conf = r.section('CONF');
    const ramKB = conf.u8();
    const board = conf.u8();
    const liveKB = this.ramKb();
    if (ramKB !== liveKB) {
      throw new Error(`This snapshot was saved with ${ramKB}K of RAM and this machine has ${liveKB}K; ${ramKB === 16 ? 'fit' : 'remove'} the 16K RAM pack in the Hardware pane and load it again`);
    }
    if (board !== this.memory.boardId) {
      const name = (id: number) => ['no graphics board', 'the UDG board', 'the UDG128 board', 'WRX RAM', 'the Memotech HRG', 'the QuickSilva HRG'][id] ?? 'an unknown board';
      throw new Error(`This snapshot was saved with ${name(board)} and this machine has ${name(this.memory.boardId)}; change it in the Hardware pane and load it again`);
    }
    // Add-ons (ZON X-81, ZX Printer, Chroma 81): a state from before they
    // existed has no PERI section and simply had none fitted.
    const peri = r.peekSection('PERI') ? r.section('PERI') : null;
    const flags = peri ? peri.u8() : 0;
    const missing = flags & ~this.peripheralFlags();
    if (missing) {
      const names = PERIPHERAL_NAMES.filter((_, bit) => missing & (1 << bit)).join(' and ');
      throw new Error(`This snapshot was saved with the ${names} fitted; fit it in the Hardware pane and load it again`);
    }
    this.vsync = peri ? peri.bool() : false;
    this.ay.reset();
    this.chroma.reset();
    this.printer.reset(0);
    if (flags & 1) this.ay.loadState(peri!);
    if (flags & 2) this.printer.loadState(peri!);
    if (flags & 4) this.chroma.loadState(peri!);
    this.cpu.loadState(r.section('CPU '));
    if (!(flags & 2)) this.printer.syncClock(this.cpu.tStates);
    {
      const s = r.section('MACH');
      this.frameStartT = s.f64(); this.frameEndT = s.f64(); this.frameNumber = s.f64();
      this.nmiEnabled = s.bool(); this.memotechMode = s.u8(); this.quickSilvaMode = s.bool();
      this.displayFetched = s.bool();
    }
    this.memory.loadState(r.section('MEM '));
    this.loadPseudoHires(r.section('VID '));
    // What the state does not hold: the host's keys are whatever they are
    // now, and nothing is part-way through a frame or an M1 fetch.
    this.midFrame = false;
    this.m1ReadPending = false;
    this.lastTapeStatus = '';
    // The tape is not part of the state: the deck stops where it is.
    if (this.cassette.deck.playing) this.cassette.deck.stopPlayback();
    this.tapeLastT = this.cpu.tStates;
    this.tapeTurboActive = false;
    this.tapeTurboCooldown = 0;
    this.micRecorder.reset();
    this.clearInterrupts();
    this.keyboard.reset();
    this.audio.reset();
    this.mixer.reset();
    this.needsDisplay = true;
  }

  /** Kilobytes of RAM fitted: 16 with the pack (or on a TS1500), else the board's own. */
  private ramKb(): number {
    return this.memory.has16kExpansion ? 16 : this.memory.builtinRamSize >> 10;
  }

  /** Bit 0 ZON X-81, bit 1 ZX Printer, bit 2 Chroma 81 (see PERIPHERAL_NAMES). */
  private peripheralFlags(): number {
    return (this.zonxFitted ? 1 : 0) | (this.printerFitted ? 2 : 0) | (this.chromaFitted ? 4 : 0);
  }

  private savePseudoHires(w: StateWriter): void {
    w.raw(this.pseudoHiresRow);
    w.raw(this.pseudoHiresBuilding);
    w.raw(this.pseudoHiresFrame);
    w.raw(this.pseudoHiresBuildingWidths);
    w.raw(this.pseudoHiresFrameWidths);
    w.raw(this.pseudoHiresTextBuilding);
    w.raw(this.pseudoHiresTextFrame);
    w.u16(this.pseudoHiresRunLength);
    w.bool(this.pseudoHiresRunValid); w.bool(this.pseudoHiresRunIsText);
    w.bool(this.pseudoHiresRunCommitOnFinish); w.bool(this.pseudoHiresRunIsUdg);
    w.bool(this.pseudoHiresRunIsWrx); w.u8(this.pseudoHiresRunGlyphRow);
    w.u8(this.pseudoHiresRowWidth); w.bool(this.pseudoHiresRowReady); w.bool(this.pseudoHiresRowIsText);
    w.u16(this.pseudoHiresBuildingRows);
    const mode = this.pseudoHiresBuildingMode;
    w.u8(mode === null ? 0 : mode === 'software' ? 1 : mode === 'udg' ? 2 : 3);
    w.u16(this.pseudoHiresFrameRows);
    w.u16(this.pseudoHiresTextBuildingRows); w.u16(this.pseudoHiresTextFrameRows);
    w.f64(this.pseudoHiresLastSyncT); w.f64(this.pseudoHiresLastCommittedRowT);
    w.f64(this.pseudoHiresLastTextRowT); w.f64(this.pseudoHiresLastTextRunT);
    w.u8(this.pseudoHiresTextLineCounter); w.f64(this.pseudoHiresLastFetchT);
  }

  private loadPseudoHires(r: StateReader): void {
    r.rawInto(this.pseudoHiresRow);
    r.rawInto(this.pseudoHiresBuilding);
    r.rawInto(this.pseudoHiresFrame);
    r.rawInto(this.pseudoHiresBuildingWidths);
    r.rawInto(this.pseudoHiresFrameWidths);
    r.rawInto(this.pseudoHiresTextBuilding);
    r.rawInto(this.pseudoHiresTextFrame);
    this.pseudoHiresRunLength = r.u16();
    this.pseudoHiresRunValid = r.bool(); this.pseudoHiresRunIsText = r.bool();
    this.pseudoHiresRunCommitOnFinish = r.bool(); this.pseudoHiresRunIsUdg = r.bool();
    this.pseudoHiresRunIsWrx = r.bool(); this.pseudoHiresRunGlyphRow = r.u8() & 7;
    this.pseudoHiresRowWidth = Math.min(r.u8(), PSEUDO_HIRES_ROW_BYTES);
    this.pseudoHiresRowReady = r.bool(); this.pseudoHiresRowIsText = r.bool();
    this.pseudoHiresBuildingRows = Math.min(r.u16(), PSEUDO_HIRES_MAX_ROWS);
    const mode = r.u8();
    this.pseudoHiresBuildingMode = mode === 1 ? 'software' : mode === 2 ? 'udg' : mode === 3 ? 'wrx' : null;
    this.pseudoHiresFrameRows = Math.min(r.u16(), PSEUDO_HIRES_MAX_ROWS);
    this.pseudoHiresTextBuildingRows = Math.min(r.u16(), PSEUDO_HIRES_TEXT_MAX_ROWS);
    this.pseudoHiresTextFrameRows = Math.min(r.u16(), PSEUDO_HIRES_TEXT_MAX_ROWS);
    this.pseudoHiresLastSyncT = r.f64(); this.pseudoHiresLastCommittedRowT = r.f64();
    this.pseudoHiresLastTextRowT = r.f64(); this.pseudoHiresLastTextRunT = r.f64();
    this.pseudoHiresTextLineCounter = r.u8() & 7; this.pseudoHiresLastFetchT = r.f64();
  }

  screenExportBytes(): Uint8Array {
    const out = new Uint8Array((ZX8X_ACTIVE_WIDTH * ZX8X_ACTIVE_HEIGHT) >> 3);
    for (let y = 0; y < ZX8X_ACTIVE_HEIGHT; y++) {
      for (let xByte = 0; xByte < ZX8X_ACTIVE_WIDTH >> 3; xByte++) {
        let value = 0;
        const base = (ZX8X_BORDER_TOP + y) * ZX8X_SCREEN_WIDTH + ZX8X_BORDER_LEFT + xByte * 8;
        for (let bit = 0; bit < 8; bit++) if (this.frame32[base + bit] === BLACK) value |= 0x80 >> bit;
        out[y * 32 + xByte] = value;
      }
    }
    return out;
  }
  ocrScreenStyled(): OcrResult {
    if (this.pseudoHiresActive()) return this.screenText.ocrStyled(new Uint8Array(0x10000), this.model);
    return this.screenText.ocrStyled(this.memory.snapshot(), this.model);
  }
  blankTextCells(mask: readonly boolean[]): void {
    for (let row = 0; row < 24; row++) for (let col = 0; col < 32; col++) {
      if (!mask[row * 32 + col]) continue;
      for (let y = 0; y < 8; y++) {
        const start = (ZX8X_BORDER_TOP + row * 8 + y) * ZX8X_SCREEN_WIDTH + ZX8X_BORDER_LEFT + col * 8;
        this.frame32.fill(WHITE, start, start + 8);
      }
    }
    this.display?.updateTexture(this.frame);
  }
  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.ramSnapshot(), filename: `ram-${this.memory.ramSize / 1024}k.bin` };
  }
  /** Execution trace: BaseMachine's startTrace/stopTrace drive it and
   *  beforeInsn/afterInsn feed it (debug/z80/trace.ts). */
  protected override tracer = new Z80Trace(this);
  ocrScreenForMcp(_mode: OcrGridName | 'auto' = 'auto'): string {
    if (this.pseudoHiresActive()) return '[32x24]\n';
    return `[32x24]\n${this.screenText.ocr(this.memory.snapshot(), this.model)}`;
  }
  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    return value === 'rom0' ? { data: this.memory.getRom(), baseAddr: 0 } : null;
  }
}
