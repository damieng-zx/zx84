/**
 * Native SIO fast path for the Atari disk drives and program recorder.
 *
 * The real OS implements SIO in software: a deferred VBI clocks bytes through
 * POKEY's serial port bit by bit and samples the command/ready lines. That is
 * faithful but painfully slow, and it is also the piece that hangs when no
 * device answers. This module services the DCB at $0300 directly when the CPU
 * reaches SIOV, before the bit-level routine runs:
 *
 *   D1: ($31) and D2: ($32), the drives of the fitted model (drive-models.ts):
 *     STATUS ($53)          the four-byte status block
 *     READ ($52)            one sector into the buffer
 *     WRITE ($57) / PUT ($50) one sector from the buffer
 *     FORMAT ($21)          accepted without rewriting the image
 *     FORMAT ENHANCED ($22) the same, on drives that have it (not the 810)
 *     READ/WRITE PERCOM ($4E/$4F)  the XF551's configuration block
 *   C: ($60), the 410/1010 program recorder (cassette.ts):
 *     READ ($52)            the next record frame the tape reaches
 *     WRITE ($57 or $50)    one record frame to the recording
 *
 * With `cassetteFastPath` off, cassette reads are left to the OS, which then
 * reads the tape bit by bit through POKEY in real time, as it does on the
 * real machine. Cassette writes are served here either way.
 *
 * Programs that skip the OS and drive POKEY's serial port themselves reach
 * the disk drives through the bit-level bus instead (sio-bus.ts); both paths
 * share the drives' command set in sio-disk.ts.
 *
 * Status codes are the ones a real device produces: 1 for success, 138
 * (timeout) when nothing answers or the tape has run out, 139 (NAK) for a
 * command the device does not support, 143 for a tape checksum error, and
 * 144 (device error) when a drive answers but fails: a density it cannot
 * read, a write-protected disk, a missing sector.
 *
 * An empty drive is treated as switched off, so it times out. A real drive
 * that is on with no disk answers every boot attempt with an error and the
 * OS prints BOOT ERROR forever, which is why owners switched it off.
 *
 * The handler then returns as the OS routine does: the status in Y (and in
 * DSTATS and STATUS), with N set for an error so callers can `BMI`, from the
 * `JSR` that reached SIOV. The rest of what the routine leaves behind and a
 * program can come to rely on is left too: interrupts enabled, POKEY set up to
 * receive with its channels silent, timer 1 running, and the buffer pointer,
 * checksum, frame flags and shadow registers in RAM (`leave`).
 *
 * Calls whose outcome depends on the OS running its own transfer, a byte per
 * interrupt over many frames, are not served here (`claims`).
 *
 * The trap sits on SIOV ($E459), the published OS vector every revision
 * keeps. Its target is not stable: the 400/800 OS jumps to $E959, the XL OS
 * to its parallel-bus handler at $C933 first, which never reaches $E959.
 */

import { FLAG_C, FLAG_D, FLAG_I, FLAG_N, FLAG_Z } from '@/cores/m6502.ts';
import { sioChecksum } from '@/media/tape/atari-cas.ts';
import type { AtariMachine } from './atari-machine.ts';
import {
  CMD_PUT, CMD_READ, CMD_VERIFY, CMD_WRITE, SIO_CHECKSUM, SIO_DEVICE_ERROR, SIO_NAK, SIO_OK, SIO_TIMEOUT, SioDisks,
} from './sio-disk.ts';

/** SIOV, the OS's SIO vector. */
export const SIO_ENTRY = 0xe459;

const DCB = 0x0300;
/** OS zero-page copy of the last SIO status. */
const STATUS = 0x0030;

