/**
 * Takes the pictures of library titles running, without a browser, for every
 * library but the TI-99/4A's, which has `title-shots.ts`.
 *
 *   node node_modules/tsx/dist/cli.mjs tools/library-shots.ts <library> <command>
 *
 *   list [text]            the titles, with what is known about each
 *   todo                   those with no pictures picked yet
 *   auto 1/4               run a quarter of the titles still to do, with the
 *                          library's usual steps, and pick two pictures of each
 *   run <id> "<steps>"     run one title with these steps; picks nothing.
 *                          [--file n] [--model m]
 *   review 1/20            a sheet of several titles' pictures, a row each, with
 *                          the pictures picked framed: L loading, R running
 *   pick <id> loading=3 running=6 [note="…"]
 *                          keep other pictures of the last run
 *   skip <id> note="why"   no picture is worth showing
 *   save                   write the record of them all, and the WebPs
 *
 * A title starts as it does from its library pane. While it runs, a picture is
 * kept whenever the screen has changed, and the eight that differ most are
 * numbered 1 to 8 in the order they came. Steps are separated by spaces:
 *
 *   wait:120           run 120 frames (50 or 60 are a second)
 *   load               run until the tape or disk has stopped for two seconds
 *   key:X              press a key: a character as typed, or enter, space, esc,
 *                      up, down, left, right, f1…f8, star, hash
 *   hold:S:60          hold a key for 60 frames
 *   type:HELLO         type characters; _ is a space
 *   joy:right+fire:30  hold the first joystick for 30 frames (fire2, fire3 …)
 *   joy2:fire:30       the same with the second
 *   swap:2             put the title's second file in the drive or the deck
 *   shot               keep this picture whatever the others are
 *
 * The pictures go in tools/out/shots/<library>/work/<id>, all of them on
 * sheet.png. `save` joins what was picked in tools/title-shots/<library>.json:
 * the steps, so that a picture can be taken again, and the library's builder
 * reads there which titles have them.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import { KEY_NAME_MAP } from '../mcp/format.ts';
import { encodePNG } from '../mcp/png.ts';
import { fetchRomSource } from '../mcp/rom-fetch.ts';
import { initMachine, state } from '../mcp/state.ts';
import { ACE_IMAGE_EXTENSIONS, aceFileRamPack, type AceLibrary } from '../src/library/ace-library.ts';
import { ATOM_IMAGE_EXTENSIONS, atomFileRam, type AtomLibrary } from '../src/library/atom-library.ts';
import { shortenLink } from '../src/library/catalogue.ts';
import { COLECOVISION_IMAGE_EXTENSIONS } from '../src/library/colecovision-library.ts';
import { EINSTEIN_IMAGE_EXTENSIONS } from '../src/library/einstein-library.ts';
import { downloadLibraryFile, type LibraryFile, type LibrarySources } from '../src/library/library-source.ts';
import { LYNX_IMAGE_EXTENSIONS, LYNX_PART_GAP } from '../src/library/lynx-library.ts';
import { MEMOTECH_IMAGE_EXTENSIONS } from '../src/library/memotech-library.ts';
import { goesInDriveB, OSBORNE_IMAGE_EXTENSIONS } from '../src/library/osborne-library.ts';
import { PCW_IMAGE_EXTENSIONS, pcwSystemDisc, type PcwLibrary } from '../src/library/pcw-library.ts';
import { joinTapes, type TitleFile } from '../src/library/title-library.ts';
import { VECTREX_IMAGE_EXTENSIONS, vectrexTitleIds, type VectrexTitle } from '../src/library/vectrex-library.ts';
import { VIDEOPAC_IMAGE_EXTENSIONS } from '../src/library/videopac-library.ts';
import type { AtomMachine } from '../src/machines/atom/atom-machine.ts';
import type { AceMachine } from '../src/machines/jupiter-ace/ace-machine.ts';
import { createFrameIndicators, type Machine, type SettingsView } from '../src/machines/machine.ts';
import type { MtxMachine } from '../src/machines/mtx/mtx-machine.ts';
import { PCW_BORDER_TOP, PCW_SCREEN_WIDTH } from '../src/machines/pcw/constants.ts';
import type { PcwMachine } from '../src/machines/pcw/pcw-machine.ts';
import { parseFloppyImage } from '../src/media/floppy/hfe.ts';
import { joinUef } from '../src/media/tape/uef.ts';
import type { MachineModel } from '../src/models.ts';
import { readCatalogue } from './library-tools.ts';

interface Title { title: string; year?: number; genre?: string; category?: string; publisher?: string; publishers?: string[]; files: TitleFile[] }
interface Library { sources: LibrarySources; titles: Title[] }

/** The eight pictures the numbers stand for, and how many frames of a changed
 *  screen count as a changed one. */
