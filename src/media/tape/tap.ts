/**
 * TAP tape image format parser + pulse-level tape playback engine.
 *
 * TAP files contain a sequence of data blocks, each prefixed with a 2-byte
 * little-endian length. Each block's first byte is the flag byte and the last
 * byte is an XOR checksum. The payload is everything between flag and checksum.
 *
 * The playback engine converts blocks to pulse sequences (pilot, sync, data,
 * tone, pulses, direct) and feeds the EAR bit based on T-state timing. This
 * allows both standard ROM loading and custom loaders that read the EAR port
 * directly.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import { byteTStates, RunningSum, TAPE_REF_HZ, TapeTimeline } from './tape-time.ts';

export { TAPE_REF_HZ };

// ── TapeBlock discriminated union ─────────────────────────────────────────

/** File identity a format parser can attach to a data block for the tape pane
 *  (the Lynx's quoted name entry and its typed data entry). Format-owned, so
 *  the pane can show it without knowing which machine it came from. */
export interface TapeFileInfo {
  readonly name: string;
  readonly type: string;
  /** Friendly type word for the pane, Spectrum-style (Lynx: BASIC / CODE). */
  readonly typeName: string;
  /** The command that loads it (Lynx: LOAD / MLOAD). */
  readonly command: string;
  /** Whether that command quotes the name, as the pane renders it: LOAD "name"
   *  (the Lynx) or a bare LOAD name (the Jupiter Ace, whose ROM takes the name
   *  unquoted — typing the quotes there is a syntax error). Quoted when
   *  omitted, which is what every format but the Ace wants. */
  readonly quoted?: boolean;
  /** Payload size in bytes, as recorded by the format. */
  readonly size: number;
  /** True on the block that leads a pair (the name entry); the pane shows it
   *  and hides the data block that follows when combining is on. */
  readonly header: boolean;
}

export interface DataBlock {
  kind: 'data';
  flag: number;
  data: Uint8Array;
  /** Optional file identity the tape pane shows in place of a raw byte count. */
  file?: TapeFileInfo;
  pause: number;              // ms
  pilotPulse: number;         // T-states (0 for pure-data)
  syncPulse1: number;
  syncPulse2: number;
  bit0Pulse: number;
  bit1Pulse: number;
  pilotCount: number;         // 0 = skip pilot/sync (pure-data)
  usedBits: number;           // last byte
  source: 'tap' | 'standard' | 'turbo' | 'pure-data';
  /** The exact on-tape byte stream (flag + payload + checksum, verbatim from
   *  the file). Set by both the TAP and TZX (standard/turbo) parsers so a
   *  deliberately-bad checksum — a common protection technique, and how
   *  CPC/CDT tapes carry their own CRCs — survives playback intact instead
   *  of being "corrected" by recomputing it (see buildRawData, the fallback
   *  used only when this is absent). When present, the playback engine and
   *  the CAS READ trap use it verbatim instead of reconstructing. */
  rawBytes?: Uint8Array;
}

export interface ToneBlock     { kind: 'tone'; pulseLen: number; count: number; }
export interface PulsesBlock   { kind: 'pulses'; lengths: number[]; }
/** A raw square-wave capture (CSW): pulse durations in 3.5MHz-referenced
 *  T-states, each toggling the EAR level. Replayed through the same PULSES
 *  phase as a Pulse Sequence block, just over a packed Uint32Array. */
export interface CswBlock      {
  kind: 'csw';
  pulses: Uint32Array;
  /** The level the pulses start from, for a format whose stream is not a run
   *  of even-length full pulses (the C16's half-waves start on a chosen half
   *  and alternate from there). Omitted: carry on from the previous block. */
  startLevel?: 0 | 1;
  /** What a format that builds its pulses from higher-level chunks (UEF) knows
   *  about this run, so the pane can name it instead of calling it a recording. */
  role?: 'data' | 'tone';
  label?: string;
  detail?: string;
}
export interface PauseBlock    { kind: 'pause'; duration: number; }  // 0 = stop tape
export interface DirectBlock   { kind: 'direct'; tStatesPerSample: number; pause: number; usedBits: number; data: Uint8Array; }
export interface SetLevelBlock { kind: 'set-level'; level: number; }
export interface StopIf48KBlock { kind: 'stop-if-48k'; }
export interface GroupStartBlock { kind: 'group-start'; name: string; }
export interface GroupEndBlock { kind: 'group-end'; }
export interface TextBlock     { kind: 'text'; text: string; }
export interface ArchiveInfoBlock { kind: 'archive-info'; entries: { id: number; text: string }[]; }
/** The tape repeats for ever from block `target` on. Always the last block, as
 *  nothing after it can play. */
export interface RepeatBlock { kind: 'repeat'; target: number; }

export type TapeBlock = DataBlock | ToneBlock | PulsesBlock | CswBlock | PauseBlock | DirectBlock
  | SetLevelBlock | StopIf48KBlock | GroupStartBlock | GroupEndBlock | TextBlock | ArchiveInfoBlock | RepeatBlock;

// ── Standard Spectrum tape timing (T-states per half-cycle) ──────────────

const PILOT_PULSE = 2168;
const PILOT_HEADER = 8063;  // pilot pulses for header blocks (flag=0x00)
const PILOT_DATA = 3223;    // pilot pulses for data blocks (flag=0xFF)
const SYNC_1 = 667;
const SYNC_2 = 735;
const BIT_0 = 855;
const BIT_1 = 1710;
const PAUSE_DEFAULT_MS = 1000;

