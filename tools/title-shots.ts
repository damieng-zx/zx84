/**
 * Takes pictures of library titles running, without a browser: TI-99/4A so far.
 *
 *   node node_modules/tsx/dist/cli.mjs tools/title-shots.ts list [text]
 *   … title-shots.ts run <id> "<steps>" [--file n]
 *   … title-shots.ts pick <id> loading=<shot> running=<shot> [note="…"]
 *   … title-shots.ts skip <id> note="why"
 *   … title-shots.ts todo
 *   … title-shots.ts retake [id]   take every picture again from its saved steps
 *   … title-shots.ts auto 0/8      one eighth of the titles still to do, untended
 *   … title-shots.ts save          write the record of them all, and the WebPs
 *
 * `run` always starts from power-on and presses the console's own keys, so the
 * same steps give the same pictures. Steps are separated by spaces:
 *
 *   wait:120           run 120 frames (60 are a second)
 *   shot               take a picture; they are numbered from 1
 *   film:8:60          8 pictures, 60 frames apart
 *   key:X              press a key: a character as typed (Y is SHIFT Y), or
 *                      enter, space, up, down, left, right
 *   fctn:8             press FCTN and a key (5 BEGIN, 6 PROCEED, 8 REDO, 9 BACK)
 *   type:HELLO         type characters; _ is a space
 *   joy:right+fire:30  hold the first joystick for 30 frames
 *   hold:S:30          hold a key for 30 frames
 *   menu:3             first step only: the console menu entry to pick (else 2)
 *   cart:<id>          before those: the cartridge a disk needs in place of
 *                      Extended BASIC, by its id
 *   disk:<id>          the same, for a cartridge that needs a disk in drive 1
 *   nomenu             first step only: leave the console at its title screen
 *
 * The pictures go in tools/out/shots/ti99/work/<id>, with all of them on
 * sheet.png. Those picked go in tools/out/shots/ti99/loading/<id>.png and
 * running/<id>.png. What was picked and the steps to it are in
 * done/<id>.json, a file each so that several can work at once.
 *
 * `save` joins those records in tools/title-shots/ti99.json, which is kept with
 * the source: the library's builder reads there which titles have pictures. It
 * also writes tools/out/shots/ti99/webp, lossless, with `cwebp`. Those files are
 * what goes in R2, as library/ti99/screenshots/<loading|running>/<id>.webp.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { encodePNG } from '../mcp/png.ts';
import { shortenLink } from '../src/library/catalogue.ts';
import { downloadLibraryFile } from '../src/library/library-source.ts';
import { TI99_IMAGE_EXTENSIONS, type Ti99Dump, type Ti99File, type Ti99Library, type Ti99Title } from '../src/library/ti99-library.ts';
import type { SettingsView } from '../src/machines/machine.ts';
import { unpackTiCartridge } from '../src/machines/ti99/cartridge.ts';
import { ti99Entry } from '../src/machines/ti99/descriptor.ts';
import { diskCartridge, diskCartridgeRequest, EXTENDED_BASIC_ID } from '../src/machines/ti99/disk-cartridges.ts';
import type { Ti99Machine } from '../src/machines/ti99/ti99-machine.ts';
import { readCatalogue } from './library-tools.ts';

const ROOT = resolve(import.meta.dirname, '..');
const ROMS = resolve(ROOT, 'mcp/.cache/ti99');
const OUT = resolve(ROOT, 'tools/out/shots/ti99');
const DOWNLOADS = resolve(ROOT, 'tools/out/shots/downloads');
const DONE = resolve(OUT, 'done');
const RECORD = resolve(ROOT, 'tools/title-shots/ti99.json');
const W = 320, H = 240;

const read = (file: string): Uint8Array => new Uint8Array(readFileSync(file));
const library = JSON.parse(readFileSync(resolve(ROOT, 'tools/out/ti99.json'), 'utf8')) as Ti99Library;

/** The library's titles, by their 8bitdb id. */
function readTitles(): Map<string, Ti99Title> {
  const ids = new Map<string, string>();
  for (const { id, files } of readCatalogue('ti99')) for (const { url } of files) ids.set(shortenLink(url, library.sources), id);
  const out = new Map<string, Ti99Title>();
  for (const t of library.titles) {
    const id = ids.get(t.files[0].dumps[0].links[0]);
    if (!id || out.has(id)) throw new Error(`No 8bitdb id of its own for ${t.title}`);
    out.set(id, t);
  }
  return out;
}
const titles = readTitles();

