/**
 * MsxCartridge — what sits in the MSX cartridge slot (slot 1): a plain ROM, or
 * a mega-ROM behind one of the common bank mappers, with the battery-backed
 * SRAM some carry and the Konami SCC sound chip.
 *
 * The memory pager (`msx-memory.ts`) asks it for one 8KB read view per
 * segment of the Z80 address space (`seg`), routes reads of segments flagged
 * in `slow` through {@link read} (the SCC register window), and hands every
 * CPU write into slot 1 of a mega-ROM to {@link write}, which returns true
 * when the views changed so the pager can rebuild.
 *
 * Mapper behaviour follows the MSX Wiki "MegaROM Mappers" page:
 *
 *   ascii8      4 × 8KB banks at 4000/6000/8000/A000h, registers 6000h, 6800h,
 *               7000h, 7800h (each a 2KB window); power-on bank 0 everywhere.
 *   ascii8 SRAM the bank value's SRAM bit maps SRAM instead of ROM; SRAM is
 *               writable only at 8000h–BFFFh. 'ascii8-sram8' / '-sram32' use
 *               the first bit above the ROM's segment bits (Xanadu, 256KB:
 *               bit 5; the Koei titles); 'ascii8-sram8-b7' uses bit 7 (Royal
 *               Blood, Wizardry). In SRAM mode the low bits pick the 8KB SRAM
 *               block (32KB: bits 0–1).
 *   ascii16     2 × 16KB banks at 4000h/8000h, registers 6000h–67FFh and
 *               7000h–77FFh; power-on bank 0.
 *   ascii16 SRAM bit 4 selects SRAM (Hydlide 2, 2KB: bits 1–3 ignored); the
 *               SRAM mirrors through the 16KB window; writable only at
 *               8000h–BFFFh.
 *   konami      4000h–5FFFh fixed to bank 0; a write anywhere in 6000h–BFFFh
 *               selects the bank of that 8KB segment; power-on banks 0–3.
 *   konami-scc  registers 5000h/7000h/9000h/B000h (2KB windows); power-on
 *               banks 0–3. Konami's own ROMs stop at 512KB, which bits 0–5
 *               cover; later games are bigger and use all eight bits. Bank
 *               register 3 (9000h) holding 3Fh in bits 0–5 brings the SCC in
 *               at 9800h–9FFFh (see scc.ts).
 *   rtype       ASCII16 with 4000h–7FFFh fixed to 16KB segment 0Fh; the
 *               7000h–77FFh register switches 8000h–BFFFh (bit 4 set: bits
 *               0–2 select among segments 10h–17h).
 *   crossblaim  64KB; 4000h–7FFFh fixed to 16KB segment 0; a write to 4045h
 *               picks 8000h–BFFFh: value bits 0–1, with 0 selecting segment 1
 *               like 1 does (a write never switches segment 0 back in);
 *               power-on segment 0.
 *
 * Every mapper decodes 4000h–BFFFh only; pages 0 and 3 read 0xFF.
 */

import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { Scc } from '@/machines/msx/scc.ts';
import { crc32 } from '@/utils/crc32.ts';

const PAGE_SIZE = 0x4000;
const SEG_SIZE = 0x2000;
const SEGS = 8;

export type MsxMapper =
  | 'plain'
  | 'ascii8' | 'ascii8-sram8' | 'ascii8-sram8-b7' | 'ascii8-sram32'
  | 'ascii16' | 'ascii16-sram2' | 'ascii16-sram8'
  | 'konami' | 'konami-scc'
  | 'rtype' | 'crossblaim';

/** Every mapper, in the order the Hardware pane lists them. */
export const MSX_MAPPERS: readonly { readonly id: MsxMapper; readonly label: string }[] = [
  { id: 'plain', label: 'Plain ROM (no mapper)' },
  { id: 'ascii8', label: 'ASCII 8 KB' },
  { id: 'ascii8-sram8', label: 'ASCII 8 KB + 8 KB SRAM (Xanadu, Koei)' },
  { id: 'ascii8-sram32', label: 'ASCII 8 KB + 32 KB SRAM (Koei)' },
  { id: 'ascii8-sram8-b7', label: 'ASCII 8 KB + 8 KB SRAM, bit 7 (Wizardry)' },
  { id: 'ascii16', label: 'ASCII 16 KB' },
  { id: 'ascii16-sram2', label: 'ASCII 16 KB + 2 KB SRAM (Hydlide 2)' },
  { id: 'ascii16-sram8', label: 'ASCII 16 KB + 8 KB SRAM' },
  { id: 'konami', label: 'Konami' },
  { id: 'konami-scc', label: 'Konami SCC' },
  { id: 'rtype', label: 'R-Type' },
  { id: 'crossblaim', label: 'Cross Blaim' },
];

