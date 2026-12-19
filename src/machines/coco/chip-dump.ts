/**
 * The Color Computer's chips for the debugger's `chip_state`: the SAM, the
 * VDG, the two PIAs with what each line is wired to on this board, the
 * analogue board (DAC, multiplexer, joystick comparator), the cassette, the
 * FD-500 when it is in the cartridge port, and on the CoCo 3 the GIME's
 * registers, its MMU and its palette.
 *
 * Everything is read from the chips' own state, never through the bus: a PIA
 * data read would clear its interrupt flags, a WD179x status read its INTRQ,
 * and a GIME $FF92/$FF93 read its pending interrupts. The wiring follows the
 * CoCo technical reference and Lomont's hardware programming guide, as
 * coco-machine.ts, analog.ts, fd500.ts and gime.ts set it out.
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { setBits, type HexFormat } from '@/debug/chips/format.ts';
import { piaLines } from '@/debug/chips/m6820.ts';
import { wd179xLines } from '@/debug/chips/wd179x.ts';
import type { CocoMachine } from './coco-machine.ts';
import type { Coco3Machine } from './coco3-machine.ts';
import { DSKREG_DENSITY, DSKREG_DRIVE3, DSKREG_HALT, DSKREG_MOTOR } from './fd500.ts';

/** Motorola notation: $3F. */
const hx: HexFormat = (v, digits = 2) => '$' + (v >>> 0).toString(16).toUpperCase().padStart(digits, '0');
const onOff = (v: boolean): string => (v ? 'on' : 'off');

/** The SAM's V2-V0 display modes (the VDG must be set to match). */
const SAM_MODES = [
  'alphanumerics / semigraphics 4 (32 bytes a row, 12 lines)',
  '64x64 (16 bytes a row, 3 lines)',
  '128x64 4-colour (32 bytes, 3 lines)',
  '128x96 2-colour (16 bytes, 2 lines)',
  '128x96 4-colour (32 bytes, 2 lines)',
  '128x192 2-colour (16 bytes, 1 line)',
  '128x192 4-colour / 256x192 2-colour (32 bytes, 1 line)',
  'DMA (no display fetch)',
] as const;
const SAM_RATES = [
  '0.89 MHz everywhere',
  'address-dependent: 1.79 MHz for $8000-$FEFF and $FF20-$FFFF, 0.89 MHz for RAM below $8000 and $FF00-$FF1F',
  '1.79 MHz everywhere (RAM refresh stops on a CoCo 1/2)',
  '1.79 MHz everywhere (RAM refresh stops on a CoCo 1/2)',
] as const;
const SAM_SIZES = ['4K', '16K', '64K dynamic', '64K static'] as const;
/** The multiplexer's four sources, by SEL1 + 2*SEL2: sound and joystick sides. */
const MUX_SOUND = ['the DAC', 'the cassette input', 'the cartridge sound line', 'nothing'] as const;
const MUX_STICK = ['right joystick X', 'right joystick Y', 'left joystick X', 'left joystick Y'] as const;
/** The GIME's interrupt sources, bit 0 first. */
const GIME_INTS = ['cartridge (EI0)', 'keyboard (EI1)', 'serial (EI2)', 'vertical border (VBORD)', 'horizontal border (HBORD)', 'timer (TMR)'] as const;
const LPR = ['1', '2', '3', '8', '9', '10', '11', 'infinite'] as const;
const GRAPHICS_BYTES = [16, 20, 32, 40, 64, 80, 128, 160] as const;
const LPF = ['192 lines', '200 lines', '192 lines (LPF 10, not documented)', '225 lines'] as const;
const CRES = ['2 colours', '4 colours', '16 colours', '16 colours (CRES 11, not documented)'] as const;
const ROM_MAPS = ['16K internal + 16K cartridge', '16K internal + 16K cartridge', '32K internal', '32K cartridge'] as const;

function dumpSam(m: CocoMachine): string {
  const s = m.sam;
  const coco3 = m.model === 'coco3';
  const lines = [
    `register ${hx(s.reg, 4)} (set and cleared a bit at a time through $FFC0-$FFDF)`,
    `V2-V0 ${s.v}: ${SAM_MODES[s.v]}`,
    `F6-F0 ${hx(s.f)}: display offset ${hx(s.displayBase, 4)}${coco3 ? ' (added to the GIME\'s video start in the CoCo 1/2 modes)' : ''}`,
    `R1-R0 ${s.r}: ${coco3 ? `CPU at ${(s.r & 2) !== 0 ? '1.79' : '0.89'} MHz (the GIME follows R1 only)` : SAM_RATES[s.r]}`,
    `TY ${s.ty ? 1 : 0}: ${s.ty ? 'all RAM (map type 1)' : 'ROM at $8000-$FEFF (map type 0)'}`,
  ];
  if (!coco3) {
    lines.push(
      `M1-M0 ${s.m}: ${SAM_SIZES[s.m]} memory`,
      `P1 ${s.p1 ? 1 : 0}: ${s.p1 ? 'page #1 (the upper 32K) in $0000-$7FFF' : 'page #0'}`,
    );
  } else {
    lines.push('M1-M0 and P1 are ignored: the GIME\'s MMU maps the memory');
  }
  return lines.join('\n');
}

