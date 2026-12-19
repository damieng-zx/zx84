/**
 * The Z80 CTC's four channels, as `chip_state` shows them (Zilog Z80 CTC
 * Technical Manual): control word bit 7 interrupt enable, bit 6 counter (1)
 * or timer mode, bit 5 prescaler 256 (1) or 16, bit 3 timer start on a
 * CLK/TRG edge, bit 2 time constant follows. A timer counts the system clock
 * through its prescaler, so it reaches zero every prescaler × time constant
 * cycles (a constant of 0 is 256); a counter counts CLK/TRG edges.
 */

import type { Z80Ctc } from '@/cores/z80-ctc.ts';
import { duration, hertz, type HexFormat } from './format.ts';

export interface CtcWiring {
  hex: HexFormat;
  /** The CTC's system clock, Hz. */
  clockHz: number;
  /** What drives each channel's CLK/TRG input, and its ZC/TO output, if anything. */
  inputs?: readonly string[];
  outputs?: readonly string[];
}

export function ctcLines(ctc: Z80Ctc, w: CtcWiring): string[] {
  const hx = w.hex;
  const { vectorBase, channels } = ctc.debugState();
  const lines: string[] = [];
  channels.forEach((c, i) => {
    const counter = (c.control & 0x40) !== 0;
    const tc = c.timeConstant === 0 ? 256 : c.timeConstant;
    const prescale = c.control & 0x20 ? 256 : 16;
    const mode = counter
      ? `counter of CLK/TRG${i} edges${w.inputs?.[i] ? ` (${w.inputs[i]})` : ''}`
      : `timer ÷${prescale}${c.control & 0x08 ? ', started by CLK/TRG' : ''}`;
    const state = c.running ? 'running' : c.awaitingTrigger ? 'waiting for CLK/TRG' : c.tcFollows ? 'waiting for its time constant' : 'stopped';
    let rate = '';
    if (!counter && (c.running || c.awaitingTrigger)) {
      const s = (prescale * tc) / w.clockHz;
      rate = `, zero every ${duration(s)} (${hertz(1 / s)})`;
    }
    const irq = c.control & 0x80 ? 'interrupt on' : 'interrupt off';
    const flags = [c.intPending ? 'interrupt pending' : '', c.inService ? 'under service' : ''].filter(Boolean).join(', ');
    lines.push(`channel ${i}  control ${hx(c.control)}  ${mode}, ${irq}`);
    lines.push(`           time constant ${tc}  counter ${c.counter}  ${state}${rate}` +
      `${flags ? `; ${flags}` : ''}${w.outputs?.[i] ? `; ZC/TO${i} drives ${w.outputs[i]}` : ''}`);
  });
  const v = ctc.pendingVector();
  lines.push(`vector base ${hx(vectorBase)}  ${v < 0 ? 'no channel is requesting' : `requesting vector ${hx(v)} (channel ${(v >> 1) & 3})`}` +
    `${ctc.ieo ? '' : ', IEO low (a channel is under service)'}`);
  return lines;
}
