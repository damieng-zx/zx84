/**
 * WD179x Floppy Disk Controller — shared base for the Western Digital FD179x
 * family. The MGT +D uses a WD1772; the Beta Disk interface uses a WD1793.
 * The TRS-80 Model I's FD1771, their single-density predecessor, is the
 * `variant: '1771'` option (see WD179xOptions.variant).
 * All are register-compatible: four
 * directly-addressed registers and a synchronous command model with no
 * command/result phases.
 *
 *   Status / Command   (read / write)
 *   Track              (read / write)
 *   Sector             (read / write)
 *   Data               (read / write)
 *
 * The drive and side are selected by the owning peripheral's control register,
 * which calls selectDrive() / setSide().
 *
 * Data transfer is modelled instantly: after a READ/WRITE SECTOR command the
 * status shows BUSY|DRQ and the CPU streams the sector's bytes through the data
 * register — exactly the polling loop G+DOS / TR-DOS use (poll status,
 * read/write data, repeat while BUSY). Disk images are the shared DskImage
 * structure (see floppy/disk-image.ts) so geometry, sector lookup and write-back match
 * the +3 path and the existing disk UI / floppy-sound code can be reused.
 *
 * Status register bit meanings differ between Type I (Restore/Seek/Step) and
 * Type II/III (Read/Write). We set the bits explicitly per command so the
 * caller's interpretation matches; the comments below give both meanings.
 *
 * The owning peripheral supplies the status-bit-7 behavior and disk format
 * geometry. The controller itself does not prescribe a disk format.
 */

import {
  DAM_DATA, DAM_DELETED, sectorDam, setSectorDam,
  type DskImage, type DskTrack, type DskSector,
} from '@/media/floppy/disk-image.ts';
import type { FloppyController } from '@/cores/floppy-controller.ts';
import {
  locateTrack, readDskSector, trackAt, writeDskSector,
} from '@/media/floppy/disk-state.ts';
import { crcCcitt } from '@/utils/crc-ccitt.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';

export interface WD179xOptions {
  /**
   * '1771' is the FD1771 (TRS-80 Model I): single density only, no side
   * compare, and four data address marks. Write Sector's bits 1-0 pick the
   * mark (00 FB, 01 FA, 10 F9, 11 F8) and Read Sector reports it in status
   * bits 6-5 the same way. That is the real chip's behaviour; the data sheet
   * transposes the two status columns (Tim Mann, JV3 notes). Default '179x'.
   */
  readonly variant?: '1771' | '179x';
  /** WD1770/1772: MOTOR ON; WD1793: NOT READY. 'head-load' is a 1793 whose
   *  READY input is wired to its own HLD (head load) output rather than to the
   *  drive, as on the Beta 128 interface: the chip reports READY whenever it
   *  has the head loaded, whatever the drive holds. 'ready' is a 1793 whose
   *  READY input is tied high, as in the Osborne 1: bit 7 always reads 0, even
   *  with no disk in. */
  readonly statusBit7: 'motor-on' | 'not-ready' | 'head-load' | 'ready';
  /** Whether the index hole of the turning disk is at its sensor, for a host
   *  that keeps the time. Without it the index pulse in the Type I status comes
   *  round every few status reads, so its rate means nothing. */
  readonly indexHole?: () => boolean;
  /** Sectors a WRITE TRACK command lays down before completing. */
  readonly formatSectorsPerTrack: number;
  /**
   * Type II side compare (command bits C = 1, S = 3). Only the FD1791/1793
   * have it; on the WD1770/1772 those bits mean P (write precompensation
   * disable) and h (spin-up disable) and there is no side comparison at all.
   * Defaults to on for the NOT READY (1793-family) parts and off for the
   * MOTOR ON (1770/1772) parts.
   */
  readonly sideCompare?: boolean;
  /**
   * Interrupt output. On the Acorn 1770 disc interface the controller's DRQ
   * (and command completion) are wired to the CPU's NMI line, and the DFS
   * transfers each byte from an NMI handler — the same per-byte handshake the
   * 8271 uses. Rising edges only; other hosts (Beta Disk, +D, Einstein) poll
   * the status register and leave this unset.
   */
  readonly onInterrupt?: (asserted: boolean) => void;
  /** How many of the units given to `tick` make a second, which paces interrupt
   *  transfers. Defaults to a 1 MHz clock. */
  readonly tickHz?: number;
  /** Delay the first DRQ status bit until the byte-ready interrupt edge.
   * The Acorn interface exposes the first byte immediately to polling. */
  readonly deferFirstDrq?: boolean;
  /**
   * Lost-data timeout for the polled hosts, in status/line polls. A Write
   * Sector or Write Track command raises DRQ for its first byte; on real silicon
   * the CPU must load it within a few byte times or the command terminates with
   * LOST DATA and INTRQ (nothing is written). The polled model has no byte
   * clock, so the number of times the host looks at the status register or the
   * DRQ/INTRQ lines without servicing DRQ stands in for elapsed time. Unset (the
   * default) keeps the controller waiting for the CPU indefinitely.
   */
  readonly lostDataPolls?: number;
  /**
   * The same for a Read Sector, Read Address or Read Track whose bytes nobody
   * collects, in looks since the last byte was taken. A real chip does not stop
   * for LOST DATA here: the disc turns on, and the command ends with the sector.
   * So this wants to be a sector's worth of polling, not a byte's. Unset keeps
   * the controller waiting for the CPU indefinitely.
   */
  readonly unreadDataPolls?: number;
  /**
   * READ ADDRESS returns the ID field's real CRC bytes (CCITT over the address
   * mark and C, H, R, N). Off by default: the polled hosts here never looked
   * at them and get zeros. A host that checks them, as the Commodore 1581's DOS
   * does to find where the head is, turns it on.
   */
  readonly addressCrc?: boolean;
  /** A clocked front end can miss the first DRQ before the write gate opens. */
  readonly deferWriteMark?: boolean;
  /**
   * Bytes a turn of the disk holds in double density; single density holds half.
   * WRITE TRACK then ends when it has had them all, as at the real index hole,
   * and not with the last sector: a host that goes on feeding the closing gap
   * would wait for ever for a request. CRC marks (F7) count as the two bytes they
   * become. Unset: the command ends with sector `formatSectorsPerTrack`.
   */
  readonly trackBytes?: number;
}

// ── Status register bits ────────────────────────────────────────────────────
// Bit meanings differ by command type; alternate Type-I meanings are noted in
// comments. (0x02 = DRQ for Type II/III, INDEX for Type I; 0x04 = LOST DATA for
// Type II/III, TRACK0 for Type I; 0x10 = RNF for Type II/III, SEEK ERR for Type I.)
const ST_BUSY      = 0x01; // all commands: command in progress
const ST_DRQ       = 0x02; // Type II/III: data register needs service
const ST_INDEX     = 0x02; // Type I: index pulse (same bit as DRQ)
const ST_TRACK0    = 0x04; // Type I: head over track 0
const ST_LOSTDATA  = 0x04; // Type II/III: CPU did not service DRQ in time
const ST_CRCERR    = 0x08; // Type II/III: CRC error (ID or data field)
const ST_RNF       = 0x10; // Type II/III: record not found / Type I: seek error (V=1 verify mismatch)
const ST_RECTYPE   = 0x20; // Type II read: record type (1 = deleted-data mark) / Type I: head loaded
const ST_WRITEPROT = 0x40; // write protected
/** Status bit 7 — WD1772: MOTOR ON (no READY line on the 1770/1772);
 *  WD1793: NOT READY. */
const ST_BIT7      = 0x80;

/** Frames the activity LED / sector readout lingers after a transfer. */
const LATCH_FRAMES = 25;
/** Frames the head stays loaded after the last command. */
const HEAD_LOAD_FRAMES = 50;
/** The WD1770/1772 turns its MOTOR ON output off after nine idle revolutions:
 *  1.8 seconds at 300 rpm, in 50 Hz frames. */
const MOTOR_FRAMES = 90;

// INDEX pulse emulation. G+DOS / TR-DOS confirm a disk is spinning by watching
// status bit 1 (INDEX, in Type I status) transition 0→1. We synthesise that
// pulse from a per-status-read counter so the edge always appears: bit 1 reads
// 1 for the first INDEX_WIDTH of every INDEX_PERIOD status reads, else 0.
const INDEX_PERIOD = 16;
const INDEX_WIDTH = 4;

/** Status reads a Type I command holds BUSY set before revealing its result,
 *  when {@link WD179x.pulseBusy} is enabled. Real WD177x hardware always holds
 *  BUSY while a command executes; some ROMs (the Einstein MOS) poll for BUSY to
 *  *set* as a command-accepted handshake before waiting for it to clear. Small
 *  vs any driver's completion timeout. */
