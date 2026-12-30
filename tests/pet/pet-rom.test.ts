/**
 * The PETs on their own firmware, where it is to hand (`romImage`): start-up,
 * programs, a tape the KERNAL wrote read back by it, and a 2031 run by its own
 * DOS over the IEEE-488 bus.
 */

import { describe, expect, it } from 'vitest';
import { PET_MODELS, type PetModel } from '@/machines/pet/models.ts';
import { d64WithFiles } from '../c64/d64-helper.ts';
import { romImage } from '../snapshot/native-state-helpers.ts';
import { machine, realRom, runTo, screenText, type } from './firmware.ts';

const DOS = romImage('pet/dos2031-901484-03-901484-05.rom');

/** 10 PRINT"HI" at $0401, as LOAD puts it there. */
const PROGRAM = Uint8Array.of(0x01, 0x04, 0x0B, 0x04, 0x0A, 0x00, 0x99, 0x22, 0x48, 0x49, 0x22, 0x00, 0x00, 0x00);

describe.each(PET_MODELS)('%s', (model: PetModel) => {
  const rom = realRom(model);
  /** The business machine starts in lower case. */
  const cased = (s: string) => (model === 'pet8032' ? s.toLowerCase() : s);
  const ready = (drive = false) => {
    const m = machine(model, rom!);
    if (drive) { m.installDriveRom('2031', DOS!); m.reset(); }
    expect(runTo(m, /READY\./i, 250)).toBe(true);
    m.runUntil(5);
    return m;
  };

  it.skipIf(!rom)('starts with the greeting and the free memory it is known for', () => {
    // 8K and 32K, less the first 1K and what BASIC keeps back.
    const [title, bytes] = {
      pet2001: ['*** COMMODORE BASIC ***', 7167], pet3032: ['### COMMODORE BASIC ###', 31743],
      pet4032: ['*** COMMODORE BASIC 4.0 ***', 31743], pet8032: ['*** commodore basic 4.0 ***', 31743],
    }[model];
    expect(screenText(ready())).toBe(cased(`${title}\n\n ${bytes} BYTES FREE\n\nREADY.`));
  });

  it.skipIf(!rom)('runs a program dropped on it', async () => {
    const m = machine(model, rom!);
    expect((await m.services.media.mount(PROGRAM, 'hi.prg')).ok).toBe(true);
    expect(runTo(m, /RUN\nHI\n/i, 300)).toBe(true);
    expect(m.services.inspect.basicListing()).toEqual([{ lineNumber: 10, text: 'PRINT"HI"' }]);
  });

  it.skipIf(!rom)('reads back the tape it saved', async () => {
    const m = ready();
    type(m, cased('10 PRINT"TAPE"\nSAVE"T"\n'));
    m.runUntil(1300);
    const tape = m.services.tape.recordedBytes()!;
    const k = ready();
    expect((await k.services.media.mount(tape.data, 't.tap')).ok).toBe(true);
    type(k, cased('LOAD\n'));
    expect(runTo(k, /FOUND T\nLOADING\nREADY\./i, 2000), screenText(k)).toBe(true);
    expect(k.services.inspect.basicListing()).toEqual([{ lineNumber: 10, text: 'PRINT"TAPE"' }]);
  });

  it.skipIf(!rom || !DOS || model === 'pet2001')('loads from and saves to a 2031', async () => {
    const m = ready(true);
    const disk = d64WithFiles([{ name: 'HELLO', data: PROGRAM }], 'PET DISK', '01');
    expect((await m.services.media.mount(disk, 'pet.d64')).ok).toBe(true);
    type(m, cased('LOAD"HELLO",8\n'));
    expect(runTo(m, /LOADING\nREADY\./i, 500), screenText(m)).toBe(true);
    type(m, cased('SAVE"COPY",8\n'));
    expect(runTo(m, /SAVE"COPY",8\n\nREADY\./i, 600), screenText(m)).toBe(true);
    type(m, cased('LOAD"$",8\n'));
    expect(runTo(m, /FOR \$\nLOADING\nREADY\./i, 400), screenText(m)).toBe(true);
    type(m, cased('LIST\n'));
    expect(runTo(m, /1 +"HELLO" +PRG\n 1 +"COPY" +PRG\n 662 BLOCKS FREE\./i, 100), screenText(m)).toBe(true);
  });

  // The PET takes the bus from a drive in the middle of a file, which works only
  // if the drive lets go the moment ATN is pulled.
  it.skipIf(!rom || !DOS || !['pet4032', 'pet8032'].includes(model))('reads the directory with BASIC 4\'s own command', async () => {
    const m = ready(true);
    await m.services.media.mount(d64WithFiles([{ name: 'HELLO', data: PROGRAM }], 'PET DISK', '01'), 'pet.d64');
    type(m, cased('DIRECTORY\n'));
    expect(runTo(m, /"HELLO" +PRG\n 663 BLOCKS FREE\.\n+READY\./i, 500), screenText(m)).toBe(true);
  });
});