const KEPT = 8, CHANGED = 0.004, EVERY = 15;

const ROOT = resolve(import.meta.dirname, '..');
const [name = '', command = '', ...args] = process.argv.slice(2);
const OUT = resolve(ROOT, 'tools/out/shots', name);
const DONE = resolve(OUT, 'done');
const DOWNLOADS = resolve(ROOT, 'tools/out/shots/downloads');
const RECORD = resolve(ROOT, 'tools/title-shots', `${name}.json`);

interface Platform {
  readonly extensions: readonly string[];
  /** Used when the file runs on it, before the file's own first model. */
  readonly model?: string;
  /** Steps that show most titles, up to where the computer has the program. */
  readonly steps: string;
  /** Screens of the computer itself, by their text. */
  readonly own?: RegExp;
  /** The computer is still starting: nothing to show yet. */
  waking?(frame: number, rgba: Uint8Array): boolean;
  start(machine: Machine, file: TitleFile): Promise<void>;
}

async function mount(machine: Machine, data: Uint8Array, file: string, target?: string): Promise<void> {
  const result = await machine.services.media.mount(data, file, target);
  if (!result.ok) throw new Error(result.message);
}

const cartridge = async (machine: Machine, file: TitleFile): Promise<void> => {
  await mount(machine, await image(file), file.name);
  machine.reset();
};

