/**
 * MsxConfig — per-model capability object for the MSX family.
 *
 * The MSX analogue of `EinsteinConfig` / `CpcConfig`. The MSX1 models differ in
 * video standard (PAL 50 Hz / NTSC 60 Hz), RAM size and slot layout, and in which
 * firmware ROMs they carry — all of it lives here. An MSX2 also has a V9938, a
 * sub-ROM and a clock.
 */

import type { MsxModel } from '@/models.ts';
import { MSX_NTSC_FRAME_HZ, MSX_NTSC_LINES, MSX_PAL_FRAME_HZ, MSX_PAL_LINES, MSX_T_PER_FRAME, MSX_NTSC_T_PER_FRAME, MSX2_PAL_T_PER_FRAME, MSX_CPU_CLOCK } from '@/machines/msx/constants.ts';
import {
  MSX_CARTRIDGE_SLOT, MSX_DEFAULT_LAYOUT, MSX_DISK_CARD_SLOT, MSX_EMPTY_SLOT, type MsxMemoryLayout,
} from '@/machines/msx/msx-memory.ts';

/** A ROM on the board besides the BIOS: hosted name under `roms/`, its size in
 *  bytes, and the cache key for the fetch. */
export interface MsxBoardRom {
  readonly source: string;
  readonly size: number;
  readonly cacheKey: string;
  readonly label: string;
}

export interface MsxConfig {
  readonly model: MsxModel;
  /** Total RAM in KB. */
  readonly ramKB: number;
  /** Number of 16KB RAM banks. */
  readonly ramBanks: number;
  /** What the RAM holds at power-on. 'chequered', measured on a real 8245,
   *  is FF in every byte whose address bits 0 and 8 differ and 00 in the rest.
   *  Programs do read RAM before writing it (Mahjong Friend waits for an FF). */
  readonly ramAtPowerOn: 'zero' | 'chequered';
  /** Whether a floppy controller is built in. An MSX1 takes one as an add-on. */
  readonly hasFDC: boolean;
  /** Human-readable ROM-set description (UI / status). */
  readonly romLabel: string;
  /** The video chip: the MSX1's TMS9918A/9929A or the MSX2's V9938. */
  readonly vdp: 'tms9918a' | 'v9938';
  /** Whether the MSX2 clock chip answers at ports 0xB4/0xB5. */
  readonly clock: boolean;
  /** Scanlines per field: 313 (PAL TMS9929A) or 262 (NTSC TMS9918A). The
   *  V9938 picks its own at run time (R9 bit 1); this and the two rates below
   *  are then what the model's BIOS sets up. */
  readonly linesPerFrame: number;
  /** Nominal field rate (Hz) used for wall-clock frame pacing. */
  readonly frameHz: number;
  /** CPU T-states per field (lines × 228 on real hardware; the HX-10 keeps its
   *  historical 3.579545 MHz / 50 Hz figure). */
  readonly tStatesPerFrame: number;
  /** How the on-board memory is arranged across the primary slots. */
  readonly layout: MsxMemoryLayout;
  /** Optional on-board firmware ROM (the HB-55's Personal Data Bank). */
  readonly firmware: MsxBoardRom | null;
  /** The MSX2's extension ROM, which its BIOS cannot start without. */
  readonly subRom: MsxBoardRom | null;
  /** System ROM (BIOS + BASIC) hosted name under `roms/`. */
  readonly biosSource: string;
}

const HX10: MsxConfig = {
  model: 'hx-10',
  ramKB: 64,
  ramBanks: 4,
  ramAtPowerOn: 'zero',
  hasFDC: false,
  romLabel: 'Toshiba HX-10 (MSX BASIC 1.0)',
  vdp: 'tms9918a',
  clock: false,
  linesPerFrame: MSX_PAL_LINES,
  frameHz: MSX_PAL_FRAME_HZ,
  tStatesPerFrame: MSX_T_PER_FRAME,
  // Slot 0: 32KB ROM; slot 2: 64KB RAM; slot 1 cartridge; slot 3 expansion.
  layout: MSX_DEFAULT_LAYOUT,
  firmware: null,
  subRom: null,
  biosSource: 'msx/hx-10_basic-bios1.rom',
};

const HB55_LAYOUT: MsxMemoryLayout = [
  ['bios', 'bios', 'firmware', 'ram'],
  MSX_CARTRIDGE_SLOT,
  MSX_EMPTY_SLOT,
  MSX_DISK_CARD_SLOT,
];