const enum TapePhase {
  IDLE,
  PILOT,
  SYNC1,
  SYNC2,
  DATA,
  PAUSE,
  TONE,
  PULSES,
  DIRECT,
}

/** Whether playing `block` takes any tape, or stops it. The rest only mark a
 *  place, name something or set the level. */
export function movesTape(block: TapeBlock): boolean {
  switch (block.kind) {
    case 'data': case 'tone': case 'pause': return true;
    case 'pulses': return block.lengths.length > 0;
    case 'csw': return block.pulses.length > 0;
    case 'direct': return block.data.length > 0;
    default: return false;
  }
}

/** Phases timed as edge-terminated pulses (pulseLen / tInPulse). */
function isPulsePhase(phase: TapePhase): boolean {
  return phase !== TapePhase.IDLE && phase !== TapePhase.PAUSE && phase !== TapePhase.DIRECT;
}

export class TapeDeck {
  blocks: TapeBlock[] = [];
  position = 0;
  paused = false;

  /** Whether the machine is a 48K model (used by stop-if-48k blocks) */
  is48K = false;

  /** CPU clock speed in Hz (affects pause/timing calculations) */
  cpuClock: number;

  /**
   * Scale applied to every (3.5MHz-referenced) pulse length to convert it to
   * this machine's CPU T-states — `cpuClock / TAPE_REF_HZ`.
   *
   * Derived, not assigned: every machine with a tape deck (Spectrum, CPC,
   * Einstein, MSX, Atom, Ace, Lynx, the ZX8x and the Commodore datasettes)
   * wants exactly this ratio of its own clock, so it is a property of the deck,
   * not a setting. It is precisely 1 for the Spectrum, whose CPU clock *is* the
   * 3.5MHz reference, so playback there stays byte-identical. Pauses are NOT
   * scaled by this (they are real-time ms converted via `cpuClock`); only pulse
   * lengths carry the 3.5MHz reference unit.
   */
  get pulseScale(): number {
    return this.cpuClock === TAPE_REF_HZ ? 1 : this.cpuClock / TAPE_REF_HZ;
  }

  /** Scale a 3.5MHz-referenced pulse length to CPU T-states. Exact pass-through
   *  when pulseScale is 1 (Spectrum), so existing timings are unchanged. */
  private scale(t: number): number {
    const scale = this.pulseScale;
    return scale === 1 ? t : Math.round(t * scale);
  }

  constructor(cpuClock: number) {
    this.cpuClock = cpuClock;
  }

  // ── Playback engine state ──────────────────────────────────────────────

  /** Current EAR output bit (0 or 1) */
  earBit = 0;

  /** Whether the tape player is actively running */
  playing = false;

  /** Optional listener for tape play-state transitions (start/stop). Used by
   *  the loader detector to reset its read counters on any play boundary. */
  onPlayStateChange: (() => void) | null = null;

  private phase: TapePhase = TapePhase.IDLE;

  /** Set while the deck is parked idle by a stop-the-tape block, awaiting a
   *  resume (see stopTape / advance). */
  private stopped = false;
  private playbackIdx = -1;
  /** A paused deck set running to finish a part-loaded block (see skipBlock)
   *  pauses again on reaching this block. -1 when there is none. */
  private pauseAtBlock = -1;

  /** Pilot tone pulses remaining */
  private pilotRemaining = 0;

  /** Current pulse length in T-states */
  private pulseLen = 0;

  /** T-states accumulated within the current pulse */
  private tInPulse = 0;

  /** Reconstructed raw block data (flag + payload + checksum) for data blocks */
  private rawData: Uint8Array | null = null;

  /** Data phase position */
  private byteIdx = 0;
  private bitIdx = 0;       // 7 down to 0 (MSB first)
  private pulseHalf = 0;    // 0 or 1 (two half-cycles per data bit)

  /** Number of used bits in the last byte (default 8) */
  private usedBitsLast = 8;

  /** Pause remaining in T-states */
  private pauseRemaining = 0;

  /** T-states until the mid-pause EAR flip. Per TZX spec, when a data block
   *  ends with a pause, the tape holds the last edge level for ~1ms then
   *  flips to the OPPOSITE level for the remainder of the pause. Loaders
   *  like Speedlock 7 rely on this flip as the "end of block" signal. -1
   *  means no pending flip. */
  private pauseFlipAt = -1;

  /** Per-block timing (from DataBlock) */
  private bPilot = PILOT_PULSE;
  private bSync1 = SYNC_1;
  private bSync2 = SYNC_2;
  private bBit0 = BIT_0;
  private bBit1 = BIT_1;

  /** Tone block: pulses remaining */
  private toneRemaining = 0;

  /** Pulses block: current index into lengths array */
  private pulsesIdx = 0;
  // ArrayLike so a CSW block can feed its packed Uint32Array through the same
  // PULSES phase as a TZX Pulse Sequence's number[].
  private pulsesLengths: ArrayLike<number> = [];

  /** Direct block state */
  private directData: Uint8Array | null = null;
  private directTStatesPerSample = 0;
  private directByteIdx = 0;
  private directBitIdx = 0;
  private directUsedBitsLast = 8;
  private directPauseMs = 0;

  /** For `seconds`: where each block starts, and how far into the one playing. */
  private readonly timeline = new TapeTimeline();
  private readonly played = new RunningSum();

  // ── TAP parser ─────────────────────────────────────────────────────────

