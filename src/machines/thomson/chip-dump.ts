import type { ChipSection } from '@/debug/chip-state.ts';
import type { M6820 } from '@/cores/m6820.ts';
import { piaLines } from '@/debug/chips/m6820.ts';
import { mc6846Lines } from '@/debug/chips/mc6846.ts';
import { CYCLES_PER_LINE } from './constants.ts';
import { COLOUR_NAMES } from './gate-array.ts';
import type { Mo5Machine } from './mo5-machine.ts';
import type { ThomsonMachine } from './thomson-machine.ts';
import type { To770Machine } from './to770-machine.ts';

const hx = (v: number, digits = 2) => '$' + v.toString(16).toUpperCase().padStart(digits, '0');

function gateSection(m: ThomsonMachine, base: number, window: string): ChipSection {
  return { name: 'gate', description: 'Gate array: picture, timing and light pen', dump: () => {
    const { t } = m.beam();
    return [
      `Border ${m.gate.border} (${COLOUR_NAMES[m.gate.border]}); ${window} shows the ${m.memory.pixelPlane ? 'pixels' : 'colours'}`,
      `Line ${Math.floor(t / CYCLES_PER_LINE)}, cycle ${t % CYCLES_PER_LINE}`,
      ...[0, 1, 2, 3].map((reg) => `${hx(base + reg, 4)} ${hx(m.gate.read(reg, t))}`),
    ].join('\n');
  } };
}

/** The PIA with its register selects crossed. */
function piaSection(
  name: string, pia: M6820, base: number, description: string,
  ports: readonly [string, string], lines: readonly [string, string, string, string],
): ChipSection {
  return { name, description, dump: () => [
    `Data registers at ${hx(base, 4)} (A) and ${hx(base + 1, 4)} (B), control registers at ${hx(base + 2, 4)} and ${hx(base + 3, 4)}`,
    ...piaLines(pia, { hex: hx, base, portB: base + 1, ports, lines }),
  ].join('\n') };
}

function gameSection(m: ThomsonMachine, base: number): ChipSection[] {
  return m.gameFitted ? [piaSection('game', m.game.pia, base, 'Game extension MC6821: joysticks and DAC',
    ['Joystick directions', 'Fire buttons and DAC'],
    ['Joystick 1, second button', 'Joystick 1, fire', 'Joystick 2, second button', 'Joystick 2, fire'])] : [];
}

function diskSection(m: ThomsonMachine, base: number): ChipSection[] {
  const { disk, disk: { fdc } } = m;
  return disk.present ? [{ name: 'disk', description: 'CD 90-640 disk controller: WD1770', dump: () => [
    `Control ${hx(base + 8, 4)} ${hx(disk.control)}: ${disk.drive < 0 ? 'no drive' : `drive ${disk.drive * 2 + disk.side} (side ${disk.side} of the ${disk.drive ? 'second' : 'first'} drive)`}, ${fdc.singleDensity ? 'single' : 'double'} density`,
    `Status ${hx(fdc.peek(0))}, track ${fdc.peek(1)}, sector ${fdc.peek(2)}, data ${hx(fdc.peek(3))}`,
    `Motor ${fdc.motorOn ? 'on' : 'off'}, ${fdc.busy ? 'busy' : 'idle'}; heads on tracks ${fdc.getUnitTrack(0)} and ${fdc.getUnitTrack(1)}`,
  ].join('\n') }] : [];
}

export function mo5Chips(m: Mo5Machine): ChipSection[] {
  return [
    gateSection(m, 0xA7E4, '$0000-$1FFF'),
    piaSection('pia', m.pia, 0xA7C0, 'System MC6821: video, border, tape, buzzer and keyboard',
      ['Video plane, border, light pen button and tape', 'Buzzer and keyboard'],
      ['Light pen', 'Tape motor', '50 Hz', 'unused']),
    ...gameSection(m, 0xA7CC),
    ...diskSection(m, 0xA7D0),
  ];
}

export function to770Chips(m: To770Machine): ChipSection[] {
  return [
    gateSection(m, 0xE7E4, '$4000-$5FFF'),
    { name: 'mc6846', description: 'MC6846: video, border, buzzer, tape and timer', dump: () => mc6846Lines(m.mc6846, {
      hex: hx, base: 0xE7C0, port: 'Video plane, light pen button, border, small-letters lamp and tape in',
      lines: ['extension bus', 'buzzer', 'tape out'],
    }).join('\n') },
    piaSection('pia', m.pia, 0xE7C8, 'System MC6821: keyboard, RAM bank and tape motor',
      ['Key row', 'Row number and RAM bank'],
      ['Picture', 'Tape motor', 'Light pen', 'Outside picture']),
    ...gameSection(m, 0xE7CC),
    ...diskSection(m, 0xE7D0),
  ];
}
