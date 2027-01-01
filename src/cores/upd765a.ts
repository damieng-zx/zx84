/**
 * uPD765A Floppy Disk Controller emulation.
 *
 * Used in the ZX Spectrum +3/+2A. Two I/O ports:
 *   0x2FFD (read):  Main Status Register
 *   0x3FFD (r/w):   Data Register (command params in, result bytes out)
 *
 * Implements the full command set, SCAN included. Without a loaded disk image,
 * seek/recalibrate succeed but read/write/format return "not ready."
 */

import type { DskImage, DskSector, DskTrack } from '@/media/floppy/disk-image.ts';
import { locateTrack, trackAt } from '@/media/floppy/disk-state.ts';
import type { FloppyController } from '@/cores/floppy-controller.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import {
  CF2_40, TRACK_PREAMBLE, MFM_TRACK_BYTES, sectorSpan, trackLayout,
  type DriveMechanics, type TrackLayout,
} from '@/cores/floppy-drive.ts';

// ── Command codes (lower 5 bits of command byte) ────────────────────────

const CMD_READ_TRACK    = 0x02;
const CMD_SPECIFY       = 0x03;
const CMD_SENSE_DRIVE   = 0x04;
const CMD_WRITE_DATA    = 0x05;
const CMD_READ_DATA     = 0x06;
const CMD_RECALIBRATE   = 0x07;
const CMD_SENSE_INT     = 0x08;
const CMD_WRITE_DELETED = 0x09;
const CMD_READ_ID       = 0x0A;
const CMD_READ_DELETED  = 0x0C;
const CMD_FORMAT_TRACK  = 0x0D;
const CMD_SEEK          = 0x0F;
const CMD_VERSION       = 0x10;
const CMD_SCAN_EQUAL    = 0x11;
const CMD_SCAN_LOW_EQ   = 0x19;
const CMD_SCAN_HIGH_EQ  = 0x1D;

/**
 * Sector data-field size for an N code: 128 << N.
 *
 * N arrives from CPU command bytes (READ/WRITE DATA, FORMAT TRACK CHRN
 * tuples) or disk-image sector IDs — any raw byte value. Only the low 3
 * bits are meaningful (as the WD179x core also treats them): unmasked, an
 * N of e.g. 31 makes `128 << n` negative and the transfer-buffer
 * allocation throw a RangeError from inside port I/O, killing the frame.
 */
export function sectorXferSize(n: number): number {
  return 128 << (n & 7);
}

// ── Status Register 0 bit masks ─────────────────────────────────────────

/** Interrupt code: abnormal termination */
const ST0_ABNORMAL = 0x40;
/** Interrupt code: invalid command */
const ST0_INVALID  = 0x80;
/** Seek completed */
const ST0_SEEK_END = 0x20;
/** Drive not ready */
const ST0_NOT_READY = 0x08;
/** Equipment check: a recalibrate found no track-0 signal (no drive there) */
const ST0_EQUIP_CHECK = 0x10;

/** ST1 Missing Address Mark: no ID address mark found within two index pulses */
const ST1_MISSING_AM = 0x01;
/** ST1 No Data: the sector the ID register names was not found */
const ST1_NO_DATA = 0x04;

/** ST2 Control Mark: a sector with a deleted data address mark was met */
const ST2_CM = 0x40;
/** ST2 Scan Equal Hit: the sector that satisfied a SCAN compared equal throughout */
const ST2_SH = 0x08;
/** ST2 Scan Not Satisfied: no sector from R to EOT met the SCAN condition */
const ST2_SN = 0x04;

function isScanCmd(cmd: number): boolean {
  return cmd === CMD_SCAN_EQUAL || cmd === CMD_SCAN_LOW_EQ || cmd === CMD_SCAN_HIGH_EQ;
}

// ── Phase enum ──────────────────────────────────────────────────────────

const enum Phase { Idle, Command, Execution, Result }
const PHASE_NAMES = ['idle', 'command', 'execution', 'result'] as const;

/** What `UPD765A.debugState` reports. */
export interface Upd765DebugState {
  readonly phase: typeof PHASE_NAMES[number];
  /** The main status register a read would return now. */
  readonly msr: number;
  /** The command bytes received so far (the last command's, once it ran). */
  readonly command: readonly number[];
  /** That command's name, or null before the first command. */
  readonly commandName: string | null;
  /** The last result phase's bytes, and how many of them the CPU has read. */
  readonly result: readonly number[];
  readonly resultRead: number;
  /** Present cylinder of each physical drive. */
  readonly cylinders: readonly number[];
  /** Units 0-3 with a seek result waiting for Sense Interrupt Status. */
  readonly seekPending: readonly boolean[];
  readonly motorOn: boolean;
  /** Specify's ND bit. */
  readonly nonDma: boolean;
  /** The INT output. */
  readonly interrupt: boolean;
}

// ── Command table ───────────────────────────────────────────────────────

/**
 * One entry per opcode: its name for the log, how many parameter bytes follow
 * it, and which method runs it. The table is keyed by the masked opcode — the
 * upper three bits of a command byte are flags (MT, MF, SK), not opcode.
 *
 * Opcodes that share an implementation name it once: the four data commands all
 * run `cmdReadWrite`, which reads `exCmd`/`exWriting` for the distinction, and
 * the three SCAN flavours all run `cmdScan`, which reads `exCmd` likewise.
 *
 * An unrecognised opcode is absent, and the controller answers Invalid Command.
 */
interface CommandSpec {
  readonly name: string;
  readonly params: number;
  readonly method: CommandMethod;
}

/** The command implementations an opcode can name. */
type CommandMethod =
  | 'cmdReadTrack' | 'cmdSpecify' | 'cmdSenseDrive' | 'cmdReadWrite'
  | 'cmdRecalibrate' | 'cmdSenseInt' | 'cmdReadID' | 'cmdFormat'
  | 'cmdSeek' | 'cmdVersion' | 'cmdScan';

/** Commands that work on the disc surface, and so wait for it. */
function isTransferMethod(m: CommandMethod): boolean {
  return m === 'cmdReadWrite' || m === 'cmdScan' || m === 'cmdReadTrack'
    || m === 'cmdReadID' || m === 'cmdFormat';
}

/**
 * Where the time went, as realistic timing measured it. Every duration is in
 * host cycles (`clockHz` per second). A transfer command's time splits into
 * waiting for the disc to reach speed (`spinUp`), for the head to settle after
 * a seek (`settle`), for it to load (`headLoad`), for the sector to come round
 * (`rotation`), moving the data (`transfer`), and the two index pulses a
 * missing sector costs (`errorWait`). `seek` is stepping time, which the CPU
 * spends waiting for the seek interrupt. `cpuGap` is the CPU's own time
 * between one result and the next command.
 */
export interface Upd765Profile {
  clockHz: number;
  /** Transfer commands issued (read, write, scan, read track, read ID, format). */
  commands: number;
  sectors: number;
  bytes: number;
  steps: number;
  /** Steps taken faster than the drive is rated for. */
  fastSteps: number;
  seek: number;
  spinUp: number;
  settle: number;
  headLoad: number;
  rotation: number;
  transfer: number;
  errorWait: number;
  /** Sectors the controller reached less than a quarter turn too late, so
   *  that it waited most of a revolution for them. */
  misses: number;
  /** How late each of those was (up to 256 of them). */
  missedBy: number[];
  cpuGap: number;
  gaps: number;
  overruns: number;
  /** Transfers refused because the motor was off. */
  notReady: number;
}

function emptyProfile(): Upd765Profile {
  return {
    clockHz: 0, commands: 0, sectors: 0, bytes: 0, steps: 0, fastSteps: 0,
    seek: 0, spinUp: 0, settle: 0, headLoad: 0, rotation: 0, transfer: 0, errorWait: 0,
    misses: 0, missedBy: [], cpuGap: 0, gaps: 0, overruns: 0, notReady: 0,
  };
}

const COMMANDS: ReadonlyMap<number, CommandSpec> = new Map<number, CommandSpec>([
  [CMD_READ_TRACK,    { name: 'READ_TRACK',    params: 8, method: 'cmdReadTrack' }],
  [CMD_SPECIFY,       { name: 'SPECIFY',       params: 2, method: 'cmdSpecify' }],
  [CMD_SENSE_DRIVE,   { name: 'SENSE_DRIVE',   params: 1, method: 'cmdSenseDrive' }],
  [CMD_WRITE_DATA,    { name: 'WRITE_DATA',    params: 8, method: 'cmdReadWrite' }],
  [CMD_READ_DATA,     { name: 'READ_DATA',     params: 8, method: 'cmdReadWrite' }],
  [CMD_RECALIBRATE,   { name: 'RECALIBRATE',   params: 1, method: 'cmdRecalibrate' }],
  [CMD_SENSE_INT,     { name: 'SENSE_INT',     params: 0, method: 'cmdSenseInt' }],
  [CMD_WRITE_DELETED, { name: 'WRITE_DELETED', params: 8, method: 'cmdReadWrite' }],
  [CMD_READ_ID,       { name: 'READ_ID',       params: 1, method: 'cmdReadID' }],
  [CMD_READ_DELETED,  { name: 'READ_DELETED',  params: 8, method: 'cmdReadWrite' }],
  [CMD_FORMAT_TRACK,  { name: 'FORMAT_TRACK',  params: 5, method: 'cmdFormat' }],
  [CMD_SEEK,          { name: 'SEEK',          params: 2, method: 'cmdSeek' }],
  [CMD_VERSION,       { name: 'VERSION',       params: 0, method: 'cmdVersion' }],
  [CMD_SCAN_EQUAL,    { name: 'SCAN_EQUAL',    params: 8, method: 'cmdScan' }],
  [CMD_SCAN_LOW_EQ,   { name: 'SCAN_LOW_EQ',   params: 8, method: 'cmdScan' }],
  [CMD_SCAN_HIGH_EQ,  { name: 'SCAN_HIGH_EQ',  params: 8, method: 'cmdScan' }],
]);

/** The spec for a raw command byte (its upper three bits are flags, not opcode). */
function commandSpec(cmdByte: number): CommandSpec | undefined {
  return COMMANDS.get(cmdByte & 0x1F);
}

// ── Parameter counts per command (bytes after command byte) ─────────────

function paramCount(cmdByte: number): number {
  return commandSpec(cmdByte)?.params ?? 0;   // unrecognised — execute immediately
}

export class UPD765A implements FloppyController {
  /** The command table's method names resolved to the methods themselves. Named
   *  here, inside the class, because they are private: the table above is the
   *  single list of opcodes, and this is the single list of what they run. */
  private static readonly IMPL: Readonly<Record<CommandMethod, (chip: UPD765A) => void>> = {
    cmdReadTrack: c => c.cmdReadTrack(),
    cmdSpecify: c => c.cmdSpecify(),
    cmdSenseDrive: c => c.cmdSenseDrive(),
    cmdReadWrite: c => c.cmdReadWrite(),
    cmdRecalibrate: c => c.cmdRecalibrate(),
    cmdSenseInt: c => c.cmdSenseInt(),
    cmdReadID: c => c.cmdReadID(),
    cmdFormat: c => c.cmdFormat(),
    cmdSeek: c => c.cmdSeek(),
    cmdVersion: c => c.cmdVersion(),
    cmdScan: c => c.cmdScan(),
  };

  // ── Debug logging ───────────────────────────────────────────────────

  /** Inject a log sink. Defaults to null (silent); set a function (e.g. console.log) to enable. */
  logFn: ((...args: any[]) => void) | null = null;

  private log(...args: any[]): void {
    this.logFn?.('[FDC]', ...args);
  }

  // ── Phase & buffers ─────────────────────────────────────────────────

  private phase = Phase.Idle;
  private cmdBuf: number[] = [];
  private cmdExpected = 0;
  private resBuf: number[] = [];
  private resPos = 0;

  // ── Interrupt latch (consumed by Sense Interrupt Status) ────────────

  /**
   * Seek-end interrupt status waiting per logical unit (0-3): the ST0 and PCN
   * that Sense Interrupt Status will hand back, or null. Each drive seeks
   * independently and keeps its own result until it is collected, so after
   * seeking two drives the CPU issues Sense Interrupt Status twice and gets
   * one drive's result each time.
   */
  private seekInt: ({ st0: number; pcn: number } | null)[] = [null, null, null, null];
  /** Specify's ND bit: the CPU moves the data, so INT marks every byte. */
  private nonDma = false;

  // ── Per-drive state ─────────────────────────────────────────────────

  private pcn = [0, 0]; // Present Cylinder Number (per physical drive)

  /** Motor on/off — set externally via port 0x1FFD bit 3 (+3), &FA7E (CPC).
   *  With realistic timing, prefer {@link setMotor}, which says when. */
  get motorOn(): boolean { return this.motorState; }
  set motorOn(on: boolean) { this.setMotor(on); }

  /** Switch the drive motor, at host cycle `now` when the host knows it. The
   *  disc starts turning from rest: its index hole is at the head the moment
   *  the motor comes on, and it is up to speed after the drive's spin-up. */
  setMotor(on: boolean, now?: number): void {
    if (on === this.motorState) return;
    this.sync(now);
    this.motorState = on;
    if (on) this.motorOnAt = this.t;
  }

  private motorState = false;

  // ── Disk image ─────────────────────────────────────────────────────

  // Per-drive state is indexed by PHYSICAL drive (physUnit); the +3 wires only
  // two drive-select lines, so logical units 2/3 alias to drives 0/1 and the
  // original logical unit survives only in ST0/ST3 result bits.
  private disks: (DskImage | null)[] = [null, null];

  /** Per-drive write-protect flag (software-controlled, like a physical tab) */
  writeProtect = [false, false];

  /**
   * Per-drive "force ready" flag.  When set, Sense Drive Status always
   * reports the drive as ready (ST3 bit 5 = 1) even with no disk inserted.
   * Used to keep the +3 ROM from remapping B: to a swap-A on boot.
   */
  forceReady = [false, false];

  /**
   * Per-drive "a drive is physically wired to this select line".
   *
   * Both are connected by default, which is what the +3 and CPC present (an
   * empty second drive is still a drive, and an empty one that must look ready
   * is what `forceReady` is for). A machine sold with one mechanism — the PCW
   * 8256 and 9512 — clears the second, and then RECALIBRATE and SEEK on it fail
   * with an equipment check (ST0 IC=01, EC set) rather than quietly succeeding,
   * which is what a select line with nothing on it does.
   *
   * It also takes the drive out of Sense Drive Status, which is what PCW CP/M
   * Plus counts for its "n disc drives" banner: a cleared line always reports
   * not-ready, so an 8256 says one drive whatever is going on, while an 8512
   * says two — but only with a disc in B:, since ready here means a disc is
   * loaded (`forceReady` is the opt-out).
   */
  connected = [true, true];

