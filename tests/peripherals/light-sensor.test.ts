/**
 * Light guns (Magnum Light Phaser, Cheetah Defender) and dk'tronics light pens.
 *
 * The bits and their senses come from disassembling the software that shipped
 * with them, not from this implementation:
 *
 *   Rookie 82B2      OUT (FFFD),0E : OUT (BFFD),20 : IN A,(FFFD) : AND 20   Z = trigger
 *   Rookie 841F      OUT (FFFD),0E : OUT (BFFD),10 : IN A,(FFFD) : AND 10   NZ = light
 *   Living Daylights A58E, BFB7   the same, but IN A,(BFFD)
 *   Billy the Kid    IN A,(FE) : CP BF, 140 times running = trigger; CP FF = light
 *   Billy the Kid    IN A,(1F) : AND 08, Z = trigger; AND 10, NZ = light;
 *                    fitted only if all 256 reads give 08, 10 or 18
 *   Missile Ground Zero F9BD  lights a block, looks once a line counting E down
 *                    from 8; the block lit at E = 8 is the one seen at E = 5
 *   Gunstick games   IN A,(EFFE) : bit 2 low = light, bit 0 low = trigger; Target
 *                    Plus counts 40 lit looks 69 T apart. Mike Gunner, Target Plus
 *                    and Space Smugglers first try IN A,(1F), and use bits 2 (light)
 *                    and 4 (trigger), high, if the answer is below 20
 *   dk'tronics v4.0 F636   HALT, a wait, then once a line IN B,(3F) : BIT 0,B, Z = light
 *   dk'tronics MK2/3 FA44  the same with IN B,(FE) : BIT 6,B, Z = light
 *   both                   narrow a lit strip from the right until the light goes, and
 *                          take 3 pixels off where it went: the pen sees 3 pixels away
 */

import { describe, it, expect } from 'vitest';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';
import { spectrumDescriptor } from '@/machines/spectrum/descriptor.ts';
import type { SettingsView } from '@/machines/machine.ts';
import type { SpectrumModel } from '@/models.ts';

function view(values: Record<string, unknown>): SettingsView {
  return { get<T>(key: string, fallback: T): T { return (key in values ? values[key] : fallback) as T; } };
}

/** A machine whose ROM is all RET: enough for an IM 1 interrupt to come back. */
function machine(model: SpectrumModel, gun: string, more: Record<string, unknown> = {}): Spectrum {
  const s = new Spectrum(model, null);
  s.loadROM(new Uint8Array(64 * 1024).fill(0xC9));
  s.applySettings(view({ 'light-sensor': gun, ...more }));
  s.reset();
  return s;
}

/** Point the gun at a pixel of the 256x192 display. */
function aim(s: Spectrum, x: number, y: number): void {
  s.services.input.lightSensor!.aim({
    x: (s.ula.borderLeft + x + 0.5) / s.ula.logicalWidth,
    y: (s.ula.borderTop + y + 0.5) / s.ula.screenHeight,
  });
}

const trigger = (s: Spectrum, on: boolean) => s.services.input.lightSensor!.trigger(on);

/** Paint a block of character cells with an attribute, the rest black. */
function paint(s: Spectrum, attr: number, col0 = 0, row0 = 0, cols = 32, rows = 24): void {
  for (let a = 0x5800; a < 0x5B00; a++) s.memory.writeByte(a, 0);
  for (let r = row0; r < row0 + rows; r++) {
    for (let c = col0; c < col0 + cols; c++) s.memory.writeByte(0x5800 + r * 32 + c, attr);
  }
}
const WHITE_PAPER = 0x38;

/**
 * Run a routine shaped like Rookie's: wait for the interrupt, then look at the
 * sensor about once a line and count the looks until it sees light. Returns the
 * count, or null when it gave up after 255. A gun's bit is set by light and a
 * pen's is cleared.
 *
 * `first` is code to run between the interrupt and the first look.
 */
