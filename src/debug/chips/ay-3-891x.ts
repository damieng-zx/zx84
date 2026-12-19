/**
 * The AY-3-8910 / 8912 PSG as a chip dump shows it: the three tone channels
 * with their pitch, the mixer, the noise generator, the envelope, and the I/O
 * ports. Read from the chip's register file, never through its bus, so a dump
 * changes nothing.
 *
 * The decoding follows the General Instrument AY-3-8910/8912 data sheet:
 * tone f = clock / (16·TP), noise f = clock / (16·NP), one envelope ramp lasts
 * 256·EP / clock; a period of 0 behaves as 1. R7 bits 0-5 are active low
 * (0 = tone or noise on); bits 6 and 7 set the I/O ports' direction (1 = output).
 */

import type { AY3891x } from '@/cores/ay-3-8910.ts';
import { duration, hertz, type HexFormat } from './format.ts';

/** What the machine wires to the chip. */
export interface AyWiring {
  readonly hex: HexFormat;
  /** Ports the package brings out: 2 on the 8910, 1 on the 8912 (default 2). */
  readonly ports?: 1 | 2;
  /** What port A (R14) and port B (R15) drive or read, if anything. */
  readonly portA?: string;
  readonly portB?: string;
}

/** R13 shapes, as the data sheet draws them. */
const SHAPES = [
  '\\___ decay, then off', '\\___ decay, then off', '\\___ decay, then off', '\\___ decay, then off',
  '/___ attack, then off', '/___ attack, then off', '/___ attack, then off', '/___ attack, then off',
  '\\\\\\\\ repeated decay', '\\___ decay, then off', '\\/\\/ decay and attack, repeated', '\\\u203E\u203E\u203E decay, then held high',
  '//// repeated attack', '/\u203E\u203E\u203E attack, then held high', '/\\/\\ attack and decay, repeated', '/___ attack, then off',
] as const;

const REGISTER_NAMES = [
  'tone A fine', 'tone A coarse', 'tone B fine', 'tone B coarse', 'tone C fine', 'tone C coarse',
  'noise period', 'mixer', 'volume A', 'volume B', 'volume C',
  'envelope fine', 'envelope coarse', 'envelope shape', 'port A', 'port B',
] as const;

export function ayLines(ay: AY3891x, w: AyWiring): string[] {
  const r = ay.regs;
  const hx = w.hex;
  const clock = ay.chipFreq;
  const mixer = r[7];
  const lines: string[] = [];
  for (let ch = 0; ch < 3; ch++) {
    const tp = r[ch * 2] | ((r[ch * 2 + 1] & 0x0F) << 8);
    const amp = r[8 + ch] & 0x1F;
    const tone = (mixer & (1 << ch)) === 0 ? 'on ' : 'off';
    const noise = (mixer & (8 << ch)) === 0 ? 'on ' : 'off';
    const level = (amp & 0x10) !== 0 ? 'envelope' : amp === 0 ? 'volume 0 (silent)' : `volume ${amp}`;
    lines.push(`tone ${'ABC'[ch]}  period ${hx(tp, 3)}  ${hertz(clock / (16 * (tp || 1))).padEnd(10)}` +
      `tone ${tone}  noise ${noise}  ${level}`);
  }
  const np = r[6] & 0x1F;
  lines.push(`noise   period ${hx(np)}  ${hertz(clock / (16 * (np || 1)))}`);
  const ep = r[11] | (r[12] << 8);
  const shape = r[13] & 0x0F;
  lines.push(`envelope period ${hx(ep, 4)}  each ramp ${duration((256 * (ep || 1)) / clock)}` +
    `  shape ${hx(shape)}  ${SHAPES[shape]}`);

  const ports = w.ports ?? 2;
  const portLine = (n: 0 | 1, name: string, use: string | undefined): string => {
    const out = (mixer & (0x40 << n)) !== 0;
    return `port ${name}  ${hx(r[14 + n])}  ${out ? 'output' : 'input'}${use ? `  (${use})` : ''}`;
  };
  lines.push(`mixer   ${hx(mixer)}`);
  lines.push(portLine(0, 'A', w.portA));
  if (ports === 2) lines.push(portLine(1, 'B', w.portB));
  const sel = ay.selectedReg;
  lines.push(`selected register R${sel} (${REGISTER_NAMES[sel & 15]})`);
  lines.push(`clock ${hertz(clock)}`);
  return lines;
}
