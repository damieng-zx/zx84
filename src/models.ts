/**
 * Machine model manifest — the leaf catalog of every model ZX84 can emulate.
 *
 * This file owns only two machine-spanning things (a parts catalog, not logic):
 *  1. the open `MachineModel` union, and
 *  2. re-exports of each family's model type + classification helpers.
 *
 * The per-family model types and helpers themselves live inside their machine
 * folder (`machines/<name>/models.ts`); they are re-exported here so that
 * model-agnostic plumbing and UI (which must not import a machine folder
 * directly) can reach them through this neutral manifest. Adding a machine adds
 * one import + one union member here and nothing else in the tree.
 */

// ── Per-family model types (re-exported from each machine folder) ──────────
export type { SpectrumModel } from '@/machines/spectrum/models.ts';
export type { CpcModel } from '@/machines/cpc/models.ts';
export type { EinsteinModel } from '@/machines/einstein/models.ts';
export type { MsxModel } from '@/machines/msx/models.ts';
export type { Zx8xModel } from '@/machines/zx8x/models.ts';
export type { MtxModel } from '@/machines/mtx/models.ts';
export type { LynxModel } from '@/machines/lynx/models.ts';
export type { SamCoupeModel } from '@/machines/sam-coupe/models.ts';
export type { JupiterAceModel } from '@/machines/jupiter-ace/models.ts';
export type { PcwModel } from '@/machines/pcw/models.ts';
export type { BbcModel } from '@/machines/bbc/models.ts';
export type { ElectronModel } from '@/machines/electron/models.ts';
export type { AcornSystemModel } from '@/machines/acorn-system/models.ts';
export type { Apple2Model } from '@/machines/apple2/models.ts';
export type { Apple3Model } from '@/machines/apple3/models.ts';
export type { EnterpriseModel } from '@/machines/enterprise/models.ts';
export type { AtariModel } from '@/machines/atari/models.ts';
export type { C64Model } from '@/machines/c64/models.ts';
export type { Vic20Model } from '@/machines/vic20/models.ts';
export type { C128Model } from '@/machines/c128/models.ts';
export type { AtomModel } from '@/machines/atom/models.ts';
export type { OricModel } from '@/machines/oric/models.ts';
export type { Plus4Model } from '@/machines/plus4/models.ts';
export type { Trs80Model } from '@/machines/trs80/models.ts';
export type { CocoModel } from '@/machines/coco/models.ts';
export type { Nc100Model } from '@/machines/nc100/models.ts';
export type { OsborneModel } from '@/machines/osborne/models.ts';
export type { PetModel } from '@/machines/pet/models.ts';
export type { VideopacModel } from '@/machines/videopac/models.ts';
export type { Mz80Model } from '@/machines/mz80/models.ts';
export type { ColecovisionModel } from '@/machines/colecovision/models.ts';
export type { Ti99Model } from '@/machines/ti99/models.ts';
export type { Sg1000Model } from '@/machines/sg1000/models.ts';
export type { ThomsonModel } from '@/machines/thomson/models.ts';

// ── Per-family classification helpers (re-exported from each machine folder) ─
export {
  is128kClass,
  is16K,
  isPlus2AClass,
  isPlus3,
  isPlusDCapable,
  isInterface1Capable,
  isUspeechCapable,
  isBetaDiskCapable,
  isPentagonClass,
  isScorpionClass,
  hasBuiltinBetaDisk,
  betaRomInSystemRom,
  isInterface2Capable,
  isTimexClass,
  isTimex2068Class,
  LEGACY_SPECTRUM_IDS,
  legacySpectrumModel,
  type RomPage,
} from '@/machines/spectrum/models.ts';
export { isCpcModel, cpcHasDisk, cpcHasTape, cpcIsPlusClass } from '@/machines/cpc/models.ts';
export { isEinsteinModel } from '@/machines/einstein/models.ts';
export { isMsxModel } from '@/machines/msx/models.ts';
export { isZx8xModel } from '@/machines/zx8x/models.ts';
export { isMtxModel } from '@/machines/mtx/models.ts';
export { isLynxModel } from '@/machines/lynx/models.ts';
export { isSamCoupeModel } from '@/machines/sam-coupe/models.ts';
export { isJupiterAceModel } from '@/machines/jupiter-ace/models.ts';
export { isPcwModel } from '@/machines/pcw/models.ts';
export { isBbcModel } from '@/machines/bbc/models.ts';
export { isElectronModel } from '@/machines/electron/models.ts';
export { isAcornSystemModel } from '@/machines/acorn-system/models.ts';
export { isApple2Model } from '@/machines/apple2/models.ts';
export { isEnterpriseModel } from '@/machines/enterprise/models.ts';
export { isAtariModel } from '@/machines/atari/models.ts';
export { isC64Model } from '@/machines/c64/models.ts';
export { isVic20Model } from '@/machines/vic20/models.ts';
export { isC128Model } from '@/machines/c128/models.ts';
export { isAtomModel } from '@/machines/atom/models.ts';
export { isOricModel } from '@/machines/oric/models.ts';
export { isPlus4Model, isC16Model } from '@/machines/plus4/models.ts';
export { isTrs80Model } from '@/machines/trs80/models.ts';
export { isCocoModel } from '@/machines/coco/models.ts';
export { isNc100Model } from '@/machines/nc100/models.ts';
export { isOsborneModel } from '@/machines/osborne/models.ts';
export { isPetModel } from '@/machines/pet/models.ts';
export { isVideopacModel } from '@/machines/videopac/models.ts';
export { isMz80Model } from '@/machines/mz80/models.ts';
export { isColecovisionModel } from '@/machines/colecovision/models.ts';
export { isTi99Model } from '@/machines/ti99/models.ts';
export { isSg1000Model } from '@/machines/sg1000/models.ts';

