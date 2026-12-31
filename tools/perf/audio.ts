/** ROM-free audio timings and an exact stereo comparison. See README.md. */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { AY3891x } from '@/cores/ay-3-8910.ts';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { Audio } from '@/audio.ts';

const { values } = parseArgs({ options: {
  save: { type: 'string' }, capture: { type: 'string' }, compare: { type: 'string' },
} });

// Use the production shared ring and writer. Play the consumer between
// frames so the machine can't outrun a real-time worklet during a benchmark.
let buffer: SharedArrayBuffer, size: number;
Object.assign(globalThis, {
  AudioContext: class {
    sampleRate = 48000;
    audioWorklet = { async addModule() {} };
    createGain() { return { gain: {}, connect() {}, disconnect() {} }; }
    async close() {}
  },
  AudioWorkletNode: class {
    constructor(_ctx: unknown, _name: string, config: AudioWorkletNodeOptions) {
      const options = config.processorOptions!;
      buffer = options.buf;
      size = options.size;
    }
    connect() {}
    disconnect() {}
  },
});

async function connect(audio: Audio) {
  await audio.init();
  const pcm = new Float32Array(buffer, 0, size * 2);
  const pos = new Int32Array(buffer, size * 8, 2);
  return (out?: number[]) => {
    const end = Atomics.load(pos, 0);
    let i = Atomics.load(pos, 1);
    if (i === end) throw Error('No samples queued');
    if (out) while (i !== end) {
      out.push(pcm[i], pcm[size + i]);
      i = (i + 1) % size;
    }
    Atomics.store(pos, 1, end);
  };
}

const captured: number[] = [];
const jobs: { name: string; frames: number; run: () => void; times: number[] }[] = [];
function bench(name: string, frames: number, run: () => void) {
  jobs.push({ name, frames, run, times: [] });
}

for (const model of ['zx48k', 'zx128k'] as const) {
  const m = new Spectrum(model, null);
  const rom = new Uint8Array(model === 'zx48k' ? 16384 : 32768);
  // Toggle the speaker every 32 iterations of a register loop.
  for (let offset = 0; offset < rom.length; offset += 16384) {
    rom.set([0x06, 32, 0x0c, 0x10, 0xfd, 0xee, 16, 0xd3, 0xfe, 0xc3, 0, 0], offset);
  }
  m.loadROM(rom);
  m.reset();
  const read = await connect(m.audio);
  m.mixer.init(48000);
  m.ay.setSampleRate(48000);
  m.ay.antialias = 'bandlimited';
  // Tone, noise, a silent interval longer than the filter tail and a restart.
  for (let f = 0; f < 36; f++) {
    if (model === 'zx128k') {
      m.ay.writeRegister(0, 37);
      m.ay.writeRegister(6, 13);
      m.ay.writeRegister(8, f < 5 || (f >= 10 && f < 28) ? 0 : 14);
    }
    m.tick();
    read(captured);
  }
  m.ay.writeRegister(8, 0);
  bench(model, 80, () => { m.tick(); read(); });
}

const mixer = new AudioMixer(3500000);
mixer.init(48000);
const audio = new Audio();
const drain = await connect(audio);
// Optional calls also let this harness measure the pre-batching writer.
bench('writer', 1200, () => {
  audio.beginFrame?.();
  for (let i = 0; i < 960; i++) audio.pushSample(i / 1024, -i / 1024);
  audio.endFrame?.();
  drain();
});
bench('mixer', 350, () => {
  audio.beginFrame?.();
  for (let i = 0; i < 14000; i++) {
    mixer.accumulateLevel((i >> 7) & 1, 5);
    mixer.generateSamples(audio, null, false);
  }
  audio.endFrame?.();
  drain();
});

let checksum = 0;
for (const volume of [0, 14]) {
  const ay = new AY3891x(1773400, 48000);
  ay.antialias = 'bandlimited';
  ay.writeRegister(0, 37);
  ay.writeRegister(6, 13);
  ay.writeRegister(8, volume);
  bench(volume ? 'ay-tone' : 'ay-silent', 160, () => {
    for (let i = 0; i < 960; i++) checksum += ay.generateSampleStereo().left;
  });
}

const bytes = Buffer.from(Float32Array.from(captured).buffer);
if (values.compare && !bytes.equals(readFileSync(values.compare))) throw Error('Stereo output changed');
if (values.capture) writeFileSync(values.capture, bytes, { flag: 'wx' });
console.log(bytes.length / 8, 'stereo samples', values.compare ? 'matched' : 'captured');
for (let batch = -3; batch < 9; batch++) {
  for (const { frames, run, times } of jobs) {
    const start = performance.now();
    for (let f = 0; f < frames; f++) run();
    if (batch >= 0) times.push(+((performance.now() - start) * 1000 / frames).toFixed(3));
  }
}
if (!Number.isFinite(checksum)) throw Error('Invalid AY output');
const usPerFrame = Object.fromEntries(jobs.map(j => [j.name, j.times]));
console.table(Object.fromEntries(jobs.map(j => [j.name, [...j.times].sort((a,b) => a-b)[4]])));
if (values.save) writeFileSync(values.save, JSON.stringify(usPerFrame, null, 2) + '\n', { flag: 'wx' });