function dumpVdg(m: CocoMachine): string {
  const v = m.vdg;
  const coco3 = m.model === 'coco3';
  const pins = m.pia1.outputPins(1);
  const lines = [
    `$FF22 PB7-PB3 ${hx(pins & 0xF8)}: A/G ${v.ag ? 1 : 0}, GM2-GM0 ${v.gm}, CSS ${v.css ? 1 : 0}`,
    `mode: ${v.modeName}${v.ag ? `, colour set ${v.css ? 1 : 0}` : `, ${v.css ? 'orange' : 'green'} text`}`,
    'character pins from each byte: bit 7 AS (semigraphics), bit 6 INV; INT/EXT is GM0',
  ];
  if (coco3) {
    lines.push(
      (m as Coco3Machine).gime.cocoMode
        ? 'the GIME draws this mode itself (INIT0 bit 7 set), with its own font; GM0 set gives lower case for $00-$1F'
        : 'not shown: the GIME is in a CoCo 3 mode (INIT0 bit 7 clear)',
    );
  }
  return lines.join('\n');
}

function dumpPia0(m: CocoMachine): string {
  return piaLines(m.pia0, {
    hex: hx, base: 0xFF00,
    ports: ['PA0-PA6 keyboard rows (PA0/PA1 also the fire buttons), PA7 the joystick comparator',
      'PB0-PB7 keyboard columns (strobed low)'],
    lines: ['HS, horizontal sync', 'SEL1, multiplexer select', 'FS, field sync', 'SEL2, multiplexer select'],
  }).join('\n');
}

function dumpPia1(m: CocoMachine): string {
  return piaLines(m.pia1, {
    hex: hx, base: 0xFF20,
    ports: ['PA2-PA7 the DAC, PA1 RS-232 out, PA0 the cassette input',
      'PB3-PB7 the VDG mode, PB2 RAM size sense, PB1 single-bit sound, PB0 RS-232 in'],
    lines: ['RS-232 carrier detect', 'cassette motor relay', 'CART, the cartridge interrupt', 'SNDEN, sound enable'],
  }).join('\n');
}

function dumpAnalog(m: CocoMachine): string {
  const sel = m.muxSelect;
  const dac = m.dacCode;
  const snden = m.pia1.cb2;
  return [
    `DAC ${dac} of 63 (${hx(dac)}), about ${(dac * 5 / 63).toFixed(2)} V`,
    `multiplexer channel ${sel} (SEL1 ${sel & 1}, SEL2 ${(sel >> 1) & 1}): sound from ${MUX_SOUND[sel]}, comparator on the ${MUX_STICK[sel]}`,
    `SNDEN ${onOff(snden)}: ${snden ? `${MUX_SOUND[sel]} plays` : 'the multiplexer\'s sound is muted'}; single-bit sound (PB1) ` +
      ((m.pia1.ddrb & 0x02) === 0 ? 'off (PB1 is an input)' : (m.pia1.outputPins(1) & 0x02) !== 0 ? 'high' : 'low'),
    `comparator (PA7): ${m.analog.comparator(sel, dac) ? 'stick above the DAC (1)' : 'stick at or below the DAC (0)'}; ` +
      `that axis is at ${m.analog.axisCode(sel).toFixed(1)} in DAC codes`,
  ].join('\n');
}

function dumpCassette(m: CocoMachine): string {
  const c = m.cassette;
  const deck = c.deck;
  return [
    `motor relay (PIA 1 CA2) ${onOff(c.motor)}${c.userOverride ? ', held by the transport controls' : ''}`,
    `tape ${deck.blocks.length === 0 ? 'none loaded' : `${c.running ? 'moving' : deck.paused ? 'paused' : 'stopped'}, block ${Math.min(deck.position + 1, deck.blocks.length)} of ${deck.blocks.length}`}; ` +
      `input (PIA 1 PA0) ${c.level ? 'high' : 'low'}`,
    `${c.recorded.length} edge${c.recorded.length === 1 ? '' : 's'} recorded since reset; turbo ${onOff(c.turboActive)}`,
  ].join('\n');
}

