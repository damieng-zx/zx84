/** Opt-in library benchmark. See README.md for capture and comparison. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileUrls, loadCatalog, planLoad } from '../../mcp/catalog.ts';
import { CACHE_DIR, fetchROM } from '../../mcp/rom-fetch.ts';
import { mountAndArm } from '../../mcp/spectrum-loader.ts';
import { resolveGame } from '@/library/catalog.ts';
import { crc32Hex, downloadLibraryFile } from '@/library/library-source.ts';
import { StateWriter } from '@/machines/shared/state-io.ts';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';

const { values } = parseArgs({ options: {
  capture: { type: 'string' }, compare: { type: 'string' }, save: { type: 'string' },
} });
if (values.capture && values.compare) throw Error('Choose --capture or --compare');
type KeyPress = [code: string, start: number, duration: number];
interface Workload {
  id: number; name: string; file: string; size: number; crc32: string;
  keys: KeyPress[];
  game?: { start: number; first: string; last: string };
}

const workloads: Workload[] = [
  { id: 27405, name: 'BIFROST*', file: 'BIFROST_L.tzx', size: 10516, crc32: '442f9302', keys: [['Space', 400, 5], ['Space', 700, 5]] },
  { id: 30003, name: 'BIFROST*2', file: 'BIFROST2.tap', size: 18705, crc32: '513719e9', keys: [['Space', 400, 5]] },
  { id: 30001, name: 'NIRVANA', file: 'nirvana.tap', size: 12601, crc32: 'a07d81e5', keys: [] },
  { id: 30002, name: 'NIRVANA+', file: 'nirvana+.tap', size: 13346, crc32: 'd4a788d9', keys: [] },
  {
    id: 5212, name: 'Tetris', file: 'Tetris48.tap', size: 35750, crc32: 'b0c07624',
    game: { start: 1200, first: 'e5babee7', last: '64810e8b' },
    // Start level 0, then steer falling pieces to both sides of the well.
    keys: [
      ['Space', 400, 10], ['Digit0', 670, 5], ['Enter', 690, 5],
      ['KeyP', 850, 40], ['KeyO', 1110, 40], ['KeyP', 1400, 40],
      ['KeyO', 1610, 40], ['KeyP', 2010, 40], ['KeyO', 2300, 40],
    ],
  },
  {
    id: 2351, name: 'Horace Goes Skiing', file: 'HoraceGoesSkiing.tzx', size: 16049, crc32: '943c839a',
    game: { start: 2000, first: '961ba668', last: '6539e9e4' },
    // Leave attract mode and cross the road to the ski shop.
    keys: [['KeyP', 1300, 10], ['KeyP', 1520, 10], ['KeyZ', 1750, 50], ['KeyX', 1850, 20]],
  },
];
const catalog = await loadCatalog();
const cache = join(CACHE_DIR, 'beam');
mkdirSync(cache, { recursive: true });

async function prepare(workload: Workload) {
  const entry = catalog.games.find(g => g.i === workload.id);
  const plan = entry && planLoad(resolveGame(entry, catalog), 'zx48k');
  if (!plan || plan.kind !== 'tape' || (plan.boot !== 'menu' && plan.boot !== 'rom48k')) {
    throw Error('No playable tape for ' + workload.name);
  }
  const { target, boot } = plan;
  const rom = await fetchROM(target);
  const path = join(cache, workload.file);
  const tape = existsSync(path) ? readFileSync(path)
    : await downloadLibraryFile({ ...workload, links: fileUrls(plan.link) }, {}, ['.tap', '.tzx']);
  if (tape.length !== workload.size || crc32Hex(tape) !== workload.crc32) throw Error('Wrong tape for ' + workload.name);
  if (!existsSync(path)) writeFileSync(path, tape);
  return () => {
    const m = new Spectrum(target, null);
    m.loadROM(rom);
    mountAndArm(m, tape, workload.file, boot);
    if (m.scanlineAccuracy !== 'high' || !m.cpu.accurateTiming) throw Error('Expected high accuracy and contention');
    return m;
  };
}

// An ordinary attribute covers 8x8 pixels with just two colours. Require
// a third colour inside a cell as well as sustained writes to the attributes.
function multicolour(m: Spectrum): boolean {
  if (m.tapeTurboActive || m.activity.attrWrites <= 768 || m.tape.position < m.tape.blocks.length) return false;
  const { borderLeft, borderTop, screenWidth: width } = m.ula;
  const pixels = new Uint32Array(m.pixels.buffer, m.pixels.byteOffset, m.pixels.length / 4);
  for (let y = 0; y < 192; y += 8) {
    for (let x = 0; x < 256; x += 8) {
      const start = (y + borderTop) * width + x + borderLeft;
      const first = pixels[start];
      let second = first;
      for (let line = 0; line < 8; line++) {
        for (let col = 0; col < 8; col++) {
          const pixel = pixels[start + line * width + col];
          if (pixel === first || pixel === second) continue;
          if (second !== first) return true;
          second = pixel;
        }
      }
    }
  }
  return false;
}

function run(m: Spectrum, count: number): void {
  const end = m.frameNumber + count;
  m.runUntil(count);
  if (m.frameNumber !== end || m.stopReason) throw Error('Stopped early at frame ' + m.frameNumber);
}

// Split batches only where a key changes. Apply input before any beam stop.
function applyKeys(m: Spectrum, workload: Workload, end: number): number {
  const frame = m.frameNumber;
  for (const [code, start, duration] of workload.keys) {
    const release = start + duration;
    if (start === frame || release === frame) {
      m.keyboard.handleKeyEvent(code, start === frame);
    }
    if (start > frame) end = Math.min(end, start);
    if (release > frame) end = Math.min(end, release);
  }
  return end;
}

function advance(m: Spectrum, workload: Workload, end: number): void {
  while (m.frameNumber < end) run(m, applyKeys(m, workload, end) - m.frameNumber);
}

// Guard both ends of the gameplay window against menus, attract mode and game over.
function checkGame(m: Spectrum, workload: Workload, point: 'first' | 'last'): void {
  if (workload.game && (m.tapeTurboActive || crc32Hex(m.pixels) !== workload.game[point])) {
    throw Error(workload.name + ' missed the ' + point + ' gameplay frame at ' + m.frameNumber);
  }
}

const batch = 150;
const warmups = 3;
const rounds = 9;
const gameFrames = (warmups + rounds) * batch;

function verify(m: Spectrum, workload: Workload, directory: string) {
  const first = workload.game?.start ?? 0;
  advance(m, workload, first);
  checkGame(m, workload, 'first');
  const frames = workload.game ? gameFrames : 1600;
  let stops = 0, active = 0, pixels = 0;
  const timing = m.contention.timing;
  // Group pictures to bound memory without creating thousands of files.
  for (let start = 0; start < frames; start += 32) {
    const file = join(directory, workload.id + '-' + start + '.gz');
    const reference = values.compare ? gunzipSync(readFileSync(file)) : null;
    const records: Buffer[] = [];
    let offset = 0;
    function record(label: string, bytes: Uint8Array) {
      if (reference) {
        const expected = reference.subarray(offset, offset + bytes.length);
        if (!expected.equals(bytes)) {
          const at = bytes.findIndex((b, i) => b !== expected[i]);
          throw Error(`${workload.name} ${label} differs at byte ${at}`);
        }
        offset += bytes.length;
      } else records.push(Buffer.from(bytes));
    }
    function check(label: string) {
      const w = new StateWriter();
      m.cpu.saveState(w);
      w.f64(m.cpu.fetches);
      w.u32(m.activity.attrWrites);
      record(label + ' CPU/timing', w.finish());
      record(label + ' RGBA', m.pixels);
    }
    for (let i = start; i < Math.min(start + 32, frames); i++) {
      applyKeys(m, workload, first + i + 1);
      if (i > 230 && i % 29 === 0) {
        const t = timing.displayOrigin + (i * 23 % 190) * timing.tStatesPerLine + i * 7 % 125;
        m.beamTarget = { frame: first + i, t };
        m.runUntil(1);
        if (m.stopReason?.kind !== 'beam' || m.frameNumber !== first + i) throw Error('Missed beam stop ' + i);
        check('stop ' + i);
        stops++;
      }
      run(m, 1);
      check('frame ' + i);
      pixels += m.pixels.length / 4;
      if (!workload.game && multicolour(m)) active++;
    }
    if (reference) {
      if (offset !== reference.length) throw Error('Unexpected reference length for ' + file);
    } else writeFileSync(file, gzipSync(Buffer.concat(records), { level: 1 }), { flag: 'wx' });
  }
  checkGame(m, workload, 'last');
  if (!workload.game && active < 1400) throw Error(workload.name + ' did not sustain multicolour output');
  console.log(workload.name, values.compare ? 'matched' : 'captured', {
    frames, stops, pixels, ...(!workload.game && { multicolour: active }),
  });
}

const jobs = await Promise.all(workloads.map(async workload => ({ workload, boot: await prepare(workload) })));
const directory = values.capture ?? values.compare;
if (directory) {
  if (values.capture) mkdirSync(directory, { recursive: true });
  for (const { workload, boot } of jobs) {
    const m = boot();
    try { verify(m, workload, directory); } finally { m.destroy(); }
  }
}

// Fresh boots for timing. No stops, comparisons, downloads or file I/O in the timed loop.
const samples: Record<string, number[]> = {};
const machines = jobs.map(({ boot }) => boot());
try {
  machines.forEach((m, i) => {
    const { workload } = jobs[i];
    advance(m, workload, workload.game?.start ?? 1200);
    checkGame(m, workload, 'first');
    samples[workload.name] = [];
  });
  for (let round = -warmups; round < rounds; round++) {
    machines.forEach((m, i) => {
      const workload = jobs[i].workload;
      const { name } = workload;
      const start = process.hrtime.bigint();
      advance(m, workload, m.frameNumber + batch);
      const us = Number(process.hrtime.bigint() - start) / (batch * 1000);
      if (round === rounds - 1) checkGame(m, workload, 'last');
      if (!workload.game && !multicolour(m)) throw Error(name + ' left the multicolour scene');
      if (round >= 0) samples[name].push(+us.toFixed(3));
    });
  }
} finally {
  for (const m of machines) m.destroy();
}

function median(times: number[]): number {
  return [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)];
}
const before = values.compare && JSON.parse(readFileSync(join(values.compare, 'times.json'), 'utf8'));
for (const [name, times] of Object.entries(samples)) {
  const us = median(times);
  const change = before ? (100 * (us / median(before[name]) - 1)).toFixed(1) + '%' : '';
  console.log(name.padEnd(18), us.toFixed(2), 'us/frame', change);
}
const output = values.capture ? join(values.capture, 'times.json') : values.save;
if (output) writeFileSync(output, JSON.stringify(samples, null, 2) + '\n', { flag: 'wx' });
