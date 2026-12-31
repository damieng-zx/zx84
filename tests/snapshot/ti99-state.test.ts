/** The TI-99/4A's own snapshot: a saved console carries on exactly as the one
 *  it came from. */

import { describe, expect, it } from 'vitest';
import { ti99Entry } from '@/machines/ti99/descriptor.ts';
import type { Ti99Machine } from '@/machines/ti99/ti99-machine.ts';
import { encodeWav16 } from '@/media/tape/wav-writer.ts';

const createTi99 = await ti99Entry.load();

/** Counts in the pad, the 32K and video RAM; sounds a tone; runs the interval
 *  timer; goes from one cartridge bank to the other. */
const PROGRAM = [
  0x0300, 0x0000, 0x04C0, 0x04C1,
  0x020C, 0x0000, 0x0201, 0x0FFF, 0x320C, // TMS9901 clock
  0x0201, 0x8F00, 0xD801, 0x8400, 0xD801, 0x8400, 0x0201, 0x9000, 0xD801, 0x8400,
  // loop:
  0x0580, 0xC800, 0xA000, 0xC800, 0x8300, 0xD800, 0x8C00, 0xA020, 0x6000,
  0xC800, 0x6002, 0xA020, 0x6000, 0xC800, 0x6000, 0x10F1,
];

function console99(locale: 'uk' | 'us' = 'uk'): Ti99Machine {
  const image = new Uint8Array(0x8000);
  const put = (addr: number, words: number[]): void => words.forEach((w, i) => { image[addr + i * 2] = w >> 8; image[addr + i * 2 + 1] = w; });
  put(0, [0x83E0, 0x0100]);
  put(0x0100, PROGRAM);
  const m = createTi99('ti99-4a', null, locale) as Ti99Machine;
  m.loadROM(image);
  m.reset();
  return m;
}
function loaded(): Ti99Machine {
  const m = console99();
  m.setExpansion(true);
  const rom = new Uint8Array(0x4000).fill(1, 0, 0x2000).fill(3, 0x2000);
  m.insertCartridge({ board: 'paged', rom, grom: new Uint8Array([9, 8, 7]), ram: null, note: '' }, 'Two banks');
  m.memory.grom.writeAddressByte(0x60);
  m.memory.grom.writeAddressByte(0x01);
  m.keyboard.alphaLock = true;
  for (let i = 0; i < 7; i++) m.tick();
  return m;
}
const all = (m: Ti99Machine): unknown => ({
  cpu: [m.cpu.pc, m.cpu.wp, m.cpu.st, m.cpu.tStates],
  memory: m.memory.snapshot(), vram: m.vdp.vram.slice(), bank: m.memory.cartridge.bank,
  psi: [m.psi.clockRegister, m.psi.decrementer, m.psi.timerPending],
  psg: [...m.psg.tonePeriod, ...m.psg.attenuation], frame: m.frameNumber,
});

describe('.ti99state', () => {
  it('a restored console runs on step for step with the one saved', async () => {
    const a = loaded();
    const file = await a.services.snapshots!.save('ti99state');
    const b = console99();
    const r = await b.services.snapshots!.apply(file, 'x.ti99state');
    expect(r.ok, r.message).toBe(true);
    expect(all(b)).toEqual(all(a));
    expect([b.memory.cartridge.name, b.keyboard.alphaLock, b.memory.grom.readData()]).toEqual(['Two banks', true, 8]);
    a.memory.grom.readData();
    for (let i = 0; i < 5; i++) { a.tick(); b.tick(); }
    expect(all(b)).toEqual(all(a));
  });

  /** Talking from its buffer, a tape half played, and a recording begun. */
  async function busy(): Promise<Ti99Machine> {
    const m = console99();
    m.setSpeech(true);
    const tone = encodeWav16(Int16Array.from({ length: 8000 }, (_, i) => ((i >> 3) & 1 ? 9000 : -9000)), 8000);
    await m.services.media.mount(tone, 'tone.wav');
    m.services.tape.play();
    m.cpu.writeWord(0x9400, 0x6000);
    // Voiced frames: energy 10, pitch and coefficients from the bits as they fall.
    for (let i = 0; i < 16; i++) m.cpu.writeWord(0x9400, 0x5500);
    for (let i = 0; i < 3; i++) m.tick();
    for (let i = 0; i < 9; i++) { m.cpu.cruOut(25, i & 1); m.cpu.tStates += 1000; }
    return m;
  }
  const said = (m: Ti99Machine): number[] => Array.from({ length: 900 }, () => m.speech.chip.nextSample());

  it('keeps a word half said, a tape half played and what was being recorded', async () => {
    const a = await busy();
    expect(a.speech.chip.talking).toBe(true);
    const b = console99();
    const r = await b.services.snapshots!.apply(await a.services.snapshots!.save('ti99state'), 'x.ti99state');
    expect(r.ok, r.message).toBe(true);
    const port = (m: Ti99Machine): unknown => [
      m.services.tape.name, m.services.tape.playing, m.services.tape.seconds, m.cassette.deck.motor, m.cassette.deck.inputBit,
      m.cassette.recorder.pulses(), m.speech.fitted, m.speech.chip.fifoCount, m.speech.chip.status,
    ];
    expect(port(b)).toEqual(port(a));
    const spoken = said(a);
    expect(spoken.some(v => v !== 0)).toBe(true);
    expect(said(b)).toEqual(spoken);
  });

  it('refuses one that used the vocabulary where there is none, and takes it where there is', async () => {
    const vocabulary = new Uint8Array(0x8000).fill(0xFF);
    vocabulary[0] = 0xAA;
    const a = console99();
    a.speech.loadVocabulary(vocabulary);
    a.setSpeech(true);
    const file = await a.services.snapshots!.save('ti99state');
    const b = console99();
    const r = await b.services.snapshots!.apply(file, 'x.ti99state');
    expect([r.ok, /speech synthesizer/.test(r.message), b.speech.fitted]).toEqual([false, true, false]);
    b.speech.loadVocabulary(vocabulary);
    expect((await b.services.snapshots!.apply(file, 'x.ti99state')).ok).toBe(true);
    expect(b.speech.fitted).toBe(true);
  });

  it('takes out a cartridge and 32K the saved console did not have', async () => {
    const b = loaded();
    expect(await b.services.snapshots!.restoreSync!(console99().services.snapshots!.saveSync!()!)).toBe(true);
    expect([b.memory.cartridge.fitted, b.memory.expansionFitted, b.memory.readByte(0xA000)]).toEqual([false, false, 0]);
  });

  it('refuses one from the other TV standard, and touches nothing', async () => {
    const file = await loaded().services.snapshots!.save('ti99state');
    const b = console99('us');
    const before = all(b);
    const r = await b.services.snapshots!.apply(file, 'x.ti99state');
    expect([r.ok, /PAL.*NTSC/.test(r.message)]).toEqual([false, true]);
    expect(all(b)).toEqual(before);
  });
});