  /**
   * "A drive is ready only while its disc is turning." Off by default: the +3
   * and CPC software this core grew up with never asks after stopping the motor.
   *
   * The PCW sets it. CP/M Plus from 1.12 and LocoScript of the same age find out
   * which disc controller is fitted by stopping the motor and asking about drive
   * 0 until it is no longer ready, and wait for ever if it always is.
   */
  readyNeedsMotor = false;

  /**
   * Per-drive "the head moves in 80-track steps". A disc recorded with 40 tracks
   * then has one under every second position, and is read by stepping twice for
   * each; the position between is still over the same wide track. A disc with 80
   * tracks is read as it stands.
   */
  fineSteps = [false, false];
  /** Per-drive "this disc was recorded with 40 tracks". */
  private wideTracks = [false, false];

  /**
   * Set to the unit number (0/1) when FORMAT_TRACK finishes; cleared by the
   * UI layer after it refreshes disk metadata.  -1 = no pending refresh.
   */
  formattedUnit = -1;

  /** Per-drive Read ID cycling index */
  private idIndex = [0, 0];

  /**
   * Per-drive "flipped side" offset for combined flippy disks (a single DSK
   * holding two independent single-sided 180K sides — a 3" disk you turn over).
   * 0 = Side A (head 0 → image side 0), 1 = Side B (head 0 → image side 1).
   * The +3's drive is single-sided hardware, so it only ever selects head 0;
   * this offset re-points that head at the other stored side, exactly as
   * physically turning the disk over would. Always 0 for ordinary disks.
   */
  flipSide = [0, 0];

  /**
   * Per-drive "the mechanism has one head". Nothing is wired to such a drive's
   * head-select line, so every command reads and writes side 0 of the disc
   * whichever head it names: an ID read for head 1 finds side 0's IDs, and a
   * transfer that asks for H=1 finds no matching sector. Off by default (the
   * +3 and CPC software only ever selects head 0); the PCW 8256/8512 set it
   * for drive A.
   */
  singleSided = [false, false];

  /**
   * Per-drive "written since insert" flag, indexed by physical unit (0/1).
   * Set when a sector write or format mutates the image, cleared on
   * insert/eject and when the modified image is saved. The UI lights the
   * drive's Save button when this is set, so the user knows there are changes
   * worth downloading (we don't persist in-session writes back to the file).
   */
  dirty = [false, false];

  // ── Latched state for UI display (execution completes within one frame) ──

  private latchR = 0;
  private latchHead = 0;
  private latchWriting = false;
  /** Counts down each frame — shows last op briefly after execution ends */
  private latchFrames = 0;

  // ── Execution phase state ──────────────────────────────────────────

  private exBuf: Uint8Array = new Uint8Array(0);
  private exPos = 0;
  private exWriting = false;
  /** True if executing Read Track (read entire track, don't advance sectors) */
  private exReadTrack = false;
  /** Current sector R value being read/written */
  private exR = 0;
  /** End-of-track R value */
  private exEOT = 0;
  private exHitEOT = false;
  /**
   * True only when EOT was reached by genuinely walking off the end of a
   * real sector search (advanceSector's R>EOT branch with MT off/exhausted).
   * finishExecution() uses this to decide whether to apply the datasheet's
   * "C+1, R=1" End-of-Cylinder result rewrite. Deliberately NOT set by the
   * copy-protection exSingleSector short-circuit (Alkatraz/Speedlock-style
   * mismatched-cylinder tracks) — that path stops after one sector without
   * ever searching, and real hardware's C/R result there is unverified;
   * rewriting it risks breaking the verified single-sector protection
   * result contract (see the "single-sector protection mode" test).
   */
  private exNormalEOT = false;
  /** MT=1 read/write ran off EOT on head 1: result is C+1, H^1, R=1. */
  private exMTEOT = false;
  /**
   * MT (Multi-Track) bit from the command. When set, reaching EOT on the
   * starting head continues the same command on the other side of the cylinder
   * instead of terminating — End of Cylinder is only reported after the second
   * head also reaches EOT.
   */
  private exMT = false;
  /**
   * SK (Skip) bit from the command, Read Data/Read Deleted Data only. When
   * set, a sector whose address-mark type doesn't match the command (a
   * Deleted-AM sector under READ_DATA, or a normal-AM sector under
   * READ_DELETED) is skipped entirely — not transferred, not a termination
   * point — and the search continues at R+1. SK=0 (the pre-existing,
   * still-default behaviour) instead reads that sector and terminates
   * after it (see the non-final CM-mismatch comment in advanceSector).
   */
  private exSK = false;
  private exAbnormal = false;
  /** Command parameters preserved for multi-sector and result phase */
  private exUnit = 0;
  private exHead = 0;
  private exC = 0;
  private exH = 0;
  private exN = 0;
  private exCmdN = 0;    // N from the command (may differ from sector ID's N)
  /** DTL from the command: the transfer length when the command's N is 0. */
  private exDTL = 0xFF;
  /** Cylinder the ID search must match (the command's C). */
  private exCmdC = 0;
  /** Head the ID search must match: the command's H, complemented after an MT
   *  switch to side 1 (the controller flips H in its ID register there). */
  private exCmdH = 0;
  /** The exact sector being transferred — the one a write lands in, which may
   *  not be sectorMap's pick on a track with duplicate R values. */
  private exSector: DskSector | null = null;
  private exCmd = 0;     // Masked command (READ_DATA vs READ_DELETED) — for command-relative CM
  /** Reference to current track for write-back */
  private exTrack: DskTrack | null = null;
  /** Status registers from sector (for CRC error reporting) */
  private exST1 = 0;
  private exST2 = 0;
  /**
   * True when the starting sector's C field doesn't match the physical cylinder.
   * These are copy-protection tracks — real hardware can't find sector R+1 after
   * reading R because disk rotation timing prevents it. Limit to one sector/command.
   */
  private exSingleSector = false;
  /**
   * Consecutive MSR reads while in execution phase without a data read.
   * The real uPD765A triggers OVERRUN (ST1 bit 4) when the CPU doesn't read
   * data fast enough. Protection code deliberately breaks the INI loop mid-sector
   * then polls MSR waiting for execution phase to end — overrun makes it end.
   * ~32 consecutive status polls without a data read is a safe threshold.
   */
  private exOverrunPolls = 0;
  private static readonly OVERRUN_THRESHOLD = 32;

  // ── Format-track execution state ────────────────────────────────────

  /** True when executing FORMAT_TRACK (CPU feeds sector IDs, not data) */
  private exFormatting = false;
  /** Sectors per cylinder received in FORMAT_TRACK command */
  private exSC = 0;
  /** Gap 3 length from FORMAT_TRACK command */
  private exGPL = 0;
  /** Filler byte from FORMAT_TRACK command */
  private exFiller = 0;

  /**
   * State of the TC (Terminal Count) input pin.
   *
   * The +3 and CPC leave TC unconnected and let transfers run to EOT, but the
   * Amstrad PCW drives it from its gate array (port &F8 commands 5 and 6) and
   * its BIOS relies on it to stop a transfer exactly where it wants.
   */
  private tc = false;

  /**
   * The pending result was an End-of-Cylinder termination and nothing else —
   * see the second half of `setTerminalCount`.
   */
  private resEotOnly = false;

  /** A clean transfer ended because the disc has no sector with the next number. */
  private exNoNext = false;

  // ── Realistic timing ────────────────────────────────────────────────
  //
  // Off by default. With `timing = 'instant'` every command finishes the
  // moment its last parameter byte is written, which is what this core has
  // always done and what every machine here was verified against; none of the
  // code below runs.
  //
  // With `timing = 'real'` the controller keeps time in host CPU cycles. Time
  // moves on only when the host passes `now` to a port access (`readStatus`,
  // `readData`, `writeData`, `setMotor`): nothing is ticked, and everything that
  // would have happened in between is worked out on the next access. The
  // command logic itself is unchanged — the same sectors are found, the same
  // status bits reported — and the timing layer decides only *when* each
  // execution byte and result becomes visible: steps at Specify's step rate,
  // the head settling and loading, the disc turning to the sector, 32 µs per
  // byte, and two index pulses for a sector that is not there. A byte the CPU
  // fails to take in time is a real overrun.

  /** 'instant' (default) or 'real'. Switching resets the controller's clock. */
  get timing(): 'instant' | 'real' { return this.timed ? 'real' : 'instant'; }
  set timing(mode: 'instant' | 'real') {
    const timed = mode === 'real';
    if (timed === this.timed) return;
    // Anything still in flight finishes now, so no command straddles the switch.
    for (let u = 0; u < 4; u++) {
      const due = this.seekDue[u];
      if (due) { this.seekInt[u] = { st0: due.st0, pcn: due.pcn }; this.seekDue[u] = null; }
    }
    this.timed = timed;
    this.t = 0;
    this.lastNow = NaN;
    this.motorOnAt = -1e9;     // a motor already running is up to speed
    this.headReadyAt = [0, 0];
    this.headLoadedUntil = -1;
    this.resultAt = 0;
    this.segAt = [];
    this.segOff = [];
  }
  private timed = false;

  /** The rate the host's `now` counts at, in Hz (the CPU clock). */
  clockHz = 4_000_000;

  /** The controller's own clock in MHz. Specify's units are defined at 8 MHz
   *  and scale with it: the +3, CPC and PCW all run theirs at 4 MHz, which
   *  doubles every Specify time. */
  fdcMHz = 4;

  /** The mechanism on each physical drive. */
  mechanics: DriveMechanics[] = [CF2_40, CF2_40];

  /** Controller time, in host cycles. Only ever moves forward. */
  private t = 0;
  /** The host's `now` at the last access; NaN until the first. */
  private lastNow = NaN;
  /** When the motor last came on. */
  private motorOnAt = -1e9;

  // Specify's timing fields as last programmed. The chip's registers are not
  // defined at power-on; every firmware here programs them while booting, and
  // until then these are the +3 ROM's values (12 ms step, 480 ms unload, 4 ms
  // load at 4 MHz).
  private srt = 0x0A;
  private hut = 0x0F;
  private hlt = 0x01;

  /** Per physical drive: when the head is settled after its last seek. */
  private headReadyAt = [0, 0];
  /** When the loaded head unloads (HUT after the last transfer); -1 = unloaded. */
  private headLoadedUntil = -1;
  /** When the pending result phase opens to the CPU. */
  private resultAt = 0;
  /** Seeks still stepping, per logical unit: when they end and what they report. */
  private seekDue: ({ at: number; st0: number; pcn: number } | null)[] = [null, null, null, null];
  /** End of the field the execution phase is on, and where the next search starts. */
  private exEndAt = 0;
  /** Host cycles per byte on the track in hand. */
  private exByteCycles = 0;
  /** The execution buffer's timeline: byte `segOff[i]` passes the head at
   *  `segAt[i]`, and the bytes after it follow one per `exByteCycles`. */
  private segAt: number[] = [];
  private segOff: number[] = [];
  /** What the data register last held. */
  private dataLatch = 0xFF;
  /** When the CPU last finished reading a result, for the profiler's CPU gap. */
  private lastDoneAt = -1;
  /** finishExecution calls, so `exec` can tell who set the result time. */
  private finishes = 0;

  /** Bytes of the IDAM's preceding sync field the data separator needs to lock
   *  on to: a search that starts later than this misses the ID. */
  private static readonly ID_LEAD = 4;

  /** The most tracks a 40-track drive fits on a disc: a few past 40 is common. */
  private static readonly MAX_WIDE_TRACKS = 43;

  private prof: Upd765Profile = emptyProfile();

  /** What realistic timing has measured since the last reset. Cycle counts are
   *  host cycles; `clockHz` converts them. */
  get profile(): Upd765Profile {
    return { ...this.prof, clockHz: this.clockHz, missedBy: this.prof.missedBy.slice() };
  }

  resetProfile(): void { this.prof = emptyProfile(); }

  /** True while a command is running or a seek is stepping (realistic timing). */
  get busy(): boolean {
    if (this.phase === Phase.Execution) return true;
    if (this.phase === Phase.Result && this.t < this.resultAt) return true;
    const d = this.seekDue;
    return d[0] !== null || d[1] !== null || d[2] !== null || d[3] !== null;
  }

  private ms(ms: number): number { return ms * this.clockHz / 1000; }
  private get unitScale(): number { return 8 / this.fdcMHz; }
  /** Specify's step rate, in milliseconds per step. */
  private get stepMs(): number { return (16 - this.srt) * this.unitScale; }
  private get headUnloadMs(): number { return (this.hut || 16) * 16 * this.unitScale; }
  private get headLoadMs(): number { return (this.hlt || 128) * 2 * this.unitScale; }
  private revCycles(phys: number): number { return this.clockHz * 60 / this.mechanics[phys].rpm; }

  /** Bring controller time up to the host's `now`, and let anything that was
   *  due by then happen: seeks ending, a byte left too long overrunning. */
  private sync(now: number | undefined): void {
    if (!this.timed) return;
    if (now !== undefined) {
      const d = now - this.lastNow;
      // A host clock that went backwards (reset, snapshot) is re-anchored.
      if (d > 0) this.t += d;
      this.lastNow = now;
    }
    const due = this.seekDue;
    for (let u = 0; u < 4; u++) {
      const s = due[u];
      if (s && this.t >= s.at) { this.seekInt[u] = { st0: s.st0, pcn: s.pcn }; due[u] = null; }
    }
    if (this.phase === Phase.Execution && !this.exFormatting && this.segAt.length > 0
        && this.exPos < this.exBuf.length) {
      const deadline = this.byteAt(this.exPos) + this.exByteCycles;
      if (this.t >= deadline) {
        this.log(`  ✗ Overrun at byte ${this.exPos}`);
        this.prof.overruns++;
        this.exST1 |= 0x10;
        if (isScanCmd(this.exCmd)) this.exST2 &= ~(ST2_SH | ST2_SN);
        this.exEndAt = deadline;
        this.finishExecution();
      }
    }
  }

  /** When execution byte `k` is ready: read from the disc (a byte after it
   *  starts passing the head), or wanted for writing (as it starts). */
  private byteAt(k: number): number {
    let i = this.segOff.length - 1;
    while (i > 0 && this.segOff[i] > k) i--;
    const at = this.segAt[i] + (k - this.segOff[i]) * this.exByteCycles;
    return this.exWriting ? at : at + this.exByteCycles;
  }

  private byteReady(): boolean {
    return this.segAt.length === 0 || this.t >= this.byteAt(this.exPos);
  }

  /** The first time at or after `from` that track position `at` (cycles past
   *  the index) is under the head. */
  private nextPass(from: number, at: number, rev: number): number {
    let rel = (from - this.motorOnAt) % rev;
    if (rel < 0) rel += rev;
    let dt = at - rel;
    if (dt < 0) dt += rev;
    return from + dt;
  }