const BUSY_PULSE_READS = 4;

/**
 * Seconds between successive bytes of an interrupt-driven transfer. The WD177X-00
 * data sheet (page 1-1) gives 125 kbit/s in single density and 250 kbit/s in
 * double: 8 bits take 64 µs or 32 µs. The FD179x runs at the same rates with the
 * 1 MHz clock of a 5.25" drive.
 *
 * A host that reads each byte from its NMI handler (the Acorn 1770 DFS) must
 * finish the handler before the next byte is offered, or the next edge would nest
 * inside it — so the byte is offered from `tick`, not synchronously from the
 * data-register read.
 */
const BYTE_SECONDS_FM = 64e-6;
const BYTE_SECONDS_MFM = 32e-6;

/** Byte times from the host taking the last byte of READ SECTOR to INTRQ: the two
 *  CRC bytes go by first. */
const READ_TAIL_BYTES = 2;
/** Byte times from the host giving the last byte of WRITE SECTOR to INTRQ. The
 *  byte before it is still being written; then come the last byte, two CRC bytes
 *  and the 24 µs that the data sheet gives for MFM on page 1-13, taken as three
 *  quarters of a byte so that it doubles in single density like the others. */
const WRITE_TAIL_BYTES = 1 + 1 + 2 + 24 / 32;

/** What {@link WD179x.debugState} reports. */
export interface Wd179xDebugState {
  status: number; track: number; sector: number; data: number;
  /** The last command accepted, or -1 before any. */
  command: number;
  /** Type I status (bit 1 = index, 2 = track 0) rather than Type II/III. */
  typeI: boolean;
  drive: number; side: number; motorOn: boolean; singleDensity: boolean;
  /** What status bit 7 reports on this board. */
  bit7: 'motor on' | 'not ready';
  intrq: boolean; drq: boolean;
  transfer: { position: number; length: number; writing: boolean } | null;
  heads: number[];
  disks: ({ tracks: number; sides: number } | null)[];
  writeProtect: boolean[];
}

/** Looks at the DRQ/INTRQ lines a running ID search lasts (see startSearch). */
const SEARCH_LOOKS = 4;

/** How the disk model records a sector's faults (uPD765A ST1 and ST2 bits). */
const ST1_NO_MARK = 0x01;
const ST1_CRC = 0x20;
const ST2_NO_DATA_MARK = 0x01;
const ST2_DATA_CRC = 0x20;

/** The sector has an ID field but no data address mark after it. The FD179x
 *  data sheet ends a read of one in RECORD NOT FOUND. */
function noDataMark(sec: DskSector): boolean {
  return (sec.st2 & ST2_NO_DATA_MARK) !== 0;
}

export class WD179x implements FloppyController {
  private readonly statusBit7Mode: WD179xOptions['statusBit7'];
  private formatSectorsPerTrack: number;
  private readonly hasSideCompare: boolean;
  private readonly tickHz: number;
  private readonly deferFirstDrq: boolean;
  private readonly onInterrupt?: (asserted: boolean) => void;
  private readonly lostDataPolls: number;
  private readonly unreadDataPolls: number;
  private readonly addressCrc: boolean;
  private readonly deferWriteMark: boolean;
  private readonly trackBytes: number;
  private pendingWrite: DskSector | null = null;
  /** An FD1771 (see WD179xOptions.variant). */
  readonly is1771: boolean;
  /** A write command has raised DRQ and the first byte has not arrived yet. */
  private awaitingFirstByte = false;
  /** Polls seen since the write command's DRQ went up (see lostDataPolls). */
  private idlePolls = 0;
  /** Polls seen since a read command's last byte was taken (see unreadDataPolls). */
  private unreadPolls = 0;

  /** Change how many sectors a WRITE TRACK lays down (the disc format in use). */
  setFormatSectorsPerTrack(count: number): void { this.formatSectorsPerTrack = count; }

  constructor(options: WD179xOptions) {
    this.statusBit7Mode = options.statusBit7;
    this.indexHole = options.indexHole;
    this.formatSectorsPerTrack = options.formatSectorsPerTrack;
    this.is1771 = options.variant === '1771';
    this.hasSideCompare = !this.is1771 && (options.sideCompare ?? options.statusBit7 !== 'motor-on');
    // The 1771 has no MFM: it reads and writes single density only.
    if (this.is1771) this.singleDensity = true;
    this.onInterrupt = options.onInterrupt;
    this.tickHz = options.tickHz ?? 1_000_000;
    this.deferFirstDrq = options.deferFirstDrq ?? false;
    this.lostDataPolls = options.lostDataPolls ?? 0;
    this.unreadDataPolls = options.unreadDataPolls ?? 0;
    this.addressCrc = options.addressCrc ?? false;
    this.deferWriteMark = options.deferWriteMark ?? false;
    this.trackBytes = options.trackBytes ?? 0;
  }

  // ── Registers ─────────────────────────────────────────────────────────
  private statusReg = 0;
  trackReg = 0;
  sectorReg = 0;
  private dataReg = 0;

  // ── Drive / head state ────────────────────────────────────────────────
  /** Selected drive (0 or 1) — set by the peripheral's control register. */
  currentDrive = 0;
  /** Selected side (0 or 1) — set by the peripheral's control register. */
  side = 0;
  motorOn = false;
  private stepDir = 1; // +1 toward higher-numbered tracks
  /** Physical head position per drive (independent of the single track reg). */
  private headTrack = [0, 0, 0, 0];
  /** True when the last command was Type I or Force Interrupt — i.e. status
   *  bit 1 means INDEX (not DRQ). Gates the synthesised index pulse. */
  private typeICmd = true;
  private readonly indexHole: (() => boolean) | undefined;
  /** Advances on each status read to phase the synthesised index pulse. */
  private indexCounter = 0;

  /** When true, Type I commands assert BUSY for a few status reads before
   *  revealing their result (realistic WD177x behaviour). Off by default so the
   *  +D / Beta Disk keep their instant-completion model; the Einstein enables it
   *  because its MOS polls for BUSY to *set* as a command-accepted handshake. */
  pulseBusy = false;
  private busyCountdown = 0;
  private busyDoneStatus = 0;

  // ── Disk images ───────────────────────────────────────────────────────
  protected disks: (DskImage | null)[] = [null, null, null, null];
  /** Per-drive write-protect (software tab). */
  writeProtect = [false, false, false, false];
  /** Per-drive force-ready override and flippy-disk side selection. Present for
   *  parity with the uPD765A so both FDCs satisfy the shared `Machine.fdc`
   *  surface; inert on the WD179x (its drives are always ready when a disk is
   *  present and images are not treated as flippy). */
  forceReady = [false, false, false, false];
  /** Per-drive "a drive is wired to this select line". A machine fitted with
   *  fewer drives than the chip can address clears the rest: with nothing on the
   *  line TR00 never asserts, so RESTORE and SEEK end in a seek error, and
   *  the 1793's READY line stays low. */
  connected = [true, true, true, true];
  /** The host selects a drive. A host whose select lines can all be off clears
   *  this then: step pulses reach no drive, and none drives TR00, WRITE PROTECT
   *  or INDEX. */
  driveSelected = true;
  /** The drives report "write protected" with no disk in, as Sony's OA-D32
   *  does. */
  emptyProtected = false;
  flipSide = [0, 0, 0, 0];
  /** Optional command-log sink (parity with the uPD765A's `logFn` so the MCP
   *  fdc-log tool can attach through the shared `Machine.fdc`). Unused by the
   *  WD179x today; wired when Einstein/+D/Beta FDC logging is added. */
  logFn: ((...args: unknown[]) => void) | null = null;

  // ── Chip configuration ────────────────────────────────────────────────
  /** Status bit 7 is either MOTOR ON or NOT READY, according to the FDC model. */
  private statusBit7(): number {
    switch (this.statusBit7Mode) {
      case 'motor-on': return this.motorOn ? ST_BIT7 : 0;
      // HLD stays up while commands keep arriving and drops after the idle
      // timeout; motorOn models that window (every command sets it and it
      // lapses HEAD_LOAD_FRAMES after the last), so NOT READY is its inverse.
      case 'head-load': return this.motorOn ? 0 : ST_BIT7;
      case 'ready': return 0;
      default:
        return this.disks[this.currentDrive] === null || !this.connected[this.currentDrive] ? ST_BIT7 : 0;
    }
  }

  /**
   * Set to a unit (0/1) when a WRITE TRACK (format) completes; cleared by the
   * UI layer after it refreshes disk metadata. -1 = nothing pending.
   */
  formattedUnit = -1;