const PLATFORMS: Readonly<Record<string, Platform>> = {
  vectrex: {
    extensions: VECTREX_IMAGE_EXTENSIONS,
    // The console's own title takes this long.
    waking: frame => frame < 530,
    steps: 'wait:900 joy:fire:12 wait:120 joy:fire4:12 wait:200 joy:fire:12 joy:right+fire:60 wait:60 joy:up:60 joy:left+fire:60 wait:200 joy:fire:12 joy:down:60 wait:300',
    start: async (machine, file) => { await mount(machine, await image(file), `${file.name ?? 'cartridge'}.vec`); machine.reset(); },
  },
  memotech: {
    extensions: MEMOTECH_IMAGE_EXTENSIONS, model: 'mtx512',
    steps: 'load wait:400 key:space wait:200 key:enter wait:200 key:1 wait:200 key:S wait:200 key:space joy:right+fire:60 wait:100 joy:up:40 joy:left+fire:60 wait:400',
    own: /^Ready$/,
    start: async (machine, file) => {
      // As the library does: the FDX ROM's keyboard routine is where some tapes load.
      (machine as MtxMachine).setFloppyEnabled(false);
      await mount(machine, await image(file), file.name);
      machine.reset();
      machine.armBootTrap?.('menu');
    },
  },
  einstein: {
    extensions: EINSTEIN_IMAGE_EXTENSIONS, model: 'einstein-tc01',
    steps: 'load wait:400 key:space wait:150 key:enter wait:150 key:1 wait:150 key:S wait:150 key:N wait:150 key:space joy:right+fire:60 wait:100 joy:up:40 joy:left+fire:60 wait:400',
    own: /^0:$|Xtal DOS|CRYSTAL/i,
    start: async (machine, file) => {
      await mount(machine, await image(file), file.name, 'unit:0');
      machine.reset();
      machine.armBootTrap?.('disk', file.start ? `${file.start}\n` : '');
    },
  },
  colecovision: {
    extensions: COLECOVISION_IMAGE_EXTENSIONS, model: 'colecovision',
    steps: 'wait:900 key:1 wait:200 key:1 wait:200 joy:fire:12 wait:60 joy:fire2:12 wait:150 joy:right:60 joy:fire:10 joy:up:30 joy:left+fire:40 joy:down:30 joy:right:90 wait:300 joy:fire+right:60 wait:200',
    start: cartridge,
  },
  pcw: {
    extensions: PCW_IMAGE_EXTENSIONS, model: 'pcw8512',
    steps: 'load wait:300 key:space wait:150 load key:enter wait:150 load key:1 wait:150 load key:S wait:150 load key:space wait:100 key:enter wait:400 load',
    own: /^A>\W*$|^CP\/M Plus.{0,90}$/,
    // Its loader fills the screen with light, a line for each record it reads.
    waking: (_frame, rgba) => {
      const words = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.length / 4);
      const row = (PCW_BORDER_TOP + 1) * PCW_SCREEN_WIDTH;
      return words[row + 400] !== words[0] && words.subarray(row + 60, row + 700).every(w => w === words[row + 400]);
    },
    start: async (machine, file) => {
      await mount(machine, await image(file), file.name, 'unit:0');
      const pcw = machine as PcwMachine;
      if (file.start) pcw.systemDisc = parseFloppyImage(await image(pcwSystemDisc(library as PcwLibrary)!));
      machine.reset();
      machine.armBootTrap?.('disk', file.start ? `${file.start}\n` : '');
    },
  },
  videopac: {
    extensions: VIDEOPAC_IMAGE_EXTENSIONS,
    steps: 'wait:150 key:1 wait:60 joy:fire:12 wait:60 joy:up:30 joy:right+fire:60 wait:60 joy:left:60 joy:down+fire:40 wait:200 joy:right:60 joy:up+fire:30 wait:300',
    start: cartridge,
  },
  atom: {
    extensions: ATOM_IMAGE_EXTENSIONS,
    steps: 'load wait:150 key:space wait:120 load key:enter wait:120 load key:S wait:120 key:1 wait:120 key:Y wait:120 key:space wait:200 load wait:300',
    own: /^ACORN ATOM$/,
    start: async (machine, file) => {
      const atom = machine as AtomMachine;
      atom.memory.setRamKb(atomFileRam(library as AtomLibrary, file));
      const tape = [await image(file), ...await Promise.all((file.parts ?? []).map(image))];
      await mount(machine, tape.length > 1 ? await joinUef(tape) : tape[0], file.name);
      machine.reset();
      machine.armBootTrap?.('menu', file.start);
    },
  },
  osborne: {
    extensions: OSBORNE_IMAGE_EXTENSIONS,
    steps: 'load wait:100 key:space wait:100 load key:enter wait:100 load key:1 wait:100 load key:enter wait:200 load',
    own: /OSBORNE COMPUTER SYSTEM|Rev 1\.\d/,
    start: async (machine, file) => {
      const disks = machine.services.disks!;
      const b = goesInDriveB(file);
      await mount(machine, await image(file), file.name, b ? 'unit:1' : 'unit:0');
      if (b) disks.insert('a', disks.bootDisk!.parse((await fetchRomSource(disks.bootDisk!.source)).slice()), '');
      machine.reset();
      machine.armBootTrap?.('disk', file.start ?? '');
    },
  },
  lynx: {
    extensions: LYNX_IMAGE_EXTENSIONS,
    steps: 'load wait:200 key:space wait:120 load key:enter wait:120 key:N wait:120 key:1 wait:120 key:S wait:120 key:space wait:200 hold:right:60 key:space wait:200 hold:left:60 wait:300',
    // Its name in block letters, which the screen reader has no letters for.
    own: /^(128K.*\d\d)?$/,
    start: async (machine, file) => {
      await mount(machine, joinTapes(await Promise.all([file, ...(file.parts ?? [])].map(image)), LYNX_PART_GAP), file.name);
      machine.reset();
      machine.armBootTrap?.('menu', file.start);
    },
  },
  'jupiter-ace': {
    extensions: ACE_IMAGE_EXTENSIONS,
    // SPACE alone is BREAK while a program makes a sound, so it comes last.
    steps: 'load wait:250 key:enter wait:120 key:n wait:120 key:y wait:120 key:1 wait:60 key:enter wait:120 key:s wait:120 hold:8:40 hold:5:40 hold:7:30 key:0 wait:300 key:space wait:200',
    start: async (machine, file) => {
      const ace = machine as AceMachine;
      ace.memory.setRamPack(aceFileRamPack(library as AceLibrary, file, 48));
      await mount(machine, joinTapes(await Promise.all([file, ...(file.parts ?? [])].map(image))), file.name);
      machine.reset();
      machine.armBootTrap?.('menu', file.start);
    },
  },
};

const platform = PLATFORMS[name];
if (!platform) throw new Error(`The libraries are ${Object.keys(PLATFORMS).join(', ')}`);
const library = JSON.parse(readFileSync(resolve(ROOT, 'tools/out', `${name}.json`), 'utf8')) as Library;

