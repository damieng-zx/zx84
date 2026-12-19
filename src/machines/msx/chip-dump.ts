/**
 * The MSX's chips for the debugger's `chip_state`: the TMS9918A VDP, the
 * AY-3-8910 PSG, the 8255 PPI as the MSX wires it, the slot map it selects,
 * and a cartridge's mapper and SCC when one is in.
 *
 * Everything is read from the chips' own state, never through the ports: a
 * dump clears no VDP status flag and moves no VRAM pointer. The wiring follows
 * the MSX Technical Handbook (PPI port A = primary slot per page, port C =
 * keyboard row, cassette motor (low = on), cassette out, CAPS LED (low = on),
 * key click; PSG port A = joystick, port B bit 6 = joystick select, bit 7 =
 * kana LED (low = on)) and the MSX Wiki's SCC page (f = 3.58 MHz / 32(TP+1)).
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { ayLines } from '@/debug/chips/ay-3-891x.ts';
import { cHex as hx, hertz } from '@/debug/chips/format.ts';
import { tmsLines } from '@/debug/chips/tms9918a.ts';
import type { MsxMachine } from './msx-machine.ts';

/** The cartridge slot's clock, which the SCC divides. */
const SCC_CLOCK = 3_579_545;

function dumpPpi(m: MsxMachine): string {
  const a = m.ppi.readA();
  const c = m.ppi.readC();
  const pages = [0, 1, 2, 3].map(p => `page ${p} slot ${(a >> (p * 2)) & 3}`).join(', ');
  return [
    `port A ${hx(a)}  primary slots: ${pages}`,
    `port B ${hx(m.ppi.readB())}  keyboard columns of row ${c & 0x0F} (input, a 0 is a key down)`,
    `port C ${hx(c)}  keyboard row ${c & 0x0F}, cassette motor ${(c & 0x10) === 0 ? 'on' : 'off'}, ` +
      `cassette out ${(c >> 5) & 1}, CAPS LED ${(c & 0x40) === 0 ? 'on' : 'off'}, key click ${(c >> 7) & 1}`,
  ].join('\n');
}

function dumpSlots(m: MsxMachine): string {
  const mem = m.memory;
  const lines: string[] = [];
  for (let page = 0; page < 4; page++) {
    const s = mem.pageSource(page);
    const from = hx(page * 0x4000, 4), to = hx(page * 0x4000 + 0x3FFF, 4);
    lines.push(`${from}-${to}  slot ${s.slot}${s.subSlot === null ? '  ' : `-${s.subSlot}`}  ${s.contents}`);
  }
  const expanded = [0, 1, 2, 3].filter(s => mem.isExpanded(s));
  lines.push(expanded.length === 0
    ? 'no slot is expanded'
    : `expanded: ${expanded.map(s => `slot ${s} (register reads ${hx(mem.getExpansionRegister(s))})`).join(', ')}`);
  return lines.join('\n');
}

function dumpCartridge(m: MsxMachine): string {
  const cart = m.memory.cart;
  if (cart.rom === null) return 'no cartridge';
  const lines = [
    `${cart.rom.length / 1024}KB, mapper ${cart.mapper}${cart.sram !== null ? `, ${cart.sram.length / 1024}KB SRAM` : ''}`,
  ];
  if (cart.isMega) {
    lines.push(`bank registers, by 8KB segment from 0x4000: ${[2, 3, 4, 5].map(s => hx(cart.regs[s])).join(' ')}`);
  }
  const scc = cart.scc;
  if (scc !== null) {
    lines.push(`SCC ${cart.sccActive ? 'switched in at 0x9800' : 'switched out'}, deformation ${hx(scc.deform)}`);
    for (let ch = 0; ch < 5; ch++) {
      const tp = scc.period[ch];
      lines.push(`  channel ${ch + 1}  period ${hx(tp, 3)}  ${hertz(SCC_CLOCK / (32 * (tp + 1))).padEnd(10)}` +
        `volume ${scc.volume[ch]}  ${(scc.enable & (1 << ch)) !== 0 ? 'on' : 'off'}`);
    }
  }
  return lines.join('\n');
}

export function msxChips(m: MsxMachine): ChipSection[] {
  const chips: ChipSection[] = [
    { name: 'vdp', description: 'The TMS9918A/9929A VDP (0x98 data, 0x99 control): mode, tables, colours, status and sprites', dump: () => tmsLines(m.vdp, hx).join('\n') },
    {
      name: 'psg',
      description: 'The AY-3-8910 PSG (0xA0-0xA2): three tones, noise, envelope and the joystick ports',
      dump: () => [
        ...ayLines(m.ay, { hex: hx, portA: 'joystick input', portB: 'joystick select (bit 6), kana LED (bit 7)' }),
        `joystick port ${(m.ay.regs[15] >> 6) & 1 ? 2 : 1} selected, kana LED ${m.kanaLed ? 'on' : 'off'}`,
      ].join('\n'),
    },
    { name: 'ppi', description: 'The 8255 PPI (0xA8-0xAB): primary slots, keyboard row, cassette, CAPS LED and key click', dump: () => dumpPpi(m) },
    { name: 'slots', description: 'The slot each 16KB page shows, and what is in it', dump: () => dumpSlots(m) },
  ];
  if (m.memory.hasCartridge) {
    chips.push({ name: 'cart', description: 'The cartridge in slot 1: size, mapper, bank registers and SCC', dump: () => dumpCartridge(m) });
  }
  return chips;
}
