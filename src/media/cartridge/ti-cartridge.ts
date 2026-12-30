/**
 * TI-99/4A cartridge files: which bytes are ROM and which GROM, and how the
 * board switches them.
 *
 * A cartridge has up to three kinds of chip: ROM the CPU sees at >6000, GROM at
 * GROM address >6000 and up, and RAM. Dumps come as
 *
 *   - `.rpk`, a zip whose `layout.xml` names the board and each chip's file
 *     (Ninerpedia, "RPK");
 *   - one file for each kind, named for it: by a last letter, C for the ROM, D
 *     for its second bank and G for the GROM (FinalGROM 99's documentation), or
 *     by an extension `.c`, `.d` or `.g` (TOSEC, which also numbers them,
 *     "(Part 1 of 2)");
 *   - one file with everything, all ROM or all GROM.
 *
 * Nothing in a raw dump says which board it came from, so that is worked out
 * from its size, its name and its contents.
 *
 * Every program is found through a header, >AA first, at the start of a ROM bank
 * or of a GROM (each 8K). The word at 6 points to the first menu entry: the next
 * entry's address, the program's start address, and its name.
 */

const KB = 1024;
const BANK = 8 * KB;
/** Where both ROM and GROM start. */
const BASE = 0x6000;
const HEADER = 0xAA;
export const TI_MAX_ROM = 2048 * KB;
/** Five GROMs, >6000 to >FFFF. */
export const TI_MAX_GROM = 40 * KB;

/**
 * The boards.
 *
 *   standard  up to 8K of ROM
 *   paged     8K banks picked by the address of a write, in order
 *   inverted  the same, with the banks in the file in reverse order (74LS379)
 *   minimem   Mini Memory: 4K of ROM, and 4K of battery-backed RAM above it
 *   mbx       Milton Bradley's: 1K of RAM and 4K banks picked by a value written
 */
export const TI_BOARDS = ['standard', 'paged', 'inverted', 'minimem', 'mbx'] as const;
export type TiBoard = typeof TI_BOARDS[number];

export interface TiCartridge {
  readonly board: TiBoard;
  readonly rom: Uint8Array;
  /** From GROM address >6000. */
  readonly grom: Uint8Array;
  /** What the RAM held when it was dumped, where the dump has it. */
  readonly ram: Uint8Array | null;
  /** Something the user should know: a part is missing, say. Or ''. */
  readonly note: string;
}

export interface TiDump { readonly name: string; readonly data: Uint8Array }

/** The extensions of raw dumps. */
export const TI_DUMP_EXTS = ['.bin', '.c', '.d', '.g'] as const;

type Role = 'c' | 'd' | 'g';

const baseName = (path: string): string => path.replace(/^.*[\\/]/, '');
const extension = (name: string): string => /\.[^.]*$/.exec(name)?.[0].toLowerCase() ?? '';
const word = (d: Uint8Array, at: number): number => (d[at] << 8) | d[at + 1];

export function isTiDump(name: string): boolean {
  return (TI_DUMP_EXTS as readonly string[]).includes(extension(name));
}

// ── Names ──────────────────────────────────────────────────────────────────

const PART = /\s*\((?:Part|File) (\d+) of (\d+)\)/i;

/** The title a dump belongs to and its place in the set, as TOSEC names them. */
export function tiPart(name: string): { readonly title: string; readonly part: number; readonly of: number } {
  const stem = baseName(name).replace(/\.[^.]*$/, '');
  const m = PART.exec(stem);
  return m
    ? { title: stem.replace(PART, ''), part: Number(m[1]), of: Number(m[2]) }
    : { title: stem, part: 1, of: 1 };
}

function lastLetter(name: string): string { return tiPart(name).title.slice(-1).toLowerCase(); }

/** Two or more names that differ only in a last C, D or G. */
function lettered(dumps: readonly TiDump[]): boolean {
  if (dumps.length < 2) return false;
  const titles = dumps.map(d => tiPart(d.name).title.toLowerCase());
  const stem = titles[0].slice(0, -1);
  return new Set(titles).size === titles.length && titles.every(t => t.slice(0, -1) === stem && /[cdg]$/.test(t));
}

/** The files of the same cartridge as `name`, itself among them. */
export function tiSiblings(files: readonly TiDump[], name: string): TiDump[] {
  const dumps = files.filter(f => isTiDump(f.name));
  const self = dumps.filter(f => f.name === name);
  const { title } = tiPart(name);
  const parts = dumps.filter(f => tiPart(f.name).title === title);
  if (parts.length > 1) return parts;
  const alike = dumps.filter(f => {
    const other = tiPart(f.name).title;
    return other.slice(0, -1).toLowerCase() === title.slice(0, -1).toLowerCase();
  });
  return lettered(alike) ? alike : self;
}