  /** Parse a TAP file and return blocks without modifying deck state */
  parseTAP(fileData: Uint8Array): TapeBlock[] {
    const blocks: TapeBlock[] = [];
    let offset = 0;
    while (offset + 2 <= fileData.length) {
      const blockLen = fileData[offset] | (fileData[offset + 1] << 8);
      offset += 2;

      if (offset + blockLen > fileData.length) break;
      // An empty block has nothing on the tape, but its length field is still
      // valid framing: keep reading. A 1-byte block is a pilot and a flag byte
      // with no payload or checksum. It cannot load, but it does play.
      if (blockLen === 0) continue;

      const flag = fileData[offset];
      // Payload is everything between flag and checksum
      const data = fileData.slice(offset + 1, offset + blockLen - 1);
      // Verbatim on-tape bytes (flag + payload + checksum). Played back as-is
      // instead of recomputing the checksum, so a deliberately-bad checksum
      // (a common protection technique) survives playback intact.
      const rawBytes = fileData.slice(offset, offset + blockLen);

      blocks.push({
        kind: 'data',
        flag,
        data,
        rawBytes,
        pause: PAUSE_DEFAULT_MS,
        pilotPulse: PILOT_PULSE,
        syncPulse1: SYNC_1,
        syncPulse2: SYNC_2,
        bit0Pulse: BIT_0,
        bit1Pulse: BIT_1,
        // Per ZX Spectrum ROM SAVE-BYTES: pilot length is selected by the
        // high bit of the flag byte — flag < 0x80 emits the long header
        // pilot (8063 pulses), flag >= 0x80 emits the short data pilot
        // (3223 pulses). Only the high bit matters, not equality with 0x00.
        pilotCount: flag < 0x80 ? PILOT_HEADER : PILOT_DATA,
        usedBits: 8,
        source: 'tap',
      });
      offset += blockLen;
    }
    return blocks;
  }

  /** Parse a TAP file into blocks (legacy — sets deck state) */
  load(fileData: Uint8Array): void {
    this.blocks = this.parseTAP(fileData);
    this.position = 0;
    this.paused = false;
    this.stopPlayback();
  }

  /**
   * Look at the next ROM-loadable data block WITHOUT consuming it.
   * Only returns standard/turbo/tap DataBlocks — never pure-data, tone,
   * pulses, or direct blocks (those are for EAR-reading custom loaders).
   *
   * Side-effects are limited to advancing past cosmetic blocks (text,
   * archive-info, group markers, non-zero pause) and triggering a
   * tape-stop on duration=0 pause or 48K-stop blocks. The data block
   * itself is left in place so a caller that decides not to commit
   * (e.g. ROM trap rejecting on length mismatch) can fall through to
   * real-time tape playback without the block disappearing.
   */
  peekDataBlock(): DataBlock | null {
    let repeated = false;
    while (this.position < this.blocks.length) {
      const block = this.blocks[this.position];

      if (block.kind === 'data') {
        if (block.source === 'pure-data') {
          // Pure data is for custom loaders reading EAR, not the ROM trap
          return null;
        }
        return block;
      }

      // Custom loader blocks — stop here, don't scan past them
      if (block.kind === 'tone' || block.kind === 'pulses' || block.kind === 'csw' || block.kind === 'direct') {
        return null;
      }

      // Pause: duration=0 means "stop tape"
      if (block.kind === 'pause') {
        if (block.duration === 0) {
          this.stopTape(this.position + 1);
          return null;
        }
        // Non-zero pause: skip (ROM trap bypasses inter-block gaps)
        this.position++;
        continue;
      }

      // Stop if 48K
      if (block.kind === 'stop-if-48k') {
        if (this.is48K) {
          this.stopTape(this.position + 1);
          return null;
        }
        this.position++;
        continue;
      }

      if (block.kind === 'repeat') {
        if (repeated) return null;   // nothing in the part that repeats
        repeated = true;
        this.position = block.target;
        continue;
      }

      // Cosmetic / control blocks: skip
      this.position++;
    }
    return null;
  }

  /**
   * Return the next ROM-loadable data block AND advance past it.
   * Equivalent to peek + commit. Used after a ROM trap successfully
   * loads the block; the caller should follow with skipBlock() to
   * restart playback at the new position.
   */
  nextDataBlock(): DataBlock | null {
    const block = this.peekDataBlock();
    if (block) this.position++;
    return block;
  }

  /**
   * Peek ahead: returns true if there's a ROM-loadable DataBlock before any
   * custom loader blocks. Used to decide whether the ROM trap should fire
   * (prevents busy-loop retries when only custom blocks remain).
   */
  hasRomBlock(): boolean {
    let repeated = false;
    for (let i = this.position; i < this.blocks.length; i++) {
      const block = this.blocks[i];
      if (block.kind === 'data') return block.source !== 'pure-data';
      if (block.kind === 'tone' || block.kind === 'pulses' || block.kind === 'csw' || block.kind === 'direct') return false;
      if (block.kind === 'pause' && block.duration === 0) return false;
      if (block.kind === 'stop-if-48k' && this.is48K) return false;
      if (block.kind === 'repeat') {
        if (repeated) return false;
        repeated = true;
        i = block.target - 1;
      }
      // cosmetic/pause blocks: continue scanning
    }
    return false;
  }

  /**
   * The CSW block under the head and the index of the pulse being played, or
   * null when the deck is not inside one (in a pause, stopped, or on another
   * kind of block). For a ROM trap that reads its bytes out of a long recorded
   * run: the CoCo's `.cas` plays each file's blocks as one CSW block.
   */
  cswPosition(): { block: number; pulse: number } | null {
    if (!this.playing || this.phase !== TapePhase.PULSES) return null;
    if (this.blocks[this.playbackIdx]?.kind !== 'csw') return null;
    return { block: this.playbackIdx, pulse: this.pulsesIdx };
  }