export function isMsxMapper(id: string): id is MsxMapper {
  return MSX_MAPPERS.some(m => m.id === id);
}

/** SRAM size in bytes for a mapper (0 = none). */
function sramSize(mapper: MsxMapper): number {
  switch (mapper) {
    case 'ascii8-sram8': case 'ascii8-sram8-b7': case 'ascii16-sram8': return 0x2000;
    case 'ascii8-sram32': return 0x8000;
    case 'ascii16-sram2': return 0x800;
    default: return 0;
  }
}

function isAscii8(m: MsxMapper): boolean {
  return m === 'ascii8' || m === 'ascii8-sram8' || m === 'ascii8-sram8-b7' || m === 'ascii8-sram32';
}

function isAscii16(m: MsxMapper): boolean {
  return m === 'ascii16' || m === 'ascii16-sram2' || m === 'ascii16-sram8';
}

/** Little-endian word at `off` (0 past the end of the image). */
function word(rom: Uint8Array, off: number): number {
  return (rom[off] ?? 0) | ((rom[off + 1] ?? 0) << 8);
}

/** "AB" at `off`: the ID that opens a cartridge header. */
function hasHeader(rom: Uint8Array, off: number): boolean {
  return rom[off] === 0x41 && rom[off + 1] === 0x42;
}

/**
 * Where a plain (non-mapper) cartridge image starts in the Z80 address space:
 * 0x0000, 0x4000 or 0x8000.
 *
 * The BIOS looks for the "AB" ID at 4000h and 8000h only. The header (MSX2
 * Technical Handbook, chapter 5) then gives INIT at +2, the start routine, and
 * TEXT at +8, a tokenised BASIC program that has to lie in 8000h–BFFFh. 0000h
 * means the field is not used. The page that address is in is the page the
 * code was assembled for.
 */
export function guessCartBase(rom: Uint8Array): number {
  const at = hasHeader(rom, 0) ? 0 : hasHeader(rom, PAGE_SIZE) ? PAGE_SIZE : -1;
  if (at < 0) return 0x4000;
  const entry = word(rom, at + 2) || word(rom, at + 8);
  const inPage2 = entry >= 0x8000 && entry < 0xC000;
  if (at === PAGE_SIZE) {
    // The header is in the image's second page: 8000h for a 32KB image with
    // its code there, else 4000h, with the first page at 0000h.
    return inPage2 && rom.length < 0xA000 ? 0x4000 : 0x0000;
  }
  if (entry > 0 && entry < 0x4000) return 0x0000;
  // A 32KB image cannot start at 8000h: page 3 is the work area's.
  return inPage2 && rom.length < 0x8000 ? 0x8000 : 0x4000;
}

/**
 * Whether an image needs a mega-ROM mapper. Up to 32KB fits at 4000h–BFFFh. A
 * plain image of 40–64KB has its header in its second page, which lands at
 * 4000h. With the header in the first page and an entry point at 4000h or
 * above, the image starts at 4000h and the part past 32KB is out of reach
 * without bank switching. A few extra bytes on the end of a dump do not count.
 */
export function isMegaRom(rom: Uint8Array): boolean {
  if (rom.length < 0xA000) return false;
  return rom.length > 0x10000 || (hasHeader(rom, 0) && guessCartBase(rom) !== 0);
}

/** A store in the image's code: the address, and the value if it is known. */
interface Store { readonly addr: number; readonly value: number | null }

/**
 * The stores to fixed addresses in the image: `LD (nn),A`, `LD (HL),A` and
 * `LD (HL),n`, with A and HL followed through the constant loads just before
 * them. Any other instruction may change A or HL, so it forgets both; data
 * soon does the same, which keeps most of it out of the list.
 */
