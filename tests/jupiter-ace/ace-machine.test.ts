/**
 * JupiterAceMachine — ULA port behaviour, video rendering and the service
 * surface. Expected pixel/port values are derived from the Ace hardware
 * (MAME cantab/jupace.cpp): even ports decode as the ULA, EAR is bit 5,
 * and the screen file is a linear 32×24 char-code table with bit 7 inverse.
 */

import { describe, it, expect } from 'vitest';
import type { TapeBlock } from '@/media/tape/tap.ts';
import { createFrameIndicators } from '@/machines/machine.ts';
import { JupiterAceMachine } from '@/machines/jupiter-ace/ace-machine.ts';
import { ACE_T_PER_FRAME, ACE_CPU_CLOCK } from '@/machines/jupiter-ace/constants.ts';

function machine(): JupiterAceMachine {
  const m = new JupiterAceMachine('jupiter-ace', null);
  m.start = async () => {};   // headless: no AudioContext / rAF
  return m;
}

describe('JupiterAceMachine — construction', () => {
  it('exposes Ace geometry, clock and a deck-backed tape with no disk', () => {
    const m = machine();
    expect(m.kind).toBe('jupiter-ace');
    // 312 scanlines of 208T: the field's real length, not 3.25MHz/50Hz.
    expect(m.tStatesPerFrame).toBe(64_896);
    expect(m.cpuClockHz).toBe(3_250_000);
    expect(m.frameWidth).toBe(320);
    expect(m.frameHeight).toBe(240);
    expect(m.services.tape).not.toBeNull();
    expect(m.services.disks).toBeNull();
    expect(m.services.roms.cartridge).toBeNull();
    // The deck plays 3.5MHz-referenced pulses on a 3.25MHz CPU.
    expect(m.tape.pulseScale).toBeCloseTo(ACE_CPU_CLOCK / 3_500_000, 10);
    m.destroy();
  });

  it('descriptor: monochrome 320×240 text screen, deck tape, honest capability flags', () => {
    const m = machine();
    const d = m.descriptor;
    expect(d.cpuFamily).toBe('z80');
    expect(d.screen).toEqual({
      width: 320, height: 240, pixelAspectX: 1,
      activeWidth: 256, activeHeight: 192,
      borderLeft: 32, borderTop: 24,
    });
    expect(d.ui.tape).toBe('deck');
    expect(d.ui.beeper).toBe(true);
    expect(d.ui.mouseTypes).toEqual([]);
    expect(d.ui.statusLeds).toEqual(['kbd', 'ear', 'load', 'beep', 'text']);
    m.destroy();
  });
});

describe('JupiterAceMachine — ULA port 0xFE', () => {
  it('an idle keyboard read returns 0xFF (rows 0x1F + floating bits 5-7 high)', () => {
    const m = machine();
    expect(m.cpu.portInHandler!(0xFEFE)).toBe(0xFF);
    m.destroy();
  });

  it('a pressed key pulls its bit low, other bits float high', () => {
    const m = machine();
    m.keyboard.handleKeyEvent('KeyZ', true);
    // Row 0 bit 2 low: 0xFB | 0xC0 | (idle EAR → 0x20) = 0xFB.
    expect(m.cpu.portInHandler!(0xFEFE)).toBe(0xFB);
    m.destroy();
  });

  it('an EAR-only read (high byte 0xFF) selects no keyboard row', () => {
    const m = machine();
    m.keyboard.handleKeyEvent('KeyZ', true);
    expect(m.cpu.portInHandler!(0xFFFE)).toBe(0xFF);
    m.destroy();
  });

  it('odd ports read open bus (0xFF)', () => {
    const m = machine();
    expect(m.cpu.portInHandler!(0x0001)).toBe(0xFF);
    expect(m.cpu.portInHandler!(0x00FF)).toBe(0xFF);
    m.destroy();
  });

  it('any OUT sets the buzzer and any IN clears it, whatever the data', () => {
    // The buzzer is a flip-flop on the bus access, not a data bit: the ROM's
    // BEEP loop writes A = D (its own countdown's high byte) and gets a tone
    // purely from alternating OUT and IN.
    const m = machine();
    m.cpu.portOutHandler!(0xFE, 0x00);   // no bit 4, no bit 3
    expect(m.ula.buzzerBit).toBe(1);
    expect(m.ula.micBit).toBe(0);
    m.cpu.portInHandler!(0xFEFE);
    expect(m.ula.buzzerBit).toBe(0);
    m.destroy();
  });

  it('OUT bit 3 drives the MIC/save output', () => {
    // The SAVE routine shapes the tape waveform by writing 0x00 / 0x08.
    const m = machine();
    m.cpu.portOutHandler!(0xFE, 0x08);
    expect(m.ula.micBit).toBe(1);
    m.cpu.portOutHandler!(0xFE, 0x00);
    expect(m.ula.micBit).toBe(0);
    m.destroy();
  });
});