  /**
   * Play on from pulse `pulse` of CSW block `block`, at the level that pulse
   * has (the block's start level, flipped once a pulse); from the next block
   * when `pulse` is past its end. A ROM trap's way of moving the tape past
   * what it consumed.
   */
  seekCsw(block: number, pulse: number): void {
    const b = this.blocks[block];
    if (b?.kind !== 'csw') return;
    this.playing = true;
    if (pulse >= b.pulses.length) {
      this.position = block + 1;
      this.beginBlock(block + 1);
      return;
    }
    this.position = block;
    this.beginBlock(block);
    this.pulsesIdx = pulse;
    this.pulseLen = this.scale(b.pulses[pulse]);
    if (b.startLevel !== undefined) this.earBit = b.startLevel ^ (pulse & 1);
  }

  /** Reset playback to the beginning */
  rewind(): void {
    this.position = 0;
    if (this.playing) {
      this.beginBlock(0);
    }
  }

  /**
   * Move the tape to the start of block `block`. A deck that is playing (its
   * motor stopped or not) carries on from there the next time the tape moves,
   * rather than with what was left of the block it was in.
   */
  seek(block: number): void {
    this.position = Math.max(0, Math.min(block, this.blocks.length));
    if (this.playing) {
      this.phase = TapePhase.IDLE;
      this.stopped = true;
    }
  }

  /**
   * Seconds of tape that have passed the head, from the start of the tape, at
   * the speed it plays at. A block taken by a ROM trap counts in full, as the
   * tape it stands for has gone by. Asked once a frame, not per instruction.
   */
  get seconds(): number {
    const { timeline, blocks, playbackIdx: at } = this;
    const block = blocks[at];
    // Parked, or moved on by hand: the head is at the start of a block.
    if (this.phase === TapePhase.IDLE || !block || (this.position !== at && this.position !== at + 1)) {
      return timeline.startOf(blocks, this.position);
    }
    const start = timeline.startOf(blocks, at);
    const end = timeline.startOf(blocks, at + 1);
    if (this.phase === TapePhase.PAUSE) {
      return Math.max(start, end - this.pauseRemaining / this.cpuClock);
    }
    return Math.min(end, start + this.blockTStates(block) / TAPE_REF_HZ + this.tInPulse / this.cpuClock);
  }

  /** Reference T-states of the current block played before the current pulse
   *  or sample. */
  private blockTStates(block: TapeBlock): number {
    switch (block.kind) {
      case 'data': {
        if (this.phase === TapePhase.PILOT) return (block.pilotCount - this.pilotRemaining) * block.pilotPulse;
        const pilot = block.pilotCount * block.pilotPulse;
        if (this.phase === TapePhase.SYNC1) return pilot;
        if (this.phase === TapePhase.SYNC2) return pilot + block.syncPulse1;
        const lead = block.pilotCount > 0 ? pilot + block.syncPulse1 + block.syncPulse2 : 0;
        const { bit0Pulse, bit1Pulse } = block;
        const byte = this.rawData![this.byteIdx];
        const bit = (byte >> this.bitIdx) & 1;
        return lead
          + this.played.upTo(this.rawData!, this.byteIdx, b => byteTStates(b, bit0Pulse, bit1Pulse))
          + byteTStates(byte, bit0Pulse, bit1Pulse, 7 - this.bitIdx)
          + this.pulseHalf * (bit ? bit1Pulse : bit0Pulse);
      }
      case 'tone': return (block.count - this.toneRemaining) * block.pulseLen;
      case 'pulses':
      case 'csw': return this.played.upTo(this.pulsesLengths, this.pulsesIdx);
      case 'direct': return (this.directByteIdx * 8 + 7 - this.directBitIdx) * block.tStatesPerSample;
      default: return 0;
    }
  }

  get loaded(): boolean {
    return this.blocks.length > 0;
  }

  get finished(): boolean {
    return this.position >= this.blocks.length;
  }

  // ── Playback control ──────────────────────────────────────────────────

  /** Start pulse-level playback from the current position */
  startPlayback(): void {
    this.playing = true;
    this.earBit = 0;
    this.beginBlock(this.position);
    if (this.onPlayStateChange) this.onPlayStateChange();
  }

  /** Stop playback */
  stopPlayback(): void {
    this.playing = false;
    this.phase = TapePhase.IDLE;
    this.earBit = 0;
    this.rawData = null;
    this.directData = null;
    if (this.onPlayStateChange) this.onPlayStateChange();
  }