function linesUntilLight(s: Spectrum, port: number, mask: number, first: number[] = [], litIs: 0 | 1 = 1): number | null {
  const lo = port & 0xFF, hi = port >> 8;
  const code = [
    0x31, 0x00, 0x90,             // LD SP,9000
    0x01, lo, hi,                 // LD BC,port
    0x1E, 0x00,                   // LD E,0
    0xFB, 0x76, 0xF3,             // EI : HALT : DI
    ...first,
    // look:
    0xED, 0x78,                   // IN A,(C)
    0xE6, mask,                   // AND mask
    litIs ? 0x20 : 0x28, 0x0D,    // JR NZ,seen (JR Z for a pen)
    0x16, 0x0B,                   // LD D,0B
    0x15, 0x20, 0xFD,             // DEC D : JR NZ,-3
    0x1C, 0x7B,                   // INC E : LD A,E
    0xFE, 0xFF,                   // CP FF
    0x20, 0xEF,                   // JR NZ,look
    0x18, 0x00,                   // JR seen
    // seen:
    0x7B, 0x32, 0x00, 0x88,       // LD A,E : LD (8800),A
    0x18, 0xFE,                   // JR $
  ];
  code.forEach((b, i) => s.memory.writeByte(0x8000 + i, b));
  s.memory.writeByte(0x8800, 0xAA);
  s.cpu.pc = 0x8000;
  s.cpu.im = 1;
  s.cpu.iff1 = s.cpu.iff2 = false;
  for (let i = 0; i < 4; i++) s.tick();
  const e = s.memory.readByte(0x8800);
  return e === 0xFF ? null : e;
}

/** Select AY register 14 and leave the port as the 128K ROM does: an output. */
function selectAux(s: Spectrum, latch: number, portIsOutput = true): void {
  s.cpu.portOut(0xFFFD, 7);
  s.cpu.portOut(0xBFFD, portIsOutput ? 0xFF : 0x3F);
  s.cpu.portOut(0xFFFD, 14);
  s.cpu.portOut(0xBFFD, latch);
}

describe('Gunstick', () => {
  it('on the Sinclair port pulls bit 2 low with light and bit 0 with the trigger', () => {
    const s = machine('zx48k', 'gunstick-sinclair');
    paint(s, WHITE_PAPER);
    expect(s.cpu.portIn(0xEFFE) & 0x01).toBe(0x01);
    trigger(s, true);
    expect(s.cpu.portIn(0xEFFE) & 0x01).toBe(0);
    aim(s, 128, 0);
    const high = linesUntilLight(s, 0xEFFE, 0x04, [], 0);
    aim(s, 128, 100);
    const low = linesUntilLight(s, 0xEFFE, 0x04, [], 0);
    expect(high).not.toBeNull();
    expect(low! - high!).toBeGreaterThan(80);
    expect(low! - high!).toBeLessThan(120);
    s.services.input.lightSensor!.aim(null);
    expect(linesUntilLight(s, 0xEFFE, 0x04, [], 0)).toBeNull();
  });

  it('on the Sinclair port leaves the other half rows and the Kempston port alone', () => {
    const s = machine('zx48k', 'gunstick-sinclair');
    trigger(s, true);
    expect(s.cpu.portIn(0xF7FE) & 0x1F).toBe(0x1F);
    // Nothing answers 1F: the games take any answer below 20 for a Kempston.
    expect(s.cpu.portIn(0x001F)).toBeGreaterThanOrEqual(0x20);
  });

  it('on a Kempston interface sets bit 2 with light and bit 4 with the trigger', () => {
    const s = machine('zx48k', 'gunstick-kempston');
    paint(s, WHITE_PAPER);
    expect(s.cpu.portIn(0x001F)).toBe(0x00);
    trigger(s, true);
    expect(s.cpu.portIn(0x001F)).toBe(0x10);
    aim(s, 128, 60);
    expect(linesUntilLight(s, 0x001F, 0x04)).not.toBeNull();
    s.services.input.lightSensor!.aim(null);
    expect(linesUntilLight(s, 0x001F, 0x04)).toBeNull();
  });

  it('sees nothing on black paper', () => {
    const s = machine('zx48k', 'gunstick-sinclair');
    paint(s, 0);
    aim(s, 128, 60);
    expect(linesUntilLight(s, 0xEFFE, 0x04, [], 0)).toBeNull();
  });
});

