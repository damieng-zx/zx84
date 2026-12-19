/**
 * Headless sweep of a Color Computer software collection (TOSEC-style folders
 * of zips) through the real ROMs, to find titles that misbehave.
 *
 *   node node_modules/tsx/dist/cli.mjs tools/coco-sweep.ts <root> <out.json> [--filter=text]
 *       [--frames=N] [--model=coco2|coco2b|coco3] [--png=dir] [--from=prev.json --status=error,stuck]
 *
 * Each zip's first image is loaded the way the app does (fast ROM loading on):
 *   - a Program Pak (.rom/.ccc) goes in the cartridge port, which power-cycles
 *     into it;
 *   - a cassette (.cas) goes on the deck and the first file's command is typed
 *     (CLOAD then RUN, or CLOADM then EXEC);
 *   - a disk (.dsk/.os9/.vdk/.dmk) goes in drive 0 with the FD-500 fitted. Its
 *     Disk BASIC directory (track 17, sectors 3-11) picks a program: the first
 *     BASIC one is RUN, else the first machine-code one is LOADM'd and EXECed;
 *     with no directory, DOS is typed (a boot track).
 * The machine then runs for a number of frames and is sampled: the text
 * screen, the VDG mode, a BASIC error, and whether the picture still changes.
 * Needs extbas11/bas12/bas13/disk11 (and coco3 for the CoCo 3) in
 * COCO_ROM_DIR or mcp/.cache/coco. Not a
 * pass/fail test: it classifies, and a person looks at what comes out
 * (--png writes each title's last frame, and a contact sheet per folder).
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CocoMachine } from '@/machines/coco/coco-machine.ts';
import { Coco3Machine } from '@/machines/coco/coco3-machine.ts';
import type { CocoModel } from '@/machines/coco/models.ts';
import { parseCocoDisk } from '@/machines/coco/services/disks.ts';
import { cocoNameBlock, splitCocoCas } from '@/media/tape/coco-cas.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import type { SettingsView } from '@/machines/machine.ts';
import { unzip } from '@/media/zip.ts';
import { encodePNG } from '../mcp/png.ts';
import { parseCocoBasic } from '@/basic/coco-basic-parser.ts';

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const [root, outPath] = args.filter((a) => !a.startsWith('--'));
if (!root || !outPath) {
  console.error('usage: coco-sweep <root> <out.json> [--filter= --frames= --model= --png=dir]');
  process.exit(2);
}

const DIR = process.env.COCO_ROM_DIR ?? resolve(process.cwd(), 'mcp/.cache/coco');
const rom = (name: string): Uint8Array => new Uint8Array(readFileSync(join(DIR, name)));
const model = (flag('model') ?? 'coco2') as CocoModel;
const frames = Number(flag('frames') ?? 900);
const filter = flag('filter')?.toLowerCase();
const pngDir = flag('png');
// --from=prev.json --status=error,stuck: re-run only the titles a previous
// sweep put in those states.
const from = flag('from');
const statuses = (flag('status') ?? '').split(',').filter(Boolean);
const only = from
  ? new Set((JSON.parse(readFileSync(from, 'utf8')) as SweepRow[])
    .filter((r) => statuses.length === 0 || statuses.includes(r.status)).map((r) => `${r.folder}/${r.zip}`))
  : null;
if (pngDir) mkdirSync(pngDir, { recursive: true });

const coco3 = model === 'coco3';
const SYSTEM = coco3 ? rom('coco3.rom') : new Uint8Array(0x4000);
if (!coco3) {
  SYSTEM.set(rom('extbas11.rom'), 0);
  SYSTEM.set(rom(model === 'coco2b' ? 'bas13.rom' : 'bas12.rom'), 0x2000);
}
const DISK_ROM = rom('disk11.rom');

const EXTS = ['.rom', '.ccc', '.cas', '.dsk', '.os9', '.vdk', '.dmk'] as const;

export interface SweepRow {
  folder: string;
  zip: string;
  file: string;
  size: number;
  /** What was typed to start it, if anything. */
  command: string;
  status: 'running' | 'basic' | 'error' | 'refused' | 'crash' | 'stuck';
  note: string;
  pc: number;
  /** The VDG was in a graphics mode at the end. */
  graphics: boolean;
  /** Distinct pictures over the last 200 frames, sampled every 10. */
  pictures: number;
  /** Writes to $FF90-$FFBF: the CoCo 3's GIME, which a CoCo 2 lacks (a
   *  CoCo 3 program sets it up first). */
  gimeWrites: number;
  /** For `?xx ERROR IN n`, line n of the program in memory. */
  errorLine: string;
  screen: string;
}

function view(values: Record<string, unknown>): SettingsView {
  return { get: <T>(key: string, def: T): T => (key in values ? values[key] as T : def) } as SettingsView;
}

function boot(disk: boolean): CocoMachine {
  const m = coco3 ? new Coco3Machine(null) : new CocoMachine(model, null);
  const settings = view({ 'coco-fdc': disk });
  for (const r of m.prepare(settings)) r.apply(DISK_ROM);
  m.applySettings(settings);
  m.loadROM(SYSTEM);
  m.reset();
  return m;
}

