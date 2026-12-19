/**
 * The SN76489's three tones and noise (TI SN76489AN data sheet): a tone sounds
 * clock / (32 N); a period of 0 counts as 1024 on the TI parts and holds the
 * output on the Sega's. Attenuation steps are 2 dB; 15 is off. Noise bits 0-1
 * pick the shift rate (N = 16, 32, 64, or tone 2's period), bit 2 white noise.
 */

import type { Sn76489 } from '@/cores/sn76489.ts';
import type { HexFormat } from './format.ts';


function volume(att: number): string {
  if (att === 15) return 'off';
  return `attenuation ${att} (${att === 0 ? 'full' : `−${att * 2} dB`})`;
}

export function sn76489Lines(p: Sn76489, hx: HexFormat): string[] {
  const lines: string[] = [];
  for (let ch = 0; ch < 3; ch++) {
    const n = p.tonePeriod[ch];
    let pitch: string;
    if (p.variant === 'sega' && n <= 1) pitch = 'held (no tone)';
    else pitch = `${(p.clockHz / (32 * (n === 0 ? 0x400 : n))).toFixed(1)} Hz`;
    lines.push(`tone ${ch}  period ${hx(n, 3)}  ${pitch}  ${volume(p.attenuation[ch])}`);
  }
  const nc = p.noiseControl;
  const rate = (nc & 3) === 3 ? 'clocked by tone 2' : `clocked as tone period ${hx(16 << (nc & 3), 3)}`;
  lines.push(`noise   control ${hx(nc)}  ${nc & 4 ? 'white' : 'periodic'}, ${rate}  ${volume(p.attenuation[3])}`);
  const reg = p.latchedRegister;
  const regName = reg === 7 ? 'noise volume' : reg === 6 ? 'noise control' : `tone ${reg >> 1} ${reg & 1 ? 'volume' : 'period'}`;
  lines.push(`latched register ${reg} (${regName})`);
  return lines;
}