describe('light gun on the AUX socket (AY register 14)', () => {
  for (const output of [true, false]) {
    it(`bit 5 falls while the trigger is pulled, with the port an ${output ? 'output' : 'input'}`, () => {
      const s = machine('zx128k', 'magnum-aux');
      selectAux(s, 0x20, output);
      expect(s.cpu.portIn(0xFFFD) & 0x20).toBe(0x20);
      trigger(s, true);
      expect(s.cpu.portIn(0xFFFD) & 0x20).toBe(0);
    });
  }

  it('is told from an empty socket: Billy the Kid wants bits 5 and 4 to read 1 and 0', () => {
    const s = machine('zx128k', 'magnum-aux');
    selectAux(s, 0xFF);
    expect(s.cpu.portIn(0xFFFD) & 0x30).toBe(0x20);
    s.applySettings(view({ 'light-sensor': 'none' }));
    expect(s.cpu.portIn(0xFFFD) & 0x30).toBe(0x30);
  });

  it('leaves the other AY registers alone', () => {
    const s = machine('zx128k', 'magnum-aux');
    trigger(s, true);
    s.cpu.portOut(0xFFFD, 0);
    s.cpu.portOut(0xBFFD, 0xFF);
    expect(s.cpu.portIn(0xFFFD)).toBe(0xFF);
  });

  it('answers at 0xBFFD on the +2A and +3, whose data port can be read, and not on the 128K', () => {
    for (const model of ['zx128kplus2a', 'zx128kplus3'] as const) {
      const s = machine(model, 'magnum-aux');
      selectAux(s, 0x20);
      trigger(s, true);
      expect(s.cpu.portIn(0xBFFD) & 0x20, model).toBe(0);
    }
    const s = machine('zx128k', 'magnum-aux');
    selectAux(s, 0x20);
    trigger(s, true);
    expect(s.cpu.portIn(0xBFFD)).toBe(0xFF);   // write-only: the idle floating bus
  });
});

describe('light gun on the tape socket (port 0xFE bit 6)', () => {
  it('reads high until the trigger is pulled, then low', () => {
    const s = machine('zx48k', 'magnum-ear');
    expect(s.cpu.portIn(0xFEFE)).toBe(0xFF);
    trigger(s, true);
    expect(s.cpu.portIn(0xFEFE)).toBe(0xBF);
  });

  it('leaves the keyboard bits alone', () => {
    const s = machine('zx48k', 'magnum-ear');
    trigger(s, true);
    s.keyboard.setKey(0, 1, true);   // Z, on the 0xFE half-row
    expect(s.cpu.portIn(0xFEFE)).toBe(0xBD);
  });

  it('gives way to a tape that is playing', () => {
    const s = machine('zx48k', 'magnum-ear');
    s.loadTAP(new Uint8Array([3, 0, 0xFF, 0x00, 0xFF]));
    s.tape.rewind();
    s.tape.paused = false;
    s.tape.startPlayback();
    trigger(s, true);
    const seen = new Set<number>();
    for (let i = 0; i < 40; i++) {
      seen.add(s.cpu.portIn(0x7FFE) & 0x40);
      s.cpu.tStates += 1000;
    }
    expect([...seen].sort()).toEqual([0, 0x40]);   // the pilot tone's two levels
  });

  it('does not start the deck: Billy the Kid counts B down round 140 reads at 38 T', () => {
    const run = (gun: string): boolean => {
      const s = machine('zx48k', gun);
      s.loadTAP(new Uint8Array([3, 0, 0xFF, 0x00, 0xFF]));
      s.tape.rewind();
      s.tape.startPlayback();
      s.tape.paused = true;
      if (gun !== 'none') trigger(s, true);
      for (let b = 0x8C; b > 0; b--) {
        s.cpu.b = b;
        s.cpu.tStates += 38;
        s.cpu.portIn(0xFEFE);
      }
      return !s.tape.paused;
    };
    expect(run('none')).toBe(true);          // the same loop is taken for a loader
    expect(run('magnum-ear')).toBe(false);
  });
});

