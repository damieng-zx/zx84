/**
 * PCW machine-level tests: port decode, the &F8 command set, and booting.
 *
 * The port expectations come from Jacob Nevins' PCW I/O notes ("Ports #00-#7F:
 * FDC — A7 from Z80 ties to FDC chip select. Port #00 is status, #01 is data")
 * and the reference's &F8 command list, not from the implementation.
 */

import { describe, expect, it } from 'vitest';
import { PcwMachine } from '@/machines/pcw/pcw-machine.ts';
import { pcwEntry } from '@/machines/pcw/descriptor.ts';
import {
  pcwDefaultPhosphor, pcwDriveType, pcwHasDoubleSidedDriveA,
} from '@/machines/pcw/models.ts';
import { entryForKind, entryForModel } from '@/machines/registry.ts';
import type { MachineEntry } from '@/machines/machine.ts';
import type { DskImage, DskSector, DskTrack } from '@/media/floppy/disk-image.ts';
import {
  PCW_BOOT_ENTRY_ADDR, PCW_BOOT_LOAD_ADDR, PCW_FDC_INT_RESPONSE_LINES, PcwCommand,
} from '@/machines/pcw/constants.ts';

/** A boot sector holding a recognisable payload and summing to &FF. */
function bootDisk(marker = 0xAA): DskImage {
  const data = new Uint8Array(512);
  data[0x10] = marker;
  let sum = 0;
  for (const b of data) sum = (sum + b) & 0xFF;
  data[511] = (0xFF - sum) & 0xFF;

  const sectors: DskSector[] = [
    { c: 0, h: 0, r: 1, n: 2, st1: 0, st2: 0, data },
  ];
  const track: DskTrack = {
    sectors, sectorMap: new Map([[1, 0]]), gap3: 82, filler: 0xE5,
  };
  return {
    format: 'standard', numTracks: 40, numSides: 1,
    tracks: [[track]], diskFormat: 'PCW', protection: '',
  };
}

describe('PCW registry entry', () => {
  it('registers every model under the pcw kind, with no system ROM', () => {
    expect(pcwEntry.kind).toBe('pcw');
    expect([...pcwEntry.models]).toEqual(['pcw8256', 'pcw8512', 'pcw9512', 'pcw9256']);
    expect(entryForKind('pcw')).toBe(pcwEntry);
    for (const model of pcwEntry.models) expect(entryForModel(model)).toBe(pcwEntry);
    // The PCW has no ROM at all — it boots from disc.
    expect((pcwEntry.romSources as MachineEntry['romSources'])('pcw8256')).toEqual([]);
  });

  it('fits memory, drives and a printer per model', () => {
    const m8256 = new PcwMachine('pcw8256');
    const m8512 = new PcwMachine('pcw8512');
    const m9512 = new PcwMachine('pcw9512');
    const m9256 = new PcwMachine('pcw9256');
    expect(m8256.memory.blockCount).toBe(16);   // 256K
    expect(m8512.memory.blockCount).toBe(32);   // 512K
    expect(m9512.memory.blockCount).toBe(32);
    expect(m9256.memory.blockCount).toBe(16);   // the budget 9000 kept 256K
    expect(m8256.config.drives).toBe(1);
    expect(m8512.config.drives).toBe(2);        // only the 8512 had two
    expect(m9512.config.drives).toBe(1);
    expect(m9256.config.drives).toBe(1);
    expect(m9512.config.printer).toBe('daisywheel');
    expect(m8256.config.printer).toBe('matrix');
    expect(m9256.config.printer).toBe('matrix'); // the 9256 went back to it
  });
});