// The rest of the OS's variables, by the names its listing gives them.
/** Shadow of IRQEN. */
const POKMSK = 0x0010;
/** Zero once BREAK has been pressed. */
const BRKKEY = 0x0011;
/** Running checksum of the frame being moved. */
const CHKSUM = 0x0031;
/** Where the next byte of the frame goes, and the end of the buffer. */
const BUFRLO = 0x0032;
const BFENLO = 0x0034;
/** Every data byte of the frame is in: the next one is its checksum. */
const BUFRFL = 0x0038;
/** The frame is in, checksum and all. */
const RECVDN = 0x0039;
/** The frame has gone out, and before that its checksum has been sent. */
const XMTDON = 0x003a;
const CHKSNT = 0x003b;
/** The frame has no checksum: the drive's one-byte answers. */
const NOCKSM = 0x003c;
/** Set while SIO runs, to keep the vertical blank's second stage out. */
const CRITIC = 0x0042;
/** Serial input ready, output needed and output complete; and every IRQ. */
const SERIAL_VECTORS = [0x020a, 0x020c, 0x020e, 0x0216] as const;
/** System timer 1 (frames left) and the routine it calls at zero. */
const CDTMV1 = 0x0218;
const CDTMA1 = 0x0226;
/** Shadow of SKCTL. */
const SSKCTL = 0x0232;
/** The byte after the one the drive's ACK, NAK, COMPLETE or ERROR lands in. */
const RESPONSE_END = 0x023f;
/** XL: a bit for each parallel bus device, all offered a call before SIO. */
const PDVMSK = 0x0247;
/** Rate the last tape record was measured at, as AUDF3 and AUDF4. */
const CBAUDL = 0x02ee;
/** Set while reading the recorder. */
const CASFLG = 0x030f;
/** Cleared when timer 1 runs out. */
const TIMFLG = 0x0317;

/** LDA #0 / STA TIMFLG / RTS: the OS's timer 1 routine. */
const CLEAR_TIMFLG = [0xa9, 0x00, 0x8d, 0x17, 0x03, 0x60] as const;

// Hardware registers.
const AUDF3 = 0xd204;
const AUDF4 = 0xd206;
const AUDCTL = 0xd208;
const SKRES = 0xd20a;
const IRQEN = 0xd20e;
const SKCTL = 0xd20f;
/** PACTL drives the recorder's motor and PBCTL the bus's COMMAND line, both
 *  on when low. */
const PACTL = 0xd302;
const PBCTL = 0xd303;
/** The OS's two settings for them: C2 driven low, C2 driven high. */
const C2_LOW = 0x34;
const C2_HIGH = 0x3c;

/** The one-byte answers a drive gives a command. */
const SIO_COMPLETE = 0x43;
const SIO_ERROR = 0x45;
const SIO_NAK_BYTE = 0x4e;

/** DSTATS on entry: the computer sends a data frame, or receives one. The OS
 *  goes by these bits alone, whatever the command. */
const DSTATS_SEND = 0x80;
const DSTATS_RECEIVE = 0x40;

/** POKMSK without the three serial interrupts. */
const NOT_SERIAL_IRQS = 0xc7;
/** Frames the OS waits for an ACK. */
const ACK_FRAMES = 2;
/** AUDCTL for serial work: channel 3 at 1.79 MHz, linked with channel 4. */
const AUDCTL_SERIAL = 0x28;
/** SKCTL bits 3-6 to receive, and to send two-tone to the recorder. */
const SKCTL_RECEIVE = 0x10;
const SKCTL_RECORD = 0x28;
/** AUDF3 for 19200 baud (with AUDF4 zero). */
const AUDF3_19200 = 0x28;
/** AUDF3 and AUDF4 for the recorder's 600 baud, and its mark and space tones. */
const TAPE_WRITE_AUDF = [0x05, 0x07, 0xcc, 0x05] as const;

export { SIO_OK, SIO_TIMEOUT, SIO_NAK, SIO_CHECKSUM, SIO_DEVICE_ERROR };

const DEVICE_CASSETTE = 0x60;

/**
 * Which way a recorder call moves data. The OSes disagree on the write
 * command byte (the Atari OS writes with $57, AltirraOS with $50), so both are
 * accepted. A command the
 * recorder does not know is judged by the DCB's direction bits instead, as a
 * loader with its own command byte would expect: DSTATS bit 6 means the
 * computer receives (a read), bit 7 that it sends (a write).
 */
