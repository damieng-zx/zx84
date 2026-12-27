/** A machine takes down its sound chip's notes, a set a frame, only while asked to. */

import { describe, it, expect } from 'vitest';
import type { MachineKind } from '@/machines/machine.ts';
import { entryForModel } from '@/machines/registry.ts';
import type { MachineModel } from '@/models.ts';
import type { AY3891x } from '@/cores/ay-3-8910.ts';
import { bareBoot } from '../bare-boot.ts';

const boot = (model: MachineModel) => bareBoot(entryForModel(model), model);

describe('note history', () => {
  it('has the note of every frame run while it is followed', () => {
    const m = boot('zx128k');
    const { ay } = m as unknown as { ay: AY3891x };
    expect(m.noteHistory).toBeNull();
    m.followNotes(true);
    ay.writeRegister(7, 0b111110);
    ay.writeRegister(8, 15);
    for (const period of [252, 126]) {   // A4 and A5 from 1.7734 MHz
      ay.writeRegister(0, period);
      m.tick();
    }
    const history = m.noteHistory!;
    expect(history.names).toEqual(['A', 'B', 'C']);
    expect(history.frames).toBe(2);
    expect(history.at(1).hz[0]).toBeCloseTo(439.8, 0);
    expect(history.at(0).hz[0]).toBeCloseTo(879.7, 0);
    // Asking again, as a display does every frame, keeps what there is.
    m.followNotes(true);
    expect(m.noteHistory).toBe(history);
    m.followNotes(false);
    expect(m.noteHistory).toBeNull();
    m.destroy();
  });

  it.each<[MachineKind, MachineModel, number]>([
    ['c64', 'c64', 3], ['atari', 'atari800xl', 4], ['bbc', 'bbc-b', 4], ['sam-coupe', 'sam-coupe', 6],
    ['enterprise', 'ep128', 4], ['plus4', 'plus4', 2], ['vic20', 'vic20', 4], ['spectrum', 'zx48k', 0],
  ])('lists the channels of the %s (%s)', (_, model, channels) => {
    const m = boot(model);
    m.followNotes(true);
    m.tick();
    expect(m.noteHistory!.names).toHaveLength(channels);
    m.followNotes(false);
    expect(m.tellsNotes).toBe(channels > 0);
    m.destroy();
  });
});