// ── System-ROM slot geometry (dispatches per family) ───────────────────────
//
// The Spectrum owns the multi-page ROM-slot machinery (2/4 × 16K pages). The
// MTX reuses it with a different shape: five 8K firmware slots. These wrappers
// keep the neutral call sites (shell ROM plumbing, ROM pane) family-blind —
// they ask models.ts, not a machine folder.
import {
  romPageSlotCount as spectrumRomPageSlotCount,
  defaultRomPageLabel as spectrumDefaultRomPageLabel,
  type RomPage as RomSlotIndex,
} from '@/machines/spectrum/models.ts';
import {
  isMtxModel as isMtx, MTX_ROM_SLOT_SIZE, MTX_ROM_SLOT_LABELS,
} from '@/machines/mtx/models.ts';
import {
  isLynxModel as isLynx, LYNX_ROM_SLOT_SIZE, lynxRomSlotLabels,
} from '@/machines/lynx/models.ts';
import {
  isC64Model as isC64, C64_ROM_SLOT_SIZE, C64_ROM_SLOT_LABELS,
} from '@/machines/c64/models.ts';
import {
  isVic20Model as isVic20, VIC20_ROM_SLOT_SIZE, VIC20_ROM_SLOT_LABELS,
} from '@/machines/vic20/models.ts';
import {
  isC128Model as isC128, C128_ROM_SLOT_LABELS, C128_ROM_CHIP_SIZES, C128_ROM_SLOT_OFFSETS,
} from '@/machines/c128/models.ts';
import { isPetModel as isPet, PET_ROMS, petRomOffset } from '@/machines/pet/models.ts';
import { isTi99Model as isTi99, TI99_ROMS } from '@/machines/ti99/models.ts';
import { BANK_SIZE } from '@/utils/bank-size.ts';

/** Number of independently-overridable system-ROM slots for a model
 *  (0 = one combined image). MTX → 5, Lynx → 2/4, C64 and VIC-20 → 3 (8K stride),
 *  C128 → 6 (chips of 16K and 8K), PET → 4 (chips of 2K to 12K),
 *  TI-99/4A → 2 (8K and 24K); Spectrum → 0/2/4 (16K each). */
export function romPageSlotCount(model: MachineModel): number {
  if (isMtx(model)) return MTX_ROM_SLOT_LABELS.length;
  if (isLynx(model)) return lynxRomSlotLabels(model).length;
  if (isC64(model)) return C64_ROM_SLOT_LABELS.length;
  if (isVic20(model)) return VIC20_ROM_SLOT_LABELS.length;
  if (isC128(model)) return C128_ROM_SLOT_LABELS.length;
  if (isPet(model)) return PET_ROMS[model].length;
  if (isTi99(model)) return TI99_ROMS.length;
  return spectrumRomPageSlotCount(model);
}

/** Byte size of one system-ROM slot for a model — 8K on the MTX, Lynx, C64
 *  and VIC-20, 16K elsewhere. Used to splice per-slot overrides back onto the
 *  concatenated ROM. A model whose chips differ in size (the C128, the PET, the TI-99/4A) is asked
 *  for a slot's own with `page`. */
export function romSlotSize(model: MachineModel, page = 0): number {
  if (isMtx(model)) return MTX_ROM_SLOT_SIZE;
  if (isLynx(model)) return LYNX_ROM_SLOT_SIZE;
  if (isC64(model)) return C64_ROM_SLOT_SIZE;
  if (isVic20(model)) return VIC20_ROM_SLOT_SIZE;
  if (isC128(model)) return C128_ROM_CHIP_SIZES[page] ?? 0;
  if (isPet(model)) return PET_ROMS[model][page]?.size ?? 0;
  if (isTi99(model)) return TI99_ROMS[page]?.size ?? 0;
  return BANK_SIZE;
}

/** Where a system-ROM slot starts in the concatenated image: a multiple of the
 *  stride, except where the chips differ in size. */
export function romSlotOffset(model: MachineModel, page: number): number {
  if (isC128(model)) return C128_ROM_SLOT_OFFSETS[page] ?? 0;
  if (isPet(model)) return petRomOffset(model, page);
  if (isTi99(model)) return TI99_ROMS[page]?.offset ?? 0;
  return page * romSlotSize(model, page);
}