  /** The second index pulse after `from`: when a search that finds nothing gives up. */
  private secondIndex(from: number, phys: number): number {
    const rev = this.revCycles(phys);
    return this.nextPass(from, 0, rev) + rev;
  }

  private sideOf(phys: number, head: number): number {
    return (this.singleSided[phys] ? 0 : head) + this.flipSide[phys];
  }

  private layoutFor(phys: number, head: number, track: DskTrack): TrackLayout {
    return trackLayout(this.disks[phys], track, this.pcn[phys], this.sideOf(phys, head));
  }

  /**
   * When a transfer command on `phys` can start looking at the disc: the disc
   * up to speed, the head settled from its last seek, and the head loaded
   * (HLT, unless it is still loaded from the last command). Charges each wait
   * to the profiler.
   */
  private searchStart(phys: number): number {
    const p = this.prof;
    const s = this.t;
    const a = Math.max(s, this.motorOnAt + this.ms(this.mechanics[phys].spinUpMs));
    p.spinUp += a - s;
    const b = Math.max(a, this.headReadyAt[phys]);
    p.settle += b - a;
    const c = this.t < this.headLoadedUntil ? b : Math.max(b, s + this.ms(this.headLoadMs));
    p.headLoad += c - b;
    this.headLoadedUntil = Infinity;
    return c;
  }

  /** Line the sector just found up with the disc: its ID comes round, its data
   *  follows, and the search for the next sector starts where it ends. */
  private armSector(sector: DskSector): void {
    if (!this.timed) return;
    const track = this.exTrack;
    const phys = this.physUnit(this.exUnit);
    const idx = track ? track.sectors.indexOf(sector) : -1;
    if (!track || idx < 0) return;
    const layout = this.layoutFor(phys, this.exHead, track);
    const slot = layout.slots[idx];
    const rev = this.revCycles(phys);
    const B = rev / layout.bytes;
    this.exByteCycles = B;
    const from = this.exEndAt;
    const lead = slot.idam - UPD765A.ID_LEAD;
    const arrive = this.nextPass(from, lead * B, rev);
    const wait = arrive - from;
    const p = this.prof;
    p.rotation += wait;
    // Late by less than a quarter turn: the CPU only just missed it.
    if (wait > rev * 0.75) {
      p.misses++;
      if (p.missedBy.length < 256) p.missedBy.push(rev - wait);
    }
    const dataAt = arrive + (slot.data - lead) * B;
    this.segAt = [dataAt];
    this.segOff = [0];
    this.exEndAt = dataAt + (this.exBuf.length + 2) * B;
    p.transfer += this.exEndAt - arrive;
    p.sectors++;
    p.bytes += this.exBuf.length;
  }

  /** Before a command runs: refuse a transfer with the motor off, and work out
   *  when the controller can start on the disc. False = handled here. */
  private timedPreExec(method: CommandMethod): boolean {
    if (!isTransferMethod(method)) return true;
    const unit = this.cmdBuf[1] & 0x03;
    const head = (this.cmdBuf[1] >> 2) & 1;
    const phys = this.physUnit(unit);
    this.prof.commands++;
    if (!this.motorState && this.disks[phys] && this.connected[phys]) {
      // No motor, no index pulses: the drive is not ready.
      this.log(`  ✗ Unit=${unit} motor off — not ready`);
      this.prof.notReady++;
      const chrn = this.cmdBuf.length >= 6 ? this.cmdBuf.slice(2, 6) : [0, head, 0, 0];
      this.result([ST0_ABNORMAL | ST0_NOT_READY | (head << 2) | unit, 0, 0, ...chrn]);
      return false;
    }
    this.exEndAt = this.searchStart(phys);
    this.segAt = [];
    this.segOff = [];
    return true;
  }

  /** After a command runs: put its effects on the clock. */
  private timedPostExec(method: CommandMethod, pcnBefore: number[], finishes: number): void {
    const unit = this.cmdBuf[1] & 0x03;
    const head = (this.cmdBuf[1] >> 2) & 1;
    const phys = this.physUnit(unit);
    if (method === 'cmdSeek' || method === 'cmdRecalibrate') {
      this.timeSeek(method, unit, phys, pcnBefore[phys]);
      return;
    }
    if (!isTransferMethod(method)) return;
    const t0 = this.exEndAt;
    const rev = this.revCycles(phys);

    if (this.phase === Phase.Result && this.finishes === finishes) {
      // Over before it reached the execution phase.
      if (method === 'cmdReadID' && (this.resBuf[0] & ST0_ABNORMAL) === 0) {
        this.timeReadId(phys, head, t0, rev);
      } else if (this.resBuf[0] & ST0_NOT_READY) {
        this.resultAt = this.t;
      } else if (this.resBuf[1] & 0x02) {
        this.resultAt = t0;                              // write protected
      } else {
        this.resultAt = this.secondIndex(t0, phys);      // MA / ND: two index pulses
        this.prof.errorWait += this.resultAt - t0;
      }
      this.headLoadedUntil = this.resultAt + this.ms(this.headUnloadMs);
      return;
    }
    if (this.phase !== Phase.Execution) return;

    if (method === 'cmdReadTrack' && this.exTrack) {
      // From the index hole, every sector's data field in turn.
      const track = this.exTrack;
      const layout = this.layoutFor(phys, this.exHead, track);
      const B = rev / layout.bytes;
      this.exByteCycles = B;
      const indexAt = this.nextPass(t0, 0, rev);
      this.prof.rotation += indexAt - t0;
      const count = Math.max(1, Math.min(this.exEOT, track.sectors.length));
      let off = 0;
      this.segAt = [];
      this.segOff = [];
      for (let i = 0; i < count; i++) {
        this.segAt.push(indexAt + layout.slots[i].data * B);
        this.segOff.push(off);
        off += 128 << (track.sectors[i].n & 7);
      }
      const last = this.segAt.length - 1;
      this.exEndAt = this.segAt[last] + (off - this.segOff[last] + 2) * B;
      this.prof.transfer += this.exEndAt - indexAt;
      this.prof.sectors += count;
      this.prof.bytes += off;
    } else if (method === 'cmdFormat') {
      // From the index hole, one revolution; the CPU hands over each sector's
      // ID as the controller reaches it.
      const n = this.cmdBuf[2], sc = this.cmdBuf[3], gpl = this.cmdBuf[4];
      const bytes = (this.cmdBuf[0] & 0x40) ? MFM_TRACK_BYTES : MFM_TRACK_BYTES / 2;
      const B = rev / bytes;
      this.exByteCycles = B;
      const indexAt = this.nextPass(t0, 0, rev);
      this.prof.rotation += indexAt - t0;
      const span = sectorSpan(n, gpl);
      this.segAt = [];
      this.segOff = [];
      for (let i = 0; i < sc; i++) {
        this.segAt.push(indexAt + (TRACK_PREAMBLE + i * span) * B);
        this.segOff.push(i * 4);
      }
      this.exEndAt = indexAt + rev;
      this.prof.transfer += rev;
    }
    // Read/write/scan lined their first sector up as they found it (armSector).
  }

  /** Read ID: the controller reports the first ID field that comes round. */
  private timeReadId(phys: number, head: number, t0: number, rev: number): void {
    const track = this.getTrack(this.cmdBuf[1] & 0x03, head);
    if (!track || track.sectors.length === 0) { this.resultAt = t0; return; }
    const layout = this.layoutFor(phys, head, track);
    const B = rev / layout.bytes;
    let best = -1;
    let bestAt = Infinity;
    for (let i = 0; i < layout.slots.length; i++) {
      const at = this.nextPass(t0, (layout.slots[i].idam - UPD765A.ID_LEAD) * B, rev);
      if (at < bestAt) { bestAt = at; best = i; }
    }
    const s = track.sectors[best];
    this.resBuf[3] = s.c; this.resBuf[4] = s.h; this.resBuf[5] = s.r; this.resBuf[6] = s.n;
    this.idIndex[phys] = best + 1;
    const slot = layout.slots[best];
    this.resultAt = bestAt + (slot.idEnd - (slot.idam - UPD765A.ID_LEAD)) * B;
    this.prof.rotation += bestAt - t0;
    this.log(`  → Read ID by angle: sector ${best} R=${s.r}`);
  }

  /** Seek / recalibrate: the head steps at the step rate, and the seek-end
   *  interrupt is held back until it gets there. */
  private timeSeek(method: CommandMethod, unit: number, phys: number, before: number): void {
    const si = this.seekInt[unit];
    if (!si) return;
    let steps = Math.abs(this.pcn[phys] - before);
    if (method === 'cmdRecalibrate') {
      if (!this.connected[phys]) {
        steps = 77;                                     // no track 0 signal ever comes
      } else if (before > 77) {
        // The uPD765A gives up after 77 step pulses: an 80-track drive parked
        // past cylinder 77 needs a second recalibrate.
        steps = 77;
        this.pcn[phys] = before - 77;
        si.st0 |= ST0_ABNORMAL | ST0_EQUIP_CHECK;
        si.pcn = this.pcn[phys];
      }
    }
    const stepCycles = this.ms(this.stepMs);
    const at = this.t + steps * stepCycles;
    const p = this.prof;
    p.steps += steps;
    p.seek += steps * stepCycles;
    if (steps > 0 && this.stepMs < this.mechanics[phys].minStepMs) {
      p.fastSteps += steps;
      this.log(`  ⚠ Step rate ${this.stepMs} ms is faster than the drive's ${this.mechanics[phys].minStepMs} ms`);
    }
    if (steps > 0) this.headReadyAt[phys] = at + this.ms(this.mechanics[phys].settleMs);
    this.seekInt[unit] = null;
    this.seekDue[unit] = { at, st0: si.st0, pcn: si.pcn };
    this.sync(undefined);                                // a zero-step seek is done now
  }

  /** MSR with realistic timing (see readStatus for the bits). */
  private readStatusTimed(): number {
    const d = this.seekDue;
    const seeking = (d[0] ? 1 : 0) | (d[1] ? 2 : 0) | (d[2] ? 4 : 0) | (d[3] ? 8 : 0);
    switch (this.phase) {
      case Phase.Idle:    return 0x80 | seeking;
      case Phase.Command: return 0x90 | seeking;
      case Phase.Execution:
        return (this.byteReady() ? 0x80 : 0) | (this.exWriting ? 0 : 0x40) | 0x30 | seeking;
      case Phase.Result:
        return (this.t < this.resultAt ? 0x10 : 0xD0) | seeking;
    }
  }

  // ── Public API ─────────────────────────────────────────────────────

  /**
   * Drive the TC pin.
   *
   * A rising edge during the execution phase ends the transfer there and moves
   * the controller to the result phase, as running off EOT would. A partly
   * filled write sector is still committed: the real device writes the rest of
   * the sector out regardless, and the untransferred tail of the buffer is zero
   * here.
   *
   * **The last sector of a track.** A machine that drives TC asserts it just
   * *after* reading the final data byte — the PCW's BIOS does exactly that,
   * one sector at a time. This core decides at buffer exhaustion whether the
   * transfer ran past EOT, which is a moment too early: it has already latched
   * the End-of-Cylinder result (ST0 IC=01, ST1 EN) by the time TC arrives, and
   * the PCW reads that as a disc error on every ninth sector. On real hardware
   * EN is set only when the controller actually *attempts* the sector beyond
   * the last one, which a TC in that window prevents.
   *
   * So a rising TC in the result phase, before the CPU has taken a single
   * result byte, rewrites an End-of-Cylinder-only result into the normal
   * termination hardware would have produced, and reports the CHRN of the
   * sector last transferred (with R incremented, per the datasheet) rather than
   * the "continue on the next cylinder" rollover. Results with any other flag
   * set — CRC, control mark, overrun, not-ready — are left exactly as they are:
   * TC does not make a failed read succeed.
   *
   * **A gap in the sector numbers.** The same goes for a transfer that found no
   * sector with the next number: the real controller looks for it until the
   * index hole has passed twice, some 400 ms, so a TC straight after the last
   * byte arrives first and the command ends normally. The PCW's Distractions
   * numbers its sectors 1, 2, 4, 8, 16… and reads them one at a time.
   *
   * Machines that never drive TC (the +3, the CPC) cannot reach this path at
   * all, so their End-of-Cylinder behaviour, which several copy protections
   * depend on, is untouched.
   */
  setTerminalCount(on: boolean): void {
    const rising = on && !this.tc;
    this.tc = on;
    if (!rising) return;

    if (this.phase === Phase.Execution) {
      this.exEndAt = this.t;
      if (this.exFormatting) {
        this.finishFormat();
      } else if (isScanCmd(this.exCmd)) {
        // The byte in hand has been compared already; the sector was not
        // finished, so there is no scan verdict to report.
        this.exST2 &= ~(ST2_SH | ST2_SN);
        this.finishExecution();
      } else {
        if (this.exWriting && this.exPos > 0) this.writeBackSector();
        this.finishExecution();
      }
      return;
    }

    if (this.phase === Phase.Result && this.resPos === 0 && this.resEotOnly) {
      const noNext = (this.resBuf[1] & ST1_NO_DATA) !== 0;
      if (noNext) this.resultAt = Math.min(this.resultAt, this.t);   // the search stops here
      this.resBuf[0] &= ~ST0_ABNORMAL;
      this.resBuf[1] &= ~(0x80 | ST1_NO_DATA);   // EN (End of Cylinder), ND
      this.resBuf[2] = 0;        // the wrong-cylinder bits that go with ND
      this.resBuf[3] = this.exC;
      this.resBuf[4] = this.exH;
      this.resBuf[5] = noNext ? (this.exR + 1) & 0xFF : this.exR;
      this.resEotOnly = false;
      this.log('  ← TC before result read: rewritten as normal '
        + `termination, C=${this.exC} R=${this.resBuf[5]}`);
    }
  }

  /**
   * The controller's INT output.
   *
   * High while a seek/recalibrate result is waiting to be collected by Sense
   * Interrupt Status, or while result bytes are pending. Machines that route
   * the FDC to the CPU's /INT or /NMI (the PCW does both, selectably) sample
   * this; the +3 and CPC poll the main status register instead and never read
   * it.
   *
   * In non-DMA mode (Specify's ND bit) it is also high through the execution
   * phase, where the controller asks for each byte of the transfer on INT
   * instead of on DRQ. The PCW's BIOS drives its sector transfers from exactly
   * that: it routes the FDC to /NMI, and the NMI handler is what reads the
   * sector. With INT quiet until the result phase there is no NMI, the handler
   * never runs, and the transfer never happens.
   *
   * Held down for `intResponseTicks` after a command is accepted — see there.
   */
  get interruptLine(): boolean {
    if (this.intCountdown > 0) return false;
    if (this.timed) {
      if (this.phase === Phase.Execution) return this.nonDma && this.byteReady();
      if (this.phase === Phase.Result && this.t < this.resultAt) {
        const si = this.seekInt;
        return si[0] !== null || si[1] !== null || si[2] !== null || si[3] !== null;
      }
    }
    if (this.phase === Phase.Execution) return this.nonDma;
    const si = this.seekInt;
    return si[0] !== null || si[1] !== null || si[2] !== null || si[3] !== null
      || this.phase === Phase.Result;
  }

