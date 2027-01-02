/** Full-machine AY and SN76489 benchmarks. All images are supplied locally, see README.md. */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { EinsteinMachine } from '@/machines/einstein/einstein-machine.ts';
import { StateWriter } from '@/machines/shared/state-io.ts';
import { crc32 } from '@/utils/crc32.ts';
import { bootCartridge, colecoGames } from './tms9918a.ts';

const disks = { Galaxoids: '1f105911', 'Manic Miner': '4849fe36' };
export const modes = ['none', 'bandlimited'] as const;
type Mode = typeof modes[number];
export const titles = [...Object.keys(colecoGames), ...Object.keys(disks)];
export const batch = 50, warmups = 3, rounds = 9;

async function einstein(dir: string, name: string, checksum: string, mode: Mode) {
  const data = readFileSync(join(dir, checksum + '.dsk'));
  if (crc32(data) !== parseInt(checksum, 16)) throw Error('Wrong disk for ' + name);
  const m = new EinsteinMachine('einstein-tc01', null);
  m.services.roms.installSystemRom(readFileSync(join(dir, 'tc01.rom')));
  const result = await m.services.media.mount(data, name + '.dsk', 'unit:0');
  if (!result.ok) throw Error('Cannot mount ' + name);
  m.reset();
  m.ay.antialias = mode;
  function press(code: string, key: string, wait: number) {
    const e = { code, key, shift: false, ctrl: false, alt: false };
    m.services.input.keyDown(e);
    m.runUntil(8);
    m.services.input.keyUp(e);
    m.runUntil(6 + wait);
  }
  // Fixed TC-01 boot times and controller inputs from the library replays.
  if (name === 'Galaxoids') {
    m.runUntil(209 + 400);
    press('Space', ' ', 150);
    press('Enter', 'enter', 150);
    press('Digit1', '1', 150);
    press('KeyS', 'S', 150);
    press('KeyN', 'N', 150);
    press('Space', ' ', 150);
    m.services.input.joystick!.press('fire', true, 'auto', 0);
  } else {
    m.runUntil(245 + 900);
    press('Enter', 'enter', 900);
    for (const digit of '1234') press('Digit' + digit, digit, 150);
    press('Enter', 'enter', 1500);
    press('KeyN', 'N', 1500);
    press('Space', ' ', 300);
    press('KeyP', 'P', 50);
  }
  return m;
}

export async function boot(dir: string, name: string, mode: Mode) {
  if (name in disks) return einstein(dir, name, disks[name as keyof typeof disks], mode);
  const m = await bootCartridge(dir, name, colecoGames[name as keyof typeof colecoGames], mode);
  if (m.memory.expansion !== 'sgm') throw Error('No Super Game Module for ' + name);
  return m;
}

type Machine = Awaited<ReturnType<typeof boot>>;

export function measure(m: Machine) {
  const end = m.frameNumber + batch;
  const start = performance.now();
  m.runUntil(batch);
  const us = (performance.now() - start) * 1000 / batch;
  if (m.stopReason || m.frameNumber !== end) throw Error('Premature stop');
  return us;
}

// This is a separate replay. Include sample boundaries and the complete AY
// state after each frame so a silent but out-of-phase chip also fails.
function verify(m: Machine, name: string, checkSN: boolean) {
  const sn = checkSN && 'psg' in m ? { chip: m.psg, hash: createHash('sha256') } : null;
  const video = createHash('sha256'), audio = createHash('sha256'), state = createHash('sha256');
  const pcm = new Float64Array(4096);
  const last = Buffer.alloc(m.pixels.length);
  let n = 0, pairs = 0, changed = 0, active = 0, ayNonzero = 0, aySamples = 0, audible = 0;
  m.audio.pushSample = (l, r) => {
    if (n + 2 > pcm.length || !Number.isFinite(l + r)) throw Error('Invalid sample');
    pcm[n++] = l;
    pcm[n++] = r;
    if (l || r) audible++;
  };
  const sample = m.ay.generateSampleStereo.bind(m.ay);
  m.ay.generateSampleStereo = () => {
    const out = sample();
    aySamples++;
    const a = m.ay.amplitude;
    if (a[0] | a[1] | a[2]) active++;
    if (out.left || out.right) ayNonzero++;
    return out;
  };
  const frames = (warmups + rounds) * batch;
  for (let i = 0; i < frames; i++) {
    n = 0;
    m.tick();
    if (m.stopReason || !n) throw Error(name + ' stopped or produced no PCM');
    pairs += n / 2;
    if (i && !last.equals(m.pixels)) changed++;
    last.set(m.pixels);
    video.update(m.pixels);
    audio.update(pcm.subarray(0, n));
    const w = new StateWriter();
    w.u32(n);
    m.ay.saveState(w);
    state.update(w.finish());
    if (sn) {
      const writer = new StateWriter();
      sn.chip.saveState(writer);
      sn.hash.update(writer.finish());
    }
  }
  const expectAY = m instanceof EinsteinMachine;
  if (!changed || !audible || aySamples !== pairs || (active > 0) !== expectAY || (ayNonzero > 0) !== expectAY) {
    throw Error(name + ' missed expected playback ' + JSON.stringify({ changed, audible, active, ayNonzero, aySamples, pairs }));
  }
  return { frames, pixels: frames * m.pixels.length / 4, pairs, changed, audible, active, ayNonzero,
    video: video.digest('hex'), audio: audio.digest('hex'), state: state.digest('hex'),
    ...(sn && { sn: sn.hash.digest('hex') }) };
}

function median(times: number[]) {
  return [...times].sort((a, b) => a - b)[rounds >> 1];
}

async function main() {
  const { values } = parseArgs({ options: {
    games: { type: 'string' }, save: { type: 'string' }, compare: { type: 'string' },
    'verify-only': { type: 'boolean' }, sn76489: { type: 'boolean' },
  } });
  if (!values.games) throw Error('Supply --games <directory>');
  const ref = values.compare && JSON.parse(readFileSync(values.compare, 'utf8'));
  const results: Record<string, unknown> = {};
  const selected = values.sn76489 ? Object.keys(colecoGames) : titles;
  for (const mode of modes) for (const name of selected) {
    const key = mode + '/' + name;
    const times: number[] = [];
    if (!values['verify-only']) {
      const m = await boot(values.games, name, mode);
      for (let i = -warmups; i < rounds; i++) {
        const us = measure(m);
        if (i >= 0) times.push(us);
      }
      m.destroy();
    }
    const m = await boot(values.games, name, mode);
    const output = verify(m, name, !!values.sn76489);
    m.destroy();
    if (ref && !isDeepStrictEqual(ref[key]?.output, output)) throw Error(key + ' replay differs');
    results[key] = { times, output };
    const us = median(times);
    const before = ref && median(ref[key].times);
    const delta = us && before ? ' (' + ((us / before - 1) * 100).toFixed(2) + '%)' : '';
    console.log(key, output.ayNonzero, 'nonzero AY pairs of', output.pairs, output.changed, 'changed frames',
      us ? us.toFixed(2) + ' µs/frame' + delta : '', ref ? 'matched' : '');
  }
  if (values.save) writeFileSync(values.save, JSON.stringify(results, null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