/** The library's titles by id: 8bitdb's, or for the Vectrex, which is not in it,
 *  one made from the name. */
function readTitles(): Map<string, Title> {
  if (name === 'vectrex') return new Map(vectrexTitleIds(library.titles as unknown as VectrexTitle[]).map((id, i) => [id, library.titles[i]]));
  const records = readCatalogue(name);
  const out = new Map<string, Title>();
  for (const t of library.titles) {
    // A disk of several programs is a file of each, so go by the name as well.
    const links = new Set(t.files.flatMap(file => file.links));
    const record = records.find(r => r.title === t.title && r.year === t.year && r.files.some(({ url }) => links.has(shortenLink(url, library.sources))));
    if (!record || out.has(record.id)) throw new Error(`No 8bitdb id of its own for ${t.title}`);
    out.set(record.id, t);
  }
  return out;
}
const titles = readTitles();

async function image(file: LibraryFile): Promise<Uint8Array> {
  const path = resolve(DOWNLOADS, file.crc32);
  if (!existsSync(path)) {
    const data = await downloadLibraryFile(file, library.sources, platform.extensions);
    mkdirSync(DOWNLOADS, { recursive: true });
    writeFileSync(path, data);
  }
  return new Uint8Array(readFileSync(path));
}

// ── Running a title ────────────────────────────────────────────────────────

interface Picture { rgba: Uint8Array; frame: number; text: string; asked: boolean; held: number }
interface Run { file: number; model: string; steps: string; width: number; height: number; pictures: Picture[] }

const encode = promisify(execFile);
const NAMED: Readonly<Record<string, string>> = { star: 'Minus', hash: 'Equal', rept: 'ControlRight', kpenter: 'NumpadEnter', f1: 'F1', f2: 'F2', f3: 'F3', f4: 'F4', f5: 'F5', f6: 'F6', f7: 'F7', f8: 'F8' };

function setKey(machine: Machine, key: string, down: boolean): void {
  const { input } = machine.services;
  if (key.length === 1 && input.charDown) {
    if (!down) input.charUp!(key);
    else if (!input.charDown(key)) throw new Error(`This machine has no "${key}"`);
    return;
  }
  const upper = key.length === 1 && key !== key.toLowerCase();
  const code = NAMED[key] ?? KEY_NAME_MAP[key.toLowerCase()];
  if (!code) throw new Error(`No key called "${key}"`);
  const e = { code, key: key.length === 1 ? key : code === 'Space' ? ' ' : code, shift: upper, ctrl: false, alt: false };
  if (down) input.keyDown(e); else input.keyUp(e);
}

/** The share of the picture that differs between two. */
function difference(a: Uint8Array, b: Uint8Array): number {
  const p = new Uint32Array(a.buffer, a.byteOffset, a.length / 4), q = new Uint32Array(b.buffer, b.byteOffset, b.length / 4);
  let n = 0;
  for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) n++;
  return n / p.length;
}

/** The share of the picture that is not its commonest colour. */
function drawn(rgba: Uint8Array): number {
  const words = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.length / 4);
  const count = new Map<number, number>();
  for (const w of words) count.set(w, (count.get(w) ?? 0) + 1);
  return 1 - Math.max(...count.values()) / words.length;
}

