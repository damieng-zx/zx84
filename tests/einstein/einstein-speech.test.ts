/**
 * The J&K speech synthesiser on the TC-01's user I/O socket.
 *
 * What is documented: the socket is PIO port B at 0x32/0x33 (Hardware Manual,
 * page 3.18); the box has an SP0256 and takes 64 sound numbers from OUT and WAIT
 * (its own manual); and the SP0256-AL2 data sheet's ALD, SBY and one-address
 * buffer. The rest is what its programs do: DEMO sends the two sounds of a letter
 * after one WAIT &32,&40,&40, and START sends a number with no 128 after it,
 * turning the port to input and back instead.
 *
 * The chip's ROM is not in the repo, so these run one made here: sounds 0 to 4 are
 * pauses and every other sound is ten impulses of 100 samples, 1,000 in all. The
 * chip makes a sample every 312 clocks of 3.12 MHz, which is 400 T-states of the
 * 4 MHz Z80.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { EinsteinMachine } from '@/machines/einstein/einstein-machine.ts';
import { einsteinDescriptor } from '@/machines/einstein/descriptor.ts';
import type { MachineHost, SettingsView } from '@/machines/machine.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { EinsteinModel } from '@/models.ts';
import { expectExactResume, observe } from '../machines/native-state-harness.ts';

const SAMPLE_T = 400;
const SOUND_T = 1000 * SAMPLE_T;
const INPUT = 0x4F, OUTPUT = 0x0F;

/** Fields go in least-significant bit first; an address goes in reversed. */
function chipRom(): Uint8Array {
  const rom = new Uint8Array(2048);
  let at = 0;
  const put = (v: number, bits: number): void => {
    for (let i = 0; i < bits; i++, at++) rom[at >> 3] |= ((v >> i) & 1) << (at & 7);
  };
  const reversed = (v: number, bits: number): number => {
    let r = 0;
    for (let i = 0; i < bits; i++) r = (r << 1) | ((v >> i) & 1);
    return r;
  };
  for (let n = 0; n < 64; n++) {
    at = n * 16;
    put(reversed(1, 4), 4); put(0xE, 4); put(reversed(n < 5 ? 0x00 : 0x80, 8), 8);   // JMP 0x1100 or 0x1180
  }
  at = 0x100 * 8;
  put(1, 4); put(0xF, 4); put(0, 8);                                                 // PAUSE; RTS
  at = 0x180 * 8;
  put(10, 4); put(0x7, 4); put(0x7C >> 2, 6); put(99, 8); put(0, 8);                 // LOAD_E; RTS
  return rom;
}

const view = (values: Record<string, unknown> = {}): SettingsView => ({
  get<T>(key: string, fallback: T): T { return (key in values ? values[key] : fallback) as T; },
});

const made: EinsteinMachine[] = [];
afterEach(() => { for (const m of made.splice(0)) m.destroy(); });

function machine(opts: { fitted?: boolean; rom?: boolean; model?: EinsteinModel; program?: Uint8Array } = {}): EinsteinMachine {
  const m = new EinsteinMachine(opts.model ?? 'einstein-tc01', null);
  m.start = async () => {};
  if (opts.rom !== false) m.speech?.loadRom(chipRom());
  m.prepare(view({ 'einstein-speech': opts.fitted ?? true, 'einstein-xtaldos': false }));
  m.loadROM(opts.program ?? new Uint8Array(0x2000));
  m.reset();
  made.push(m);
  return m;
}

/** Every sound the chip is sent: its number, when, and whether it was taken. */
function listen(m: EinsteinMachine): { n: number; t: number; taken: boolean }[] {
  const sent: { n: number; t: number; taken: boolean }[] = [];
  const { chip } = m.speech!;
  const writeAld = chip.writeAld.bind(chip);
  chip.writeAld = (n) => {
    const taken = writeAld(n);
    sent.push({ n, t: m.cpu.tStates, taken });
    return taken;
  };
  return sent;
}

