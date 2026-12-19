/**
 * The Jupiter Ace's chips for the debugger's `chip_state`: the ULA, its one
 * port (keyboard, buzzer, tape in and out), the frame interrupt it raises and
 * the memory it reads the picture from. The Ace has no sound chip and no
 * expansion with one, so the ULA is its only section.
 *
 * Read from the ULA's own fields, never through port 0xFE: a read of the port
 * clears the buzzer flip-flop and drops MIC, so a dump would change the sound.
 * Port meanings follow the ULA's description in `ula.ts` (MAME jupace.cpp):
 * IN bits 0-4 are the selected half-rows (low = down), bit 5 the tape input
 * (low while the waveform is high); OUT bit 3 is the tape output, and any write
 * sets the buzzer, any read clears it.
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { cHex as hx } from '@/debug/chips/format.ts';
import type { JupiterAceMachine } from './ace-machine.ts';
import {
  ACE_ACTIVE_LINES, ACE_CHARRAM_BASE, ACE_INT_LENGTH_T, ACE_LINES_PER_FRAME, ACE_RAM_BASE, ACE_T_PER_LINE, ACE_VRAM_BASE,
} from './constants.ts';

/** The keys of each half-row, bit 0 first (the keyboard's own table). */
const HALF_ROWS = [
  ['SHIFT', 'SYMBOL SHIFT', 'Z', 'X', 'C'],
  ['A', 'S', 'D', 'F', 'G'],
  ['Q', 'W', 'E', 'R', 'T'],
  ['1', '2', '3', '4', '5'],
  ['0', '9', '8', '7', '6'],
  ['P', 'O', 'I', 'U', 'Y'],
  ['NEWLINE', 'L', 'K', 'J', 'H'],
  ['SPACE', 'M', 'N', 'B', 'V'],
] as const;

/** The lines /INT is held low for: the eight of vertical sync after the picture. */
const INT_LINES = ACE_INT_LENGTH_T / ACE_T_PER_LINE;

function keyboardLine(m: JupiterAceMachine): string {
  const sel = m.ula.lastRowSelect;
  const rows = [0, 1, 2, 3, 4, 5, 6, 7].filter(r => (sel & (1 << r)) === 0);
  if (rows.length === 0) return `keyboard: the last read (high byte ${hx(sel)}) selected no half-row`;
  const down: string[] = [];
  for (const r of rows) {
    const bits = m.keyboard.readHalfRows(~(1 << r) & 0xFF);
    for (let b = 0; b < 5; b++) if ((bits & (1 << b)) === 0) down.push(HALF_ROWS[r][b]);
  }
  return `keyboard: the last read (high byte ${hx(sel)}) selected half-row${rows.length === 1 ? '' : 's'} ${rows.join(', ')}` +
    ` (${rows.map(r => HALF_ROWS[r].join(' ')).join(' / ')}); keys down there: ${down.length > 0 ? down.join(', ') : 'none'}`;
}

function interruptLine(m: JupiterAceMachine): string {
  const { line, waiting } = m.frameInterrupt;
  const where = line >= ACE_LINES_PER_FRAME
    ? 'the frame has finished'
    : `the beam is on line ${line} of ${ACE_LINES_PER_FRAME}${line >= ACE_ACTIVE_LINES && line < ACE_ACTIVE_LINES + INT_LINES ? ', inside the pulse' : ''}`;
  return `frame interrupt: /INT held low for lines ${ACE_ACTIVE_LINES}-${ACE_ACTIVE_LINES + INT_LINES - 1} (vertical sync), ` +
    `CPU in IM ${m.cpu.im}, interrupts ${m.cpu.iff1 ? 'enabled' : 'disabled'}; ${where}; ${waiting ? "this frame's interrupt is waiting for the CPU to enable interrupts" : 'no interrupt waiting'}`;
}

function dumpUla(m: JupiterAceMachine): string {
  const u = m.ula;
  const ear = u.tapeActive ? u.tapeEarBit ^ 1 : 1;
  const pack = m.memory.ramPackKB;
  return [
    'port 0xFE (any even port): IN reads the keyboard and tape, OUT drives the tape output and buzzer',
    `buzzer ${u.buzzerBit ? 'set (the last access was a write)' : 'clear (the last access was a read)'}`,
    `tape out (MIC, OUT bit 3) ${u.micBit}; a read drops it to 0`,
    `tape in (EAR, IN bit 5) ${ear}: ${u.tapeActive ? `the tape is playing, its waveform is ${u.tapeEarBit ? 'high' : 'low'}` : 'no tape signal (reads high)'}`,
    keyboardLine(m),
    interruptLine(m),
    `video RAM: the screen file at ${hx(ACE_VRAM_BASE, 4)}-${hx(ACE_VRAM_BASE + 0x2FF, 4)}, 32×24 character codes (bit 7 inverse)`,
    `character RAM: 128 glyphs × 8 lines at ${hx(ACE_CHARRAM_BASE, 4)}-${hx(ACE_CHARRAM_BASE + 0x3FF, 4)}`,
    `main RAM: 1K at ${hx(ACE_RAM_BASE, 4)}-${hx(ACE_RAM_BASE + 0x3FF, 4)}; ` +
      (pack === 0 ? 'no RAM pack' : `${pack}K RAM pack at 0x4000-${hx(0x4000 + pack * 1024 - 1, 4)}`),
  ].join('\n');
}

export function aceChips(m: JupiterAceMachine): ChipSection[] {
  return [
    { name: 'ula', description: 'The ULA (port 0xFE): keyboard, buzzer, tape in and out, the frame interrupt and video memory', dump: () => dumpUla(m) },
  ];
}
