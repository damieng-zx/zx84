/**
 * The TRS-80's chips for the debugger's `chip_state`: the video (columns,
 * character generator, the lowercase modification), the cassette port, the
 * Model I's Expansion Interface latch or the Model III's interrupt/NMI board,
 * and the floppy controller (FD1771 or FD1793) when the drives are fitted.
 *
 * Nothing is read through the bus: port 0xFF is not read (that moves the
 * tape on and, on the Model III, acknowledges its edge interrupts), the
 * Expansion Interface's latch is peeked (a read clears the clock bit), port
 * EC is not read (that clears the Model III's clock interrupt), and the
 * controller is read with its side-effect-free debugState() (a status read
 * clears INTRQ). Port meanings follow the Model I Technical Reference
 * Handbook and the Model III Technical Reference Manual, as io.ts,
 * expansion.ts and model3-board.ts set them out.
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { cHex as hx, hertz, setBits } from '@/debug/chips/format.ts';
import { wd179xLines } from '@/debug/chips/wd179x.ts';
import { TRS80_COLS, TRS80_ROWS } from './constants.ts';
import { EI_LATCH_FDC, EI_LATCH_RTC } from './expansion.ts';
import { M3_NMI_INTRQ, M3_NMI_MOTOR, M3_NMI_RESET } from './model3-board.ts';
import type { Trs80Machine } from './trs80-machine.ts';

const DRIVES = [':0', ':1', ':2', ':3'] as const;
/** Port 0xFF bits 1-0: the cassette output's level. */
const CASSETTE_OUT = ['at rest (00)', 'positive (01)', 'negative (10)', 'at rest (11)'] as const;
/** Model III port E0 bits, bit 0 first. */
const M3_INTS = ['cassette rising edge', 'cassette falling edge', 'real-time clock', 'I/O bus', 'RS-232 receive', 'RS-232 transmit', 'RS-232 error', null] as const;

const onOff = (v: boolean): string => (v ? 'on' : 'off');

function dumpVideo(m: Trs80Machine): string {
  const m3 = m.variant.model3;
  const cols = m.wideMode ? TRS80_COLS / 2 : TRS80_COLS;
  const modeBit = m3 ? `port EC bit 2 = ${m.board.wide ? 1 : 0}` : `port FF bit 3 = ${m.cassette.wide ? 1 : 0}`;
  const lines = [
    `${cols} × ${TRS80_ROWS} characters (${modeBit}${m.wideMode ? ': double width' : ''}), ` +
      `${m.variant.cellWidth} × 12 dots a cell, video RAM 0x3C00-0x3FFF`,
  ];
  if (m3) {
    lines.push(
      `character generator: ${m.font.real ? 'the 8044316 (256 glyphs)' : 'a stand-in (no 8044316 dump fitted)'}; ` +
        'video RAM stores all 8 bits, so lower case shows',
      `codes 0xC0-0xFF show ${m.board.kana ? 'katakana (port EC bit 3 = 0)' : 'the special symbols (port EC bit 3 = 1)'}; 0x80-0xBF are block graphics`,
      `video wait states (port EC bit 5) ${onOff((m.board.ec & 0x20) !== 0)}`,
    );
  } else {
    lines.push(
      `character generator: ${m.font.real ? 'the MCM6670P (128 glyphs)' : 'a stand-in, the MC6847\'s 5 × 7 set (no MCM6670P dump fitted)'}`,
      m.memory.lowercase
        ? 'lowercase modification fitted: an eighth video RAM chip stores bit 6, so codes 0x60-0x7F show lower case'
        : 'stock 7-bit video RAM: bit 6 is NOR(bit 5, bit 7), so codes 0x60-0x7F show as upper case',
      'codes 0x80-0xFF are block graphics (2 × 3 blocks; bit 6 ignored)',
      `video RAM streaks on CPU access (High accuracy) ${onOff(m.hashOn)}`,
    );
  }
  return lines.join('\n');
}

function dumpCassette(m: Trs80Machine): string {
  const c = m.cassette;
  const m3 = m.variant.model3;
  const out = c.portOut;
  const deck = c.deck;
  // What IN 0xFF would return now, without reading it (cassette.ts's read).
  const inFF = m3
    ? (c.latch ? 0x80 : 0) | 0x7E | (c.level ? 1 : 0)
    : 0x3F | (c.wide ? 0 : 0x40) | (c.latch ? 0x80 : 0);
  const lines = [
    `OUT FF ${hx(out)}: output ${CASSETTE_OUT[out & 3]}` +
      (m3 ? '' : `, motor relay ${onOff((out & 0x04) !== 0)} (bit 2), 32 columns ${onOff((out & 0x08) !== 0)} (bit 3)`),
    `IN FF would read ${hx(inFF)}: flip-flop (bit 7) ${c.latch ? 'set by a tape pulse' : 'clear'}` +
      (m3 ? `, tape level (bit 0) ${c.level ? 'high' : 'low'}` : `, MODESEL inverted (bit 6) ${(inFF >> 6) & 1}`),
    `motor ${onOff(c.motor)}${m3 ? ' (port EC bit 1)' : ''}; tape ${deck.blocks.length === 0 ? 'none loaded' :
      `${c.running ? 'moving' : deck.paused ? 'paused' : 'stopped'}, block ${Math.min(deck.position + 1, deck.blocks.length)} of ${deck.blocks.length}`}`,
    `${c.recorded.length} pulse${c.recorded.length === 1 ? '' : 's'} recorded since reset`,
  ];
  return lines.join('\n');
}

