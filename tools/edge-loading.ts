/**
 * Loads real Spectrum tapes twice, with edge loading off and then on, and
 * compares the whole machine as they go. Any difference is a fault: edge loading
 * must change nothing but the time taken.
 *
 *   pnpm exec tsx tools/edge-loading.ts [options] <tape or folder>...
 *
 *   --model <id>     zx48k (default) or zx128k
 *   --no-rom-trap    load ROM blocks edge by edge too ("Fast ROM loading" off)
 *   --every <n>      compare every n frames (default 25)
 *   --frames <n>     give up on a tape after n frames (default 25000)
 *   --list <file>    take the tapes named in a file, one a line, too
 *   --part <i>/<n>   take every nth tape, from the ith: run the parts side by side
 *
 * Takes .tap, .tzx and .csw, or a .zip with one in it. The tapes are only read. It loads each as the app
 * does, turbo coming on and off by itself, and presses Play when a loader leaves
 * the deck stopped. ROMs come from the MCP server's cache.
 */

import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseArgs } from 'node:util';
import { activeSpectrum } from '../mcp/concrete.ts';
import { mountAndArm } from '../mcp/spectrum-loader.ts';
import { initMachine } from '../mcp/state.ts';
import { unzip } from '../src/media/zip.ts';
import { parseCSW } from '../src/media/tape/csw.ts';
import type { Spectrum, SpectrumModel } from '../src/machines/spectrum/spectrum.ts';

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  allowNegative: true,
  options: {
    model: { type: 'string', default: 'zx48k' },
    'rom-trap': { type: 'boolean', default: true },
    every: { type: 'string', default: '25' },
    frames: { type: 'string', default: '25000' },
    list: { type: 'string' },
    part: { type: 'string', default: '0/1' },
  },
});
const model = opt.model as SpectrumModel;
const boot = model === 'zx48k' ? 'rom48k' : 'menu';
const every = Number(opt.every), maxFrames = Number(opt.frames);
const [part, parts] = opt.part.split('/').map(Number);

/** Frames with the deck stopped part-way before Play is pressed, and how often. */
const STUCK_FRAMES = 600, MAX_PLAYS = 3;
/** Frames run after the tape has ended, for what was loaded to start. */
const AFTER_FRAMES = 150;

/** What the frame driver in BaseMachine calls. */
interface Driven {
  inTurbo(): boolean;
  runTurboBurst(ms: number): void;
  exitTurbo(): void;
  stepFrame(): void;
  _skipRender: boolean;
}

function tapesIn(where: string): string[] {
  if (!fs.statSync(where).isDirectory()) return [where];
  return fs.readdirSync(where, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(tap|tzx|csw|zip)$/i.test(f)).sort().map((f) => path.join(where, f));
}

/** Every plain value an object holds. */
function plain(o: object, skip: readonly string[] = []): string {
  return Object.entries(o)
    .filter(([k, v]) => typeof v !== 'object' && typeof v !== 'function' && !skip.includes(k))
    .map(([k, v]) => `${k}=${v}`).join();
}

function stateOf(s: Spectrum): string {
  const h = createHash('md5').update(s.memory.flat);
  // `_prevQ` is dead between instructions: the next one sets it before use.
  return h.update([
    plain(s.cpu, ['_prevQ']), plain(s.tape), plain(s.loaderDetector), plain(s.activity), plain(s.ula),
  ].join('|')).digest('hex');
}

async function load(file: string, edge: boolean) {
  await initMachine(model);
  const s = activeSpectrum()!;
  const drive = s as unknown as Driven;
  s.tapeTurbo = true;
  s.tapeFastRom = opt['rom-trap'];
  let data = new Uint8Array(fs.readFileSync(file)), name = path.basename(file);
  if (/\.zip$/i.test(file)) {
    const [inside] = await unzip(data, ['.tzx', '.tap', '.csw']);
    if (inside === undefined) throw new Error('no tape in the zip');
    data = new Uint8Array(inside.data);
    name = inside.name;
  }
  if (/\.csw$/i.test(name)) {
    s.tape.blocks = await parseCSW(data);
    s.tape.position = 0;
    s.tape.paused = true;
    s.tape.startPlayback();
    s.reset();
    s.armBootTrap(boot);
  } else mountAndArm(s, data, name, boot);
  s.edgeLoader.enabled = edge;
  s.ula.renderFrame = () => { };                                // one a frame here, one a burst in the app
  const states: string[] = [];
  let ms = 0, stuck = 0, plays = 0, after = 0, frames = 0, tapeFrames = 0;
  while (frames < maxFrames && after < AFTER_FRAMES) {
    const moving = s.tape.playing && !s.tape.paused;
    const from = performance.now();
    if (drive.inTurbo()) drive.runTurboBurst(0);
    else {
      drive.exitTurbo();
      drive._skipRender = true;
      drive.stepFrame();
    }
    if (moving) { ms += performance.now() - from; tapeFrames++; }
    frames++;
    if (s.tape.finished) after++;
    else if (moving) stuck = 0;
    else if (++stuck === STUCK_FRAMES) {
      if (plays++ === MAX_PLAYS) break;
      s.services.tape!.resume();
      if (!s.tape.playing) s.services.tape!.play();
      stuck = 0;
    }
    if (frames % every === 0) states.push(stateOf(s));
  }
  states.push(stateOf(s));
  const { skips, skippedT } = s.edgeLoader;
  return {
    states, ms, frames, tapeT: tapeFrames * s.tStatesPerFrame, skips, skippedT,
    place: `${s.tape.position}/${s.tape.blocks.length}`,
  };
}

const listed = opt.list ? fs.readFileSync(opt.list, 'utf8').split(/\r?\n/).filter(Boolean) : [];
const files = [...positionals, ...listed].flatMap(tapesIn).filter((_, i) => i % parts === part);
let different = 0, before = 0, now = 0;
for (const file of files) {
  const name = path.basename(path.dirname(file)) + '/' + path.basename(file);
  try {
    const off = await load(file, false), on = await load(file, true);
    const wrong = off.states.findIndex((v, i) => v !== on.states[i]);
    const same = wrong < 0 && off.states.length === on.states.length;
    if (!same) different++;
    before += off.ms; now += on.ms;
    console.log([
      same ? `same ${off.states.length}` : `DIFFERENT by frame ${(wrong < 0 ? off.states.length : wrong + 1) * every}`,
      `x${(off.ms / on.ms).toFixed(2)}`, `${(off.ms / 1000).toFixed(1)}s>${(on.ms / 1000).toFixed(1)}s`,
      `skipped ${(100 * on.skippedT / off.tapeT).toFixed(0)}%`, off.place, name,
    ].join('\t'));
  } catch (e) {
    console.log(`error\t${name}: ${(e as Error).message}`);
  }
}
console.log(`${files.length} tapes, ${different} different, ${(before / 1000).toFixed(1)}s > ${(now / 1000).toFixed(1)}s (x${(before / now).toFixed(2)})`);
process.exit(different > 0 ? 1 : 0);
