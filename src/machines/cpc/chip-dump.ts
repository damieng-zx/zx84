/**
 * The CPC's chips for the debugger's `chip_state`: the gate array (mode, pens,
 * ROM and RAM paging, the interrupt counter), the 6845 CRTC, the 8255 PPI, the
 * AY-3-8912, the uPD765A when a disc interface is fitted, and on the Plus range
 * the ASIC's extensions.
 *
 * Everything is read from the chips' own state, never through the bus: no
 * interrupt is acknowledged, no FDC overrun is counted, and port B's cassette
 * bit is not sampled (reading it moves the tape on). Register meanings follow
 * CPCWiki's "Gate Array", "CRTC", "8255" and "Arnold V specs" pages and the
 * Amstrad firmware guide's colour table.
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { ayLines } from '@/debug/chips/ay-3-891x.ts';
import { crtcLines } from '@/debug/chips/crtc-6845.ts';
import { ampersandHex as hx } from '@/debug/chips/format.ts';
import { upd765Lines } from '@/debug/chips/upd765a.ts';
import type { Asic } from './asic.ts';
import type { CpcMachine } from './cpc-machine.ts';

/** The firmware colour numbers and names (the firmware guide's table). */
export const CPC_COLOUR_NAMES = [
  'black', 'blue', 'bright blue', 'red', 'magenta', 'mauve', 'bright red', 'purple', 'bright magenta',
  'green', 'cyan', 'sky blue', 'yellow', 'white', 'pastel blue', 'orange', 'pink', 'pastel magenta',
  'bright green', 'sea green', 'bright cyan', 'lime', 'pastel green', 'pastel cyan', 'bright yellow',
  'pastel yellow', 'bright white',
] as const;

/** Gate array hardware colour (0-31) → firmware colour number. */
export const HARDWARE_TO_FIRMWARE = [
  13, 13, 19, 25, 1, 7, 10, 16, 7, 25, 24, 26, 6, 8, 15, 17,
  1, 19, 18, 20, 0, 2, 9, 11, 4, 22, 21, 23, 3, 5, 12, 14,
] as const;

/** A hardware colour as "&14 black". */
export function hardwareColour(hw: number): string {
  return `${hx(hw & 0x1F)} ${CPC_COLOUR_NAMES[HARDWARE_TO_FIRMWARE[hw & 0x1F]]}`;
}

/** Per mode: pixels in a byte, colours, pens it uses. Mode 3 is the
 *  undocumented 4-colour mode at mode 0's resolution. */
const PIXELS_PER_BYTE = [2, 4, 8, 2] as const;
const MODE_COLOURS = [16, 4, 2, 4] as const;

/** RAM configurations: the bank in each 16K slot, &C0-&C7 (CPCWiki "Gate Array"). */
const RAM_LAYOUTS = ['0 1 2 3', '0 1 2 7', '4 5 6 7', '0 3 2 7', '0 4 2 3', '0 5 2 3', '0 6 2 3', '0 7 2 3'] as const;

/** Distributor codes on PPI port B bits 1-3 (CPCWiki "LK Links"). */
const DISTRIBUTORS = ['Isp', 'Triumph', 'Saisho', 'Solavox', 'Awa', 'Schneider', 'Orion', 'Amstrad'] as const;

/** The screen the CRTC's display start and the gate array's mode make. */
function screenLines(m: CpcMachine): string[] {
  const r = m.crtc.regs;
  const ma = m.crtc.displayStart;
  const start = ((ma & 0x3000) << 2) | ((ma & 0x03FF) << 1);
  const big = (ma & 0x0C00) === 0x0C00;
  const mode = m.gateArray.mode & 3;
  const bytes = r[1] * 2;
  const lines = r[6] * ((r[9] & 0x1F) + 1);
  return [
    `screen: ${bytes * PIXELS_PER_BYTE[mode]}×${lines} pixels, ${MODE_COLOURS[mode]} colours, ${bytes} bytes a line`,
    `        starts at ${hx(start, 4)} in a ${big ? '32K screen (MA11-10 set)' : `16K page at ${hx(start & 0xC000, 4)}`}`,
  ];
}

