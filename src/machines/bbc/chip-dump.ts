/**
 * The BBC Micro's chips for the debugger's `chip_state`: the 6845 CRTC, the
 * video ULA (with its palette and the screen it makes), the System and User
 * VIAs (the System VIA with the IC32 latch it drives), the SN76489 and the
 * uPD7002 ADC.
 *
 * Everything is read from the chips' own state, never through the bus, so a
 * dump clears no VIA flag and starts no conversion. Register meanings follow
 * the Advanced User Guide (sheila map, video ULA, IC32) and the chips' data
 * sheets (HD6845S, R6522, SN76489, uPD7002).
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import type { M6522 } from '@/cores/m6522.ts';
import { hex8, hex16 } from '@/utils/hex.ts';
import { BBC_SOUND_CLOCK } from './constants.ts';
import { bitmapMode, teletextAddr, wrapSubtract } from './bbc-video.ts';
import type { BbcMachine } from './bbc-machine.ts';

/** Acorn's own notation: & for hex. */
const hx = (v: number, digits = 2): string => `&${digits === 4 ? hex16(v) : hex8(v)}`;
/** A 10- or 12-bit value as three hex digits. */
const hx3 = (v: number): string => `&${v.toString(16).toUpperCase().padStart(3, '0')}`;
const bits = (v: number, n: number): string => `%${(v & ((1 << n) - 1)).toString(2).padStart(n, '0')}`;
const pad = (s: string, n: number): string => s.padEnd(n);

/** Physical colours 0-7 (the ULA's RGB lines). */
export const BBC_COLOUR_NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'] as const;

/** A physical colour 0-15: 8-15 flash between colour (n & 7) and its
 *  complement as the ULA's flash bit toggles. */
export function physicalColourName(p: number): string {
  const c = p & 7;
  return p & 8 ? `flashing ${BBC_COLOUR_NAMES[c]}/${BBC_COLOUR_NAMES[c ^ 7]}` : BBC_COLOUR_NAMES[c];
}

/** How many logical colours the ULA's control register gives (2, 4 or 16):
 *  the clock and characters-per-line bits, as the palette write decodes them. */
function logicalColours(ctrl: number): number {
  const cpl = (ctrl >> 2) & 3;
  const highClock = (ctrl & 0x10) !== 0;
  return highClock ? (cpl === 3 ? 2 : cpl === 2 ? 4 : 16) : (cpl === 1 ? 4 : 2);
}

// ── 6845 CRTC ──────────────────────────────────────────────────────────────

const R8_MODES = ['non-interlaced', 'interlace sync', 'non-interlaced', 'interlace sync and video'];
const SKEW = (n: number): string => (n === 3 ? 'off' : `${n} character${n === 1 ? '' : 's'}`);
const BLINK = ['steady', 'no cursor', 'blinking every 16 fields', 'blinking every 32 fields'];

function dumpCrtc(m: BbcMachine): string {
  const c = m.crtc;
  const r = c.regs;
  const vsyncWidth = (r[3] >> 4) || 16;
  const line = (n: number, name: string, meaning: string): string =>
    `R${pad(String(n), 2)} ${pad(name, 20)} ${hx(r[n])}  ${meaning}`;
  return [
    line(0, 'horizontal total', `${r[0] + 1} characters a line`),
    line(1, 'horizontal displayed', `${r[1]} characters`),
    line(2, 'hsync position', `character ${r[2]}`),
    line(3, 'sync widths', `hsync ${r[3] & 15} characters, vsync ${vsyncWidth} lines`),
    line(4, 'vertical total', `${r[4] + 1} character rows`),
    line(5, 'vertical adjust', `${r[5]} lines`),
    line(6, 'vertical displayed', `${r[6]} character rows`),
    line(7, 'vsync position', `row ${r[7]}`),
    line(8, 'interlace and skew', `${R8_MODES[r[8] & 3]}, display skew ${SKEW((r[8] >> 4) & 3)}, cursor skew ${SKEW((r[8] >> 6) & 3)}`),
    line(9, 'max raster', `${(r[9] & 0x1F) + 1} lines a row`),
    line(10, 'cursor start', `line ${r[10] & 0x1F}, ${BLINK[(r[10] >> 5) & 3]}`),
    line(11, 'cursor end', `line ${r[11] & 0x1F}`),
    `R12-13 display start        ${hx(c.displayStart, 4)}`,
    `R14-15 cursor address       ${hx(((r[14] & 0x3F) << 8) | r[15], 4)}`,
    `R16-17 light pen            ${hx(((r[16] & 0x3F) << 8) | r[17], 4)}`,
    `selected register R${c.selectedRegister}`,
    `beam: row ${c.rowCounter}, raster ${c.rasterAddress}, row address ${hx(c.rowAddress, 4)}` +
      `${c.inVerticalDisplay ? ', in the display' : ', in the border'}${c.vsyncActive ? ', in vsync' : ''}`,
    `frame: ${c.linesPerFrame()} lines`,
  ].join('\n');
}

// ── Video ULA ──────────────────────────────────────────────────────────────