/** Sony HB-55 (Japan, 1983): NTSC TMS9918A, 32KB BIOS+BASIC (JIS font) in slot 0
 *  pages 0–1, an 8KB Personal Data Bank ROM at 0x8000 (slot 0 page 2) and just
 *  16KB of RAM at 0xC000 (slot 0 page 3). Slot 1 is the cartridge slot and slot 3
 *  the expansion bus. There are no sub-slots (MAME msx1.cpp `hb55`, openMSX
 *  Sony_HB-55P.xml, MSX Wiki). */
const HB55: MsxConfig = {
  model: 'hb-55',
  ramKB: 16,
  ramBanks: 1,
  ramAtPowerOn: 'zero',
  hasFDC: false,
  romLabel: 'Sony HB-55 (MSX BASIC 1.0, Japanese)',
  vdp: 'tms9918a',
  clock: false,
  linesPerFrame: MSX_NTSC_LINES,
  frameHz: MSX_NTSC_FRAME_HZ,
  tStatesPerFrame: MSX_NTSC_T_PER_FRAME,
  layout: HB55_LAYOUT,
  firmware: { source: 'msx/hb-55_firmware.rom', size: 0x2000, cacheKey: 'msx-hb55-firmware', label: 'Personal Data Bank' },
  subRom: null,
  biosSource: 'msx/hb-55_basic-bios1.rom',
};

/** Sony HB-55P (Europe, 1984): the PAL twin of the HB-55 — TMS9929A, same 32KB
 *  BIOS slot and 16KB RAM at 0xC000 in slot 0, but a 16KB Personal Data Bank ROM
 *  filling slot 0 page 2 and a second cartridge slot (slot 3) in place of the
 *  expansion bus (MAME `hb55p`, openMSX Sony_HB-55P.xml). */
const HB55P: MsxConfig = {
  model: 'hb-55p',
  ramKB: 16,
  ramBanks: 1,
  ramAtPowerOn: 'zero',
  hasFDC: false,
  romLabel: 'Sony HB-55P (MSX BASIC 1.0)',
  vdp: 'tms9918a',
  clock: false,
  linesPerFrame: MSX_PAL_LINES,
  frameHz: MSX_PAL_FRAME_HZ,
  tStatesPerFrame: MSX_T_PER_FRAME,
  layout: HB55_LAYOUT,
  firmware: { source: 'msx/hb-55p_firmware.rom', size: 0x4000, cacheKey: 'msx-hb55p-firmware', label: 'Personal Data Bank' },
  subRom: null,
  biosSource: 'msx/hb-55p_basic-bios1.rom',
};

/** Philips NMS 8245 (Europe, 1986): a PAL MSX2 with 128KB of RAM behind a
 *  mapper, 128KB of video RAM, a clock and one built-in 720KB drive. Slot 0 is
 *  the BIOS, slots 1 and 2 take cartridges, and slot 3 is expanded: 3-0 the
 *  sub-ROM (page 0, not mirrored), 3-2 the RAM, 3-3 the disk controller, whose
 *  ROM answers in page 1 only while its registers answer in pages 1 and 2
 *  (openMSX's machine description, read as a hardware reference; confirmed by
 *  the BIOS's own slot scan).
 *
 *  Its disk ROM is the MSX1 card's, but for eight bytes the controller's
 *  registers cover. The second cartridge slot reads as empty. */
const NMS8245: MsxConfig = {
  model: 'nms-8245',
  ramKB: 128,
  ramBanks: 8,
  ramAtPowerOn: 'chequered',
  hasFDC: true,
  romLabel: 'Philips NMS 8245 (MSX BASIC 2.1)',
  vdp: 'v9938',
  clock: true,
  linesPerFrame: MSX_PAL_LINES,
  frameHz: MSX_CPU_CLOCK / MSX2_PAL_T_PER_FRAME,
  tStatesPerFrame: MSX2_PAL_T_PER_FRAME,
  layout: [
    ['bios', 'bios', 'empty', 'empty'],
    MSX_CARTRIDGE_SLOT,
    MSX_EMPTY_SLOT,
    {
      sub: [
        ['sub-rom', 'empty', 'empty', 'empty'],
        MSX_EMPTY_SLOT,
        ['mapper', 'mapper', 'mapper', 'mapper'],
        ['empty', 'disk', 'disk-registers', 'empty'],
      ],
    },
  ],
  firmware: null,
  subRom: { source: 'msx/nms-8245_msx2sub.rom', size: 0x4000, cacheKey: 'msx-nms8245-subrom', label: 'MSX2 sub-ROM' },
  biosSource: 'msx/nms-8245_basic-bios2.rom',
};

/** Build the config for an MSX model. */
export function createMsxConfig(model: MsxModel): MsxConfig {
  switch (model) {
    case 'hx-10':
      return HX10;
    case 'hb-55':
      return HB55;
    case 'hb-55p':
      return HB55P;
    case 'nms-8245':
      return NMS8245;
  }
}