const control = (m: EinsteinMachine, v: number): void => m.cpu.portOut(0x33, v);
const data = (m: EinsteinMachine, v: number): void => m.cpu.portOut(0x32, v);
/** PB6 with the port turned to input, as the programs look at it. */
const busy = (m: EinsteinMachine): boolean => { control(m, INPUT); return (m.cpu.portIn(0x32) & 0x40) !== 0; };
/** The port as an output with /ALD high, which nothing is sent by. */
const ready = (m: EinsteinMachine): void => { control(m, INPUT); data(m, 0x80); control(m, OUTPUT); };
const say = (m: EinsteinMachine, n: number): void => { data(m, n); data(m, 0x80); };
/** The size of what the unit puts out over `samples` of its samples. */
function loudness(m: EinsteinMachine, samples: number): number {
  let peak = 0;
  for (let i = 0; i < samples; i++) {
    m.speech!.advance(SAMPLE_T);
    peak = Math.max(peak, Math.abs(m.speech!.generateSampleMono()));
  }
  return peak;
}

/** START's loop: OUT 51,79; WAIT 50,64,64; OUT 51,15; OUT 50,n; and at 128, OUT
 *  50,0 and OUT 50,128. The numbers are at 0100h. */
function startProgram(numbers: number[]): Uint8Array {
  const rom = new Uint8Array(0x2000);
  rom.set([
    0xF3, 0x21, 0x00, 0x01,                // 0000 DI; LD HL,0100h
    0x3E, 0x4F, 0xD3, 0x33,                // 0004 LD A,4Fh; OUT (33h),A
    0xDB, 0x32, 0xE6, 0x40, 0x20, 0xFA,    // 0008 IN A,(32h); AND 40h; JR NZ,0008h
    0x3E, 0x0F, 0xD3, 0x33,                // 000E LD A,0Fh; OUT (33h),A
    0x7E, 0xD3, 0x32, 0x23,                // 0012 LD A,(HL); OUT (32h),A; INC HL
    0xFE, 0x80, 0x20, 0xEA,                // 0016 CP 80h; JR NZ,0004h
    0x06, 0x00, 0x10, 0xFE,                // 001A LD B,0; DJNZ $   (BASIC is slower still)
    0xAF, 0xD3, 0x32,                      // 001E XOR A; OUT (32h),A
    0x3E, 0x80, 0xD3, 0x32,                // 0021 LD A,80h; OUT (32h),A
    0x18, 0xFE,                            // 0025 JR 0025h
  ], 0);
  rom.set(numbers, 0x100);
  return rom;
}

describe('fitting the speech synthesiser', () => {
  it('is for the TC-01 alone, and off until asked for', () => {
    const tc01 = einsteinDescriptor('einstein-tc01').ui, e256 = einsteinDescriptor('einstein-256').ui;
    expect(tc01.peripherals!.map(p => p.setting)).toEqual(['einstein-speech']);
    expect(e256.peripherals ?? []).toEqual([]);
    expect(machine({ model: 'einstein-256' }).speech).toBeNull();
    const m = new EinsteinMachine('einstein-tc01', null);
    made.push(m);
    expect(m.prepare(view())).toEqual([]);
    expect(m.speech!.enabled).toBe(false);
  });

  it('asks for the chip\'s ROM once, and is not there without it', () => {
    const m = machine({ rom: false });
    const [rom, ...rest] = m.prepare(view({ 'einstein-speech': true }));
    expect(rest).toEqual([]);
    expect(rom!.source).toBe('sinclair/sp0256-al2.rom');
    expect(busy(m)).toBe(true);
    rom!.apply(chipRom());
    expect(busy(m)).toBe(false);
    expect(m.prepare(view({ 'einstein-speech': true }))).toEqual([]);
  });

  it('leaves the socket open when it is not fitted, so a program waits as it did before', () => {
    const m = machine({ fitted: false, program: startProgram([27, 128]) });
    const sent = listen(m);
    for (let i = 0; i < 25; i++) m.tick();
    expect(m.cpu.pc).toBeGreaterThanOrEqual(0x08);
    expect(m.cpu.pc).toBeLessThan(0x0E);
    expect(m.cpu.portIn(0x32)).toBe(0xFF);
    expect(sent).toEqual([]);
  });

  it('can be plugged in and pulled out while the machine runs', () => {
    const m = machine({ fitted: false });
    m.applySettings(view({ 'einstein-speech': true }));
    ready(m); say(m, 27);
    expect(busy(m)).toBe(true);
    m.applySettings(view({ 'einstein-speech': false }));
    m.applySettings(view({ 'einstein-speech': true }));
    expect(busy(m)).toBe(false);
  });
});