/** The screen the CRTC and ULA make between them: mode, where it sits in RAM
 *  and how big it is. */
function screenLines(m: BbcMachine): string[] {
  const r = m.crtc.regs;
  const mode = m.video.screenMode(m);
  const start = m.crtc.displayStart;
  if (mode === 7) {
    const from = teletextAddr(start);
    return [
      'screen: mode 7 (teletext)',
      `        starts at ${hx(from, 4)}, ${r[1]} columns × ${r[6]} rows`,
    ];
  }
  const info = bitmapMode(mode);
  const pixelsPerByte = 8 / info.bpp;
  const wrap = wrapSubtract(m.ic32.c0, m.ic32.c1);
  // Each MA unit is an 8-byte column of one character row.
  let from = (start & 0x1FFF) << 3;
  if (start & 0x1000) from = (from - wrap) & 0x7FFF;
  const lines = r[6] * ((r[9] & 0x1F) + 1);
  const bytes = r[1] * r[6] * 8;
  return [
    `screen: mode ${mode}, ${r[1] * pixelsPerByte}×${lines} pixels, ${1 << info.bpp} colours`,
    `        starts at ${hx(from, 4)}, ${bytes} bytes (${hx(bytes, 4)}); ` +
      `hardware scroll wraps ${hx(0x8000 - wrap, 4)}-&7FFF`,
  ];
}

function dumpUla(m: BbcMachine): string {
  const ctrl = m.videoUlaControl;
  const cpl = [10, 20, 40, 80][(ctrl >> 2) & 3];
  const n = logicalColours(ctrl);
  const palette: string[] = [];
  for (let i = 0; i < n; i++) palette.push(`${pad(String(i), 2)} ${physicalColourName(m.palette[i])}`);
  const columns = n === 16 ? 4 : n;
  const width = Math.max(...palette.map(s => s.length)) + 2;
  const rows: string[] = [];
  for (let i = 0; i < palette.length; i += columns) rows.push('  ' + palette.slice(i, i + columns).map(s => pad(s, width)).join('').trimEnd());
  return [
    `&FE20 control ${hx(ctrl)}  CRTC clock ${ctrl & 0x10 ? '2 MHz' : '1 MHz'}, ${cpl} characters a line` +
      `${ctrl & 0x02 ? ', teletext' : ''}, flash ${ctrl & 0x01 ? 'second' : 'first'} colour, cursor bits ${bits(ctrl >> 5, 3)}`,
    `&FE21 palette last written ${hx(m.videoPaletteRegister)}`,
    ...screenLines(m),
    `palette (${n} logical colours${ctrl & 0x02 ? ', unused by teletext' : ''}):`,
    ...rows,
  ].join('\n');
}

// ── 6522 VIAs ──────────────────────────────────────────────────────────────

/** Interrupt flag names, bit 0 first, with what the BBC hangs on each pin. */
type PinNames = readonly [ca2: string, ca1: string, cb2: string, cb1: string];

function flagNames(v: number, pins: PinNames): string {
  const names = [
    `CA2 (${pins[0]})`, `CA1 (${pins[1]})`, 'SR', `CB2 (${pins[2]})`, `CB1 (${pins[3]})`, 'T2', 'T1',
  ];
  const set = names.filter((_, i) => v & (1 << i));
  return set.length > 0 ? set.join(', ') : 'none';
}

/** The VIAs run from the 1 MHz bus clock: a count is microseconds. */
function timer1(via: M6522): string {
  const free = (via.acr & 0x40) !== 0;
  // Free-running, T1 interrupts every latch + 2 cycles (R6522 data sheet).
  const every = free ? `, every ${via.t1Latch + 2} µs (${(1e6 / (via.t1Latch + 2)).toFixed(2)} Hz)` : '';
  const pb7 = via.acr & 0x80 ? ', drives PB7' : '';
  return `T1  counter ${hx(via.t1Counter, 4)}  latch ${hx(via.t1Latch, 4)}  ` +
    `${free ? 'free-running' : 'one-shot'}${via.t1Running ? '' : ', interrupt disarmed'}${every}${pb7}`;
}

function timer2(via: M6522): string {
  const mode = via.acr & 0x20 ? 'counting PB6 pulses' : 'one-shot';
  return `T2  counter ${hx(via.t2Counter, 4)}  latch ${hx(via.t2Latch & 0xFF)}  ${mode}${via.t2Running ? '' : ', interrupt disarmed'}`;
}

function dumpVia(via: M6522, base: number, ports: readonly [string, string], pins: PinNames, notes: string[]): string {
  const ifr = via.ifr & 0x7F;
  const ier = via.ier & 0x7F;
  return [
    `ORB ${hx(base, 4)} ${hx(via.orb)}  DDRB ${hx(via.ddrb)}  pins ${hx(via.peek(0))}  ${ports[1]}`,
    `ORA ${hx(base + 1, 4)} ${hx(via.ora)}  DDRA ${hx(via.ddra)}  pins ${hx(via.peek(1))}  ${ports[0]}`,
    ...notes,
    timer1(via),
    timer2(via),
    `ACR ${hx(via.acr)}  PCR ${hx(via.pcr)}  SR ${hx(via.sr)}`,
    `IFR ${hx(via.peek(13))}  ${flagNames(ifr, pins)}`,
    `IER ${hx(ier)}  ${flagNames(ier, pins)}`,
    via.irq ? 'IRQ asserted' : 'IRQ clear',
  ].join('\n');
}

