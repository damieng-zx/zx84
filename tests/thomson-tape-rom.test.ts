/**
 * SAVE and LOAD on both Thomsons with their real ROMs, at the tape's own speed
 * and at once. Skipped where the ROMs are not in `mcp/.cache/thomson/`: they are
 * Thomson's and Microsoft's, and not ours to keep in the repository.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Mo5Machine } from '@/machines/thomson/mo5-machine.ts';
import { To770Machine } from '@/machines/thomson/to770-machine.ts';
import { k7File, parseK7, splitK7 } from '@/media/tape/thomson-k7.ts';
import type { CswBlock } from '@/media/tape/tap.ts';
import { encodeWav16, pulsesToWav } from '@/media/tape/wav-writer.ts';
import { screenText } from './thomson-support.ts';

const file = (name: string) => join(process.cwd(), 'mcp', '.cache', 'thomson', name);
const read = (name: string) => new Uint8Array(readFileSync(file(name)));
const have = (...names: string[]) => names.every((name) => existsSync(file(name)));

const REM1 = `10 REM ${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.repeat(6)}`;
const REM2 = `20 REM ${'9876543210ZYXWVUTSRQPONMLK'.repeat(6)}`;
/** Over 254 bytes, so two blocks of data. */
const LISTING = `${REM1}\n${REM2}\n30 PRINT "READ";6*7\n`;

const MODELS = [
  { model: 'mo5', family: 'mo', ok: have('mo5.rom'), badTape: 'Error 53' },
  { model: 'to770', family: 'to', ok: have('to770.rom', 'to7-basic.rom'), badTape: '?IO Error' },
] as const;