export function recorderDirection(dstats: number, command: number): 'read' | 'write' | null {
  if (command === CMD_READ) return 'read';
  if (command === CMD_WRITE || command === CMD_PUT) return 'write';
  if (dstats & 0x40) return 'read';
  if (dstats & 0x80) return 'write';
  return null;
}

/** How a served call ended, for what the OS's routine would leave behind. */
interface Ending {
  status: number;
  /** The drive's last word on the bus ('N', 'C' or 'E'), or 0 for silence. */
  answer: number;
  /** Bytes of a data frame that reached the buffer, or -1 when the call never
   *  got as far as receiving one. */
  stored: number;
  /** Checksum of those bytes. */
  sum: number;
  /** The OS gave up waiting: timer 1 ran out. */
  timedOut: boolean;
}

function ending(status: number, answer: number, stored = -1, sum = 0): Ending {
  return { status, answer, stored, sum, timedOut: status === SIO_TIMEOUT };
}

/**
 * Data bytes the OS moves for a DCB's buffer and length. Its interrupt handler
 * moves a byte, steps the pointer, and only then compares it with the end of
 * the buffer in 16 bits: so a length of zero, or a buffer that runs past
 * $FFFF, moves one byte.
 */
function frameBytes(buffer: number, length: number): number {
  return length === 0 || buffer + length > 0xffff ? 1 : length;
}

/**
 * True when a buffer lies over memory the OS's routine is using while the
 * bytes move: its zero page and stack, the interrupt vectors and timers up to
 * DRETRY ($02BD), the DCB and SIO's own variables behind it, or the hardware
 * registers. DVSTAT ($02EA), where a drive's status goes, is clear of them.
 */
function bufferInUse(buffer: number, count: number): boolean {
  const end = buffer + count;
  return buffer < 0x02be || (buffer < 0x0320 && end > 0x0300) || (buffer < 0xd800 && end > 0xd000);
}

export class AtariSio {
  /** Serve cassette reads whole (instant loading). */
  cassetteFastPath = true;
  /** The drives' command set, shared with the bit-level bus (sio-bus.ts). */
  readonly disks: SioDisks;

  constructor(private readonly m: AtariMachine) {
    this.disks = new SioDisks(m);
  }

  /**
   * True when the call waiting at SIOV is one this fast path serves. Left to
   * the OS's own routine, which then runs over the bit-level bus, are the
   * calls it would answer in another way than the device alone decides:
   *
   *   - BREAK is pending: it gives up with status 128
   *   - the 6502 is in decimal mode: its device number and checksums go wrong
   *   - a program has put its own code on a serial interrupt, to see or change
   *     each byte (a loader's progress bar, a decoder)
   *   - an XL has a parallel bus device, which may take the call
   *   - the DCB's direction bits do not match the command: it goes by the bits
   *   - a write's length is not the sector's: how long the OS goes on
   *     repeating the command differs between revisions
   *   - the buffer covers what the routine itself is using
   *
   * Where the OS's routine would never return the call is served: before the OS
   * has set its interrupt vectors, with interrupts masked, or with the vertical
   * blank off while it waits on a timer.
   */
  claims(): boolean {
    const mem = this.m.memory;
    const ddevic = mem.readByte(DCB + 0x00);
    const command = mem.readByte(DCB + 0x02);
    const direction = mem.readByte(DCB + 0x03) & (DSTATS_SEND | DSTATS_RECEIVE);
    const recorder = ddevic === DEVICE_CASSETTE ? recorderDirection(direction, command) : null;
    if (recorder === 'read' && !this.cassetteFastPath) return false;
    if (SERIAL_VECTORS.every(vector => this.word(vector) === 0)) return true;

    if (mem.readByte(BRKKEY) === 0) return false;
    if ((this.m.cpu.p & FLAG_D) !== 0) return false;
    if (mem.xl && mem.readByte(PDVMSK) !== 0) return false;
    for (const vector of SERIAL_VECTORS) if (this.hooked(vector)) return false;

    const buffer = this.word(DCB + 0x04);
    const length = this.word(DCB + 0x08);
    const count = frameBytes(buffer, length);

    if (ddevic === DEVICE_CASSETTE) {
      // The OS writes the recorder when DSTATS bit 7 is set and else reads it.
      const osWay = (direction & DSTATS_SEND) !== 0 ? 'write' : 'read';
      if (recorder !== osWay) return false;
      return !bufferInUse(buffer, count);
    }

    const device = (ddevic + mem.readByte(DCB + 0x01) - 1) & 0xff;
    // Silence and a refused command end the call before any data moves.
    if (!this.disks.present(device)) return true;
    const need = this.disks.inputLength(device, command, this.word(DCB + 0x0a));
    if (need < 0) return true;
    if (need > 0) return direction === DSTATS_SEND && count === need && !bufferInUse(buffer, count);
    if (command === CMD_VERIFY) return direction === 0;
    return direction === DSTATS_RECEIVE && !bufferInUse(buffer, count);
  }