async function image(dump: Ti99Dump): Promise<Uint8Array> {
  const file = resolve(DOWNLOADS, dump.crc32);
  if (!existsSync(file)) {
    const data = await downloadLibraryFile(dump, library.sources, TI99_IMAGE_EXTENSIONS);
    mkdirSync(DOWNLOADS, { recursive: true });
    writeFileSync(file, data);
  }
  return read(file);
}

async function extendedBasic(): Promise<Uint8Array> {
  const file = resolve(DOWNLOADS, 'extended-basic');
  if (!existsSync(file)) {
    const request = diskCartridgeRequest(diskCartridge(EXTENDED_BASIC_ID)!);
    const response = await fetch(request.sources[0]);
    if (!response.ok) throw new Error(`Extended BASIC: HTTP ${response.status}`);
    const data = await request.unpack([new Uint8Array(await response.arrayBuffer())]);
    mkdirSync(DOWNLOADS, { recursive: true });
    writeFileSync(file, data);
  }
  return read(file);
}

async function insertCartridge(m: Ti99Machine, file: Ti99File): Promise<void> {
  const { media } = m.services;
  const files = await Promise.all(file.dumps.map(async d => ({ name: d.name, data: await image(d) })));
  const r = files.length > 1 ? await media.mountArchive!(files, files[0].name) : await media.mount(files[0].data, files[0].name);
  if (!r?.ok) throw new Error(r?.message ?? 'More than one cartridge in the title');
  console.log(r.message);
}

/** A console with this in it, and for a disk the cartridge named, or Extended BASIC. */
async function machineWith(file: Ti99File, cartridge: string, disk: string): Promise<Ti99Machine> {
  const m = (await ti99Entry.load())('ti99-4a', null, 'us') as Ti99Machine;
  const firmware = new Uint8Array(0x8000);
  firmware.set(read(resolve(ROMS, 'libre99-console-rom.bin')));
  firmware.set(read(resolve(ROMS, 'libre99-console-grom.bin')), 0x2000);
  m.loadROM(firmware);
  const view: SettingsView = { get: (key: string, fallback: unknown) => key === 'ti99-disk' ? true : fallback } as SettingsView;
  for (const rom of m.prepare(view)) {
    rom.apply(read(resolve(ROMS, rom.source.replace('ti99/', ''))));
  }
  m.applySettings(view);
  m.reset();
  const inDrive = file.media === 'disk' ? file : titles.get(disk)?.files.find(f => f.media === 'disk');
  if (disk && !inDrive) throw new Error(`No disk "${disk}"`);
  if (file.media === 'disk') {
    const other = titles.get(cartridge)?.files.find(f => f.media === 'cartridge');
    if (cartridge && !other) throw new Error(`No cartridge "${cartridge}"`);
    if (other) await insertCartridge(m, other);
    else m.insertCartridge(unpackTiCartridge(await extendedBasic())!, '');
  } else await insertCartridge(m, file);
  if (inDrive) {
    const r = await m.services.media.mount(await image(inDrive.dumps[0]), inDrive.dumps[0].name, 'a');
    if (!r.ok) throw new Error(r.message);
    console.log(r.message);
  }
  m.reset();
  return m;
}

const NAMED: Readonly<Record<string, string>> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };

/** Press or release a key as the steps name it. */
function setKey(m: Ti99Machine, name: string, down: boolean): void {
  const { input } = m.services;
  const code = NAMED[name];
  if (code) {
    const e = { code, key: code, shift: false, ctrl: false, alt: false };
    if (down) input.keyDown(e); else input.keyUp(e);
    return;
  }
  const char = name === 'enter' ? '\n' : name === 'space' ? ' ' : name;
  if (char.length !== 1) throw new Error(`No key called "${name}"`);
  if (down) { if (!input.charDown!(char)) throw new Error(`The TI has no "${char}"`); }
  else input.charUp!(char);
}

/** 3 by 5 digits for the sheet's labels, a row of three bits at a time. */
const DIGITS = ['75557', '26227', '71747', '71717', '55711', '74717', '74757', '71111', '75757', '75717'];

function sheet(shots: readonly Uint8Array[]): Uint8Array {
  const across = Math.min(3, shots.length), rows = Math.ceil(shots.length / across), gap = 8, top = 24;
  const width = across * (W + gap) + gap, height = rows * (H + top) + gap;
  const out = new Uint8Array(width * height * 4).fill(255);
  const dot = (x: number, y: number): void => { out.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3); };
  shots.forEach((shot, i) => {
    const left = gap + (i % across) * (W + gap), y0 = Math.floor(i / across) * (H + top) + top;
    for (let y = 0; y < H; y++) out.set(shot.subarray(y * W * 4, (y + 1) * W * 4), ((y0 + y) * width + left) * 4);
    [...String(i + 1)].forEach((digit, d) => {
      for (let y = 0; y < 15; y++) for (let x = 0; x < 9; x++) {
        if (Number(DIGITS[Number(digit)][Math.floor(y / 3)]) & (4 >> Math.floor(x / 3))) dot(left + d * 12 + x, y0 - 19 + y);
      }
    });
  });
  return encodePNG(out, width, height);
}