describe.each(MODELS)('$model tapes with its own ROMs', { timeout: 30_000 }, ({ model, family, ok, badTape }) => {
  const machines: (Mo5Machine | To770Machine)[] = [];
  afterEach(() => { for (const m of machines.splice(0)) m.destroy(); });

  /** The machine in BASIC, reading its tapes at once or not. */
  function start(fast: boolean) {
    const m = model === 'mo5' ? new Mo5Machine() : new To770Machine();
    machines.push(m);
    m.loadROM(read(`${model}.rom`));
    if (m instanceof To770Machine) m.insertCartridge(read('to7-basic.rom'), '');
    m.applySettings({ get: <T>(key: string, d: T) => (key === 'tape-instant-rom' ? fast as T : d) } as never);
    m.reset();
    m.runUntil(100);
    const font = model === 'mo5' ? 0xFC9E - 0xC000 : 0xE845 - 0xE800;
    const screen = () => screenText(m.memory.shapes, m.memory.rom.subarray(font));
    const type = (text: string, frames = 30) => {
      m.typeText(text);
      for (let i = 0; m.pasteRemaining > 0 && i < 20_000; i++) m.tick();
      m.runUntil(frames);
    };
    /** Type something that uses the tape. Returns the frames until it is done. */
    const useTape = (text: string): number => {
      type(text, 5);
      let frames = 0;
      for (let still = 0; still < 60 && frames < 4000; frames++) {
        m.runUntil(1);
        still = m.cassette.motor ? 0 : still + 1;
      }
      return frames;
    };
    if (model === 'to770') type('1', 100);
    return { m, screen, type, useTape };
  }

  const saved = (text: string): Uint8Array => {
    const { m, useTape } = start(true);
    useTape(text);
    return m.services.tape!.recordedBytes!()!.data;
  };
  let demo: Uint8Array | undefined;
  const demoTape = () => demo ??= saved(`${LISTING}SAVE"DEMO"\n`);

  it.skipIf(!ok)('saves a program as a name, blocks and an end, all sound', () => {
    const { m, useTape } = start(true);
    useTape(`${LISTING}SAVE"DEMO"\n`);
    const { data, filename } = m.services.tape!.recordedBytes!()!;
    expect(filename).toBe('DEMO.k7');
    const blocks = splitK7(data, family);
    expect(blocks.map((b) => [b.type, b.checksumOk])).toEqual([[0, true], [1, true], [1, true], [0xFF, true]]);
    expect(k7File(blocks[0])).toMatchObject({ name: 'DEMO.BAS', type: 0, text: false });
  });

  it.skipIf(!ok)('loads the program back whole and runs it, at the tape\'s speed and at once', async () => {
    const frames: number[] = [];
    for (const fast of [false, true]) {
      const { m, screen, type, useTape } = start(fast);
      expect((await m.services.media.mount(demoTape(), 'demo.k7')).message).toContain('LOAD"DEMO.BAS",R');
      frames.push(useTape('LOAD"DEMO",R\n'));
      expect(screen().slice(-2)).toEqual(['READ 42', 'OK']);
      type('CLS\nLIST\n', 60);
      expect(screen().join('')).toContain(REM1 + REM2);
    }
    expect(frames[1]).toBeLessThan(frames[0] / 2);
  });

  it.skipIf(!ok).each([false, true])('reports a damaged block (at once: %s)', async (fast) => {
    const { m, screen, useTape } = start(fast);
    const image = demoTape().slice();
    image[splitK7(image, family)[1].end - 20] ^= 0x10;
    await m.services.media.mount(image, 'demo.k7');
    useTape('LOAD"DEMO",R\n');
    expect(screen().slice(-2)).toEqual([badTape, 'OK']);
  });

  it.skipIf(!ok)('goes past files of other names to the one asked for', async () => {
    const other = saved('10 PRINT "OTHER"\nSAVE"OTHER"\n');
    const { m, screen, useTape } = start(true);
    await m.services.media.mount(Uint8Array.from([...other, ...demoTape()]), 'two.k7');
    useTape('LOAD"DEMO",R\n');
    expect(screen().slice(-2)).toEqual(['READ 42', 'OK']);
  });

  it.skipIf(!ok)('saves and loads a file of text, which stops the motor after each block', async () => {
    const image = saved(`${LISTING}SAVE"T",A\n`);
    expect(k7File(splitK7(image, family)[0])).toMatchObject({ text: true, gaps: true });
    for (const fast of [false, true]) {
      const { m, screen, type, useTape } = start(fast);
      await m.services.media.mount(image, 't.k7');
      useTape('LOAD"T"\n');
      type('CLS\nRUN\n');
      expect(screen().slice(-2)).toEqual(['READ 42', 'OK']);
    }
  });

  it.skipIf(!ok)('saves machine code, then loads and runs it', async () => {
    // LDA #$2A / STA $7100 / RTS
    const code = [0x86, 0x2A, 0xB7, 0x71, 0x00, 0x39];
    const pokes = code.map((b, i) => `POKE ${0x7000 + i},${b}`).join(':');
    const image = saved(`CLEAR,&H6FFF\n${pokes}\nSAVEM"CODE",&H7000,&H7005,&H7000\n`);
    expect(k7File(splitK7(image, family)[0])).toMatchObject({ name: 'CODE.BIN', type: 2 });
    for (const fast of [false, true]) {
      const { m, useTape } = start(fast);
      await m.services.media.mount(image, 'code.k7');
      useTape('CLEAR,&H6FFF\nLOADM"CODE",,R\n');
      expect([m.memory.peekByte(0x7000), m.memory.peekByte(0x7100)]).toEqual([0x86, 0x2A]);
    }
  });

  it.skipIf(!ok)('loads a recording', async () => {
    const blocks = parseK7(demoTape(), family) as CswBlock[];
    const { m, screen, useTape } = start(true);
    let wav: Uint8Array;
    if (family === 'mo') wav = pulsesToWav(blocks.flatMap((b) => [...b.pulses]), 3_500_000);
    else {
      // The interface's tones: 6300 Hz while the line is high and 4500 Hz while it is low.
      const rate = 44100, samples: number[] = [];
      let phase = 0, t = 0;
      for (const b of blocks) {
        b.pulses.forEach((p, i) => {
          const hz = (b.startLevel! ^ (i & 1)) ? 6300 : 4500;
          for (t += p / 3_500_000 * rate; samples.length < t;) {
            samples.push(Math.round(12000 * Math.sin(phase)));
            phase += 2 * Math.PI * hz / rate;
          }
        });
      }
      wav = encodeWav16(Int16Array.from(samples), rate);
    }
    expect(await m.services.media.mount(wav, 'demo.wav')).toMatchObject({ ok: true, target: 'tape' });
    useTape('LOAD"DEMO",R\n');
    expect(screen().slice(-2)).toEqual(['READ 42', 'OK']);
  });
});