function dumpSysVia(m: BbcMachine): string {
  const l = m.ic32;
  const wrap = wrapSubtract(l.c0, l.c1);
  const fire = (bit: number): string => (m.sysVia.portBInput & bit ? 'up' : 'down');
  return dumpVia(m.sysVia, 0xFE40,
    ['slow data bus: keyboard, sound, speech', 'IC32 latch (PB0-3), fire buttons (PB4-5), speech (PB6-7)'],
    ['keyboard', 'vsync', 'light pen', 'ADC end of conversion'],
    [
      `IC32: sound ${l.soundEnabled ? 'writing' : 'idle'}, keyboard ${l.keyboardScan ? 'auto-scan' : 'read by software'}, ` +
        `screen wrap ${wrap / 1024}K (C0 ${l.c0}, C1 ${l.c1}), caps lock ${l.capsLock ? 'on' : 'off'}, shift lock ${l.shiftLock ? 'on' : 'off'}`,
      `fire buttons: 1 ${fire(0x10)}, 2 ${fire(0x20)}`,
    ]);
}

function dumpUserVia(m: BbcMachine): string {
  return dumpVia(m.userVia, 0xFE60,
    ['printer port', 'user port'],
    ['printer strobe', 'printer acknowledge', 'user port', 'user port'],
    []);
}

// ── SN76489 ────────────────────────────────────────────────────────────────

const NOISE_RATES = ['clocked as tone period &010', 'clocked as tone period &020', 'clocked as tone period &040', 'clocked by tone 2'];

function volume(att: number): string {
  if (att === 15) return 'off';
  return `attenuation ${att} (${att === 0 ? 'full' : `−${att * 2} dB`})`;
}

function dumpPsg(m: BbcMachine): string {
  const p = m.psg;
  const lines: string[] = [];
  for (let ch = 0; ch < 3; ch++) {
    const n = p.tonePeriod[ch];
    // f = clock / (32 × N); a period of 0 counts as 1024 on the TI parts.
    const hz = BBC_SOUND_CLOCK / (32 * (n === 0 ? 0x400 : n));
    lines.push(`tone ${ch}  period ${hx3(n)}  ${hz.toFixed(1)} Hz  ${volume(p.attenuation[ch])}`);
  }
  const nc = p.noiseControl;
  lines.push(`noise   control ${hx(nc)}  ${nc & 4 ? 'white' : 'periodic'}, ${NOISE_RATES[nc & 3]}  ${volume(p.attenuation[3])}`);
  const reg = p.latchedRegister;
  const regName = reg === 7 ? 'noise volume' : reg === 6 ? 'noise control' : `tone ${reg >> 1} ${reg & 1 ? 'volume' : 'period'}`;
  lines.push(`latched register ${reg} (${regName})`);
  return lines.join('\n');
}

// ── uPD7002 ADC ────────────────────────────────────────────────────────────

function dumpAdc(m: BbcMachine): string {
  const a = m.adc;
  // The ADC's registers have no read side effects.
  const status = a.read(0);
  const result = ((a.read(1) << 4) | (a.read(2) >> 4)) & 0xFFF;
  const converting = (status & 0x80) !== 0;
  return [
    `&FEC0 status ${hx(status)}  channel ${status & 3}, ${status & 0x08 ? '12-bit' : '8-bit'}, ${converting ? 'converting' : 'done'}`,
    `&FEC1-2 result ${hx3(result)}`,
    `inputs: ${Array.from(a.inputs, (v, i) => `${i} ${hx3(v)}`).join('  ')}`,
  ].join('\n');
}

export function bbcChips(m: BbcMachine): ChipSection[] {
  const chips: ChipSection[] = [
    { name: 'crtc', description: 'The 6845 CRTC (&FE00): timing, display start, cursor and the beam', dump: () => dumpCrtc(m) },
    { name: 'ula', description: 'The video ULA (&FE20): clock, characters a line, flash, palette and the screen it makes', dump: () => dumpUla(m) },
    {
      name: 'sysvia',
      description: 'The System VIA (&FE40): keyboard, sound and speech bus, the IC32 latch, vsync, ADC and fire buttons',
      dump: () => dumpSysVia(m),
    },
  ];
  if (m.hasUserPort) {
    chips.push({ name: 'uservia', description: 'The User VIA (&FE60): printer and user ports', dump: () => dumpUserVia(m) });
  }
  chips.push({ name: 'psg', description: 'The SN76489 sound chip (written through the System VIA): three tones and noise', dump: () => dumpPsg(m) });
  if (m.hasUserPort) {
    chips.push({ name: 'adc', description: 'The uPD7002 ADC (&FEC0): joystick channels and conversion', dump: () => dumpAdc(m) });
  }
  return chips;
}
