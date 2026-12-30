/**
 * The script that starts a library cassette: LOAD "" at the first Ready, then
 * RUN only for a program that comes back to Ready by itself.
 */
import { describe, expect, it } from 'vitest';
import { MtxAutoLoad } from '@/machines/mtx/auto-load.ts';

/** A stand-in MTX: shows Ready, reads tape once LOAD "" is entered, and then
 *  either runs the program or returns to Ready. */
function rig(autoRuns: boolean) {
  const rom = { typed: '', held: new Set<string>(), reads: 0, screen: '', frame: 0, loadFrame: 0 };
  const load = new MtxAutoLoad({
    key: (char, down) => {
      if (down) { rom.held.add(char); rom.typed += char; } else rom.held.delete(char);
    },
    screen: () => rom.screen,
    tapeReads: () => rom.reads,
  });
  const run = (frames: number) => {
    for (let i = 0; i < frames; i++) {
      rom.frame++;
      if (rom.frame === 15) rom.screen = ' Ready';
      if (rom.typed === 'LOAD ""\n' && !rom.loadFrame) { rom.loadFrame = rom.frame; rom.screen = ' LOAD ""'; }
      const since = rom.frame - rom.loadFrame;
      if (rom.loadFrame && since > 10 && since <= 14) rom.reads++;
      if (rom.loadFrame && since === 20) rom.screen = autoRuns ? 'SCORE 0000' : ' LOADING\n Ready';
      load.tick();
    }
  };
  return { rom, load, run };
}

describe('MTX auto-load', () => {
  it('leaves a program that runs by itself alone', () => {
    const { rom, load, run } = rig(true);
    load.start();
    run(600);
    expect(rom.typed).toBe('LOAD ""\n');
    expect(load.active).toBe(false);
  });

  it('types RUN for a program that comes back to Ready', () => {
    const { rom, load, run } = rig(false);
    load.start();
    run(600);
    expect(rom.typed).toBe('LOAD ""\nRUN\n');
    expect(rom.held.size).toBe(0);
  });

  it('gives up when the prompt never comes', () => {
    const { rom, load, run } = rig(true);
    rom.frame = 100;   // past the frame that shows Ready
    load.start();
    run(600);
    expect(rom.typed).toBe('');
    expect(load.active).toBe(false);
  });

  it('lets go of its key when cancelled', () => {
    const { rom, load, run } = rig(true);
    load.start();
    while (rom.held.size === 0 && rom.frame < 100) run(1);
    expect(rom.held.size).toBe(1);
    load.cancel();
    expect(rom.held.size).toBe(0);
    run(100);
    expect(rom.typed).toBe('L');
  });
});