async function run(id: string, steps: string, fileIndex: number, wanted?: string): Promise<Run> {
  const title = titles.get(id);
  if (!title) throw new Error(`No title "${id}"`);
  const file = title.files[fileIndex];
  if (!file) throw new Error(`${id} has ${title.files.length} files`);
  const models = file.models ?? ['vectrex'];
  const model = wanted ?? (platform.model && models.includes(platform.model) ? platform.model : models[0]);
  // The same numbers every time, so that the steps give the same pictures.
  let seed = 1;
  Math.random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  await initMachine(model as MachineModel);
  const machine = state.spec;
  const view: SettingsView = { get: (_key: string, fallback: unknown) => fallback } as SettingsView;
  for (const rom of machine.prepare?.(view) ?? []) rom.apply(await fetchRomSource(rom.source));
  machine.applySettings(view);
  await platform.start(machine, file);

  const { width, height } = machine.descriptor.screen;
  const pictures: Picture[] = [];
  let frame = 0, last: Uint8Array | null = null, quiet = 0, waking = true;
  const keep = (asked: boolean): void => {
    const rgba = machine.pixels;
    if (!asked && (waking &&= starting(machine) || platform.waking?.(frame, rgba) === true)) return;
    if (!asked && last && difference(rgba, last) < CHANGED) return;
    last = rgba.slice();
    const text = (machine.ocrScreenForMcp?.() ?? '').replace(/^.*(no text|OCR unavailable).*$/gm, '').split('\n').map(l => l.trim()).filter(l => /[A-Za-z0-9]/.test(l)).join(' / ');
    pictures.push({ rgba: last, frame, text, asked, held: 0 });
    // A long demo would fill the memory: thin out the ones nobody asked for.
    if (pictures.length > 240) for (let i = pictures.length - 2; i > 0; i -= 2) if (!pictures[i].asked) pictures.splice(i, 1);
  };
  const { probe } = machine.services;
  const now = createFrameIndicators();
  const tick = (): void => {
    machine.tick();
    frame++;
    probe.frameTick?.(now);
    probe.sample(now);
    quiet = now.disk || now.tapeIn || now.tapeLoad || now.tapeTurbo || starting(machine) ? 0 : quiet + 1;
    if (frame % EVERY === 0) keep(false);
  };
  const wait = (frames: number): void => { for (let i = 0; i < frames; i++) tick(); };
  const press = (key: string, frames = 8): void => { setKey(machine, key, true); wait(frames); setKey(machine, key, false); wait(6); };

  for (const step of steps.split(/\s+/).filter(Boolean)) {
    const [verb, ...rest] = step.split(':');
    const [a = '', b = ''] = verb === 'key' || verb === 'type' ? [step.slice(verb.length + 1)] : rest;
    if (verb === 'wait') wait(Number(a) || 60);
    else if (verb === 'load') { quiet = 0; for (let i = 0; i < 30000 && quiet < 120; i++) tick(); }
    else if (verb === 'shot') keep(true);
    else if (verb === 'key') press(a);
    else if (verb === 'hold') press(a, Number(b) || 30);
    else if (verb === 'type') for (const char of a.replace(/_/g, ' ')) press(char === '\n' ? 'enter' : char);
    else if (verb === 'joy' || verb === 'joy2') {
      const stick = machine.services.input.joystick;
      const set = (down: boolean): void => { for (const d of a.split('+')) stick?.press(d, down, 'auto', verb === 'joy2' ? 1 : 0); };
      set(true); wait(Number(b) || 30); set(false); wait(4);
    } else if (verb === 'swap') {
      const next = title.files[Number(a) - 1];
      if (!next) throw new Error(`${id} has ${title.files.length} files`);
      await mount(machine, await image(next), next.name, machine.services.disks ? (name === 'osborne' && goesInDriveB(next) ? 'unit:1' : 'unit:0') : undefined);
    } else throw new Error(`No step called "${step}"`);
  }
  keep(false);
  pictures.forEach((p, i) => { p.held = (pictures[i + 1]?.frame ?? frame + 60) - p.frame; });
  return { file: fileIndex, model, steps, width, height, pictures: choose(pictures) };
}

/** A start from the library is still being typed. */
function starting(machine: Machine): boolean {
  const m = machine as unknown as { autoLoad?: { active: boolean }; startTyping?: { active: boolean } };
  return m.autoLoad?.active === true || m.startTyping?.active === true;
}

/** The ones asked for, and those most unlike each other, oldest first. */
function choose(all: readonly Picture[]): Picture[] {
  const useful = all.filter(p => p.asked || (drawn(p.rgba) > 0.002 && !platform.own?.test(p.text)));
  const pool = useful.length ? useful : [...all];
  const out = pool.filter(p => p.asked).slice(0, KEPT);
  // One that stayed put, or it may be half drawn.
  if (!out.length && pool.length) out.push(pool.find(p => p.held >= 60) ?? pool[0]);
  const near = pool.map(p => Math.min(...out.map(o => difference(o.rgba, p.rgba)), 1));
  while (out.length < KEPT) {
    let best = -1;
    const worth = (i: number): number => near[i] * (pool[i].held >= 45 ? 2 : 1);
    near.forEach((d, i) => { if (d > CHANGED && (best < 0 || worth(i) > worth(best))) best = i; });
    if (best < 0) break;
    out.push(pool[best]);
    pool.forEach((p, i) => { near[i] = Math.min(near[i], difference(pool[best].rgba, p.rgba)); });
  }
  return out.sort((a, b) => a.frame - b.frame);
}

