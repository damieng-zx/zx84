/**
 * The PCW's chips for the debugger's `chip_state`: the gate array (memory
 * banking, roller RAM and the screen, the 300 Hz timer, the status byte, the
 * FDC interrupt routing, the keyboard it maps into block 3), the uPD765A,
 * and the printer controller's ports.
 *
 * Everything is read from the chips' own state, never through the ports: port
 * &F4 is not read (that clears the timer counter), the uPD765A is read
 * through `debugState`, not its status register. The meanings follow
 * Amstrad's PCW software interface specification and John Elliott's PCW
 * hardware guide as `asic.ts`, `pcw-memory.ts` and `pcw-io.ts` cite them:
 * &F0-&F3 b7 set = one block for reads and writes, clear = write block b2-0,
 * read block b6-4; &F4 b7-4 force reads to follow writes at &C000, &0000,
 * &8000 and &4000; &F5 b7-5 block and b4-0 offset in 512-byte units of the
 * roller RAM; &F7 b6 screen on, b7 reverse; a timer tick every 52 lines of
 * 64 µs (3.328 ms).
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { ampersandHex as hx, duration, hertz } from '@/debug/chips/format.ts';
import { upd765Lines } from '@/debug/chips/upd765a.ts';
import { TickSync } from './asic.ts';
import { MEMCTL_BIT_FOR_BLOCK } from './pcw-memory.ts';
import { PRINTER_NO_ERROR, PRINTER_STATUS_READY } from './pcw-io.ts';
import {
  PCW_FLYBACK_LINES, PCW_INT_LINE_SPACING, PCW_KEYBOARD_BLOCK, PCW_STATUS_COUNT_MASK, PCW_VIDEO_ENABLE,
  PCW_VIDEO_REVERSE,
} from './constants.ts';
import type { PcwMachine } from './pcw-machine.ts';

/** One PAL scan line, 64 µs, as the spec times the timer and flyback. */
const LINE_SECONDS = 64e-6;

/** &F7's two bits: (b7, b6) = 00 all paper, 01 normal, 10 all ink, 11 inverse. */
const VIDEO_MODES = ['blank (all paper)', 'normal video', 'all ink', 'reverse video'] as const;

function dumpBanking(m: PcwMachine): string[] {
  const p = m.memory.pagingState();
  const lines = ['memory banking (&F0-&F3; &F4 forces reads to follow writes):'];
  for (let b = 0; b < 4; b++) {
    const v = p.banks[b];
    const src = p.blocks[b];
    const range = `${hx(b * 0x4000, 4)}-${hx(b * 0x4000 + 0x3FFF, 4)}`;
    const forced = (p.memctl & MEMCTL_BIT_FOR_BLOCK[b]) !== 0;
    let what: string;
    if (src.read === src.write) {
      what = `block ${src.read}, reads and writes${forced && (v & 0x80) === 0 ? ' (&F4 forces reads to follow writes)' : ''}`;
    } else {
      what = `writes to block ${src.write}, reads from block ${src.read}`;
    }
    const named = (v & 0x80) !== 0 ? v & 0x7F : v & 7;
    const wrapped = named !== src.write ? ` (block ${named} wraps to block ${src.write})` : '';
    lines.push(`  ${range}  &F${b} ${hx(v)}  ${what}${wrapped}`);
  }
  lines.push(`  &F4 ${hx(p.memctl)}`);
  const kb = p.blocks.map((s, i) => (s.read === PCW_KEYBOARD_BLOCK ? hx(i * 0x4000 + 0x3FF0, 4) : null)).filter(Boolean);
  lines.push(`keyboard: block 3's &3FF0-&3FFF ${kb.length === 0 ? 'is not paged in' : `reads at ${kb.join(', ')}`}; ` +
    `bytes ${Array.from(m.keyboard.matrix, b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')} (a set bit is a key down)`);
  return lines;
}