/** The files of the cartridge in an archive, or null when there is more than one
 *  cartridge, or none. Another version of a chip that is already there, marked in
 *  square brackets as TOSEC does, is left out. */
export function tiOnlyCartridge(files: readonly TiDump[]): TiDump[] | null {
  const dumps = files.filter(f => isTiDump(f.name));
  if (dumps.length === 0) return null;
  const marks = (d: TiDump): number => d.name.split('[').length;
  const work = (d: TiDump): string => tiPart(d.name).title.replace(/\s*\[[^\]]*\]/g, '');
  const plain = dumps.reduce((best, d) => (marks(d) < marks(best) ? d : best));
  const chosen = tiSiblings(dumps, plain.name);
  const spare = dumps.filter(d => !chosen.includes(d)).every(d => {
    const { part, of } = tiPart(d.name);
    return of > 1 && work(d) === work(plain) && chosen.some(c => tiPart(c.name).part === part);
  });
  return spare ? chosen : null;
}

// ── Contents ───────────────────────────────────────────────────────────────

function headers(data: Uint8Array): number[] {
  const at = [];
  for (let o = 0; o + 8 <= data.length; o += BANK) if (data[o] === HEADER) at.push(o);
  return at;
}

/** Whether what is at `at` is how a TMS9900 program opens: loading the workspace
 *  or the interrupt mask, a load or clear, a jump, or a branch or move with a
 *  fixed address in the cartridge or the scratch pad. GPL shares some of the
 *  codes (>0720 clears the screen), but not with such an address after it. */
function opensProgram(data: Uint8Array, at: number): boolean {
  const w = word(data, at), next = at + 4 <= data.length ? word(data, at + 2) : 0;
  const inReach = (next & 0xE000) === BASE || (next & 0xFF00) === 0x8300;
  if (w === 0x0300) return next <= 0x000F;
  if ([0x02E0, 0x0460, 0x06A0, 0x0420, 0x04E0, 0x0720].includes(w)) return inReach;
  if ((w & 0xFFF0) === 0x0200 || (w & 0xFFF0) === 0x04C0 || (w & 0xFF00) === 0x1000) return true;
  return w >= 0x4000 && (w & 0x3F) === 0x20 && inReach;
}

/**
 * True for GROM contents, false for ROM, null when the data does not say. A ROM
 * bank always sits at >6000, so a header in a later bank points into the first
 * 8K; a later GROM's points into itself. In the first 8K the two look the same
 * but for the program: TMS9900 code, or GPL.
 */
function looksLikeGrom(data: Uint8Array): boolean | null {
  // A bank of ROM is a full 8K; a GROM chip is 6K, and there are five at most.
  if (data.length > TI_MAX_GROM) return false;
  if (data.length > BANK && Math.log2(data.length / BANK) % 1 !== 0) return true;
  let answer: boolean | null = null;
  for (const o of headers(data)) {
    let entry = word(data, o + 6);
    for (let n = 0; entry !== 0 && n < 16; n++) {
      if (o > 0) return entry >= BASE + BANK;
      const at = entry - BASE;
      if (at < 0 || at + 4 > data.length) break;
      const start = (word(data, at + 2) - BASE) & ~1;
      if (start >= 0 && start + 2 <= data.length) {
        if (opensProgram(data, start)) return false;
        answer = true;
      }
      entry = word(data, at);
    }
  }
  return answer;
}

/** The names a cartridge's GROM adds to the console's menu, in order. */
export function tiMenu(grom: Uint8Array): string[] {
  const names: string[] = [];
  for (const o of headers(grom)) {
    // No list is longer than a GROM has room for, so one that loops ends too.
    let entry = word(grom, o + 6);
    for (let n = 0; entry !== 0 && n < 64; n++) {
      const at = entry - BASE;
      if (at < 0 || at + 5 > grom.length) break;
      names.push(String.fromCharCode(...grom.subarray(at + 5, at + 5 + grom[at + 4])));
      entry = word(grom, at);
    }
  }
  return names;
}

/** Mini Memory's GROM has its machine code monitor's name in the menu. */
function isMiniMemory(grom: Uint8Array): boolean {
  const name = Array.from('EASY BUG', c => c.charCodeAt(0));
  for (let i = 0; i + name.length <= Math.min(grom.length, BANK); i++) {
    if (name.every((c, k) => grom[i + k] === c)) return true;
  }
  return false;
}