// ── Pictures and sheets ────────────────────────────────────────────────────

/** 3 by 5 letters for the sheets, a row of three bits at a time. */
const FONT: Readonly<Record<string, string>> = {
  0: '75557', 1: '26227', 2: '71747', 3: '71717', 4: '55711', 5: '74717', 6: '74757', 7: '71111', 8: '75757', 9: '75717', L: '44447', R: '65655',
};

/** Rows of pictures, each at most `cell` pixels wide, with a label over each. */
function sheet(rows: readonly { label: string; pictures: readonly { rgba: Uint8Array; label: string; framed: boolean }[] }[], w: number, h: number, scale: number, across: number): Uint8Array {
  const cw = Math.floor(w * scale * pixelAspect), ch = Math.floor(h * scale), gap = 6, top = 20;
  const lines = rows.map(row => Math.max(1, Math.ceil(row.pictures.length / across)));
  const width = across * (cw + gap) + gap, height = lines.reduce((a, b) => a + b, 0) * (ch + top) + gap;
  const out = new Uint8Array(width * height * 4).fill(255);
  const box = (x0: number, y0: number, bw: number, bh: number, r: number, g: number, b: number): void => {
    for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) out.set([r, g, b], (y * width + x) * 4);
  };
  const write = (text: string, x: number, y: number): void => {
    [...text].forEach((c, i) => [...(FONT[c] ?? '00000')].forEach((bits, row) => {
      for (let col = 0; col < 3; col++) if (Number(bits) & (4 >> col)) box(x + i * 12 + col * 3, y + row * 3, 3, 3, 0, 0, 0);
    }));
  };
  let line = 0;
  rows.forEach((row, r) => {
    box(0, line * (ch + top), width, 1, 160, 160, 160);
    row.pictures.forEach((picture, i) => {
      const x0 = gap + (i % across) * (cw + gap), y0 = (line + Math.floor(i / across)) * (ch + top) + top;
      if (picture.framed) box(x0 - 3, y0 - 3, cw + 6, ch + 6, 255, 0, 0);
      // The mean of the pixels under each, or thin lettering would be lost.
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const sx0 = Math.floor(x * w / cw), sx1 = Math.max(sx0 + 1, Math.floor((x + 1) * w / cw));
        const sy0 = Math.floor(y * h / ch), sy1 = Math.max(sy0 + 1, Math.floor((y + 1) * h / ch));
        let red = 0, green = 0, blue = 0, n = 0;
        for (let sy = sy0; sy < sy1; sy++) for (let sx = sx0; sx < sx1; sx++, n++) {
          const at = (sy * w + sx) * 4;
          red += picture.rgba[at]; green += picture.rgba[at + 1]; blue += picture.rgba[at + 2];
        }
        out.set([red / n, green / n, blue / n], ((y0 + y) * width + x0 + x) * 4);
      }
      write(i === 0 ? `${row.label} ${picture.label}` : picture.label, x0, y0 - 18);
    });
    line += lines[r];
  });
  return encodePNG(out, width, height);
}

/** Half-width pixels are shown as such, so that a sheet looks as the screen does. */
let pixelAspect = 1;

function keepWork(id: string, r: Run): void {
  const work = resolve(OUT, 'work', id);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  pixelAspect = state.spec.descriptor.screen.pixelAspectX;
  r.pictures.forEach((p, i) => {
    writeFileSync(resolve(work, `${i + 1}.png`), encodePNG(p.rgba, r.width, r.height));
    writeFileSync(resolve(work, `${i + 1}.rgba.gz`), gzipSync(p.rgba, { level: 1 }));
  });
  writeFileSync(resolve(work, 'sheet.png'), sheet([{ label: '', pictures: r.pictures.map((p, i) => ({ rgba: p.rgba, label: String(i + 1), framed: false })) }], r.width, r.height, 1, 3));
  writeFileSync(resolve(work, 'run.json'), JSON.stringify({ ...r, aspect: pixelAspect, pictures: r.pictures.map(({ frame, text, held }) => ({ frame, text, held })) }));
}

type Work = Omit<Run, 'pictures'> & { aspect: number; pictures: { frame: number; text: string }[] };
const workOf = (id: string): Work | null => {
  const path = resolve(OUT, 'work', id, 'run.json');
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as Work : null;
};