function dumpGateArray(m: CpcMachine): string {
  const ga = m.gateArray;
  const mode = ga.mode & 3;
  const paging = m.memory.pagingState();
  const pensUsed = MODE_COLOURS[mode];
  const lines = [
    `mode ${mode}${ga.nextMode !== ga.mode ? `, mode ${ga.nextMode} from the next HSYNC` : ''}`,
    ...screenLines(m),
    `pens (mode ${mode} uses 0-${pensUsed - 1}):`,
  ];
  for (let p = 0; p < 16; p += 4) {
    lines.push('  ' + [0, 1, 2, 3].map(i => `${String(p + i).padStart(2)} ${hardwareColour(ga.pens[p + i]).padEnd(19)}`).join(' ').trimEnd());
  }
  const sel = ga.selectedPenIndex;
  lines.push(
    `border ${hardwareColour(ga.pens[16])}`,
    `selected ${sel === 16 ? 'the border' : `pen ${sel}`}`,
    `lower ROM ${paging.lowerRomEnabled ? 'on' : 'off'}, upper ROM ${paging.selectedUpperRom} ${paging.upperRomEnabled ? 'on' : 'off'}`,
    `RAM ${hx(0xC0 | (paging.ram64kBlock << 3) | paging.ramConfig)}: configuration ${paging.ramConfig} ` +
      `(${RAM_LAYOUTS[paging.ramConfig]}) in 64K block ${paging.ram64kBlock}; ` +
      `slots hold banks ${paging.slotBanks.join(' ')}`,
    `interrupt counter ${ga.rasterCount} of 52, interrupt ${ga.interruptRequested ? 'requested' : 'not requested'}`,
  );
  return lines.join('\n');
}

function dumpPpi(m: CpcMachine): string {
  const s = m.ppi.getState();
  const c = s.portC;
  const links = m.ppi.linkBits;
  const ay = ['inactive', 'read', 'write', 'select register'][(((c >> 7) & 1) << 1) | ((c >> 6) & 1)];
  const dir = (bit: number): string => ((s.control & bit) !== 0 ? 'in' : 'out');
  return [
    `control ${hx(s.control)}  group A mode ${(s.control >> 5) & 3}, group B mode ${(s.control >> 2) & 1}; ` +
      `A ${dir(0x10)}, B ${dir(0x02)}, C upper ${dir(0x08)}, C lower ${dir(0x01)}`,
    `port A ${hx(s.portA)}  the AY's data bus`,
    `port B  vsync ${m.crtc.vsyncActive ? 1 : 0}, distributor ${DISTRIBUTORS[(links >> 1) & 7]} (${(links >> 1) & 7}), ` +
      `${(links & 0x10) !== 0 ? '50' : '60'} Hz, /EXP 1, printer busy 1; the cassette bit is not sampled here`,
    `port C ${hx(c)}  keyboard line ${c & 0x0F}, cassette motor ${(c & 0x10) !== 0 ? 'on' : 'off'}, ` +
      `cassette write ${(c >> 5) & 1}, AY function ${ay}`,
  ].join('\n');
}

/** The Plus ASIC's extensions: lock, raster interrupt, split, scroll, the
 *  12-bit palette, sprites and DMA. */
