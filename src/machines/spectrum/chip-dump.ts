/**
 * The Spectrum's video chips as the debugger's `chip_state` shows them: the ULA
 * (with the Timex SCLD's port 0xFF on a TC2048 / 2068) and, when one is fitted,
 * ULAplus. Every dump reads the chips' own state, never the bus.
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { ulaPlusRgb, ULAPLUS_ENTRIES } from '@/machines/spectrum/ulaplus.ts';
import type { Spectrum } from '@/machines/spectrum/spectrum.ts';

const hx = (v: number): string => `0x${v.toString(16).toUpperCase().padStart(2, '0')}`;
const COLOUR_NAMES = ['black', 'blue', 'red', 'magenta', 'green', 'cyan', 'yellow', 'white'];

function dumpUla(s: Spectrum): string {
  const u = s.ula;
  const lines = [
    `Port 0xFE (last OUT) = ${hx(u.lastOut)}   border ${u.borderColor} (${COLOUR_NAMES[u.borderColor]})  MIC ${u.micBit}  EAR ${u.beeperBit}`,
    `FLASH phase ${u.flashState ? 'inverted' : 'normal'} (frame ${u.flashCounter} of 16)`,
    `Colours from ${u.plus !== null ? 'the ULAplus palette' : 'the ULA (16 colours)'}`,
  ];
  if (s.timex !== null) {
    const d = s.timex.dec;
    lines.push(`Port 0xFF (SCLD) = ${hx(d)}   screen mode ${d & 7}${(d & 4) !== 0 ? ' (hi-res)' : ''}  hi-res ink ${(d >> 3) & 7}  frame interrupt ${(d & 0x40) !== 0 ? 'disabled' : 'enabled'}`);
  }
  if (u.attrPerByte) lines.push('Hardware multicolour (Pentagon 1024): an attribute per bitmap byte');
  return lines.join('\n');
}

function dumpUlaPlus(s: Spectrum): string {
  const p = s.ulaplus;
  const group = ['palette', 'mode', 'reserved', 'reserved'][p.group];
  const lines = [
    `Register (0xBF3B) = ${hx(p.register)}   group ${group}${p.group === 0 ? `, entry ${p.register & 0x3F}` : ''}`,
    `Mode = ${hx(p.mode)}   palette ${p.paletteOn ? 'on' : 'off'}`,
    'Palette (G3R3B2, then 8-bit R G B), four CLUTs of 8 inks then 8 papers:',
  ];
  for (let i = 0; i < ULAPLUS_ENTRIES; i += 4) {
    const cells: string[] = [];
    for (let k = i; k < i + 4; k++) {
      const [r, g, b] = ulaPlusRgb(p.entries[k]);
      cells.push(`${String(k).padStart(2)}: ${hx(p.entries[k])} (${String(r).padStart(3)} ${String(g).padStart(3)} ${String(b).padStart(3)})`);
    }
    lines.push(`  ${cells.join('   ')}`);
  }
  return lines.join('\n');
}

function dumpSaaCard(s: Spectrum): string {
  const { chip, clocked } = s.saaCard;
  const r = chip.getRegisters();
  const lines = [
    `Clock ${clocked ? 'running' : 'stopped (send 0xF6 to 0xFFFD to start it)'}   selected register ${hx(chip.selectedRegister)}`,
    `Sound ${(r[0x1C] & 3) === 1 ? 'on' : 'off'} (0x1C = ${hx(r[0x1C])})   tone ${hx(r[0x14])}   noise ${hx(r[0x15])} / ${hx(r[0x16])}   envelopes ${hx(r[0x18])} ${hx(r[0x19])}`,
  ];
  for (let i = 0; i < 6; i++) {
    const octave = (r[0x10 + (i >> 1)] >> (4 * (i & 1))) & 7;
    lines.push(`  CH ${i}: left ${String(r[i] & 15).padStart(2)}  right ${String(r[i] >> 4).padStart(2)}  octave ${octave}  frequency ${hx(r[8 + i])}`);
  }
  return lines.join('\n');
}

export function spectrumChips(s: Spectrum): readonly ChipSection[] {
  const chips: ChipSection[] = [
    { name: 'ula', description: s.timex !== null ? 'Timex SCLD (the ULA)' : 'ULA: border, sound and display state', dump: () => dumpUla(s) },
  ];
  if (s.ulaplus.fitted) {
    chips.push({ name: 'ulaplus', description: 'ULAplus 64-colour palette', dump: () => dumpUlaPlus(s) });
  }
  if (s.saaCard.fitted) {
    chips.push({ name: 'saa1099', description: 'SAA1099 sound card', dump: () => dumpSaaCard(s) });
  }
  return chips;
}
