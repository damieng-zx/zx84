/**
 * The SG-1000 / SC-3000's chips for the debugger's `chip_state`: the VDP, the
 * PSG, the 8255 (SC-3000), the joysticks and the cartridge.
 *
 * Everything is read from the chips' own state, never through the ports, so a
 * dump clears no VDP status flag and moves no VRAM pointer.
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { cHex as hx } from '@/debug/chips/format.ts';
import { sn76489Lines } from '@/debug/chips/sn76489.ts';
import { upd765Lines } from '@/debug/chips/upd765a.ts';
import { tmsLines } from '@/debug/chips/tms9918a.ts';
import { sgBoard } from './cartridge.ts';
import { isSc3000 } from './models.ts';
import type { Sg1000Machine } from './sg1000-machine.ts';

function dumpJoysticks(m: Sg1000Machine): string {
  const lines = m.keyboard.readJoysticks();
  const names = ['up', 'down', 'left', 'right', 'left button', 'right button'];
  return [0, 1].map(p => {
    const held = names.filter((_, i) => (lines & (1 << (p * 6 + i))) === 0);
    return `joystick ${p + 1}: ${held.join(', ') || 'at rest'}`;
  }).join('\n');
}

function dumpPpi(m: Sg1000Machine): string {
  const p = m.ppi;
  const c = p.driven(2);
  const row = m.keyboardRow;
  return [
    `control ${hx(p.control)}  port A ${p.direction(0) ? 'output' : 'input'}, port B ${p.direction(1) ? 'output' : 'input'}, ` +
      `port C driven ${hx(p.direction(2))}`,
    `port C ${hx(c)}  keyboard row ${row}${row === 7 ? ' (the joysticks)' : ''}, tape out ${c >> 3 & 1}, printer data ${c >> 5 & 1}, ` +
      `printer reset ${c >> 6 & 1}, feed ${c >> 7}`,
    `row ${row} reads ${hx(m.keyboard.readRow(row), 3)} (12 columns, 0 = pressed)`,
    `tape: ${m.tape.loaded ? m.cassette.running ? 'moving' : 'held' : 'none'}`,
  ].join('\n');
}

function dumpCartridge(m: Sg1000Machine): string {
  const mem = m.memory;
  const board = sgBoard(mem.cartridgeBoard);
  const size = mem.cartridgeRom?.length ?? 0;
  return [
    mem.cartridgeBanks
      ? `${size / 1024}K of ROM; 16K banks ${mem.cartridgeBanks.map((b, i) => `${b} at ${hx(i * 0x4000, 4)}`).join(', ')}`
      : `${size} bytes of ROM at 0x0000-0xBFFF${size < 0xC000 ? ', repeated through it' : ''}`,
    board.ramSize === 0 ? 'no RAM of its own'
      : `${board.ramSize / 1024}K of RAM at ${hx(board.ramBase, 4)}-${hx(board.ramEnd - 1, 4)}` +
        (board.ramEnd - board.ramBase > board.ramSize ? ', repeated through it' : '') +
        (mem.workRamReplaced ? ', in place of the machine\'s' : ''),
    ...(mem.tablet ? [`drawing tablet: pen at ${Math.round(mem.tablet.x)},${Math.round(mem.tablet.y)}, ${mem.tablet.down ? 'pressed' : 'lifted'}`] : []),
  ].join('\n');
}

function dumpSf7000(m: Sg1000Machine): string {
  const { ppi, romPaged, motorOn } = m.sf7000;
  const c = ppi.driven(2);
  return [
    `0x0000-0x3FFF reads ${romPaged ? 'the start-up ROM' : 'RAM'}`,
    `port C ${hx(c)}, driven ${hx(ppi.direction(2))}  motor ${motorOn ? 'on' : 'off'}, terminal count ${c >> 2 & 1}, controller reset ${c >> 3 & 1}`,
  ].join('\n');
}

export function sg1000Chips(m: Sg1000Machine): ChipSection[] {
  const chips: ChipSection[] = [
    { name: 'vdp', description: 'The TMS9918A family VDP (0xBE data, 0xBF control): mode, tables, colours, status and sprites', dump: () => tmsLines(m.vdp, hx).join('\n') },
    { name: 'psg', description: 'The SN76489AN PSG (0x7F): three tones and noise', dump: () => sn76489Lines(m.psg, hx).join('\n') },
  ];
  if (isSc3000(m.model)) {
    chips.push({ name: 'ppi', description: 'The 8255 (0xDC-0xDF): keyboard row, cassette and printer lines', dump: () => dumpPpi(m) });
  }
  chips.push({ name: 'joysticks', description: 'The two joysticks', dump: () => dumpJoysticks(m) });
  if (m.sf7000.fitted) {
    chips.push(
      { name: 'sf7000', description: 'The SF-7000 (0xE4-0xE7): its ROM, motor and disk controller lines', dump: () => dumpSf7000(m) },
      { name: 'fdc', description: 'The SF-7000\'s uPD765A (0xE0, 0xE1) and the head and disk in its drive', dump: () => upd765Lines(m.sf7000.fdc, hx, ['A']).join('\n') },
    );
  }
  if (m.memory.cartridgeRom) {
    chips.push({ name: 'cart', description: 'The cartridge: its ROM and any RAM on its board', dump: () => dumpCartridge(m) });
  }
  return chips;
}