describe('light gun on the joystick port (0x1F)', () => {
  it('reads 0x08 at rest and 0x00 with the trigger pulled, whatever the joystick does', () => {
    const s = machine('zx48k', 'defender', { 'joy-p1': 'kempston' });
    s.services.input.joystick!.press('up', true, 'kempston', 0);
    expect(s.cpu.portIn(0x001F)).toBe(0x08);
    trigger(s, true);
    expect(s.cpu.portIn(0x001F)).toBe(0x00);
  });
});

describe('light sensor', () => {
  const wirings: [SpectrumModel, string, number, number][] = [
    ['zx128k', 'magnum-aux', 0xFFFD, 0x10],
    ['zx128kplus3', 'magnum-aux', 0xBFFD, 0x10],
    ['zx48k', 'magnum-ear', 0xFEFE, 0x40],
    ['zx48k', 'defender', 0x001F, 0x10],
  ];
  for (const [model, gun, port, mask] of wirings) {
    it(`${gun} on the ${model}: the count follows the line aimed at`, () => {
      const s = machine(model, gun);
      paint(s, WHITE_PAPER);
      selectAux(s, 0x10);
      trigger(s, true);
      const tpl = model === 'zx48k' ? 224 : 228;
      const firstLine = model === 'zx48k' ? 64 : 63;
      for (const y of [0, 40, 120, 191]) {
        aim(s, 128, y);
        const count = linesUntilLight(s, port, mask);
        // The looks are 231 T apart from the interrupt on (12+7+7+7+171+4+4+7+12).
        // The spot starts lighting a few lines above the aim point, or on the first
        // line of paper, and the answer comes three lines after that.
        const expected = (firstLine + y) * tpl / 231;
        expect(count, `aim line ${y}`).not.toBeNull();
        expect(count!, `aim line ${y}`).toBeGreaterThanOrEqual(expected - 5);
        expect(count!, `aim line ${y}`).toBeLessThanOrEqual(expected + 5);
      }
    });
  }

  it('answers three lines after a block lights up under the beam', () => {
    const s = machine('zx128k', 'magnum-aux');
    paint(s, 0);
    selectAux(s, 0x10);
    aim(s, 144, 100);
    // Lines are 235 T here, so 155 of them end near scan line 160: display line
    // 97, just inside the spot and in the character row that is lit.
    const count = linesUntilLight(s, 0xFFFD, 0x10, [
      0x16, 155,                    // LD D,155
      0xD5, 0x16, 0x0B,             // line: PUSH DE : LD D,0B
      0x15, 0x20, 0xFD,             // DEC D : JR NZ,-3
      0xD1, 0x00, 0x00, 0x00,       // POP DE : NOP x3
      0x00, 0x00, 0x15, 0x20, 0xF1, // NOP x2 : DEC D : JR NZ,line
      0x21, 0x92, 0x59,             // LD HL,5992: row 12, column 18
      0x3E, 0x7F,                   // LD A,7F
      0x77, 0x2B, 0x77, 0x2B, 0x77, // light columns 18, 17 and 16
    ]);
    expect(count).toBe(3);
  });

  it('sees only what it points at', () => {
    const s = machine('zx128k', 'magnum-aux');
    paint(s, WHITE_PAPER, 10, 10, 4, 4);   // pixels 80-111 each way
    selectAux(s, 0x10);
    const hit = (x: number, y: number): boolean => {
      aim(s, x, y);
      return linesUntilLight(s, 0xFFFD, 0x10) !== null;
    };
    expect(hit(96, 96)).toBe(true);
    expect(hit(64, 96)).toBe(false);
    expect(hit(128, 96)).toBe(false);
    expect(hit(96, 64)).toBe(false);
    expect(hit(96, 128)).toBe(false);
  });

  it('is dark on black, on dark colours and off the screen', () => {
    const s = machine('zx128k', 'magnum-aux');
    selectAux(s, 0x10);
    aim(s, 128, 96);
    paint(s, 0x00);
    expect(linesUntilLight(s, 0xFFFD, 0x10)).toBeNull();
    paint(s, 0x08);   // blue paper
    expect(linesUntilLight(s, 0xFFFD, 0x10)).toBeNull();
    paint(s, WHITE_PAPER);
    expect(linesUntilLight(s, 0xFFFD, 0x10)).not.toBeNull();
    s.services.input.lightSensor!.aim(null);
    expect(linesUntilLight(s, 0xFFFD, 0x10)).toBeNull();
  });

  it('works with the lowest accuracy setting, which draws a frame at its end', () => {
    const s = machine('zx128k', 'magnum-aux', { 'scanline-accuracy': 'low' });
    paint(s, WHITE_PAPER);
    selectAux(s, 0x10);
    aim(s, 128, 96);
    expect(linesUntilLight(s, 0xFFFD, 0x10)).not.toBeNull();
  });

  it('follows the aim with the border hidden', () => {
    const s = machine('zx128k', 'magnum-aux');
    s.ula.setBorderMode(0);
    paint(s, WHITE_PAPER, 0, 0, 2, 2);
    selectAux(s, 0x10);
    aim(s, 8, 8);
    expect(linesUntilLight(s, 0xFFFD, 0x10)).not.toBeNull();
    aim(s, 40, 8);
    expect(linesUntilLight(s, 0xFFFD, 0x10)).toBeNull();
  });
});