  /** The selected drive, if there is one on the line. */
  private get wired(): boolean { return this.driveSelected && this.connected[this.currentDrive]; }

  /** The WRITE PROTECT input is active. */
  get protectLine(): boolean {
    const u = this.currentDrive;
    return this.wired && (this.writeProtect[u] || (this.emptyProtected && this.disks[u] === null));
  }

  // ── Data-transfer buffer ──────────────────────────────────────────────
  private buffer: Uint8Array | null = null;
  private bufPos = 0;
  private writing = false;
  private multi = false;        // multi-sector (read 0x9x / write 0xBx)
  private curTrack: DskTrack | null = null;
  /** Type II read: record-type (deleted-data mark) / CRC-error status bits
   *  for the sector currently (or most recently) in the transfer buffer —
   *  reported both during and at the end of the transfer. */
  private recFlags = 0;
  /** Address mark the current/multi-sector WRITE SECTOR command lays down
   *  (0xF8-0xFB) — see writeCommand. */
  private writeMark = DAM_DATA;
  /** Type II side-compare (command bits C/S): when enabled, the ID field's
   *  side byte must also match `sideExpected`, in addition to the standard
   *  cylinder/sector match — see findSector. Held for multi-sector
   *  continuation (same command byte applies to every sector searched). */
  private sideCompare = false;
  private sideExpected = 0;
  /** READ ADDRESS rotation: index of the next ID field the head "encounters" —
   *  see readAddress. */
  private addressRotation = 0;

  // ── Interrupt line (Acorn 1770: DRQ/completion wired to the CPU NMI) ──
  /** A command has completed; cleared when the status register is read. */
  private completionIrq = false;
  /** A data byte is ready (read) or wanted (write) at the data register. */
  private dataRequest = false;
  /** The level last presented to the host, so we only signal transitions. */
  private irqLevel = false;
  /** Cycles until the next byte of an interrupt-driven transfer is offered. */
  private byteDelay = 0;
  /** What to do when that delay expires — offer the next byte, or signal a
   *  completion (including one for a command that failed immediately). */
  private afterByte: 'none' | 'next' | 'readDone' | 'writeDone' | 'formatDone' | 'complete' | 'search' = 'none';
  /** The Type II/III command whose ID search is still running (see
   *  `startSearch`), or -1. */
  private searchCmd = -1;
  /** Looks at the DRQ/INTRQ lines during that search. */
  private searchLooks = 0;

  // ── Write-track (format) parser state ─────────────────────────────────
  private formatting = false;
  private fmtState: 'idle' | 'id' | 'data' = 'idle';
  private fmtId: number[] = [];
  private fmtSectors: DskSector[] = [];
  private fmtDataLeft = 0;
  private fmtPending: DskSector | null = null;
  private fmtBytesLeft = 0;     // scratch budget so the command always ends

  // ── UI latches ────────────────────────────────────────────────────────
  private latchFrames = 0;
  private latchWriting = false;
  private latchSector = 0;
  private motorFrames = 0;

  reset(): void {
    this.pendingWrite = null;
    this.lastCommand = -1;
    this.statusReg = 0;
    this.trackReg = 0;
    this.sectorReg = 0;
    this.dataReg = 0;
    this.currentDrive = 0;
    this.side = 0;
    this.motorOn = false;
    this.stepDir = 1;
    this.headTrack = [0, 0, 0, 0];
    this.typeICmd = true;
    this.indexCounter = 0;
    this.buffer = null;
    this.bufPos = 0;
    this.writing = false;
    this.multi = false;
    this.curTrack = null;
    this.recFlags = 0;
    this.writeMark = DAM_DATA;
    this.sideCompare = false;
    this.sideExpected = 0;
    this.addressRotation = 0;
    this.formatting = false;
    this.fmtState = 'idle';
    this.latchFrames = 0;
    this.motorFrames = 0;
    this.busyCountdown = 0;
    const wasIrq = this.irqLevel;
    this.completionIrq = false;
    this.dataRequest = false;
    this.irqLevel = false;
    this.byteDelay = 0;
    this.afterByte = 'none';
    this.searchCmd = -1;
    // The lost-data window belongs to the command that was in flight; leaving
    // it armed past a reset would let pollForLostData() raise LOST DATA for a
    // command that no longer exists.
    this.awaitingFirstByte = false;
    this.idlePolls = 0;
    this.unreadPolls = 0;
    if (wasIrq) this.onInterrupt?.(false);
  }

  /**
   * /MR master reset: clears the chip's registers, status and in-flight command,
   * but the drive heads stay where they are (it is the controller that resets,
   * not the mechanism), so each unit's physical track is preserved.
   */
  masterReset(): void {
    const heads = this.headTrack.slice();
    this.reset();
    this.headTrack = heads;
  }

  /**
   * Per-drive "written since insert" flag (drives C/D). Set when a sector
   * write or format mutates the image, cleared on insert/eject and on save.
   * Drives the Save button's "unsaved changes" indicator in the UI.
   */
  dirty = [false, false, false, false];

  // ── Disk management ───────────────────────────────────────────────────
  // The FD179x drives two select lines, so four units (A-D).
  insertDisk(image: DskImage, unit = 0, dirty = false): void {
    this.disks[unit & 3] = image;
    this.dirty[unit & 3] = dirty;
  }
  ejectDisk(unit = 0): void { this.disks[unit & 3] = null; this.dirty[unit & 3] = false; }
  getDiskImage(unit: number): DskImage | null { return this.disks[unit & 3]; }

  /** True if the disk in `unit` has unsaved writes since insert/save. */
  isDirty(unit: number): boolean { return this.dirty[unit & 3]; }

  /** A clocked controller must reopen the write gate for each sector. */
  get waitingForWriteGate(): boolean { return this.pendingWrite !== null; }

  /** Clear the dirty flag — called once the modified image has been saved. */
  clearDirty(unit: number): void { this.dirty[unit & 3] = false; }

  selectDrive(unit: number): void { this.currentDrive = unit & 3; }
  setSide(side: number): void { this.side = side & 1; }

  /**
   * The /DDEN input: true selects single density (FM), false double density
   * (MFM, the default). It is a pin the host board drives from its control
   * latch, so a chip reset leaves it alone. A track recorded in the other
   * density has no ID field the controller can read (see locateTrack), and a
   * WRITE TRACK lays its sectors down in this density.
   */
  private _singleDensity = false;
  /** The density the data separator is set to. Setting it while a command's
   *  ID search is running lets the search find a track in that density (see
   *  startSearch). */
  get singleDensity(): boolean { return this._singleDensity; }
  set singleDensity(single: boolean) {
    this._singleDensity = single;
    if (this.searchCmd >= 0 && this.densityMatches()) this.endSearch();
  }
  setDensity(single: boolean): void { if (!this.is1771) this.singleDensity = single; }

  // ── State getters (for the UI / floppy sound) ─────────────────────────
  get currentUnit(): number { return this.currentDrive; }
  get currentTrack(): number { return this.headTrack[this.currentDrive]; }
  getUnitTrack(unit: number): number { return this.headTrack[unit & 3]; }
  get currentSector(): number {
    if (this.buffer) return this.sectorReg;
    return this.latchFrames > 0 ? this.latchSector : 0;
  }
  get isExecuting(): boolean { return this.buffer !== null || this.latchFrames > 0; }
  get isWriting(): boolean {
    if (this.buffer) return this.writing;
    return this.latchFrames > 0 ? this.latchWriting : false;
  }

  // ── Interrupt / data-request lines (read by the Beta system port) ─────
  /** BUSY as it stands, without counting as a look at the chip (see lostDataPolls). */
  get busy(): boolean { return (this.statusReg & ST_BUSY) !== 0; }
  /** INTRQ — asserted when a command has completed (BUSY clear). Our transfers
   *  finish synchronously, so "not BUSY" is the completion signal TR-DOS polls. */
  get intrq(): boolean { this.lookDuringSearch(); this.pollForLostData(); return (this.statusReg & ST_BUSY) === 0; }
  /** DRQ — the data register needs servicing during a Type II/III transfer. */
  get drq(): boolean { this.lookDuringSearch(); this.pollForLostData(); return !this.typeICmd && (this.statusReg & ST_DRQ) !== 0; }
  /**
   * The INTRQ pin as the datasheet has it: set when a command completes (or
   * a Force Interrupt asks for one), cleared by reading the status register or
   * writing a new command. A host that wires INTRQ to a CPU interrupt, like the
   * TRS-80 Model I's interrupt latch, reads this; `intrq` above is the polled
   * hosts' "not BUSY" stand-in.
   */
  get interruptRequest(): boolean { this.lookDuringSearch(); return this.completionIrq; }

