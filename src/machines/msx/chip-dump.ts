/**
 * The MSX's chips for the debugger's `chip_state`: the VDP (a TMS9918A, or the
 * MSX2's V9938), the MSX2's clock, the
 * AY-3-8910 PSG, the 8255 PPI as the MSX wires it, the slot map it selects,
 * a cartridge's mapper and SCC when one is in, and the floppy interface's
 * WD2793 with the card's drive/side/motor latches when it is fitted.
 *
 * Everything is read from the chips' own state, never through the ports: a
 * dump clears no VDP status flag and moves no VRAM pointer. The wiring follows
 * the MSX Technical Handbook (PPI port A = primary slot per page, port C =
 * keyboard row, cassette motor (low = on), cassette out, CAPS LED (low = on),
 * key click; PSG port A = joystick, port B bit 6 = joystick select, bit 7 =
 * kana LED (low = on)) and the MSX Wiki's SCC page (f = 3.58 MHz / 32(TP+1)).
 * The disk card's latches are as `peripherals/disk-interface.ts` documents
 * them: 7FFC side (bit 0), 7FFD drive (bits 0-1, 3 = none), LED (bit 6), motor
 * (bit 7); the compact family's 7FBC packs drive (one-hot), side and motor.
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { ayLines } from '@/debug/chips/ay-3-891x.ts';
import { cHex as hx, hertz } from '@/debug/chips/format.ts';
import { tmsLines } from '@/debug/chips/tms9918a.ts';
import { v9938Lines } from '@/debug/chips/v9938.ts';
import { V9938 } from '@/cores/v9938.ts';
import { wd179xLines } from '@/debug/chips/wd179x.ts';
import type { MsxClock } from './msx-clock.ts';
import type { MsxDevice } from './msx-memory.ts';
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

const DEVICE_NAMES: Readonly<Record<MsxDevice, string>> = {
  empty: 'empty',
  bios: 'BIOS and MSX BASIC ROM',
  'sub-rom': 'MSX2 sub-ROM',
  firmware: 'firmware ROM',
  cartridge: 'cartridge',
  ram: 'RAM',
  mapper: 'RAM',
  disk: 'Disk BASIC ROM and the WD2793 registers',
  'disk-registers': 'the WD2793 registers',
};

function dumpSlots(m: MsxMachine): string {
  const mem = m.memory;
  const lines: string[] = [];
  for (let page = 0; page < 4; page++) {
    const s = mem.pageSource(page);
    const from = hx(page * 0x4000, 4), to = hx(page * 0x4000 + 0x3FFF, 4);
    const detail = s.device === 'cartridge' ? ` (${mem.cart.mapper})` : s.segment !== null ? ` segment ${s.segment}` : '';
    lines.push(`${from}-${to}  slot ${s.slot}${s.subSlot === null ? '  ' : `-${s.subSlot}`}  ${DEVICE_NAMES[s.device]}${detail}`);
  }
  const expanded = [0, 1, 2, 3].filter(s => mem.isExpanded(s));
  lines.push(expanded.length === 0
    ? 'no slot is expanded'
    : `expanded: ${expanded.map(s => `slot ${s} (register reads ${hx(mem.getExpansionRegister(s))})`).join(', ')}`);
  if (mem.hasMapper) {
    lines.push(`mapper ports 0xFC-0xFF read ${[0, 1, 2, 3].map(p => hx(mem.getMapper(p))).join(' ')}, ${mem.ramBankCount} segments of 16KB`);
  }
  return lines.join('\n');
}

function dumpClock(clock: MsxClock): string {
  const t = clock.chip.getTime();
  const two = (n: number) => String(n).padStart(2, '0');
  return [
    `${two(t.day)}/${two(t.month)}/${1980 + t.year} ${two(t.hour)}:${two(t.min)}:${two(t.sec)}, weekday ${t.weekday} (as of the last access)`,
    `mode register ${hx(clock.chip.read(0x0D))}, register ${hx(clock.address)} selected`,
  ].join('\n');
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

/** Drive letters by controller unit (the WD179x dump adds the colon). */
const DRIVE_NAMES = ['A', 'B'] as const;

function dumpFdc(m: MsxMachine): string {
  const di = m.diskIf;
  const latch = di.controlLatch;
  const unit = di.selectedUnit;
  const drive = unit < 2 ? `drive ${DRIVE_NAMES[unit]}:` : 'no drive';
  const card = di.layout === 'standard'
    ? [
      `card registers at 0x7FF8-0x7FFF (mirrored at 0xBFF8): side latch 0x7FFC ${hx(di.sideRegister)} (side ${di.selectedSide})`,
      `drive latch 0x7FFD ${hx(latch)}: ${drive} selected, in-use LED ${latch & 0x40 ? 'on' : 'off'}, motor ${di.motorOn ? 'on' : 'off'}`,
      `flags 0x7FFF: INTRQ ${di.intrqFlag ? 'set' : 'clear'} (bit 7), DRQ ${m.fdc.drq ? 'set' : 'clear'} (bit 6)`,
    ]
    : [
      `card registers at 0x7FB8-0x7FBC (mirrored at 0xBFB8): latch 0x7FBC ${hx(latch)}: ` +
        `${drive} selected, side ${di.selectedSide}, motor ${di.motorOn ? 'on' : 'off'}`,
      `flags 0x7FBC: INTRQ ${di.intrqFlag ? 'set' : 'clear'} (bit 7), DRQ ${m.fdc.drq ? 'set' : 'clear'} (bit 6, low when set)`,
    ];
  return [...card, ...wd179xLines(m.fdc, hx, DRIVE_NAMES)].join('\n');
}

export function msxChips(m: MsxMachine): ChipSection[] {
  const { vdp, clock } = m;
  const chips: ChipSection[] = [
    vdp instanceof V9938
      ? { name: 'vdp', description: 'The V9938 VDP (0x98-0x9B): mode, tables, colours, scrolling and interrupts', dump: () => v9938Lines(vdp, hx).join('\n') }
      : { name: 'vdp', description: 'The TMS9918A/9929A VDP (0x98 data, 0x99 control): mode, tables, colours, status and sprites', dump: () => tmsLines(vdp, hx).join('\n') },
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
  if (clock) chips.push({ name: 'rtc', description: 'The RP-5C01 clock (0xB4 register, 0xB5 data)', dump: () => dumpClock(clock) });
  if (m.memory.hasCartridge) {
    chips.push({ name: 'cart', description: 'The cartridge in slot 1: size, mapper, bank registers and SCC', dump: () => dumpCartridge(m) });
  }
  if (m.memory.hasDiskInterface) {
    chips.push({ name: 'fdc', description: 'The floppy interface in slot 3: its WD2793 and the drive, side and motor latches', dump: () => dumpFdc(m) });
  }
  return chips;
}