function run(m: CocoMachine, n: number): void {
  for (let i = 0; i < n; i++) m.tick();
}

/** Type `text` and run until it has all gone in. */
function type(m: CocoMachine, text: string): void {
  m.typeText(text);
  for (let i = 0; i < 6000 && m.pasteRemaining > 0; i++) m.tick();
}

/** After a CLOAD or CLOADM: wait for the motor to start, then to stay off
 *  for two seconds (the whole file read, or an error; a file recorded with
 *  gaps stops the motor between its blocks). */
function awaitTape(m: CocoMachine): void {
  for (let i = 0; i < 600 && !m.cassette.motor; i++) m.tick();
  for (let i = 0, off = 0; i < 40000 && off < 120; i++) {
    m.tick();
    off = m.cassette.motor ? 0 : off + 1;
  }
}

/** A cheap hash of the picture. */
function pictureHash(m: CocoMachine): number {
  const px = new Uint32Array(m.pixels.buffer);
  let h = 2166136261;
  for (let i = 0; i < px.length; i += 7) h = Math.imul(h ^ px[i], 16777619);
  return h >>> 0;
}

/** A Disk BASIC directory: 32-byte entries in track 17, sectors 3-11. Each
 *  is the name (8), extension (3), type (0 BASIC, 1 data, 2 machine code,
 *  3 text), the ASCII flag, the first granule and the last sector's length;
 *  a first byte of 0 is a deleted entry and $FF the end. */
export function diskDirectory(image: DskImage): { name: string; ext: string; type: number }[] | null {
  const track = image.tracks[17]?.[0];
  if (!track) return null;
  const out: { name: string; ext: string; type: number }[] = [];
  for (let r = 3; r <= 11; r++) {
    const idx = track.sectorMap.get(r);
    if (idx === undefined) return out.length > 0 ? out : null;
    const data = track.sectors[idx].data;
    for (let e = 0; e + 32 <= data.length && e < 256; e += 32) {
      const first = data[e];
      if (first === 0xFF) return out;
      if (first === 0) continue;
      const text = (from: number, len: number): string =>
        String.fromCharCode(...data.subarray(e + from, e + from + len)).trimEnd();
      const name = text(0, 8);
      if (!/^[\x20-\x7E]+$/.test(name)) return null;
      out.push({ name, ext: text(8, 3), type: data[e + 11] });
    }
  }
  return out;
}

/** What to type for a disk: RUN the first BASIC program, else LOADM and EXEC
 *  the first machine-code one, else DOS. */
function diskCommand(image: DskImage): string {
  const dir = diskDirectory(image);
  if (!dir || dir.length === 0) return 'DOS';
  const spec = (f: { name: string; ext: string }): string => `${f.name}${f.ext ? `.${f.ext}` : ''}`;
  const bas = dir.find((f) => f.type === 0);
  if (bas) return `RUN"${spec(bas)}"`;
  const bin = dir.find((f) => f.type === 2);
  if (bin) return `LOADM"${spec(bin)}":EXEC`;
  return 'DIR';
}

const ERROR = /\?([A-Z/]{2}) ERROR(?: IN (\d+))?/;