function dumpExpansion(m: Trs80Machine): string {
  const e = m.expansion;
  const latch = e.peekLatch();
  const sel = e.driveSelect;
  const drives = [0, 1, 2, 3].filter(u => sel & (1 << u)).map(u => DRIVES[u]);
  return [
    `37E0 interrupt latch ${hx(latch)}: ${setBits(latch, [null, null, null, null, null, null, 'FDC INTRQ', 'real-time clock'])}`,
    `  real-time clock: 40 Hz (every 25 ms)${latch & EI_LATCH_RTC ? ', a tick waiting (a read of 37E0 clears it)' : ''}; ` +
      `FDC INTRQ ${latch & EI_LATCH_FDC ? 'set (cleared by a status read or a command)' : 'clear'}`,
    `INT ${e.intLine ? 'asserted' : 'clear'}`,
    `37E0 drive select ${hx(sel)}: ${drives.length > 0 ? `drive${drives.length > 1 ? 's' : ''} ${drives.join(' ')} (the controller talks to ${drives[0]})` : 'none'}`,
    '37E8 printer status 0x30: nothing attached (ready)',
  ].join('\n');
}

function dumpBoard(m: Trs80Machine): string {
  const b = m.board;
  const pending = b.pendingInts;
  const nmi = b.peek(0xE4) ?? 0xFF;
  const ec = b.ec;
  const f4 = b.driveSelect;
  const drives = [0, 1, 2, 3].filter(u => f4 & (1 << u)).map(u => DRIVES[u]);
  return [
    `E0 INT mask ${hx(b.intMask)}: ${setBits(b.intMask, M3_INTS)}`,
    `   latched ${hx(pending)}: ${setBits(pending, M3_INTS)} (E0 reads ${hx(~pending & 0xFF)}, active low); INT ${b.intLine ? 'asserted' : 'clear'}`,
    `   real-time clock: ${hertz(m.variant.cpuClock / m.variant.tPerFrame / 2)} (vertical drive ÷ 2)${b.intMask & 0x04 ? '' : ', masked'}; a read of EC acknowledges it`,
    `E4 NMI mask ${hx(b.nmiMask)}: FDC INTRQ ${onOff((b.nmiMask & M3_NMI_INTRQ) !== 0)}, motor time-out ${onOff((b.nmiMask & M3_NMI_MOTOR) !== 0)}`,
    `   reads ${hx(nmi)}: INTRQ ${nmi & M3_NMI_INTRQ ? 'clear' : 'set'}, motors ${nmi & M3_NMI_MOTOR ? 'running or not started' : 'timed out'}, ` +
      `RESET button ${nmi & M3_NMI_RESET ? 'up' : 'down'}`,
    `EC ${hx(ec)}: cassette motor ${onOff((ec & 0x02) !== 0)}, 32 columns ${onOff((ec & 0x04) !== 0)}, ` +
      `${ec & 0x08 ? 'special symbols' : 'katakana'} at 0xC0-0xFF, I/O bus ${onOff((ec & 0x10) !== 0)}, video waits ${onOff((ec & 0x20) !== 0)}`,
    `F4 drive select ${hx(f4)}: ${drives.length > 0 ? `drive${drives.length > 1 ? 's' : ''} ${drives.join(' ')}` : 'no drive'}, side ${(f4 >> 4) & 1}, ` +
      `precompensation ${onOff((f4 & 0x20) !== 0)}, WAIT ${onOff((f4 & 0x40) !== 0)}, ${f4 & 0x80 ? 'double (MFM)' : 'single (FM)'} density`,
    `RS-232 (E8-EB) not fitted; printer (F8) ready, nothing attached`,
  ].join('\n');
}

function dumpFdc(m: Trs80Machine): string {
  return wd179xLines(m.fdc, hx, ['0', '1', '2', '3']).join('\n');
}

export function trs80Chips(m: Trs80Machine): ChipSection[] {
  const m3 = m.variant.model3;
  const chips: ChipSection[] = [
    { name: 'video', description: 'The video: columns, character generator and video RAM width', dump: () => dumpVideo(m) },
    {
      name: 'cassette',
      description: m3 ? 'The cassette port (FF; motor on EC): output, flip-flop, tape level' : 'The cassette port (FF): output, motor relay, MODESEL and the flip-flop',
      dump: () => dumpCassette(m),
    },
  ];
  if (m3) {
    chips.push({ name: 'board', description: 'The Model III board (E0-F8): INT and NMI masks, the 30 Hz clock, EC options, drive select', dump: () => dumpBoard(m) });
  } else if (m.expansion.fitted) {
    chips.push({ name: 'ei', description: 'The Expansion Interface (37E0-37EF): interrupt latch, 40 Hz clock, drive select, printer', dump: () => dumpExpansion(m) });
  }
  if (m.disksFitted) {
    chips.push({
      name: 'fdc',
      description: m3 ? 'The FD1793 floppy controller (F0-F3)' : 'The Expansion Interface\'s FD1771 floppy controller (37EC-37EF)',
      dump: () => dumpFdc(m),
    });
  }
  return chips;
}