describe('PCW port decode', () => {
  it('reaches the FDC from any port with A7 low, A0 choosing the register', () => {
    const m = new PcwMachine('pcw8256');
    // The main status register reads the same at &00 and at &40: A7 is the
    // chip select, so the whole of &00-&7F is the controller.
    const atZero = m.cpu.portIn(0x00);
    expect(m.cpu.portIn(0x40)).toBe(atZero);
    expect(m.cpu.portIn(0x7E)).toBe(atZero);
    // …and not at &80 and above, which is open bus here.
    expect(m.cpu.portIn(0x80)).toBe(0xFF);
  });

  it('pages memory through &F0-&F3 and &F4', () => {
    const m = new PcwMachine('pcw8256');
    m.memory.getRamBank(5)[0] = 0x5F;
    m.cpu.portOut(0xF0, 0x85);                 // block 5, read and write
    expect(m.memory.readByte(0x0000)).toBe(0x5F);
    m.cpu.portOut(0xF4, 0x40);                 // b6 = block at &0000
    expect(m.memory.memctl).toBe(0x40);
  });

  it('routes the video registers to the gate array', () => {
    const m = new PcwMachine('pcw8256');
    m.cpu.portOut(0xF5, 0x5B);
    m.cpu.portOut(0xF6, 0x03);
    m.cpu.portOut(0xF7, 0xC0);
    expect(m.asic.rollerAddress).toBe(0xB600);
    expect(m.asic.rollerOffset).toBe(3);
    expect(m.asic.videoCtl).toBe(0xC0);
  });

  it('reads the system status from &F8 and &F4, clearing the count only on &F4', () => {
    const m = new PcwMachine('pcw8256');
    m.asic.beginLine(12);                      // one 300Hz tick pending
    m.asic.syncTickBefore(2); m.asic.syncTickAfter(); // counted by the next opcode fetches
    expect(m.cpu.portIn(0xF8) & 0x0F).toBe(1);
    expect(m.cpu.portIn(0xF8) & 0x0F).toBe(1);
    expect(m.cpu.portIn(0xF4) & 0x0F).toBe(1);
    expect(m.cpu.portIn(0xF8) & 0x0F).toBe(0);
  });
});

describe('PCW system commands (&F8 out)', () => {
  it('treats the byte as a command number, not a bit field', () => {
    const m = new PcwMachine('pcw8256');

    m.cpu.portOut(0xF8, PcwCommand.MotorOn);
    expect(m.fdc.motorOn).toBe(true);
    m.cpu.portOut(0xF8, PcwCommand.MotorOff);
    expect(m.fdc.motorOn).toBe(false);

    m.cpu.portOut(0xF8, PcwCommand.ScreenOff);
    expect(m.asic.screenEnabled).toBe(false);
    m.cpu.portOut(0xF8, PcwCommand.ScreenOn);
    expect(m.asic.screenEnabled).toBe(true);

    m.cpu.portOut(0xF8, PcwCommand.BeepOn);
    expect(m.beeperBit).toBe(1);
    m.cpu.portOut(0xF8, PcwCommand.BeepOff);
    expect(m.beeperBit).toBe(0);

    m.cpu.portOut(0xF8, PcwCommand.FdcToNmi);
    expect(m.asic.fdcRoute).toBe('nmi');
    m.cpu.portOut(0xF8, PcwCommand.FdcToInt);
    expect(m.asic.fdcRoute).toBe('int');
    m.cpu.portOut(0xF8, PcwCommand.FdcToNeither);
    expect(m.asic.fdcRoute).toBe('none');
  });

  it('gives the FDC a command response time, and charges it per scan line', () => {
    // The PCW is the one machine here that waits on the FDC's interrupt rather
    // than polling it, so it is the one that has to stop the controller
    // answering inside the window its BIOS arms a wait in.
    const m = new PcwMachine('pcw8256');
    expect(m.fdc.intResponseTicks).toBe(PCW_FDC_INT_RESPONSE_LINES);

    m.cpu.portOut(0xF8, PcwCommand.FdcToInt);
    m.cpu.portOut(0x01, 0x04);                 // SENSE DRIVE STATUS
    m.cpu.portOut(0x01, 0x00);                 // result is ready at once...
    expect(m.fdc.interruptLine).toBe(false);   // ...but INT is not
    expect(m.cpu.portIn(0xF8) & 0x20).toBe(0);

    // A frame is far more than the response time, so the line is up by the end
    // of it — which also proves the per-line tick is actually wired in.
    m.tick();
    expect(m.fdc.interruptLine).toBe(true);
    expect(m.cpu.portIn(0xF8) & 0x20).toBe(0x20);
  });

  it('keeps the FDC quiet for longer than a timer interrupt\'s absence', () => {
    // CP/M sends a command's last byte and only then waits for the answer. A
    // timer interrupt can land in between, every 52 lines, and an answer seen in
    // it is thrown away. A sector's own ID, gap and data mark take 2 ms (31
    // lines) to pass the head, so the answer is never due before that either.
    expect(PCW_FDC_INT_RESPONSE_LINES).toBeGreaterThan(52);
    // Well inside one turn of the disc, 200 ms (3125 lines).
    expect(PCW_FDC_INT_RESPONSE_LINES).toBeLessThan(3125);
  });

  it('ignores command numbers past the documented set', () => {
    // Command 9 is motor-on; 25 must NOT be treated as 9 with spare bits.
    const m = new PcwMachine('pcw8256');
    m.cpu.portOut(0xF8, 25);
    expect(m.fdc.motorOn).toBe(false);
  });
});

