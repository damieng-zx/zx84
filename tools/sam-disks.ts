/**
 * Offline SAM disk survey. Pass a disk, ZIP or directory. Each trial boots
 * a fresh guest and discards all writes. stdout is one JSON record per disk.
 */
import { mkdirSync, readFileSync, readdirSync, lstatSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { SamCoupeMachine } from '../src/machines/sam-coupe/sam-coupe.ts';
import { encodePNG } from '../mcp/png.ts';
import { samDiskFormat } from '../src/media/floppy/sam-disk.ts';
import { unzip } from '../src/media/zip.ts';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    screens: { type: 'string' },
    limit: { type: 'string', default: '10' },
    frames: { type: 'string', default: '250' },
    '256': { type: 'boolean' },
    'one-meg': { type: 'boolean' },
    'single-drive': { type: 'boolean' },
  },
});
const limit = Number(values.limit);
const frames = Number(values.frames);
if (positionals.length !== 1 || !Number.isSafeInteger(limit) || limit < 1 ||
    !Number.isSafeInteger(frames) || frames < 1) {
  throw new Error('Usage: pnpm exec tsx tools/sam-disks.ts <file-or-directory> [--limit 10] [--frames 250] [--256] [--one-meg] [--single-drive] [--screens directory]');
}
const rom = readFileSync(process.env.SAM_ROM ?? join(import.meta.dirname, '../mcp/.cache/mgt/sam30-plc.rom'));
const driveCount = values['single-drive'] ? 1 : 2;
const oneMeg = !!values['one-meg'];
const model = values['256'] ? 'sam-coupe-256' : 'sam-coupe-512';
if (values.screens) mkdirSync(values.screens, { recursive: true });
const disks = ['.dsk', '.mgt', '.sad', '.sdf', '.td0'];

function skip(name: string) {
  return name.split(/[\\/]/).some(part =>
    part.startsWith('.') || /^(emulators?|__MACOSX)$/i.test(part) || /simcoupe/i.test(part));
}

function* files(path: string): Generator<string> {
  if (skip(basename(path))) return;
  const info = lstatSync(path);
  if (info.isSymbolicLink()) return;
  if (info.isDirectory()) {
    for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isFile() || entry.isDirectory()) yield* files(join(path, entry.name));
    }
  } else if ([...disks, '.zip'].includes(extname(path).toLowerCase())) yield path;
}

async function boot(data: Uint8Array, name: string) {
  const m = new SamCoupeMachine(model);
  try {
    m.setDriveCount(driveCount);
    m.memory.setExpansion(oneMeg);
    m.loadROM(rom);
    m.reset();
    const mount = await m.services.media.mount(data, name);
    if (!mount.ok) return { error: mount.message };
    const disk = m.drives[0].image!;
    const track = disk.tracks[0]?.[0];
    const format = samDiskFormat(disk);
    const geometry = { cylinders: disk.numTracks, heads: disk.numSides, firstTrackSectors: track?.sectors.length };
    m.runUntil(220);
    function key(key: string) {
      m.keyboard.charDown(key);
      m.runUntil(4);
      m.keyboard.charUp(key);
    }
    key(' ');
    m.runUntil(20);
    m.breakpoints.add(0x8009);
    key('F9');
    if (m.cpu.pc !== 0x8009) m.runUntil(400);
    const handoff = m.cpu.pc === 0x8009;
    m.breakpoints.clear();
    if (handoff) m.runUntil(frames);
    const screen = values.screens && join(values.screens, String(count + 1).padStart(4, '0') + '.png');
    if (screen) writeFileSync(screen, encodePNG(m.pixels, 624, 288), { flag: 'wx' });
    return {
      handoff, format, geometry, screen, frame: m.frameNumber, mode: m.asic.mode, pc: m.cpu.pc.toString(16),
      text: m.services.debug.ocr().trim().slice(0, 512),
      lines: m.services.inspect!.basicListing!().length,
      variables: m.services.inspect!.basicVars!().map(v => v.name).slice(0, 32),
    };
  } finally {
    m.destroy();
  }
}

let count = 0;
for (const path of files(resolve(positionals[0]))) {
  try {
    const data = readFileSync(path);
    const entries = extname(path).toLowerCase() === '.zip'
      ? await unzip(data, disks) : [{ name: basename(path), data }];
    for (const entry of entries) {
      if (skip(entry.name)) continue;
      try {
        console.log(JSON.stringify({ path, name: entry.name, model, oneMeg, driveCount, ...await boot(entry.data, entry.name) }));
      } catch (e) {
        console.log(JSON.stringify({ path, name: entry.name, error: String(e) }));
      }
      if (++count >= limit) break;
    }
  } catch (e) {
    console.log(JSON.stringify({ path, error: String(e) }));
  }
  if (count >= limit) break;
}
if (!count) throw new Error('No SAM disk images found');