  /** Decay the display latches and spin the motor down when idle. */
  tickFrame(): void {
    if (this.latchFrames > 0) this.latchFrames--;
    if (this.motorFrames > 0 && --this.motorFrames === 0) this.motorOn = false;
  }

  // ── Interrupt line (Acorn 1770 NMI) ───────────────────────────────────
  // Only engaged when the host supplied `onInterrupt`; the polled hosts keep
  // the original synchronous transfer model untouched.

  /** True when the host drives the data handshake from the interrupt line. */
  private get interruptDriven(): boolean { return this.onInterrupt !== undefined; }

  private setCompletion(state: boolean): void {
    if (state === this.completionIrq) return;
    this.completionIrq = state;
    this.updateInterrupt();
  }

  private setDataRequest(state: boolean): void {
    if (state === this.dataRequest) return;
    this.dataRequest = state;
    this.updateInterrupt();
  }

  private updateInterrupt(): void {
    const level = this.completionIrq || this.dataRequest;
    if (level === this.irqLevel) return;
    this.irqLevel = level;
    this.onInterrupt?.(level);
  }

  /** `count` byte times in the host's tick units, in the density that is set. */
  private byteTimes(count: number): number {
    return Math.round(count * this.tickHz * (this.singleDensity ? BYTE_SECONDS_FM : BYTE_SECONDS_MFM));
  }

  /** Offer a transfer byte (or finish) after `bytes` byte times, so the host's NMI
   *  handler for the previous byte has returned before the next edge. */
  private scheduleByte(after: 'next' | 'readDone' | 'writeDone' | 'formatDone', bytes = 1): void {
    this.setDataRequest(false);
    if (this.deferFirstDrq) this.statusReg &= ~ST_DRQ;
    this.byteDelay = this.byteTimes(bytes);
    this.afterByte = after;
  }

  /** Raise the completion edge after a delay, so the code that issued the
   *  command finishes before its NMI handler runs. The data sheet (page 1-16)
   *  has the status valid 64 µs after a command in single density and 32 µs in
   *  double, which is one byte time. */
  private scheduleCompletion(): void {
    this.setDataRequest(false);
    this.byteDelay = this.byteTimes(1);
    this.afterByte = 'complete';
  }

  /** Advance the per-byte transfer cadence in host tick units. */
  tick(cycles: number): void {
    if (this.byteDelay <= 0) return;
    this.byteDelay -= cycles;
    if (this.byteDelay > 0) return;
    this.byteDelay = 0;
    const after = this.afterByte;
    this.afterByte = 'none';
    switch (after) {
      case 'next':
        if (!this.typeICmd && (this.statusReg & ST_BUSY) !== 0) this.statusReg |= ST_DRQ;
        this.setDataRequest(true);
        break;
      case 'readDone': this.completeRead(); break;
      case 'writeDone': this.completeWrite(); break;
      case 'formatDone': this.applyFormat(); break;
      case 'complete': this.setCompletion(true); break;
      case 'search': this.endSearch(); break;
    }
  }

  /**
   * A Type II/III command does not decide anything when it is written: the
   * controller looks at ID fields as they pass under the head, in the density
   * the data separator is set to at that moment. So a host may issue the
   * command and set the density a few cycles later, before the first address
   * mark comes round. OS-9's boot module does exactly this on the CoCo: it
   * writes READ SECTOR with DSKREG still at single density, then $39 for
   * double. When a command's track is recorded in the other density, stay
   * BUSY with the search running instead of failing at once. The search ends,
   * and the command goes on in whatever density is set then, when the density
   * comes to match the track, when the host reads the status register, after
   * a few looks at the DRQ or INTRQ line (so a host that waits on the lines
   * alone still gets its RECORD NOT FOUND), or, on an interrupt-driven host,
   * after a byte time.
   */
  private startSearch(cmd: number): boolean {
    if (this.densityMatches()) return false;
    this.searchCmd = cmd;
    this.searchLooks = 0;
    this.statusReg = this.base() | ST_BUSY;
    this.byteDelay = this.byteTimes(1);
    this.afterByte = 'search';
    return true;
  }

  /** The current track is untagged, or recorded in the density that is set. */
  private densityMatches(): boolean {
    const track = this.disks[this.currentDrive]?.tracks[this.headTrack[this.currentDrive]]?.[this.side];
    return !track?.encoding || (track.encoding === 'fm') === this._singleDensity;
  }

  private endSearch(): void {
    const cmd = this.searchCmd;
    if (cmd < 0) return;
    this.searchCmd = -1;
    if (this.afterByte === 'search') { this.afterByte = 'none'; this.byteDelay = 0; }
    this.dispatch(cmd);
  }

  /** A look at the DRQ/INTRQ line while a search runs. */
  private lookDuringSearch(): void {
    if (this.searchCmd >= 0 && ++this.searchLooks >= SEARCH_LOOKS) this.endSearch();
  }

  // ── Register reads (status/track/sector/data ports) ───────────────────

  /** Status register. In Type I status, synthesise the INDEX pulse (bit 1)
   *  when a disk is present and spinning so the ROM's index-edge detector sees
   *  the 0→1 transition it needs. */
  readStatus(): number {
    this.endSearch();
    this.pollForLostData();
    // Reading the status acknowledges a completed command (the host's NMI
    // handler clears the completion edge here).
    if (this.completionIrq) this.setCompletion(false);
    // Bit 7 is not latched. The datasheets make it an inverted copy of the
    // READY input, or on the 1770/1772 the state of the MOTOR ON output, so it
    // follows the line between commands too (a disk going in or out, the Beta
    // 128's head unloading after its timeout, the motor stopping).
    this.statusReg = (this.statusReg & ~ST_BIT7) | this.statusBit7();
    // Type I BUSY pulse: hold BUSY set for the first few reads after the command,
    // then reveal the completed status (see endTypeI / pulseBusy).
    if (this.busyCountdown > 0) {
      if (--this.busyCountdown === 0) this.statusReg = this.busyDoneStatus;
      return this.statusReg;
    }
    if (this.typeICmd && (this.statusReg & ST_BUSY) === 0
        && this.motorOn && this.driveSelected && this.disks[this.currentDrive] !== null) {
      this.indexCounter = (this.indexCounter + 1) % INDEX_PERIOD;
      const index = this.indexHole ? this.indexHole() : this.indexCounter < INDEX_WIDTH;
      if (index) this.statusReg |= ST_INDEX;
      else this.statusReg &= ~ST_INDEX;
    }
    return this.statusReg;
  }
  /** The last command the chip accepted, for the debugger; -1 before any. */
  private lastCommand = -1;

  /**
   * The registers and lines as the debugger shows them, read without the side
   * effects of {@link readStatus} (no completion acknowledge, no lost-data
   * poll, no index-pulse advance). Bit 7 is worked out as a read would.
   */
  debugState(): Wd179xDebugState {
    const status = (this.statusReg & ~ST_BIT7) | this.statusBit7();
    return {
      status, track: this.trackReg, sector: this.sectorReg, data: this.dataReg,
      command: this.lastCommand, typeI: this.typeICmd, drive: this.currentDrive, side: this.side,
      motorOn: this.motorOn, singleDensity: this.is1771 || this.singleDensity,
      bit7: this.statusBit7Mode === 'motor-on' ? 'motor on' : 'not ready',
      intrq: this.completionIrq, drq: this.dataRequest || (!this.typeICmd && (this.statusReg & ST_DRQ) !== 0),
      transfer: this.buffer === null ? null : { position: this.bufPos, length: this.buffer.length, writing: this.writing },
      heads: [...this.headTrack],
      disks: this.disks.map((d, i) => d === null || !this.connected[i] ? null : { tracks: d.numTracks, sides: d.numSides }),
      writeProtect: [...this.writeProtect],
    };
  }

  readTrack(): number { return this.trackReg; }
  readSectorReg(): number { return this.sectorReg; }

  /** Data register — streams sector bytes during a read. */
  readData(): number {
    if (this.buffer !== null && !this.writing) {
      this.unreadPolls = 0;
      const v = this.buffer[this.bufPos++];
      this.dataReg = v;
      // The status register's DRQ bit follows the data-request line: it drops
      // once the byte is taken and returns when the next is offered, so a host
      // that polls the status (the Electron's ADFS) sees the same handshake an
      // NMI handler gets from the interrupt edge.
      if (this.interruptDriven) this.statusReg &= ~ST_DRQ;
      if (this.bufPos >= this.buffer.length) this.finishRead();
      else if (this.interruptDriven) this.scheduleByte('next');
      return v;
    }
    return this.dataReg;
  }

