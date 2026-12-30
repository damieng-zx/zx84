/**
 * Atari 8-bit model classification: the 400/800, the XL/XE line and the 5200
 * console.
 *
 * The models are the machines; the TV standard is a separate axis. Every
 * model was sold in NTSC and PAL form with identical logic but a different
 * crystal, scanline count and GTIA (whose PAL pin tells the OS which standard
 * it is running on), so the region is carried by the machine locale rather
 * than doubling the model list: `'us'` builds the NTSC machine and every
 * other locale the PAL one. Each model's OS ROM image serves both regions.
 *
 * The XL machines differ from the 400/800 in memory, not in the custom chips:
 * a 16K OS ROM (with a self-test block), PIA port B repurposed as a memory
 * control register, BASIC built into the 600XL and 800XL, and 64K of RAM that
 * can be uncovered from beneath the ROMs. The XE line (65XE, 130XE, 800XE) is
 * the 800XL's architecture in a cheaper case; the 130XE adds 64K of banked
 * extended RAM that PORTB window-maps over $4000-$7FFF for the CPU, ANTIC or
 * both.
 *
 *   model    RAM   OS image                  BASIC
 *   400      16K   10K OS rev B              cartridge
 *   800      48K   10K OS rev B              cartridge
 *   600XL    16K   16K XL OS rev 1 (3/1983)  built in
 *   800XL    64K   16K XL OS rev 2 (5/1983)  built in
 *   1200XL   64K   16K 1200XL OS rev 10      cartridge (none built in)
 *   65XE     64K   16K XL/XE OS rev 3 (3/85) built in
 *   130XE    128K  16K XL/XE OS rev 3 (3/85) built in
 *   800XE    64K   16K XL/XE OS rev 3 (3/85) built in
 *   5200     16K   2K BIOS                   none
 *
 * The 5200 SuperSystem is the 400's chip set (6502, ANTIC, GTIA, POKEY) in a
 * cartridge console: no PIA, no keyboard, tape or disk, a memory map of its own
 * (memory-5200.ts) and analogue controllers with a keypad. It was only sold in
 * NTSC form, so the locale does not matter to it.
 *
 * Every model can start with either of two firmware sets: Atari's own, as the
 * table lists it, or Altirra's open-source replacements (AltirraOS in its 10K
 * 400/800 or 16K XL/XE build, Altirra BASIC, and the 5200 OS). The computers
 * start with Altirra's until the user picks, the 5200 with Atari's.
 */

import type { FirmwareChoice, MachineLocale } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { atariTiming, type AtariTiming } from './constants.ts';

export type AtariModel =
  | 'atari400' | 'atari800'
  | 'atari600xl' | 'atari800xl' | 'atari1200xl'
  | 'atari65xe' | 'atari130xe' | 'atari800xe'
  | 'atari5200';

export type AtariRegion = 'ntsc' | 'pal';

/** Whose firmware a machine starts with. */
export type AtariFirmware = 'altirra' | 'atari';

export interface FirmwareImage {
  /** ROM-host source. */
  readonly source: string;
  /** Name the ROM pane shows. */
  readonly label: string;
}

export interface AtariModelInfo {
  /** Name as printed on the case ("800", "800XL"). */
  readonly name: string;
  /** Fitted RAM in KiB. */
  readonly ramKb: 16 | 48 | 64;
  /** Banked extended RAM beyond the 64K address space, in 16K banks (130XE). */
  readonly extBanks: 0 | 4;
  /** XL memory architecture: 16K OS, PORTB memory control, RAM under ROM. */
  readonly xl: boolean;
  /** BASIC is in ROM inside the machine rather than on a cartridge. */
  readonly builtinBasic: boolean;
  /** The OS (the 5200's BIOS) in each firmware set. */
  readonly os: Readonly<Record<AtariFirmware, FirmwareImage>>;
  /** The 400's membrane keyboard has no full-travel keys. */
  readonly membrane: boolean;
  /** The 5200: a cartridge console rather than a computer. */
  readonly console?: boolean;
}