function dumpFdc(m: CocoMachine): string {
  const f = m.fd500;
  const d = f.dskreg;
  const drives = [0, 1, 2].filter((u) => (d & (1 << u)) !== 0).map(String);
  if ((d & DSKREG_DRIVE3) !== 0) drives.push('3');
  return [
    `DSKREG $FF40 ${hx(d)}: drive ${drives.length > 0 ? drives.join(' ') : 'none'} selected, motor ${onOff((d & DSKREG_MOTOR) !== 0)}, ` +
      `${(d & DSKREG_DENSITY) !== 0 ? 'double (MFM)' : 'single (FM)'} density, HALT on DRQ ${onOff((d & DSKREG_HALT) !== 0)}`,
    `INTRQ to NMI ${f.intrq ? 'asserted' : 'clear'}; CPU ${m.cpu.halted ? 'halted, waiting for DRQ' : 'running'}`,
    ...wd179xLines(f.fdc, hx, ['0', '1', '2', '3']),
  ].join('\n');
}

function dumpGime(m: Coco3Machine): string {
  const g = m.gime;
  const v = m.video3;
  const graphics = (g.vmode & 0x80) !== 0;
  const hres = (g.vres >> 2) & 7;
  const wide = (hres & 1) !== 0;
  const cols = (hres & 4 ? 64 : 32) + (wide ? (hres & 4 ? 16 : 8) : 0);
  const reload = g.timerReload;
  const lines = [
    `INIT0 $FF90 ${hx(g.init0)}: ${g.cocoMode ? 'CoCo 1/2 compatible' : 'CoCo 3 video'}, MMU ${onOff(g.mmuEnabled)}, ` +
      `GIME IRQ ${onOff((g.init0 & 0x20) !== 0)}, GIME FIRQ ${onOff((g.init0 & 0x10) !== 0)}, ` +
      `constant page $FE00-$FEFF ${onOff(g.constantPage)}, ${(g.init0 & 0x04) !== 0 ? 'standard' : 'non-standard'} SCS, ROM map ${g.romMap}: ${ROM_MAPS[g.romMap]}`,
    `INIT1 $FF91 ${hx(g.init1)}: timer clock ${g.fastTimer ? '279 ns' : '63.5 µs (a line)'}, MMU task ${g.task}`,
    `IRQ enable $FF92 ${hx(g.irqEnable)}: ${setBits(g.irqEnable, GIME_INTS)}; pending ${setBits(g.irqPending, GIME_INTS)}; IRQ ${g.irq ? 'asserted' : 'clear'}`,
    `FIRQ enable $FF93 ${hx(g.firqEnable)}: ${setBits(g.firqEnable, GIME_INTS)}; pending ${setBits(g.firqPending, GIME_INTS)}; FIRQ ${g.firq ? 'asserted' : 'clear'}`,
    `timer $FF94-$FF95 ${hx(reload, 4)}${reload === 0 ? ' (stopped)' : `, counting ${hx(g.timerCount, 4)}: TMR every ${reload + 1} ticks`}`,
    `VMODE $FF98 ${hx(g.vmode)}: ${graphics ? 'graphics' : 'text'}, ${LPR[g.vmode & 7]} line${(g.vmode & 7) === 0 ? '' : 's'} a row` +
      `${(g.vmode & 0x08) !== 0 ? ', 50 Hz' : ''}${(g.vmode & 0x10) !== 0 ? ', monochrome composite' : ''}`,
    `VRES $FF99 ${hx(g.vres)}: ${LPF[(g.vres >> 5) & 3]}, ` +
      (graphics ? `${GRAPHICS_BYTES[hres]} bytes a row, ${CRES[g.vres & 3]}` : `${cols} columns, attributes ${onOff((g.vres & 1) !== 0)}`),
    `border $FF9A ${hx(g.border)}; vertical scroll $FF9C ${g.vscroll & 0x0F}; ` +
      `video start $FF9D-$FF9E ${hx(g.vofsHi)} ${hx(g.vofsLo)} = ${hx(g.videoBase, 5)}${g.cocoMode ? ' (plus the SAM\'s offset)' : ''}`,
    `horizontal offset $FF9F ${hx(g.hofs)}: virtual 256-byte rows ${onOff((g.hofs & 0x80) !== 0)}, offset ${(g.hofs & 0x7F) * 2} bytes`,
    `this field: body ${v.bodyLines} lines below a ${v.topBorder}-line border, ${v.pictureWidth} pixels wide from x ${v.pictureLeft}; ` +
      `monitor ${v.monitor === 'rgb' ? 'RGB' : 'composite'}; blink ${g.blink ? 'off phase' : 'on phase'}`,
  ];
  return lines.join('\n');
}