describe('the user I/O socket', () => {
  it('sends a number on the falling edge of PB7, whatever is on PB6', () => {
    const m = machine();
    const sent = listen(m);
    ready(m);
    expect(sent).toEqual([]);
    data(m, 0x40 | 27);
    expect(sent.map(s => s.n)).toEqual([27]);
    data(m, 28);                       // no edge
    expect(sent).toHaveLength(1);
    data(m, 0x80 | 29);                // nor on the way up
    expect(sent).toHaveLength(1);
    data(m, 29);
    expect(sent.map(s => s.n)).toEqual([27, 29]);
  });

  it('answers at 0x36 and 0x37 too, but not at port A', () => {
    const m = machine();
    const sent = listen(m);
    m.cpu.portOut(0x37, INPUT); m.cpu.portOut(0x36, 0x80); m.cpu.portOut(0x37, OUTPUT);
    m.cpu.portOut(0x36, 27);
    m.cpu.portOut(0x31, OUTPUT); m.cpu.portOut(0x30, 0x80); m.cpu.portOut(0x30, 28);
    expect(sent.map(s => s.n)).toEqual([27]);
  });

  it('ends the strobe when the port is turned to input, and sends what is latched on the way back', () => {
    const m = machine();
    const sent = listen(m);
    ready(m);
    data(m, 27);
    control(m, INPUT);
    data(m, 28);
    expect(sent.map(s => s.n)).toEqual([27]);
    control(m, OUTPUT);
    expect(sent.map(s => s.n)).toEqual([27, 28]);
  });

  it('says busy from the strobe until the sound is over', () => {
    const m = machine();
    expect(busy(m)).toBe(false);
    ready(m); say(m, 27);
    expect(busy(m)).toBe(true);
    m.speech!.advance(SOUND_T - 2 * SAMPLE_T);
    expect(busy(m)).toBe(true);
    m.speech!.advance(4 * SAMPLE_T);
    expect(busy(m)).toBe(false);
  });

  it('takes the two sounds DEMO sends after one wait, and stays busy through both', () => {
    const m = machine();
    const sent = listen(m);
    ready(m);
    say(m, 7);
    m.speech!.advance(5 * 4000);       // about 5 ms of BASIC
    say(m, 45);
    expect(sent.map(s => [s.n, s.taken])).toEqual([[7, true], [45, true]]);
    m.speech!.advance(SOUND_T);
    expect(busy(m)).toBe(true);
    m.speech!.advance(SOUND_T);
    expect(busy(m)).toBe(false);
  });

  it('loses a third, with one speaking and one waiting', () => {
    const m = machine();
    const sent = listen(m);
    ready(m);
    for (const n of [55, 7, 35]) { say(m, n); m.speech!.advance(5 * 4000); }
    expect(sent.map(s => s.taken)).toEqual([true, true, false]);
  });
});

describe('speaking', () => {
  // The port's output register is 0 at power-on, so the first turn to output sends
  // sound 0 and the first number follows it on the next: START's DATA begins with
  // a 0 of its own. The last number's strobe ends with the 128, and the 0 stops it.
  it('says START\'s numbers in order, each as the one before it ends', () => {
    for (const turbo of [false, true]) {
      const m = machine({ program: startProgram([27, 7, 45, 53, 128]) });
      m.turbo = turbo;
      const sent = listen(m);
      for (let i = 0; i < 40; i++) m.tick();
      expect(sent.map(s => s.n)).toEqual([0, 27, 7, 45, 53, 0]);
      expect(sent.every(s => s.taken)).toBe(true);
      const at = sent.map(s => s.t);
      for (const [from, to] of [[1, 2], [2, 3], [3, 4]] as const) {
        expect(at[to]! - at[from]!).toBeGreaterThan(SOUND_T - 2 * SAMPLE_T);
        expect(at[to]! - at[from]!).toBeLessThan(SOUND_T + 3 * SAMPLE_T);
      }
      expect(at[5]! - at[4]!).toBeLessThan(10 * SAMPLE_T);
    }
  });

  it('holds the last sound, with PB6 saying it is done, until a pause is sent', () => {
    const m = machine();
    ready(m); say(m, 27);
    expect(loudness(m, 1000)).toBeGreaterThan(0.001);
    m.speech!.advance(SOUND_T);
    expect(busy(m)).toBe(false);
    expect(loudness(m, 1000)).toBeGreaterThan(0.001);
    ready(m); say(m, 0);
    m.speech!.advance(SOUND_T);
    loudness(m, 100);                  // the output filter settles
    expect(loudness(m, 1000)).toBeLessThan(1e-6);
  });

  it('is silenced by a reset, which also makes the port an input', () => {
    const m = machine();
    ready(m); say(m, 27); say(m, 28);
    m.reset();
    expect(m.cpu.portIn(0x32) & 0x40).toBe(0);
    expect(loudness(m, 1000)).toBe(0);
  });

  it('is heard in the machine\'s sound, at its own volume', () => {
    const peak = (settings: Record<string, unknown>): number => {
      const m = machine({ program: startProgram([27, 27, 27, 128]) });
      m.applySettings(view(settings));
      const out: number[] = [];
      (m.audio as unknown as { pushSample(l: number, r: number): void }).pushSample = (l) => { out.push(l); };
      for (let i = 0; i < 10; i++) m.tick();
      return Math.max(...out) - Math.min(...out);
    };
    const full = peak({ 'einstein-speech': true });
    expect(full).toBeGreaterThan(0.001);
    expect(peak({ 'einstein-speech': true, 'einstein-speech-volume': 50 }) / full).toBeCloseTo(0.5, 2);
    expect(peak({ 'einstein-speech': true, 'einstein-speech-volume': 0 })).toBe(0);
    expect(peak({ 'einstein-speech': false })).toBe(0);
  });
});