describe('JupiterAceMachine — video', () => {
  it('renders the glyph of the screen-file char code, ink on paper', () => {
    const m = machine();
    // Cell (0,0): char code 65, glyph row 0 = 0xFF (all ink).
    m.memory.getVram()[0] = 65;
    m.memory.getCharRam()[65 * 8 + 0] = 0xFF;
    m.tick();
    const px = m.pixels;
    // Active area origin = (borderLeft=32, borderTop=24); glyph row 0 covers
    // screen scanline 24, first ink pixel at x = 32.
    const ink = (24 * 320 + 32) * 4;
    expect(px[ink + 3]).toBe(255);   // opaque
    expect(px[ink]).toBe(0);         // black ink
    // Paper: the pixel right after the cell (x = 40) stays white.
    const paper = (24 * 320 + 40) * 4;
    expect(px[paper]).toBe(255);
    // Glyph rows 1-7 are 0x00 → paper inside the cell below the first line.
    const below = (25 * 320 + 32) * 4;
    expect(px[below]).toBe(255);
    m.destroy();
  });

  it('char code bit 7 renders the glyph inverted', () => {
    const m = machine();
    m.memory.getVram()[1] = 65 | 0x80;
    m.memory.getCharRam()[65 * 8 + 0] = 0xFF;
    m.tick();
    const px = m.pixels;
    // Inverted: glyph 0xFF becomes 0x00 → the whole cell renders paper.
    const x = (24 * 320 + 40) * 4;   // cell (0,1) starts at x = 40
    expect(px[x]).toBe(255);
    expect(px[x + 1]).toBe(255);
    m.destroy();
  });

  it('the border is paper-white outside the active area', () => {
    const m = machine();
    m.tick();
    const px = m.pixels;
    expect(px[0]).toBe(255);                       // top-left corner
    expect(px[(10 * 320 + 10) * 4]).toBe(255);     // border, above active area
    m.destroy();
  });

  it('burns one frame budget of T-states per tick', () => {
    const m = machine();
    const before = m.cpu.tStates;
    m.tick();
    expect(m.cpu.tStates).toBeGreaterThanOrEqual(before + ACE_T_PER_FRAME);
    m.destroy();
  });
});

describe('JupiterAceMachine — frame probe', () => {
  it('reports tape transport and activity without allocating', () => {
    const m = machine();
    m.cpu.portOutHandler!(0xFE, 0x10);  // buzzer toggle recorded in this frame's activity
    const out = {
      keyboard: -1, joystick: -1, mouse: -1, tapeIn: -1, tapeLoad: -1,
      beeper: -1, psg: -1, videoFx: -1, disk: -1,
      tapeTurbo: true, tapeLoaded: false, tapePlaying: false, tapePaused: false,
      tapeFinished: false, tapePosition: -1, casBlock: 0, fastRomLoading: true,
      tracingActive: true,
      driveLed: new Int8Array(4).fill(0),
      driveTrack: new Int16Array(4),
      driveSector: new Int16Array(4).fill(0),
      driveDirty: new Uint8Array(4),
      formattedSlot: 0,
      mdvMotorMask: -1, mdvCount: -1, mdvSector: new Int16Array(8),
      floppySlot: 0, floppyMotor: true, floppyTrack: 0, floppyProfile: 0,
    };
    m.services.probe.sample(out);
    expect(out.beeper).toBe(1);        // buzzer toggled this frame
    expect(out.tapeLoaded).toBe(false);
    expect(out.tapePlaying).toBe(false);
    // Fresh deck: `paused` is only set by a mount — nothing is mounted here.
    expect(out.tapePaused).toBe(false);
    expect(out.driveLed[0]).toBe(-1);  // no drives: slot absent
    expect(out.floppySlot).toBe(-1);
    expect(out.casBlock).toBe(-1);
    m.destroy();
  });
});

