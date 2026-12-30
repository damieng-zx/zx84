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

import type { I2cEeprom } from '@/cores/i2c-eeprom.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import { crtcLines } from '@/debug/chips/crtc-6845.ts';
import { ampersandHex } from '@/debug/chips/format.ts';
import { viaLines } from '@/debug/chips/m6522.ts';
import { sn76489Lines } from '@/debug/chips/sn76489.ts';
import { bitmapMode, teletextAddr, wrapSubtract } from './bbc-video.ts';
import { ACCCON_D, ACCCON_E, ACCCON_ITU, ACCCON_X, ACCCON_Y } from './bbc-memory.ts';
import type { BbcMachine } from './bbc-machine.ts';
import type { MasterClock } from './peripherals/master-clock.ts';
import type { Tube6502 } from './second-processor/tube-6502.ts';
import type { TubeZ80 } from './second-processor/tube-z80.ts';

/** Acorn's own notation: & for hex. */
const hx = ampersandHex;
/** A 10- or 12-bit value as three hex digits. */
const hx3 = (v: number): string => ampersandHex(v, 3);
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

const dumpCrtc = (m: BbcMachine): string => crtcLines(m.crtc, hx).join('\n');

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

function dumpSysVia(m: BbcMachine): string {
  const { compact, ic32: l } = m;
  const wrap = wrapSubtract(l.c0, l.c1);
  const fire = (bit: number): string => (m.sysVia.portBInput & bit ? 'up' : 'down');
  return viaLines(m.sysVia, {
    hex: hx, base: 0xFE40, clockHz: 1e6,
    ports: compact ? ['slow data bus: keyboard, sound', 'IC32 latch (PB0-3), EEPROM data and clock (PB4-5)']
      : ['slow data bus: keyboard, sound, speech', 'IC32 latch (PB0-3), fire buttons (PB4-5), speech (PB6-7)'],
    pins: ['keyboard', 'vsync', 'light pen', compact ? 'not connected' : 'ADC end of conversion'],
    notes: [
      `IC32: sound ${l.soundEnabled ? 'writing' : 'idle'}, keyboard ${l.keyboardScan ? 'auto-scan' : 'read by software'}, ` +
        `screen wrap ${wrap / 1024}K (C0 ${l.c0}, C1 ${l.c1}), caps lock ${l.capsLock ? 'on' : 'off'}, shift lock ${l.shiftLock ? 'on' : 'off'}`,
      ...(compact ? [] : [`fire buttons: 1 ${fire(0x10)}, 2 ${fire(0x20)}`]),
    ],
  }).join('\n');
}

function dumpUserVia(m: BbcMachine): string {
  return viaLines(m.userVia, {
    hex: hx, base: 0xFE60, clockHz: 1e6,
    ports: ['printer port', m.compact ? 'joystick: fire, left, down, up, right (PB0-4, low while held); mouse: left, middle, right button (PB0-2, low while held), X and Y direction (PB3-4)' : 'user port: AMX mouse X and Y direction (PB0, PB2), left, middle, right button (PB5-7, low while held)'],
    pins: ['printer strobe', 'printer acknowledge', 'mouse X step', 'mouse Y step'],
  }).join('\n');
}

// ── SN76489 ────────────────────────────────────────────────────────────────

const dumpPsg = (m: BbcMachine): string => sn76489Lines(m.psg, hx).join('\n');

// ── uPD7002 ADC ────────────────────────────────────────────────────────────

function dumpAdc(m: BbcMachine): string {
  const a = m.adc;
  const at = m.memory.master ? 0xFE18 : 0xFEC0;
  // The ADC's registers have no read side effects.
  const status = a.read(0);
  const result = ((a.read(1) << 4) | (a.read(2) >> 4)) & 0xFFF;
  const converting = (status & 0x80) !== 0;
  return [
    `${hx(at, 4)} status ${hx(status)}  channel ${status & 3}, ${status & 0x08 ? '12-bit' : '8-bit'}, ${converting ? 'converting' : 'done'}`,
    `${hx(at + 1, 4)}-${(at + 2 & 0xF).toString(16).toUpperCase()} result ${hx3(result)}`,
    `inputs: ${Array.from(a.inputs, (v, i) => `${i} ${hx3(v)}`).join('  ')}`,
  ].join('\n');
}