  /** True when an interrupt vector has been pointed away from the OS ROM.
   *  Zero is one the OS has not set up. */
  private hooked(vector: number): boolean {
    const target = this.word(vector);
    if (target === 0) return false;
    return target < this.m.memory.osBase || (target >= 0xd000 && target < 0xd800);
  }

  /** Service the DCB at $0300 and return from the SIO call. */
  handle(): void {
    const mem = this.m.memory;
    // DDEVIC + DUNIT - 1 is the bus ID, as the OS's own SIO forms it (D2: is
    // DDEVIC $31, DUNIT 2). The cassette is recognised by DDEVIC alone.
    const ddevic = mem.readByte(DCB + 0x00);
    const device = (ddevic + mem.readByte(DCB + 0x01) - 1) & 0xff;
    const command = mem.readByte(DCB + 0x02);
    const buffer = this.word(DCB + 0x04);
    const length = this.word(DCB + 0x08);
    const aux = this.word(DCB + 0x0a);
    // DSTATS holds the transfer direction on entry; the status replaces it below.
    const dstats = mem.readByte(DCB + 0x03);
    // DTIMLO counts 64 frames a step.
    const timeout = mem.readByte(DCB + 0x06) * 64;

    let end: Ending;
    if (ddevic === DEVICE_CASSETTE) {
      const direction = recorderDirection(dstats, command);
      end = this.cassette(direction, buffer, length);
      this.leaveRecorder(end, direction === 'write', buffer, length, timeout, aux);
    } else {
      end = this.disk(device, command, buffer, length, aux);
      this.leaveDrive(end, buffer, length, timeout);
    }
    this.leave(end.status);
    this.returnFromSio();
  }

  // ── Disk drives ──────────────────────────────────────────────────────────

  private disk(device: number, command: number, buffer: number, length: number, sector: number): Ending {
    const drives = this.disks;
    if (!drives.present(device)) return ending(SIO_TIMEOUT, 0);
    const need = drives.inputLength(device, command, sector);
    if (need < 0) return ending(SIO_NAK, SIO_NAK_BYTE);

    // The data frame of a write-type command comes from the DCB's buffer.
    let input: Uint8Array | null = null;
    if (need > 0) {
      // A data frame of the wrong length is not what the drive expects: a short
      // one leaves it waiting for the rest, a long one puts a data byte where
      // the checksum goes. It NAKs that, but the OS takes any answer to a data
      // frame for an ACK and waits for a COMPLETE, so both calls time out.
      if (frameBytes(buffer, length) !== need) return ending(SIO_TIMEOUT, 0);
      input = new Uint8Array(need);
      for (let i = 0; i < need; i++) input[i] = this.m.memory.readByte((buffer + i) & 0xffff);
    }
    const status = drives.run(device, command, sector, input);
    if (status === SIO_TIMEOUT) return ending(status, 0);
    if (status === SIO_NAK) return ending(status, SIO_NAK_BYTE);
    if (status === SIO_OK) {
      const reply = drives.reply;
      return reply ? this.receive(reply, buffer, length) : ending(status, SIO_COMPLETE);
    }
    // After an ERROR the OS still takes in the data frame a read-type command
    // is owed, and reports the error whatever becomes of the frame.
    const owed = drives.errorFrameLength(device, command, sector);
    if (owed === 0) return ending(status, SIO_ERROR);
    const end = this.receive(new Uint8Array(owed), buffer, length);
    end.status = status;
    end.answer = SIO_ERROR;
    return end;
  }