function findStores(rom: Uint8Array): Store[] {
  const stores: Store[] = [];
  let a: number | null = null;
  let hl: number | null = null;
  let p = 0;
  while (p < rom.length - 2) {
    switch (rom[p]) {
      case 0x3E: a = rom[p + 1]; p += 2; break;                             // LD A,n
      case 0xAF: a = 0; p++; break;                                         // XOR A
      case 0x3C: if (a !== null) a = (a + 1) & 0xFF; p++; break;            // INC A
      case 0x3D: if (a !== null) a = (a - 1) & 0xFF; p++; break;            // DEC A
      case 0x21: hl = word(rom, p + 1); p += 3; break;                      // LD HL,nn
      case 0x32: stores.push({ addr: word(rom, p + 1), value: a }); p += 3; break;   // LD (nn),A
      case 0x77: if (hl !== null) stores.push({ addr: hl, value: a }); p++; break;   // LD (HL),A
      case 0x36: if (hl !== null) stores.push({ addr: hl, value: rom[p + 1] }); p += 2; break;   // LD (HL),n
      case 0x00: case 0xF3: case 0xFB: p++; break;                          // NOP, DI, EI
      default: a = hl = null; p++;
    }
  }
  return stores;
}

/** How a board's registers look from the program's side. */
interface Board {
  readonly id: 'ascii16' | 'konami-scc' | 'ascii8' | 'konami';
  readonly bankSize: number;
  /** Whether a write to `addr` reaches a bank register. */
  readonly decodes: (addr: number) => boolean;
  /** Address bits that are 0 at the address the register is documented at. */
  readonly lowBits: number;
  /** A value that is not a ROM bank but means something to the board. */
  readonly special: (value: number, banks: number) => boolean;
}

/**
 * The four common boards (MSX Wiki, "MegaROM Mappers"). The windows overlap,
 * so on a tie the first wins: the one that decodes the fewest addresses.
 */
const BOARDS: readonly Board[] = [
  { id: 'ascii16', bankSize: 0x4000, lowBits: 0x7FF,
    decodes: a => (a & 0xE800) === 0x6000,
    special: (v, banks) => v === banks || (v === 0x10 && banks <= 0x10) },
  { id: 'konami-scc', bankSize: 0x2000, lowBits: 0x7FF,
    decodes: a => a >= 0x5000 && a < 0xC000 && (a & 0x1800) === 0x1000,
    special: v => v === 0x3F },
  { id: 'ascii8', bankSize: 0x2000, lowBits: 0x7FF,
    decodes: a => (a & 0xE000) === 0x6000,
    special: (v, banks) => v === banks || (v === 0x80 && banks <= 0x80) },
  { id: 'konami', bankSize: 0x2000, lowBits: 0x1FFF,
    decodes: a => a >= 0x6000 && a < 0xC000,
    special: () => false },
];

/** Whole 8KB blocks in the image: a few bytes too many in a dump do not count. */
function wholeBlocks(rom: Uint8Array): number {
  return Math.max(1, Math.floor(rom.length / SEG_SIZE));
}

/** The number of banks a board's registers select from: the next power of two. */
function bankCount(rom: Uint8Array, bankSize: number): number {
  let banks = 1;
  while (banks * bankSize < wholeBlocks(rom) * SEG_SIZE) banks <<= 1;
  return banks;
}

/**
 * How strongly a store looks like a write to one of the board's registers: 2
 * at the documented address, 1 at the other addresses in the window that
 * programs are seen to use (60FFh, 67F8h, 67FFh and the like). The rest of a
 * window counts for nothing: those stores are nearly all to variables of
 * programs copied to RAM.
 */
function registerWeight(board: Board, addr: number): number {
  if (!board.decodes(addr)) return 0;
  const low = addr & board.lowBits;
  if (low === 0) return 2;
  return board.lowBits === 0x7FF && (low === 0xFF || low === 0x7F8 || low === 0x7FF) ? 1 : 0;
}

/** The board whose registers the stores fit best, or null when none fits. */
function bestBoard(rom: Uint8Array, stores: readonly Store[]): Board | null {
  let best: Board | null = null;
  let bestScore = 0;
  for (const board of BOARDS) {
    if (wholeBlocks(rom) * SEG_SIZE % board.bankSize !== 0) continue;   // a 40KB image has no 16KB banks
    const banks = bankCount(rom, board.bankSize);
    let score = 0;
    for (const { addr, value } of stores) {
      if (value !== null && value >= banks && !board.special(value, banks)) continue;
      score += registerWeight(board, addr);
    }
    if (score > bestScore) { best = board; bestScore = score; }
  }
  return best;
}

