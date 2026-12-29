/**
 * ZX Microdrive — a single tape-loop drive for the ZX Interface 1.
 *
 * A Microdrive is NOT a sectored disk: the cartridge is a continuous loop of
 * tape holding a fixed number of equal-length sectors that stream past the head
 * as the motor turns.
 *
 * How the tape is modelled
 * ------------------------
 * The loop is a ring of blocks, two to a sector: a header, then its record. A
 * stretch of silence (a gap) comes before each one. A recorded block is a
 * preamble of ten 00 bytes and two FF bytes, which the Interface 1 uses to find
 * the start, and then its bytes. The CPU sees three things (ZX Interface 1
 * disassembly, GET_M_BLK and OUT_M_BLK; the two tape tracks are interleaved by
 * the hardware, so software sees one: Service Manual, section 2.9):
 *
 *   GAP   1 while there is silence under the head, 0 while there is a signal
 *   SYNC  0 once the preamble has passed and data bytes are coming
 *   data  one byte for each access to the data port, which holds the CPU
 *         until the byte has passed the head
 *
 * There is no clock here: the tape moves when the CPU uses the ports. A data
 * access moves it one byte. A status read moves it a little way through a gap,
 * a preamble, or a block that nobody is reading. So a program that waits for a
 * block always gets to it, and never waits longer than it has to.
 *
 * MDR cartridge file layout (see https://sinclair.wiki.zxnet.co.uk):
 *   N sectors × 543 bytes, then 1 write-protect flag byte (non-zero = WP).
 *   A full cartridge is 254 sectors → 254×543 + 1 = 137923 bytes.
 *   Each 543-byte sector = a 15-byte HEADER block + a 528-byte RECORD block:
 *     header   [0]   HDFLAG  = 1 (header marker)
 *              [1]   HDNUMB  = sector number (254..1)
 *              [2-3] unused
 *              [4-13] HDNAME = 10-byte cartridge name (space padded)
 *              [14]  HDCHK   = checksum of bytes 0..13
 *     record   [15]  RECFLG  = record flags
 *              [16]  RECNUM  = data block sequence number
 *              [17-18] RECLEN = data length ≤512 (LSB first)
 *              [19-28] RECNAM = 10-byte file name (space padded)
 *              [29]  DESCHK  = checksum of bytes 15..28
 *              [30-541] data = 512 bytes
 *              [542] DCHK    = checksum of the 512 data bytes
 */

/** Bytes per full sector on the loop (header block + record block). */
export const BLOCK_LEN = 543;
/** Header block length, and the descriptor length within the record block. */
export const HEAD_LEN = 15;
/** Data payload bytes within a record block. */
export const DATA_LEN = 512;
/** Default sectors laid down by FORMAT / a full cartridge. */
export const MAX_SECTORS = 254;

/** Bytes of a record block that an MDR file keeps: descriptor, data and sum. */
const RECORD_LEN = BLOCK_LEN - HEAD_LEN;
/**
 * Room for each block on the tape. Blocks are written longer than they are read:
 * the ROM sends three extra bytes after each (OUT_M_HD, OUT_M_BUF), and FORMAT's
 * test records are 629 bytes long (WR_BLK) and are read back to byte 627
 * (READ_BLK). An MDR file has no place for the excess, which matters only until
 * the block is written again.
 */
const HEADER_ROOM = 32;
const RECORD_ROOM = 640;
const SECTOR_ROOM = HEADER_ROOM + RECORD_ROOM;

/** Zero bytes in a preamble, before its two FF bytes (ROM table PREAMBLE). */
const PREAMBLE_ZEROS = 10;

/**
 * How many status reads each part of the tape lasts. These are assumptions; the
 * ROM's loops set the limits. It wants GAP high 8 times running, then low 6
 * times running, then SYNC low within 60 reads (GET_M_BLK).
 */
const GAP_READS = 12;
const PREAMBLE_READS = 8;
/** A block that is not being read, or the rest of one that was left early. */
const SKIP_READS = 16;
/** A block with a damaged preamble: longer than the ROM looks for SYNC. */
const NO_SYNC_READS = 80;

