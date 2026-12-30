/**
 * MZ-80 TapeService: the shared pulse-deck service with this machine's file
 * format and its PLAY button (cassette.ts).
 */

import { DeckTapeService } from '@/machines/shared/deck-tape-service.ts';
import type { TapeStashState } from '@/machines/machine.ts';
import { hasLeader } from '@/media/tape/pulse-decode.ts';
import { decodeMzfRecording, encodeMzf, parseSharpMzf } from '@/media/tape/sharp-mzf.ts';
import type { TapeBlock } from '@/media/tape/tap.ts';
import { pulsesToWav } from '@/media/tape/wav-writer.ts';
import type { Mz80Machine } from '../mz80-machine.ts';

export class Mz80TapeService extends DeckTapeService {
  constructor(private readonly m: Mz80Machine) {
    const { cassette } = m;
    super({
      deck: cassette.deck,
      parseTap: parseSharpMzf,
      save: pulses => this.recording(pulses),
      recordedPulses: () => cassette.recorder.pulses(m.cpu.tStates),
      loaderOverride: {
        get userOverride() { return cassette.userOverride; },
        set userOverride(v: boolean) { cassette.userOverride = v; },
        resetAdvance: () => cassette.played(m.cpu.tStates),
      },
    });
  }

  override mountBlocks(blocks: TapeBlock[], name: string): void {
    super.mountBlocks(blocks, name);
    this.m.cassette.mounted(this.m.cpu.tStates);
  }

  override async mountBytes(data: Uint8Array, name: string): Promise<boolean> {
    if (!await super.mountBytes(data, name)) return false;
    this.m.cassette.mounted(this.m.cpu.tStates);
    return true;
  }

  override restoreStash(state: TapeStashState, name: string): void {
    super.restoreStash(state, name);
    this.m.cassette.mounted(this.m.cpu.tStates);
  }

  override eject(): void {
    super.eject();
    this.m.autostart.cancel();
    this.m.cassette.mounted(this.m.cpu.tStates);
  }

  override stop(): void {
    this.m.cassette.stop(this.m.cpu.tStates);
    super.stop();
  }

  /** What was saved, as an `.mzf` (`.mzt` for several files). A program with
   *  a tape format of its own gets the sound of it, as a `.wav`. */
  private recording(pulses: ArrayLike<number>): { data: Uint8Array; filename: string } | null {
    const { recorder } = this.m.cassette;
    const files = decodeMzfRecording(pulses, this.m.cpuClockHz, recorder.firstLevel);
    if (files.length > 0) {
      const name = files[0].name.replace(/[^A-Za-z0-9 _.-]/g, '').trim();
      return { data: encodeMzf(files), filename: `${name || this.m.model}.${files.length > 1 ? 'mzt' : 'mzf'}` };
    }
    if (!hasLeader(pulses, 0, pulses.length)) return null;
    return { data: pulsesToWav(pulses, this.m.cpuClockHz, recorder.firstLevel), filename: `${this.m.model}.wav` };
  }
}
