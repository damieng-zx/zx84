/**
 * The MZ-80K's chips for the debugger's `chip_state`: the 8255 with what its
 * pins mean, the 8253's three counters, and the video.
 *
 * Nothing is read through the bus: a read of an 8253 counter moves its byte
 * order on.
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { cHex as hx } from '@/debug/chips/format.ts';
import type { Mz80Machine } from './mz80-machine.ts';

const MODES = [
  'interrupt on terminal count', 'one-shot', 'rate generator', 'square wave',
  'software-triggered strobe', 'hardware-triggered strobe',
] as const;
const COUNTERS = [
  'sound, 2 MHz in, OUT halved to the speaker',
  'clock prescaler, 31.25 kHz in',
  'clock, counter 1 in, OUT to INT',
] as const;

const onOff = (v: boolean): string => (v ? 'on' : 'off');

function dumpPpi(m: Mz80Machine): string {
  const { board } = m;
  const { ppi } = board;
  const row = board.keyRow;
  return [
    `control ${hx(ppi.control)}; latches A ${hx(ppi.outputLatch(0))} B ${hx(ppi.outputLatch(1))} C ${hx(ppi.outputLatch(2))}`,
    `keyboard row ${row < 10 ? `${row} reads ${hx(m.keyboard.peek(row))} (0 = pressed)` : `${row}: none selected`}`,
    `picture (PC0) ${onOff(board.pictureOn)}, SML/CAP lamp (PC2) ${board.capitals ? 'green: capitals' : 'red: small letters'}`,
    `vertical blanking ${board.blanking ? 'yes (PC7 = 0)' : 'no (PC7 = 1)'}, cursor timer (PC6) ${board.cursorTimer ? 1 : 0}`,
    'cassette not connected: motor (PC4) stopped, data (PC5) 0',
  ].join('\n');
}

function dumpPit(m: Mz80Machine): string {
  const { board } = m;
  const lines = COUNTERS.map((use, n) => {
    const c = board.pit.debugState(n);
    return `counter ${n} (${use}): mode ${c.mode}, ${MODES[c.mode]}${c.bcd ? ', BCD' : ''}; ` +
      `count ${c.count} of ${c.reload}${c.running ? '' : ', stopped'}, OUT ${c.out ? 1 : 0}${c.latched ? ', latched' : ''}`;
  });
  const tone = board.pit.debugState(0);
  const hz = tone.reload > 0 ? m.cpuClockHz / tone.reload / 2 : 0;
  lines.push(
    `sound switch (E008 bit 0) ${onOff(board.soundOn)}${board.soundOn && hz > 0 ? `: ${hz.toFixed(1)} Hz` : ''}`,
    `tempo oscillator (E008 bit 0 read) ${board.tempo ? 1 : 0}`,
    `INT ${board.intLine ? 'asserted' : 'clear'}`,
  );
  return lines.join('\n');
}

function dumpVideo(m: Mz80Machine): string {
  return [
    `40 × 25 characters of 8 × 8 dots, ${m.variant.vramSize} bytes of video RAM at 0xD000, repeated to 0xDFFF`,
    `character generator: ${m.font.real ? '256 glyphs' : 'a stand-in, the MC6847\'s 5 × 7 letters (no dump fitted)'}`,
  ].join('\n');
}

export function mz80Chips(m: Mz80Machine): ChipSection[] {
  return [
    { name: 'video', description: 'The text display and its character generator', dump: () => dumpVideo(m) },
    { name: 'ppi', description: 'The 8255 (E000-E003): keyboard, picture gate, lamp, blanking, cursor timer', dump: () => dumpPpi(m) },
    { name: 'pit', description: 'The 8253 (E004-E007) and the sound and tempo latch (E008)', dump: () => dumpPit(m) },
  ];
}