/**
 * Altirra's firmware, all by Avery Lee: AltirraOS (the 10K 400/800 build and the
 * 16K XL/XE build, laid out like the Atari images they replace), Altirra BASIC,
 * an 8K drop-in for Atari BASIC, and the 2K 5200 OS. They are freely
 * redistributable: every source file carries the FSF all-permissive notice
 * ("Copying and distribution of this file, with or without modification, are
 * permitted in any medium without royalty provided the copyright notice and this
 * notice are preserved").
 */
export const ALTIRRA_OS_SOURCE = 'atari/altirraos-800.rom';
export const ALTIRRA_XL_OS_SOURCE = 'atari/altirraos-xl.rom';
export const ALTIRRA_BASIC_SOURCE = 'atari/altirra-basic.rom';
export const ALTIRRA_5200_OS_SOURCE = 'atari/altirra-5200.rom';

const ALTIRRA_OS_800: FirmwareImage = { source: ALTIRRA_OS_SOURCE, label: 'AltirraOS 3.44 (400/800)' };
const ALTIRRA_OS_XL: FirmwareImage = { source: ALTIRRA_XL_OS_SOURCE, label: 'AltirraOS 3.44 (XL/XE)' };

/** 400/800: OS rev B, as the later machines had it. */
const OS_800 = { altirra: ALTIRRA_OS_800, atari: { source: 'atari/os-rev-b.rom', label: 'Atari OS rev B' } };
/** An XL or XE with its own revision of the XL OS. */
const xlOs = (rev: 1 | 2 | 3 | 10) => ({
  altirra: ALTIRRA_OS_XL,
  atari: { source: `atari/xl-os-rev${rev}.rom`, label: `Atari ${rev === 3 ? 'XL/XE' : rev === 10 ? '1200XL' : 'XL'} OS rev ${rev}` },
});
const OS_5200 = {
  altirra: { source: ALTIRRA_5200_OS_SOURCE, label: 'Altirra 5200 OS' },
  atari: { source: 'atari/5200-bios.rom', label: 'Atari 5200 BIOS' },
};

/** BASIC: a cartridge on the 400/800/1200XL and the internal ROM of the others.
 *  Atari's is rev C, the last, without rev B's lock-ups. */
export const ATARI_BASIC: Readonly<Record<AtariFirmware, FirmwareImage>> = {
  altirra: { source: ALTIRRA_BASIC_SOURCE, label: 'Altirra BASIC 1.59' },
  atari: { source: 'atari/basic-rev-c.rom', label: 'Atari BASIC rev C' },
};

export const ATARI_MODEL_INFO: Readonly<Record<AtariModel, AtariModelInfo>> = {
  atari400: { name: '400', ramKb: 16, extBanks: 0, xl: false, builtinBasic: false, os: OS_800, membrane: true },
  atari800: { name: '800', ramKb: 48, extBanks: 0, xl: false, builtinBasic: false, os: OS_800, membrane: false },
  atari600xl: { name: '600XL', ramKb: 16, extBanks: 0, xl: true, builtinBasic: true, os: xlOs(1), membrane: false },
  atari800xl: { name: '800XL', ramKb: 64, extBanks: 0, xl: true, builtinBasic: true, os: xlOs(2), membrane: false },
  atari1200xl: { name: '1200XL', ramKb: 64, extBanks: 0, xl: true, builtinBasic: false, os: xlOs(10), membrane: false },
  atari65xe: { name: '65XE', ramKb: 64, extBanks: 0, xl: true, builtinBasic: true, os: xlOs(3), membrane: false },
  atari130xe: { name: '130XE', ramKb: 64, extBanks: 4, xl: true, builtinBasic: true, os: xlOs(3), membrane: false },
  atari800xe: { name: '800XE', ramKb: 64, extBanks: 0, xl: true, builtinBasic: true, os: xlOs(3), membrane: false },
  atari5200: { name: '5200', ramKb: 16, extBanks: 0, xl: false, builtinBasic: false, os: OS_5200, membrane: false, console: true },
};