async function run(id: string, steps: string, fileIndex: number, work = resolve(OUT, 'work', id)): Promise<{ shots: Uint8Array[]; texts: string[] }> {
  const title = titles.get(id);
  if (!title) throw new Error(`No title "${id}"`);
  const file = title.files[fileIndex];
  console.log(`${title.title}, ${title.year ?? '?'}, ${title.publisher ?? '?'}: ${title.genre}, ${file.media}${file.label ? ` (${file.label})` : ''}${file.note ? `. Known: ${file.note}` : ''}`);
  const list = steps.split(/\s+/).filter(Boolean);
  const take = (name: string): string => list[0]?.startsWith(name) ? list.shift()!.slice(name.length) : '';
  const cartridge = take('cart:'), disk = take('disk:');
  const m = await machineWith(file, cartridge, disk);
  const shots: Uint8Array[] = [], texts: string[] = [], lines: string[] = [];
  let frame = 0;
  const wait = (frames: number): void => { for (let i = 0; i < frames; i++, frame++) m.tick(); };
  const shoot = (): void => {
    shots.push(m.pixels.slice());
    const text = m.ocrScreenForMcp().split('\n').map(l => l.trim()).filter(l => /[A-Za-z0-9]{2}/.test(l)).join(' / ');
    texts.push(text);
    lines.push(`${shots.length} (${(frame / 60).toFixed(0)}s) ${text.slice(0, 220)}`);
  };
  const press = (name: string, frames = 8): void => { setKey(m, name, true); wait(frames); setKey(m, name, false); wait(8); };

  const menu = /^menu:(\d)$/.exec(list[0] ?? '');
  if (list[0] === 'nomenu') list.shift();
  else {
    if (menu) list.shift();
    m.autostart.start(menu?.[1] ?? '2');
    for (let i = 0; i < 2400 && m.autostart.active; i++) wait(1);
    wait(30); // it may not be reading its keys yet
  }
  for (const step of list) {
    const [verb, ...args] = step.split(':');
    const [a = '', b = ''] = verb === 'key' || verb === 'type' ? [step.slice(verb.length + 1)] : args;
    if (verb === 'wait') wait(Number(a) || 60);
    else if (verb === 'shot') shoot();
    else if (verb === 'film') for (let i = 0; i < Math.min(Number(a) || 6, 24); i++) { wait(Number(b) || 60); shoot(); }
    else if (verb === 'key') press(a);
    else if (verb === 'hold') press(a, Number(b) || 30);
    else if (verb === 'type') for (const char of a.replace(/_/g, ' ')) press(char);
    else if (verb === 'fctn') {
      const alt = { code: 'AltLeft', key: 'Alt', shift: false, ctrl: false, alt: true };
      const e = { ...alt, code: /\d/.test(a) ? `Digit${a}` : `Key${a.toUpperCase()}`, key: a };
      m.services.input.keyDown(alt); m.services.input.keyDown(e); wait(8);
      m.services.input.keyUp(e); m.services.input.keyUp({ ...alt, alt: false }); wait(8);
    } else if (verb === 'joy') {
      const set = (down: boolean): void => { for (const d of a.split('+')) m.services.input.joystick!.press(d, down, '', 0); };
      set(true); wait(Number(b) || 30); set(false); wait(4);
    } else throw new Error(`No step called "${step}"`);
  }
  if (shots.length === 0) shoot();
  mkdirSync(work, { recursive: true });
  for (const old of readdirSync(work)) if (/^\d+\.png$|^sheet\.png$/.test(old)) rmSync(resolve(work, old));
  shots.forEach((shot, i) => writeFileSync(resolve(work, `${i + 1}.png`), encodePNG(shot, W, H)));
  writeFileSync(resolve(work, 'sheet.png'), sheet(shots));
  writeFileSync(resolve(work, 'steps.txt'), `${fileIndex}\n${steps}`);
  console.log(lines.join('\n'));
  console.log(`Sheet: ${resolve(work, 'sheet.png')}`);
  return { shots, texts };
}