  /**
   * How long the controller takes to answer a command with INT, in whatever
   * tick the host charges through `tickIntResponse` (0 = instantly, which is
   * what every polling machine wants).
   *
   * Commands complete in zero emulated time here: the result bytes are ready
   * the instant the last parameter byte is written. A machine that polls the
   * main status register cannot tell, but one that waits on INT can, and the
   * PCW's BIOS does. It arms its wait *after* writing the last parameter byte:
   *
   *     LD (HL),0        ; clear the semaphore the disc process will wait on
   *     CALL sendbyte    ; last parameter — the real FDC now starts working
   *     CALL wait        ; DI, then block on the semaphore
   *
   * An INT arriving in the ~26us between those two calls is serviced by the
   * 300Hz interrupt handler, which finds the semaphore still clear, reads the
   * result bytes into its "nobody asked for this" scratch buffer and signals
   * nothing. The disc process then blocks for good, and CP/M Plus stops dead
   * after its banner with no A> prompt. On real hardware the window is safe
   * because no uPD765A command — least of all Read ID, which waits for an
   * address mark to come round — can possibly have finished 26us later.
   *
   * Only the INT line is held back. The result bytes stay readable immediately,
   * so the polling machines behave exactly as they did.
   */
  intResponseTicks = 0;

  /** Host ticks still to elapse before INT may rise. */
  private intCountdown = 0;

  /** Charge one host tick against the command-response time. The PCW calls this
   *  once per scan line, which is also how often it samples the line. */
  tickIntResponse(): void {
    if (this.intCountdown > 0) this.intCountdown--;
  }

  /** Expose disk image for BIOS trap handler (drive A: only for compatibility). */
  get diskImage(): DskImage | null { return this.disks[0]; }

  /** Get disk image for a specific drive unit. */
  getDiskImage(unit: number): DskImage | null {
    return this.disks[this.physUnit(unit)];
  }

  /** Set the Present Cylinder Number for a drive (used by BIOS trap seek). */
  setTrack(unit: number, cyl: number): void { this.pcn[this.physUnit(unit)] = cyl; }

  /** Latch sector access info for UI display (used by BIOS trap read/write). */
  latchAccess(r: number, head: number, writing: boolean): void {
    this.latchR = r;
    this.latchHead = head;
    this.latchWriting = writing;
    this.latchFrames = 25;
  }

  insertDisk(image: DskImage, unit: number = 0): void {
    const phys = this.physUnit(unit);
    this.disks[phys] = image;
    // By the tracks that hold something: an image can have room for 80 and 40 in it.
    this.wideTracks[phys] = !image.tracks.slice(UPD765A.MAX_WIDE_TRACKS)
      .some(sides => sides.some(side => (side?.sectors.length ?? 0) > 0));
    this.idIndex[phys] = 0;
    this.flipSide[phys] = 0;        // a freshly inserted disk always starts Side A
    this.dirty[phys] = false;       // a freshly inserted image has no unsaved writes
    this.log(`🎮 Disk inserted in unit ${unit}: ${image.numTracks} tracks, ${image.numSides} sides, ${image.format} format`);
    if (image.protection && image.protection !== 'None') {
      this.log(`   🔒 Copy protection detected: ${image.protection}`);
    }
    if (image.diskFormat) {
      this.log(`   📀 Disk format: ${image.diskFormat}`);
    }
  }

  ejectDisk(unit: number = 0): void {
    this.log(`📤 Disk ejected from unit ${unit}`);
    const phys = this.physUnit(unit);
    this.disks[phys] = null;
    this.flipSide[phys] = 0;
    this.dirty[phys] = false;
  }

  /** True if the disk in `unit` has been written to since it was inserted/saved. */
  isDirty(unit: number): boolean { return this.dirty[this.physUnit(unit)]; }

  /** Clear the dirty flag — called once the modified image has been saved. */
  clearDirty(unit: number): void { this.dirty[this.physUnit(unit)] = false; }

  // ── State getters (for UI) ──────────────────────────────────────────

  get currentUnit(): number { return this.exUnit; }

  /** The unit last addressed, under the name every host reads (see
   *  {@link FloppyController.currentDrive}). */
  get currentDrive(): number { return this.exUnit; }

  get currentTrack(): number { return this.pcn[this.physUnit(this.exUnit)]; }

  getUnitTrack(unit: number): number { return this.pcn[this.physUnit(unit)]; }

  /**
   * Resolve logical drive unit to physical drive index.
   * On the +3 only 2 drive-select lines are wired: units 2/3 alias to 0/1.
   * This matches FUSE's specplus3.c: drive[2]=drive[0], drive[3]=drive[1].
   */
  private physUnit(unit: number): number { return unit & 1; }

  get currentSector(): number {
    if (this.phase === Phase.Execution) return this.exR;
    return this.latchFrames > 0 ? this.latchR : 0;
  }

  get currentHead(): number {
    if (this.phase === Phase.Execution) return this.exHead;
    return this.latchFrames > 0 ? this.latchHead : 0;
  }

  get isExecuting(): boolean {
    return this.phase === Phase.Execution || this.latchFrames > 0;
  }

  get isWriting(): boolean {
    if (this.phase === Phase.Execution) return this.exWriting;
    return this.latchFrames > 0 ? this.latchWriting : false;
  }

  /** Bytes of a sector are going to or from the CPU at this moment. */
  get transferring(): boolean { return this.phase === Phase.Execution; }

  /** Call once per frame to decay the latched display state. */
  tickFrame(): void {
    if (this.latchFrames > 0) this.latchFrames--;
  }

  // ── Main Status Register (port 0x2FFD read) ────────────────────────

  /**
   * MSR bits:
   *   7  RQM   — 1 = data register ready for CPU access
   *   6  DIO   — 0 = CPU→FDC (write), 1 = FDC→CPU (read)
   *   5  EXM   — 1 = execution phase in progress
   *   4  CB    — 1 = command in progress
   *  3-0 D0–D3 — individual drive seek-in-progress flags
   */
  readStatus(now?: number): number {
    if (this.timed) {
      this.sync(now);
      return this.readStatusTimed();
    }
    switch (this.phase) {
      case Phase.Idle:      return 0x80; // RQM
      case Phase.Command:   return 0x90; // RQM + CB
      case Phase.Execution: {
        // Overrun detection: real uPD765A terminates execution phase (ST1.OR)
        // when the CPU stops reading data and only polls status instead.
        // Protection code intentionally breaks its INI loop mid-sector, then
        // polls MSR waiting for execution phase to end — overrun ends it.
        if (++this.exOverrunPolls >= UPD765A.OVERRUN_THRESHOLD) {
          this.exOverrunPolls = 0;
          this.exST1 |= 0x10; // ST1 bit 4 = OR (Over Run)
          // A SCAN cut short mid-sector has no verdict to report.
          if (!this.exFormatting && isScanCmd(this.exCmd)) this.exST2 &= ~(ST2_SH | ST2_SN);
          this.finishExecution();
          return 0xD0; // now in result phase
        }
        // RQM + EXM + CB, DIO depends on read vs write
        return this.exWriting ? 0xB0 : 0xF0; // write: RQM+EXM+CB, read: RQM+DIO+EXM+CB
      }
      case Phase.Result:    return 0xD0; // RQM + DIO + CB
    }
  }

  // ── Data Register (port 0x3FFD) ────────────────────────────────────

  /** Read data register — returns next result byte or execution data. */
  readData(now?: number): number {
    if (this.timed) {
      this.sync(now);
      if (this.phase === Phase.Execution && !this.exWriting) {
        // Read before RQM: the register still holds the last byte.
        if (!this.byteReady()) return this.dataLatch;
        return (this.dataLatch = this.readExecution());
      }
      if (this.phase === Phase.Result && this.t < this.resultAt) return this.dataLatch;
      if (this.phase === Phase.Result && this.resPos === this.resBuf.length - 1) this.lastDoneAt = this.t;
    }
    if (this.phase === Phase.Execution && !this.exWriting) {
      this.exOverrunPolls = 0; // CPU is still reading — reset overrun counter
      return this.readExecution();
    }
    if (this.phase !== Phase.Result) return 0xFF;
    const val = this.resBuf[this.resPos++];
    if (this.resPos >= this.resBuf.length) this.phase = Phase.Idle;
    return val;
  }

  /** Write data register — feeds command/parameter bytes or execution data. */
  writeData(val: number, now?: number): void {
    if (this.timed) {
      this.sync(now);
      if (this.phase === Phase.Idle && this.lastDoneAt >= 0) {
        // The CPU's own time between commands; a pause of a second or more is
        // the machine idle, not the driver working.
        const gap = this.t - this.lastDoneAt;
        if (gap < this.clockHz) { this.prof.cpuGap += gap; this.prof.gaps++; }
        this.lastDoneAt = -1;
      }
    }
    if (this.phase === Phase.Execution && this.exWriting) {
      this.exOverrunPolls = 0; // CPU is still writing — reset overrun counter
      this.writeExecution(val);
      return;
    }
    if (this.phase === Phase.Result || this.phase === Phase.Execution) return;

    if (this.phase === Phase.Idle) {
      this.cmdBuf = [val];
      this.cmdExpected = paramCount(val);
      if (this.cmdExpected === 0) {
        this.exec();
      } else {
        this.phase = Phase.Command;
      }
    } else {
      this.cmdBuf.push(val);
      if (this.cmdBuf.length > this.cmdExpected) this.exec();
    }
  }

  // ── Execution phase data transfer ─────────────────────────────────

  private readExecution(): number {
    if (this.exPos >= this.exBuf.length) return 0xFF;
    const val = this.exBuf[this.exPos++];
    if (this.exPos >= this.exBuf.length) {
      if (this.exReadTrack) {
        // Read Track: entire track buffer exhausted, finish
        this.finishExecution();
      } else {
        // Read Data: current sector exhausted, try next sector
        if (!this.advanceSector()) {
          this.finishExecution();
        }
      }
    }
    return val;
  }

  private writeExecution(val: number): void {
    if (!this.exFormatting && isScanCmd(this.exCmd)) {
      this.scanByte(val);
      return;
    }
    if (this.exPos >= this.exBuf.length) return;
    this.exBuf[this.exPos++] = val;
    if (this.exPos >= this.exBuf.length) {
      if (this.exFormatting) {
        this.finishFormat();
      } else {
        // Write buffer back to disk image
        this.writeBackSector();
        if (!this.advanceSector()) {
          this.finishExecution();
        }
      }
    }
  }

  /**
   * Try to advance to the next sector (R+1). Returns false if at EOT or
   * if the next sector can't be found. Sets exHitEOT so finishExecution()
   * can report the correct ST0/ST1 flags.
   */
  private advanceSector(): boolean {
    // Copy-protection tracks: sector.c ≠ physical cylinder. Real hardware can't
    // find the next sector due to rotation timing — stop after one sector.
    if (this.exSingleSector) {
      this.exHitEOT = true;
      return false;
    }

    // The sector just read may itself terminate a multi-sector read BEFORE EOT —
    // the real uPD765A stops AT that sector and does not read on to R+1. Only
    // applies to reads (writes stream through; mirrors finishExecution's CRC
    // rule) and only before EOT (the last sector falls through to the
    // End-of-Cylinder path below, which is the pre-existing behaviour).
    //   • Data CRC error (ST1.DE / ST2.DD) → abnormal termination (ST0 IC=01).
    //   • Control Mark — DDAM mark mismatched the command (ST2.CM, SK=0) →
    //     normal termination with CM reported, NO End-of-Cylinder.
    // exST1/exST2 here are this sector's command-relative flags (set by
    // cmdReadWrite for the first sector, by sectorReadFlags below for the rest —
    // so a matching-DDAM multi-sector read clears CM uniformly: the Speedlock
    // probe READ_DELETED over all-DDAM sectors reports ST2=0x00, as on hardware).
    //
    // NOTE: a *non-final* control mark is reported here as a NORMAL termination.
    // This is a deliberate choice. One behavioural reference (FUSE) flags it
    // abnormal when EOT > R; we don't mirror its implementation, and here we
    // diverge knowingly — no documented +3 protection exercises a non-final mark
    // mismatch in a multi-sector read (every protection mark-mismatch check is
    // single-sector and terminates via the EOT path below, and every
    // multi-sector read is over *matching* marks). Absent a hardware-verified
    // case, keep the simpler normal termination rather than chase an edge flag.
    if (!this.exWriting && this.exR < this.exEOT) {
      if ((this.exST1 & 0x20) || (this.exST2 & 0x20)) {
        this.exAbnormal = true;
        return false;
      }
      if (this.exST2 & 0x40) {
        return false;
      }
    }

    this.exR++;
    if (this.exR > this.exEOT) {
      // MT (Multi-Track): on reaching EOT on the starting head, continue the
      // same command on the other side of the cylinder, restarting the sector
      // count at the command's first R. Only head 0→1 is valid (there is no
      // head 2); a single-sided disk has no side-1 track, so getTrack() returns
      // null and we fall through to the normal End-of-Cylinder termination.
      if (this.exMT && this.exHead === 0) {
        const side1 = this.getTrack(this.exUnit, 1);
        // Real uPD765A restarts the sector count at sector 1 on the new side,
        // not the command's original starting R — the two only coincide by
        // accident on disks that happen to start numbering at 1. SK applies
        // here too: skip forward past any mark-mismatched sector 1.
        const side1H = this.exCmdH ^ 1;
        const found1 = side1 ? this.findSectorForCommand(side1, 1, this.exEOT, this.exCmd, this.exCmdC, side1H) : null;
        if (side1 && found1) {
          this.exHead = 1;
          this.exCmdH = side1H;
          this.exTrack = side1;
          this.exR = found1.r;
          const s = found1.sector;
          this.exSector = s;
          this.exBuf = this.exWriting
            ? new Uint8Array(this.cmdXferSize())
            : this.readBufferFor(s);
          this.exPos = 0;
          this.exC = s.c;
          this.exH = s.h;
          this.exN = s.n;
          const f = this.sectorReadFlags(s, this.exCmd, this.exCmdN);
          this.exST1 = f.st1;
          this.exST2 = f.st2;
          if (f.abnormal) this.exAbnormal = true;
          this.armSector(s);
          return true;
        }
      }
      this.exR--;
      this.exHitEOT = true;
      // Datasheet End-of-Cylinder result rewrite (C+1, R=1) applies here —
      // this is a genuine search exhaustion, not the copy-protection
      // exSingleSector short-circuit. For MT=0 it is C+1, R=1 (exNormalEOT).
      // For MT=1 the datasheet's result table gives C+1, H complemented, R=1
      // once the second head (HD=1) runs off EOT — the side switch above has
      // already happened by then. MT=1 falling through on head 0 (no side-1
      // track to continue onto) keeps the sector's own CHRN: that case never
      // occurs on real two-sided hardware and its result isn't verified.
      if (!this.exMT) this.exNormalEOT = true;
      else if (this.exHead === 1) this.exMTEOT = true;
      return false;
    }

    const track = this.exTrack;
    if (!track) return false;

    // SK (Skip): search forward from here for a mark-matching sector rather
    // than accepting whatever's at exR outright (see findSectorForCommand).
    const found = this.findSectorForCommand(track, this.exR, this.exEOT, this.exCmd, this.exCmdC, this.exCmdH);
    if (!found) {
      this.exNoNext = this.exST1 === 0 && this.exST2 === 0 && !this.exAbnormal;
      this.exR--;
      this.exST1 |= 0x04;
      this.exST2 |= this.wrongCylinderBits(track, this.exCmdC);
      this.exAbnormal = true;
      return false;
    }
    this.exR = found.r;

    const sector = found.sector;
    this.exSector = sector;
    if (this.exWriting) {
      this.exBuf = new Uint8Array(this.cmdXferSize());
      this.exPos = 0;
    } else {
      this.exBuf = this.readBufferFor(sector);
      this.exPos = 0;
    }

    // Update CHRN and status registers from the new sector's ID field, applying
    // the same command-relative flag rules as the first sector.
    this.exC = sector.c;
    this.exH = sector.h;
    this.exN = sector.n;
    const flags = this.sectorReadFlags(sector, this.exCmd, this.exCmdN);
    this.exST1 = flags.st1;
    this.exST2 = flags.st2;
    if (flags.abnormal) this.exAbnormal = true;
    this.armSector(sector);

    return true;
  }