function dumpAsic(a: Asic): string {
  const page = a.registerPage;
  const lines = [
    `${a.locked ? 'locked: it answers as a classic gate array' : 'unlocked'}, register page ${a.asicPageVisible ? 'at &4000' : 'not paged in'}`,
    `raster interrupt ${a.rasterInterruptLine === 0 ? 'off (the 52-line counter)' : `at line ${a.rasterInterruptLine}`}, vector ${hx(a.interruptVectorBase)}`,
    `split ${a.splitLine === 0 ? 'off' : `at line ${a.splitLine} to ${hx(a.splitStartAddress, 4)}`}`,
    `soft scroll ${a.scrollPixels} pixels across, ${a.scrollLines} lines down${a.leftBorderExtended ? ', border extended' : ''}`,
    'palette as GRB, 4 bits each (pens 0-15, 16 the border, 17-31 the sprites\' colours 1-15):',
  ];
  const grb = (pen: number): string => {
    const b0 = page[0x2400 + pen * 2], b1 = page[0x2401 + pen * 2];
    return ((b1 & 15).toString(16) + (b0 >> 4).toString(16) + (b0 & 15).toString(16)).toUpperCase();
  };
  for (let p = 0; p < 32; p += 8) {
    lines.push(`  ${`${p}-${p + 7}`.padEnd(5)} ${Array.from({ length: 8 }, (_, i) => grb(p + i)).join(' ')}`);
  }
  const sprites: string[] = [];
  for (let id = 0; id < 16; id++) {
    const at = 0x2000 + id * 8;
    const mag = page[at + 4];
    if ((mag & 0x0C) === 0 || (mag & 0x03) === 0) continue;
    const x = page[at] | (page[at + 1] << 8);
    const y = page[at + 2] | (page[at + 3] << 8);
    const mult = (n: number): number => (n === 3 ? 4 : n);
    sprites.push(`  ${String(id).padStart(2)}  x ${x << 22 >> 22}  y ${y << 23 >> 23}  ×${mult((mag >> 2) & 3)} across, ×${mult(mag & 3)} down`);
  }
  lines.push(`sprites shown: ${sprites.length}`, ...sprites);
  const dma = a.debugDma();
  dma.channels.forEach((c, i) => lines.push(
    `DMA ${i}: ${c.enabled ? 'on' : 'off'}, at ${hx(c.source, 4)}, prescaler ${c.pausePrescaler}, ` +
      `pause ${c.pauseLeft}, loops ${c.loopCounter}${c.interruptPending ? ', interrupt pending' : ''}`,
  ));
  if (dma.rasterInterruptPending) lines.push('raster interrupt pending');
  return lines.join('\n');
}

export function cpcChips(m: CpcMachine): ChipSection[] {
  const chips: ChipSection[] = [
    {
      name: 'ga',
      description: m.config.isPlus
        ? 'The ASIC\'s gate array (&7Fxx): mode, pens, ROM and RAM paging, the 52-line interrupt counter'
        : 'The gate array (&7Fxx): mode, pens, ROM and RAM paging, the 52-line interrupt counter',
      dump: () => dumpGateArray(m),
    },
    { name: 'crtc', description: 'The 6845 CRTC (&BCxx-&BFxx): timing, display start and the beam', dump: () => crtcLines(m.crtc, hx, { showType: true }).join('\n') },
    { name: 'ppi', description: 'The 8255 PPI (&F4xx-&F7xx): the AY bus, vsync, links, keyboard line and cassette', dump: () => dumpPpi(m) },
    {
      name: 'psg',
      description: 'The AY-3-8912 (through the PPI): three tones, noise, envelope and the keyboard port',
      dump: () => ayLines(m.ay, { hex: hx, ports: 1, portA: `keyboard line ${m.ppi.getState().portC & 0x0F}` }).join('\n'),
    },
  ];
  if (m.hasFdc) {
    chips.push({ name: 'fdc', description: 'The uPD765A floppy controller (&FB7E/&FB7F, motor &FA7E)', dump: () => upd765Lines(m.fdc, hx).join('\n') });
  }
  if (m.config.isPlus) {
    chips.push({ name: 'asic', description: 'The Plus ASIC\'s extensions: palette, sprites, split, scroll, raster interrupt and DMA', dump: () => dumpAsic(m.gateArray as Asic) });
  }
  return chips;
}
