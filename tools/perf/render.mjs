/** Production browser benchmark. See tools/perf/README.md for setup. */
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { writeFileSync } from 'node:fs';
import { preview } from 'vite';

const { values } = parseArgs({ options: {
  dist: { type: 'string', default: 'dist' },
  save: { type: 'string' },
} });
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE ?? 'playwright-core');

// A 48K ROM with interrupts disabled. Either hold a white border and loop
// forever, or set white ink on black paper and increment successive bitmap bytes.
// Constant contrasting colours guarantee a visible change in every frame.
function rom(moving) {
  const bytes = Buffer.alloc(16384);
  bytes.set(moving
    ? [0x21, 0, 0x58, 0x36, 7, 0x23, 0x7c, 0xfe, 0x5b, 0x20, 0xf8,
       0x21, 0, 0x40, 0x34, 0x23, 0x7c, 0xfe, 0x58, 0x20, 0xf9, 0x18, 0xf4]
    : [0x3e, 7, 0xd3, 0xfe, 0xc3, 4, 0]);
  return bytes;
}

function instrument({ renderer, noise }) {
  localStorage.setItem('zx84-renderer', renderer);
  if (noise) localStorage.setItem('zx84-noise', '30');
  const stats = window.renderStats = { uploads: 0, bytes: 0, draws: 0, blits: 0, refreshes: 0 };
  for (const [proto, key, counter] of [
    [WebGL2RenderingContext.prototype, 'texSubImage2D', 'uploads'],
    [WebGL2RenderingContext.prototype, 'drawArrays', 'draws'],
    [CanvasRenderingContext2D.prototype, 'putImageData', 'blits'],
  ]) {
    const draw = proto[key];
    proto[key] = function (...args) {
      stats[counter]++;
      if (counter === 'uploads') stats.bytes += args[4] * args[5] * 4;
      return draw.apply(this, args);
    };
  }
  requestAnimationFrame(function tick() { stats.refreshes++; requestAnimationFrame(tick); });
}

async function measure(page, session) {
  async function sample() {
    const { metrics } = await session.send('Performance.getMetrics');
    return { ...Object.fromEntries(metrics.map(m => [m.name, m.value])), ...await page.evaluate(() => window.renderStats) };
  }
  const a = await sample();
  await page.waitForTimeout(2500);
  const b = await sample();
  const seconds = b.Timestamp - a.Timestamp;
  const rate = (field, factor = 1) => +((b[field] - a[field]) * factor / seconds).toFixed(2);
  if (rate('refreshes') < 20) throw Error('Browser refresh throttled');
  return {
    refreshHz: rate('refreshes'), uploadsPerSec: rate('uploads'), uploadMiBPerSec: rate('bytes', 1 / 1048576),
    drawsPerSec: rate('draws'), blitsPerSec: rate('blits'), scriptMsPerSec: rate('ScriptDuration', 1000),
    taskMsPerSec: rate('TaskDuration', 1000),
  };
}

const browser = await chromium.launch({ headless: true });
const results = {};
let server;
try {
  server = await preview({ configFile: false, build: { outDir: values.dist }, preview: {
    host: '127.0.0.1', port: 4291, headers: {
      'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  } });
  for (const renderer of ['webgl', 'canvas']) {
    for (const scene of ['static', 'moving', ...(renderer === 'webgl' ? ['noise'] : [])]) {
      const page = await browser.newPage();
      const session = await page.context().newCDPSession(page);
      await session.send('Performance.enable');
      const errors = [];
      page.on('pageerror', e => errors.push(e));
      await page.addInitScript(instrument, { renderer, noise: scene === 'noise' });
      let supplied = false;
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/roms/sinclair/48.rom') {
          supplied = true;
          return route.fulfill({ body: rom(scene === 'moving'), headers: { 'Access-Control-Allow-Origin': '*' } });
        }
        return url.hostname === '127.0.0.1' ? route.continue() : route.abort();
      });
      await page.goto(server.resolvedUrls.local[0] + '?model=zx48k');
      await page.waitForFunction(key => window.renderStats[key] > 0, renderer === 'webgl' ? 'uploads' : 'blits', { timeout: 10000 });
      if (!supplied) throw Error('Test ROM not requested');
      await page.waitForTimeout(1000);
      if (scene !== 'noise') results[renderer + '-' + scene] = await measure(page, session);
      if (scene === 'moving') {
        const rates = results[renderer + '-moving'];
        if (rates.uploadsPerSec + rates.blitsPerSec < 45) throw Error(renderer + ' moving scene stalled');
      } else {
        await page.locator('#cpu-pause').click();
        await page.locator('#cpu-pause.active').waitFor({ timeout: 3000 });
        await page.waitForTimeout(300);
        results[renderer + (scene === 'noise' ? '-paused-noise' : '-paused')] = await measure(page, session);
      }
      if (scene === 'noise' && results['webgl-paused-noise'].drawsPerSec < 40) throw Error('Paused noise stalled');
      if (errors.length) throw errors[0];
      await page.close();
    }
  }
  console.table(results);
  const report = { chromium: browser.version(), platform: process.platform, results };
  if (values.save) writeFileSync(values.save, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
} finally {
  await browser.close();
  server?.httpServer.close();
}