  /**
   * Bytes a write command transfers per sector: 128 << N, except that N=0
   * makes DTL the data length (uPD765A datasheet: "When N is defined as 00,
   * DTL defines the data length"). A DTL of 0 or above 128 means the whole
   * 128-byte sector.
   */
  private cmdXferSize(): number {
    if (this.exCmdN !== 0) return sectorXferSize(this.exCmdN);
    const dtl = this.exDTL;
    return dtl === 0 || dtl > 128 ? 128 : dtl;
  }

  /** Read buffer for a sector, cut to DTL bytes when the command's N is 0. */
  private readBufferFor(sector: DskSector): Uint8Array {
    const buf = this.prepareReadBuffer(sector);
    if (this.exCmdN !== 0) return buf;
    const len = this.cmdXferSize();
    return buf.length > len ? buf.subarray(0, len) : buf;
  }

  /**
   * Prepare sector data for reading.
   *
   * Rule: return exactly (128 << physN) bytes, where physN is the sector's own
   * N field (the physical data field size on disk).
   * - cmdN is used only to detect undersized sectors (sector.n < cmdN); it
   *   does NOT expand the transfer to cmdN bytes.  On real hardware the FDC
   *   CRC-terminates after the physical sector bytes and the execution phase
   *   ends there — no extra bytes are pushed into the DMA buffer.
   * - Short sector (data.length < sectorXferSize(sector.n)): fill tail with random data.
   * - Weak/CRC-error flag (st2 & 0x20): randomise all returned data.
   */
  private prepareReadBuffer(sector: DskSector): Uint8Array {
    // Physical transfer size is always determined by the sector's own N field.
    // Undersized sectors (sector.n < cmdN) only affect status reporting in
    // cmdReadWrite — the number of bytes transferred here is always physSize.
    const physSize = sectorXferSize(sector.n);

    // Simon Owen v5 multi-copy weak sector: the DSK parser populated
    // `copies` with K real reads of the same sector. Pick one at random
    // so successive reads expose the actual weak-bit variations.
    if (sector.copies && sector.copies.length > 1) {
      const pick = sector.copies[Math.floor(Math.random() * sector.copies.length)];
      // Each copy is exactly physSize bytes by construction in the
      // parser, but defend against externally-mutated DskSectors.
      if (pick.length >= physSize) return pick.subarray(0, physSize);
      const buf = new Uint8Array(physSize);
      buf.set(pick);
      for (let i = pick.length; i < physSize; i++) buf[i] = Math.floor(Math.random() * 256);
      return buf;
    }

    // Short sector: fewer bytes stored than the N field claims.
    // Deliver real bytes then pad the remainder with random data.
    if (sector.data.length < physSize) {
      const buf = new Uint8Array(physSize);
      buf.set(sector.data);
      for (let i = sector.data.length; i < physSize; i++) buf[i] = Math.floor(Math.random() * 256);
      return buf;
    }

    // Data-CRC-error flag (ST2 bit 5 = DD). A *weak* sector (Speedlock) carries
    // DD alone and must read differently each pass → randomise it so the
    // loader's double-read-and-compare sees variation.
    //
    // DD together with CM (ST2 bit 6, deleted-data address mark) is NOT weak:
    // it is a deliberately bad-CRC sector whose data is *stable and meaningful*.
    // Hexagon (unsigned) reads such a sector and uses its bytes as a decryption
    // key — randomising it corrupts the key and the loader decrypts to garbage
    // and reboots. Return the real bytes; the CRC error is still reported via
    // ST1/ST2 (and forces abnormal termination in finishExecution).
    if ((sector.st2 & 0x20) && !(sector.st2 & 0x40)) {
      return this.randomizeSector(sector.data.subarray(0, physSize));
    }

    // Normal sector — return exactly physSize bytes
    return sector.data.subarray(0, physSize);
  }

  /** Create a copy of sector data with ~10% random byte variations. */
  private randomizeSector(data: Uint8Array): Uint8Array {
    const buf = new Uint8Array(data.length);
    buf.set(data);
    const numToRandomize = Math.max(1, Math.floor(buf.length * 0.1));
    for (let i = 0; i < numToRandomize; i++) {
      const pos = Math.floor(Math.random() * buf.length);
      buf[pos] = Math.floor(Math.random() * 256);
    }
    return buf;
  }

  /** Write the execution buffer back into the current sector's data. */
  private writeBackSector(): void {
    const sector = this.exSector;
    if (!sector) return;
    // Replace the sector's data array entirely.  The write buffer is sized by
    // the command's N parameter, which may differ from the sector ID's N (e.g.
    // protection sectors).  Using .set() would throw RangeError when exBuf is
    // larger, or leave stale tail bytes when smaller.  Replacing the array
    // ensures read-back via prepareReadBuffer() sees exactly what was written.
    // N=0 with DTL < 128 transfers only DTL bytes; the controller fills the
    // rest of the 128-byte data field with zeros.
    const written = this.exCmdN === 0 && this.exBuf.length < 128
      ? (() => { const b = new Uint8Array(128); b.set(this.exBuf); return b; })()
      : new Uint8Array(this.exBuf);
    sector.data = written;
    // Writing destroys the v5 weak-bit state: subsequent reads must
    // return the freshly-written data, not random older copies.
    sector.copies = undefined;
    // A write lays down a fresh data address mark and data field with a good
    // CRC, so the sector's stored data-field state changes with it: the mark
    // becomes whatever the command writes (FB for WRITE DATA, F8 for WRITE
    // DELETED DATA), and any old data CRC error (ST2 DD with ST1 DE) or
    // missing data mark (ST2 MD with ST1 MA) is gone. An ID-field CRC error
    // (ST1 DE without ST2 DD) belongs to the ID, which a write doesn't touch.
    const dataFieldBad = (sector.st2 & 0x21) !== 0;
    let st2 = sector.st2 & ~(0x40 | 0x20 | 0x01);
    if (this.exCmd === CMD_WRITE_DELETED) st2 |= 0x40;
    sector.st2 = st2;
    if (dataFieldBad) sector.st1 &= ~(0x20 | 0x01);
    this.dirty[this.physUnit(this.exUnit)] = true;
  }

  /** End execution phase with result. Sets EN + abnormal termination if EOT was reached. */
  private finishExecution(): void {
    // Every execution-phase termination (normal, overrun, abnormal) passes
    // through here — the format flag must not outlive the command, or the
    // next WRITE_DATA completion would be misrouted into finishFormat().
    this.exFormatting = false;
    let st0 = (this.exHead << 2) | this.exUnit;
    let st1 = this.exST1;
    if (this.exHitEOT) {
      // Real uPD765A signals abnormal termination + End of Cylinder when
      // the sector counter passes EOT. The data was read/written fine —
      // this just means "no more sectors". Many protection schemes
      // (Alkatraz, Speedlock) check for exactly ST0=0x40 / ST1=0x80.
      st0 |= ST0_ABNORMAL;
      st1 |= 0x80;  // EN (End of Cylinder)
    }
    if (this.exAbnormal) {
      st0 |= ST0_ABNORMAL;
    }
    // A CRC error in the ID or data field (ST1.DE, with ST2.DD when it is the
    // data field) ends the command abnormally: the interrupt code in the top
    // two bits of ST0 reads 01, so bit 6 is set.
    // Without it the loader sees ST0=0x00 (clean read) on a sector that is
    // *supposed* to error, and the protection check fails. Hexagon (unsigned)
    // reads its N6 CRC-flagged sector and requires this; writes never set it.
    if (!this.exWriting && ((st1 & 0x20) || (this.exST2 & 0x20))) {
      st0 |= ST0_ABNORMAL;
    }
    // Overrun (ST1.OR, bit 4) is an abnormal termination (IC=01) on the real
    // uPD765A — the CPU failed to service the data register in time.
    if (st1 & 0x10) {
      st0 |= ST0_ABNORMAL;
    }
    // Datasheet End-of-Cylinder result rewrite: on a normal (MT=0) run off
    // the end of a real track search, the result reports C+1/R=1 rather than
    // the last sector transferred — the standard "reissue with the returned
    // CHRN to continue onto the next cylinder" convention. Deliberately NOT
    // applied to the exSingleSector copy-protection short-circuit (see
    // exNormalEOT) — that path's result CHRN is a verified protection
    // contract and must keep reporting the sector actually read.
    const rollover = this.exNormalEOT || this.exMTEOT;
    const resultC = rollover ? (this.exC + 1) & 0xFF : this.exC;
    const resultH = this.exMTEOT ? this.exH ^ 1 : this.exH;
    const resultR = rollover ? 1 : this.exR;

    // Return actual ST1 and ST2 from the sector (preserves CRC errors!)
    // Speedlock checks for intentional CRC errors - must not "fix" them!
    this.log(`  ← Result: ST0=0x${st0.toString(16).padStart(2, '0')} ST1=0x${st1.toString(16).padStart(2, '0')} ST2=0x${this.exST2.toString(16).padStart(2, '0')} C=${resultC} H=${resultH} R=${resultR} N=${this.exN}`);
    if ((st1 & ~0x80) || this.exST2) {
      this.log(`  ⚠ CRC/Error flags present in result!`);
    }
    this.result([st0, st1, this.exST2, resultC, resultH, resultR, this.exN]);

    // Arm the TC rewrite (see setTerminalCount): this result is an
    // End-of-Cylinder termination and nothing else went wrong, so a TC that
    // arrives before the CPU has read a result byte means the transfer was
    // stopped rather than run off the end.
    this.resEotOnly = this.exNoNext || (this.exHitEOT && !this.exAbnormal
      && (st1 & ~0x80) === 0 && this.exST2 === 0);
    this.exNoNext = false;

    this.finishes++;
    if (this.timed) {
      // The result opens when the controller is done with the disc: the end of
      // the last field, or two index pulses after a sector that never came.
      let end = this.exEndAt;
      if ((st1 & ST1_NO_DATA) && !(st1 & 0x10)) {
        const wait = this.secondIndex(end, this.physUnit(this.exUnit));
        this.prof.errorWait += wait - end;
        end = wait;
      }
      this.resultAt = Math.max(this.t, end);
      this.headLoadedUntil = this.resultAt + this.ms(this.headUnloadMs);
      this.segAt = [];
      this.segOff = [];
    }
  }

  // ── Command dispatch ───────────────────────────────────────────────

  private exec(): void {
    const cmd = this.cmdBuf[0] & 0x1F;
    const spec = commandSpec(this.cmdBuf[0]);
    // The controller has only just been told what to do; nothing it raises can
    // be seen on INT until it has had time to do it (see intResponseTicks).
    this.intCountdown = this.intResponseTicks;
    this.log(`CMD: ${spec?.name ?? 'UNKNOWN'} (0x${cmd.toString(16).padStart(2, '0').toUpperCase()})`,
             `params=[${this.cmdBuf.slice(1).map(b => '0x' + b.toString(16).padStart(2, '0')).join(', ')}]`);

    if (!spec) { this.cmdInvalid(); return; }
    if (!this.timed) { UPD765A.IMPL[spec.method](this); return; }
    if (!this.timedPreExec(spec.method)) return;
    const pcnBefore = this.pcn.slice();
    const finishes = this.finishes;
    UPD765A.IMPL[spec.method](this);
    this.timedPostExec(spec.method, pcnBefore, finishes);
  }

  // ── Command implementations ────────────────────────────────────────

  /** Specify — set mechanical timing. No result phase. */
  private cmdSpecify(): void {
    // Step rate, head load and head unload times are mechanical timing, which
    // we don't model — but ND, the bottom bit of the second byte, is not
    // timing. It says no DMA controller is fitted and the CPU will fetch each
    // byte itself, which changes what the INT pin does during the execution
    // phase. See `interruptLine`.
    this.nonDma = (this.cmdBuf[2] & 0x01) !== 0;
    // The timing fields only matter with realistic timing, but are kept either
    // way so switching it on mid-session picks up what the firmware set.
    this.srt = this.cmdBuf[1] >> 4;
    this.hut = this.cmdBuf[1] & 0x0F;
    this.hlt = this.cmdBuf[2] >> 1;
    this.phase = Phase.Idle;
  }

  /** Sense Drive Status — report ST3. */
  private cmdSenseDrive(): void {
    const unit = this.cmdBuf[1] & 0x03;
    const head = (this.cmdBuf[1] >> 2) & 1;
    // ST3: track 0 if pcn==0, two-side=1
    const phys = this.physUnit(unit);
    // bit 3 = two-side. An absent drive reports neither that nor ready.
    let st3 = unit | (head << 2) | (this.connected[phys] ? 0x08 : 0);
    if (this.pcn[phys] === 0) st3 |= 0x10; // Track 0
    if (this.connected[phys] && (this.disks[phys] || this.forceReady[phys])
      && (!this.readyNeedsMotor || this.motorState)) {
      st3 |= 0x20; // bit 5 = ready
    }
    if (this.writeProtect[phys]) st3 |= 0x40; // bit 6 = write protected
    this.result([st3]);
  }

