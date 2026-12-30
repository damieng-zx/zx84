/**
 * Colecovision port decode — controller mode selects (0x80-0x9F keypad,
 * 0xC0-0xDF joystick), TMS99x8 VDP (0xA0-0xBF), SN76489AN writes and
 * controller reads (0xE0-0xFF, A1 selects the player) and the floating bus
 * elsewhere. Verified through the machine's own cpu.portIn/portOut so the
 * wiring under test is the wiring the CPU executes.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { ColecovisionMachine } from '@/machines/colecovision/colecovision-machine.ts';

describe('Colecovision port decode', () => {
  let m: ColecovisionMachine;
  beforeEach(() => {
    m = new ColecovisionMachine('colecovision');
  });

  it('routes 0xBE/0xBF to the VDP: a control write addresses VRAM data', () => {
    m.cpu.portOut(0xBF, 0x00);
    m.cpu.portOut(0xBF, 0x40);
    m.cpu.portOut(0xBE, 0x5A);
    expect(m.vdp.vram[0x0000]).toBe(0x5A);
  });

  it('mirrors the VDP across 0xA0-0xBF (even = data, odd = control)', () => {
    m.cpu.portOut(0xA1, 0x00);
    m.cpu.portOut(0xA1, 0x40);
    m.cpu.portOut(0xA0, 0xC3);
    expect(m.vdp.vram[0x0000]).toBe(0xC3);
  });

  it('reads VDP status from the odd port and acknowledges the interrupt', () => {
    m.cpu.portOut(0xBF, 0x60);          // R1 value: display enable + IE
    m.cpu.portOut(0xBF, 0x81);          // register-write marker: reg 1
    m.vdp.raiseFrameInterrupt();
    expect(m.vdp.interruptPending()).toBe(true);
    expect(m.cpu.portIn(0xBF) & 0x80).toBe(0x80);
    expect(m.vdp.interruptPending()).toBe(false);
  });

  it('routes writes to 0xE0-0xFF to the SN76489', () => {
    m.cpu.portOut(0xFF, 0x90 | 0x05);   // tone 0 attenuation = 5
    expect(m.psg.attenuation[0]).toBe(5);
    m.cpu.portOut(0xE0, 0x8A);          // tone 0 period low nibble = 0xA
    m.cpu.portOut(0xF3, 0x12);          // …upper six bits = 0x12
    expect(m.psg.tonePeriod[0]).toBe((0x12 << 4) | 0x0A);
  });

  // SN76489AN data sheet: about 32 clocks to load a byte, READY low meanwhile.
  // The PSG runs from the CPU clock, and an I/O write already lasts two of
  // those 32 (T2 and the automatic wait), so OUT (n),A goes from 11 to 41,
  // plus the M1 wait of its one opcode fetch.
  it('a PSG write holds the CPU until the chip has taken the byte', () => {
    const time = (port: number): number => {
      m.loadROM(Uint8Array.from([0xD3, port]));
      m.cpu.reset();
      const t = m.cpu.tStates;
      m.cpu.step();
      return m.cpu.tStates - t;
    };
    expect(time(0xBE)).toBe(11 + 1);
    expect(time(0xFF)).toBe(11 + 1 + 30);
  });

  it('every opcode fetch takes one wait, prefixes included', () => {
    // NOP; BIT 0,A (CB prefix: two fetches); LD A,n (one fetch, one read).
    m.loadROM(Uint8Array.from([0x00, 0xCB, 0x47, 0x3E, 0x12]));
    m.cpu.reset();
    const took = (): number => { const t = m.cpu.tStates; m.cpu.step(); return m.cpu.tStates - t; };
    expect(took()).toBe(4 + 1);
    expect(took()).toBe(8 + 2);
    expect(took()).toBe(7 + 1);
  });

  it('selects controller mode by port range, whatever value is written', () => {
    m.controllers.setJoystick('up', true, 0);
    m.controllers.setKeypad('8', true, 0);
    m.cpu.portOut(0xC0, 0x00);          // joystick mode
    expect(m.cpu.portIn(0xFC)).toBe(0x7E);
    m.cpu.portOut(0x80, 0xFF);          // keypad mode
    expect(m.cpu.portIn(0xFC)).toBe(0x71);
    m.cpu.portOut(0xD5, 0x12);          // joystick mode via a mirror
    expect(m.cpu.portIn(0xFC)).toBe(0x7E);
  });

  // The host lets go of every key when its window loses the focus.
  it('letting go of every key leaves the half the game selected', () => {
    m.cpu.portOut(0xC0, 0);
    m.controllers.setKeypad('8', true, 0);
    m.controllers.setJoystick('up', true, 0);
    m.services.input.releaseAll();
    expect(m.cpu.portIn(0xFC)).toBe(0x7F);
    m.controllers.setKeypad('8', true, 0);
    m.controllers.setJoystick('up', true, 0);
    expect(m.cpu.portIn(0xFC)).toBe(0x7E);     // still the joystick half
  });

  it('reads player 1 with A1 clear and player 2 with A1 set', () => {
    m.cpu.portOut(0xC0, 0);
    m.controllers.setJoystick('down', true, 1);
    expect(m.cpu.portIn(0xFC)).toBe(0x7F);
    expect(m.cpu.portIn(0xFF)).toBe(0x7B);
    expect(m.cpu.portIn(0xE0)).toBe(0x7F);
    expect(m.cpu.portIn(0xE2)).toBe(0x7B);
  });

  it('does not treat controller mode writes as PSG writes', () => {
    m.cpu.portOut(0x80, 0x90);
    m.cpu.portOut(0xC0, 0x90);
    expect(m.psg.attenuation[0]).toBe(15);
  });

  it('returns 0xFF from unmapped ports', () => {
    m.setExpansion('none');
    for (const port of [0x00, 0x30, 0x50, 0x52, 0x7F, 0x80, 0x9F, 0xC0, 0xDF]) {
      expect(m.cpu.portIn(port)).toBe(0xFF);
    }
  });

  it('memory hooks: CPU reads/writes land in the address space', () => {
    const bios = new Uint8Array(0x2000);
    bios[0x0000] = 0x42;
    m.loadROM(bios);
    m.cpu.write8(0x6000, 0x77);
    expect(m.cpu.read8(0x7C00)).toBe(0x77);   // 1KB RAM mirror
    m.cpu.write8(0x0000, 0x00);               // ROM: silently discarded
    expect(m.cpu.read8(0x0000)).toBe(0x42);
  });

  // Super Game Module: 0x50 register, 0x51 write, 0x52 read, 0x53 RAM, 0x7F BIOS.
  it('reaches the Super Game Module\'s AY, which reads back what was written', () => {
    m.setExpansion('sgm');
    m.cpu.portOut(0x50, 2);
    m.cpu.portOut(0x51, 0xAA);
    m.cpu.portOut(0x50, 0);
    m.cpu.portOut(0x51, 0x55);
    expect(m.cpu.portIn(0x52)).toBe(0x55);
    m.cpu.portOut(0x50, 2);
    expect(m.cpu.portIn(0x52)).toBe(0xAA);
    expect(m.psg.attenuation[0]).toBe(0x0F);
  });

  it('reaches the Super Game Module\'s RAM and BIOS switches', () => {
    m.setExpansion('sgm');
    m.cpu.portOut(0x53, 0x01);
    m.cpu.portOut(0x7F, 0x0D);
    m.memory.writeByte(0x0000, 0x12);
    m.memory.writeByte(0x2000, 0x34);
    expect([m.memory.readByte(0x0000), m.memory.readByte(0x2000)]).toEqual([0x12, 0x34]);
  });

  it('has nothing at the Super Game Module\'s ports without one', () => {
    m.setExpansion('none');
    m.cpu.portOut(0x50, 2);
    m.cpu.portOut(0x51, 0xAA);
    m.cpu.portOut(0x53, 0x01);
    expect(m.cpu.portIn(0x52)).toBe(0xFF);
    expect(m.memory.readByte(0x2000)).toBe(0xFF);
  });

  // The AY runs from half the CPU clock: 1.789772 MHz / (16 x 256) = 437 Hz.
  it.each([['sgm', 437], ['none', 0]] as const)('with %s fitted, AY tone 256 is heard at %i Hz', async (expansion, hz) => {
    m.loadROM(new Uint8Array(0x2000).fill(0x76));               // HALT
    m.setExpansion(expansion);
    for (const [reg, value] of [[0, 0x00], [1, 0x01], [7, 0x3E], [8, 0x0F]]) {
      m.cpu.portOut(0x50, reg);
      m.cpu.portOut(0x51, value);
    }
    // Any rate but the chips' own first guess: starting has to tell both of them.
    m.audio.sampleRate = 44100;
    await m.start();
    m.stop();
    const heard: number[] = [];
    m.audio.pushSample = (left: number) => { heard.push(left); };
    for (let i = 0; i < 60; i++) m.tick();
    let rises = 0;
    for (let i = 1; i < heard.length; i++) if (heard[i - 1] < 0 && heard[i] >= 0) rises++;
    const seconds = m.cpu.tStates / 3579545;
    expect(heard.length).toBeGreaterThan(40000);
    expect(Math.abs(rises / seconds - hz)).toBeLessThan(3);
  });
});