describe('JupiterAceMachine — RAM pack option', () => {
  function viewOf(value: string | undefined): { get<T>(_k: string, fallback: T): T } {
    return { get<T>(_k: string, fallback: T): T { return (value as T) ?? fallback; } };
  }

  it('prepare() defaults to the official 48K RAM pack (51K total)', () => {
    const m = machine();
    m.prepare!(viewOf(undefined));
    expect(m.memory.ramPackKB).toBe(48);
    m.memory.writeByte(0xFFFF, 0x42);
    expect(m.memory.readByte(0xFFFF)).toBe(0x42);
    m.destroy();
  });

  it("prepare() maps the 16K pack's 0x4000-0x7FFF window", () => {
    const m = machine();
    m.prepare!(viewOf('16k'));
    expect(m.memory.ramPackKB).toBe(16);
    m.memory.writeByte(0x7FFF, 0x42);
    expect(m.memory.readByte(0x7FFF)).toBe(0x42);
    m.memory.writeByte(0x8000, 0x42);
    expect(m.memory.readByte(0x8000)).toBe(0xFF);
    m.destroy();
  });

  it("prepare() leaves a 'none' machine at stock 3K", () => {
    const m = machine();
    m.prepare!(viewOf('none'));
    expect(m.memory.ramPackKB).toBe(0);
    m.memory.writeByte(0x4000, 0x42);
    expect(m.memory.readByte(0x4000)).toBe(0xFF);
    m.destroy();
  });

  it('the RAM dump grows with the fitted pack', () => {
    const m = machine();
    m.prepare!(viewOf('48k'));
    expect(m.ramExportBytes().data.length).toBe(0xC00 + 0xC000);
    m.destroy();
  });

  it('re-pumping the settings does not wipe the pack', () => {
    // Every pane change pushes a fresh SettingsView through applySettings —
    // the volume slider does it on each drag step. Anything the user has
    // loaded into the pack has to survive that.
    const packView = (pack: string) => ({
      get<T>(key: string, fallback: T): T { return key === 'ace-ram-pack' ? (pack as T) : fallback; },
    });
    const m = machine();
    m.prepare!(packView('48k'));
    m.memory.writeByte(0x8000, 0x42);
    m.applySettings(packView('48k'));
    expect(m.memory.readByte(0x8000)).toBe(0x42);
    m.destroy();
  });
});

describe('JupiterAceMachine — tape turbo', () => {
  /** A minimal deck block so `tape.loaded` is true and advance() has work. */
  function deckBlock(): TapeBlock {
    return {
      kind: 'data', flag: 0xFF, data: new Uint8Array(64),
      pause: 1000, pilotPulse: 2168, syncPulse1: 667, syncPulse2: 735,
      bit0Pulse: 855, bit1Pulse: 1710, pilotCount: 3223, usedBits: 8, source: 'tap',
    };
  }

  it('stays paced when no tape is loading', () => {
    const m = machine();
    m.tick();
    expect(m.tapeTurboActive).toBe(false);
    m.destroy();
  });

  it('engages turbo while the loader consumes the tape, and the probe reports it', () => {
    const m = machine();
    m.tape.blocks = [deckBlock()];
    m.tape.playing = true;
    m.tape.paused = false;
    m.loaderDetector.loaderActive = true;  // the ROM is polling the EAR
    m.tick();
    expect(m.tapeTurboActive).toBe(true);
    const out = createFrameIndicators();
    m.services.probe.sample(out);
    expect(out.tapeTurbo).toBe(true);
    m.destroy();
  });

  it('a user stop overrides turbo even while the loader polls', () => {
    const m = machine();
    m.tape.blocks = [deckBlock()];
    m.loaderDetector.loaderActive = true;
    m.loaderDetector.userOverride = true;  // user pressed stop
    m.tick();
    expect(m.tapeTurboActive).toBe(false);
    m.destroy();
  });

  it('reset clears the turbo state', () => {
    const m = machine();
    m.tape.blocks = [deckBlock()];
    m.tape.playing = true;
    m.loaderDetector.loaderActive = true;
    m.tick();
    expect(m.tapeTurboActive).toBe(true);
    m.reset();
    expect(m.tapeTurboActive).toBe(false);
    m.destroy();
  });
});

