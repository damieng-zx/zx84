/**
 * The TI-99/4A's chips for the debugger's `chip_state`. Everything is read from
 * the chips' own state, never through the bus: no VDP status flag is cleared
 * and no GROM address moves on.
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { duration } from '@/debug/chips/format.ts';
import { sn76489Lines } from '@/debug/chips/sn76489.ts';
import { wd179xLines } from '@/debug/chips/wd179x.ts';
import { tmsLines } from '@/debug/chips/tms9918a.ts';
import type { Tms9901 } from '@/cores/tms9901.ts';
import type { HexFormat } from '@/debug/chips/format.ts';
import { TI99_CPU_CLOCK } from './constants.ts';
import type { Ti99Machine } from './ti99-machine.ts';

/** TI's own notation: >83E0. */
const hx: HexFormat = (v, digits = 2) => `>${v.toString(16).toUpperCase().padStart(digits, '0')}`;

/** The numbers of the bits set in `bits`, or `none`. */
function numbers(bits: number, none: string): string {
  const set = [];
  for (let n = 0; n < 16; n++) if (bits & (1 << n)) set.push(n);
  return set.length > 0 ? set.join(' ') : none;
}

function psiLines(p: Tms9901): string[] {
  const period = p.clockRegister * 64 / TI99_CPU_CLOCK;
  return [
    `mode: ${p.clockMode ? 'clock' : 'interrupt'}`,
    `interrupt masks ${hx(p.mask, 4)}: levels ${numbers(p.mask, 'none')} enabled; ` +
      `${p.interruptRequested ? `level ${numbers(p.requests(), '')} asking` : 'none asking'}`,
    `ports: outputs ${numbers(p.directions, 'none')}; high ${numbers(p.outputs & p.directions, 'none')}`,
    `timer: register ${hx(p.clockRegister, 4)} (${p.clockRegister === 0 ? 'off' : `every ${duration(period)}`}), ` +
      `count ${hx(p.decrementer, 4)}, read register ${hx(p.clockRead, 4)}${p.timerPending ? ', interrupt pending' : ''}`,
  ];
}

function cartridgeLines(m: Ti99Machine): string[] {
  const c = m.memory.cartridge;
  if (!c.fitted) return ['no cartridge'];
  return [
    `${c.name}: ${c.board} board, ${c.rom.length / 1024}K ROM, ${Math.ceil(c.grom.length / 1024)}K GROM, ${c.ram.length / 1024}K RAM`,
    c.banks === 1 ? 'no banks' : `bank ${c.bank} of ${c.banks}`,
  ];
}

function speechLines(m: Ti99Machine): string[] {
  const { chip, fitted, vocabulary } = m.speech;
  if (!fitted) return ['not fitted'];
  const source = chip.external ? 'data from the CPU' : 'the vocabulary';
  return [
    `status ${hx(chip.status)}: ${chip.talking ? `speaking from ${source}` : chip.external ? 'waiting for speech data' : 'silent'}; ${chip.spoken} phrases so far`,
    `buffer: ${chip.fifoCount} of 16 bytes`,
    `vocabulary ${vocabulary ? 'fitted' : 'missing (an empty one stands in)'}; next address ${hx(chip.rom.address, 4)}`,
  ];
}

function cassetteLines(m: Ti99Machine): string[] {
  const { deck, recorder } = m.cassette;
  return [
    deck.loaded ? `${deck.name}: ${deck.seconds.toFixed(1)}s in, ${deck.playing ? 'Play down' : 'stopped'}` : 'no tape',
    `motor ${deck.motor ? 'on' : 'off'}; input ${deck.inputBit}; ${recorder.count} changes of the output recorded`,
  ];
}

function diskLines(m: Ti99Machine): string[] {
  const { disk } = m;
  if (!disk.present) return ['not fitted'];
  return [
    `ROM switched ${disk.paged ? 'in' : 'out'}; motor ${disk.motorOn ? 'on' : 'off'}; the CPU ${disk.holdsCpu ? 'waits' : 'does not wait'} for data`,
    ...wd179xLines(disk.fdc, hx, ['DSK1', 'DSK2', 'DSK3']),
  ];
}

export function ti99Chips(m: Ti99Machine): ChipSection[] {
  const { grom } = m.memory;
  return [
    { name: 'vdp', description: 'The TMS9918A or 9929A video chip (>8800, >8C00): mode, tables, colours, status and sprites', dump: () => tmsLines(m.vdp, hx).join('\n') },
    { name: 'psg', description: 'The TMS9919 (SN76489) sound chip (>8400): three tones and noise', dump: () => sn76489Lines(m.psg, hx).join('\n') },
    {
      name: 'psi',
      description: 'The TMS9901 (CRU bits 0-31): interrupts, timer, and the keyboard and cassette ports',
      dump: () => [
        ...psiLines(m.psi),
        `keyboard column ${m.keyColumn} picked; ALPHA LOCK ${m.keyboard.alphaLock ? 'down' : 'up'}`,
      ].join('\n'),
    },
    {
      name: 'grom',
      description: 'The console and cartridge GROMs (>9800, >9C00): the address counter they share and the byte fetched ahead',
      dump: () => `next read: ${hx(grom.buffer)} from G${hx(grom.readAddress, 4)}; address counter ${hx(grom.address, 4)}`,
    },
    { name: 'cart', description: 'The cartridge port (>6000): its board, sizes and bank', dump: () => cartridgeLines(m).join('\n') },
    { name: 'speech', description: 'The speech synthesizer (>9000, >9400): its TMS5200, buffer and vocabulary address', dump: () => speechLines(m).join('\n') },
    { name: 'fdc', description: 'The disk controller card (CRU >1100, >5FF0): its FD1771 and drives', dump: () => diskLines(m).join('\n') },
    { name: 'tape', description: 'The cassette port (CRU bits 22, 25 and 27): the tape, its motor, and what has been recorded', dump: () => cassetteLines(m).join('\n') },
  ];
}
