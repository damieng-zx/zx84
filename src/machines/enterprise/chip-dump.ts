/**
 * The Enterprise's chips for the debugger's `chip_state`: Dave (paging, wait
 * states, the sound channels, the interrupt sources, the keyboard row), Nick
 * (its registers and the line parameter table, read straight from video RAM),
 * and the EXDOS card's WD1770 when the card is fitted.
 *
 * Nothing goes through the bus: Dave's interrupt port is read from its
 * latches (port 0xB4's read has no side effect anyway), Nick's table is read
 * from the video RAM array, so no Nick slot wait is spent, and the WD1770 is
 * read with its side-effect-free debugState(), so no lost-data poll counts.
 * Register meanings follow the EXOS 2.1 technical manual's Dave and Nick
 * chapters (as dave.ts and nick.ts lay them out).
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { cHex as hx, hertz } from '@/debug/chips/format.ts';
import { wd179xLines } from '@/debug/chips/wd179x.ts';
import { EP_CPU_CLOCK } from './constants.ts';
import type { DaveIntSource } from './dave.ts';
import type { EnterpriseMachine } from './enterprise-machine.ts';
import {
  LATCH_CHANGE_RESET, LATCH_IN_USE, LATCH_SIDE_1, LATCH_SINGLE_DENSITY,
  STATUS_DRQ, STATUS_INTRQ, STATUS_NOT_CHANGED, STATUS_NOT_READY,
} from './exdos.ts';
import { segmentName } from './services/inspect.ts';

// ── Colours ────────────────────────────────────────────────────────────────

const NAMED: Readonly<Record<string, string>> = {
  '0,0,0': 'black', '7,7,3': 'white', '7,0,0': 'red', '0,7,0': 'green', '0,0,3': 'blue',
  '7,7,0': 'yellow', '0,7,3': 'cyan', '7,0,3': 'magenta',
};

/** A Nick colour byte as "0x49 red (R7 G0 B0)". The byte is G0 R0 B0 G1 R1
 *  B1 G2 R2 from bit 7 down, each colour's most significant bit lowest. */
export function nickColour(v: number): string {
  const bit = (n: number): number => (v >> n) & 1;
  const r = bit(0) * 4 + bit(3) * 2 + bit(6);
  const g = bit(1) * 4 + bit(4) * 2 + bit(7);
  const b = bit(2) * 2 + bit(5);
  const name = NAMED[`${r},${g},${b}`];
  return `${hx(v & 0xFF)} ${name ? `${name} ` : ''}(R${r} G${g} B${b})`;
}

// ── Dave ───────────────────────────────────────────────────────────────────

const DISTORTION = ['square', '4-bit polynomial', '5-bit polynomial'] as const;
const SOUND_INT = ['the 1 kHz divider', 'the 50 Hz divider', 'tone channel 0', 'tone channel 1'] as const;
const WAITS = [
  'on every access outside video RAM', 'on opcode fetches (M1) only', 'none', 'none',
] as const;
/** The keyboard matrix rows (keyboard.ts), bit 0 first. */
const KEY_ROWS = [
  'N \\ B C V X Z SHIFT', 'H LOCK G D F S A CTRL', 'U Q Y R T E W TAB', '7 1 6 4 5 3 2 ESC',
  'F4 F8 F3 F6 F5 F7 F2 F1', '8 - 9 - 0 ^ ERASE -', 'J - K ; L : ] -',
  'STOP DOWN RIGHT UP HOLD LEFT ENTER ALT (the built-in joystick: cursor keys, fire on space)',
  'M DEL , / . SHIFT SPACE INS', 'I - O @ P [ - -',
] as const;

/** Tone channel n's high-pass and ring-modulator sources, and the noise
 *  channel's (3) low-pass, high-pass and ring-modulator ones. */
const TONE_LINKS = [[1, 2], [2, 3], [3, 0]] as const;
const channelName = (ch: number): string => (ch === 3 ? 'noise' : `tone ${ch}`);

function intLine(name: string, s: DaveIntSource): string {
  return `  ${name.padEnd(22)}${s.enable ? 'enabled ' : 'disabled'}  ${s.latch ? 'latched' : 'not latched'}  input ${s.state ? 'high' : 'low'}`;
}