  /** Sense Interrupt Status — return latched interrupt info. */
  private cmdSenseInt(): void {
    const unit = this.seekInt.findIndex(p => p !== null);
    if (unit >= 0) {
      const { st0, pcn } = this.seekInt[unit]!;
      this.seekInt[unit] = null;
      this.result([st0, pcn]);
    } else {
      this.result([ST0_INVALID]);
    }
  }

  /** Recalibrate — seek to track 0. Generates interrupt. */
  private cmdRecalibrate(): void {
    const unit = this.cmdBuf[1] & 0x03;
    // No drive on this select line: the head never reports track 0, so the
    // command ends with an equipment check. This is how software counts drives.
    if (!this.connected[this.physUnit(unit)]) {
      this.log(`  → Unit=${unit} recalibrate: no drive connected`);
      this.seekInt[unit] = {
        st0: ST0_SEEK_END | ST0_ABNORMAL | ST0_EQUIP_CHECK | unit,
        pcn: this.pcn[this.physUnit(unit)],
      };
      this.phase = Phase.Idle;
      return;
    }
    this.log(`  → Unit=${unit} recalibrating to track 0`);
    this.pcn[this.physUnit(unit)] = 0;
    // HD (ST0 bit 2) is intentionally 0 here — the seek-complete ST0 reports
    // head 0 regardless of the command's HDS bit (matches +3 hardware; SEEK and
    // RECALIBRATE both behave this way). The HDS is not latched into the seek
    // interrupt status.
    this.seekInt[unit] = { st0: ST0_SEEK_END | unit, pcn: 0 };
    this.phase = Phase.Idle;
  }

  /** Seek — move to specified cylinder. Generates interrupt. */
  private cmdSeek(): void {
    const unit = this.cmdBuf[1] & 0x03;
    const ncn = this.cmdBuf[2];
    if (!this.connected[this.physUnit(unit)]) {
      this.log(`  → Unit=${unit} seek: no drive connected`);
      this.seekInt[unit] = {
        st0: ST0_SEEK_END | ST0_ABNORMAL | ST0_EQUIP_CHECK | unit,
        pcn: this.pcn[this.physUnit(unit)],
      };
      this.phase = Phase.Idle;
      return;
    }
    this.log(`  → Unit=${unit} seeking to cylinder ${ncn}`);
    this.pcn[this.physUnit(unit)] = ncn;
    // HD (ST0 bit 2) stays 0 even when the command's HDS bit selects side 1 —
    // the seek-complete ST0 reports head 0 regardless (matches +3 hardware; see
    // cmdRecalibrate). Software polls SE + unit after a seek, never HD.
    this.seekInt[unit] = { st0: ST0_SEEK_END | unit, pcn: ncn };
    this.phase = Phase.Idle;
  }

  /** Which of the disc's tracks the head is over (see {@link fineSteps}). */
  private trackUnderHead(phys: number): number {
    return this.fineSteps[phys] && this.wideTracks[phys] ? this.pcn[phys] >> 1 : this.pcn[phys];
  }

  /** Look up the track at the current head position. */
  private getTrack(unit: number, head: number): DskTrack | null {
    const phys = this.physUnit(unit);
    const disk = this.disks[phys];
    if (!disk) return null;
    const cyl = this.trackUnderHead(phys);
    if (cyl >= disk.numTracks) return null;
    const side = (this.singleSided[phys] ? 0 : head) + this.flipSide[phys];
    if (side >= disk.numSides) return null;
    return disk.tracks[cyl][side];
  }

  /**
   * Result for a command that finds no ID field to work with.
   *
   * With no disk in the drive (or no drive on the select line) the drive is
   * not ready: IC=01 + NR, and ST1/ST2 stay clear because the controller never
   * got as far as reading. A ready drive whose track is unformatted — missing
   * from the image, beyond its end, or carrying no sectors — is a different
   * failure: the controller spins through two index pulses without ever seeing
   * an ID address mark and ends with IC=01 and ST1 MA (Missing Address Mark).
   */
  private noTrackResult(unit: number, head: number, c: number, h: number, r: number, n: number): number[] {
    const phys = this.physUnit(unit);
    if (!this.disks[phys] || !this.connected[phys]) {
      return [ST0_ABNORMAL | ST0_NOT_READY | (head << 2) | unit, 0x00, 0x00, c, h, r, n];
    }
    return [ST0_ABNORMAL | (head << 2) | unit, ST1_MISSING_AM, 0x00, c, h, r, n];
  }

  /**
   * Compute the ST1/ST2 a sector contributes to a read result, and whether it
   * is an abnormal (unreadable) termination. Shared by cmdReadWrite (the first
   * sector) and advanceSector (every subsequent sector) so a multi-sector read
   * handles all its sectors' error/mark flags identically — otherwise only the
   * first sector got the careful treatment and the rest were taken raw.
   *
   * CRC ERROR SUPPORT (critical for Speedlock): sectors with intentional CRC
   * errors must return their proper error status — never "fixed" to 0.
   *
   * EXCEPTION — undersized protection sectors (sector.n < command N): written
   * with DDAM on the original disk; standard DSK copiers capture CRC status
   * unreliably and may store spurious DE/DD bits, so clear them to match a
   * genuine DDAM read-without-error. (Doesn't affect Speedlock/Alkatraz, where
   * sector.n == cmdN.)
   *
   * SUB-EXCEPTION — undersized *bad-CRC weak* sector (NOT DDAM): undersized +
   * genuine data-CRC error + normal address mark = a deliberately unreadable
   * protection sector (e.g. Ocean's good/bad pairing). A real uPD765A cannot
   * complete the oversized read: it reports No Data / abnormal termination. Keep
   * the sector's own error bits rather than stripping them.
   *
   * Control Mark (CM, ST2 bit 6) is reported *relative to the command*: set when
   * the sector's address-mark type mismatches what the command expects
   * (READ_DATA over a DDAM sector, or READ_DELETED over a normal-AM sector).
   */
  private sectorReadFlags(sector: DskSector, cmd: number, cmdN: number): { st1: number; st2: number; abnormal: boolean } {
    // EN (ST1 bit 7, End of Cylinder) is a controller-generated termination
    // flag — finishExecution() raises it dynamically when a read passes EOT. It
    // is never an intrinsic property of a recorded sector, but some dumpers
    // capture it into the SIB anyway (e.g. the first/last sector of a flippy
    // disk's second side). Mask it off so a stored EN can't masquerade as a
    // read error and make +3DOS reject an otherwise valid disk.
    const storedSt1 = sector.st1 & ~0x80;
    const undersized = sector.n < cmdN;
    const unreadableWeak = undersized
      && ((storedSt1 & 0x20) || (sector.st2 & 0x20))
      && !(sector.st2 & 0x40);
    if (unreadableWeak) {
      return { st1: storedSt1 | 0x04, st2: sector.st2, abnormal: true }; // ND — read fails
    }
    let st1 = undersized ? 0 : storedSt1;
    let st2 = undersized ? 0 : sector.st2;
    if (cmd === CMD_WRITE_DATA || cmd === CMD_WRITE_DELETED) {
      // Control Mark is a read-side flag: it reports a data address mark that
      // didn't match what a read expected. A write lays the mark down rather
      // than reading it, so the old mark is never compared and CM stays clear.
      st2 &= ~0x40;
    } else if (!undersized) {
      const sectorHasDDAM = !!(sector.st2 & 0x40);
      const cmdExpectsDDAM = cmd === CMD_READ_DELETED;
      if (sectorHasDDAM === cmdExpectsDDAM) st2 &= ~0x40; // mark matches — clear CM
      else st2 |= 0x40;                                    // mismatch — set CM
    }
    return { st1, st2, abnormal: false };
  }

  /** True if the sector's address-mark type doesn't match what a Read
   *  Data/Read Deleted Data command expects (used by the SK skip search). */
  private markMismatches(sector: DskSector, cmd: number): boolean {
    const sectorHasDDAM = !!(sector.st2 & 0x40);
    const cmdExpectsDDAM = cmd === CMD_READ_DELETED;
    return sectorHasDDAM !== cmdExpectsDDAM;
  }

  /**
   * The first ID field in physical order whose C, H and R all match what the
   * controller is looking for. The uPD765A compares the whole ID register, not
   * just R: a sector with the right R but another cylinder or head number is
   * passed over, and on a track carrying duplicate R values the one whose ID
   * matches is the one found.
   *
   * N is deliberately not compared. The undersized-sector handling in
   * sectorReadFlags (DSK dumps of protection sectors whose ID N is smaller
   * than the command N) depends on those sectors still being found.
   */
  private findId(track: DskTrack, c: number, h: number, r: number): DskSector | null {
    for (const s of track.sectors) {
      if (s.r === r && s.c === c && s.h === h) return s;
    }
    return null;
  }

  /**
   * ST2 bits for a No Data termination: WC when an ID field on the track holds
   * a cylinder other than the one searched for, BC when that cylinder is 0xFF.
   */
  private wrongCylinderBits(track: DskTrack, c: number): number {
    let bits = 0;
    for (const s of track.sectors) {
      if (s.c !== c) bits |= s.c === 0xFF ? 0x02 : 0x10;
    }
    return bits;
  }

  /**
   * Find the sector to read starting at R, honouring SK (Skip). With SK=0
   * (default), the sector at R is returned regardless of mark match — a
   * mismatch there is reported and terminates the command elsewhere (see
   * advanceSector's non-final CM comment). With SK=1, a mismatched sector is
   * skipped over (not returned, not a termination point) and the search
   * continues at R+1 up to EOT. Returns null if no usable sector is found.
   */
  private findSectorForCommand(track: DskTrack, startR: number, eot: number, cmd: number, c: number, h: number)
      : { r: number; sector: DskSector } | null {
    let r = startR;
    for (;;) {
      const sector = this.findId(track, c, h, r);
      if (!sector) return null;
      if (!this.exSK || !this.markMismatches(sector, cmd)) return { r, sector };
      if (r >= eot) return null;
      r++;
    }
  }

  /**
   * Read Data / Write Data / Read Deleted / Write Deleted / Scan.
   * No disk → abnormal termination + not ready.
   * With disk → enter execution phase for data transfer.
   */
  private cmdReadWrite(): void {
    const cmd = this.cmdBuf[0] & 0x1F;
    const mt = (this.cmdBuf[0] & 0x80) !== 0; // Multi-Track (bit 7, unmasked)
    const sk = (this.cmdBuf[0] & 0x20) !== 0; // Skip (bit 5) — Read Data/Read Deleted only
    const unit = this.cmdBuf[1] & 0x03;
    const head = (this.cmdBuf[1] >> 2) & 1;
    const c = this.cmdBuf[2], h = this.cmdBuf[3];
    const r = this.cmdBuf[4], n = this.cmdBuf[5];
    const eot = this.cmdBuf[6];
    const isWrite = cmd === CMD_WRITE_DATA || cmd === CMD_WRITE_DELETED;
    this.exSK = sk && !isWrite;

    this.log(`  → Unit=${unit} Head=${head} C=${c} H=${h} R=${r} N=${n} (${sectorXferSize(n)} bytes) EOT=${eot}`);

    const track = this.getTrack(unit, head);

    if (!track || track.sectors.length === 0) {
      this.log(`  ✗ No disk or track not found (C=${c}, H=${h})`);
      this.result(this.noTrackResult(unit, head, c, h, r, n));
      return;
    }

    // Find starting sector by R value — skipping mark-mismatched sectors
    // first if SK is set (see findSectorForCommand).
    const found = this.findSectorForCommand(track, r, eot, cmd, c, h);
    if (!found) {
      // Sector not found — No Data, plus WC/BC if the track's IDs carry
      // another cylinder number.
      this.log(`  ✗ Sector C=${c} H=${h} R=${r} not found on track`);
      const st0 = ST0_ABNORMAL | (head << 2) | unit;
      this.result([st0, 0x04, this.wrongCylinderBits(track, c), c, h, r, n]); // ST1=ND (bit 2)
      return;
    }
    const { r: foundR, sector } = found;

    this.log(`  ✓ Found sector: actual size=${sector.data.length} bytes, ST1=0x${sector.st1.toString(16).padStart(2, '0')} ST2=0x${sector.st2.toString(16).padStart(2, '0')}`);

    // Write-protected disk — reject with ST1 NW (Not Writeable)
    if (isWrite && this.writeProtect[this.physUnit(unit)]) {
      this.log(`  ✗ Write rejected — drive ${unit} is write-protected`);
      const st0 = ST0_ABNORMAL | (head << 2) | unit;
      this.result([st0, 0x02, 0x00, c, h, r, n]); // ST1=NW (bit 1)
      return;
    }

    // Save execution state — C, H, N come from the sector's own ID field,
    // not the command parameters. The real uPD765A reports the last sector's
    // actual CHRN in its result bytes, which may differ from the command's
    // CHRN (e.g. copy-protection sectors with mismatched cylinder fields).
    this.exUnit = unit;
    this.exHead = head;
    this.exC = sector.c;
    this.exH = sector.h;
    this.exN = sector.n;  // From sector ID (may differ from command N)
    this.exR = foundR;
    this.exSector = sector;
    this.exCmdC = c;
    this.exCmdH = h;
    this.exEOT = eot;
    this.exHitEOT = false;
    this.exNormalEOT = false;
    this.exMTEOT = false;
    this.exMT = mt;
    this.exAbnormal = false;
    this.exTrack = track;
    this.exWriting = isWrite;
    this.exReadTrack = false; // Reading individual sectors, not raw track
    this.exOverrunPolls = 0;

    // Latch for UI display (execution completes within one frame)
    this.latchR = foundR;
    this.latchHead = head;
    this.latchWriting = isWrite;
    this.latchFrames = 25; // ~0.5s at 50fps

    this.exCmdN = n;  // Command N — controls transfer size (may differ from sector ID N)
    this.exDTL = this.cmdBuf[8];
    this.exCmd = cmd; // for command-relative CM in advanceSector

    if (isWrite) {
      this.exBuf = new Uint8Array(this.cmdXferSize());
      this.exPos = 0;
    } else {
      this.exBuf = this.readBufferFor(sector);
      this.exPos = 0;
    }

    // Capture this sector's error/mark flags for the result. The undersized /
    // unreadable-weak / command-relative-CM rules (and their Speedlock/Ocean/
    // Alkatraz rationale) live on sectorReadFlags(), shared with advanceSector
    // so every sector of a multi-sector read is handled identically.
    const flags = this.sectorReadFlags(sector, cmd, n);
    this.exST1 = flags.st1;
    this.exST2 = flags.st2;
    if (flags.abnormal) this.exAbnormal = true;

    // COPY-PROTECTION SINGLE-SECTOR MODE:
    // If the sector's C field doesn't match the physical cylinder, this is a
    // copy-protection track. On real hardware, disk rotation timing prevents the
    // FDC from finding sector R+1 after reading R on such tracks — the head is
    // positioned at the wrong cylinder. We simulate this by stopping after one
    // sector, matching the single-sector-per-command behaviour real hardware gives.
    const physCyl = this.trackUnderHead(this.physUnit(unit));
    this.exSingleSector = (sector.c !== physCyl);

    this.phase = Phase.Execution;
    this.armSector(sector);
  }

