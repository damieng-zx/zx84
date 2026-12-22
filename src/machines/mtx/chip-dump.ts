/**
 * The MTX's chips for the debugger's `chip_state`: the TMS9929A VDP, the
 * SN76489A and its port 6 latch, the Z80 CTC (channel 0 counting the VDP's
 * /INT), the IOBYTE's ROM and RAM paging, the keyboard and cassette latches,
 * and, when fitted, the FDX's WD179x with its drive latch and the 80-column
 * board's 6845.
 *
 * Everything is read from the chips' own state, never through the ports: no
 * VDP status flag is cleared (a status read on port 02h would also re-sample
 * the CTC's trigger), no sound latch is strobed (a port 03h read does that),
 * and the WD179x is read through `debugState`. Register meanings follow the
 * MTX hardware described in `docs/machines/memotech-mtx.md`: port 00h is the
 * IOBYTE (b7 RELCPMH, all-RAM CP/M mode; b6-4 the ROM page at 0x2000; b3-0
 * the RAM page), port 05h the keyboard drive lines, port 14h the FDX latch
 * (b0 drive, b1 side, b2 motor, b3 motor ready, b4 double density).
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { crtcLines } from '@/debug/chips/crtc-6845.ts';
import { cHex as hx } from '@/debug/chips/format.ts';
import { sn76489Lines } from '@/debug/chips/sn76489.ts';
import { tmsLines } from '@/debug/chips/tms9918a.ts';
import { wd179xLines } from '@/debug/chips/wd179x.ts';
import { ctcLines } from '@/debug/chips/z80-ctc.ts';
import { MTX_CPU_CLOCK } from './constants.ts';
import type { MtxMachine } from './mtx-machine.ts';

/** What sits in each 8K ROM page socket at 0x2000 (`MtxMemory.loadRom`). */
function romPageName(m: MtxMachine, page: number): string {
  const mem = m.memory;
  switch (page) {
    case 0: return 'BASIC';
    case 1: return 'ASSEM';
    case 2: return mem.romPackSizeBytes > 0
      ? `the ROM pack, 8K subpage ${mem.selectedRomSubpage}`
      : 'the ROM pack slot (empty, reads 0xFF)';
    case 4: return mem.cpmBootstrapFitted ? 'the CP/M bootstrap' : 'the CP/M bootstrap socket (empty, reads 0xFF)';
    case 5: return mem.fdxRomFitted ? 'FDX Disk BASIC' : 'the FDX Disk BASIC socket (no FDX, reads 0xFF)';
    default: return 'an empty socket (reads 0xFF)';
  }
}

function dumpPaging(m: MtxMachine): string {
  const mem = m.memory;
  const io = mem.pageRegister;
  const ramMode = mem.ramMode;
  const lines = [
    `IOBYTE ${hx(io)}  ${ramMode ? 'RELCPMH set: all-RAM (CP/M) mode' : 'ROM mode'}, ` +
      `ROM page ${mem.selectedRomPage}, RAM page ${mem.selectedRamPage}`,
  ];
  const ramAt = (addr: number): string => {
    const block = mem.ramBlockAt(addr);
    return block < 0 ? 'nothing (reads 0xFF, writes are lost)' : `RAM block ${block}`;
  };
  if (ramMode) {
    lines.push(`0x0000-0x3FFF  ${ramAt(0x0000)}`);
  } else {
    lines.push(
      '0x0000-0x1FFF  the OS ROM (a write latches the ROM pack subpage)',
      `0x2000-0x3FFF  ROM page ${mem.selectedRomPage}: ${romPageName(m, mem.selectedRomPage)}`,
    );
  }
  lines.push(
    `0x4000-0x7FFF  ${ramAt(0x4000)}`,
    `0x8000-0xBFFF  ${ramAt(0x8000)}`,
    `0xC000-0xFFFF  ${ramAt(0xC000)} (common to every page)`,
    `${mem.ramSizeBytes / 1024}KB RAM fitted in ${mem.ramBankCount} blocks of 16KB` +
      `${mem.ramExpansion512kEnabled ? ', with the 512KB expansion' : ''}`,
  );
  return lines.join('\n');
}

function dumpPorts(m: MtxMachine): string {
  const drive = m.keyboard.driveLatch;
  const lines = [0, 1, 2, 3, 4, 5, 6, 7].filter(l => (drive & (1 << l)) === 0);
  return [
    `port 05h keyboard drive ${hx(drive)}: ${lines.length === 0 ? 'no line driven' : `line${lines.length === 1 ? '' : 's'} ${lines.join(' ')} driven`}; ` +
      `sense lines 0-7 read ${hx(m.keyboard.readSenseLow())}, 8-9 ${hx(m.keyboard.readSenseHigh() & 3)} (a 0 is a key down)`,
    `port 03h cassette output latch ${hx(m.tapeOutput)}`,
  ].join('\n');
}

function dumpFdx(m: MtxMachine): string {
  const f = m.fdx;
  const names = ['B', 'C'].slice(0, m.driveCount);
  return [
    `port 14h latch ${hx(f.controlRegister)}: drive ${names[f.selectedDrive] ?? f.selectedDrive}, side ${f.selectedSide}, ` +
      `motor ${f.motorOn ? 'on' : 'off'}${f.motorReady ? ', motor ready' : ''}, ${f.doubleDensity ? 'double' : 'single'} density; ` +
      `board INTRQ latch ${f.interruptLatched ? 'set' : 'clear'}`,
    ...wd179xLines(m.fdc, hx, names),
  ].join('\n');
}

function dump80Column(m: MtxMachine): string {
  const card = m.column80;
  return [
    ...crtcLines(card.crtc, hx),
    `character/attribute RAM address ${hx(card.address, 3)}`,
  ].join('\n');
}

export function mtxChips(m: MtxMachine): ChipSection[] {
  const chips: ChipSection[] = [
    { name: 'vdp', description: 'The TMS9929A VDP (01h data, 02h control): mode, tables, colours, status and sprites', dump: () => tmsLines(m.vdp, hx).join('\n') },
    {
      name: 'psg',
      description: 'The SN76489A (latched on 06h, strobed by a read of 03h): three tones and noise',
      dump: () => [
        ...sn76489Lines(m.psg, hx),
        `port 06h sound latch ${hx(m.soundLatch)}: a read of port 03h strobes it into the chip`,
      ].join('\n'),
    },
    {
      name: 'ctc',
      description: 'The Z80 CTC (08h-0Bh): channel 0 counts the VDP\'s frame interrupts',
      dump: () => ctcLines(m.ctc, {
        hex: hx,
        clockHz: MTX_CPU_CLOCK,
        inputs: ['the VDP\'s /INT', 'the cassette bit clock, not modelled'],
      }).join('\n'),
    },
    { name: 'paging', description: 'The IOBYTE (00h): the ROM page at 0x2000, the RAM page, and all-RAM CP/M mode', dump: () => dumpPaging(m) },
    { name: 'ports', description: 'The keyboard drive latch (05h) and the cassette output latch (03h)', dump: () => dumpPorts(m) },
  ];
  if (m.floppyEnabled) {
    chips.push({ name: 'fdc', description: 'The FDX\'s WD179x (10h-13h) and its drive latch (14h)', dump: () => dumpFdx(m) });
  }
  if (m.column80.enabled) {
    chips.push({ name: 'crtc', description: 'The FDX 80-column board\'s 6845 (38h select, 39h data)', dump: () => dump80Column(m) });
  }
  return chips;
}