/** Status bits, as they appear at port 0xEF. */
export const STATUS_WRITABLE = 0x01;
export const STATUS_SYNC = 0x02;
export const STATUS_GAP = 0x04;

/** What is recorded in a block's place on the tape. */
const enum Recording {
  /** Silence. */
  Blank,
  /** A signal, but no preamble that the hardware can lock on to. */
  NoSync,
  /** A preamble and data. */
  Good,
}

/** Where the head is, relative to the current block. */
const enum Head {
  Gap,
  Preamble,
  Data,
}

/**
 * The IF1 microdrive checksum: the 8-bit sum of the covered bytes modulo 255.
 * Yields 0..254 and never 255 (the value the IF1 reports for a blank or corrupt
 * block).
 */
export function microdriveChecksum(data: Uint8Array, start = 0, len = data.length - start): number {
  let sum = 0;
  for (let i = 0; i < len; i++) sum += data[start + i];
  return sum % 255;
}

/** Write a 10-byte space-padded name field (truncating longer names). */
function writeName(buf: Uint8Array, off: number, name: string): void {
  for (let i = 0; i < 10; i++) {
    buf[off + i] = i < name.length ? name.charCodeAt(i) & 0xff : 0x20;
  }
}

export class Microdrive {
  /** The tape: SECTOR_ROOM bytes for each sector, or null when empty. */
  private tape: Uint8Array | null = null;
  /** What each block holds: header, record, header, record... */
  private recording = new Uint8Array(0);
  /** Data bytes recorded in each block, after the preamble. */
  private length = new Uint16Array(0);

  /** Block under the head, or next to reach it. */
  private block = 0;
  private head: Head = Head.Gap;
  /** Data bytes of the block that have passed the head. */
  private pos = 0;
  /** Status reads since the head last reached something new. */
  private reads = 0;

  private running = false;
  /** Write amplifier on (R/W low). */
  private writing = false;
  /** Erase current on. */
  private erasing = false;
  /** A block has been started since the write amplifier came on. */
  private burst = false;
  /** Zero bytes, then FF bytes, seen so far in the preamble being written. */
  private zeros = 0;
  private marks = 0;

  /** Number of sectors on the loop (≤ MAX_SECTORS). */
  numSectors = 0;
  /**
   * The cartridge's tab has been broken off. The switch it presses then stays
   * open, which cuts off the erase current and tells the Interface 1 not to
   * write (Service Manual, sections 2.6 and 2.7).
   */
  writeProtected = false;
  /** Set whenever the IF1 writes to the cartridge — drives the "save?" prompt. */
  modified = false;

  get inserted(): boolean { return this.tape !== null; }

  /** True while this drive's motor is on. */
  get motorOn(): boolean { return this.running; }
  set motorOn(on: boolean) {
    if (on === this.running) return;
    this.endBurst();
    this.running = on;
    // The tape runs on while it stops and starts, so a drive always comes up to
    // speed in the gap before a header. Which one is an assumption: the next.
    // FORMAT needs a header's place first, as it starts to write without
    // looking at the tape.
    if (on && (this.block & 1 || this.head !== Head.Gap)) this.moveTo((this.block | 1) + 1);
  }

  /** Physical sector currently under the read/write head, or -1 while idle. */
  get currentSector(): number {
    return this.running && this.numSectors > 0 ? this.block >> 1 : -1;
  }

  // ── The Interface 1's side of the cable ─────────────────────────────────

  /** The R/W and ERASE lines, which go to every drive. */
  setHeads(writing: boolean, erasing: boolean): void {
    if (!writing) this.endBurst();
    this.writing = writing;
    this.erasing = erasing;
  }

  /** The drive's status bits; the tape moves on a little. */
  readStatus(): number {
    if (!this.running) return STATUS_GAP | STATUS_SYNC;
    const tab = this.tape && !this.writeProtected ? STATUS_WRITABLE : 0;
    // The drive cannot listen while it writes.
    if (this.numSectors === 0 || this.writing) return tab | STATUS_GAP | STATUS_SYNC;
    return tab | this.pollTape();
  }