  /**
   * Read Track — return entire raw track data including gaps and IDs.
   * Critical for Speedlock protection which checks gap sizes and timing.
   */
  private cmdReadTrack(): void {
    const unit = this.cmdBuf[1] & 0x03;
    const head = (this.cmdBuf[1] >> 2) & 1;
    const c = this.cmdBuf[2], h = this.cmdBuf[3];
    const r = this.cmdBuf[4], n = this.cmdBuf[5];
    const eot = this.cmdBuf[6];

    this.log(`  → Unit=${unit} Head=${head} C=${c} H=${h} R=${r} N=${n} EOT=${eot} — Read Track`);

    const track = this.getTrack(unit, head);

    if (!track || track.sectors.length === 0) {
      this.log(`  ✗ No disk or empty track`);
      this.result(this.noTrackResult(unit, head, c, h, r, n));
      return;
    }

    // READ TRACK (Read Diagnostic) transfers the sectors' DATA FIELDS to the
    // host, in physical order starting from the index hole — NOT the
    // gap/sync/ID/CRC bytes. It reads up to EOT sectors (the sector counter,
    // capped to the track) and the result reports the last sector's actual
    // CHRN. Loaders that read offset-sector tracks this way (Alkatraz tracks
    // 7–31, sectors R177+) rely on getting real sector data and the true R in
    // the result; returning the raw track (gap filler first) feeds them 0x4E
    // where they expect data and they fail with a disk error.
    const count = Math.max(1, Math.min(eot, track.sectors.length));
    const sectors = track.sectors.slice(0, count);
    let totalLen = 0;
    for (const s of sectors) totalLen += sectorXferSize(s.n);
    const buf = new Uint8Array(totalLen);
    let dst = 0;
    for (const s of sectors) {
      const sz = sectorXferSize(s.n);
      buf.set(s.data.subarray(0, sz), dst); // short sectors leave a zero tail
      dst += sz;
    }
    const last = sectors[sectors.length - 1];
    this.log(`  ✓ Read Track: ${sectors.length} sector(s), ${totalLen} data bytes (R${sectors[0].r}..R${last.r})`);

    // Save execution state — result reports the last sector's real ID field
    this.exUnit = unit;
    this.exHead = head;
    this.exC = last.c;
    this.exH = last.h;
    this.exN = last.n;
    this.exR = last.r;
    this.exEOT = eot;
    this.exHitEOT = false;
    this.exNormalEOT = false;
    this.exMTEOT = false;
    this.exAbnormal = false;
    this.exTrack = track;
    this.exWriting = false;
    this.exReadTrack = true; // Flag: reading a whole track, don't advance per-sector
    this.exST1 = 0;
    this.exST2 = 0;

    // Latch for UI display
    this.latchR = last.r;
    this.latchHead = head;
    this.latchWriting = false;
    this.latchFrames = 25;

    this.exBuf = buf;
    this.exPos = 0;
    this.phase = Phase.Execution;
  }

  /** Read ID — return CHRN of current sector under the head. */
  private cmdReadID(): void {
    const unit = this.cmdBuf[1] & 0x03;
    const head = (this.cmdBuf[1] >> 2) & 1;

    const track = this.getTrack(unit, head);

    if (!track || track.sectors.length === 0) {
      this.log(`  ✗ No disk or empty track for Read ID`);
      this.result(this.noTrackResult(unit, head, 0, 0, 0, 0));
      return;
    }

    // Cycle through sectors on repeated calls (ROM uses this to discover layout)
    const physU = this.physUnit(unit);
    const idx = this.idIndex[physU] % track.sectors.length;
    this.idIndex[physU] = idx + 1;
    const sector = track.sectors[idx];

    this.log(`  → Unit=${unit} Head=${head} returning sector ID: C=${sector.c} H=${sector.h} R=${sector.r} N=${sector.n}`);
    const st0 = (head << 2) | unit; // normal termination
    this.result([st0, 0x00, 0x00, sector.c, sector.h, sector.r, sector.n]);
  }

  /**
   * Format Track.
   * cmdBuf: [cmd, HDS, N, SC, GPL, D]
   *   N   = sector size code (128 << N bytes per sector)
   *   SC  = sectors per cylinder
   *   GPL = gap 3 length
   *   D   = filler byte
   *
   * Execution phase: CPU writes SC×4 bytes (C, H, R, N per sector).
   * On completion the track in the disk image is rebuilt from those IDs,
   * each sector filled with D, then normal termination is returned.
   */
  private cmdFormat(): void {
    const unit = this.cmdBuf[1] & 0x03;
    const head = (this.cmdBuf[1] >> 2) & 1;
    const n   = this.cmdBuf[2];
    const sc  = this.cmdBuf[3];
    const gpl = this.cmdBuf[4];
    const d   = this.cmdBuf[5];

    const physU = this.physUnit(unit);
    if (!this.disks[physU]) {
      this.log(`  ✗ No disk in unit ${unit}`);
      const st0 = ST0_ABNORMAL | ST0_NOT_READY | (head << 2) | unit;
      this.result([st0, 0x00, 0x00, 0, head, 0, n]);
      return;
    }
    if (this.writeProtect[physU]) {
      this.log(`  ✗ Drive ${unit} write-protected`);
      const st0 = ST0_ABNORMAL | (head << 2) | unit;
      this.result([st0, 0x02, 0x00, 0, head, 0, n]); // ST1 bit 1 = NW
      return;
    }

    this.log(`  → Unit=${unit} Head=${head} N=${n} SC=${sc} GPL=${gpl} Fill=0x${d.toString(16).padStart(2, '0')}`);

    this.exUnit      = unit;
    this.exHead      = head;
    this.exN         = n;
    this.exSC        = sc;
    this.exGPL       = gpl;
    this.exFiller    = d;
    this.exFormatting = true;
    this.exCmd       = CMD_FORMAT_TRACK;
    this.exWriting   = true;
    this.exHitEOT    = false;
    this.exNormalEOT = false;
    this.exMTEOT = false;
    this.exST1       = 0;
    this.exST2       = 0;
    // Receive SC×4 bytes from CPU: one (C, H, R, N) tuple per sector
    this.exBuf = new Uint8Array(sc * 4);
    this.exPos = 0;

    this.latchWriting = true;
    this.latchFrames  = 25;

    this.phase = Phase.Execution;
  }

  /** Rebuild the current track from received sector IDs, then finish. */
  private finishFormat(): void {
    const physU = this.physUnit(this.exUnit);
    const disk = this.disks[physU];
    if (!disk) { this.finishExecution(); return; }

    // An 80-track head formatting a 40-track disc leaves it with 80: each old
    // track still lies under two positions until those are written over.
    if (this.fineSteps[physU] && this.wideTracks[physU]) {
      disk.tracks = disk.tracks.slice(0, UPD765A.MAX_WIDE_TRACKS).flatMap(sides => [[...sides], [...sides]]);
      disk.numTracks = disk.tracks.length;
      this.wideTracks[physU] = false;
    }

    const cyl    = this.pcn[physU];
    const head   = this.exHead;
    const sc     = this.exSC;
    const filler = this.exFiller;
    const gpl    = this.exGPL;
    const buf    = this.exBuf;

    // Build sector list from the CPU-supplied (C, H, R, N) tuples
    const sectors: DskSector[] = [];
    const sectorMap = new Map<number, number>();
    let lastR = 0;
    for (let i = 0; i < sc; i++) {
      const c = buf[i * 4];
      const h = buf[i * 4 + 1];
      const r = buf[i * 4 + 2];
      const n = buf[i * 4 + 3];
      // The data field laid down is sized by the command's N; the N in each
      // CPU-supplied tuple is only what gets recorded in the ID field (which
      // is how protections format sectors whose ID claims another size).
      const data = new Uint8Array(sectorXferSize(this.exN)).fill(filler);
      sectors.push({ c, h, r, n, st1: 0, st2: 0, data });
      sectorMap.set(r, i);
      lastR = r;
    }

    // Extend tracks array if this cylinder is beyond what the image has
    while (disk.tracks.length <= cyl) {
      disk.tracks.push(Array.from({ length: disk.numSides }, () => null));
    }
    // The image now physically holds this cylinder: grow the geometry with it,
    // or getTrack() rejects the freshly formatted track (cyl >= numTracks) and
    // serializeDSK() — which walks numTracks — drops it on save.
    disk.numTracks = Math.max(disk.numTracks, cyl + 1);
    // Honour the flippy side offset so a format while "Side B" is loaded writes
    // to the image's second side, matching what getTrack() reads back.
    const side = (this.singleSided[physU] ? 0 : head) + this.flipSide[physU];
    if (side <= 1) {
      // Formatting head 1 of a single-sided image lays down a genuinely new
      // side-1 track: grow the image to two sides rather than overwriting side
      // 0, which a real double-sided drive would never touch.
      if (side >= disk.numSides) {
        disk.numSides = side + 1;
        for (const row of disk.tracks) {
          while (row.length < disk.numSides) row.push(null);
        }
      }
      disk.tracks[cyl][side] = { sectors, sectorMap, gap3: gpl, filler };
      this.dirty[physU] = true;
    } else {
      // Head 1 of a flipped flippy disk: there is no third side to store it on
      // (and getTrack() would never read it back) — leave the image untouched.
      this.log(`  ✗ Format of head ${head} on flipped side has no image side to land on`);
    }

    this.log(`  ✓ Formatted cyl=${cyl} head=${head}: ${sc} sectors, last R=${lastR}`);

    // Signal to the UI layer that metadata needs refreshing
    this.formattedUnit = this.exUnit;

    // Set result fields for finishExecution() — which also clears exFormatting
    this.exC   = cyl;
    this.exH   = head;
    this.exR   = lastR;
    this.exST1 = 0;
    this.exST2 = 0;

    this.finishExecution();
  }

  /** Version — 0x80 = enhanced controller (uPD765A compatible). */
  private cmdVersion(): void {
    this.result([0x80]);
  }

  /**
   * SCAN EQUAL / SCAN LOW OR EQUAL / SCAN HIGH OR EQUAL (NEC µPD765 datasheet;
   * SMSC TN6.6 for the 0xFF rule).
   *
   * Command bytes: MT MF SK + opcode, HDS/US, C, H, R, N, EOT, GPL, STP. In the
   * execution phase the processor *writes* a sector's worth of bytes and the
   * controller compares each with the byte read off the disk, as unsigned
   * values (0x00 smallest, 0xFF largest). A sector satisfies the scan when every
   * byte meets the condition (disk = processor, disk <= processor or disk >=
   * processor), and a 0xFF from either side meets any condition. A sector that
   * fails moves the scan on to R + STP (STP 1 = contiguous, 2 = alternate
   * sectors). The command ends:
   *
   *   - on the first satisfying sector: ST2 SH set if every byte was equal
   *     (always so for SCAN EQUAL), clear otherwise; normal termination, the
   *     result CHRN that of the satisfying sector;
   *   - after the sector numbered EOT (or a later one) fails: ST2 SN, normal
   *     termination. With SK = 0 a sector with a deleted data mark counts as
   *     the last one (ST2 CM); with SK = 1 it is stepped over without
   *     comparison and CM is still reported;
   *   - when the next sector is not on the track: ST1 ND, abnormal, with SN
   *     still showing the last sector compared failed. This is the datasheet's
   *     STP = 2 example: on a track of sectors 1-26 a scan from 21 to EOT 26
   *     compares 21, 23 and 25, never reads 26, and ends abnormally when the
   *     index hole comes round with no sector 27;
   *   - on TC, or an overrun, part-way through a sector: no SH/SN verdict.
   *
   * A data-field CRC error ends the command after that sector as a read would
   * (ST1 DE / ST2 DD, abnormal, no verdict). MT continues from EOT on head 0
   * to sector 1 on head 1.
   *
   * STP has no field of its own in the execution state: it rides in exDTL, the
   * byte a read or write command has in the same position.
   */
  private cmdScan(): void {
    const cmd = this.cmdBuf[0] & 0x1F;
    const unit = this.cmdBuf[1] & 0x03;
    const head = (this.cmdBuf[1] >> 2) & 1;
    const c = this.cmdBuf[2], h = this.cmdBuf[3];
    const r = this.cmdBuf[4], n = this.cmdBuf[5];
    const eot = this.cmdBuf[6];
    this.log(`  → Unit=${unit} Head=${head} C=${c} H=${h} R=${r} N=${n} EOT=${eot} STP=${this.cmdBuf[8]}`);

    const track = this.getTrack(unit, head);
    if (!track || track.sectors.length === 0) {
      this.result(this.noTrackResult(unit, head, c, h, r, n));
      return;
    }

    this.exUnit = unit;
    this.exHead = head;
    this.exC = c; this.exH = h; this.exR = r; this.exN = n;
    this.exCmdC = c;
    this.exCmdH = h;
    this.exCmdN = n;
    this.exEOT = eot;
    this.exDTL = this.cmdBuf[8]; // STP
    this.exMT = (this.cmdBuf[0] & 0x80) !== 0;
    this.exSK = (this.cmdBuf[0] & 0x20) !== 0;
    this.exCmd = cmd;
    this.exTrack = track;
    this.exSector = null;
    this.exWriting = true;      // the processor supplies the bytes (MSR DIO = 0)
    this.exReadTrack = false;
    this.exFormatting = false;
    this.exSingleSector = false;
    this.exHitEOT = false;
    this.exNormalEOT = false;
    this.exMTEOT = false;
    this.exAbnormal = false;
    this.exOverrunPolls = 0;
    this.exST1 = 0;
    this.exST2 = 0;

    this.latchHead = head;
    this.latchWriting = false;
    this.latchFrames = 25;

    if (!this.scanSeek(r)) {
      this.finishExecution();
      return;
    }
    this.phase = Phase.Execution;
  }