/**
 * Whether an ASCII8 program counts its SRAM blocks up to a fourth, so that it
 * needs 32KB: `INC A` / `CP n` with n four past the last ROM bank, the end of
 * the loop that tests the SRAM in some of the Koei games. The others stop after
 * the first block, and 8KB is enough for them.
 */
function countsFourSramBlocks(rom: Uint8Array, banks: number): boolean {
  for (let p = 0; p < rom.length - 2; p++) {
    if (rom[p] === 0x3C && rom[p + 1] === 0xFE && rom[p + 2] === banks + 4) return true;
  }
  return false;
}

/**
 * Images whose code does not give their board away, by CRC-32. Most work their
 * register addresses out as they run, or keep the switching code packed; the
 * few bank writes that can be read from them fit several boards equally well.
 * Each was settled by running it on the boards above. Genghis Khan tests a block
 * of SRAM at bank 40h but does not say how much there is, so it gets the most.
 */
const KNOWN_BOARDS: ReadonlyMap<number, Exclude<MsxMapper, 'plain'>> = new Map([
  [0x8CF0E6C0, 'ascii8'],          // Bomber King (Hudson Soft, 1988)
  [0x385060C4, 'ascii8'],          // Aleste 2 (Compile, 1989), ROM version
  [0xA6360EC6, 'ascii16'],         // Avalon (Jeroen Derwort, 2026)
  [0x92EB5901, 'ascii16'],         // Castlevania (soviet9992, 2026)
  [0x40A6F2F6, 'ascii8'],          // Cue Brick (Sharksym)
  [0xA987A0D8, 'ascii16-sram2'],   // Daisenryaku (Microcabin, 1986)
  [0x9F152E9B, 'ascii8'],          // Fleet Commander 2 (ASCII, 1990)
  [0x3B5B3FD8, 'ascii8-sram32'],   // Genghis Khan, MSX2 version (Koei, 1988)
  [0x4F405E93, 'ascii16'],         // Hero Quest (DiHalt, 2026)
  [0x01B5CF57, 'konami-scc'],      // Konami Mega Collection
  [0xB05C0D99, 'konami'],          // Last Defense v3.5C
  [0x14DF1CAA, 'konami'],          // Last Defense v4.8
  [0xB1B24DA1, 'ascii16'],         // Penguin-Kun Wars 2 (ASCII, 1988)
  [0xB83AA6F5, 'ascii8-sram32'],   // Sangokushi, MSX2 version (Koei)
  [0x4A3ABB65, 'ascii16'],         // Strategic Mars (dB-Soft, 1989)
  [0x8DF9945A, 'ascii16-sram2'],   // Super Daisenryaku (Microcabin, 1988)
]);

/**
 * Which board a mega-ROM image needs, from the bank numbers its code writes
 * and where it writes them. An image that shows nothing gets ASCII8.
 */
export function guessMegaRomMapper(rom: Uint8Array): Exclude<MsxMapper, 'plain'> {
  const known = KNOWN_BOARDS.get(crc32(rom));
  if (known) return known;

  // R-Type's board fixes 16KB segment 0Fh at 4000h, so its header is there.
  if (!hasHeader(rom, 0) && hasHeader(rom, 0x0F * PAGE_SIZE)) return 'rtype';

  const stores = findStores(rom);
  if (rom.length === 0x10000 && stores.some(s => s.addr === 0x4045)) return 'crossblaim';

  // Each bank number a program is seen to write to an address counts once, or
  // a value used in a loop of similar code would outweigh the rest. 0 is left
  // out: clearing a variable looks the same.
  const seen = new Map<number, Store>();
  for (const s of stores) if (s.value) seen.set((s.addr << 8) | s.value, s);
  const banked = [...seen.values()];
  // Failing that, the stores whose value comes from elsewhere in the program.
  const board = bestBoard(rom, banked) ?? bestBoard(rom, stores);
  if (!board) return 'ascii8';

  // A bank number past the ROM that switches SRAM in gives the SRAM away.
  const banks = bankCount(rom, board.bankSize);
  const writes = (value: number) =>
    banked.some(s => s.value === value && registerWeight(board, s.addr) > 0);
  if (board.id === 'ascii16' && banks <= 0x10 && writes(0x10)) return 'ascii16-sram2';
  if (board.id === 'ascii8' && writes(banks)) {
    return countsFourSramBlocks(rom, banks) ? 'ascii8-sram32' : 'ascii8-sram8';
  }
  if (board.id === 'ascii8' && banks < 0x80 && writes(0x80)) return 'ascii8-sram8-b7';
  return board.id;
}