function dumpDave(m: EnterpriseMachine): string {
  const dave = m.dave;
  const d = dave.debugState();
  const daveHz = EP_CPU_CLOCK / d.tPerTick;
  const lines: string[] = [];
  for (let p = 0; p < 4; p++) {
    const seg = m.memory.pages[p];
    lines.push(`B${p} page ${p} ${hx(p * 0x4000, 4)}-${hx(p * 0x4000 + 0x3FFF, 4)}  segment ${hx(seg)}  ${segmentName(m, seg)}`);
  }
  lines.push(
    `wait states ${WAITS[dave.waitMode]} (BF bits 3-2 = ${dave.waitMode})`,
    `input clock ${d.tPerTick === 24 ? '12' : '8'} MHz (BF bit 1): Dave counts at ${hertz(daveHz)}`,
  );
  const vol = (ch: number): string => `left ${String(d.left[ch]).padStart(2)}  right ${String(d.right[ch]).padStart(2)}`;
  d.tone.forEach((t, ch) => {
    const dist = t.source === 3 ? `${d.noise.swapped ? d.noise.vlBits : 7}-bit polynomial` : DISTORTION[t.source];
    const extras = [
      t.highPass ? `high-pass by ${channelName(TONE_LINKS[ch][0])}` : '',
      t.ringMod ? `ring-modulated by ${channelName(TONE_LINKS[ch][1])}` : '',
      t.held ? 'held in sync (A7)' : '',
    ].filter(Boolean);
    lines.push(`tone ${ch}  divider ${hx(t.divider, 3)} (${t.divider})  ${hertz(daveHz / (2 * (t.divider + 1))).padEnd(11)} ` +
      `${dist.padEnd(17)} ${vol(ch)}${extras.length > 0 ? `  ${extras.join(', ')}` : ''}`);
  });
  const n = d.noise;
  const clock = n.clock === 0 ? hertz(daveHz / 8) : `tone ${n.clock - 1}`;
  const nExtras = [
    n.lowPass ? 'low-pass by tone 2' : '', n.highPass ? 'high-pass by tone 0' : '', n.ringMod ? 'ring-modulated by tone 1' : '',
  ].filter(Boolean);
  lines.push(`noise   clock ${clock}, ${n.swapped ? 7 : n.vlBits}-bit polynomial  ${vol(3)}${nExtras.length > 0 ? `  ${nExtras.join(', ')}` : ''}`);
  lines.push(`DAC mode: left ${d.dacLeft ? 'on' : 'off'}, right ${d.dacRight ? 'on' : 'off'}${d.dacLeft || d.dacRight ? ' (channel 0\'s volume is the sample)' : ''}`);
  lines.push(
    `interrupts (B4 reads ${hx(dave.readInterrupts())}); the sound interrupt comes from ${SOUND_INT[d.soundSource]}:`,
    intLine('sound', d.sound), intLine('1 Hz', d.second), intLine('INT1 (Nick\'s VINT)', d.int1), intLine('INT2 (not connected)', d.int2),
    `/INT ${dave.irq ? 'asserted' : 'clear'}`,
  );
  const row = dave.keyboardRow;
  lines.push(
    `keyboard row ${row} (B5 bits 3-0)${row < KEY_ROWS.length ? `: ${KEY_ROWS[row]}` : ': none (rows are 0-9)'}`,
    `tape remotes (B5 bits 7-6): 1 ${dave.remote & 1 ? 'on' : 'off'}, 2 ${dave.remote & 2 ? 'on' : 'off'}`,
    'B6 joystick/tape input reads 0xFF: no external joystick or tape input is emulated',
  );
  return lines.join('\n');
}

// ── Nick ───────────────────────────────────────────────────────────────────

const VIDEO_MODES = ['VSYNC', 'PIXEL', 'ATTRIBUTE', 'CH256', 'CH128', 'CH64', 'invalid (6)', 'LPIXEL'] as const;
const COLOURS = [2, 4, 16, 256] as const;

/** One LPB at `a`, read from video RAM. */
function lpbLine(vram: Uint8Array, a: number): string {
  const at = (o: number): number => vram[(a + o) & 0xFFFF];
  const mode = at(1);
  const flags = [mode & 0x10 ? 'VRES' : '', mode & 0x80 ? 'VINT' : '', mode & 0x01 ? 'RELOAD' : ''].filter(Boolean);
  const palette = Array.from({ length: 8 }, (_, i) => hx(at(8 + i)).slice(2)).join(' ');
  const n = 256 - at(0);
  return `${hx(a, 4)}  ${String(n).padStart(3)} line${n === 1 ? ' ' : 's'}  ${VIDEO_MODES[(mode >> 1) & 7]}, ${COLOURS[(mode >> 5) & 3]} colours` +
    `${flags.length > 0 ? `, ${flags.join(', ')}` : ''}  margins ${hx(at(2) & 0x3F)}-${hx(at(3) & 0x3F)}` +
    `  LD1 ${hx(at(4) | (at(5) << 8), 4)}  LD2 ${hx(at(6) | (at(7) << 8), 4)}  palette ${palette}`;
}

/** LPBs shown in full before the rest of the table is summed up. */
const LPBS_SHOWN = 8;

