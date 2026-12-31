/** Benchmark the production WebGL renderer without emulator pacing. See README.md. */
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'vite';

const { values } = parseArgs({ options: {
  src: { type: 'string', default: 'src' }, baseline: { type: 'string' }, compare: { type: 'string' }, save: { type: 'string' },
} });
if (values.baseline && values.compare) throw Error('Choose --baseline or --compare');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE ?? 'playwright-core');

// Keep the original renderer executable, so both versions can render the
// same input in the same browser after the source changes.
const entry = 'tools/perf/renderer.ts';
const [bundle] = await build({
  configFile: false, logLevel: 'error', resolve: { alias: { '@': resolve(values.src) } },
  build: { write: false, lib: { entry, name: 'renderer', formats: ['iife'] } },
});
const source = bundle.output[0].code;
if (values.baseline) writeFileSync(values.baseline, source, { flag: 'wx' });

function run() {
  const width = 304, height = 240;
  const pixels = new Uint8Array(width * height * 4);
  // Exercise every channel value, abrupt transitions, orientation and alpha.
  for (let i = 0; i < width * height; i++) {
    pixels[4 * i] = i;
    pixels[4 * i + 1] = (i >> 8) ^ i;
    pixels[4 * i + 2] = i * 131 + (i >> 6);
    pixels[4 * i + 3] = i * 17;
  }

  function setup(api) {
    const canvas = document.createElement('canvas');
    const r = new api.WebGLRenderer(canvas, width, height);
    const gl = canvas.getContext('webgl2');
    let draws = 0;
    const draw = gl.drawArrays.bind(gl);
    gl.drawArrays = (...args) => { draws++; draw(...args); };
    function read(w, h) {
      const bytes = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw Error('WebGL readback failed');
      return bytes;
    }
    return {
      picture(scale, view, aspect, look, oversample) {
        r.setOversample(oversample);
        r.setViewport(...view);
        r.setScale(scale);
        r.setPixelAspectX(aspect);
        r.setLook({ ...api.RAW_LOOK, ...look });
        draws = 0;
        r.updateTexture(pixels);
        if (!draws) throw Error('Missing draw');
        return { bytes: read(canvas.width, canvas.height), w: canvas.width, h: canvas.height, draws };
      },
      batch(count) {
        draws = 0;
        const start = performance.now();
        for (let i = 0; i < count; i++) {
          pixels[0] ^= 255;
          r.updateTexture(pixels);
        }
        read(1, 1); // Wait for the batch to finish before stopping the clock.
        const elapsed = performance.now() - start;
        if (draws < count) throw Error('Unchanged frame in timed batch');
        return +(elapsed / count).toFixed(3);
      },
    };
  }

  const current = setup(window.renderer);
  const baseline = window.baseline && setup(window.baseline);
  const results = {};
  const full = [0, 0, width, height];
  function check(name, scale, view = full, aspect = 1, look = {}, oversample = 1) {
    const args = [scale, view, aspect, look, oversample];
    const a = baseline?.picture(...args);
    const b = current.picture(...args);
    if (a) {
      if (a.w !== b.w || a.h !== b.h) throw Error(name + ' size mismatch');
      const i = a.bytes.findIndex((v, j) => b.bytes[j] !== v);
      if (i >= 0) throw Error(name + ' byte ' + i + ': ' + a.bytes[i] + ' vs ' + b.bytes[i]);
    }
    // Independently verify every displayed texel of unfiltered integer RGB.
    // readPixels starts at the bottom left. Source rows start at the top.
    const [left, top, w, h] = view;
    const sx = scale * aspect / oversample, sy = scale / oversample;
    if (Number.isInteger(sx) && Number.isInteger(sy) && !Object.keys(look).length) {
      if (b.w !== w * sx || b.h !== h * sy) throw Error(name + ' unexpected size');
      for (let y = 0; y < b.h; y++) {
        for (let x = 0; x < b.w; x++) {
          const src = ((top + Math.floor(y / sy)) * width + left + Math.floor(x / sx)) * 4;
          const dst = ((b.h - 1 - y) * b.w + x) * 4;
          for (let c = 0; c < 4; c++) {
            if (b.bytes[dst + c] !== (c === 3 ? 255 : pixels[src + c])) {
              throw Error(name + ' source mismatch at ' + [x, y, c]);
            }
          }
        }
      }
    }
    results[name] = { draws: b.draws, baselineDraws: a?.draws, bytesCompared: a?.bytes.length };
  }
  const frames = 8;
  for (const scale of [1, 2, 4]) {
    const name = 'rgb-' + scale;
    check(name, scale);
    const times = [], reference = [];
    for (let i = -2; i < 7; i++) {
      // Reverse the order on alternate batches. Discard both warm-ups.
      if (baseline && i % 2) reference.push(baseline.batch(frames));
      times.push(current.batch(frames));
      if (baseline && !(i % 2)) reference.push(baseline.batch(frames));
    }
    Object.assign(results[name], { ms: times.slice(2), baselineMs: baseline && reference.slice(2) });
  }
  for (const scale of [1, 2, 3, 4]) check('crop-' + scale, scale, [13, 7, 271, 225]);
  check('half-width', 2, full, 0.5);
  check('fractional', 3, full, 0.5);
  check('oversampled', 4, full, 1, {}, 2);
  check('fractional-rows', 3, full, 1, {}, 2);
  check('composite', 2, full, 1, { signal: 'composite' });
  check('phosphor', 2, full, 1, { phosphor: [0.2, 1, 0.2] });
  check('controls', 2, full, 1, { brightness: 0.1, gamma: 1.2 });
  check('scanlines', 2, full, 1, { scanlines: 0.5 });
  check('lcd', 2, full, 1, { mask: window.renderer.MASK_LCD });
  check('upscaler', 2, full, 1, { scalingMode: 4 });
  check('back-to-rgb', 2);
  return { framesPerBatch: frames, results };
}

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  if (values.compare) await page.addScriptTag({ content: readFileSync(values.compare, 'utf8') + '\nwindow.baseline = renderer;' });
  await page.addScriptTag({ content: source });
  const report = { chromium: browser.version(), ...await page.evaluate(run) };
  const median = a => a && [...a].sort((a, b) => a - b)[Math.floor(a.length / 2)];
  console.table(Object.entries(report.results).map(([name, { ms, baselineMs, ...counts }]) =>
    ({ name, ...counts, baselineMs: median(baselineMs), ms: median(ms) })));
  if (values.save) writeFileSync(values.save, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
} finally {
  await browser.close();
}