describe("dk'tronics light pens", () => {
  const PENS = [
    // The first pen answers 18 lines late, which its own calibration expects.
    { id: 'dktronics-port', port: 0x003F, mask: 0x01, delay: 0 },
    { id: 'dktronics-ear', port: 0x00FE, mask: 0x40, delay: 18 },
  ];
  const look = (s: Spectrum, port: number, mask: number) => linesUntilLight(s, port, mask, [], 0);

  for (const { id, port, mask, delay } of PENS) {
    it(`${id}: bit ${Math.log2(mask)} of port ${port.toString(16)} falls at the line pointed at, with no trigger`, () => {
      const s = machine('zx48k', id);
      paint(s, WHITE_PAPER);
      for (const y of [10, 40, 120, 160]) {
        aim(s, 128, y);
        const count = look(s, port, mask);
        // 224 T a line, 64 lines before the display, 231 T from look to look, and
        // the spot starts 3 lines above the point.
        const expected = (64 + y - 3 + delay) * 224 / 231;
        expect(count, `aim line ${y}`).not.toBeNull();
        expect(Math.abs(count! - expected), `aim line ${y}`).toBeLessThanOrEqual(2);
      }
    });

    it(`${id}: sees a lit edge 3 pixels away and not 4`, () => {
      const s = machine('zx48k', id);
      paint(s, WHITE_PAPER, 10, 5, 4, 14);   // pixels 80 to 111 across
      const seen = [76, 77, 114, 115].map((x) => {
        aim(s, x, 96);
        return look(s, port, mask) !== null;
      });
      expect(seen).toEqual([false, true, true, false]);
    });

    it(`${id}: reads all ones in the dark and away from the screen`, () => {
      const s = machine('zx48k', id);
      paint(s, 0);
      aim(s, 128, 96);
      expect(look(s, port, mask)).toBeNull();
      paint(s, WHITE_PAPER);
      s.services.input.lightSensor!.aim(null);
      expect(look(s, port, mask)).toBeNull();
      expect(s.cpu.portIn(port)).toBe(0xFF);
    });
  }

  it('the expansion port pen answers wherever A6 is low, as at 0x95, and nowhere else', () => {
    const s = machine('zx128kplus3', 'dktronics-port');   // no floating bus to confuse it
    paint(s, WHITE_PAPER);
    aim(s, 128, 96);
    expect(look(s, 0x0095, 0x01)).not.toBeNull();
    expect(look(s, 0x007F, 0x01)).toBeNull();
  });

  it('the expansion port pen leaves the Kempston joystick its port', () => {
    const s = machine('zx48k', 'dktronics-port', { 'joy-p1': 'kempston' });
    s.services.input.joystick!.press('up', true, 'kempston', 0);
    expect(s.cpu.portIn(0x001F)).toBe(0x08);
  });

  it('the EAR pen leaves the keyboard bits alone', () => {
    const s = machine('zx48k', 'dktronics-ear');
    s.keyboard.setKey(0, 1, true);   // Z, on the 0xFE half-row
    expect(s.cpu.portIn(0xFEFE)).toBe(0xFD);
  });

  it('the EAR pen gives way to a tape that is playing', () => {
    const s = machine('zx48k', 'dktronics-ear');
    s.loadTAP(new Uint8Array([3, 0, 0xFF, 0x00, 0xFF]));
    s.tape.rewind();
    s.tape.paused = false;
    s.tape.startPlayback();
    const seen = new Set<number>();
    for (let i = 0; i < 40; i++) {
      seen.add(s.cpu.portIn(0x7FFE) & 0x40);
      s.cpu.tStates += 1000;
    }
    expect([...seen].sort()).toEqual([0, 0x40]);
  });

  it('polling the EAR pen does not start a stopped tape', () => {
    const s = machine('zx48k', 'dktronics-ear');
    s.loadTAP(new Uint8Array([3, 0, 0xFF, 0x00, 0xFF]));
    s.tape.rewind();
    s.tape.startPlayback();
    s.tape.paused = true;
    paint(s, 0);
    aim(s, 128, 96);
    for (let i = 0; i < 5; i++) look(s, 0x00FE, 0x40);
    expect(s.tape.paused).toBe(true);
  });
});