export class MsxCartridge {
  /** The image as inserted (null = empty slot). */
  rom: Uint8Array | null = null;
  mapper: MsxMapper = 'plain';

  /** Per-8KB-segment read views (null = not decoded there, reads 0xFF). */
  readonly seg: (Uint8Array | null)[] = new Array(SEGS).fill(null);
  /** Segments whose reads must go through {@link read} (the SCC window). */
  readonly slow = new Uint8Array(SEGS);

  /** Bank registers as last written (mapper-specific meaning, see applyBanks). */
  readonly regs = new Uint8Array(SEGS);

  /** Battery-backed SRAM (null when the board has none), held as whole 8KB
   *  blocks with a smaller chip mirrored through its block. */
  sram: Uint8Array | null = null;
  /** The real chip size; writes reach every mirror of a byte. */
  private sramBytes = 0;
  /** Segments where a write lands in SRAM. */
  private readonly sramWrite = new Uint8Array(SEGS);
  /** SRAM block mapped at each segment (valid where sramWrite or a view is SRAM). */
  private readonly sramBlock = new Uint8Array(SEGS);

  /** The SCC (Konami SCC boards only), and whether its window is switched in. */
  scc: Scc | null = null;
  sccActive = false;

  /** The mega-ROM padded to whole 8KB blocks, and its bank mask. */
  private image = new Uint8Array(0);
  private blocks8 = 0;
  private mask8 = 0;

  get isMega(): boolean { return this.rom !== null && this.mapper !== 'plain'; }

  /** Insert an image with the given mapper (power-on banking, SRAM cleared). */
  insert(data: Uint8Array | null, mapper: MsxMapper): void {
    this.rom = data && data.length > 0 ? data : null;
    this.mapper = this.rom ? mapper : 'plain';
    const size = sramSize(this.mapper);
    this.sramBytes = size;
    this.sram = size > 0 ? new Uint8Array(Math.max(size, SEG_SIZE)) : null;
    this.scc = this.mapper === 'konami-scc' ? new Scc() : null;
    this.sccActive = false;
    this.build();
  }

  /** Lay the image out: a plain ROM by its header, a mega-ROM at power-on banking. */
  private build(): void {
    this.seg.fill(null);
    this.slow.fill(0);
    this.sramWrite.fill(0);
    const rom = this.rom;
    if (!rom) return;
    if (this.mapper === 'plain') { this.buildPlain(rom); return; }
    const blocks = Math.ceil(rom.length / SEG_SIZE);
    this.image = new Uint8Array(blocks * SEG_SIZE).fill(0xFF);
    this.image.set(rom);
    this.blocks8 = blocks;
    let pow = 1;
    while (pow < blocks) pow <<= 1;
    this.mask8 = pow - 1;
    this.resetBanks();
  }

  /**
   * A plain image starts where its "AB" header says ({@link guessCartBase})
   * and covers as many 16KB pages as it needs, up to 0xFFFF. An 8KB image
   * mirrors across its 16KB page (only A0–A12 are decoded). A 64KB image
   * fills all four pages. An image of up to 16KB whose code runs in page 0
   * repeats through the whole space: the BIOS finds its header at 4000h, then
   * calls the same bytes at 0000h.
   */
  private buildPlain(rom: Uint8Array): void {
    const size = rom.length;
    const base = size >= 0x10000 ? 0 : guessCartBase(rom);
    const mirrored = base === 0 && size <= PAGE_SIZE;
    const pages = mirrored ? 4 : Math.min(Math.ceil(size / PAGE_SIZE), 4 - (base >> 14));
    const image = new Uint8Array(pages * PAGE_SIZE).fill(0xFF);
    image.set(rom.subarray(0, image.length));
    if (size <= SEG_SIZE) image.copyWithin(SEG_SIZE, 0, SEG_SIZE);
    if (mirrored) for (let p = 1; p < pages; p++) image.copyWithin(p * PAGE_SIZE, 0, PAGE_SIZE);
    const firstSeg = base >> 13;
    for (let i = 0; i < pages * 2; i++) {
      this.seg[firstSeg + i] = image.subarray(i * SEG_SIZE, (i + 1) * SEG_SIZE);
    }
  }