  /**
   * Line up sector `r` for comparison, stepping by STP over deleted-mark
   * sectors when SK is set. False when there is no sector left to compare;
   * the result registers are then set and the caller finishes the command.
   */
  private scanSeek(r: number): boolean {
    const track = this.exTrack;
    const stp = this.exDTL;
    let cm = this.exST2 & ST2_CM;   // a deleted sector stepped over stays reported
    for (;;) {
      const sector = track ? this.findId(track, this.exCmdC, this.exCmdH, r & 0xFF) : null;
      if (!sector || !track) {
        // No such sector: two index pulses go by and the command fails. SN
        // stays as the last compared sector left it.
        this.exR = r & 0xFF;
        this.exST1 = ST1_NO_DATA;
        this.exST2 = (this.exST2 & ST2_SN) | cm
          | (track ? this.wrongCylinderBits(track, this.exCmdC) : 0);
        this.exAbnormal = true;
        return false;
      }
      if (this.exSK && (sector.st2 & ST2_CM)) {
        cm = ST2_CM;
        this.exR = r;
        if (r >= this.exEOT) {      // the deleted sector was the last one
          this.exST2 = cm | ST2_SN;
          return false;
        }
        r += stp;
        continue;
      }
      const f = this.sectorReadFlags(sector, this.exCmd, this.exCmdN);
      this.exR = r;
      this.exSector = sector;
      this.exC = sector.c;
      this.exH = sector.h;
      this.exN = sector.n;
      this.exST1 = f.st1;
      // SH stands until a byte compares unequal; SN marks this sector failed.
      this.exST2 = (f.st2 & ~(ST2_SH | ST2_SN)) | cm | ST2_SH;
      if (f.abnormal) this.exAbnormal = true;
      this.exBuf = this.prepareReadBuffer(sector);
      this.exPos = 0;
      this.latchR = r;
      this.armSector(sector);
      return true;
    }
  }

  /** Compare one processor byte with the next byte of the sector under scan. */
  private scanByte(fromCpu: number): void {
    if (this.exPos >= this.exBuf.length) return;
    const fromDisk = this.exBuf[this.exPos++];
    if (fromDisk !== fromCpu && fromDisk !== 0xFF && fromCpu !== 0xFF) {
      this.exST2 &= ~ST2_SH;
      const cmd = this.exCmd;
      const unmet = cmd === CMD_SCAN_EQUAL
        || (cmd === CMD_SCAN_LOW_EQ ? fromDisk > fromCpu : fromDisk < fromCpu);
      if (unmet) this.exST2 |= ST2_SN;
    }
    if (this.exPos >= this.exBuf.length) this.scanSectorDone();
  }

  /** A whole sector has been compared: stop on a hit, else move on by STP. */
  private scanSectorDone(): void {
    if ((this.exST1 & 0x20) || (this.exST2 & 0x20) || this.exAbnormal) {
      // Unreadable data field: the command ends as a read would, no verdict.
      this.exST2 &= ~(ST2_SH | ST2_SN);
      this.exAbnormal = true;
      this.finishExecution();
      return;
    }
    if ((this.exST2 & ST2_SN) === 0) {
      this.finishExecution();          // satisfied; SH says whether all equal
      return;
    }
    this.exST2 &= ~ST2_SH;
    // A deleted sector met with SK = 0 counts as the last on the cylinder.
    if ((this.exST2 & ST2_CM) !== 0 && !this.exSK) {
      this.finishExecution();
      return;
    }
    if (this.exR >= this.exEOT) {
      if (this.exMT && this.exHead === 0) {
        const side1 = this.getTrack(this.exUnit, 1);
        if (side1) {
          this.exHead = 1;
          this.exCmdH ^= 1;
          this.exTrack = side1;
          if (this.scanSeek(1)) return;
        }
      }
      this.finishExecution();          // sector EOT failed: SN, normal termination
      return;
    }
    if (!this.scanSeek(this.exR + this.exDTL)) this.finishExecution();
  }

  /** Invalid/unrecognised command — return ST0 with invalid-command code. */
  private cmdInvalid(): void {
    this.log(`  ✗✗✗ INVALID/UNIMPLEMENTED COMMAND! Command byte: 0x${this.cmdBuf[0].toString(16).padStart(2, '0').toUpperCase()}`);
    this.log(`      Full command buffer: [${this.cmdBuf.map(b => '0x' + b.toString(16).padStart(2, '0')).join(', ')}]`);
    this.result([ST0_INVALID]);
  }

  // ── Helpers ────────────────────────────────────────────────────────

  private result(bytes: number[]): void {
    this.resBuf = bytes;
    this.resPos = 0;
    this.phase = bytes.length > 0 ? Phase.Result : Phase.Idle;
    // Only finishExecution's End-of-Cylinder path re-arms this (see
    // setTerminalCount); every other command's result clears it.
    this.resEotOnly = false;
    // Ready at once unless whoever called this puts it later.
    this.resultAt = this.t;
  }

  /**
   * The controller as a debugger shows it, read without side effects: unlike
   * `readStatus`, it does not count towards an execution-phase overrun.
   */
  debugState(): Upd765DebugState {
    const phase = this.phase;
    const msr = phase === Phase.Idle ? 0x80
      : phase === Phase.Command ? 0x90
        : phase === Phase.Execution ? (this.exWriting ? 0xB0 : 0xF0)
          : 0xD0;
    const first = this.cmdBuf[0];
    return {
      phase: PHASE_NAMES[phase],
      msr,
      command: this.cmdBuf.slice(),
      commandName: first === undefined ? null : (commandSpec(first)?.name ?? 'INVALID'),
      result: this.resBuf.slice(),
      resultRead: this.resPos,
      cylinders: this.pcn.slice(),
      seekPending: this.seekInt.map(s => s !== null),
      motorOn: this.motorOn,
      nonDma: this.nonDma,
      interrupt: this.interruptLine,
    };
  }

  reset(): void {
    this.phase = Phase.Idle;
    this.cmdBuf = [];
    this.cmdExpected = 0;
    this.resBuf = [];
    this.resPos = 0;
    this.seekInt = [null, null, null, null];
    this.intCountdown = 0;
    this.nonDma = false;
    this.pcn = [0, 0];
    this.motorState = false;
    this.tc = false;
    this.seekDue = [null, null, null, null];
    this.headReadyAt = [0, 0];
    this.headLoadedUntil = -1;
    this.resultAt = 0;
    this.segAt = [];
    this.segOff = [];
    this.lastDoneAt = -1;
    this.exBuf = new Uint8Array(0);
    this.exPos = 0;
    this.exWriting = false;
    this.exReadTrack = false;
    this.exFormatting = false;
    this.exTrack = null;
    this.exSector = null;
    this.exST1 = 0;
    this.exST2 = 0;
    this.latchR = 0;
    this.latchHead = 0;
    this.latchWriting = false;
    this.latchFrames = 0;
    // Note: disk image and idIndex intentionally preserved across reset
  }

  // ── Snapshot state ──────────────────────────────────────────────────
  /**
   * The phase, the command and result bytes, per-drive cylinders and pending
   * seek results, and an execution phase down to the byte it has reached. The
   * disks are the owner's to save (they are media); the track and sector a
   * transfer is working on are recorded by where they sit on the disk, so a
   * restore with the same disks mounted first writes into the restored image.
   * Settings and wiring (write protect, force ready, connected drives, the
   * INT response time) are not state.
   */
  saveState(w: StateSink): void {
    w.u8(this.phase);
    w.u8(this.cmdBuf.length); for (const b of this.cmdBuf) w.u8(b);
    w.u8(this.cmdExpected);
    w.u8(this.resBuf.length); for (const b of this.resBuf) w.u8(b);
    w.u8(this.resPos);
    for (const si of this.seekInt) {
      w.bool(si !== null);
      if (si) { w.u8(si.st0); w.u8(si.pcn); }
    }
    w.bool(this.nonDma);
    for (let u = 0; u < 2; u++) {
      w.u8(this.pcn[u]); w.u16(this.idIndex[u]); w.u8(this.flipSide[u]); w.bool(this.dirty[u]);
    }
    w.bool(this.motorOn);
    w.i32(this.formattedUnit);
    w.u8(this.latchR); w.u8(this.latchHead); w.bool(this.latchWriting); w.u8(this.latchFrames);
    w.bytes(this.exBuf);
    w.u32(this.exPos);
    w.bool(this.exWriting); w.bool(this.exReadTrack);
    w.u8(this.exR); w.u8(this.exEOT); w.bool(this.exHitEOT); w.bool(this.exNormalEOT);
    w.bool(this.exMTEOT); w.bool(this.exMT); w.bool(this.exSK); w.bool(this.exAbnormal);
    w.u8(this.exUnit); w.u8(this.exHead); w.u8(this.exC); w.u8(this.exH); w.u8(this.exN);
    w.u8(this.exCmdN); w.u8(this.exDTL); w.u8(this.exCmdC); w.u8(this.exCmdH); w.u8(this.exCmd);
    // The track in hand: [drive, cylinder, side], and the sector's index in it.
    let at: [number, number, number] | null = null;
    for (let d = 0; d < 2 && !at; d++) {
      const pos = locateTrack(this.disks[d], this.exTrack);
      if (pos) at = [d, pos[0], pos[1]];
    }
    w.bool(at !== null);
    if (at) { w.u8(at[0]); w.u8(at[1]); w.u8(at[2]); }
    w.i32(at && this.exSector && this.exTrack ? this.exTrack.sectors.indexOf(this.exSector) : -1);
    w.u8(this.exST1); w.u8(this.exST2);
    w.bool(this.exSingleSector); w.u32(this.exOverrunPolls);
    w.bool(this.exFormatting); w.u8(this.exSC); w.u8(this.exGPL); w.u8(this.exFiller);
    w.bool(this.tc); w.bool(this.resEotOnly);
    w.u32(this.intCountdown);
    // Realistic timing, added later: a reader of an older stream finds it
    // absent and keeps its defaults. Specify's fields are the firmware's, so
    // they are saved in either mode.
    w.u8(1);
    w.u8(this.srt); w.u8(this.hut); w.u8(this.hlt);
    w.bool(this.timed);
    w.f64(this.t); w.f64(this.motorOnAt);
    w.f64(this.headReadyAt[0]); w.f64(this.headReadyAt[1]);
    w.f64(this.headLoadedUntil); w.f64(this.resultAt);
    for (const d of this.seekDue) {
      w.bool(d !== null);
      if (d) { w.f64(d.at); w.u8(d.st0); w.u8(d.pcn); }
    }
    w.f64(this.exEndAt); w.f64(this.exByteCycles);
    w.u16(this.segAt.length);
    for (let i = 0; i < this.segAt.length; i++) { w.f64(this.segAt[i]); w.u32(this.segOff[i]); }
    w.u8(this.dataLatch);
  }

  /** Restore what {@link saveState} wrote. Mount the disks first: a transfer
   *  in flight finds its track and sector in them. */
  loadState(r: StateSource): void {
    const phase = r.u8();
    if (phase > Phase.Result) throw new Error('Snapshot is corrupt (uPD765A phase)');
    this.phase = phase as Phase;
    this.cmdBuf = [];
    for (let n = r.u8(); n > 0; n--) this.cmdBuf.push(r.u8());
    this.cmdExpected = r.u8();
    this.resBuf = [];
    for (let n = r.u8(); n > 0; n--) this.resBuf.push(r.u8());
    this.resPos = r.u8();
    for (let u = 0; u < 4; u++) this.seekInt[u] = r.bool() ? { st0: r.u8(), pcn: r.u8() } : null;
    this.nonDma = r.bool();
    for (let u = 0; u < 2; u++) {
      this.pcn[u] = r.u8(); this.idIndex[u] = r.u16(); this.flipSide[u] = r.u8(); this.dirty[u] = r.bool();
    }
    this.motorOn = r.bool();
    this.formattedUnit = r.i32();
    this.latchR = r.u8(); this.latchHead = r.u8(); this.latchWriting = r.bool(); this.latchFrames = r.u8();
    this.exBuf = r.bytes(1 << 16);
    this.exPos = r.u32();
    this.exWriting = r.bool(); this.exReadTrack = r.bool();
    this.exR = r.u8(); this.exEOT = r.u8(); this.exHitEOT = r.bool(); this.exNormalEOT = r.bool();
    this.exMTEOT = r.bool(); this.exMT = r.bool(); this.exSK = r.bool(); this.exAbnormal = r.bool();
    this.exUnit = r.u8(); this.exHead = r.u8(); this.exC = r.u8(); this.exH = r.u8(); this.exN = r.u8();
    this.exCmdN = r.u8(); this.exDTL = r.u8(); this.exCmdC = r.u8(); this.exCmdH = r.u8(); this.exCmd = r.u8();
    this.exTrack = r.bool() ? trackAt(this.disks[r.u8() & 1], r.u8(), r.u8()) : null;
    const idx = r.i32();
    this.exSector = this.exTrack && idx >= 0 ? this.exTrack.sectors[idx] ?? null : null;
    this.exST1 = r.u8(); this.exST2 = r.u8();
    this.exSingleSector = r.bool(); this.exOverrunPolls = r.u32();
    this.exFormatting = r.bool(); this.exSC = r.u8(); this.exGPL = r.u8(); this.exFiller = r.u8();
    this.tc = r.bool(); this.resEotOnly = r.bool();
    this.intCountdown = r.u32();
    if (r.remaining !== undefined && r.remaining === 0) return;
    if (r.u8() !== 1) throw new Error('Snapshot is corrupt (uPD765A timing)');
    this.srt = r.u8(); this.hut = r.u8(); this.hlt = r.u8();
    // The mode itself is a setting, not state: keep this machine's, but take
    // the saved clock only if both agree it is running.
    const savedTimed = r.bool();
    const t = r.f64(), motorOnAt = r.f64();
    const ready0 = r.f64(), ready1 = r.f64();
    const loaded = r.f64(), resultAt = r.f64();
    const due: ({ at: number; st0: number; pcn: number } | null)[] = [];
    for (let u = 0; u < 4; u++) due.push(r.bool() ? { at: r.f64(), st0: r.u8(), pcn: r.u8() } : null);
    const endAt = r.f64(), byteCycles = r.f64();
    const segAt: number[] = [], segOff: number[] = [];
    for (let n = r.u16(); n > 0; n--) { segAt.push(r.f64()); segOff.push(r.u32()); }
    this.dataLatch = r.u8();
    this.lastNow = NaN;              // the host clock re-anchors on the next access
    if (savedTimed && this.timed) {
      this.t = t; this.motorOnAt = motorOnAt;
      this.headReadyAt = [ready0, ready1];
      this.headLoadedUntil = loaded; this.resultAt = resultAt;
      this.seekDue = due;
      this.exEndAt = endAt; this.exByteCycles = byteCycles;
      this.segAt = segAt; this.segOff = segOff;
    } else {
      // Whatever was in flight is finished as of now.
      for (let u = 0; u < 4; u++) {
        const d = due[u];
        if (d && !this.seekInt[u]) this.seekInt[u] = { st0: d.st0, pcn: d.pcn };
      }
      this.seekDue = [null, null, null, null];
      this.resultAt = 0;
      this.segAt = []; this.segOff = [];
    }
  }
}