describe('JupiterAceMachine — the /INT window', () => {
  /**
   * A ROM that masks interrupts until the ULA asserts /INT, burns `nops` × 4T
   * more, then re-enables them — the shape any DI stretch makes. /INT goes
   * low when the active area ends, 192 × 208T = 39936T into the field, so a
   * 1536 × 26T countdown (plus 22T of set-up) masks right up to it. It spins
   * on a JR -2 afterwards so execution can never fall through to 0x0038 and
   * fake a serviced interrupt.
   */
  function romWithDiStretch(nops: number): Uint8Array {
    const rom = new Uint8Array(0x2000);
    let p = 0x0100;
    rom[p++] = 0xED; rom[p++] = 0x56;                 // IM 1          8T
    rom[p++] = 0xF3;                                  // DI            4T
    rom[p++] = 0x01; rom[p++] = 0x00; rom[p++] = 0x06; // LD BC,1536  10T
    rom[p++] = 0x0B;                                  // DEC BC        6T
    rom[p++] = 0x78;                                  // LD A,B        4T
    rom[p++] = 0xB1;                                  // OR C          4T
    rom[p++] = 0x20; rom[p++] = 0xFB;                 // JR NZ,-5  12T/7T
    for (let i = 0; i < nops; i++) rom[p++] = 0x00;   // NOP (4T each)
    rom[p++] = 0xFB;                                  // EI
    rom[p++] = 0x18; rom[p++] = 0xFE;                 // JR -2
    return rom;
  }

  /** Did the frame's interrupt reach the IM 1 vector at 0x0038? */
  function servicedInterrupt(nops: number): boolean {
    const m = machine();
    m.loadROM(romWithDiStretch(nops));
    m.reset();
    m.cpu.pc = 0x0100;
    let serviced = false;
    m.onTrap = (pc: number) => { if (pc === 0x0038) serviced = true; return false; };
    m.tick();
    m.destroy();
    return serviced;
  }

  it('serves the interrupt after a DI stretch far longer than a 26T pulse', () => {
    // 200 NOPs = 800T of masked interrupts before EI. The ULA holds /INT low
    // across the eight sync scanlines (1664T), so this is still served —
    // under the old 26T pulse it was lost until the next field.
    expect(servicedInterrupt(200)).toBe(true);
  });

  it('loses the interrupt once the CPU masks it past the whole window', () => {
    // 500 NOPs = 2000T, past 1664T: /INT has been released, so this field's
    // interrupt is gone rather than being held pending forever.
    expect(servicedInterrupt(500)).toBe(false);
  });

  it('asserts /INT after the 192 active scanlines, not at the top of the field', () => {
    // MAME raises the Ace IRQ at scanline 248, right below its 56..247 display
    // window: the frame interrupt follows the active area.
    const m = machine();
    const rom = new Uint8Array(0x2000);
    rom.set([0xED, 0x56, 0xFB, 0x18, 0xFE], 0x0100);   // IM 1; EI; JR -2
    m.loadROM(rom);
    m.reset();
    m.cpu.pc = 0x0100;
    let takenAt = -1;
    const start = m.cpu.tStates;
    m.onTrap = (pc: number) => { if (pc === 0x0038 && takenAt < 0) takenAt = m.cpu.tStates - start; return false; };
    m.tick();
    m.destroy();
    // Line 192 starts at 39936T; the JR in flight (12T) and IM 1 ack (13T)
    // bound how late the vector can be reached.
    expect(takenAt).toBeGreaterThanOrEqual(39_936);
    expect(takenAt).toBeLessThanOrEqual(39_936 + 12 + 13);
  });

  it('reads 20h off the bus in interrupt mode 2, as Valkyr needs', () => {
    // MAME Testers 8916: a real Ace has 20h there after a reset and a LOAD.
    // With I = 3Dh the vector is the word at 3D20h; 3DFFh is what an idle bus
    // of FFh would have read.
    const m = machine();
    const rom = new Uint8Array(0x2000);
    rom.set([0x3E, 0x3D, 0xED, 0x47, 0xED, 0x5E, 0xFB, 0x18, 0xFE], 0x0100); // LD A,3Dh; LD I,A; IM 2; EI; JR -2
    m.loadROM(rom);
    m.reset();
    m.cpu.pc = 0x0100;
    m.memory.writeByte(0x3D20, 0x00); m.memory.writeByte(0x3D21, 0x03);
    m.memory.writeByte(0x3DFF, 0x00); m.memory.writeByte(0x3E00, 0x04);
    let vector = -1;
    m.onTrap = (pc: number) => { if (pc >= 0x0300 && vector < 0) vector = pc; return false; };
    m.tick();
    m.destroy();
    expect(vector).toBe(0x0300);
  });
});