function dumpMmu(m: Coco3Machine): string {
  const g = m.gime;
  const mem = m.memory;
  const slot = (i: number): string => {
    const cpu = hx((i & 7) * 0x2000, 4);
    return `${cpu} ${hx(g.mmu[i])}`;
  };
  const task = (t: number): string => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => slot(t * 8 + i)).join('  ');
  return [
    `${mem.ramSize}K fitted (blocks ${mem.ramSize === 512 ? '$00-$3F' : '$30-$3F; lower numbers fold onto them'}); ` +
      `MMU ${g.mmuEnabled ? `on, task ${g.task} mapped` : 'off: slot n is block $38+n'}`,
    `task 0 $FFA0-$FFA7: ${task(0)}`,
    `task 1 $FFA8-$FFAF: ${task(1)}`,
    `${m.sam.ty ? 'all RAM' : `ROM mode: blocks $3C-$3F show ROM (${ROM_MAPS[g.romMap]})`}; ` +
      `$FE00-$FEFF ${g.constantPage ? 'is block $3F\'s last page in every map (constant page)' : 'follows the MMU'}`,
  ].join('\n');
}

function dumpPalette(m: Coco3Machine): string {
  const g = m.gime;
  const rows: string[] = [];
  for (let r = 0; r < 2; r++) {
    const cells: string[] = [];
    for (let i = r * 8; i < r * 8 + 8; i++) cells.push(`${i.toString().padStart(2)}:${hx(g.palette[i])}`);
    rows.push(`$FFB${(r * 8).toString(16).toUpperCase()}  ${cells.join(' ')}`);
  }
  return [
    ...rows,
    `six bits each (RGB: R1 G1 B1 R0 G0 B0; composite: intensity in bits 5-4, hue in 3-0), shown on the ${m.video3.monitor === 'rgb' ? 'RGB' : 'composite'} monitor`,
    'the CoCo 1/2 modes take their colours from slots 0-15 in the 6847\'s order; CoCo 3 text uses 8-15 for ink and 0-7 for paper',
  ].join('\n');
}

export function cocoChips(m: CocoMachine): ChipSection[] {
  const coco3 = m.model === 'coco3';
  const chips: ChipSection[] = [];
  if (coco3) {
    const m3 = m as Coco3Machine;
    chips.push(
      { name: 'gime', description: 'The GIME ($FF90-$FF9F): INIT0/INIT1, interrupts, the timer and the video registers', dump: () => dumpGime(m3) },
      { name: 'mmu', description: 'The GIME\'s MMU ($FFA0-$FFAF): both tasks\' blocks, the RAM fitted, the ROM map', dump: () => dumpMmu(m3) },
      { name: 'palette', description: 'The GIME\'s 16 palette registers ($FFB0-$FFBF)', dump: () => dumpPalette(m3) },
    );
  }
  chips.push(
    {
      name: 'sam',
      description: coco3 ? 'The SAM\'s bits the GIME keeps ($FFC0-$FFDF): CoCo 1/2 display mode and offset, CPU rate, map type'
        : 'The MC6883 SAM ($FFC0-$FFDF): display mode and offset, CPU rate, memory size, page, map type',
      dump: () => dumpSam(m),
    },
    {
      name: 'vdg',
      description: coco3 ? 'The CoCo 1/2 video mode (the 6847\'s pins on PIA 1 port B), as the GIME draws it' : 'The MC6847 VDG: its mode pins (PIA 1 port B)',
      dump: () => dumpVdg(m),
    },
    { name: 'pia0', description: 'PIA 0 ($FF00-$FF03): the keyboard, HS and FS, the multiplexer selects', dump: () => dumpPia0(m) },
    { name: 'pia1', description: 'PIA 1 ($FF20-$FF23): the DAC, cassette, VDG mode, sound enable and CART', dump: () => dumpPia1(m) },
    { name: 'analog', description: 'The analogue board: the DAC, the multiplexer and the joystick comparator', dump: () => dumpAnalog(m) },
    { name: 'cassette', description: 'The cassette: the motor relay, the tape and the recording', dump: () => dumpCassette(m) },
  );
  if (m.fdcPresent) {
    chips.push({ name: 'fdc', description: 'The FD-500 ($FF40-$FF4B): DSKREG and the WD1793', dump: () => dumpFdc(m) });
  }
  return chips;
}