  /**
   * Take a drive's data frame into the buffer. The OS stores as many bytes as
   * the DCB asks for and takes the next as the checksum. A drive that sends
   * more leaves a data byte in the checksum's place (nearly always a checksum
   * error); one that sends fewer has its checksum stored as data, and is never
   * heard from again (timeout). DBYT is left as the caller set it.
   */
  private receive(data: Uint8Array, buffer: number, length: number): Ending {
    const want = frameBytes(buffer, length);
    if (want > data.length) {
      this.copyIn(buffer, data, data.length);
      const sum = sioChecksum(data);
      this.m.memory.writeByte((buffer + data.length) & 0xffff, sum);
      return ending(SIO_TIMEOUT, SIO_COMPLETE, data.length + 1, sioChecksum(new Uint8Array([sum, sum])));
    }
    this.copyIn(buffer, data, want);
    const sum = sioChecksum(data, want);
    const good = want === data.length || data[want] === sum;
    return ending(good ? SIO_OK : SIO_CHECKSUM, SIO_COMPLETE, want, sum);
  }

  // ── Program recorder ─────────────────────────────────────────────────────

  private cassette(direction: 'read' | 'write' | null, buffer: number, length: number): Ending {
    const tape = this.m.cassette;
    if (direction === 'read') {
      // A drive that never answered leaves NOCKSM set, and only the end of a
      // frame clears it: the first record after that goes unchecked.
      const unchecked = this.m.memory.readByte(NOCKSM) !== 0;
      if (!tape.loaded) return ending(SIO_TIMEOUT, 0, 0);
      const record = tape.readRecord();
      if (!record) return ending(SIO_TIMEOUT, 0, 0); // run off the end of the tape
      this.m.activity.casReads++;
      this.m.noteTapeRead();
      const count = Math.min(length, record.length);
      this.copyIn(buffer, record, count);
      // The byte after the frame is its checksum, when the record has one.
      const sum = sioChecksum(record, count);
      const good = unchecked || record.length <= count || record[count] === sum;
      return ending(good ? SIO_OK : SIO_CHECKSUM, 0, count, sum);
    }
    if (direction === 'write') {
      const frame = new Uint8Array(length);
      for (let i = 0; i < length; i++) frame[i] = this.m.memory.readByte((buffer + i) & 0xffff);
      tape.writeRecord(frame);
      return ending(SIO_OK, 0, length, sioChecksum(frame));
    }
    return ending(SIO_NAK, 0);
  }

  // ── What the OS's routine leaves behind ──────────────────────────────────
  //
  // Read from the 400/800 and XL OS ROMs and checked by running their routines
  // over the bit-level bus. A program can set the serial handlers going again
  // by itself, by enabling their interrupts, so all they work from is left:
  //
  //   VSEROR  BUFR, BFEN, CHKSNT, CHKSUM and POKMSK
  //   VSEROC  CHKSNT and POKMSK
  //   VSERIN  BUFRFL, CHKSUM, NOCKSM, BUFR and BFEN
  //
  // Left out are the variables only the routine itself looks at, which it sets
  // again on every call: its retry counters ($36 and $37, on the XL $029C and
  // $02BD), its copy of the command frame and the drive's answer to it
  // ($023A-$023F), the stack level BREAK unwinds to ($0318) and its working
  // status ($0319).

  /** After a disk drive's call: POKEY left receiving at 19200 baud. */
  private leaveDrive(end: Ending, buffer: number, length: number, timeout: number): void {
    const mem = this.m.memory;
    mem.writeByte(CASFLG, 0);
    if (end.stored >= 0) {
      this.leavePointers(buffer + end.stored, buffer + length, end.sum);
    } else {
      // The last frame was the drive's one-byte answer, or the wait for it.
      this.leavePointers(end.answer !== 0 ? RESPONSE_END : RESPONSE_END - 1, RESPONSE_END, end.answer);
    }
    this.leaveReceived(end, end.stored >= 0);
    mem.writeByte(NOCKSM, end.answer !== 0 ? 0 : 0xff);
    this.leaveSent(); // the command frame at least
    this.leaveTimer(end.status === SIO_NAK ? ACK_FRAMES : timeout, end.timedOut);
    this.leaveReceiving(AUDF3_19200, 0);
  }

