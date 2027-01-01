/**
 * Typing the command that starts a disk. The prompt is Xtal DOS's `0:`, as it
 * stands on the screen of a machine that has just booted.
 */
import { describe, expect, it } from 'vitest';
import { StartTyping } from '@/machines/shared/start-typing.ts';

const BANNER = '      *** EINSTEIN ***\nTATUNG/XtalDOS 1.31   (C) 1983 1984\n\n';

function rig(screen = '') {
  const rom = { screen, held: new Set<string>(), typed: '', readies: 0 };
  const typing = new StartTyping({
    key: (char, down) => {
      if (down && !rom.held.has(char)) { rom.held.add(char); rom.typed += char; }
      if (!down) rom.held.delete(char);
    },
    screen: () => rom.screen,
    prompt: /(?:^|\n)\s*0:[^\w\n]*\s*$/,
    ready: () => { rom.readies++; },
  });
  return { rom, typing, run: (frames: number) => { for (let f = 0; f < frames; f++) typing.tick(); } };
}

describe('start typing', () => {
  it('waits for the prompt, then types the whole command and lets go', () => {
    const { rom, typing, run } = rig(BANNER);
    typing.start('ZOO\n');
    run(200);
    expect(rom.typed).toBe('');
    expect(rom.readies).toBe(0);
    rom.screen = `${BANNER}0:\u2588`;
    run(200);
    expect(rom.readies).toBe(1);
    expect(rom.typed).toBe('ZOO\n');   // both Os: a key held through would give one
    expect(rom.held.size).toBe(0);
    expect(typing.active).toBe(false);
  });

  it('types each step at a prompt of its own', () => {
    const { rom, typing, run } = rig('Insert disk');
    typing.start([{ prompt: /Insert disk$/, text: '\n' }, { prompt: /A>$/, text: 'B:\n' }, { prompt: /B>$/, text: 'GO\n' }]);
    run(100);
    expect(rom.typed).toBe('\n');
    rom.screen = 'A>';
    run(100);
    expect(rom.typed).toBe('\nB:\n');
    rom.screen = 'B>';
    run(100);
    expect(rom.typed).toBe('\nB:\nGO\n');
    expect(typing.active).toBe(false);
  });

  it('drops the steps left when one never comes', () => {
    const { rom, typing, run } = rig();
    typing.start([{ prompt: /A>$/, text: 'B:\n' }, { prompt: /B>$/, text: 'GO\n' }]);
    run(1600);
    rom.screen = 'B>';
    run(100);
    expect(rom.typed).toBe('');
    expect(typing.active).toBe(false);
  });

  it('takes no other text for the prompt', () => {
    const { rom, typing, run } = rig(`${BANNER}0:DIR\n10:`);
    typing.start('X\n');
    run(200);
    expect(rom.typed).toBe('');
  });

  it('gives up on a disk that never reaches the prompt', () => {
    const { rom, typing, run } = rig(BANNER);
    typing.start('X\n');
    run(1600);
    rom.screen = '0:';
    run(100);
    expect(rom.typed).toBe('');
  });

  it('lets go of the key it holds when it is stopped', () => {
    const { rom, typing, run } = rig('0:');
    typing.start('XBAS\n');
    run(6);
    expect([...rom.held]).toEqual(['X']);
    typing.cancel();
    expect(rom.held.size).toBe(0);
    run(100);
    expect(rom.typed).toBe('X');
  });
});