function dumpNick(m: EnterpriseMachine): string {
  const nick = m.nick;
  const vram = m.memory.videoRam;
  const p3 = nick.port3;
  const bias = (nick.fixBias & 0x1F) << 3;
  const lines = [
    `82-83 LPT base ${hx(nick.lptBase, 4)}; 83 ${hx(p3)}: table ${p3 & 0x40 ? 'running' : 'stopped'}` +
      `${p3 & 0x80 ? '' : ', held at the base'}`,
    `81 border ${nickColour(nick.border)}`,
    `80 FIXBIAS ${hx(nick.fixBias)}: palette entries 8-15 are ${hx(bias)}-${hx(bias | 7)}`,
    `now: LPB ${hx(nick.lptAddr, 4)} in ${VIDEO_MODES[nick.videoMode & 7]}, ${nick.blockLinesLeft} line${nick.blockLinesLeft === 1 ? '' : 's'} of it left; ` +
      `LD1 ${hx(nick.ld1, 4)}, LD2 ${hx(nick.ld2, 4)}; VINT ${nick.interruptFlag ? 'high' : 'low'}`,
    `line parameter table from ${hx(nick.lptBase, 4)}:`,
  ];
  // Walk the table as Nick does, to the block with RELOAD set. The first few
  // blocks are shown, then any VSYNC block and the one Nick is in.
  let a = nick.lptBase & 0xFFF0;
  let total = 0;
  let reload = false;
  let skipped = 0;
  let blocks = 0;
  for (; blocks < 256 && !reload; blocks++) {
    const mode = vram[(a + 1) & 0xFFFF];
    const now = a === nick.lptAddr;
    if (blocks < LPBS_SHOWN || ((mode >> 1) & 7) === 0 || now) {
      if (skipped > 0) lines.push(`  … ${skipped} more`);
      skipped = 0;
      lines.push(`  ${lpbLine(vram, a)}${now ? '  ← now' : ''}`);
    } else {
      skipped++;
    }
    total += 256 - vram[a];
    reload = (mode & 0x01) !== 0;
    a = (a + 16) & 0xFFFF;
  }
  if (skipped > 0) lines.push(`  … ${skipped} more`);
  lines.push(`  ${blocks} block${blocks === 1 ? '' : 's'}, ${total} lines${reload ? '' : ' (no RELOAD in the first 256 blocks)'}`);
  return lines.join('\n');
}

// ── EXDOS ──────────────────────────────────────────────────────────────────

const DRIVES = ['A', 'B', 'C', 'D'] as const;

/** The card's status byte in words (exdos.ts has the bits). Bits 2-5 are not
 *  driven, so they are left out. */
function cardStatus(st: number): string {
  return [
    st & STATUS_NOT_READY ? 'drive not ready' : 'drive ready',
    `INTRQ ${st & STATUS_INTRQ ? 'set' : 'clear'}`,
    st & STATUS_NOT_CHANGED ? 'disk not changed' : 'disk changed',
    `DRQ ${st & STATUS_DRQ ? 'set' : 'clear'}`,
  ].join(', ');
}

/** The card's control latch in words. */
function cardLatch(latch: number): string {
  const drives = DRIVES.filter((_, u) => latch & (1 << u)).map(d => `${d}:`);
  return [
    drives.length === 0 ? 'no drive selected' : `${drives.join(' and ')} selected`,
    `side ${latch & LATCH_SIDE_1 ? 1 : 0}`,
    `${latch & LATCH_SINGLE_DENSITY ? 'single' : 'double'} density`,
    latch & LATCH_CHANGE_RESET ? 'disk change reset on' : '',
    latch & LATCH_IN_USE ? 'IN USE on' : '',
  ].filter(Boolean).join(', ');
}

function dumpFdc(m: EnterpriseMachine): string {
  const card = m.exdos!;
  const st = card.peekStatus();
  return [
    ...wd179xLines(card.fdc, hx, DRIVES.slice(0, m.driveCount)),
    ...(card.waitingCommand >= 0 ? [`busy with command ${hx(card.waitingCommand)}: waiting for a disk to turn at speed`] : []),
    `card latch (18-1F, write) ${hx(card.control)}  ${cardLatch(card.control)}`,
    `card status (18-1F, read) ${hx(st)}  ${cardStatus(st)}`,
  ].join('\n');
}

export function enterpriseChips(m: EnterpriseMachine): ChipSection[] {
  const chips: ChipSection[] = [
    { name: 'dave', description: 'Dave (A0-BF): paging, wait states, sound, interrupts and the keyboard row', dump: () => dumpDave(m) },
    { name: 'nick', description: 'Nick (80-83): border, FIXBIAS and the line parameter table', dump: () => dumpNick(m) },
  ];
  if (m.exdos) {
    chips.push({ name: 'fdc', description: 'The EXDOS card\'s WD1770 (10-17) and its control latch and status (18-1F)', dump: () => dumpFdc(m) });
  }
  return chips;
}
