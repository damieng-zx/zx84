/**
 * Starting a program that comes on a disc with no CP/M: start with the CP/M
 * disc, change discs at the prompt, type the command. CP/M here is a stand-in
 * boot sector that draws nothing, with the screen text supplied by the test.
 */
import { describe, expect, it } from 'vitest';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { PcwMachine } from '@/machines/pcw/pcw-machine.ts';

/** A disc of one sector, which starts (it loops) when it adds up to &FF. */
function disc(starts: boolean): DskImage {
  const data = new Uint8Array(512);
  data[0x10] = 0x18; data[0x11] = 0xFE;            // JR to itself: &18 + &FE = &16
  if (starts) data[511] = 0xE9;                    // &16 + &E9 = &FF
  return {
    format: 'standard', numTracks: 40, numSides: 1, diskFormat: 'PCW', protection: '',
    tracks: [[{ sectors: [{ c: 0, h: 0, r: 1, n: 2, st1: 0, st2: 0, data }], sectorMap: new Map([[1, 0]]), gap3: 82, filler: 0xE5 }]],
  };
}

function rig() {
  const m = new PcwMachine('pcw8256', null);
  const starts = { count: 0 };
  m.start = async () => { starts.count++; };
  const cpm = disc(true), game = disc(false);
  let screen = 'CP/M Plus';
  m.ocrScreenForMcp = () => screen;
  const pressed: string[] = [];
  const press = m.keyboard.pressChar.bind(m.keyboard);
  m.keyboard.pressChar = (char, down) => { if (down && pressed.at(-1) !== char) pressed.push(char); press(char, down); };
  m.loadDisk(game);
  m.systemDisc = cpm;
  return {
    m, cpm, game, pressed, starts,
    show: (text: string) => { screen = text; },
    run: (frames: number) => { for (let f = 0; f < frames; f++) m.tick(); },
    inDrive: () => m.fdc.getDiskImage(0),
  };
}

describe('PCW start under CP/M', () => {
  it('starts CP/M, changes discs at the prompt and types the command', () => {
    const { m, cpm, game, pressed, show, run, inDrive } = rig();
    expect(m.booted).toBe(false);
    m.armBootTrap('disk', 'go\n');
    expect(m.booted).toBe(true);
    run(20);
    expect(inDrive()).toBe(cpm);
    expect(pressed).toEqual([]);
    // The status line stays at the bottom, below the prompt.
    show('CP/M Plus\n\nA>\u2588\n\n\n     Drive is A:');
    run(60);
    expect(inDrive()).toBe(game);
    expect(pressed).toEqual(['g', 'o', '\n']);
  });

  it('leaves the chosen disc in the drive after a reset or a CP/M that never starts', () => {
    const { m, game, pressed, run, inDrive } = rig();
    m.armBootTrap('disk', 'go\n');
    m.reset();
    expect(inDrive()).toBe(game);
    m.armBootTrap('disk', 'go\n');
    run(1510);
    expect(inDrive()).toBe(game);
    expect(pressed).toEqual([]);
  }, 20_000);   // 30 seconds of machine time

  it('lets another disc put in meanwhile win', () => {
    const { m, show, run, inDrive } = rig();
    m.armBootTrap('disk', 'go\n');
    const other = disc(true);
    m.loadDisk(other);
    show('A>');
    run(20);
    expect(inDrive()).toBe(other);
  });

  it('leaves the machine running: resetting it for CP/M stops it', () => {
    const { m, starts } = rig();
    m.armBootTrap('disk', 'go\n');
    expect(starts.count).toBe(1);
  });

  it('does nothing for a disc that starts by itself', () => {
    const { m, game, inDrive } = rig();
    m.armBootTrap('disk', '');
    expect(inDrive()).toBe(game);
    expect(m.booted).toBe(false);
  });
});