  /** Power-on bank registers (and /RESET: a reset reaches the cartridge). */
  resetBanks(): void {
    if (!this.isMega) return;
    this.regs.fill(0);
    switch (this.mapper) {
      case 'konami':
        this.regs[3] = 1; this.regs[4] = 2; this.regs[5] = 3;
        break;
      case 'konami-scc':
        this.regs[2] = 0; this.regs[3] = 1; this.regs[4] = 2; this.regs[5] = 3;
        break;
      default:
        break;
    }
    this.scc?.reset();
    this.applyBanks();
  }

  /** 8KB block `n` of the image (masked), or null past its end. */
  private block8(n: number): Uint8Array | null {
    n &= this.mask8;
    return n < this.blocks8 ? this.image.subarray(n * SEG_SIZE, (n + 1) * SEG_SIZE) : null;
  }

  private sramView(block: number): Uint8Array {
    const s = this.sram!;
    const blocks = s.length / SEG_SIZE;
    const b = block % blocks;
    return s.subarray(b * SEG_SIZE, (b + 1) * SEG_SIZE);
  }

  /** The SRAM-select bit of an ASCII8 SRAM board. */
  private ascii8SramBit(): number {
    return this.mapper === 'ascii8-sram8-b7' ? 0x80 : this.mask8 + 1;
  }

  /** Rebuild the read views from the bank registers. */
  applyBanks(): void {
    this.seg.fill(null);
    this.slow.fill(0);
    this.sramWrite.fill(0);
    const m = this.mapper;
    if (isAscii8(m)) {
      const bit = m === 'ascii8' ? 0 : this.ascii8SramBit();
      for (let s = 2; s < 6; s++) {
        const v = this.regs[s];
        if (bit && (v & bit)) {
          const block = v & ((this.sram!.length / SEG_SIZE) - 1);
          this.sramBlock[s] = block;
          this.seg[s] = this.sramView(block);
          if (s >= 4) this.sramWrite[s] = 1;   // writable at 8000h–BFFFh only
        } else {
          this.seg[s] = this.block8(v);
        }
      }
    } else if (isAscii16(m) || m === 'rtype' || m === 'crossblaim') {
      for (const s of [2, 4]) {
        let v = this.regs[s];
        if (m === 'rtype') v = s === 2 ? 0x0F : (v & 0x10 ? v & 0x17 : v & 0x1F);
        if (m === 'crossblaim') v = s === 2 ? 0 : v;
        if (m !== 'ascii16' && isAscii16(m) && (v & 0x10)) {
          // The SRAM fills the 16KB window, mirrored.
          this.sramBlock[s] = this.sramBlock[s + 1] = 0;
          this.seg[s] = this.seg[s + 1] = this.sramView(0);
          if (s === 4) this.sramWrite[4] = this.sramWrite[5] = 1;
        } else {
          this.seg[s] = this.block8(v * 2);
          this.seg[s + 1] = this.block8(v * 2 + 1);
        }
      }
    } else if (m === 'konami') {
      this.seg[2] = this.block8(0);
      for (let s = 3; s < 6; s++) this.seg[s] = this.block8(this.regs[s]);
    } else if (m === 'konami-scc') {
      for (let s = 2; s < 6; s++) this.seg[s] = this.block8(this.regs[s]);
      this.sccActive = (this.regs[4] & 0x3F) === 0x3F;
      // 9800h–9FFFh is the SCC while it is switched in: segment 4 goes slow.
      if (this.sccActive) this.slow[4] = 1;
    }
  }

  /** Slow-path read (segments flagged in {@link slow}): the SCC window. */
  read(addr: number): number {
    if (this.sccActive && addr >= 0x9800 && addr < 0xA000) return this.scc!.read(addr & 0xFF);
    const v = this.seg[addr >> 13];
    return v ? v[addr & 0x1FFF] : 0xFF;
  }