const KINDS = ['loading', 'running'] as const;
interface Shot { steps: string; file: number; shot: number }
interface Result { title: string; loading?: Shot; running?: Shot; note?: string }
const saved: Record<string, Result> = existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, 'utf8')) as Record<string, Result> : {};
const resultOf = (id: string): Result | null =>
  existsSync(resolve(DONE, `${id}.json`)) ? JSON.parse(readFileSync(resolve(DONE, `${id}.json`), 'utf8')) as Result : saved[id] ?? null;

/** Keep pictures of the last run, beside any of the other kind kept before. */
function record(id: string, args: readonly string[], skip: boolean): void {
  const title = titles.get(id);
  if (!title) throw new Error(`No title "${id}"`);
  const work = resolve(OUT, 'work', id);
  const before = skip ? null : resultOf(id);
  const result: Result = { title: title.title, ...(before?.loading && { loading: before.loading }), ...(before?.running && { running: before.running }) };
  if (skip) for (const kind of KINDS) rmSync(resolve(OUT, kind, `${id}.png`), { force: true });
  for (const arg of args) {
    const name = arg.slice(0, arg.indexOf('=')), value = arg.slice(name.length + 1);
    if (name === 'note') result.note = value;
    else if ((name === 'loading' || name === 'running') && !skip) {
      const shot = resolve(work, `${value}.png`);
      if (!existsSync(shot)) throw new Error(`${id} has no picture ${value} from its last run`);
      mkdirSync(resolve(OUT, name), { recursive: true });
      copyFileSync(shot, resolve(OUT, name, `${id}.png`));
      const [file, steps] = readFileSync(resolve(work, 'steps.txt'), 'utf8').split('\n');
      result[name] = { steps, file: Number(file), shot: Number(value) };
    } else throw new Error(`Not understood: ${arg}`);
  }
  const kept = KINDS.filter(kind => result[kind]);
  if (kept.length < 2 && !result.note) throw new Error('Give a note saying why a picture is missing');
  mkdirSync(DONE, { recursive: true });
  writeFileSync(resolve(DONE, `${id}.json`), JSON.stringify(result, null, 1));
  console.log(`${id}: ${kept.join(' and ') || 'skipped'}${result.note ? `. ${result.note}` : ''}. ${readdirSync(DONE).length} of ${titles.size} done`);
}

/** Take a title's pictures again, and say when one has changed. */
async function retake(id: string): Promise<void> {
  const result = resultOf(id);
  const work = resolve(OUT, 'retake', id);
  for (const kind of KINDS) {
    const old = result?.[kind];
    if (!old) continue;
    await run(id, old.steps, old.file, work);
    const [from, to] = [resolve(work, `${old.shot}.png`), resolve(OUT, kind, `${id}.png`)];
    const same = existsSync(to) && Buffer.compare(readFileSync(from), readFileSync(to)) === 0;
    copyFileSync(from, to);
    console.log(`${same ? 'SAME' : 'CHANGED'} ${kind} ${id}`);
  }
}

function save(): void {
  const all: Record<string, Result> = {};
  for (const id of [...titles.keys()].sort()) {
    const result = resultOf(id);
    if (result) all[id] = result;
  }
  mkdirSync(resolve(RECORD, '..'), { recursive: true });
  writeFileSync(RECORD, `${JSON.stringify(all, null, 1)}\n`);
  let count = 0;
  for (const kind of KINDS) {
    const folder = resolve(OUT, 'webp', kind);
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    for (const id of Object.keys(all).filter(key => all[key][kind])) {
      const png = resolve(OUT, kind, `${id}.png`);
      if (!existsSync(png)) throw new Error(`${png} is missing: run "retake ${id}"`);
      execFileSync('cwebp', ['-quiet', '-lossless', '-z', '9', png, '-o', resolve(folder, `${id}.webp`)]);
      count++;
    }
  }
  console.log(`${Object.keys(all).length} titles, ${count} pictures`);
}

/** The BASIC programs on a disk, as its catalogue lists them. */
function programsOn(disk: Uint8Array): string[] {
  const word = (at: number): number => disk[at] << 8 | disk[at + 1];
  const out: string[] = [];
  if (String.fromCharCode(...disk.subarray(13, 16)) !== 'DSK') return out;
  for (let at = 256; at < 512 && word(at); at += 2) {
    const entry = disk.subarray(word(at) * 256, word(at) * 256 + 256);
    // PROGRAM files only: bit 0 of the flags. A BASIC program and a memory
    // image look alike here, so the caller finds out which by running it.
    if (entry.length === 256 && entry[12] & 1) out.push(String.fromCharCode(...entry.subarray(0, 10)).trim());
  }
  return out;
}

