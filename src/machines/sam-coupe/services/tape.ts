import type { MountResult, TapeStashState } from '@/machines/machine.ts';
import { DeckTapeService } from '@/machines/shared/deck-tape-service.ts';
import { tagSamFiles } from '@/media/tape/sam-tape.ts';
import { encodeTzx } from '@/media/tape/tzx-writer.ts';
import { CLOCK } from '../asic.ts';
import { MAX_PULSES, type SamCassette } from '../cassette.ts';

export const tapeExtensions = ['.tap', '.tzx', '.csw', '.wav'];

export function isTape(name: string): boolean {
  return tapeExtensions.some(ext => name.toLowerCase().endsWith(ext));
}

interface SamStash extends TapeStashState {
  userOverride?: boolean;
  source?: Uint8Array;
}

export class SamTape extends DeckTapeService {
  private source: Uint8Array | null = null;

  mountedBytes(): Uint8Array | null { return this.source; }

  constructor(private readonly cassette: SamCassette) {
    const { deck, recorder } = cassette;
    super({
      deck, loaderOverride: cassette,
      parseTap(data) {
        // Validate the entire framing before replacing a mounted tape.
        for (let p = 0; p < data.length;) {
          const length = data[p] | (data[p + 1] << 8);
          p += 2 + length;
          if (length < 2 || p > data.length) throw new Error('Incomplete SAM TAP block');
        }
        return deck.parseTAP(data);
      },
      tagBlocks(blocks) {
        if (!blocks.some(b => b.kind === 'data' || b.kind === 'tone' || b.kind === 'direct'
          || (b.kind === 'pulses' && b.lengths.length) || (b.kind === 'csw' && b.pulses.length))) {
          throw new Error('Empty tape');
        }
        // The deck skips the polarity marker when it cues the first pulse.
        // Keep the level on the capture too, for Stop → Play and block seeks.
        for (let i = 1; i < blocks.length; i++) {
          const prev = blocks[i - 1], block = blocks[i];
          if (prev.kind === 'set-level' && block.kind === 'csw') block.startLevel = prev.level ? 1 : 0;
        }
        tagSamFiles(blocks);
      },
      recordedPulses: () => recorder.count > MAX_PULSES ? [] : recorder.pulses(),
      save(pulses) {
        if (!(pulses instanceof Uint32Array) || !pulses.length) return null;
        // The first ROM write raises MIC to idle. Omit the initial wait
        // before SAVE, keeping every subsequent gap and the short trailer.
        const skip = pulses[0] > CLOCK ? 1 : 0;
        if (pulses.length <= skip) return null;
        const level = (recorder.firstLevel ^ skip) ? 1 : 0;
        const widths = pulses.subarray(skip);
        const data = encodeTzx([
          { kind: 'set-level', level },
          { kind: 'csw', sampleRate: CLOCK, pulses: widths, pause: 0 },
        ]);
        return { data, filename: 'sam-recording.tzx' };
      },
    });
  }

  override async mountBytes(data: Uint8Array, name: string): Promise<boolean> {
    if (!isTape(name)) return false;
    try {
      if (!await super.mountBytes(data, name)) return false;
    } catch {
      return false;
    }
    this.cassette.deck.stopPlayback();
    this.cassette.resetAdvance();
    this.source = data.slice();
    this.cassette.userOverride = false;
    return true;
  }

  async mount(data: Uint8Array, name: string): Promise<MountResult> {
    if (!await this.mountBytes(data, name)) return { ok: false, message: 'Invalid tape: ' + name };
    this.cue();
    return { ok: true, target: 'tape', message: 'Tape: ' + name };
  }

  // Distinguish a stop block at the new head position from an ordinary
  // mount with Pause held. Only the latter may auto-start.
  private cue(): void {
    const { deck } = this.cassette;
    const held = deck.paused;
    deck.paused = false;
    deck.startPlayback();
    if (deck.paused) this.cassette.userOverride = true;
    deck.paused ||= held;
  }

  override play(): void {
    super.play();
    if (this.paused) this.cassette.userOverride = true;
  }

  override eject(): void {
    super.eject();
    this.source = null;
    this.cassette.resetAdvance();
  }

  override seek(block: number): void {
    if (!Number.isInteger(block) || block < 0 || block > this.rawBlocks.length) return;
    super.seek(block);
    this.cassette.rewindPending = false;
    if (this.playing) this.cue();
  }

  override rewind(): void { this.seek(0); }

  override stashState(): SamStash | null {
    return this.loaded ? { ...super.stashState(), userOverride: this.cassette.userOverride, source: this.source ?? undefined } : null;
  }

  override restoreStash(state: SamStash, name: string): void {
    this.cassette.deck.stopPlayback();
    super.restoreStash(state, name);
    this.source = state.source ?? null;
    this.cassette.resetAdvance();
    this.cassette.userOverride = state.userOverride ?? false;
  }
}