describe('light gun trigger', () => {
  it('lasts long enough to be seen when tapped, and then lets go', () => {
    const s = machine('zx48k', 'defender');
    trigger(s, true);
    trigger(s, false);
    s.tick();
    expect(s.cpu.portIn(0x001F) & 0x08).toBe(0);
    for (let i = 0; i < 20; i++) s.tick();
    expect(s.cpu.portIn(0x001F) & 0x08).toBe(0x08);
  });

  it('stays pulled for as long as it is held', () => {
    const s = machine('zx48k', 'defender');
    trigger(s, true);
    for (let i = 0; i < 100; i++) s.tick();
    expect(s.cpu.portIn(0x001F) & 0x08).toBe(0);
  });
});

describe('which guns and pens a model takes', () => {
  const ids = (m: SpectrumModel) => (spectrumDescriptor(m).ui.lightSensorTypes ?? []).map(t => t.id);

  it('offers the AUX gun only where there is an AUX socket, and none on a Timex', () => {
    expect(ids('zx48k')).toEqual([
      'magnum-ear', 'defender', 'gunstick-sinclair', 'gunstick-kempston', 'dktronics-port', 'dktronics-ear',
    ]);
    expect(ids('zx128kplus3')).toEqual([
      'magnum-aux', 'magnum-ear', 'defender', 'gunstick-sinclair', 'gunstick-kempston', 'dktronics-port', 'dktronics-ear',
    ]);
    expect(ids('tc2048')).toEqual([]);
    expect(ids('ts2068')).toEqual([]);
  });

  it('leaves the gun out when the saved choice does not fit the model', () => {
    const s = machine('zx48k', 'magnum-aux');
    trigger(s, true);
    expect(s.cpu.portIn(0x001F)).toBe(0x00);   // the idle Kempston joystick
    expect(s.lightSensor.wiring).toBeNull();
  });
});
