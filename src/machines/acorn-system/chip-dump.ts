/**
 * The Acorn System's chips for the debugger's `chip_state`: the CPU card's
 * keyboard chip (the INS8154 on the 1 MHz card, the 6522A on the System 5's
 * 2 MHz card), the VDU card's 6845 and the card itself, and the 8271 disc card
 * where one is fitted.
 *
 * Everything is read from the chips' own state, never through the bus. The
 * 8271's result and data registers pop a byte when read, so only its status
 * register (a plain read) is shown, with the head positions and drive state the
 * core keeps; the pin levels the 8154 would see are worked out from the
 * keyboard and cassette now, without storing them in the chip.
 *
 * Wiring (the System's CPU and VDU card notes, as the machine models them):
 * 8154 at &0E00, port A bit 7 = CUTS cassette data in, bit 6 = cassette out;
 * port B = the ASCII keyboard, bit 7 low while a key is down. On the System 5
 * the 6522A answers at &0E20 with the keyboard on port A. 8271 status bits
 * (Intel 8271 data sheet): 7 busy, 6 command full, 5 parameter full, 4 result
 * full, 3 interrupt, 2 non-DMA data request.
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { crtcLines } from '@/debug/chips/crtc-6845.ts';
import { ampersandHex as hx, setBits } from '@/debug/chips/format.ts';
import { viaLines } from '@/debug/chips/m6522.ts';
import { ACORN_SYSTEM_FDC_BASE, ACORN_SYSTEM_PIA_BASE } from './constants.ts';
import type { AcornSystemMachine } from './machine.ts';

const FDC_STATUS = [null, null, 'non-DMA data request', 'interrupt', 'result full', 'parameter full', 'command full', 'busy'];

/** A byte as a printable character, or its control name. */
function keyName(code: number): string {
  if (code === 0x0D) return 'RETURN';
  if (code === 0x7F) return 'DELETE';
  if (code === 0x1B) return 'ESCAPE';
  if (code < 0x20) return `CTRL-${String.fromCharCode(code + 0x40)}`;
  return `"${String.fromCharCode(code)}"`;
}

function keyboardText(line: number): string {
  return (line & 0x80) !== 0 ? 'no key down (bit 7 high)' : `key down: ${hx(line & 0x7F)} ${keyName(line & 0x7F)}`;
}

function dumpPia(m: AcornSystemMachine): string {
  const p = m.pia;
  const base = ACORN_SYSTEM_PIA_BASE;
  const pinsA = 0x7F | (m.cassette.fsk.level << 7);
  const pinsB = m.keyboard.keyLine;
  const level = (latch: number, ddr: number, pins: number): number => ((latch & ddr) | (pins & ~ddr)) & 0xFF;
  const a = level(p.portA, p.ddrA, pinsA);
  const b = level(p.portB, p.ddrB, pinsB);
  return [
    `port A ${hx(base, 4)}  latch ${hx(p.portA)}  DDR ${hx(p.ddrA)}  reads ${hx(a)}  the cassette`,
    `  cassette in (bit 7, ${p.ddrA & 0x80 ? 'an output, so the latch' : 'input'}) ${(a >> 7) & 1}, ` +
      `cassette out (bit 6, ${p.ddrA & 0x40 ? 'output' : 'input, not driven'}) ${(p.portA >> 6) & 1}`,
    `port B ${hx(base + 1, 4)}  latch ${hx(p.portB)}  DDR ${hx(p.ddrB)}  reads ${hx(b)}  the keyboard`,
    `  ${keyboardText(b)}`,
    `128 bytes of RAM at ${hx(base + 0x80, 4)}-${hx(base + 0xFF, 4)}`,
  ].join('\n');
}