// ── B+ paging ──────────────────────────────────────────────────────────────

/** The B+'s PAL: what its two latches have in the map. */
function dumpPaging(m: BbcMachine): string {
  const { romsel, pagedRamOn, shadowOn } = m.memory;
  return [
    `&FE30 ROM ${romsel}${pagedRamOn ? ', paged RAM at &8000-&AFFF (the ROM shows at &B000-&BFFF)' : ', paged RAM out'}`,
    `&FE34 shadow mode ${shadowOn ? 'on: the screen is in shadow RAM, and VDU driver code sees it at &3000-&7FFF' : 'off'}`,
    `VDU driver code: &C000-&DFFF${pagedRamOn ? ' and &A000-&AFFF' : ''}`,
  ].join('\n');
}

// ── The Master ─────────────────────────────────────────────────────────────

/** The Master's two latches, and what they have in the map. */
function dumpMasterPaging(m: BbcMachine): string {
  const { romsel, romselByte, pagedRamOn, acccon } = m.memory;
  const set = (bit: number): boolean => (acccon & bit) !== 0;
  const lynne = set(ACCCON_X) ? 'all code sees it' : m.memory.shadowOn ? 'VDU driver code sees it'
    : set(ACCCON_E) ? 'no code sees it (E needs the VDU drivers, which HAZEL covers)' : 'no code sees it';
  return [
    `&FE30 ROMSEL ${hx(romselByte)}  ROM ${romsel}, ANDY ${pagedRamOn ? 'in at &8000-&8FFF' : 'out'}`,
    `&FE34 ACCCON ${hx(acccon)}  HAZEL ${set(ACCCON_Y) ? 'in at &C000-&DFFF' : 'out'}`,
    `LYNNE (&3000-&7FFF): ${lynne}; the screen is in ${set(ACCCON_D) ? 'LYNNE' : 'main RAM'}`,
    `Tube (&FEE0): ${set(ACCCON_ITU) ? 'the internal one' : 'the one on the connector'}`,
  ].join('\n');
}

/** The clock chip's time and the configuration in its RAM. */
function dumpClock(clock: MasterClock): string {
  const two = (v: number): string => String(v).padStart(2, '0');
  const { year, month, day, hour, min, sec } = clock.chip.getTime();
  return [
    `time ${two(year % 100)}-${two(month)}-${two(day)} ${two(hour)}:${two(min)}:${two(sec)}`,
    ...configurationRows(clock.ram),
  ].join('\n');
}

/** What `*CONFIGURE` has set, ten bytes to a row. */
function configurationRows(bytes: Uint8Array): string[] {
  const rows = ['configuration (*CONFIGURE):'];
  for (let at = 0; at < bytes.length; at += 10) {
    rows.push(`  ${pad(String(at), 3)}${Array.from(bytes.subarray(at, at + 10), v => hx(v)).join(' ')}`);
  }
  return rows;
}

function dumpEeprom(eeprom: I2cEeprom): string {
  return [eeprom.busy ? 'programming' : 'idle', ...configurationRows(eeprom.data)].join('\n');
}

// ── The Tube ───────────────────────────────────────────────────────────────

const registers6502 = ({ cpu }: Tube6502): string =>
  `PC ${hx(cpu.pc, 4)}  A ${hx(cpu.a)}  X ${hx(cpu.x)}  Y ${hx(cpu.y)}  S ${hx(cpu.sp)}  P ${hx(cpu.p)}`;

