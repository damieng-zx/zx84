/**
 * The ZX80's and ZX81's chips for the debugger's `chip_state`: the video logic
 * (the ZX81's ULA, or the ZX80's gates doing the same job), and the add-ons
 * when fitted — the ZON X-81's AY-3-8912, the ZX Printer and Chroma 81.
 *
 * Everything is read from the machine's own state, never through the ports: a
 * read of port 0xFE starts vertical sync and a read of 0xFB runs the printer
 * on, so a dump does neither. The meanings follow the ZX81 and ZX80 manuals and
 * the hardware notes the machine cites: OUT 0xFE turns the ZX81's NMI generator
 * on and OUT 0xFD off; IN from an even port starts vertical sync (on the ZX81
 * only while the NMI generator is off) and any OUT ends it; the cassette output
 * is low during vertical sync; IN bit 7 is the cassette input and bit 6 the
 * 50/60 Hz strap (1 = 50 Hz). D_FILE is the system variable at 0x400C on both
 * machines. The Chroma 81 register (port 0x7FEF) is %00EMIGRB — its Technical
 * Description; the ZX Printer's bits are the printer manual's (port 0xFB).
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { ayLines } from '@/debug/chips/ay-3-891x.ts';
import { cHex as hx } from '@/debug/chips/format.ts';
import { ZX8X_T_PER_LINE } from './constants.ts';
import type { Zx8xMachine } from './zx8x-machine.ts';

/** D_FILE, the display file's address, in both machines' system variables. */
const D_FILE = 0x400C;

/** Colour names for the low three bits of IGRB (G = 4, R = 2, B = 1). */
const COLOURS = ['black', 'blue', 'red', 'magenta', 'green', 'cyan', 'yellow', 'white'] as const;

function igrb(c: number): string {
  return `${c & 8 ? 'bright ' : ''}${COLOURS[c & 7]}`;
}

function dumpVideo(m: Zx8xMachine): string {
  const v = m.videoState;
  const dfile = m.memory.readByte(D_FILE) | (m.memory.readByte(D_FILE + 1) << 8);
  const deck = m.cassette;
  const lines = [
    v.zx81
      ? `NMI generator ${v.nmiOn ? 'on (OUT 0xFE): an NMI opens every line' : 'off (OUT 0xFD)'}`
      : 'no NMI generator (the ZX80): the picture is drawn only while the CPU runs the display routine',
    `vertical sync ${v.vsync ? 'on (an IN from port 0xFE started it; any OUT ends it)' : 'off'}`,
    `cassette out (MIC) ${v.vsync ? 'low (it follows vertical sync)' : 'high'}`,
    `cassette in (IN bit 7) ${deck.running ? `${deck.deck.earBit ? 1 : 0}, the tape is playing` : '0, no tape playing'}`,
    `IN bit 6 reads ${v.ntsc ? '0: the 60 Hz (US) picture' : '1: the 50 Hz (UK) picture'}; ` +
      `${v.linesPerFrame} lines of ${ZX8X_T_PER_LINE}T a frame`,
    v.line >= v.linesPerFrame ? 'frame line: the frame has finished' : `frame line ${v.line} of ${v.linesPerFrame}`,
    `display file (D_FILE) at ${hx(dfile, 4)}; character set from I = ${hx(m.cpu.i)} (${hx((m.cpu.i & 0xFE) << 8, 4)})`,
    `/INT follows A6 of the refresh address: R = ${hx(m.cpu.r & 0xFF)}`,
    "the ULA's line counter is not modelled: the display file is drawn whole at the end of the frame",
  ];
  return lines.join('\n');
}

function dumpChroma(m: Zx8xMachine): string {
  const c = m.chroma.control;
  return [
    `port 0x7FEF ${hx(c)}: colour ${c & 0x20 ? 'on' : 'off'}, ` +
      `${c & 0x10 ? 'attribute file mode (each display byte coloured by the byte 32K above it)' : 'character code mode (a colour table at 0xC000 per character line)'}`,
    `border ${c & 0x0F} ${igrb(c)}`,
    'colour RAM: 16K at 0xC000-0xFFFF',
  ].join('\n');
}

function dumpPrinter(m: Zx8xMachine): string {
  const p = m.printer.debugState();
  const onPaper = p.dot < 256;
  return [
    `motor ${p.motorOn ? `running${p.slow ? ', slow' : ''}` : 'stopped'}, stylus ${p.stylus ? 'powered (burning)' : 'off'}`,
    `stylus at dot ${p.dot} of a ${p.dotsPerSweep}-dot sweep${onPaper ? '' : ' (off the paper)'}`,
    `latched: encoder ${p.encoderLatch ? 'set' : 'clear'} (IN bit 0), new line ${p.lineLatch ? 'set' : 'clear'} (IN bit 7); the next write clears both`,
    `paper: ${m.printer.rowCount} pixel rows printed`,
  ].join('\n');
}

export function zx8xChips(m: Zx8xMachine): ChipSection[] {
  const zx81 = m.videoState.zx81;
  const chips: ChipSection[] = [
    {
      name: 'ula',
      description: zx81
        ? "The ZX81's ULA (port 0xFE): NMI generator, vertical sync, cassette, the 50/60 Hz strap and the display file"
        : "The ZX80's video logic (port 0xFE): vertical sync, cassette, the 50/60 Hz strap and the display file",
      dump: () => dumpVideo(m),
    },
  ];
  if (m.zonxFitted) {
    chips.push({
      name: 'psg',
      description: 'The ZON X-81 AY-3-8912 (register 0xCF, data 0x0F): three tones, noise and envelope',
      dump: () => ayLines(m.ay, { hex: hx, ports: 1 }).join('\n'),
    });
  }
  if (m.printerFitted) {
    chips.push({ name: 'printer', description: 'The ZX Printer (port 0xFB): motor, stylus, the encoder and line latches', dump: () => dumpPrinter(m) });
  }
  if (m.chromaFitted) {
    chips.push({ name: 'chroma', description: 'Chroma 81 (port 0x7FEF): colour on/off, mode and border', dump: () => dumpChroma(m) });
  }
  return chips;
}
