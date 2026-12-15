/**
 * The shared in-memory floppy-disk model.
 *
 * `DskImage` / `DskTrack` / `DskSector` are the universal representation every
 * disk format in this folder materialises into, and that every FDC core
 * (uPD765A on the +3/CPC, WD179x on the MGT +D / Beta Disk) reads from. Keeping
 * these types in their own dependency-free module lets the many consumers import
 * the model without pulling in any one format's parser.
 */

export interface DskSector {
  c: number;           // Cylinder (track) from CHRN
  h: number;           // Head (side) from CHRN
  r: number;           // Record (sector ID) from CHRN
  n: number;           // Size code from CHRN
  st1: number;         // FDC status register 1
  st2: number;         // FDC status register 2
  data: Uint8Array;    // Primary sector data (copies[0] when multi-copy)
  /**
   * Simon Owen v5 EDSK extension: multiple stored copies of a weak
   * sector. When sibDataLen is K × (128<<N) for K ≥ 2, the SAMdisk
   * convention is that the on-disk storage contains K real reads of
   * the same sector with weak bits manifesting as byte differences.
   * On read the FDC picks one copy at random.
   *
   * Undefined for ordinary single-copy sectors.
   */
  copies?: Uint8Array[];
}

/**
 * A sector's data address mark. IBM formats use only FB (data) and F8
 * (deleted, ST2 bit 6 "CM"), but in single density the WD1771 (TRS-80 Model I)
 * writes and tells apart all four marks FB, FA, F9 and F8, and Model I TRSDOS
 * marks its directory FA. The two user-defined marks are carried in ST2
 * bit 7, which a µPD765 never sets (it always reads 0):
 *
 *   FB  CM 0, bit 7 0      FA  CM 0, bit 7 1
 *   F8  CM 1, bit 7 0      F9  CM 1, bit 7 1
 *
 * CM is then exactly what a WD179x reports as its record type, since it reads
 * FA as FB and F9 as F8 (Tim Mann's JV3 notes).
 */
export const DAM_DATA = 0xFB;
export const DAM_DELETED = 0xF8;
const ST2_CM = 0x40;
const ST2_USER_MARK = 0x80;

export function sectorDam(s: DskSector): number {
  const deleted = (s.st2 & ST2_CM) !== 0;
  const user = (s.st2 & ST2_USER_MARK) !== 0;
  return deleted ? (user ? 0xF9 : 0xF8) : (user ? 0xFA : 0xFB);
}

/** Record `mark` (0xF8-0xFB) as `s`'s data address mark. */
export function setSectorDam(s: DskSector, mark: number): void {
  const deleted = mark === 0xF8 || mark === 0xF9;
  const user = mark === 0xFA || mark === 0xF9;
  s.st2 = (s.st2 & ~(ST2_CM | ST2_USER_MARK)) | (deleted ? ST2_CM : 0) | (user ? ST2_USER_MARK : 0);
}

export interface DskTrack {
  sectors: DskSector[];
  /** Map from sector R value → index into sectors[] for O(1) lookup */
  sectorMap: Map<number, number>;
  gap3: number;
  filler: number;
  /**
   * How the track is recorded: FM (single density, IBM 3740 — the BBC Micro's
   * 8271 and Acorn DFS) or MFM (double density, IBM System 34). A controller
   * reads a track only in its own density, so one in the other density is
   * "record not found" to it. Undefined when the source format does not say
   * (sector dumps for MFM-only machines): any density reads it.
   */
  encoding?: 'fm' | 'mfm';
}

/** Where one decoded sector's data field sits in a track's cell stream, so a
 *  write can be re-encoded back into the bitstream in place (see serializeHFE). */
export interface HfeSectorLayout {
  /** Bit offset in the side's cells where the data payload begins. */
  dataBit: number;
  /** Payload byte length laid on the track (128 << N, or a truncated field). */
  len: number;
  /** Data address mark: 0xFB (data) or 0xF8 (deleted-data). */
  mark: number;
  /**
   * Present for an FM field: bit-cells per FM clock or data window (1 when the
   * stream runs at the FM cell rate, 2 when — as HxC and Greaseweazle write FM
   * — it is stored at the double-density rate). Absent for MFM.
   */
  fm?: number;
}

/**
 * Raw per-track FM/MFM bit-cell streams retained from an HFE image. When present
 * the mounted disk *is* the HFE bitstream: the FDC's decoded {@link DskTrack}s
 * are derived from `cells[cylinder][side]` (see `hfe.ts`), not from a DSK file,
 * and the flux stays attached for on-demand re-decode / write-back.
 */
export interface HfeBitstream {
  /** cells[cylinder][side] — LSB-first bit-cells, or null for a blank side. */
  cells: (Uint8Array | null)[][];
  /**
   * Physical-order data-field positions per [cylinder][side], parallel to the
   * decoded `tracks[cyl][side].sectors`, used to patch writes back into `cells`.
   */
  layout: (HfeSectorLayout[] | null)[][];
}

export interface DskImage {
  format: 'standard' | 'extended';
  numTracks: number;
  numSides: number;
  /** tracks[cylinder][side] */
  tracks: (DskTrack | null)[][];
  /** Present only for HFE-sourced disks: the retained raw MFM bitstream. */
  bitstream?: HfeBitstream;
  /** Detected disk format name (e.g. "+3DOS", "CPC System") */
  diskFormat: string;
  /** Detected copy protection scheme, or empty string */
  protection: string;
  /**
   * True for a combined "flippy" disk: two independent single-sided 180K
   * +3/PCW sides packed into one DSK (Side A = image side 0, Side B = side 1).
   * The UI offers a "flip" control; the FDC presents one side at a time via
   * its per-drive flipSide offset. See {@link isFlippyDisk}.
   */
  flippy?: boolean;
}
