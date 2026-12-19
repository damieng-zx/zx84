/**
 * Tandy TRS-80 Color Computer models.
 *
 * The CoCo 2 boards share the MC6809E, MC6883 SAM, two MC6821 PIAs and 64K of
 * RAM; they differ in the Color BASIC ROM and the VDG:
 *   coco2   26-3134/3136: Color BASIC 1.2, the original MC6847 (no lowercase)
 *   coco2b  26-3134B/3136B: Color BASIC 1.3, the MC6847T1
 * Both carry Extended Color BASIC 1.1 at $8000. The T1's lowercase is not
 * emulated: the 2B's text is drawn as the 2's (`vdgT1` is not read yet), and
 * whether the 2B's wiring and Color BASIC 1.3 ever show it is UNVERIFIED.
 *
 *   coco3   26-3334: the GIME in place of the SAM, VDG and RAM decode, 128K
 *           (512K as an option), one 32K ROM (Color, Extended and Super
 *           Extended BASIC)
 */

export type CocoModel = 'coco2' | 'coco2b' | 'coco3';

export function isCocoModel(model: string): model is CocoModel {
  return model === 'coco2' || model === 'coco2b' || model === 'coco3';
}

export interface CocoModelInfo {
  /** Name shown in the UI. */
  readonly label: string;
  /** The system-ROM images, concatenated in this order: Extended Color BASIC
   *  ($8000-$9FFF), then Color BASIC ($A000-$BFFF); the CoCo 3's one 32K
   *  chip. */
  readonly romSources: readonly string[];
  readonly romLabel: string;
  /** The board's VDG is the MC6847T1. Recorded only: nothing reads it yet. */
  readonly vdgT1: boolean;
}

const COCO2: CocoModelInfo = {
  label: 'TRS-80 Color Computer 2',
  // Hosted on the zx84 ROM CDN; keep the basenames stable for the on-disk/MCP
  // cache.
  romSources: ['coco/extbas11.rom', 'coco/bas12.rom'],
  romLabel: 'System ROM (Extended Color BASIC 1.1 + Color BASIC 1.2)',
  vdgT1: false,
};

const COCO2B: CocoModelInfo = {
  label: 'TRS-80 Color Computer 2B',
  romSources: ['coco/extbas11.rom', 'coco/bas13.rom'],
  romLabel: 'System ROM (Extended Color BASIC 1.1 + Color BASIC 1.3)',
  vdgT1: true,
};

const COCO3: CocoModelInfo = {
  label: 'Tandy Color Computer 3',
  romSources: ['coco/coco3.rom'],
  romLabel: 'System ROM (Super Extended Color BASIC)',
  vdgT1: false,
};

export function cocoModelInfo(model: string): CocoModelInfo {
  return model === 'coco3' ? COCO3 : model === 'coco2b' ? COCO2B : COCO2;
}