function dumpAsic(m: PcwMachine): string {
  const a = m.asic;
  const t = a.timing;
  const video = VIDEO_MODES[((a.videoCtl & PCW_VIDEO_REVERSE) !== 0 ? 2 : 0) | ((a.videoCtl & PCW_VIDEO_ENABLE) !== 0 ? 1 : 0)];
  const tick = PCW_INT_LINE_SPACING * LINE_SECONDS;
  const s = a.status;
  const flags = [(s & 0x40) !== 0 ? 'flyback' : '', (s & 0x20) !== 0 ? 'FDC interrupt' : '', (s & 0x10) !== 0 ? '50 Hz' : '60 Hz']
    .filter(Boolean).join(', ');
  const route = a.fdcRoute === 'nmi' ? '/NMI' : a.fdcRoute === 'int' ? '/INT' : 'nothing';
  return [
    ...dumpBanking(m),
    `&F5 ${hx(a.rollerBase)}  roller RAM at ${hx(a.rollerAddress, 5)} (block ${(a.rollerBase >> 5) & 7}, offset ${(a.rollerBase & 0x1F) * 512})`,
    `&F6 ${hx(a.rollerOffset)}  the picture starts at roller entry ${a.rollerOffset}; line 0 is fetched from ${hx(a.lineAddress(0), 5)}`,
    `&F7 ${hx(a.videoCtl)}  ${video}; &F8 screen ${a.screenEnabled ? 'on' : 'off'} (commands 7/8)`,
    `${t.hz} Hz link: ${t.linesPerFrame} lines, ${t.displayHeight} shown, flyback lines ${t.flybackStart}-${t.flybackStart + PCW_FLYBACK_LINES - 1}; ` +
      `beam on line ${a.line}${a.inFlyback ? ', in flyback' : ''}`,
    `timer: a tick every ${PCW_INT_LINE_SPACING} lines, ${duration(tick)} (${hertz(1 / tick)}); ` +
      `counter ${a.intCount} of ${PCW_STATUS_COUNT_MASK} (reading &F4 clears it); /INT pulse ${a.timerPending ? 'on' : 'off'}` +
      `${a.tickSync !== TickSync.None ? '; a tick is on its way into the counter' : ''}`,
    `FDC interrupt goes to ${route} (&F8 commands 2/3/4), line ${a.fdcInt ? 'asserted' : 'clear'}`,
    `status ${hx(s)} (as &F8 reads it): ${flags}, counter ${s & PCW_STATUS_COUNT_MASK}`,
    `/INT ${a.intPending ? 'asserted' : 'clear'}, /NMI ${a.nmiPending ? 'asserted' : 'clear'}; beeper ${m.beeperBit ? 'on' : 'off'} (&F8 commands 11/12)`,
  ].join('\n');
}

function dumpPrinter(m: PcwMachine): string {
  const daisy = m.config.printer === 'daisywheel';
  return [
    `${daisy ? 'daisywheel' : '9-pin dot-matrix'} controller, not emulated: what is sent is logged (${m.printer.length} writes)`,
    daisy
      ? `&FD reads ${hx(m.daisywheel.status)}: idle, ready for a command, ${
        m.daisywheel.reply === null ? 'no answer waiting' : `answer ${hx(m.daisywheel.reply)} waiting at &00FC`}`
      : `&FD reads ${hx(PRINTER_STATUS_READY)}: bail bar in, finished, paper in, ready; &FC reads ${hx(PRINTER_NO_ERROR)}: no error`,
  ].join('\n');
}

export function pcwChips(m: PcwMachine): ChipSection[] {
  return [
    { name: 'asic', description: 'The gate array (&F0-&F8): banking, roller RAM, video, the 300 Hz timer, status and the keyboard', dump: () => dumpAsic(m) },
    { name: 'fdc', description: 'The uPD765A floppy controller (&00 status, &01 data; motor and TC through &F8)', dump: () => upd765Lines(m.fdc, hx).join('\n') },
    { name: 'printer', description: 'The printer controller\'s ports (&FC/&FD)', dump: () => dumpPrinter(m) },
  ];
}