  // ── Register writes ───────────────────────────────────────────────────
  writeTrack(v: number): void { this.trackReg = v & 0xFF; }
  writeSectorReg(v: number): void { this.sectorReg = v & 0xFF; }

  /** Data register — sector bytes during write, else the SEEK target track or a
   *  register load. */
  writeData(v: number): void {
    v &= 0xFF;
    this.dataReg = v;
    this.awaitingFirstByte = false;
    if (this.formatting) { this.formatByte(v); return; }
    if (this.buffer !== null && this.writing) {
      if (this.pendingWrite) {
        this.markWritten(this.pendingWrite);
        this.pendingWrite = null;
      }
      this.buffer[this.bufPos++] = v;
      if (this.interruptDriven) this.statusReg &= ~ST_DRQ;
      if (this.bufPos >= this.buffer.length) this.finishWrite();
      else if (this.interruptDriven) this.scheduleByte('next');
    }
  }

  // ── Command register ──────────────────────────────────────────────────
  writeCommand(cmd: number): void {
    cmd &= 0xFF;
    const hi = cmd >> 4;
    if ((this.statusReg & ST_BUSY) === 0 || hi === 0xD) this.lastCommand = cmd;
    // Real hardware ignores a new command register write while a command is
    // still BUSY — except Force Interrupt (0xD_), which always aborts
    // whatever is running. Without this, a command issued mid-transfer
    // (e.g. a driver bug, or racing the DRQ polling loop) would silently
    // overwrite the in-flight one instead of being dropped.
    if ((this.statusReg & ST_BUSY) !== 0 && hi !== 0xD) return;
    this.pendingWrite = null;
    this.unreadPolls = 0;
    this.motorOn = true;
    this.motorFrames = this.statusBit7Mode === 'motor-on' ? MOTOR_FRAMES : HEAD_LOAD_FRAMES;
    this.busyCountdown = 0; // drop any pending Type I BUSY pulse from a prior cmd
    // A new command supersedes any pending completion or in-flight byte offer.
    this.byteDelay = 0;
    this.afterByte = 'none';
    this.setDataRequest(false);
    this.setCompletion(false);
    // Type I (0x0-0x7) leaves the controller in Type I status, where bit 1 =
    // INDEX, and so does a Force Interrupt (0xD) to an idle chip. Everything else
    // is Type II/III (bit 1 = DRQ). A Force Interrupt that stops a command leaves
    // that command's status (see forceInterrupt).
    if (hi !== 0xD) this.typeICmd = hi <= 0x7;
    this.searchCmd = -1;
    if ((hi >= 0x8 && hi <= 0xC) || hi === 0xE) {
      if (this.startSearch(cmd)) return;
    }
    this.dispatch(cmd);
  }

  private dispatch(cmd: number): void {
    const hi = cmd >> 4;
    switch (hi) {
      case 0x0: this.restore(cmd); break;
      case 0x1: this.seek(cmd); break;
      case 0x2: case 0x3: this.step(cmd, 0); break;
      case 0x4: case 0x5: this.step(cmd, +1); break;
      case 0x6: case 0x7: this.step(cmd, -1); break;
      // 1793 family: bit 3 (S) selects the side to compare for, bit 1 (C)
      // enables the comparison — see findSector. The 1770/1772 have no side
      // compare (those bits are P and h there), see hasSideCompare.
      case 0x8: case 0x9:
        this.readSectorCmd(hi === 0x9, this.hasSideCompare && (cmd & 0x02) !== 0, (cmd >> 3) & 1);
        break;
      // The address mark the sector is written with: on the 179x bit 0 (a0)
      // picks FB (0) or F8 (1); on the 1771 bits 1-0 pick FB, FA, F9 or F8.
      case 0xA: case 0xB: {
        const mark = this.is1771 ? 0xFB - (cmd & 0x03) : ((cmd & 0x01) !== 0 ? DAM_DELETED : DAM_DATA);
        this.writeSectorCmd(hi === 0xB, mark, this.hasSideCompare && (cmd & 0x02) !== 0, (cmd >> 3) & 1);
        break;
      }
      case 0xC: this.readAddress(); break;
      case 0xD: this.forceInterrupt(cmd); break;
      case 0xE: this.readTrackCmd(); break;
      case 0xF: this.writeTrackCmd(); break;
    }
  }

  // ── Type I: Restore / Seek / Step ─────────────────────────────────────
  private restore(cmd: number): void {
    if (this.driveSelected) this.headTrack[this.currentDrive] = 0;
    this.trackReg = 0;
    this.endTypeI(cmd);
  }

  private seek(cmd: number): void {
    // Datasheet: SEEK assumes the Track Register holds the head's current
    // position and issues step pulses — updating TR each time — until TR
    // equals the Data Register. So the head physically moves DR − TR tracks
    // from wherever it really is. When TR and the head agree that lands on
    // DR; when a STEP without 'u' has desynced them (see findSector), the
    // offset survives the seek, exactly as on hardware. The head can't be
    // stepped out past the track-0 stop. The track register is 8-bit; values
    // beyond the drive's cylinder count simply miss on the next data
    // command (RNF).
    const target = this.dataReg & 0xFF;
    const delta = target - this.trackReg;
    if (delta !== 0) this.stepDir = delta > 0 ? 1 : -1;
    const cur = this.headTrack[this.currentDrive];
    if (this.driveSelected) this.headTrack[this.currentDrive] = Math.min(0xFF, Math.max(0, cur + delta));
    this.trackReg = target;
    this.endTypeI(cmd);
  }

  private step(cmd: number, dir: number): void {
    if (dir !== 0) this.stepDir = dir;
    const cur = this.headTrack[this.currentDrive];
    // TR00 inhibits a further STEP OUT pulse: real hardware does not step
    // the head (or its internal position) past the physical track-0 stop —
    // it just stays there. Without this, stepping out at track 0 wraps the
    // 8-bit position to 255 instead of staying put.
    let next = (this.stepDir < 0 && cur === 0) ? 0 : (cur + this.stepDir) & 0xFF;
    if (this.driveSelected) this.headTrack[this.currentDrive] = next;
    else next = (this.trackReg + this.stepDir) & 0xFF; // no head moves; the register counts
    if (cmd & 0x10) this.trackReg = next; // 'u' update-track-register flag
    this.endTypeI(cmd);
  }

  private endTypeI(cmd: number): void {
    let s = ST_RECTYPE; // head loaded / spin-up complete
    s |= this.statusBit7();
    const wired = this.wired;
    if (wired && this.headTrack[this.currentDrive] === 0) s |= ST_TRACK0;
    if (this.protectLine) s |= ST_WRITEPROT;
    if (!wired) s |= ST_RNF;       // seek error: the head never finds TR00 or an ID
    if (wired && (cmd & 0x04)) {
      // V (verify, bit 2): the controller reads ID fields on the destination
      // track until one's track number matches the Track Register with a good
      // CRC — any ID on the track will do, not just the first. An ID that
      // matches but fails its CRC sets CRC ERROR and the search carries on.
      // Finding no good match (or no ID field at all) within the revolution
      // limit is a seek error — shares ST_RNF's bit in Type I status.
      let verified = false;
      let crcMatch = false;
      for (const sec of this.locateTrack()?.sectors ?? []) {
        if (sec.c !== this.trackReg) continue;
        // DSK convention: ST1 DE without ST2 DD is an ID-field CRC error.
        if ((sec.st1 & 0x20) && !(sec.st2 & 0x20)) { crcMatch = true; continue; }
        verified = true;
        break;
      }
      if (!verified) s |= ST_RNF | (crcMatch ? ST_CRCERR : 0);
    }
    if (this.pulseBusy) {
      // Hold BUSY for a few reads (see BUSY_PULSE_READS) so a "wait for BUSY set"
      // handshake sees it; readStatus reveals `s` once the pulse expires.
      this.busyDoneStatus = s;
      this.busyCountdown = BUSY_PULSE_READS;
      this.statusReg = s | ST_BUSY;
    } else {
      this.statusReg = s; // BUSY cleared — completes instantly (legacy model)
      // The host's NMI handler clears its busy flag when it sees the command
      // complete, so signal a completion edge here too.
      if (this.interruptDriven) this.scheduleCompletion();
      else this.setCompletion(true);
    }
  }

  // ── Type II: Read / Write sector ──────────────────────────────────────
  private locateTrack(): DskTrack | null {
    const disk = this.disks[this.currentDrive];
    if (!disk || !this.driveSelected) return null;
    const track = disk.tracks[this.headTrack[this.currentDrive]]?.[this.side] ?? null;
    // In the wrong density the data separator never locks onto an address
    // mark: the track reads as unformatted. Untagged tracks read in either.
    if (track?.encoding && (track.encoding === 'fm') !== this.singleDensity) return null;
    return track;
  }