  /**
   * Skip the current block (called after ROM trap instant-loads it).
   * Advances the player to start playing the next block.
   *
   * `bytesRead` is how much of the block the trap took, counting the flag byte.
   * A loader can ask for part of a long block and read the rest itself, so if
   * any is left the tape plays on from that byte. Such a loader is reading
   * already and expects a moving tape, so a paused deck runs to the end of the
   * block and its gap, then pauses again.
   */
  skipBlock(bytesRead = Infinity): void {
    if (!this.playing) {
      this.playing = true;
      this.earBit = 0;
    }
    const taken = this.blocks[this.position - 1];
    if (taken?.kind === 'data' && bytesRead < (taken.rawBytes?.length ?? taken.data.length + 2)) {
      this.playbackIdx = this.position - 1;
      this.tInPulse = 0;
      this.beginDataBlock(taken);
      this.phase = TapePhase.DATA;
      // From the low the leader starts on, each of its pulses and the two syncs
      // flips the line; a bit is two pulses, so every byte starts on the same level.
      this.earBit = taken.pilotCount & 1;
      this.byteIdx = bytesRead;
      this.bitIdx = 7;
      this.pulseHalf = 0;
      this.setDataPulseLen();
      if (this.paused) {
        this.paused = false;
        this.pauseAtBlock = this.position;
      }
      return;
    }
    // The block we just instant-loaded (blocks[position-1]) carries a trailing
    // pause. On real hardware — and in the real ROM edge loop — the tape keeps
    // running through that gap before the next block's leader tone. Loaders
    // chained directly after a ROM block depend on it: Speedlock, for one,
    // ROM-loads a short BASIC bootstrap that autostarts and installs the turbo
    // loader DURING the gap, so the turbo loader is already polling when the
    // next block's tone arrives. Skip straight to that tone and the loader
    // isn't ready — it desyncs on the first custom block and the corruption
    // surfaces as a crash several blocks later. So replay the pause in real
    // time. For pure-ROM multi-block tapes this costs nothing: the next
    // LD-BYTES trap fires (peekDataBlock still sees the next block via
    // `position`) and instant-loads it long before the pause elapses.
    const consumed = this.blocks[this.position - 1];
    const pauseMs = consumed && consumed.kind === 'data' ? consumed.pause : 0;
    if (pauseMs > 0) {
      // Mirror enterPause: hold the line high, then drop to 0 after 1ms (the
      // TZX end-of-block edge some loaders watch for). playbackIdx points at
      // the consumed block so the pause's expiry advances to position.
      this.playbackIdx = this.position - 1;
      this.tInPulse = 0;
      this.earBit = 1;
      this.startPause(Math.round(pauseMs * this.cpuClock / 1000));
    } else {
      // position was already advanced by nextDataBlock()
      this.beginBlock(this.position);
    }
  }

  /** T-states from now in which the level cannot change, whatever is playing.
   *  It may hold for longer: a pause may fall to the level it is already at, and
   *  of a direct recording only the sample in progress counts. */
  levelHoldsFor(): number {
    if (!this.playing || this.paused || this.phase === TapePhase.IDLE) return 0;
    if (this.phase === TapePhase.PAUSE) {
      return this.pauseFlipAt > 0 ? Math.min(this.pauseFlipAt, this.pauseRemaining) : this.pauseRemaining;
    }
    const end = this.phase === TapePhase.DIRECT ? this.directTStatesPerSample : this.pulseLen;
    return Math.max(0, end - this.tInPulse);
  }

  /**
   * Number of T-states until the next EAR transition (given the T-states
   * already accumulated within the current pulse), or null when the tape is
   * idle/paused or in a phase without scheduled edges (DIRECT toggles on sample
   * boundaries; PAUSE has no edges). Returns 0 if an edge is overdue. A pure
   * query into the playback clock — used by the tape-timing tests.
   */
  tStatesToNextEdge(): number | null {
    if (!this.playing || this.paused || this.phase === TapePhase.IDLE) return null;
    if (this.phase === TapePhase.PAUSE || this.phase === TapePhase.DIRECT) return null;
    const remaining = this.pulseLen - this.tInPulse;
    return remaining > 0 ? remaining : 0;
  }

  /**
   * Advance playback by the given number of T-states.
   * Toggles earBit at pulse boundaries.
   */
  advance(tStates: number): void {
    if (!this.playing || this.paused) return;
    if (this.phase === TapePhase.IDLE) {
      // A stop-the-tape block parked the deck idle but still `playing`.
      // Every resume path — the loader detector, the tape services'
      // resume(), the machines' motor relays — only clears `paused`, so
      // pick up at the block after the stop here.
      if (!this.stopped) return;
      this.stopped = false;
      this.beginBlock(this.position);
      if (!this.playing || this.paused || this.phase === TapePhase.IDLE) return;
    }

    // Feed the T-states through as many pulses, samples, pauses and blocks as
    // they cover. Whatever a finishing element overshoots by is carried into
    // the next one, so block boundaries never lose (or add) time.
    let t = tStates;
    while (t > 0 && this.playing && !this.paused) {
      if ((this.phase as TapePhase) === TapePhase.IDLE) return;

      if (this.phase === TapePhase.PAUSE) {
        if (this.pauseFlipAt > 0) {
          this.pauseFlipAt -= t;
          if (this.pauseFlipAt <= 0) {
            this.earBit = 0;
            this.pauseFlipAt = -1;
          }
        }
        this.pauseRemaining -= t;
        if (this.pauseRemaining > 0) return;
        t = -this.pauseRemaining;
        this.pauseRemaining = 0;
        this.beginBlock(this.playbackIdx + 1);
        continue;
      }

      if (this.phase === TapePhase.DIRECT) {
        t = this.advanceDirect(t);
        continue;
      }

      this.tInPulse += t;
      while (this.tInPulse >= this.pulseLen && isPulsePhase(this.phase)) {
        const carry = this.tInPulse - this.pulseLen;
        this.earBit ^= 1;
        this.advancePulse();      // may begin the next block (zeroing tInPulse)
        this.tInPulse = carry;
      }
      if (isPulsePhase(this.phase)) return;
      // The block ended into a pause, a direct recording, a stop or the end
      // of the tape: hand the overshoot on to it.
      t = this.tInPulse;
      this.tInPulse = 0;
    }
  }