  /** After a recorder call. The motor is left running when AUX2 bit 7 asks for
   *  short gaps between records, and stopped otherwise. */
  private leaveRecorder(
    end: Ending, write: boolean, buffer: number, length: number, timeout: number, aux: number,
  ): void {
    const mem = this.m.memory;
    const pokey = this.m.pokey;
    mem.writeByte(PACTL, (aux & 0x8000) !== 0 ? C2_LOW : C2_HIGH);
    if (write) {
      // The pointer steps past the end as the checksum goes out, and the only
      // timer was the wait for the gap ahead of the record.
      this.leavePointers(buffer + length + 1, buffer + length, end.sum);
      this.leaveSent();
      this.leaveTimer(0, true);
      TAPE_WRITE_AUDF.forEach((v, c) => pokey.writeReg(c * 2, v));
      this.leaveSkctl(SKCTL_RECORD);
      return;
    }
    mem.writeByte(CASFLG, 0xff);
    this.leaveTimer(timeout, end.timedOut);
    if (end.timedOut) {
      // No record was found to measure: the rate and checksum stay as they were.
      this.leavePointers(buffer, buffer + length, mem.readByte(CHKSUM));
      this.leaveReceived(end, true);
      this.leaveReceiving(mem.readByte(CBAUDL), mem.readByte(CBAUDL + 1));
      return;
    }
    this.leavePointers(buffer + end.stored, buffer + length, end.sum);
    this.leaveReceived(end, mem.readByte(NOCKSM) === 0);
    mem.writeByte(NOCKSM, 0);
    // The OS times the record's leading $55s and sets the rate to match: a bit
    // is two periods of the linked channels, each AUDF + 7 cycles.
    const divisor = Math.round(this.m.cassette.lastBitCycles / 2) - 7;
    mem.writeByte(CBAUDL, divisor & 0xff);
    mem.writeByte(CBAUDL + 1, (divisor >> 8) & 0xff);
    this.leaveReceiving(divisor & 0xff, (divisor >> 8) & 0xff);
  }

  /** BUFR, BFEN and CHKSUM. */
  private leavePointers(at: number, end: number, checksum: number): void {
    const mem = this.m.memory;
    mem.writeByte(BUFRLO, at & 0xff);
    mem.writeByte(BUFRLO + 1, (at >> 8) & 0xff);
    mem.writeByte(BFENLO, end & 0xff);
    mem.writeByte(BFENLO + 1, (end >> 8) & 0xff);
    mem.writeByte(CHKSUM, checksum);
  }

  /** BUFRFL and RECVDN. The handler sets BUFRFL as BUFR reaches BFEN, but only
   *  for a frame with a checksum to come. */
  private leaveReceived(end: Ending, checksummed: boolean): void {
    const mem = this.m.memory;
    const full = checksummed && this.word(BUFRLO) >= this.word(BFENLO);
    mem.writeByte(BUFRFL, full ? 0xff : 0);
    mem.writeByte(RECVDN, end.timedOut ? 0 : 0xff);
  }

  /** CHKSNT and XMTDON after a frame has gone out. */
  private leaveSent(): void {
    this.m.memory.writeByte(CHKSNT, 0xff);
    this.m.memory.writeByte(XMTDON, 0xff);
  }

  /**
   * TIMFLG, and timer 1 as the routine's last wait left it: at zero if it ran
   * out, else set to `frames`. It is not stopped when the call ends, so it runs
   * on, and calls the OS's timeout routine through CDTMA1 when it gets there.
   * Where that routine cannot be found in the fitted ROM the timer itself is
   * left alone.
   */
  private leaveTimer(frames: number, ranOut: boolean): void {
    const mem = this.m.memory;
    mem.writeByte(TIMFLG, ranOut ? 0 : 1);
    const routine = this.timeoutRoutine();
    if (routine === 0) return;
    const left = ranOut ? 0 : frames;
    mem.writeByte(CDTMA1, routine & 0xff);
    mem.writeByte(CDTMA1 + 1, routine >> 8);
    mem.writeByte(CDTMV1, left & 0xff);
    mem.writeByte(CDTMV1 + 1, (left >> 8) & 0xff);
  }