  /**
   * The next byte of data. The hardware holds the CPU until one arrives, so a
   * read in a gap gets the first byte of the next block. Where a real machine
   * would wait for ever (motor off, blank tape), this returns FF.
   */
  readByte(): number {
    if (!this.running || this.writing || !this.tape) return 0xff;
    if (this.head !== Head.Data && !this.findData()) return 0xff;
    const val = this.tape[this.start(this.block) + this.pos];
    this.pos++;
    this.reads = 0;
    if (this.pos >= this.length[this.block]) this.moveTo(this.block + 1);
    return val;
  }

  /** Record one byte: the preamble first, then the data. */
  writeByte(val: number): void {
    if (!this.running || !this.writing || !this.tape || this.numSectors === 0) return;
    if (!this.burst) this.startBurst();
    if (this.writeProtected) return;
    const b = this.block;
    if (this.recording[b] === Recording.Good) {
      if (this.pos < this.room(b)) {
        this.tape[this.start(b) + this.pos++] = val;
        this.length[b] = this.pos;
      }
      return;
    }
    this.recording[b] = Recording.NoSync;
    this.modified = true;
    // At least ten 00 bytes and then two FF bytes mark the start of the data.
    if (val === 0) {
      this.zeros = this.marks > 0 ? 1 : this.zeros + 1;
      this.marks = 0;
    } else if (val === 0xff && this.zeros >= PREAMBLE_ZEROS) {
      if (++this.marks === 2) this.recording[b] = Recording.Good;
    } else {
      this.zeros = this.marks = 0;
    }
  }

  // ── The tape ────────────────────────────────────────────────────────────

  private start(block: number): number {
    return (block >> 1) * SECTOR_ROOM + (block & 1 ? HEADER_ROOM : 0);
  }

  private room(block: number): number {
    return block & 1 ? RECORD_ROOM : HEADER_ROOM;
  }

  /** Put the head at the start of the gap before a block, round the loop. */
  private moveTo(block: number): void {
    this.block = this.numSectors > 0 ? block % (this.numSectors * 2) : 0;
    this.head = Head.Gap;
    this.pos = 0;
    this.reads = 0;
  }

  /** One status read: the signal under the head, then move on. */
  private pollTape(): number {
    this.reads++;
    switch (this.head) {
      case Head.Gap:
        if (this.reads >= GAP_READS) {
          if (this.erasing && !this.writeProtected) this.blank(this.block);
          if (this.recording[this.block] === Recording.Blank) this.moveTo(this.block + 1);
          else { this.head = Head.Preamble; this.reads = 0; }
        }
        return STATUS_GAP | STATUS_SYNC;
      case Head.Preamble:
        if (this.recording[this.block] === Recording.Good) {
          if (this.reads >= PREAMBLE_READS) { this.head = Head.Data; this.reads = 0; }
        } else if (this.reads >= NO_SYNC_READS) {
          this.moveTo(this.block + 1);
        }
        return STATUS_SYNC;
      case Head.Data:
        // SYNC stays low to the end of the block: an assumption, as the ROM
        // does not look.
        if (this.reads >= SKIP_READS) this.moveTo(this.block + 1);
        return 0;
    }
  }

  /** Run on to the next block with data in it. False if there is none. */
  private findData(): boolean {
    for (let n = this.numSectors * 2; n > 0; n--) {
      if (this.recording[this.block] === Recording.Good && this.length[this.block] > 0) {
        this.head = Head.Data;
        return true;
      }
      this.moveTo(this.block + 1);
    }
    return false;
  }

  /**
   * The first byte written since the write amplifier came on. The ROM reads a
   * header, waits about 2.7 ms and then writes the record, so a block that the
   * head has already entered has gone by, and the next one is written over.
   */
  private startBurst(): void {
    if (this.head !== Head.Gap) this.moveTo(this.block + 1);
    this.burst = true;
    this.zeros = this.marks = 0;
    if (!this.writeProtected) this.blank(this.block);
  }

  private endBurst(): void {
    if (!this.burst) return;
    this.burst = false;
    this.moveTo(this.block + 1);
  }

  /**
   * Take the recording off a block. Its bytes become FF, so that in an MDR file,
   * which cannot say that a block is blank, its checksum is wrong.
   */
  private blank(block: number): void {
    if (this.recording[block] === Recording.Blank) return;
    const start = this.start(block);
    this.tape!.fill(0xff, start, start + this.room(block));
    this.recording[block] = Recording.Blank;
    this.length[block] = 0;
    this.modified = true;
  }