/** Label for a default (non-overridden) system-ROM slot of a multi-slot model. */
export function defaultRomPageLabel(model: MachineModel, page: RomSlotIndex): string {
  if (isMtx(model)) return MTX_ROM_SLOT_LABELS[page];
  if (isLynx(model)) return lynxRomSlotLabels(model)[page] ?? '';
  if (isC64(model)) return (C64_ROM_SLOT_LABELS as readonly string[])[page] ?? '';
  if (isVic20(model)) return (VIC20_ROM_SLOT_LABELS as readonly string[])[page] ?? '';
  if (isC128(model)) return (C128_ROM_SLOT_LABELS as readonly string[])[page] ?? '';
  if (isPet(model)) return PET_ROMS[model][page]?.label ?? '';
  if (isTi99(model)) return TI99_ROMS[page]?.label ?? '';
  return spectrumDefaultRomPageLabel(model, page);
}

// ── The open union ─────────────────────────────────────────────────────────
import type { SpectrumModel } from '@/machines/spectrum/models.ts';
import type { CpcModel } from '@/machines/cpc/models.ts';
import type { EinsteinModel } from '@/machines/einstein/models.ts';
import type { MsxModel } from '@/machines/msx/models.ts';
import type { Zx8xModel } from '@/machines/zx8x/models.ts';
import type { MtxModel } from '@/machines/mtx/models.ts';
import type { LynxModel } from '@/machines/lynx/models.ts';
import type { SamCoupeModel } from '@/machines/sam-coupe/models.ts';
import type { JupiterAceModel } from '@/machines/jupiter-ace/models.ts';
import type { PcwModel } from '@/machines/pcw/models.ts';
import type { BbcModel } from '@/machines/bbc/models.ts';
import type { ElectronModel } from '@/machines/electron/models.ts';
import type { AcornSystemModel } from '@/machines/acorn-system/models.ts';
import type { Apple2Model } from '@/machines/apple2/models.ts';
import type { Apple3Model } from '@/machines/apple3/models.ts';
import type { Apple1Model } from '@/machines/apple1/models.ts';
import type { EnterpriseModel } from '@/machines/enterprise/models.ts';
import type { AtariModel } from '@/machines/atari/models.ts';
import type { C64Model } from '@/machines/c64/models.ts';
import type { Vic20Model } from '@/machines/vic20/models.ts';
import type { C128Model } from '@/machines/c128/models.ts';
import type { AtomModel } from '@/machines/atom/models.ts';
import type { OricModel } from '@/machines/oric/models.ts';
import type { Plus4Model } from '@/machines/plus4/models.ts';
import type { Trs80Model } from '@/machines/trs80/models.ts';
import type { VectrexModel } from '@/machines/vectrex/models.ts';
import type { Atari2600Model } from '@/machines/atari2600/models.ts';
import type { VideopacModel } from '@/machines/videopac/models.ts';
import type { CocoModel } from '@/machines/coco/models.ts';
import type { Nc100Model } from '@/machines/nc100/models.ts';
import type { PetModel } from '@/machines/pet/models.ts';
import type { OsborneModel } from '@/machines/osborne/models.ts';
import type { Mz80Model } from '@/machines/mz80/models.ts';
import type { ColecovisionModel } from '@/machines/colecovision/models.ts';
import type { Ti99Model } from '@/machines/ti99/models.ts';
import type { Sg1000Model } from '@/machines/sg1000/models.ts';
import type { ThomsonModel } from '@/machines/thomson/models.ts';

/** Any machine ZX84 can emulate. */
export type MachineModel =
  | SpectrumModel
  | CpcModel
  | EinsteinModel
  | MsxModel
  | Zx8xModel
  | MtxModel
  | LynxModel
  | JupiterAceModel
  | SamCoupeModel
  | PcwModel
  | BbcModel
  | ElectronModel
  | AcornSystemModel
  | Apple2Model
  | Apple3Model
  | Apple1Model
  | EnterpriseModel
  | AtariModel
  | C64Model
  | Vic20Model
  | C128Model
  | AtomModel
  | OricModel
  | Plus4Model
  | Trs80Model
  | VectrexModel
  | Atari2600Model
  | CocoModel
  | 'dragon32' | 'dragon64'
  | Nc100Model
  | PetModel
  | VideopacModel
  | OsborneModel
  | Mz80Model
  | ColecovisionModel
  | Ti99Model
  | Sg1000Model
  | ThomsonModel;

/**
 * Returns the ROM model key to use when loading ROMs for a given machine model.
 * The +3 always uses the +2A's ROM set (v4.1) — the only difference between
 * the two is the FDC; upload a v4.0 image via the ROM pane if one is needed.
 */
export function effectiveROMModel(model: MachineModel): MachineModel {
  return model === 'zx128kplus3' ? 'zx128kplus2a' : model;
}
