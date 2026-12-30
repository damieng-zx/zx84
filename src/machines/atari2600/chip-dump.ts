/**
 * The 2600's chips for the debugger's `chip_state`: the TIA, the 6532 and the
 * cartridge's board.
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { hex8 } from '@/utils/hex.ts';
import type { Atari2600Machine } from './atari2600-machine.ts';
import { boardInfo } from './boards.ts';
import { BLANK_CLOCKS, CLOCKS_PER_CYCLE } from './constants.ts';
import type { Shot } from './tia-objects.ts';
import {
  AUDC0, COLUBK, COLUP0, COLUP1, COLUPF, CTRLPF, HMBL, HMM0, HMM1, HMP0, HMP1, NUSIZ0, NUSIZ1,
  PF0, PF1, PF2, VBLANK, VDELP0, VDELP1, VSYNC,
} from './tia.ts';

const hx = (v: number): string => `$${hex8(v)}`;
const onOff = (on: boolean): string => (on ? 'on' : 'off');

/** What the copy bits of NUSIZ mean for a player. */
const COPIES = [
  'one copy', 'two close', 'two medium', 'three close', 'two wide', 'double width', 'three medium', 'quadruple width',
];

/** How far an HMOVE would move an object with this in its HM register. */
const motion = (hm: number): string => {
  const left = (hm >> 4) - ((hm & 0x80) !== 0 ? 16 : 0);
  return left === 0 ? '0' : left > 0 ? `${left} left` : `${-left} right`;
};

function dumpTia(m: Atari2600Machine): string {
  const { tia } = m;
  // The picture is drawn only as far as something has needed it.
  tia.advance(m.cpu.tStates * CLOCKS_PER_CYCLE);
  const { regs: r, latches: g } = tia;
  const clock = tia.lineClock;
  const player = (n: 0 | 1): string => {
    const p = n === 0 ? tia.p0 : tia.p1;
    const [now, old] = n === 0 ? [g.new0, g.old0] : [g.new1, g.old1];
    return `P${n}      pixel ${tia.pixelOf(p)}  ${COPIES[p.copies]}${p.reflected ? ', reflected' : ''}` +
      `  GRP ${hx(now)} (before that ${hx(old)}; ${(r[n === 0 ? VDELP0 : VDELP1] & 1) !== 0 ? 'the old one' : 'the new one'} shows)` +
      `  motion ${motion(r[n === 0 ? HMP0 : HMP1])}  colour ${hx(r[n === 0 ? COLUP0 : COLUP1])}`;
  };
  const shot = (name: string, s: Shot, hm: number): string =>
    `${name.padEnd(7)} pixel ${tia.pixelOf(s)}  ${onOff(s.enabled)}, ${s.width} wide` +
    `${s.locked ? ', locked to its player' : ''}  motion ${motion(hm)}`;
  const channel = (n: 0 | 1): string =>
    `Sound ${n} AUDC ${r[AUDC0 + n] & 15}  AUDF ${r[AUDC0 + 2 + n] & 31}  AUDV ${r[AUDC0 + 4 + n] & 15}  output ${tia.sound.high(n) ? 'high' : 'low'}`;
  const pins = Array.from({ length: 14 }, (_, i) => `${COLLISION_NAMES[i]} ${hx(tia.read(i))}`);
  return [
    `Beam    line ${tia.line}, colour clock ${clock}${clock < BLANK_CLOCKS ? ' (blanking)' : ` (pixel ${clock - BLANK_CLOCKS})`}`,
    `Sync    ${onOff((r[VSYNC] & 2) !== 0)}   Blank ${onOff((r[VBLANK] & 2) !== 0)}   paddles ${(r[VBLANK] & 0x80) !== 0 ? 'grounded' : 'charging'}, triggers ${(r[VBLANK] & 0x40) !== 0 ? 'latched' : 'live'}`,
    `Field   PF0 ${hx(r[PF0])} PF1 ${hx(r[PF1])} PF2 ${hx(r[PF2])}  CTRLPF ${hx(r[CTRLPF])}: ${(r[CTRLPF] & 1) !== 0 ? 'mirrored' : 'repeated'}` +
      `${(r[CTRLPF] & 4) !== 0 ? ', in front' : (r[CTRLPF] & 2) !== 0 ? ', score colours' : ''}  colour ${hx(r[COLUPF])}  background ${hx(r[COLUBK])}`,
    player(0),
    player(1),
    shot('M0', tia.m0, r[HMM0]),
    shot('M1', tia.m1, r[HMM1]),
    shot('Ball', tia.ball, r[HMBL]),
    `NUSIZ0  ${hx(r[NUSIZ0])}  NUSIZ1 ${hx(r[NUSIZ1])}`,
    channel(0),
    channel(1),
    `Read    ${pins.slice(0, 8).join('  ')}`,
    `        ${pins.slice(8).join('  ')}`,
  ].join('\n');
}

const COLLISION_NAMES: readonly string[] = [
  'CXM0P', 'CXM1P', 'CXP0FB', 'CXP1FB', 'CXM0FB', 'CXM1FB', 'CXBLPF', 'CXPPMM',
  'INPT0', 'INPT1', 'INPT2', 'INPT3', 'INPT4', 'INPT5',
];

function dumpRiot(m: Atari2600Machine): string {
  const { riot, controls } = m;
  const t = m.cpu.tStates;
  const down = (which: 'reset' | 'select'): string => (controls.isOn(which) ? 'pressed' : 'up');
  return [
    `SWCHA $0280 = ${hx(riot.portAPins)}  SWACNT ${hx(riot.ddra)}  output ${hx(riot.ora)}   ${controls.kind}`,
    `SWCHB $0282 = ${hx(riot.portBPins)}  SWBCNT ${hx(riot.ddrb)}  output ${hx(riot.orb)}`,
    `        reset ${down('reset')}, select ${down('select')}, TV ${controls.isOn('color') ? 'colour' : 'b/w'}, ` +
      `difficulty left ${controls.isOn('leftA') ? 'A' : 'B'} right ${controls.isOn('rightA') ? 'A' : 'B'}`,
    `INTIM $0284 = ${hx(riot.timerAt(t))}  a step every ${riot.timerRate} cycles  flags ${hx(riot.peek(0x05, t))}`,
  ].join('\n');
}

function dumpCartridge(m: Atari2600Machine): string {
  const { cart } = m.memory;
  if (cart.data === null) return 'No cartridge';
  return [
    `${cart.name}: ${cart.data.length} bytes on ${boardInfo(cart.board).label}`,
    `Bank    ${cart.banksInUse}`,
    ...cart.layout().map(part => `$${(0xF000 + part.from).toString(16).toUpperCase()}-$${(0xF000 + part.to).toString(16).toUpperCase()}  read ${part.read}, write ${part.write}`),
    ...cart.fetchers.map(({ name, value, note }) => `${name}     ${value}  ${note}`),
    ...(cart.ramBytes.length > 0 ? [`RAM     ${cart.ramBytes.length} bytes`] : []),
  ].join('\n');
}

export function atari2600Chips(m: Atari2600Machine): ChipSection[] {
  return [
    { name: 'tia', description: 'The TIA: beam, playfield, players, missiles, ball, collisions, sound and input pins', dump: () => dumpTia(m) },
    { name: 'riot', description: 'The 6532: controller and switch ports, and the interval timer', dump: () => dumpRiot(m) },
    { name: 'cartridge', description: 'The cartridge: its board, and which banks are in', dump: () => dumpCartridge(m) },
  ];
}