describe('PCW booting', () => {
  it('loads the boot sector to &F000 and enters at &F010', () => {
    const m = new PcwMachine('pcw8256');
    m.loadDisk(bootDisk(0xAA));
    expect(m.booted).toBe(true);
    expect(m.cpu.pc).toBe(PCW_BOOT_ENTRY_ADDR);
    expect(m.memory.readByte(PCW_BOOT_LOAD_ADDR + 0x10)).toBe(0xAA);
  });

  it('refuses a disc whose boot sector does not checksum', () => {
    const m = new PcwMachine('pcw8256');
    const bad = bootDisk();
    bad.tracks[0][0]!.sectors[0].data[0x20] = 0x01;   // break the sum
    m.loadDisk(bad);
    expect(m.booted).toBe(false);
    expect(m.cpu.pc).toBe(0x0000);
  });

  it('runs a frame without a disc instead of failing', () => {
    // Nothing is mounted, so the CPU sits executing zeroed RAM. It must still
    // clock through a whole field: the shell starts the machine either way.
    const m = new PcwMachine('pcw8256');
    expect(m.booted).toBe(false);
    expect(() => m.tick()).not.toThrow();
  });
});

describe('PCW drives and monitor per model', () => {
  it('gives drive A the right mechanism and the synth the right profile', () => {
    // The 8256's A: is the single-sided 180K CF2; the 9512 got a double-sided
    // 720K CF2, and the 1991 9256 is where the range moved to 3.5".
    expect(pcwHasDoubleSidedDriveA('pcw8256')).toBe(false);
    expect(pcwHasDoubleSidedDriveA('pcw8512')).toBe(false);
    expect(pcwHasDoubleSidedDriveA('pcw9512')).toBe(true);
    expect(pcwHasDoubleSidedDriveA('pcw9256')).toBe(true);

    expect(pcwDriveType('pcw8256')).toBe('3inch');
    expect(pcwDriveType('pcw8512')).toBe('3inch');
    expect(pcwDriveType('pcw9512')).toBe('3inch');
    expect(pcwDriveType('pcw9256')).toBe('3.5inch');
  });

  it('paints white phosphor on the 9512 alone', () => {
    const GREEN_INK = 0xFF64F864, WHITE_INK = 0xFFF0F0F0;
    expect(pcwDefaultPhosphor('pcw9512')).toBe('white');
    expect(new PcwMachine('pcw9512').asic.ink >>> 0).toBe(WHITE_INK);
    for (const model of ['pcw8256', 'pcw8512', 'pcw9256'] as const) {
      expect(pcwDefaultPhosphor(model)).toBe('green');
      expect(new PcwMachine(model).asic.ink >>> 0, model).toBe(GREEN_INK);
    }
  });
});