/** Nothing to see: an error, BASIC waiting, the console, one plain colour, or the
 *  menus of the Editor/Assembler when it is only there to run a disk. */
function useless(shot: Uint8Array, text: string, borrowed: boolean): boolean {
  if (/^PRESS ENTER TO CONTINUE$|\* (EDITOR|RUN PROGRAM FILE|LOAD AND RUN|ASSEMBLER) \*|\* EDITOR\/ASSEMBLER/.test(text) && borrowed) return true;
  if (/ERROR|WARNING|\* READY \*|UNRECOGNIZED|LIBRE 99|READY-PRESS|HOME COMPUTER.*SYSTEM INFORMATION|PYTHON|MISMATCH|BAD (VALUE|SUBSCRIPT|LINE|ARGUMENT)|NOT FOUND|MEMORY FULL/i.test(text)) return true;
  const words = new Uint32Array(shot.buffer, shot.byteOffset, W * H);
  let other = 0;
  for (let y = 24; y < H - 24; y++) for (let x = 32; x < W - 32; x++) if (words[y * W + x] !== words[24 * W + 32]) other++;
  return other < 250;
}

function difference(a: Uint8Array, b: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++;
  return n;
}

const GO = 'film:8:240 key:1 key:enter film:7:240 key:1 key:enter film:7:240';

/** Take a title's pictures by pressing 1 and ENTER, and keep any worth showing. */
async function auto(id: string): Promise<void> {
  const title = titles.get(id)!;
  const file = title.files[0];
  const tries = [GO];
  if (/^ti99-plato-courseware/.test(id)) tries[0] = 'cart:ti99-plato-interpreter film:5:240 key:enter film:5:240 key:1 film:5:240 key:enter film:5:240 key:enter film:5:240';
  else if (file.media === 'disk') {
    const programs = programsOn(await image(file.dumps[0]));
    if (!programs.includes('LOAD')) tries.splice(0, 1, ...programs.slice(0, 5).map(name => `wait:300 type:RUN key:space type:"DSK1.${name}" key:enter ${GO}`),
      // A machine-code program instead: option 5 of the Editor/Assembler.
      ...programs.filter(name => !name.includes('_')).slice(0, 3).map(name => `cart:ti99-editor-assembler key:5 wait:60 type:DSK1.${name} key:enter ${GO}`));
  }
  for (const steps of tries) {
    const { shots, texts } = await run(id, steps, 0);
    const good = shots.map((shot, i) => ({ shot, i })).filter(({ shot, i }) => !useless(shot, texts[i], steps.startsWith('cart:')));
    if (good.length === 0) continue;
    // The first that stays put is the title; the one least like it is the program.
    const first = good.find(({ shot, i }) => shots[i + 1] && difference(shot, shots[i + 1]) < 400) ?? good[0];
    const far = good.filter(({ i }) => i > first.i).map(g => ({ ...g, by: difference(g.shot, first.shot) })).filter(g => g.by > 800);
    const best = far.sort((a, b) => b.by - a.by)[0];
    record(id, [`loading=${first.i + 1}`, ...(best ? [`running=${best.i + 1}`] : ['note=Only one screen seen'])], false);
    return;
  }
  record(id, [`note=${tries.length ? 'Nothing to see' : 'No program on the disk'}`], true);
}

const [command, id = '', ...rest] = process.argv.slice(2);
const fileFlag = rest.indexOf('--file');
if (command === 'run') await run(id, rest[0] ?? '', fileFlag < 0 ? 0 : Number(rest[fileFlag + 1]) - 1);
else if (command === 'pick' || command === 'skip') record(id, rest, command === 'skip');
else if (command === 'retake') { for (const key of id ? [id] : titles.keys()) await retake(key); }
else if (command === 'list' || command === 'todo') {
  for (const [key, t] of titles) if (command === 'todo' ? !resultOf(key) : key.includes(id)) {
    console.log(`${key}\t${t.title}\t${t.genre}\t${t.files[0].media}${t.files[0].label ? ` (${t.files[0].label})` : ''}${t.files[0].tested ? '' : '\tuntested'}${t.files[0].note ? `\t${t.files[0].note}` : ''}`);
  }
} else if (command === 'auto') {
  const [part, of] = id.split('/').map(Number);
  for (const [i, key] of [...titles.keys()].entries()) if (i % of === part && !resultOf(key)) {
    await auto(key).catch((error: unknown) => console.log(`FAILED ${key}: ${String(error)}`));
  }
} else if (command === 'save') save();
else console.log('list, todo, run, pick, skip, retake, auto or save');
