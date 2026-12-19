/**
 * The Lynx's chips for the debugger's `chip_state`: the 6845 CRTC, the bank
 * and video latches (what each 8K slot reads, where a store lands, the colour
 * planes and the screen the 6845 makes of them), the sound DAC with the
 * cassette relay, and the FD1793 with its drive latch on the 96K and 128K.
 *
 * Everything is read from the latches and the chips' own state, never through
 * the ports: the cassette input is not sampled (a read moves the tape on), and
 * the FD1793 is read through `debugState`, not its status register. The
 * meanings follow the port decode in `lynx-io.ts`, `lynx-memory.ts` and
 * `lynx-video.ts` (MAME's `camplynx.cpp`, the only detailed public
 * description of the machine): port &80 b1 the cassette motor (b3 on the
 * 128K), b2/b3 veto writes to the two 48K video pairs and pick the pair a
 * read sees, b4 the alternate green plane; port &84 D0-D5 the DAC; port &58
 * d0-d1 drive, d2 side, d3 motor, d4 RAM over the DOS ROM.
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { crtcLines } from '@/debug/chips/crtc-6845.ts';
import { ampersandHex as hx } from '@/debug/chips/format.ts';
import { wd179xLines } from '@/debug/chips/wd179x.ts';
import { LYNX_ACTIVE_HEIGHT, PORT_BANK_48, PORT_BANK_128 } from './constants.ts';
import type { LynxMachine } from './lynx-machine.ts';

function dumpVideo(m: LynxMachine): string {
  const mem = m.memory;
  const is128 = mem.is128k;
  const p80 = mem.controlPort;
  const r = m.crtc.regs;
  const slots = mem.slotLabels.map((label, s) =>
    `${hx(s * 0x2000, 4)} ${label === 'ROM 7' && m.hasDisk ? 'DOS ROM' : label}`);
  const writes = mem.writeTargets;
  const green = (p80 & 0x10) !== 0 ? 'alt green' : 'green';
  const geo = m.video.geometry;
  const cells = Math.min(r[1], geo.activeWidth >> 3);
  const lines = Math.min(r[6] * ((r[9] & 0x1F) + 1), LYNX_ACTIVE_HEIGHT);
  const planeMask = is128 ? 0x3FFF : 0x1FFF;
  const out = [
    `bank port ${hx(is128 ? PORT_BANK_128 : PORT_BANK_48)} ${hx(mem.bankPort)}, port &80 ${hx(p80)}`,
    'reads, by 8K slot:',
    `  ${slots.slice(0, 4).join('  ')}`,
    `  ${slots.slice(4).join('  ')}`,
    `a store lands in ${writes.length === 0 ? 'nothing (every write enable is off)' : writes.join(' and ')}`,
  ];
  if (!is128) {
    out.push(
      `port &80: blue/red writes ${(p80 & 0x04) !== 0 ? 'vetoed' : 'allowed'} (b2), green writes ${(p80 & 0x08) !== 0 ? 'vetoed' : 'allowed'} (b3); ` +
        `a video read sees the ${(p80 & 0x0C) === 0x04 ? 'green' : 'blue/red'} pair`,
    );
  }
  out.push(
    `colour planes shown: red, blue and ${green} (port &80 b4 ${(p80 & 0x10) !== 0 ? 'set' : 'clear'})`,
    `screen: ${cells * 8}×${lines} pixels in 8 colours, ${cells} bytes a line, ` +
      `starting at plane offset ${hx((m.crtc.displayStart << 2) & planeMask, 4)}; ` +
      `a raster line is ${is128 ? 64 : 32} bytes on from the last`,
  );
  return out.join('\n');
}

function dumpSound(m: LynxMachine): string {
  const is128 = m.memory.is128k;
  const motor = m.tapeMotorOn;
  return [
    `DAC latch ${hx(m.dacLevel)}: level ${m.dacLevel} of 63 (port &84 D0-D5)` +
      `${motor ? '; held off the speaker while the motor runs' : ''}`,
    `cassette motor ${motor ? 'on' : 'off'} (port &80 b${is128 ? 3 : 1}); ` +
      `with it on, port &84 b5 is the cassette output`,
    `cassette input on ${is128 ? 'port &82 b2' : 'keyboard line 0 b0 (in place of SHIFT while the motor runs)'}; ` +
      `tape ${!m.tape.playing ? 'stopped' : m.tape.paused ? 'paused' : 'playing'}`,
    `BREAK ${m.keyboard.breakDown ? 'down, holding /INT' : 'up'}`,
  ].join('\n');
}

function dumpFdc(m: LynxMachine): string {
  const latch = m.memory.fdcLatch;
  const names = ['A', 'B', 'C', 'D'].slice(0, m.driveCount);
  return [
    `port &58 latch ${hx(latch)}: drive ${names[latch & 3] ?? latch & 3}, side ${(latch >> 2) & 1}, ` +
      `motor ${(latch & 0x08) !== 0 ? 'on' : 'off'}, ${(latch & 0x10) !== 0 ? 'RAM' : 'the DOS ROM'} at &E000`,
    ...wd179xLines(m.fdc, hx, names),
  ].join('\n');
}

export function lynxChips(m: LynxMachine): ChipSection[] {
  const chips: ChipSection[] = [
    { name: 'crtc', description: 'The 6845 CRTC (&86 select, &87 data): timing, display start and the beam', dump: () => crtcLines(m.crtc, hx).join('\n') },
    {
      name: 'video',
      description: m.memory.is128k
        ? 'The bank latch (&82) and port &80: what each 8K slot reads, where stores land, the planes and the screen'
        : 'The bank latch (&7F) and port &80: what each 8K slot reads, where stores land, the planes and the screen',
      dump: () => dumpVideo(m),
    },
    { name: 'sound', description: 'The 6-bit sound DAC (&84), the cassette relay and its input and output', dump: () => dumpSound(m) },
  ];
  if (m.hasDisk) {
    chips.push({ name: 'fdc', description: 'The FD1793 floppy controller (&50-&57) and its drive latch (&58)', dump: () => dumpFdc(m) });
  }
  return chips;
}