  private base(): number { return this.statusBit7(); }

  /** Complete a command that failed before any transfer with `status`,
   *  raising the completion interrupt so an NMI-driven host stops waiting. */
  /** Called whenever the host looks at the controller (status register, or the
   *  DRQ/INTRQ lines). Enough looks without the first write byte arriving means
   *  the CPU missed the DRQ window: terminate with LOST DATA + INTRQ. */
  pollForLostData(): void {
    if (this.unreadDataPolls > 0 && this.buffer !== null && !this.writing
      && (this.statusReg & ST_BUSY) !== 0) {
      if (++this.unreadPolls < this.unreadDataPolls) return;
      this.unreadPolls = 0;
      this.buffer = null;
      this.multi = false;
      this.statusReg = this.base() | this.recFlags | ST_LOSTDATA;
      this.setCompletion(true);
      return;
    }
    if (!this.awaitingFirstByte || this.lostDataPolls <= 0) return;
    if (++this.idlePolls < this.lostDataPolls) return;
    this.awaitingFirstByte = false;
    this.formatting = false;
    this.writing = false;
    this.buffer = null;
    this.statusReg = this.base() | ST_LOSTDATA;
  }

  /** Begin the lost-data window for a write command that has just raised DRQ. */
  private awaitFirstByte(): void {
    this.awaitingFirstByte = true;
    this.idlePolls = 0;
  }

  private failCommand(status: number): void {
    const done = this.base() | status;
    if (this.pulseBusy) {
      // A real controller is BUSY while it searches for a record that is not
      // there: hold BUSY for a few reads, as a Type I command does, so a host
      // waiting for it to set (the 1581's DOS) is not left waiting forever. The
      // error bits come up when the search ends.
      this.busyDoneStatus = done;
      this.busyCountdown = BUSY_PULSE_READS;
      this.statusReg = this.base() | ST_BUSY;
    } else {
      this.statusReg = done;
    }
    if (this.interruptDriven) this.scheduleCompletion();
    else this.setCompletion(true);
  }

  /** Record-type and CRC-error (bit 3) status bits for a Type II READ of
   *  `sec`. The 179x has one record-type bit (5), set for F8 and F9 and clear
   *  for FB and FA; the 1771 reports all four marks in bits 6-5 (FB 00, FA 01,
   *  F9 10, F8 11). */
  private recordFlags(sec: DskSector): number {
    let f = 0;
    if (this.is1771) f |= (0xFB - sectorDam(sec)) << 5;
    else if (sec.st2 & 0x40) f |= ST_RECTYPE; // F8/F9 address mark
    if ((sec.st1 & 0x20) || (sec.st2 & 0x20)) f |= ST_CRCERR; // ID or data CRC error
    return f;
  }

  /**
   * Type II ID-field search: a Sector Register (R) match in the sector map
   * alone isn't enough. Real hardware always additionally compares the ID
   * field's cylinder against the Track Register (this is how a disk can
   * fail a read on a track whose physical position and TR have been
   * deliberately desynced by a STEP without the 'u' flag — a documented
   * protection technique), and — when the command's side-compare bits (S,
   * C) request it — its side against `sideExpected`. Either mismatch means
   * this ID wasn't accepted, so the caller falls through to Record Not
   * Found just as it would if no sector with that R existed at all.
   */
  private findSector(track: DskTrack, sideCompare: boolean, sideExpected: number): DskSector | null {
    const idx = track.sectorMap.get(this.sectorReg);
    if (idx === undefined) return null;
    const sec = track.sectors[idx];
    if (sec.c !== this.trackReg) return null;
    if (sideCompare && (sec.h & 1) !== sideExpected) return null;
    return sec;
  }

  private readSectorCmd(multi: boolean, sideCompare: boolean, sideExpected: number): void {
    const track = this.locateTrack();
    if (!track) { this.failCommand(ST_RNF); return; }
    this.sideCompare = sideCompare;
    this.sideExpected = sideExpected;
    const sec = this.findSector(track, sideCompare, sideExpected);
    if (!sec || noDataMark(sec)) { this.failCommand(ST_RNF); return; }
    this.buffer = this.readCopy(sec);
    this.bufPos = 0;
    this.writing = false;
    this.multi = multi;
    this.curTrack = track;
    this.recFlags = this.recordFlags(sec);
    this.statusReg = this.base() | ST_BUSY | ST_DRQ | this.recFlags;
    this.latch(false);
    if (this.interruptDriven) this.scheduleByte('next');
  }

  private markWritten(sec: DskSector): void {
    // The write lays down a new mark, data and CRC, so a data field that was
    // missing or bad is good again. The ID field, and an error in it (ST1 DE
    // without ST2 DD), stay as they were.
    if (sec.st2 & ST2_DATA_CRC) { sec.st1 &= ~ST1_CRC; sec.st2 &= ~ST2_DATA_CRC; }
    if (noDataMark(sec)) { sec.st1 &= ~ST1_NO_MARK; sec.st2 &= ~ST2_NO_DATA_MARK; }
    setSectorDam(sec, this.writeMark);
    // The data field and its CRC are written afresh.
    if (sec.st1 & sec.st2 & 0x20) { sec.st1 &= ~0x20; sec.st2 &= ~0x20; }
    sec.copies = undefined;
    this.dirty[this.currentDrive] = true;
  }

  private writeSectorCmd(multi: boolean, mark: number, sideCompare: boolean, sideExpected: number): void {
    if (this.protectLine) { this.failCommand(ST_WRITEPROT); return; }
    const track = this.locateTrack();
    if (!track) { this.failCommand(ST_RNF); return; }
    this.sideCompare = sideCompare;
    this.sideExpected = sideExpected;
    const sec = this.findSector(track, sideCompare, sideExpected);
    if (!sec) { this.failCommand(ST_RNF); return; }
    // Multi-sector writes reuse this mark. The clocked interface opens
    // the write gate only when the host supplies the first byte.
    this.writeMark = mark;
    if (this.deferWriteMark) this.pendingWrite = sec;
    else this.markWritten(sec);
    this.buffer = sec.data;      // written into the image in place
    this.bufPos = 0;
    this.writing = true;
    this.multi = multi;
    this.curTrack = track;
    this.statusReg = this.base() | ST_BUSY | ST_DRQ;
    this.latch(true);
    this.awaitFirstByte();
    if (this.interruptDriven) this.scheduleByte('next');
  }

  private finishRead(): void {
    // READ ADDRESS has handed over its CRC bytes, and READ TRACK checks none.
    const tail = this.lastCommand >= 0xC0 ? 1 : READ_TAIL_BYTES;
    if (this.interruptDriven) { this.scheduleByte('readDone', tail); return; }
    this.completeRead();
  }

  private completeRead(): void {
    if (this.multi) {
      if (this.advanceSector(false)) {
        if (this.interruptDriven) this.scheduleByte('next');
        return;
      }
      this.endMulti();
      return;
    }
    this.buffer = null;
    this.statusReg = this.base() | this.recFlags;
    this.setCompletion(true);
  }

  private finishWrite(): void {
    if (this.interruptDriven) { this.scheduleByte('writeDone', WRITE_TAIL_BYTES); return; }
    this.completeWrite();
  }

  private completeWrite(): void {
    if (this.multi) {
      if (this.advanceSector(true)) {
        if (this.interruptDriven) this.scheduleByte('next');
        return;
      }
      this.endMulti();
      return;
    }
    this.buffer = null;
    this.statusReg = this.base();
    this.setCompletion(true);
  }

  /**
   * A multi-sector command has run out of sectors. The hardware searches for
   * R+1's ID field for up to five revolutions, and failing to find it ends the
   * command in RECORD NOT FOUND, not a silent stop. A host that counts the bytes
   * sends Force Interrupt during that search, and the Osborne 1's ROM then
   * checks the status for errors, so with `pulseBusy` the search is there to
   * interrupt.
   */
  private endMulti(): void {
    this.buffer = null;
    if (this.pulseBusy && !this.interruptDriven) { this.failCommand(ST_RNF); return; }
    this.statusReg = this.base() | ST_RNF;
    this.setCompletion(true);
  }