function dumpVia(m: AcornSystemMachine): string {
  return viaLines(m.via, {
    hex: hx,
    base: ACORN_SYSTEM_PIA_BASE + 0x20,
    clockHz: m.info.clockHz,
    ports: [`the keyboard: ${keyboardText(m.keyboard.keyLine)}`, 'the user port'],
    pins: ['CA2', 'CA1', 'CB2', 'CB1'],
  }).join('\n');
}

function dumpVdu(m: AcornSystemMachine): string {
  const v = m.vdu;
  const r = m.crtc.regs;
  const mask = v.vramSize - 1;
  const start = m.crtc.displayStart & mask;
  const cols = Math.min(v.cols, r[1] || v.cols);
  const cursor = (((r[14] & 0x3F) << 8) | r[15]) & mask;
  const offset = (cursor - start + v.vramSize) & mask;
  const row = Math.floor(offset / cols);
  const where = row < Math.min(v.rows, r[6] || v.rows) ? `column ${offset % cols}, row ${row}` : 'off the screen';
  return [
    m.info.vdu === 'mono80'
      ? `80×25 character card: an 8×8 character generator, ${m.video.hasFont ? 'loaded' : 'not loaded (the screen is blank)'}`
      : '40×25 teletext card: an SAA5050 character generator',
    `character RAM ${hx(v.vramBase, 4)}-${hx(v.vramBase + v.vramSize - 1, 4)} (${v.vramSize / 1024}K), CRTC at ${hx(v.crtcBase, 4)}`,
    `the screen starts at ${hx(v.vramBase + start, 4)} (MA ${hx(m.crtc.displayStart, 4)}), ${cols} characters a row`,
    `cursor at ${hx(v.vramBase + cursor, 4)}: ${where}`,
  ].join('\n');
}

function dumpFdc(m: AcornSystemMachine): string {
  const f = m.fdc;
  const status = f.peek(0);
  const lines = [
    `status ${hx(ACORN_SYSTEM_FDC_BASE, 4)} ${hx(status)}: ${setBits(status, FDC_STATUS)}`,
    'the result (+1) and data (+4) registers are not shown: reading them takes the byte',
    `drive ${f.currentDrive} last addressed, motor ${f.motorOn ? 'on' : 'off'}` +
      `${f.isExecuting ? `, ${f.isWriting ? 'writing' : 'reading'} sector ${f.currentSector}` : ''}`,
  ];
  for (let u = 0; u < 2; u++) {
    if (!f.connected[u]) { lines.push(`drive ${u}: not connected`); continue; }
    const disk = f.getDiskImage(u);
    lines.push(`drive ${u}: head on track ${f.getUnitTrack(u)}, ${disk === null ? 'empty' : `disc in, ${disk.numTracks} tracks`}` +
      `${disk !== null && f.writeProtect[u] ? ', write-protected' : ''}`);
  }
  return lines.join('\n');
}

export function acornSystemChips(m: AcornSystemMachine): ChipSection[] {
  const chips: ChipSection[] = [];
  if (m.info.keyboardChip === 'ins8154') {
    chips.push({ name: 'pia', description: 'The CPU card\'s INS8154 (&0E00): cassette on port A, keyboard on port B, 128 bytes of RAM', dump: () => dumpPia(m) });
  } else {
    chips.push({ name: 'via', description: 'The 6502A card\'s 6522A (&0E20): keyboard on port A, user port on B, two timers', dump: () => dumpVia(m) });
  }
  chips.push(
    { name: 'crtc', description: `The VDU card's 6845 CRTC (${hx(m.vdu.crtcBase, 4)}): timing, screen start and cursor`, dump: () => crtcLines(m.crtc, hx).join('\n') },
    { name: 'vdu', description: 'The VDU card: character RAM, character generator, and where the screen and cursor are', dump: () => dumpVdu(m) },
  );
  if (m.diskFitted) {
    chips.push({ name: 'fdc', description: 'The 8271 disc card (&0A00): status, drives and head positions', dump: () => dumpFdc(m) });
  }
  return chips;
}