/** An MBX program picks its banks with MOVB @x,@>6FFE, over and over. */
function isMbx(rom: Uint8Array): boolean {
  let switches = 0;
  for (let i = 0; i + 6 <= Math.min(rom.length, 4 * KB); i += 2) {
    if (word(rom, i) === 0xD820 && word(rom, i + 4) === 0x6FFE) switches++;
  }
  return switches >= 3;
}

/** Whether a file of several banks has them in reverse. The name's last digit
 *  says so by custom; without one, the bank a header is in does, since the menu
 *  must find it in the bank picked first. */
function isInverted(name: string, rom: Uint8Array): boolean {
  const last = lastLetter(name);
  if (last === '3' || last === '9') return true;
  if (last === '8') return false;
  return rom[0] !== HEADER && rom[rom.length - BANK] === HEADER;
}

// ── Raw dumps ──────────────────────────────────────────────────────────────

/** Say which file is which chip. */
function assignRoles(dumps: readonly TiDump[]): Record<Role, Uint8Array[]> {
  const roles: Record<Role, Uint8Array[]> = { c: [], d: [], g: [] };
  const byLetter = lettered(dumps);
  for (const dump of dumps) {
    const { name, data } = dump;
    const ext = extension(name).slice(1);
    let role: Role;
    if (ext === 'c' || ext === 'd' || ext === 'g') role = ext;
    else if (byLetter) role = lastLetter(name) as Role;
    else if (looksLikeGrom(data) ?? (dumps.length === 1 && lastLetter(name) === 'g')) role = 'g';
    // Unnamed: a header with no program yet is the GROM of the ROM after it.
    else if (dumps.length > 1 && roles.g.length === 0 && roles.c.length === 0 && headers(data).length > 0
      && dumps.some(d => d !== dump && headers(d.data).length === 0)) role = 'g';
    else role = roles.c.length === 0 ? 'c' : 'd';
    // Some sets call a ROM a GROM: one on its own that holds TMS9900 code
    // (TOSEC's Typo II), or one beside the real GROM, with no header.
    if (role === 'g' && dumps.length === 1 && data.length <= BANK && looksLikeGrom(data) === false) role = 'c';
    if (role === 'g' && roles.g.length > 0 && data.length <= BANK && headers(data).length === 0) role = 'c';
    roles[role].push(data);
  }
  return roles;
}

/** Join ROM files, each starting on a bank of its own. */
function joinBanks(parts: readonly Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0];
  const sizes = parts.map(p => Math.ceil(p.length / BANK) * BANK);
  const out = new Uint8Array(sizes.reduce((a, b) => a + b, 0));
  let at = 0;
  parts.forEach((p, i) => { out.set(p, at); at += sizes[i]; });
  return out;
}

/** Put a cartridge together from the dumps of its chips. Throws, with a message
 *  fit to show, for files that make none. */
export function parseTiDumps(files: readonly TiDump[]): TiCartridge {
  const dumps = [...files].sort((a, b) => tiPart(a.name).part - tiPart(b.name).part);
  if (dumps.length === 0 || dumps.some(d => d.data.length === 0)) throw new Error('The cartridge file is empty');
  const roles = assignRoles(dumps);
  if (roles.g.length > 1) throw new Error('Two GROM files: that is more than one cartridge');
  const grom = roles.g[0] ?? new Uint8Array(0);
  const rom = joinBanks([...roles.c, ...roles.d]);
  if (grom.length > TI_MAX_GROM) throw new Error(`A TI cartridge holds at most 40K of GROM; this has ${Math.ceil(grom.length / KB)}K`);
  if (rom.length > TI_MAX_ROM) throw new Error(`A TI cartridge holds at most 2048K of ROM; this has ${Math.ceil(rom.length / KB)}K`);
  const note = missing(dumps, roles, rom, grom);

  if (isMiniMemory(grom) && rom.length > 0) {
    return { board: 'minimem', rom: rom.slice(0, 4 * KB), grom, ram: rom.length === BANK ? rom.slice(4 * KB) : null, note };
  }
  if (isMbx(rom)) {
    // Dumped through the cartridge port with bank 0 still picked, both halves
    // are bank 0: the first 3K repeat (the last is behind the RAM).
    const half = rom.length === BANK && rom.subarray(0, 3 * KB).every((b, i) => b === rom[4 * KB + i]);
    return {
      board: 'mbx', rom: half ? rom.slice(4 * KB) : rom, grom, ram: null,
      note: half ? 'this dump has only the first 4K of its 16K program, so it will not run' : note,
    };
  }
  if (rom.length <= BANK) return { board: 'standard', rom, grom, ram: null, note };
  const inverted = dumps.length === 1 && isInverted(dumps[0].name, rom);
  return { board: inverted ? 'inverted' : 'paged', rom, grom, ram: null, note };
}