export const ATARI_MODELS: readonly AtariModel[] = [
  'atari400', 'atari800', 'atari600xl', 'atari800xl', 'atari1200xl',
  'atari65xe', 'atari130xe', 'atari800xe', 'atari5200',
];

export function isAtariModel(model: MachineModel): model is AtariModel {
  return (ATARI_MODELS as readonly string[]).includes(model);
}

export function atariInfo(model: AtariModel): AtariModelInfo {
  return ATARI_MODEL_INFO[model];
}

/** The joystick port (from 0) for a light gun or pen: ANTIC's pen input is wired to
 *  the fourth port alone on the 400, and to every port on the others. */
export function atariLightPort(model: AtariModel): number {
  return model === 'atari400' ? 3 : 0;
}

const FIRMWARE_OPTIONS = [
  { value: 'altirra', label: 'Altirra' },
  { value: 'atari', label: 'Atari' },
] as const;

/** The firmware choice of a model. The 5200's is its own setting, since it
 *  starts with Atari's BIOS and the computers with AltirraOS. */
export function atariFirmwareChoice(model: AtariModel): FirmwareChoice & { readonly default: AtariFirmware } {
  return isAtari5200(model)
    ? { setting: 'atari5200-firmware', default: 'atari', options: FIRMWARE_OPTIONS }
    : { setting: 'atari-firmware', default: 'altirra', options: FIRMWARE_OPTIONS };
}

/** `value` as a firmware set, or the model's default for anything else. */
export function atariFirmware(model: AtariModel, value?: unknown): AtariFirmware {
  return value === 'altirra' || value === 'atari' ? value : atariFirmwareChoice(model).default;
}

/** TV standard for a machine locale: NTSC for the US, PAL otherwise. */
export function atariRegionForLocale(locale: MachineLocale | undefined): AtariRegion {
  return locale === 'us' ? 'ntsc' : 'pal';
}

/** The TV standard a model runs on in a locale: the 5200 was only made for
 *  NTSC. */
export function atariRegionFor(model: AtariModel, locale?: MachineLocale): AtariRegion {
  return isAtari5200(model) ? 'ntsc' : atariRegionForLocale(locale);
}

/** The 5200 console, which has its own memory map, cartridges and controllers. */
export function isAtari5200(model: AtariModel): boolean {
  return ATARI_MODEL_INFO[model].console === true;
}

export function atariTimingFor(region: AtariRegion): AtariTiming {
  return atariTiming(region === 'pal');
}

/** Fitted RAM in KiB, banked extended RAM included. */
export function atariRamKb(model: AtariModel): 16 | 48 | 64 | 128 {
  const info = ATARI_MODEL_INFO[model];
  return (info.ramKb + info.extBanks * 16) as 16 | 48 | 64 | 128;
}

/** Name as printed on the case ("400", "800XL"). */
export function atariModelName(model: AtariModel): string {
  return ATARI_MODEL_INFO[model].name;
}

/** Only the 400 has a membrane keyboard. */
export function atariIs400(model: AtariModel): boolean {
  return ATARI_MODEL_INFO[model].membrane;
}

/**
 * Size classification for a raw OS image.
 *
 * The 400/800 OS is 10K: a 2K floating-point package at $D800-$DFFF followed
 * by the 8K operating system at $E000-$FFFF; Atari's OS rev B and the AltirraOS
 * 400/800 build are both exactly that concatenation.
 *
 * The XL OS is 16K, laid out as the address space it covers from $C000: 4K at
 * $C000-$CFFF, then the 2K self-test block (which the hardware shows at
 * $5000-$57FF, since $D000-$D7FF is I/O), then the 10K from $D800.
 */
export const ATARI_OS_SIZE = 0x2800;
export const ATARI_XL_OS_SIZE = 0x4000;
/** The 5200's BIOS: a 1K character set at $F800, then 1K of code at $FC00. */
export const ATARI_5200_BIOS_SIZE = 0x800;
export const ATARI_FP_ROM_SIZE = 0x800;
export const ATARI_BASIC_ROM_SIZE = 0x2000;