  /** Multi-sector continuation: bump R and load the next sector if present. */
  private advanceSector(writing: boolean): boolean {
    this.sectorReg = (this.sectorReg + 1) & 0xFF;
    const sec = this.curTrack ? this.findSector(this.curTrack, this.sideCompare, this.sideExpected) : null;
    if (this.curTrack && sec && (writing || !noDataMark(sec))) {
      if (writing) {
        if (this.deferWriteMark) this.pendingWrite = sec;
        else this.markWritten(sec);
        this.buffer = sec.data;
        this.recFlags = 0;
      } else {
        this.buffer = this.readCopy(sec);
        this.recFlags = this.recordFlags(sec);
      }
      this.bufPos = 0;
      this.writing = writing;
      this.statusReg = this.base() | ST_BUSY | ST_DRQ | (writing ? 0 : this.recFlags);
      this.latch(writing);
      return true;
    }
    return false;
  }

  private readCopy(sector: DskSector): Uint8Array {
    const copies = sector.copies;
    if (!copies || copies.length < 2) return sector.data;
    return copies[Math.floor(Math.random() * copies.length)];
  }

  // ── Type III: Read address / Read track / Write track ─────────────────
  private readAddress(): void {
    const track = this.locateTrack();
    if (!track || track.sectors.length === 0) { this.failCommand(ST_RNF); return; }
    // Real hardware returns whichever ID field the head next encounters as
    // the disk spins, not always the first one on the track — repeated
    // READ ADDRESS calls walk the track sequentially and wrap at the index
    // pulse. Clamp defensively in case the current track is shorter than
    // wherever rotation last left off (e.g. after switching tracks).
    if (this.addressRotation >= track.sectors.length) this.addressRotation = 0;
    const sec = track.sectors[this.addressRotation];
    this.addressRotation = (this.addressRotation + 1) % track.sectors.length;
    // 6-byte ID: track, side, sector, size code, CRC hi, CRC lo. The CRC bytes are
    // zeros unless the host asked for the real ones; with them on, an ID whose CRC
    // is bad on the image (ST1 DE without ST2 DD) reads back a CRC that does not
    // match. Either way the command ends with CRC ERROR for such an ID.
    const idBad = (sec.st1 & 0x20) !== 0 && (sec.st2 & 0x20) === 0;
    const id = [sec.c, sec.h, sec.r, sec.n];
    let crc = 0;
    if (this.addressCrc) {
      crc = crcCcitt(this.singleDensity ? [0xFE, ...id] : [0xA1, 0xA1, 0xA1, 0xFE, ...id]);
      if (idBad) crc ^= 0xFFFF;
    }
    this.buffer = Uint8Array.from([...id, crc >> 8, crc & 0xFF]);
    this.bufPos = 0;
    this.writing = false;
    this.multi = false;
    this.sectorReg = sec.c; // datasheet: track value lands in the sector reg
    // Type III READ ADDRESS status: bit 3 is the ID field's CRC; bits 5 and 6
    // are always 0 (no record type, no write protect). Reset recFlags so a
    // deleted mark or data CRC error from an earlier READ SECTOR does not
    // leak into this command's completion status.
    this.recFlags = idBad ? ST_CRCERR : 0;
    this.statusReg = this.base() | ST_BUSY | ST_DRQ;
    if (this.interruptDriven) this.scheduleByte('next');
  }

  private readTrackCmd(): void {
    // Rarely used; serve the concatenated sector data of the track. A track
    // with no sectors would otherwise build a zero-length buffer: readData()
    // indexes it once anyway, handing the CPU `undefined` in A instead of a
    // byte. Report RNF instead, matching readAddress's existing convention
    // for the same "track present but nothing on it" case.
    const track = this.locateTrack();
    if (!track || track.sectors.length === 0) { this.failCommand(ST_RNF); return; }
    const total = track.sectors.reduce((n, s) => n + s.data.length, 0);
    const buf = new Uint8Array(total);
    let off = 0;
    for (const s of track.sectors) { buf.set(s.data, off); off += s.data.length; }
    this.buffer = buf;
    this.recFlags = 0;   // READ TRACK status: bits 3 and 5 are always 0
    this.bufPos = 0;
    this.writing = false;
    this.multi = false;
    this.statusReg = this.base() | ST_BUSY | ST_DRQ;
    if (this.interruptDriven) this.scheduleByte('next');
  }

  private writeTrackCmd(): void {
    if (this.protectLine) { this.failCommand(ST_WRITEPROT); return; }
    // Begin parsing the MFM byte stream the CPU writes (ID marks 0xFE, data
    // marks 0xFB/0xF8, CRC request 0xF7). We rebuild standard sectors from it.
    this.formatting = true;
    this.fmtState = 'idle';
    this.fmtId = [];
    this.fmtSectors = [];
    this.fmtPending = null;
    // The turn of the disk, or a budget so a malformed stream still terminates.
    this.fmtBytesLeft = this.trackBytes ? this.trackBytes >> (this.singleDensity ? 1 : 0) : 8192;
    this.statusReg = this.base() | ST_BUSY | ST_DRQ;
    this.awaitFirstByte();
    if (this.interruptDriven) this.scheduleByte('next');
  }

  private formatByte(b: number): void {
    if (this.trackBytes && b === 0xF7 && this.fmtState === 'idle') this.fmtBytesLeft--;
    if (--this.fmtBytesLeft <= 0) { this.finishFormat(); return; }
    switch (this.fmtState) {
      case 'idle':
        if (b === 0xFE) { this.fmtState = 'id'; this.fmtId = []; }
        else if (b >= 0xF8 && b <= 0xFB) {
          // In single density F8-FB are all data address marks; MFM has
          // only FB and F8.
          if (this.fmtPending && (this.singleDensity || b === 0xFB || b === 0xF8)) {
            setSectorDam(this.fmtPending, b);
            this.fmtDataLeft = this.fmtPending.data.length;
            this.fmtState = 'data';
          }
        }
        break;
      case 'id':
        this.fmtId.push(b);
        if (this.fmtId.length >= 4) {
          const [c, h, r, n] = this.fmtId;
          this.fmtPending = { c, h, r, n, st1: 0, st2: 0, data: new Uint8Array(128 << (n & 7)) };
          this.fmtState = 'idle';
        }
        break;
      case 'data':
        if (this.fmtPending) {
          const sec = this.fmtPending;
          sec.data[sec.data.length - this.fmtDataLeft] = b;
        }
        if (--this.fmtDataLeft <= 0) {
          if (this.fmtPending) this.fmtSectors.push(this.fmtPending);
          this.fmtPending = null;
          this.fmtState = 'idle';
          // Finalise once a full track's worth of sectors has arrived.
          if (!this.trackBytes && this.fmtSectors.length >= this.formatSectorsPerTrack) this.finishFormat();
        }
        break;
    }
    // Request the next byte unless a finish was scheduled above.
    if (this.formatting && this.afterByte === 'none' && this.interruptDriven) {
      this.scheduleByte('next');
    }
  }

  private finishFormat(): void {
    if (this.interruptDriven) { this.scheduleByte('formatDone'); return; }
    this.applyFormat();
  }

  private applyFormat(): void {
    this.formatting = false;
    const disk = this.disks[this.currentDrive];
    const cyl = this.headTrack[this.currentDrive];
    if (disk && this.fmtSectors.length > 0) {
      const sectorMap = new Map<number, number>();
      this.fmtSectors.forEach((s, i) => sectorMap.set(s.r, i));
      const track: DskTrack = {
        sectors: this.fmtSectors, sectorMap, gap3: 82, filler: 0xE5,
        encoding: this.singleDensity ? 'fm' : 'mfm',
      };
      // Grow the cylinder array if the disk image is shorter than this track.
      while (disk.tracks.length <= cyl) disk.tracks.push([]);
      const sides = disk.tracks[cyl];
      sides[this.side] = track;
      disk.numTracks = Math.max(disk.numTracks, cyl + 1);
      disk.numSides = Math.max(disk.numSides, this.side + 1);
      this.dirty[this.currentDrive] = true;
      this.formattedUnit = this.currentDrive;
    }
    this.buffer = null;
    this.statusReg = this.base();
    this.setCompletion(true);
  }

  // ── Type IV: Force interrupt ──────────────────────────────────────────
  /** Force Interrupt. Bit 3 (I3) asks for an interrupt at once; with no
   *  condition bits it ends the command without one. The FD179x data sheet: if a
   *  command is under execution "the Busy status bit is reset, and the rest of
   *  the status bits are unchanged"; only when there is none does the status turn
   *  into a Type I command's. DRQ goes with the transfer it was asking for. */
  private forceInterrupt(cmd: number): void {
    const running = (this.statusReg & ST_BUSY) !== 0;
    this.buffer = null;
    this.formatting = false;
    this.byteDelay = 0;
    this.afterByte = 'none';
    this.setDataRequest(false);
    this.setCompletion(false);
    if (running) {
      this.statusReg &= ~(ST_BUSY | (this.typeICmd ? 0 : ST_DRQ));
    } else {
      this.typeICmd = true;
      let s = this.base();
      if (this.wired && this.headTrack[this.currentDrive] === 0) s |= ST_TRACK0;
      if (this.protectLine) s |= ST_WRITEPROT;
      this.statusReg = s;
    }
    // D0 cancels the transfer silently. Only I3 requests an immediate edge.
    if (cmd & 0x08) {
      if (this.interruptDriven) this.scheduleCompletion();
      else this.setCompletion(true);
    }
  }