describe('snapshots', () => {
  /** START's loop with nothing to end it: HL counts the sounds. */
  const babble = (): Uint8Array => startProgram(new Array<number>(0x100).fill(27));
  const host = (flags: [string, boolean][]): MachineHost => ({
    setStatus: () => {},
    requestModel: async () => true,
    persistMedia: () => {},
    setFlagSetting: (key: string, on: boolean) => { flags.push([key, on]); },
  }) as unknown as MachineHost;

  it('resumes exactly part-way through a sound', async () => {
    await expectExactResume({
      make: () => machine({ program: babble() }),
      ext: '.einstate',
      before: 13,
      after: 21,
      scramble: (m) => { m.speech!.reset(); m.pio!.reset(); m.cpu.pc = 0x25; },
    });
  });

  it('puts the synthesiser back as it was, and tells the shell', async () => {
    for (const fitted of [true, false]) {
      const src = machine({ fitted, program: babble() });
      const dst = machine({ fitted: !fitted, program: babble() });
      const flags: [string, boolean][] = [];
      dst.attachHost(host(flags));
      for (let i = 0; i < 4; i++) src.tick();
      expect(await dst.services.snapshots.restoreSync(src.services.snapshots.saveSync())).toBe(true);
      expect(dst.speech!.fitted).toBe(fitted);
      expect(flags).toEqual([['einstein-speech', fitted]]);
    }
  });

  it('refuses one that needs the synthesiser when its ROM is missing, changing nothing', async () => {
    const src = machine({ program: babble() });
    const dst = machine({ fitted: false, rom: false });
    for (let i = 0; i < 4; i++) src.tick();
    for (let i = 0; i < 3; i++) dst.tick();
    const before = observe(dst);
    const result = await dst.services.snapshots.apply(await src.services.snapshots.save('.einstate'), 'x.einstate');
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/speech synthesiser/);
    expect(observe(dst)).toEqual(before);
    expect(dst.speech!.enabled).toBe(false);
  });

  // A file from before the synthesiser: CONF is the drive count alone and there is
  // no PIO or speech section.
  it('loads an older file, leaving the synthesiser fitted and quiet', () => {
    const src = machine({ fitted: false });
    src.memory.writeByte(0x9000, 0x77);
    const w = new StateWriter();
    const section = w.section.bind(w);
    w.section = (tag, body) => {
      if (tag === 'PIO ' || tag === 'SPCH') return;
      section(tag, tag === 'CONF' ? () => { w.u8(src.driveCount); } : body);
    };
    src.saveState(w, false);

    const dst = machine();
    const flags: [string, boolean][] = [];
    dst.attachHost(host(flags));
    ready(dst); say(dst, 27);
    dst.loadState(new StateReader(w.finish()));
    expect(dst.memory.readByte(0x9000)).toBe(0x77);
    expect(dst.speech!.fitted).toBe(true);
    expect(flags).toEqual([]);
    expect(dst.pio!.debugState(1).driven).toBe(0);
    expect(busy(dst)).toBe(false);
  });
});