  /**
   * The address of the fitted OS's timeout routine, or 0. It moves between
   * revisions ($EBF0, $EBEC, $EA2E and $EC11 in Atari's), but all it does is
   * clear TIMFLG and return, so it is found by its code.
   */
  private timeoutRoutine(): number {
    const { osRom, osBase, xl } = this.m.memory;
    for (let i = 0; i + CLEAR_TIMFLG.length <= osRom.length; i++) {
      // The XL's self test is not in the address space next to the rest.
      if (xl && i === 0x1000) i = 0x1800;
      let n = 0;
      while (n < CLEAR_TIMFLG.length && osRom[i + n] === CLEAR_TIMFLG[n]) n++;
      if (n === CLEAR_TIMFLG.length) return osBase + i;
    }
    return 0;
  }

  /** POKEY set to receive at the rate `lo` and `hi` divide to, and COMMAND
   *  released. */
  private leaveReceiving(lo: number, hi: number): void {
    const pokey = this.m.pokey;
    pokey.writeReg(AUDF3, lo);
    pokey.writeReg(AUDF4, hi);
    this.leaveSkctl(SKCTL_RECEIVE);
    pokey.writeReg(SKRES, 0xff);
    this.m.memory.writeByte(PBCTL, C2_HIGH);
  }

  private leaveSkctl(mode: number): void {
    const mem = this.m.memory;
    const skctl = (mem.readByte(SSKCTL) & 0x07) | mode;
    mem.writeByte(SSKCTL, skctl);
    this.m.pokey.writeReg(SKCTL, skctl);
  }

  /** The way out every call shares: the status, the serial interrupts off,
   *  all four channels silent, and the registers. */
  private leave(status: number): void {
    const mem = this.m.memory;
    const pokey = this.m.pokey;
    const cpu = this.m.cpu;
    mem.writeByte(DCB + 0x03, status);
    mem.writeByte(STATUS, status);
    mem.writeByte(CRITIC, 0);
    const pokmsk = mem.readByte(POKMSK) & NOT_SERIAL_IRQS;
    mem.writeByte(POKMSK, pokmsk);
    pokey.writeReg(IRQEN, pokmsk);
    pokey.writeReg(AUDCTL, AUDCTL_SERIAL);
    for (let c = 0; c < 4; c++) pokey.writeReg(c * 2 + 1, 0);
    cpu.a = 0;
    cpu.x = 0xfe; // the loop that silences the channels counts 6, 4, 2, 0
    cpu.y = status;
    // Interrupts are let in to start the timer and stay so; carry is left by
    // the comparison of the status with 1.
    cpu.p = (cpu.p & ~(FLAG_N | FLAG_Z | FLAG_I)) | FLAG_C | (status & FLAG_N);
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private word(addr: number): number {
    const mem = this.m.memory;
    return mem.readByte(addr) | (mem.readByte(addr + 1) << 8);
  }

  private copyIn(buffer: number, data: Uint8Array, length: number): void {
    const count = Math.min(length, data.length);
    for (let i = 0; i < count; i++) this.m.memory.writeByte((buffer + i) & 0xffff, data[i]);
  }

  /** Pop the return address pushed by the `JSR` that reached the SIO entry. */
  private returnFromSio(): void {
    const cpu = this.m.cpu;
    const mem = this.m.memory;
    let sp = (cpu.sp + 1) & 0xff;
    const lo = mem.readByte(0x0100 | sp) & 0xff;
    sp = (sp + 1) & 0xff;
    const hi = mem.readByte(0x0100 | sp) & 0xff;
    cpu.sp = sp;
    cpu.pc = (((hi << 8) | lo) + 1) & 0xffff;
    cpu.tStates += 8; // the JSR/RTS pair's nominal cycles
  }
}
