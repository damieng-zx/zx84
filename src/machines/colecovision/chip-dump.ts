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
import { ayLines } from '@/debug/chips/ay-3-891x.ts';
import { sn76489Lines } from '@/debug/chips/sn76489.ts';
import { tmsLines } from '@/debug/chips/tms9918a.ts';
import { cartridgeHeader } from './cartridge.ts';
import type { ColecovisionMachine } from './colecovision-machine.ts';

function dumpControllers(m: ColecovisionMachine): string {
  const c = m.controllers;
  return [
    `${c.kind} controllers; ${c.joystickMode ? 'joystick' : 'keypad'} half selected (${c.joystickMode ? '0xC0' : '0x80'} written last)`,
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
  const { cartBanks, cartBank } = m.memory;
  return [
    cartBanks > 0
      ? `MegaCart, ${size} bytes in ${cartBanks} banks of 16K: bank ${cartBanks - 1} fixed at 0x8000, bank ${cartBank} at 0xC000`
      : `${size} bytes at 0x8000-${hx(last, 4)}${last < 0xFFFF ? '; the rest of the window is empty and reads 0xFF' : ''}`,
    header === 'title' ? 'header AA 55: the BIOS shows its title screen first'
      : header === 'direct' ? 'header 55 AA: the BIOS starts it at once'
      : 'no header: the BIOS will not start it',
  ].join('\n');
}

function dumpRam(m: ColecovisionMachine): string {
  const { expansion, expansionRamIn, biosReplaced } = m.memory;
  const fitted = expansion === 'ram24k' ? '24K RAM' : 'Super Game Module';
  return [
    `expansion: ${expansion === 'none' ? 'none' : fitted}`,
    expansionRamIn
      ? '0x2000-0x7FFF is the expansion\'s RAM, in place of the console\'s 1KB'
      : 'the console\'s 1KB, repeated through 0x6000-0x7FFF; 0x2000-0x5FFF is empty and reads 0xFF',
    `0x0000-0x1FFF is ${biosReplaced ? 'the expansion\'s RAM' : 'the BIOS'}`,
  ].join('\n');
}

export function colecovisionChips(m: ColecovisionMachine): ChipSection[] {
  const chips: ChipSection[] = [
    { name: 'vdp', description: 'The TMS9928A/9929A VDP (0xBE data, 0xBF control): mode, tables, colours, status and sprites', dump: () => tmsLines(m.vdp, hx).join('\n') },
    { name: 'psg', description: 'The SN76489AN PSG (0xFF): three tones and noise', dump: () => sn76489Lines(m.psg, hx).join('\n') },
    { name: 'controllers', description: 'The two hand controllers: the half selected and what each port reads', dump: () => dumpControllers(m) },
    { name: 'ram', description: 'The RAM: which is fitted and where it answers', dump: () => dumpRam(m) },
  ];
  if (m.memory.expansion === 'sgm') {
    chips.push({ name: 'ay', description: 'The Super Game Module\'s AY-3-8910 (0x50-0x52)', dump: () => ayLines(m.ay, { hex: hx }).join('\n') });
  }
  if (m.memory.cartSize > 0) {
    chips.push({ name: 'cart', description: 'The cartridge: its size and the header the BIOS looks for', dump: () => dumpCartridge(m) });
  }
  return chips;
}