describe('JupiterAceMachine — loader-detector auto-start', () => {
  /** A deck block so the tape has something to play. */
  function deckBlock(): TapeBlock {
    return {
      kind: 'data', flag: 0xFF, data: new Uint8Array(64),
      pause: 1000, pilotPulse: 2166, syncPulse1: 647, syncPulse2: 852,
      bit0Pulse: 863, bit1Pulse: 1713, pilotCount: 1024, usedBits: 8, source: 'tap',
    };
  }

  it('tells the loader detector about every transport change', () => {
    const m = machine();
    let changes = 0;
    m.loaderDetector.onTapePlayStateChange = () => { changes++; };
    m.tape.blocks = [deckBlock()];
    m.tape.startPlayback();
    expect(changes).toBe(1);
    m.tape.stopPlayback();
    expect(changes).toBe(2);
    m.destroy();
  });

  it('clears the ULA tape input when the deck stops', () => {
    const m = machine();
    m.tape.blocks = [deckBlock()];
    m.tape.startPlayback();
    m.ula.tapeActive = true;
    m.ula.tapeEarBit = 1;
    m.tape.stopPlayback();
    // Nothing may sample a stale EAR level after the deck has stopped.
    expect(m.ula.tapeActive).toBe(false);
    m.destroy();
  });

  it('starts the deck from the current T-state, not the top of the frame', () => {
    const m = machine();
    m.tape.blocks = [deckBlock()];
    m.tape.startPlayback();
    m.tape.paused = true;        // mounted: motor running, pause held
    // runFrame stamps tapeLastAdvanceT at the top of each frame, and nothing
    // advances the deck while it is paused — so by mid-frame it is stale.
    m.cpu.tStates = 60_000;
    m.tapeLastAdvanceT = 0;
    // The ROM's edge loop polls ~59T apart with B counting through.
    for (let i = 0; i < 12 && m.tape.paused; i++) {
      m.cpu.tStates += 59;
      m.cpu.b = (m.cpu.b - 1) & 0xFF;
      m.cpu.portInHandler!(0xFEFE);
    }
    expect(m.tape.paused).toBe(false);                   // the detector started it
    expect(m.tapeLastAdvanceT).toBe(m.cpu.tStates);      // no frame of catch-up
    m.destroy();
  });
});

describe('JupiterAceMachine — debug surface', () => {
  it('reads the screen file back as text via the MCP ocr hook', () => {
    const m = machine();
    const vram = m.memory.getVram();
    const hello = 'OK';
    for (let i = 0; i < hello.length; i++) vram[i] = hello.charCodeAt(i);
    const text = m.ocrScreenForMcp();
    // The first line names the grid, as every machine's ocr hook does.
    expect(text.split('\n')[0]).toBe('[32x24]');
    expect(text.split('\n')[1]).toBe(hello);
    m.destroy();
  });

  it('exposes memory regions for the Memory pane', () => {
    const m = machine();
    expect(m.resolveMemoryRegion('vram')).toEqual({ data: m.memory.getVram(), baseAddr: 0x2400 });
    expect(m.resolveMemoryRegion('nonsense')).toBeNull();
    m.destroy();
  });
});