function describe(id: string): string {
  const t = titles.get(id)!;
  return [id, t.title, t.year ?? '?', t.genre ?? t.category ?? '', t.files.length > 1 ? `${t.files.length} files` : '', t.files[0].note ?? ''].filter(Boolean).join(' | ');
}

// ── What was picked ────────────────────────────────────────────────────────

const KINDS = ['loading', 'running'] as const;
interface Shot { steps: string; file: number; model: string; frame: number }
interface Result { title: string; loading?: Shot; running?: Shot; note?: string }
const saved = existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, 'utf8')) as Record<string, Result> : {};
const resultOf = (id: string): Result | null =>
  existsSync(resolve(DONE, `${id}.json`)) ? JSON.parse(readFileSync(resolve(DONE, `${id}.json`), 'utf8')) as Result : saved[id] ?? null;

function record(id: string, picks: readonly string[], skip: boolean): void {
  const title = titles.get(id);
  if (!title) throw new Error(`No title "${id}"`);
  const before = skip ? null : resultOf(id);
  const result: Result = { title: title.title, ...(before?.loading && { loading: before.loading }), ...(before?.running && { running: before.running }) };
  if (skip) for (const kind of KINDS) rmSync(resolve(OUT, kind, `${id}.png`), { force: true });
  for (const pick of picks) {
    const key = pick.slice(0, pick.indexOf('=')), value = pick.slice(key.length + 1);
    if (key === 'note') result.note = value;
    else if ((key === 'loading' || key === 'running') && !skip) {
      if (value === 'none') { delete result[key]; rmSync(resolve(OUT, key, `${id}.png`), { force: true }); continue; }
      const work = workOf(id), picture = work?.pictures[Number(value) - 1];
      if (!work || !picture) throw new Error(`${id} has no picture ${value} from its last run`);
      mkdirSync(resolve(OUT, key), { recursive: true });
      copyFileSync(resolve(OUT, 'work', id, `${value}.png`), resolve(OUT, key, `${id}.png`));
      result[key] = { steps: work.steps, file: work.file, model: work.model, frame: picture.frame };
    } else throw new Error(`Not understood: ${pick}`);
  }
  if (KINDS.some(kind => !result[kind]) && !result.note) throw new Error('Give a note saying why a picture is missing');
  mkdirSync(DONE, { recursive: true });
  writeFileSync(resolve(DONE, `${id}.json`), JSON.stringify(result, null, 1));
}

/** The first picture that is well filled is the title; the one least like it
 *  from after it is the program. */
async function auto(id: string): Promise<void> {
  const r = await run(id, platform.steps, 0);
  keepWork(id, r);
  const { pictures } = r;
  if (pictures.length === 0) { record(id, ['note=Nothing to see'], true); return; }
  const first = Math.max(0, pictures.findIndex(p => p.held >= 60));
  let far = -1;
  pictures.forEach((p, i) => { if (i > first && (far < 0 || difference(p.rgba, pictures[first].rgba) > difference(pictures[far].rgba, pictures[first].rgba))) far = i; });
  record(id, [`loading=${first + 1}`, far > 0 ? `running=${far + 1}` : 'note=Only one screen seen'], false);
}

/** A page of rows, one for each title, with its pictures and those picked framed. */
function review(part: number, of: number): void {
  const ids = [...titles.keys()].filter(id => workOf(id));
  const page = ids.slice(Math.floor(ids.length * (part - 1) / of), Math.floor(ids.length * part / of));
  const rows = page.map((id, row) => {
    const work = workOf(id)!, result = resultOf(id);
    const framed = (i: number): string => KINDS.filter(kind => result?.[kind]?.frame === work.pictures[i].frame && result[kind]!.steps === work.steps).map(kind => kind === 'loading' ? 'L' : 'R').join('');
    return {
      id, work, label: String(row + 1),
      pictures: work.pictures.map((_, i) => ({ rgba: new Uint8Array(gunzipSync(readFileSync(resolve(OUT, 'work', id, `${i + 1}.rgba.gz`)))), label: `${i + 1}${framed(i)}`, framed: framed(i) !== '' })),
    };
  });
  // Models differ in size, and a sheet is of one.
  const sizes = [...new Set(rows.map(row => `${row.work.width}x${row.work.height}`))];
  for (const size of sizes) {
    const some = rows.filter(row => `${row.work.width}x${row.work.height}` === size);
    const { width, height } = some[0].work;
    pixelAspect = some[0].work.aspect;
    const path = resolve(OUT, `review-${part}-of-${of}${sizes.length > 1 ? `-${size}` : ''}.png`);
    writeFileSync(path, sheet(some, width, height, Math.min(1, 190 / (width * pixelAspect)), KEPT));
    console.log(path);
  }
  for (const row of rows) console.log(`${row.label}. ${describe(row.id)}\n     ${row.work.pictures.map((p, i) => p.text ? `${i + 1}: ${p.text.slice(0, 60)}` : '').filter(Boolean).join(' || ').slice(0, 400)}`);
}