function missing(dumps: readonly TiDump[], roles: Record<Role, Uint8Array[]>, rom: Uint8Array, grom: Uint8Array): string {
  const { of } = tiPart(dumps[0].name);
  if (dumps.length < of) {
    const have = new Set(dumps.map(d => tiPart(d.name).part));
    const lacking = Array.from({ length: of }, (_, i) => i + 1).filter(n => !have.has(n));
    return `load part ${lacking.join(' and ')} of ${of} as well`;
  }
  if (roles.d.length > 0 && roles.c.length === 0) return 'this is the second half of its ROM: load it together with its C file';
  if (headers(rom).length === 0 && headers(grom).length === 0) {
    return grom.length === 0
      ? 'there is no program header in this ROM, so its GROM file (its name ends in G) is probably missing'
      : 'there is no program header in this GROM, so nothing will be added to the menu';
  }
  return '';
}

// ── RPK ────────────────────────────────────────────────────────────────────

/** RPK's names for the boards. `gromemu` boards hold their GROM in ROM, which
 *  makes no difference to the console. */
const RPK_BOARDS: ReadonlyMap<string, TiBoard> = new Map([
  ['standard', 'standard'], ['paged', 'paged'], ['paged12k', 'paged'], ['paged16k', 'paged'], ['gromemu', 'paged'],
  ['paged377', 'paged'], ['paged378', 'paged'], ['paged379i', 'inverted'], ['minimem', 'minimem'], ['mbx', 'mbx'],
]);

/** Every `<tag …>` in document order, with its attributes. The layout is a flat
 *  list as far as this needs it, so no more of XML than this. */
function elements(xml: string, tag: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  const text = xml.replace(/<!--[\s\S]*?-->/g, '');
  for (const m of text.matchAll(new RegExp(`<${tag}\\b([^>]*)>`, 'g'))) {
    const attributes: Record<string, string> = {};
    for (const a of m[1].matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attributes[a[1]] = a[2] ?? a[3];
    out.push(attributes);
  }
  return out;
}

export function isTiRpk(files: readonly TiDump[]): boolean {
  return files.some(f => baseName(f.name).toLowerCase() === 'layout.xml');
}

/** Read an unzipped RPK. Throws, with a message fit to show, for one with a
 *  board or a layout zx84 does not know. */
export function parseTiRpk(files: readonly TiDump[]): TiCartridge {
  const find = (name: string): TiDump | undefined =>
    files.find(f => baseName(f.name).toLowerCase() === baseName(name).toLowerCase());
  const layout = find('layout.xml');
  if (!layout) throw new Error('This RPK has no layout.xml');
  const xml = new TextDecoder().decode(layout.data);
  const type = elements(xml, 'pcb')[0]?.type ?? 'standard';
  const board = RPK_BOARDS.get(type);
  if (!board) throw new Error(`zx84 does not have this cartridge's board ("${type}")`);

  const resources = new Map(elements(xml, 'rom').map(r => [r.id, r.file]));
  const chips = new Map<string, Uint8Array>();
  for (const { id, uses } of elements(xml, 'socket')) {
    const file = resources.get(uses);
    if (file === undefined) continue; // RAM, or a socket left empty
    const dump = find(file);
    if (!dump) throw new Error(`This RPK's layout names ${file}, which is not in it`);
    chips.set(id, dump.data);
  }
  const grom = chips.get('grom_socket') ?? new Uint8Array(0);
  const banks = [chips.get('rom_socket'), chips.get('rom2_socket')].filter(b => b !== undefined);
  const rom = banks.length > 0 ? joinBanks(banks) : new Uint8Array(0);
  if (grom.length + rom.length === 0) throw new Error('This RPK has no ROM or GROM in it');
  if (grom.length > TI_MAX_GROM || rom.length > TI_MAX_ROM) throw new Error('This RPK holds more than a TI cartridge can');
  return board === 'minimem'
    ? { board, rom: rom.slice(0, 4 * KB), grom, ram: rom.length === BANK ? rom.slice(4 * KB) : null, note: '' }
    : { board: board === 'standard' && rom.length > BANK ? 'paged' : board, rom, grom, ram: null, note: '' };
}