  // ── Internal playback mechanics ───────────────────────────────────────

  private beginBlock(idx: number): void {
    if (idx === this.pauseAtBlock) this.paused = true;
    this.pauseAtBlock = -1;
    this.stopped = false;
    let repeated = false;
    while (idx < this.blocks.length) {
      this.playbackIdx = idx;
      this.tInPulse = 0;
      const block = this.blocks[idx];

      switch (block.kind) {
        case 'data':
          this.beginDataBlock(block);
          return;

        case 'tone':
          this.phase = TapePhase.TONE;
          this.toneRemaining = block.count;
          this.pulseLen = this.scale(block.pulseLen);
          return;

        case 'pulses':
          if (block.lengths.length === 0) {
            this.position = idx + 1;
            idx++;
            continue;
          }
          this.phase = TapePhase.PULSES;
          this.pulsesLengths = block.lengths;
          this.pulsesIdx = 0;
          this.pulseLen = this.scale(block.lengths[0]);
          return;

        case 'csw':
          // A CSW capture is just a long Pulse Sequence: reuse the PULSES phase
          // over its packed Uint32Array. The preceding set-level block has
          // already seeded earBit to the initial polarity, or the block names
          // its own starting level (the C16's half-waves are not paired).
          if (block.startLevel !== undefined) this.earBit = block.startLevel;
          if (block.pulses.length === 0) {
            this.position = idx + 1;
            idx++;
            continue;
          }
          this.phase = TapePhase.PULSES;
          this.pulsesLengths = block.pulses;
          this.pulsesIdx = 0;
          this.pulseLen = this.scale(block.pulses[0]);
          return;

        case 'pause':
          if (block.duration === 0) {
            this.stopTape(idx + 1);
            return;
          }
          // Hold the level the previous block's last edge left (at least
          // 1ms) before going low — see startPause.
          this.position = idx + 1;
          this.startPause(Math.round(block.duration * this.cpuClock / 1000));
          return;

        case 'direct':
          if (block.data.length === 0) {
            this.position = idx + 1;
            idx++;
            continue;
          }
          this.beginDirectBlock(block);
          return;

        case 'set-level':
          this.earBit = block.level;
          this.position = idx + 1;
          idx++;
          continue;

        case 'stop-if-48k':
          this.position = idx + 1;
          if (this.is48K) {
            this.stopTape(idx + 1);
            return;
          }
          idx++;
          continue;

        case 'group-start':
        case 'group-end':
        case 'text':
        case 'archive-info':
          this.position = idx + 1;
          idx++;
          continue;

        case 'repeat':
          // Met twice without anything to play in between: that is the end.
          idx = repeated ? this.blocks.length : block.target;
          this.position = idx;
          repeated = true;
          continue;
      }
    }

    this.phase = TapePhase.IDLE;
    this.playing = false;
    this.rawData = null;
    this.directData = null;
  }

  /** "Stop the tape" (a zero-length Pause, or Stop-if-48K on a 48K machine):
   *  pause the deck and park it idle with `position` at the following block,
   *  so whatever resumes it — clearing `paused` is enough, see advance() —
   *  continues from there rather than from a half-played earlier block. */
  private stopTape(nextIdx: number): void {
    this.stopped = true;
    this.paused = true;
    this.position = nextIdx;
    this.phase = TapePhase.IDLE;
  }

  private beginDataBlock(block: DataBlock): void {
    // Verbatim on-tape bytes (TAP/TZX standard/turbo, and CDT) play as-is;
    // pure-data plays its raw payload; buildRawData is only a fallback for
    // blocks constructed without rawBytes (e.g. by hand in tests).
    this.rawData = block.rawBytes
      ?? (block.source === 'pure-data' ? block.data : this.buildRawData(block));

    this.bPilot = this.scale(block.pilotPulse);
    this.bSync1 = this.scale(block.syncPulse1);
    this.bSync2 = this.scale(block.syncPulse2);
    this.bBit0 = this.scale(block.bit0Pulse);
    this.bBit1 = this.scale(block.bit1Pulse);
    this.usedBitsLast = Math.max(1, block.usedBits);
    this.pauseRemaining = Math.round(block.pause * this.cpuClock / 1000);

    if (block.pilotCount === 0) {
      // Pure data blocks: no pilot or sync, straight to data
      this.phase = TapePhase.DATA;
      this.byteIdx = 0;
      this.bitIdx = 7;
      this.pulseHalf = 0;
      this.setDataPulseLen();
    } else {
      // Standard / turbo: pilot → sync → data
      this.phase = TapePhase.PILOT;
      this.pilotRemaining = block.pilotCount;
      this.pulseLen = this.bPilot;
    }
  }

  private beginDirectBlock(block: DirectBlock): void {
    this.phase = TapePhase.DIRECT;
    this.directData = block.data;
    this.directTStatesPerSample = this.scale(block.tStatesPerSample);
    this.directByteIdx = 0;
    this.directBitIdx = 7;
    this.directUsedBitsLast = Math.max(1, block.usedBits);
    this.directPauseMs = block.pause;
    this.tInPulse = 0;
    this.earBit = (block.data[0] >> 7) & 1;
  }