async function save(): Promise<void> {
  const all: Record<string, Result> = {};
  for (const id of [...titles.keys()].sort()) {
    const result = resultOf(id);
    if (result) all[id] = result;
  }
  mkdirSync(resolve(RECORD, '..'), { recursive: true });
  writeFileSync(RECORD, `${JSON.stringify(all, null, 1)}\n`);
  // Encoding is slow, so a picture is only encoded again when it has changed.
  const list = resolve(OUT, 'webp', 'encoded.json');
  const before: Record<string, string> = existsSync(list) ? JSON.parse(readFileSync(list, 'utf8')) : {};
  const encoded: Record<string, string> = {};
  const waiting: { from: string; to: string; key: string; hash: string }[] = [];
  let count = 0;
  for (const kind of KINDS) {
    const folder = resolve(OUT, 'webp', kind);
    mkdirSync(folder, { recursive: true });
    const ids = Object.keys(all).filter(key => all[key][kind]);
    const wanted = new Set(ids.map(key => `${key}.webp`));
    for (const old of readdirSync(folder)) if (!wanted.has(old)) rmSync(resolve(folder, old));
    for (const id of ids) {
      const from = resolve(OUT, kind, `${id}.png`), to = resolve(folder, `${id}.webp`), key = `${kind}/${id}`;
      const hash = createHash('sha1').update(readFileSync(from)).digest('hex');
      if (before[key] === hash && existsSync(to)) encoded[key] = hash; else waiting.push({ from, to, key, hash });
      count++;
    }
  }
  const keepList = (): void => writeFileSync(list, JSON.stringify(encoded));
  try {
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let next = waiting.pop(); next; next = waiting.pop()) {
        await encode('cwebp', ['-quiet', '-lossless', '-z', '9', next.from, '-o', next.to]);
        encoded[next.key] = next.hash;
        if (Object.keys(encoded).length % 20 === 0) keepList();
      }
    }));
  } finally { keepList(); }
  console.log(`${Object.keys(all).length} of ${titles.size} titles, ${count} pictures`);
}

const flag = (key: string): string | undefined => { const i = args.indexOf(key); return i < 0 ? undefined : args[i + 1]; };
const [id = ''] = args;
if (command === 'list' || command === 'todo') {
  for (const key of titles.keys()) if (command === 'todo' ? !resultOf(key) : describe(key).toLowerCase().includes(id.toLowerCase())) console.log(describe(key));
} else if (command === 'auto') {
  const [part, of] = id.split('/').map(Number);
  for (const [i, key] of [...titles.keys()].entries()) if (i % of === part - 1 && !resultOf(key)) {
    await auto(key).then(() => console.log(`done ${key}`), (error: unknown) => console.log(`FAILED ${key}: ${String(error)}`));
  }
} else if (command === 'run') {
  const r = await run(id, args[1] ?? '', Number(flag('--file') ?? 1) - 1, flag('--model'));
  keepWork(id, r);
  console.log(describe(id));
  r.pictures.forEach((p, i) => console.log(`${i + 1} (frame ${p.frame}) ${p.text.slice(0, 200)}`));
  console.log(`Sheet: ${resolve(OUT, 'work', id, 'sheet.png')}`);
} else if (command === 'pick' || command === 'skip') {
  record(id, args.slice(1), command === 'skip');
  const left = [...titles.keys()].filter(key => !resultOf(key)).length;
  console.log(`${id}: kept. ${left} titles still to do`);
} else if (command === 'review') {
  const [part, of] = id.split('/').map(Number);
  review(part, of);
} else if (command === 'save') await save();
else console.log('list, todo, auto, run, review, pick, skip or save');
process.exit(0);