  private latch(writing: boolean): void {
    this.latchFrames = LATCH_FRAMES;
    this.latchWriting = writing;
    this.latchSector = this.sectorReg;
  }

  // ── Snapshot state ────────────────────────────────────────────────────
  /**
   * The registers, head positions and any command in flight, down to the byte
   * a transfer has reached. The disks themselves are the owner's to save (they
   * are media); a sector being written in place is recorded by where it sits
   * on the disk, so a restore with the same disks mounted first writes into
   * the restored image. Drive wiring and settings (write protect, force
   * ready, connected drives, the BUSY pulse) are not state.
   */
  saveState(w: StateSink): void {
    w.u8(this.statusReg); w.u8(this.trackReg); w.u8(this.sectorReg); w.u8(this.dataReg);
    w.u8(this.currentDrive); w.u8(this.side); w.bool(this.motorOn);
    w.i32(this.stepDir);
    for (let u = 0; u < 4; u++) w.u8(this.headTrack[u]);
    for (let u = 0; u < 4; u++) { w.u8(this.flipSide[u]); w.bool(this.dirty[u]); }
    w.bool(this.typeICmd); w.u8(this.indexCounter);
    w.u8(this.busyCountdown); w.u8(this.busyDoneStatus);
    w.u8(this.formatSectorsPerTrack);
    w.bool(this.awaitingFirstByte); w.u32(this.idlePolls);
    w.i32(this.formattedUnit);

    // The transfer buffer: 0 none, 1 a sector of the current drive's disk
    // written in place, 2 a detached copy.
    const buf = this.buffer;
    const where = this.writing && buf !== null ? this.locateSectorData(buf) : null;
    if (buf === null) {
      w.u8(0);
    } else if (where) {
      w.u8(1); w.u8(where[0]); w.u8(where[1]); w.u16(where[2]);
    } else {
      w.u8(2); w.bytes(buf);
    }
    w.u32(this.bufPos); w.bool(this.writing); w.bool(this.multi);
    const cur = locateTrack(this.disks[this.currentDrive], this.curTrack);
    w.bool(cur !== null);
    if (cur) { w.u8(cur[0]); w.u8(cur[1]); }
    w.u8(this.recFlags); w.bool(this.writeMark === DAM_DELETED || this.writeMark === 0xF9);
    w.bool(this.sideCompare); w.u8(this.sideExpected);
    w.u16(this.addressRotation);
    w.bool(this.completionIrq); w.bool(this.dataRequest); w.bool(this.irqLevel);
    // A running ID search keeps its command in the phase string.
    w.i32(this.byteDelay); w.str(this.afterByte === 'search' ? `search ${this.searchCmd}` : this.afterByte);

    w.bool(this.formatting); w.str(this.fmtState);
    w.u8(this.fmtId.length); for (const b of this.fmtId) w.u8(b);
    w.u16(this.fmtSectors.length); for (const sec of this.fmtSectors) writeDskSector(w, sec);
    w.u32(this.fmtDataLeft);
    w.bool(this.fmtPending !== null); if (this.fmtPending) writeDskSector(w, this.fmtPending);
    w.i32(this.fmtBytesLeft);

    w.u8(this.latchFrames); w.bool(this.latchWriting); w.u8(this.latchSector);
    w.u8(this.motorFrames);
    w.bool(this.singleDensity);
  }

  /** Restore what {@link saveState} wrote. Mount the disks first: a transfer
   *  in flight finds its track and sector in them. */
  loadState(r: StateSource): void {
    this.statusReg = r.u8(); this.trackReg = r.u8(); this.sectorReg = r.u8(); this.dataReg = r.u8();
    this.currentDrive = r.u8() & 3; this.side = r.u8() & 1; this.motorOn = r.bool();
    this.stepDir = r.i32() < 0 ? -1 : 1;
    for (let u = 0; u < 4; u++) this.headTrack[u] = r.u8();
    for (let u = 0; u < 4; u++) { this.flipSide[u] = r.u8(); this.dirty[u] = r.bool(); }
    this.typeICmd = r.bool(); this.indexCounter = r.u8();
    this.busyCountdown = r.u8(); this.busyDoneStatus = r.u8();
    this.formatSectorsPerTrack = r.u8();
    this.awaitingFirstByte = r.bool(); this.idlePolls = r.u32();
    this.unreadPolls = 0;   // not saved: the wait for an unread byte starts over
    this.formattedUnit = r.i32();

    const kind = r.u8();
    let buf: Uint8Array | null = null;
    if (kind === 1) {
      const cyl = r.u8(), side = r.u8(), idx = r.u16();
      buf = trackAt(this.disks[this.currentDrive], cyl, side)?.sectors[idx]?.data ?? null;
      // The disk it was writing to is not mounted: finish into a scratch copy.
      if (buf === null) buf = new Uint8Array(0x400);
    } else if (kind === 2) {
      buf = r.bytes(1 << 16);
    } else if (kind !== 0) {
      throw new Error('Snapshot is corrupt (WD179x buffer)');
    }
    this.buffer = buf;
    this.bufPos = r.u32(); this.writing = r.bool(); this.multi = r.bool();
    this.curTrack = r.bool() ? trackAt(this.disks[this.currentDrive], r.u8(), r.u8()) : null;
    this.recFlags = r.u8();
    this.writeMark = r.bool() ? DAM_DELETED : DAM_DATA;
    // The stream keeps only deleted-or-not; a write in flight laid its mark
    // on the sector up front, so the 1771's FA/F9 come back from there.
    this.pendingWrite = null;
    if (kind === 1 && this.writing && buf !== null) {
      const sec = this.curTrack?.sectors.find(x => x.data === buf);
      // A clocked writer waiting for byte zero has not committed its new
      // mark yet. Keep the command's mark and re-arm the deferred write.
      if (this.deferWriteMark && this.bufPos === 0) this.pendingWrite = sec ?? null;
      else if (sec) this.writeMark = sectorDam(sec);
    }
    this.sideCompare = r.bool(); this.sideExpected = r.u8();
    this.addressRotation = r.u16();
    this.completionIrq = r.bool(); this.dataRequest = r.bool(); this.irqLevel = r.bool();
    this.byteDelay = r.i32();
    let after = r.str();
    this.searchCmd = -1;
    const search = /^search (\d+)$/.exec(after);
    if (search) { after = 'search'; this.searchCmd = Number(search[1]) & 0xFF; }
    if (!['none', 'next', 'readDone', 'writeDone', 'formatDone', 'complete', 'search'].includes(after)) {
      throw new Error('Snapshot is corrupt (WD179x phase)');
    }
    this.afterByte = after as WD179x['afterByte'];

    this.formatting = r.bool();
    const fmt = r.str();
    if (fmt !== 'idle' && fmt !== 'id' && fmt !== 'data') throw new Error('Snapshot is corrupt (WD179x format)');
    this.fmtState = fmt;
    this.fmtId = [];
    for (let n = r.u8(); n > 0; n--) this.fmtId.push(r.u8());
    this.fmtSectors = [];
    for (let n = r.u16(); n > 0; n--) this.fmtSectors.push(readDskSector(r));
    this.fmtDataLeft = r.u32();
    this.fmtPending = r.bool() ? readDskSector(r) : null;
    this.fmtBytesLeft = r.i32();

    this.latchFrames = r.u8(); this.latchWriting = r.bool(); this.latchSector = r.u8();
    this.motorFrames = r.u8();
    // Restored as it was: a search in flight goes on as saved.
    this._singleDensity = r.bool();
  }

  /** [cylinder, side, sector index] of the current drive's sector whose data
   *  array is `data`, or null. */
  private locateSectorData(data: Uint8Array): [number, number, number] | null {
    const disk = this.disks[this.currentDrive];
    if (!disk) return null;
    for (let cyl = 0; cyl < disk.tracks.length; cyl++) {
      const sides = disk.tracks[cyl];
      if (!sides) continue;
      for (let side = 0; side < sides.length; side++) {
        const idx = sides[side]?.sectors.findIndex(sec => sec.data === data) ?? -1;
        if (idx >= 0) return [cyl, side, idx];
      }
    }
    return null;
  }
}