async function runOne(folder: string, zip: string, file: string, data: Uint8Array): Promise<SweepRow> {
  const row: SweepRow = {
    folder, zip, file, size: data.length, command: '', status: 'running', note: '', pc: 0,
    graphics: false, pictures: 0, gimeWrites: 0, errorLine: '', screen: '',
  };
  const ext = file.toLowerCase().replace(/^.*\./, '.');
  const isDisk = ['.dsk', '.os9', '.vdk', '.dmk'].includes(ext);
  const m = boot(isDisk);
  const write = m.memory.writeByte.bind(m.memory);
  m.memory.writeByte = (addr: number, value: number): void => {
    if (addr >= 0xFF90 && addr <= 0xFFBF) row.gimeWrites++;
    write(addr, value);
  };
  try {
    run(m, 150);
    if (isDisk) {
      const parsed = parseCocoDisk(data);
      if (typeof parsed === 'string') { row.status = 'refused'; row.note = parsed; return row; }
      row.command = diskCommand(parsed.image);
    } else if (ext === '.cas') {
      const first = splitCocoCas(data).map(cocoNameBlock).find((f) => f !== null);
      row.command = first?.fileType === 2 ? 'CLOADM:EXEC' : 'CLOAD:RUN';
    }
    const res = await m.services.media!.mount(data, file);
    if (!res.ok) { row.status = 'refused'; row.note = res.message ?? ''; return row; }
    if (row.command === 'CLOADM:EXEC') {
      type(m, 'CLOADM\n');
      awaitTape(m);
      type(m, 'EXEC\n');
    } else if (row.command === 'CLOAD:RUN') {
      type(m, 'CLOAD\n');
      awaitTape(m);
      type(m, 'RUN\n');
    } else if (row.command) {
      type(m, `${row.command}\n`);
    }
    const hashes = new Set<number>();
    let lastPc = -1, samePc = 0;
    for (let f = 0; f < frames; f++) {
      m.tick();
      if (f >= frames - 200 && f % 10 === 0) {
        hashes.add(pictureHash(m));
        if (m.cpu.pc === lastPc) samePc++;
        lastPc = m.cpu.pc;
      }
    }
    row.pc = m.cpu.pc;
    row.graphics = m instanceof Coco3Machine && !m.gime.cocoMode ? (m.gime.vmode & 0x80) !== 0 : m.vdg.graphics;
    row.pictures = hashes.size;
    row.screen = m.ocrScreenForMcp();
    const err = ERROR.exec(row.screen);
    if (err) {
      row.status = 'error';
      row.note = `?${err[1]} ERROR`;
      if (err[2] !== undefined) {
        const line = parseCocoBasic(m.basicRam()).find((l) => l.lineNumber === Number(err[2]));
        if (line) row.errorLine = `${line.lineNumber} ${line.text}`;
      }
    }
    if (row.gimeWrites > 0 && !coco3) row.note = `${row.note ? `${row.note}; ` : ''}writes the CoCo 3 GIME (${row.gimeWrites})`;
    else if (!row.graphics && /(^|\n)OK$/.test(row.screen) && row.pictures <= 2) row.status = 'basic';
    else if (samePc >= 19 && row.pictures === 1) { row.status = 'stuck'; row.note = `PC ${row.pc.toString(16)}`; }
    if (pngDir) {
      const name = `${folder.slice(0, 40)}--${zip}`.replace(/[^\w.-]+/g, '_').slice(0, 150);
      writeFileSync(join(pngDir, `${name}.png`), encodePNG(m.pixels, m.frameWidth, m.frameHeight));
      thumbs.push({ folder, pixels: m.pixels.slice(), width: m.frameWidth, height: m.frameHeight });
    }
  } catch (e) {
    row.status = 'crash';
    row.note = (e as Error).message;
  } finally {
    m.destroy();
  }
  return row;
}

/** Half-size thumbnails, 8 across, one sheet per folder. */
const thumbs: { folder: string; pixels: Uint8Array; width: number; height: number }[] = [];
function contactSheets(): void {
  if (thumbs.length === 0) return;
  const { width, height } = thumbs[0];
  const tw = width / 2, th = height / 2, across = 8;
  const byFolder = new Map<string, Uint8Array[]>();
  for (const t of thumbs) byFolder.set(t.folder, [...(byFolder.get(t.folder) ?? []), t.pixels]);
  for (const [folder, list] of byFolder) {
    for (let page = 0; page * 48 < list.length; page++) {
      const items = list.slice(page * 48, page * 48 + 48);
      const rows = Math.ceil(items.length / across);
      const w = tw * across, h = th * rows;
      const out = new Uint8Array(w * h * 4);
      items.forEach((px, i) => {
        const ox = (i % across) * tw, oy = Math.floor(i / across) * th;
        for (let y = 0; y < th; y++) {
          for (let x = 0; x < tw; x++) {
            const s = ((y * 2) * width + x * 2) * 4;
            const d = ((oy + y) * w + ox + x) * 4;
            out.set(px.subarray(s, s + 4), d);
          }
        }
      });
      const name = folder.replace(/^.* - (.*?) - \[(\w+)\].*$/, '$1-$2').replace(/[^\w-]+/g, '_');
      writeFileSync(join(pngDir!, `_sheet-${name}-${page + 1}.png`), encodePNG(out, w, h));
    }
  }
}

const rows: SweepRow[] = [];
const folders = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
for (const folder of folders) {
  const zips = readdirSync(join(root, folder)).filter((z) => z.toLowerCase().endsWith('.zip')).sort();
  for (const zip of zips) {
    if (filter && !`${folder}/${zip}`.toLowerCase().includes(filter)) continue;
    if (only && !only.has(`${folder}/${zip}`)) continue;
    const entries = await unzip(new Uint8Array(readFileSync(join(root, folder, zip))), EXTS);
    if (entries.length === 0) continue;
    const entry = entries[0];
    const row = await runOne(folder, zip, entry.name, entry.data);
    rows.push(row);
    console.log(`${row.status.padEnd(8)} ${row.graphics ? 'G' : 'T'} ${String(row.pictures).padStart(2)} ${row.command.padEnd(22).slice(0, 22)} ${zip}${row.note ? `  [${row.note}]` : ''}`);
    if (row.errorLine) console.log(`         ${row.errorLine.slice(0, 110)}`);
  }
}
writeFileSync(outPath, JSON.stringify(rows, null, 1));
if (pngDir) contactSheets();
const count = (s: SweepRow['status']): number => rows.filter((r) => r.status === s).length;
console.log(`\n${rows.length} titles: ${(['running', 'basic', 'error', 'refused', 'stuck', 'crash'] as const).map((s) => `${count(s)} ${s}`).join(', ')}`);
if (!existsSync(outPath)) process.exit(1);
