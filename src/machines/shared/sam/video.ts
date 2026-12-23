/**
 * Dragon and CoCo video: the SAM fetches, the VDG draws.
 *
 * The frame loop calls `activeLine` once per displayed line, as the beam
 * reaches it. The SAM's display counter says where the line's bytes come
 * from; the bytes go to the MC6847, which draws them in its own mode, so a
 * mode or CSS write made during the field shows from the next line. The
 * border takes the colour the VDG drives on each line (black around text,
 * the colour set's first colour around graphics).
 *
 * Artifact colours: on an NTSC television the 256-wide two-colour mode (RG6,
 * BASIC's PMODE 4) puts two pixels in each cycle of the colour subcarrier,
 * so a lit pixel on one side of a pair reads as one hue and on the other side
 * as its complement. Which hue is which depends on the subcarrier's phase at
 * power-on, so the user picks it (games say "press reset until the screen is
 * red"). With artifacts on, a buff-on-black (CSS set) RG6 line has each
 * pixel pair whose two pixels differ drawn in that pair's hue; a pair lit on
 * both sides stays buff and an unlit one black. UNVERIFIED: the two hues are
 * an approximation of a television's, and a green (CSS clear) RG6 line is
 * left as it is.
 *
 * UNVERIFIED: when the SAM is in a 16-byte mode and the VDG in a 32-byte one
 * (or the reverse), the bytes fetched here are the VDG's count read
 * sequentially from the SAM's line address. The real pairing repeats or
 * skips bytes in a way to be checked against hardware captures (phase 2).
 */

import { mc6847Colour, type Mc6847 } from '@/cores/mc6847.ts';
import type { Mc6883 } from '@/cores/mc6883.ts';
import {
  SAM_ACTIVE_LINES, SAM_ACTIVE_WIDTH, SAM_BORDER_LEFT, SAM_BORDER_TOP,
  SAM_SCREEN_HEIGHT, SAM_SCREEN_WIDTH,
} from './constants.ts';

const BLACK = 0xFF000000;
/** The artifact hues: a pair lit on its left pixel, and on its right, at
 *  the "red first" phase (swapped at the other). */
const ARTIFACT_RED = mc6847Colour(0xF0, 0x6C, 0x18);
const ARTIFACT_BLUE = mc6847Colour(0x28, 0x80, 0xF8);

/** Artifact colours: off, or the subcarrier phase that shows a left-lit
 *  pair red ('red-blue') or blue ('blue-red'). */
export type SamArtifact = 'off' | 'red-blue' | 'blue-red';

export class SamVideo {
  readonly pixels = new Uint8Array(SAM_SCREEN_WIDTH * SAM_SCREEN_HEIGHT * 4);
  readonly pixels32 = new Uint32Array(this.pixels.buffer);
  private readonly row = new Uint8Array(32);
  /** NTSC artifact colours in PMODE 4 (see the file comment). */
  private artifact: SamArtifact = 'red-blue';
  /** The bytes of each line that artifacts can show on, and which lines are. */
  private readonly artifactRows = new Uint8Array(32 * SAM_ACTIVE_LINES);
  private readonly canArtifact = new Uint8Array(SAM_ACTIVE_LINES);

  constructor() {
    this.pixels32.fill(BLACK);
  }

  /** Choose the artifact colours, and change the lines already drawn to them,
   *  as a paused machine draws no more. Returns whether anything changed. */
  setArtifact(artifact: SamArtifact, vdg: Mc6847): boolean {
    if (artifact === this.artifact) return false;
    this.artifact = artifact;
    const [dark, lit] = vdg.palette.subarray(10, 12);
    for (let line = 0; line < SAM_ACTIVE_LINES; line++) {
      if (!this.canArtifact[line]) continue;
      const row = this.artifactRows.subarray(line * 32, line * 32 + 32);
      const at = (SAM_BORDER_TOP + line) * SAM_SCREEN_WIDTH + SAM_BORDER_LEFT;
      for (let x = 0; x < SAM_ACTIVE_WIDTH; x++) {
        this.pixels32[at + x] = row[x >> 3] & (0x80 >> (x & 7)) ? lit : dark;
      }
      if (artifact !== 'off') this.artifactLine(row, this.pixels32, at);
    }
    return true;
  }

  /** Draw active line `line` (0-191) from the SAM's current fetch address,
   *  then count the line on the SAM. The top border is painted with line 0
   *  and the bottom border with the last line. */
  activeLine(line: number, vdg: Mc6847, sam: Mc6883, ram: Uint8Array): void {
    const px = this.pixels32;
    const border = vdg.borderColour;
    if (line === 0) px.fill(border, 0, SAM_BORDER_TOP * SAM_SCREEN_WIDTH);

    const count = vdg.bytesPerRow;
    const at = sam.lineAddress;
    const row = this.row;
    for (let i = 0; i < count; i++) row[i] = ram[(at + i) & (ram.length - 1)];

    const y = SAM_BORDER_TOP + line;
    const base = y * SAM_SCREEN_WIDTH;
    px.fill(border, base, base + SAM_BORDER_LEFT);
    vdg.renderLine(row, line % 12, px, base + SAM_BORDER_LEFT);
    if (vdg.ag && vdg.gm === 7 && vdg.css) {
      this.canArtifact[line] = 1;
      this.artifactRows.set(row, line * 32);
      if (this.artifact !== 'off') this.artifactLine(row, px, base + SAM_BORDER_LEFT);
    } else {
      this.canArtifact[line] = 0;
    }
    px.fill(border, base + SAM_BORDER_LEFT + SAM_ACTIVE_WIDTH, base + SAM_SCREEN_WIDTH);
    sam.endLine();

    if (line === SAM_ACTIVE_LINES - 1) {
      px.fill(border, (SAM_BORDER_TOP + SAM_ACTIVE_LINES) * SAM_SCREEN_WIDTH, px.length);
    }
  }

  /** Recolour the pixel pairs of a drawn RG6 line whose two pixels differ.
   *  The row's bytes are 32 of 8 pixels, most significant bit leftmost. */
  private artifactLine(row: Uint8Array, px: Uint32Array, offset: number): void {
    const left = this.artifact === 'red-blue' ? ARTIFACT_RED : ARTIFACT_BLUE;
    const right = this.artifact === 'red-blue' ? ARTIFACT_BLUE : ARTIFACT_RED;
    for (let i = 0; i < 32; i++) {
      const b = row[i];
      for (let pair = 0; pair < 4; pair++) {
        const bits = (b >> (6 - pair * 2)) & 3;
        if (bits === 0 || bits === 3) continue;
        const at = offset + i * 8 + pair * 2;
        const hue = bits === 2 ? left : right;
        px[at] = hue;
        px[at + 1] = hue;
      }
    }
  }
}