  // ── Cartridges ──────────────────────────────────────────────────────────

  /** Put in a cartridge whose sectors are in MDR layout, all of them recorded. */
  private insert(image: Uint8Array, sectors: number): void {
    const tape = new Uint8Array(sectors * SECTOR_ROOM);
    this.recording = new Uint8Array(sectors * 2).fill(Recording.Good);
    this.length = new Uint16Array(sectors * 2);
    for (let s = 0; s < sectors; s++) {
      const from = s * BLOCK_LEN;
      tape.set(image.subarray(from, from + HEAD_LEN), s * SECTOR_ROOM);
      tape.set(image.subarray(from + HEAD_LEN, from + BLOCK_LEN), s * SECTOR_ROOM + HEADER_ROOM);
      this.length[s * 2] = HEAD_LEN;
      this.length[s * 2 + 1] = RECORD_LEN;
    }
    this.tape = tape;
    this.numSectors = sectors;
    this.modified = false;
    this.burst = false;
    this.moveTo(0);
  }

  /** Eject the cartridge and clear all transfer state. */
  eject(): void {
    this.tape = null;
    this.recording = new Uint8Array(0);
    this.length = new Uint16Array(0);
    this.numSectors = 0;
    this.writeProtected = false;
    this.modified = false;
    this.burst = false;
    this.moveTo(0);
  }

  /**
   * Insert an MDR image: `sectors × BLOCK_LEN` bytes plus an optional trailing
   * write-protect flag byte. All blocks are taken as already formatted: the IF1
   * ROM checks the checksums itself when it reads them.
   */
  loadMDR(data: Uint8Array): void {
    const sectors = Math.floor(data.length / BLOCK_LEN);
    this.insert(data, sectors);
    // A trailing byte beyond the sector data is the write-protect flag.
    this.writeProtected = data.length > sectors * BLOCK_LEN && data[sectors * BLOCK_LEN] !== 0;
  }

  /** Export the cartridge as an MDR image (sectors + write-protect flag byte). */
  toMDR(): Uint8Array {
    const out = new Uint8Array(this.numSectors * BLOCK_LEN + 1);
    if (this.tape) {
      for (let s = 0; s < this.numSectors; s++) {
        const header = s * SECTOR_ROOM;
        const record = header + HEADER_ROOM;
        out.set(this.tape.subarray(header, header + HEAD_LEN), s * BLOCK_LEN);
        out.set(this.tape.subarray(record, record + RECORD_LEN), s * BLOCK_LEN + HEAD_LEN);
      }
    }
    out[out.length - 1] = this.writeProtected ? 1 : 0;
    return out;
  }

  /**
   * Lay down a freshly-formatted blank cartridge: MAX_SECTORS sectors, each with
   * a valid header (HDFLAG/HDNUMB/HDNAME/HDCHK) and an empty record descriptor
   * (RECLEN 0, valid DESCHK/DCHK) so it is usable without running FORMAT in BASIC.
   */
  format(name: string): void {
    const cart = new Uint8Array(MAX_SECTORS * BLOCK_LEN);
    for (let s = 0; s < MAX_SECTORS; s++) {
      const off = s * BLOCK_LEN;
      // Header block.
      cart[off] = 1;                              // HDFLAG
      cart[off + 1] = MAX_SECTORS - s;            // HDNUMB: 254 down to 1
      writeName(cart, off + 4, name);             // HDNAME
      cart[off + HEAD_LEN - 1] = microdriveChecksum(cart, off, HEAD_LEN - 1); // HDCHK
      // Record descriptor: empty record (RECFLG/RECNUM/RECLEN all 0, blank name).
      const rec = off + HEAD_LEN;
      writeName(cart, rec + 4, '');               // RECNAM = spaces
      cart[rec + HEAD_LEN - 1] = microdriveChecksum(cart, rec, HEAD_LEN - 1); // DESCHK
      // Data block is all zero; DCHK of 512 zero bytes is 0.
    }
    this.insert(cart, MAX_SECTORS);
    this.writeProtected = false;
  }
}