describe('PCW on a flat panel', () => {
  const BLACK = 0xFF000000;
  const GREEN_TUBE = 0xFF0C1C0C, WHITE_TUBE = 0xFF101010;
  const settings = { get: <T>(_key: string, fallback: T) => fallback };
  /** The colour of the border, as the picture on screen has it. */
  const border = (m: PcwMachine) => new Uint32Array(m.pixels.buffer)[0];

  it('has true black paper in either phosphor, and gets the tube\'s back', () => {
    for (const [model, tube] of [['pcw8256', GREEN_TUBE], ['pcw9512', WHITE_TUBE]] as const) {
      const m = new PcwMachine(model);
      const { ink } = m.asic;
      expect(m.setFlatPanel(true)).toBe(true);
      expect(m.asic.paper >>> 0, `${model} on a panel`).toBe(BLACK);
      expect(m.asic.ink, 'the ink stays').toBe(ink);
      expect(m.setFlatPanel(false)).toBe(true);
      expect(m.asic.paper >>> 0, `${model} on a tube`).toBe(tube);
    }
  });

  it('stays black when settings are applied while a panel is showing', () => {
    const m = new PcwMachine('pcw8256');
    m.setFlatPanel(true);
    m.applySettings(settings);
    expect(m.asic.paper >>> 0).toBe(BLACK);
    expect(m.setFlatPanel(true), 'nothing changed').toBe(false);
  });

  it('repaints the picture of a paused machine', () => {
    const m = new PcwMachine('pcw8256');
    m.refreshColors();
    m.tick();
    expect(border(m)).toBe(GREEN_TUBE);
    m.setFlatPanel(true);
    expect(m.refreshColors()).toBe(true);
    expect(border(m)).toBe(BLACK);
    m.setFlatPanel(false);
    m.refreshColors();
    expect(border(m)).toBe(GREEN_TUBE);
  });
});

describe('PCW 300Hz timer pulse', () => {
  // MAME pcw.cpp: the timer sets timer_irq_flag and a 100us pulse timer clears
  // it; the CPU taking the interrupt does not. 100us at 3.4MHz = 340 T-states.
  // The CPU runs NOPs from zeroed RAM with interrupts off until `enableAt`
  // T-states into the frame; the first timer line of the field is 12.
  function firstInterrupt(enableAt: number): { at: number; count: number } {
    const m = new PcwMachine('pcw8256');
    m.cpu.iff1 = m.cpu.iff2 = false;
    const t0 = m.cpu.tStates;
    let at = -1;
    let count = 0;
    const interrupt = m.cpu.interrupt.bind(m.cpu);
    m.cpu.interrupt = () => {
      if (at < 0) { at = m.cpu.tStates - t0; count = m.asic.status & 0x0F; }
      return interrupt();
    };
    m.onTrap = () => {
      if (!m.cpu.iff1 && m.cpu.tStates - t0 >= enableAt) m.cpu.iff1 = m.cpu.iff2 = true;
      return false;
    };
    m.tick();
    return { at, count };
  }

  const LINE_50 = 12 * 218;

  it('is taken when interrupts are enabled within the ~100us pulse', () => {
    const { at } = firstInterrupt(LINE_50 + 300);
    expect(at).toBeGreaterThanOrEqual(LINE_50 + 300);
    expect(at).toBeLessThan(LINE_50 + 340);
  });

  it('is lost (only counted) when interrupts stay disabled past the pulse', () => {
    const { at, count } = firstInterrupt(LINE_50 + 400);
    // Not taken at line 12; the next pulse is line 64.
    expect(at).toBeGreaterThanOrEqual(64 * 218);
    expect(at).toBeLessThan(64 * 218 + 340);
    expect(count).toBe(2);                    // both ticks are in the &F4 counter
  });
});
