/** Browser frame-bridge benchmark. See README.md for setup and pixel checks. */
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { preview } from 'vite';

const { values } = parseArgs({ options: {
  dist: { type: 'string', default: 'dist' },
  save: { type: 'string' },
  capture: { type: 'string' },
  compare: { type: 'string' },
} });
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE ?? 'playwright-core');

// Both ROM pages contain a synthetic BASIC font and a matching screen.
// Copy the screen, then spin or keep changing a patch of non-text pixels.
function rom(moving) {
  const bytes = Buffer.alloc(16384);
  let seed = 1234;
  for (let i = 8; i < 768; i++) {
    seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
    bytes[0x3d00 + i] = (seed >>> 24) & 126;
  }
  const screen = bytes.subarray(256, 256 + 6912);
  for (let n = 0; n < 768; n++) {
    screen[6144 + n] = 1 + n % 7;
    for (let y = 0; y < 8; y++) {
      screen[(n & 255) + ((n & 768) << 3) + (y << 8)] = bytes[0x3d00 + 8 * (1 + n % 26) + y];
    }
  }
  bytes.set([0x21, 0, 1, 0x11, 0, 0x40, 0x01, 0, 0x1b, 0xed, 0xb0]);
  bytes.set(moving ? [0x21, 0, 0x40, 0x34, 0x2c, 0x18, 0xfc] : [0xc3, 11, 0], 11);
  return bytes;
}

function instrument(banks) {
  localStorage.setItem('zx84-renderer', 'webgl');
  if (banks) localStorage.setItem('zx84-panes-hidden', JSON.stringify([
    'sysvar-panel', 'basic-panel', 'basic-vars-panel', 'disasm-panel', 'memory-panel', 'font-panel',
  ]));
  localStorage.setItem('zx84-collapsed', '[]');
  const stats = window.frameStats = { uploads: 0, draws: 0, added: 0, refreshes: 0 };
  for (const [name, key] of [['texSubImage2D', 'uploads'], ['drawArrays', 'draws']]) {
    const proto = WebGL2RenderingContext.prototype;
    const original = proto[name];
    proto[name] = function (...args) {
      stats[key]++;
      return original.apply(this, args);
    };
  }
  requestAnimationFrame(function tick() { stats.refreshes++; requestAnimationFrame(tick); });
}

async function pixels(page, selector, name) {
  const file = name + '.png';
  const png = await page.locator(selector).screenshot({ animations: 'disabled' });
  if (values.compare) {
    const ref = readFileSync(join(values.compare, file));
    const count = await page.evaluate(async images => {
      async function decode(data) {
        const img = new Image();
        img.src = 'data:image/png;base64,' + data;
        await img.decode();
        const ctx = new OffscreenCanvas(img.width, img.height).getContext('2d');
        ctx.drawImage(img, 0, 0);
        return { width: img.width, data: ctx.getImageData(0, 0, img.width, img.height).data };
      }
      const [a, b] = await Promise.all(images.map(decode));
      if (a.width !== b.width || a.data.length !== b.data.length) throw Error('Size changed');
      if (a.data.some((v, i) => v !== b.data[i])) throw Error('Pixels changed');
      return a.data.length / 4;
    }, [ref, png].map(buffer => buffer.toString('base64')));
    console.log(file, count, 'identical pixels');
  }
  if (values.capture) writeFileSync(join(values.capture, file), png);
}

async function measure(browser, url, mode, check) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  const errors = [];
  page.on('pageerror', e => errors.push(e));
  await page.addInitScript(instrument, mode === 'banks');
  const bytes = rom(mode === 'moving');
  const pages = new Set();
  await page.route('**/*', route => {
    const target = new URL(route.request().url());
    if (/^\/roms\/sinclair\/128-[01]\.rom$/.test(target.pathname)) {
      pages.add(target.pathname);
      return route.fulfill({ body: bytes, headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    return target.hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
  await page.goto(url + '?model=zx128k');
  await page.waitForFunction(() => window.frameStats.uploads > 0, null, { timeout: 10000 });
  if (pages.size !== 2) throw Error('Missing test ROM');
  if (mode === 'banks') {
    await page.locator('#banks-output').evaluate(node => {
      if (!node.textContent.includes('7FFD')) throw Error('Missing bank map');
      new MutationObserver(records => {
        for (const r of records) window.frameStats.added += r.addedNodes.length;
      }).observe(node, { childList: true, subtree: true });
    });
  }
  if (mode === 'text' || mode === 'moving') {
    await page.locator('#led-text').click();
    await page.waitForFunction(() => document.querySelector('#transcribe-overlay').textContent.trim().length > 700);
  }
  await page.waitForTimeout(1200);
  async function sample() {
    const { metrics } = await session.send('Performance.getMetrics');
    return { ...Object.fromEntries(metrics.map(m => [m.name, m.value])), ...await page.evaluate(() => window.frameStats) };
  }
  const a = await sample();
  await page.waitForTimeout(2000);
  const b = await sample();
  const rate = (key, scale = 1) => +((b[key] - a[key]) * scale / (b.Timestamp - a.Timestamp)).toFixed(2);
  if (rate('refreshes') < 30 || (mode === 'moving' && rate('uploads') < 35)) throw Error('Scene stalled');
  if (check && mode !== 'moving' && (values.compare || values.capture)) {
    await pixels(page, mode === 'banks' ? '#banks-output' : '#screen-wrap', mode);
    if (mode === 'text') {
      await page.locator('#led-text').click();
      await page.waitForTimeout(500);
      await pixels(page, '#screen-wrap', 'restored');
    }
  }
  if (errors.length) throw errors[0];
  await page.close();
  return {
    refreshHz: rate('refreshes'), addedNodesPerSec: rate('added'), uploadsPerSec: rate('uploads'),
    drawsPerSec: rate('draws'), scriptMsPerSec: rate('ScriptDuration', 1000), taskMsPerSec: rate('TaskDuration', 1000),
  };
}

if (values.capture) mkdirSync(values.capture, { recursive: true });
const browser = await chromium.launch({ headless: true });
let server;
try {
  server = await preview({ configFile: false, build: { outDir: values.dist }, preview: {
    host: '127.0.0.1', port: 4291, headers: {
      'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  } });
  const modes = ['normal', 'banks', 'text', 'moving'];
  const results = {};
  for (let i = 0; i < 3; i++) {
    for (const mode of modes) {
      const row = await measure(browser, server.resolvedUrls.local[0], mode, i === 0);
      (results[mode] ??= []).push(row);
      console.log(mode, ...Object.values(row));
    }
    modes.reverse();
  }
  const medians = {};
  for (const [mode, rows] of Object.entries(results)) {
    medians[mode] = Object.fromEntries(Object.keys(rows[0]).map(k => [k, rows.map(r => r[k]).sort((a, b) => a - b)[1]]));
  }
  console.table(medians);
  if (values.save) writeFileSync(values.save, JSON.stringify(medians, null, 2) + '\n');
} finally {
  await browser.close();
  server?.httpServer.close();
}