  /** Side-effect-free read for debug views (the SCC's registers have none). */
  peek(addr: number): number { return this.read(addr); }

  /** A CPU write into slot 1. Returns true when the read views changed. */
  write(addr: number, val: number): boolean {
    const m = this.mapper;
    const seg = addr >> 13;
    if (isAscii8(m)) {
      if (addr >= 0x6000 && addr < 0x8000) {
        this.regs[2 + ((addr >> 11) & 3)] = val;
        this.applyBanks();
        return true;
      }
      if (this.sramWrite[seg]) this.writeSram(this.sramBlock[seg] * SEG_SIZE + (addr & 0x1FFF), val);
      return false;
    }
    if (isAscii16(m) || m === 'rtype') {
      if (addr >= 0x6000 && addr < 0x7800 && !(addr & 0x0800)) {
        const s = (addr & 0x1000) ? 4 : 2;
        if (m === 'rtype' && s === 2) return false;   // 4000h–7FFFh is fixed
        this.regs[s] = val;
        this.applyBanks();
        return true;
      }
      if (this.sramWrite[seg]) this.writeSram(addr & 0x1FFF, val);
      return false;
    }
    switch (m) {
      case 'konami':
        if (addr < 0x6000 || addr >= 0xC000) return false;
        this.regs[seg] = val;
        this.applyBanks();
        return true;
      case 'konami-scc':
        if (this.sccActive && addr >= 0x9800 && addr < 0xA000) {
          this.scc!.write(addr & 0xFF, val);
          return false;
        }
        if (addr < 0x5000 || addr >= 0xC000 || (addr & 0x1800) !== 0x1000) return false;
        this.regs[seg] = val;
        this.applyBanks();
        return true;
      case 'crossblaim':
        if (addr !== 0x4045) return false;
        this.regs[4] = (val & 3) || 1;
        this.applyBanks();
        return true;
      default:
        return false;
    }
  }

  /** Write SRAM offset `off` (within its 8KB-block view), reaching every
   *  mirror of a chip smaller than the block. */
  private writeSram(off: number, val: number): void {
    const s = this.sram!;
    const size = this.sramBytes;
    if (size >= SEG_SIZE) { s[off % s.length] = val; return; }
    const base = off % size;
    for (let p = base; p < s.length; p += size) s[p] = val;
  }

  /** The chip's contents (its real size, without the mirrors), or null. */
  sramContents(): Uint8Array | null {
    return this.sram ? this.sram.slice(0, this.sramBytes) : null;
  }

  // ── Snapshot state (appended to the MEM section, see msx-machine.ts) ──

  saveExtra(w: StateWriter): void {
    w.u8(1);                    // extension version
    w.raw(this.regs);
    const sram = this.sramContents();
    w.bool(sram !== null);
    if (sram) w.bytes(sram);
    w.bool(this.scc !== null);
    if (this.scc) this.scc.saveState(w);
  }

  loadExtra(r: StateReader): void {
    if (r.u8() !== 1) throw new Error('Snapshot cartridge state has an unknown version');
    r.rawInto(this.regs);
    if (r.bool()) {
      const data = r.bytes(1 << 20);
      if (this.sram) {
        for (let i = 0; i < Math.min(data.length, this.sramBytes); i++) this.writeSram(i, data[i]);
      }
    }
    if (r.bool()) {
      if (!this.scc) this.scc = new Scc();
      this.scc.loadState(r);
    }
    if (this.isMega) this.applyBanks();
  }

  /** Old-style restore: an 8KB bank index per segment (-1 = unmapped), as a
   *  state written before the bank registers were saved records it. */
  applyBlockIndices(banks: readonly number[]): void {
    if (!this.isMega) return;
    for (let s = 0; s < SEGS; s++) this.seg[s] = banks[s] < 0 ? null : this.block8(banks[s]);
  }

  /** The 8KB ROM block index each segment shows (-1 when unmapped or SRAM). */
  blockIndex(s: number): number {
    const v = this.seg[s];
    if (!this.isMega || v === null || v.buffer !== this.image.buffer) return -1;
    return (v.byteOffset - this.image.byteOffset) / SEG_SIZE;
  }
}
