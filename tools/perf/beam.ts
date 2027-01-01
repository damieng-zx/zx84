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
const demos = [
  { id: 27405, name: 'BIFROST*', file: 'BIFROST_L.tzx', size: 10516, crc32: '442f9302', space: [400, 700] },
  { id: 30003, name: 'BIFROST*2', file: 'BIFROST2.tap', size: 18705, crc32: '513719e9', space: [400] },
  { id: 30001, name: 'NIRVANA', file: 'nirvana.tap', size: 12601, crc32: 'a07d81e5', space: [] },
  { id: 30002, name: 'NIRVANA+', file: 'nirvana+.tap', size: 13346, crc32: 'd4a788d9', space: [] },
];
type Demo = typeof demos[number];
const catalog = await loadCatalog();
const cache = join(CACHE_DIR, 'beam');
mkdirSync(cache, { recursive: true });

async function prepare(demo: Demo) {
  const entry = catalog.games.find(g => g.i === demo.id);
  const plan = entry && planLoad(resolveGame(entry, catalog), 'zx48k');
  if (!plan || plan.kind !== 'tape' || (plan.boot !== 'menu' && plan.boot !== 'rom48k')) {
    throw Error('No playable tape for ' + demo.name);
  }
  const { target, boot } = plan;
  const rom = await fetchROM(target);
  const path = join(cache, demo.file);
  const tape = existsSync(path) ? readFileSync(path)
    : await downloadLibraryFile({ ...demo, links: fileUrls(plan.link) }, {}, ['.tap', '.tzx']);
  if (tape.length !== demo.size || crc32Hex(tape) !== demo.crc32) throw Error('Wrong tape for ' + demo.name);
  if (!existsSync(path)) writeFileSync(path, tape);
  return () => {
    const m = new Spectrum(target, null);
    m.loadROM(rom);
    mountAndArm(m, tape, demo.file, boot);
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

// Press SPACE for five frames at each prompt to reach the animated tile scenes.
function advance(m: Spectrum, demo: Demo, end: number): void {
  while (m.frameNumber < end) {
    const frame = m.frameNumber;
    if (demo.space.includes(frame)) m.keyboard.handleKeyEvent('Space', true, ' ');
    if (demo.space.includes(frame - 5)) m.keyboard.handleKeyEvent('Space', false, ' ');
    run(m, 1);
  }
}

function verify(m: Spectrum, demo: Demo, directory: string) {
  const frames = 1600;
  let stops = 0, active = 0, pixels = 0;
  const timing = m.contention.timing;
  // Group pictures to bound memory without creating thousands of files.
  for (let start = 0; start < frames; start += 32) {
    const file = join(directory, demo.id + '-' + start + '.gz');
    const reference = values.compare ? gunzipSync(readFileSync(file)) : null;
    const records: Buffer[] = [];
    let offset = 0;
    function record(label: string, bytes: Uint8Array) {
      if (reference) {
        const expected = reference.subarray(offset, offset + bytes.length);
        if (!expected.equals(bytes)) {
          const at = bytes.findIndex((b, i) => b !== expected[i]);
          throw Error(`${demo.name} ${label} differs at byte ${at}`);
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
    for (let i = start; i < start + 32; i++) {
      if (i > 230 && i % 29 === 0) {
        const t = timing.displayOrigin + (i * 23 % 190) * timing.tStatesPerLine + i * 7 % 125;
        m.beamTarget = { frame: i, t };
        m.runUntil(1);
        if (m.stopReason?.kind !== 'beam' || m.frameNumber !== i) throw Error('Missed beam stop ' + i);
        check('stop ' + i);
        stops++;
      }
      advance(m, demo, i + 1);
      check('frame ' + i);
      pixels += m.pixels.length / 4;
      if (multicolour(m)) active++;
    }
    if (reference) {
      if (offset !== reference.length) throw Error('Unexpected reference length for ' + file);
    } else writeFileSync(file, gzipSync(Buffer.concat(records), { level: 1 }), { flag: 'wx' });
  }
  if (active < 1400) throw Error(demo.name + ' did not sustain multicolour output');
  console.log(demo.name, values.compare ? 'matched' : 'captured', { frames, active, stops, pixels });
}

const jobs = await Promise.all(demos.map(async demo => ({ demo, boot: await prepare(demo) })));
const directory = values.capture ?? values.compare;
if (directory) {
  if (values.capture) mkdirSync(directory, { recursive: true });
  for (const { demo, boot } of jobs) {
    const m = boot();
    try { verify(m, demo, directory); } finally { m.destroy(); }
  }
}

// Fresh boots for timing. No stops, comparisons, downloads or file I/O in the timed loop.
const batch = 150;
const samples: Record<string, number[]> = {};
const machines = jobs.map(({ boot }) => boot());
try {
  machines.forEach((m, i) => {
    const { demo } = jobs[i];
    advance(m, demo, 1200);
    samples[demo.name] = [];
  });
  for (let round = -3; round < 9; round++) {
    machines.forEach((m, i) => {
      const { name } = jobs[i].demo;
      const start = process.hrtime.bigint();
      run(m, batch);
      const us = Number(process.hrtime.bigint() - start) / (batch * 1000);
      if (!multicolour(m)) throw Error(name + ' left the multicolour scene');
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
  console.log(name.padEnd(12), us.toFixed(2), 'us/frame', change);
}
const output = values.capture ? join(values.capture, 'times.json') : values.save;
if (output) writeFileSync(output, JSON.stringify(samples, null, 2) + '\n', { flag: 'wx' });