  /** Play direct-recording samples; returns the T-states left over once the
   *  block ends (0 while it is still playing). */
  private advanceDirect(tStates: number): number {
    this.tInPulse += tStates;
    while (this.tInPulse >= this.directTStatesPerSample) {
      this.tInPulse -= this.directTStatesPerSample;

      this.directBitIdx--;

      // Check if we've finished the last used bit of the last byte
      const isLastByte = this.directByteIdx === this.directData!.length - 1;
      if (isLastByte && this.directBitIdx < (8 - this.directUsedBitsLast)) {
        // End of direct block — enter pause. directData is cleared before
        // the hand-over: beginBlock() may start another direct block (long
        // sampled recordings are split across consecutive 0x15 blocks with
        // pause=0) and its fresh data must not be nulled afterwards.
        this.position = this.playbackIdx + 1;
        this.directData = null;
        const leftover = this.tInPulse;
        this.tInPulse = 0;
        if (this.directPauseMs > 0) {
          this.startPause(Math.round(this.directPauseMs * this.cpuClock / 1000));
        } else {
          this.beginBlock(this.playbackIdx + 1);
        }
        return leftover;
      }

      if (this.directBitIdx < 0) {
        // Wrap to next byte. The "byteIdx >= length" guard is unreachable:
        // when bitIdx reaches -1 on the last byte, the isLastByte branch
        // above always fires first (since usedBitsLast ∈ [1,8] makes
        // 8 - usedBitsLast ∈ [0,7] and -1 < x always holds).
        this.directByteIdx++;
        this.directBitIdx = 7;
      }

      // Set EAR absolutely (not toggle)
      this.earBit = (this.directData![this.directByteIdx] >> this.directBitIdx) & 1;
    }
    return 0;
  }

  private advancePulse(): void {
    switch (this.phase) {
      case TapePhase.PILOT:
        this.pilotRemaining--;
        if (this.pilotRemaining <= 0) {
          this.phase = TapePhase.SYNC1;
          this.pulseLen = this.bSync1;
        }
        // else pulseLen stays as bPilot
        break;

      case TapePhase.SYNC1:
        this.phase = TapePhase.SYNC2;
        this.pulseLen = this.bSync2;
        break;

      case TapePhase.SYNC2:
        this.phase = TapePhase.DATA;
        this.byteIdx = 0;
        this.bitIdx = 7;
        this.pulseHalf = 0;
        this.setDataPulseLen();
        break;

      case TapePhase.DATA:
        this.pulseHalf++;
        if (this.pulseHalf >= 2) {
          this.pulseHalf = 0;
          this.bitIdx--;

          // Check if we've finished the last used bit of the last byte
          const isLastByte = this.byteIdx === this.rawData!.length - 1;
          if (isLastByte && this.bitIdx < (8 - this.usedBitsLast)) {
            this.enterPause();
            return;
          }

          if (this.bitIdx < 0) {
            // Wrap to next byte. The "byteIdx >= length" guard is unreachable:
            // see advanceDirect for the same dead-code analysis.
            this.byteIdx++;
            this.bitIdx = 7;
          }

          this.setDataPulseLen();
        }
        // else pulseLen stays same (second half-cycle of same bit)
        break;

      case TapePhase.TONE:
        this.toneRemaining--;
        if (this.toneRemaining <= 0) {
          this.position = this.playbackIdx + 1;
          this.beginBlock(this.playbackIdx + 1);
          return;
        }
        break;

      case TapePhase.PULSES:
        this.pulsesIdx++;
        if (this.pulsesIdx >= this.pulsesLengths.length) {
          this.position = this.playbackIdx + 1;
          this.beginBlock(this.playbackIdx + 1);
          return;
        } else {
          this.pulseLen = this.scale(this.pulsesLengths[this.pulsesIdx]);
        }
        break;
    }
  }

  private setDataPulseLen(): void {
    const byte = this.rawData![this.byteIdx];
    const bit = (byte >> this.bitIdx) & 1;
    this.pulseLen = bit ? this.bBit1 : this.bBit0;
  }

  /**
   * A data block's last edge has just passed: play the block's own pause. With
   * none, the next block starts right there, so a loader that reads several in
   * a row loses no time.
   *
   * But where the tape ends or stops, a deck that did so at once would take the
   * line away in the same instant as that last edge. The loader timing the last
   * pulse would never see it, and many of them reset the machine when an edge
   * does not come (Thundercats, Kong Strikes Back). So the level is held for 1ms
   * first, as at any other pause.
   */
  private enterPause(): void {
    this.position = this.playbackIdx + 1;
    // pauseRemaining was set by beginDataBlock from block.pause (ms→T).
    if (this.pauseRemaining > 0) this.startPause(this.pauseRemaining);
    else if (this.runsOn()) this.beginBlock(this.playbackIdx + 1);
    else this.startPause(this.oneMs());
  }

  /**
   * Enter a pause of `tStates` (> 0). TZX 1.20, Pause block notes — which
   * also cover a data block's or Direct Recording's own trailing pause: "To
   * ensure that the last edge produced is properly finished there should be
   * at least 1 ms. pause of the opposite level and only after that the pulse
   * should go to 'low'. At the end of a 'Pause' block the 'current pulse
   * level' is low." So the level the last edge left is held for 1ms (or the
   * whole pause, if shorter) and then dropped low.
   */
  private startPause(tStates: number): void {
    this.phase = TapePhase.PAUSE;
    this.pauseRemaining = tStates;
    this.pauseFlipAt = Math.min(this.oneMs(), tStates);
  }

  /** 1ms in CPU T-states — the TZX hold before a pause drops the level low. */
  private oneMs(): number {
    return Math.round(this.cpuClock / 1000);
  }

