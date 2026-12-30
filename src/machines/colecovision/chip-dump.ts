/**
 * The Colecovision's chips for the debugger's `chip_state`: the TMS9928A (or
 * TMS9929A) VDP, the SN76489AN PSG, the two controller ports, the RAM and the
 * cartridge.
 *
 * Everything is read from the chips' own state, never through the ports, so a
 * dump clears no VDP status flag and moves no VRAM pointer.
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { cHex as hx } from '@/debug/chips/format.ts';
import { sn76489Lines } from '@/debug/chips/sn76489.ts';
import { tmsLines } from '@/debug/chips/tms9918a.ts';
import { cartridgeHeader } from './cartridge.ts';
import type { ColecovisionMachine } from './colecovision-machine.ts';

function dumpControllers(m: ColecovisionMachine): string {
  const c = m.controllers;
  return [
    `${c.joystickMode ? 'joystick' : 'keypad'} half selected (${c.joystickMode ? '0xC0' : '0x80'} written last)`,
    ...[0, 1].map(p => {
      const v = c.read(p);
      const low = c.joystickMode
        ? ['up', 'right', 'down', 'left'].filter((_, i) => (v & (1 << i)) === 0).join(' ') || 'centred'
        : `key ${c.heldKeys(p).join(' ') || 'none'}`;
      return `port ${hx(p === 0 ? 0xFC : 0xFF)}  controller ${p + 1} reads ${hx(v)}: ${low}, ` +
        `${c.joystickMode ? 'left' : 'right'} fire ${v & 0x40 ? 'up' : 'down'}`;
    }),
  ].join('\n');
}

function dumpCartridge(m: ColecovisionMachine): string {
  const size = m.memory.cartSize;
  const header = cartridgeHeader(m.memory.cartridgeBytes());
  const last = 0x8000 + size - 1;
  return [
    `${size} bytes at 0x8000-${hx(last, 4)}${last < 0xFFFF ? '; the rest of the window is empty and reads 0xFF' : ''}`,
    header === 'title' ? 'header AA 55: the BIOS shows its title screen first'
      : header === 'direct' ? 'header 55 AA: the BIOS starts it at once'
      : 'no header: the BIOS will not start it',
  ].join('\n');
}

export function colecovisionChips(m: ColecovisionMachine): ChipSection[] {
  const chips: ChipSection[] = [
    { name: 'vdp', description: 'The TMS9928A/9929A VDP (0xBE data, 0xBF control): mode, tables, colours, status and sprites', dump: () => tmsLines(m.vdp, hx).join('\n') },
    { name: 'psg', description: 'The SN76489AN PSG (0xFF): three tones and noise', dump: () => sn76489Lines(m.psg, hx).join('\n') },
    { name: 'controllers', description: 'The two hand controllers: the half selected and what each port reads', dump: () => dumpControllers(m) },
    { name: 'ram', description: 'The RAM: which is fitted and where it answers', dump: () => m.memory.expansionFitted
      ? '24KB expansion fitted: 0x2000-0x7FFF is RAM, in place of the console\'s 1KB'
      : 'the console\'s 1KB, repeated through 0x6000-0x7FFF; 0x2000-0x5FFF is empty and reads 0xFF' },
  ];
  if (m.memory.cartSize > 0) {
    chips.push({ name: 'cart', description: 'The cartridge: its size and the header the BIOS looks for', dump: () => dumpCartridge(m) });
  }
  return chips;
}
