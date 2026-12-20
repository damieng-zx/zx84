import type { ChipSection } from '@/debug/chip-state.ts';
import { wd179xLines } from '@/debug/chips/wd179x.ts';
import { piaLines } from '@/debug/chips/m6820.ts';
import type { DragonMachine } from './dragon-machine.ts';

const hx = (v: number, digits = 2) => '$' + v.toString(16).toUpperCase().padStart(digits, '0');

export function dragonChips(m: DragonMachine): ChipSection[] {
  const { sam, vdg, cassette } = m;
  const chips: ChipSection[] = [
    { name: 'sam', description: 'MC6883 memory and display addressing', dump: () => [
      `SAM ${hx(sam.reg, 4)} TY=${Number(sam.ty)} P1=${Number(sam.p1)} M=${sam.m} R=${sam.r}`,
      `V=${sam.v} F=${sam.f} display ${hx(sam.displayBase & (m.memory.ram.length - 1), 4)}, ${sam.bytesPerRow} bytes per row, ${sam.linesPerRow} lines`,
    ].join('\n') },
    { name: 'vdg', description: `MC6847 ${m.standard} video`, dump: () =>
      `${vdg.modeName} A/G=${Number(vdg.ag)} GM=${vdg.gm} CSS=${Number(vdg.css)}` },
    { name: 'pia0', description: 'Keyboard, fire, sync and multiplexer', dump: () => piaLines(m.pia0, {
      hex: hx, base: 0xFF00, ports: ['Rows, fire and comparator', 'Columns and printer data'],
      lines: ['HS', 'SEL1', 'FS', 'SEL2'],
    }).join('\n') },
    { name: 'pia1', description: 'Cassette, printer, sound and video', dump: () => piaLines(m.pia1, {
      hex: hx, base: 0xFF20, ports: ['Tape in, strobe and DAC', m.model === 'dragon64' ? 'Busy, sound, ROM select and VDG' : 'Busy, sound, RAM sense and VDG'],
      lines: ['ACK', 'Motor', 'CART', 'SNDEN'],
    }).join('\n') },
    { name: 'analog', description: 'DAC and joystick comparator', dump: () =>
      `DAC ${m.dacCode}/63, axis ${m.muxSelect}, comparator ${Number(m.analog.comparator(m.muxSelect, m.dacCode))}` },
    { name: 'cassette', description: 'Cassette motor and signal', dump: () =>
      `Motor ${cassette.motor ? 'on' : 'off'}, block ${cassette.deck.position}, input ${Number(cassette.level)}` },
  ];
  if (m.fdcPresent) chips.push({ name: 'fdc', description: 'DragonDOS disk controller', dump: () => [
    `WD2797 latch $FF48 ${hx(m.dos.latch)}, drive ${m.dos.selectedDrive + 1}, NMI ${m.dos.latch & 32 ? 'enabled' : 'disabled'}`,
    ...wd179xLines(m.dos.fdc, hx, ['1', '2', '3', '4']),
  ].join('\n') });
  return chips;
}