  /** Whether the tape runs on past the current block. Labels and group marks
   *  after it are not tape: a TZX often closes a group after its last data. */
  private runsOn(): boolean {
    let repeated = false;
    for (let i = this.playbackIdx + 1; i < this.blocks.length; i++) {
      const block = this.blocks[i];
      if (block.kind === 'pause' && block.duration === 0) return false;
      if (block.kind === 'stop-if-48k' && this.is48K) return false;
      if (movesTape(block)) return true;
      if (block.kind === 'repeat') {
        if (repeated) return false;
        repeated = true;
        i = block.target - 1;
      }
    }
    return false;
  }

  /** Reconstruct raw block bytes: flag + payload + XOR checksum */
  private buildRawData(block: DataBlock): Uint8Array {
    const raw = new Uint8Array(block.data.length + 2);
    raw[0] = block.flag;
    raw.set(block.data, 1);
    let checksum = block.flag;
    for (let i = 0; i < block.data.length; i++) checksum ^= block.data[i];
    raw[raw.length - 1] = checksum;
    return raw;
  }

  // ── Snapshot state ────────────────────────────────────────────────────────
  // Where playback is, to the T-state: the block, the phase within it and the
  // pulse/bit/byte counters. The blocks themselves are saved by whoever owns
  // the tape (see media/tape/tape-block-state.ts) and put back first; the
  // arrays a phase reads from (a data block's bytes, a pulse run, a direct
  // recording) are found again from the block being played. Machine settings
  // (clock, pulse scale, 48K flag) are not part of it.

  saveState(w: StateSink): void {
    w.u32(this.position); w.bool(this.paused); w.bool(this.playing);
    w.u8(this.earBit); w.u8(this.phase); w.bool(this.stopped); w.i32(this.playbackIdx);
    w.f64(this.pilotRemaining); w.f64(this.pulseLen); w.f64(this.tInPulse);
    w.u32(this.byteIdx); w.i32(this.bitIdx); w.u8(this.pulseHalf); w.u8(this.usedBitsLast);
    w.f64(this.pauseRemaining); w.f64(this.pauseFlipAt);
    w.f64(this.bPilot); w.f64(this.bSync1); w.f64(this.bSync2); w.f64(this.bBit0); w.f64(this.bBit1);
    w.f64(this.toneRemaining); w.u32(this.pulsesIdx);
    w.f64(this.directTStatesPerSample); w.u32(this.directByteIdx); w.i32(this.directBitIdx);
    w.u8(this.directUsedBitsLast); w.f64(this.directPauseMs);
  }

  /** Check the saved head against the remounted medium before resuming. */
  validatePosition(): void {
    const phase = this.phase;
    const block = this.blocks[this.playbackIdx];
    if (this.position > this.blocks.length || this.earBit > 1 || phase > TapePhase.DIRECT ||
        (this.playing && !this.loaded) || (phase !== TapePhase.IDLE && (!this.playing || !block)) ||
        (isPulsePhase(phase) && !(this.pulseLen > 0 && this.pulseLen < Infinity)) ||
        (phase === TapePhase.PULSES && this.pulsesIdx >= this.pulsesLengths.length) ||
        (phase === TapePhase.DIRECT && (!(this.directTStatesPerSample > 0) || !this.directData ||
          this.directByteIdx >= this.directData.length)) ||
        (phase === TapePhase.TONE && (block?.kind !== 'tone' || !(this.toneRemaining > 0))) ||
        (phase >= TapePhase.PILOT && phase <= TapePhase.DATA && !this.rawData) ||
        (phase === TapePhase.DATA && (this.byteIdx >= this.rawData!.length || this.bitIdx < 0 || this.bitIdx > 7))) {
      throw new Error('Invalid tape position');
    }
  }

  /** Restore what `saveState` wrote, onto the same `blocks`. */
  loadState(r: StateSource): void {
    this.position = r.u32(); this.paused = r.bool(); this.playing = r.bool();
    this.earBit = r.u8(); this.phase = r.u8() as TapePhase; this.stopped = r.bool(); this.playbackIdx = r.i32();
    this.pilotRemaining = r.f64(); this.pulseLen = r.f64(); this.tInPulse = r.f64();
    this.byteIdx = r.u32(); this.bitIdx = r.i32(); this.pulseHalf = r.u8(); this.usedBitsLast = r.u8();
    this.pauseRemaining = r.f64(); this.pauseFlipAt = r.f64();
    this.bPilot = r.f64(); this.bSync1 = r.f64(); this.bSync2 = r.f64(); this.bBit0 = r.f64(); this.bBit1 = r.f64();
    this.toneRemaining = r.f64(); this.pulsesIdx = r.u32();
    this.directTStatesPerSample = r.f64(); this.directByteIdx = r.u32(); this.directBitIdx = r.i32();
    this.directUsedBitsLast = r.u8(); this.directPauseMs = r.f64();

    this.rawData = null;
    this.directData = null;
    this.pulsesLengths = [];
    const block = this.playbackIdx >= 0 ? this.blocks[this.playbackIdx] : undefined;
    if (block?.kind === 'data') {
      this.rawData = block.rawBytes ?? (block.source === 'pure-data' ? block.data : this.buildRawData(block));
    } else if (block?.kind === 'pulses') {
      this.pulsesLengths = block.lengths;
    } else if (block?.kind === 'csw') {
      this.pulsesLengths = block.pulses;
    } else if (block?.kind === 'direct') {
      this.directData = block.data;
    }
    if (this.phase === TapePhase.DATA && this.rawData === null) this.phase = TapePhase.IDLE;
    if (this.phase === TapePhase.DIRECT && this.directData === null) this.phase = TapePhase.IDLE;
  }
}