const registersZ80 = ({ cpu }: TubeZ80): string =>
  `PC ${hx(cpu.pc, 4)}  AF ${hx(cpu.af, 4)}  BC ${hx(cpu.bc, 4)}  DE ${hx(cpu.de, 4)}  HL ${hx(cpu.hl, 4)}` +
  `  IX ${hx(cpu.ix, 4)}  IY ${hx(cpu.iy, 4)}  SP ${hx(cpu.sp, 4)}`;

/** The Tube's flags and registers, and the CPU on its far side. */
function dumpTube(board: Tube6502 | TubeZ80): string {
  const { tube, romIn } = board;
  const names = ['Q', 'I', 'J', 'M', 'V', 'P'];
  const set = names.filter((_, bit) => (tube.flags >> bit) & 1);
  const { toParasite, toHost } = tube.waiting();
  return [
    `flags ${hx(tube.flags & 0x3F)}  ${set.length > 0 ? set.join(' ') : 'none set'}`,
    `bytes waiting for the second processor: ${toParasite.map((n, i) => `R${i + 1} ${n}`).join('  ')}`,
    `bytes waiting for the BBC:              ${toHost.map((n, i) => `R${i + 1} ${n}`).join('  ')}`,
    `second processor (${board.kind.toUpperCase()}): ${board.kind === 'z80' ? registersZ80(board) : registers6502(board)}` +
      `${tube.parasiteHeld ? ', held in reset' : ''}${romIn ? ', its ROM in the map' : ''}`,
    `its interrupts: IRQ ${tube.irq ? 'asserted' : 'clear'}, NMI ${tube.nmi ? 'asserted' : 'clear'}`,
  ].join('\n');
}

export function bbcChips(m: BbcMachine): ChipSection[] {
  const chips: ChipSection[] = [
    { name: 'crtc', description: 'The 6845 CRTC (&FE00): timing, display start, cursor and the beam', dump: () => dumpCrtc(m) },
    { name: 'ula', description: 'The video ULA (&FE20): clock, characters a line, flash, palette and the screen it makes', dump: () => dumpUla(m) },
    {
      name: 'sysvia',
      description: m.compact ? 'The System VIA (&FE40): keyboard and sound bus, the IC32 latch, vsync and the EEPROM'
        : 'The System VIA (&FE40): keyboard, sound and speech bus, the IC32 latch, vsync, ADC and fire buttons',
      dump: () => dumpSysVia(m),
    },
  ];
  if (m.hasUserPort) {
    chips.push({ name: 'uservia', description: 'The User VIA (&FE60): printer and user ports', dump: () => dumpUserVia(m) });
  }
  chips.push({ name: 'psg', description: 'The SN76489 sound chip (written through the System VIA): three tones and noise', dump: () => dumpPsg(m) });
  if (m.hasUserPort && !m.compact) {
    chips.push({ name: 'adc', description: `The uPD7002 ADC (${m.memory.master ? '&FE18' : '&FEC0'}): joystick channels and conversion`, dump: () => dumpAdc(m) });
  }
  if (m.memory.plus) {
    chips.push({ name: 'paging', description: 'The B+ memory PAL (&FE30, &FE34): ROM number, paged RAM and shadow mode', dump: () => dumpPaging(m) });
  }
  const { clock, eeprom, secondProcessor } = m;
  if (secondProcessor) {
    chips.push({ name: 'tube', description: 'The Tube ULA (&FEE0): its flags, what waits in each register, and the second processor beyond it', dump: () => dumpTube(secondProcessor) });
  }
  if (m.memory.master) {
    chips.push({ name: 'paging', description: 'The Master\'s ROMSEL and ACCCON (&FE30, &FE34): ROM number, ANDY, HAZEL and LYNNE', dump: () => dumpMasterPaging(m) });
  }
  if (clock) {
    chips.push({ name: 'clock', description: 'The MC146818 (on the System VIA): the time, and the configuration its battery keeps', dump: () => dumpClock(clock) });
  }
  if (eeprom) {
    chips.push({ name: 'eeprom', description: 'The PCD8572 EEPROM (on the System VIA): the configuration the machine keeps', dump: () => dumpEeprom(eeprom) });
  }
  return chips;
}
