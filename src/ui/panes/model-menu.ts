/**
 * The model picker's contents: every machine the shell can be switched to,
 * grouped by the name on the badge.
 *
 * This lives apart from `HardwarePane` so it can be held against the machine
 * registry by a test. A model that exists but is not in this menu cannot be
 * selected at all, and nothing else would notice — `MODEL_LABELS` is exhaustive
 * over `MachineModel` so the compiler catches a missing *label*, but a missing
 * *menu entry* is invisible until someone goes looking for the machine.
 */

import type { MenuItem } from '@/ui/components/DropDownMenuButton.tsx';
import type { MachineLocale } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';

/** Full name shown on the model box once selected — keyed by model value. */
export const MODEL_LABELS: Record<MachineModel, string> = {
  'zx16k': 'ZX Spectrum 16K',
  'zx48k': 'ZX Spectrum 48K',
  'zx128k': 'ZX Spectrum 128K',
  'zx128kplus2': 'ZX Spectrum +2',
  'zx128kplus2a': 'ZX Spectrum +2A',
  'zx128kplus3': 'ZX Spectrum +3',
  pentagon128: 'Pentagon 128',
  pentagon512: 'Pentagon 512',
  pentagon1024: 'Pentagon 1024',
  scorpion256: 'Scorpion ZS-256',
  zx80: 'ZX80',
  zx81: 'ZX81',
  ts1000: 'Timex Sinclair 1000',
  ts1500: 'Timex Sinclair 1500',
  tc2048: 'Timex Computer 2048',
  // One model in two TV standards: NTSC is the Timex Sinclair 2068, PAL the Timex Computer 2068.
  ts2068: 'Timex 2068',
  cpc464: 'CPC 464',
  cpc664: 'CPC 664',
  cpc6128: 'CPC 6128',
  cpc464plus: 'CPC 464 Plus',
  cpc6128plus: 'CPC 6128 Plus',
  gx4000: 'GX4000',
  'einstein-tc01': 'Einstein TC-01',
  'einstein-256': 'Einstein 256',
  'hx-10': 'Toshiba HX-10',
  'hb-55': 'Sony HB-55',
  'hb-55p': 'Sony HB-55P',
  'nms-8245': 'Philips NMS 8245',
  mtx500: 'Memotech MTX500',
  mtx512: 'Memotech MTX512',
  rs128: 'Memotech RS128',
  lynx48: 'Camputers Lynx 48K',
  lynx96: 'Camputers Lynx 96K',
  lynx128: 'Camputers Lynx 128K',
  'jupiter-ace': 'Jupiter Ace',
  'sam-coupe': 'SAM Coupé',
  pcw8256: 'PCW 8256',
  pcw8512: 'PCW 8512',
  pcw9256: 'PCW 9256',
  pcw9512: 'PCW 9512',
  'acorn-system2': 'Acorn System 2',
  'acorn-system3': 'Acorn System 3',
  'acorn-system4': 'Acorn System 4',
  'acorn-system5': 'Acorn System 5',
  'bbc-a': 'BBC Micro Model A',
  'bbc-b': 'BBC Micro Model B',
  'bbc-b-plus': 'BBC Micro Model B+',
  'bbc-master': 'BBC Master 128',
  'bbc-compact': 'BBC Master Compact',
  electron: 'Electron',
  apple1: 'Apple I',
  vectrex: 'GCE Vectrex',
  g7000: 'Philips Videopac G7000',
  odyssey2: 'Magnavox Odyssey²',
  g7400: 'Philips Videopac+ G7400',
  apple2: 'Apple ][',
  'apple2-plus': 'Apple ][+',
  apple2e: 'Apple //e',
  'apple2e-enhanced': 'Apple //e Enhanced',
  apple2c: 'Apple //c',
  apple3: 'Apple ///',
  'apple3-plus': 'Apple /// Plus',
  ep64: 'Enterprise 64',
  ep128: 'Enterprise 128',
  atari400: 'Atari 400',
  atari800: 'Atari 800',
  atari600xl: 'Atari 600XL',
  atari800xl: 'Atari 800XL',
  atari1200xl: 'Atari 1200XL',
  atari65xe: 'Atari 65XE',
  atari130xe: 'Atari 130XE',
  atari800xe: 'Atari 800XE',
  atari5200: 'Atari 5200',
  atari2600: 'Atari 2600',
  c64: 'Commodore 64',
  vic20: 'Commodore VIC-20',
  c128: 'Commodore 128',
  atom: 'Acorn Atom',
  atmos: 'Oric Atmos',
  oric1: 'Oric-1',
  colecovision: 'ColecoVision (NTSC)',
  'colecovision-pal': 'ColecoVision (PAL)',
  sg1000: 'Sega SG-1000',
  sc3000: 'Sega SC-3000 (NTSC)',
  'sc3000-pal': 'Sega SC-3000 (PAL)',
  pet2001: 'Commodore PET 2001',
  pet3032: 'Commodore PET 3032',
  pet4032: 'Commodore PET 4032',
  pet8032: 'Commodore PET 8032',
  plus4: 'Commodore Plus/4',
  c16: 'Commodore 16',
  trs80m1: 'TRS-80 Model I',
  trs80m3: 'TRS-80 Model III',
  osborne1: 'Osborne 1',
  dragon32: 'Dragon 32',
  dragon64: 'Dragon 64',
  coco2: 'TRS-80 Color Computer 2',
  coco2b: 'TRS-80 Color Computer 2B',
  coco3: 'Tandy Color Computer 3',
  mz80k: 'Sharp MZ-80K',
  nc100: 'NC100 Notepad',
  nc150: 'NC150 Notepad',
  nc200: 'NC200 Notebook',
  'ti99-4a': 'TI-99/4A',
  mo5: 'Thomson MO5',
  to770: 'Thomson TO7/70',
};

/**
 * Manufacturer names the model menu drops from a second-level entry, because
 * the submenu (or the model itself) already says it: "Acorn > Atom", not
 * "Acorn > Acorn Atom". `MODEL_LABELS` keeps the full name for the model box.
 */
const MAKERS = [
  'Acorn', 'Apple', 'Atari', 'Camputers', 'Commodore', 'Memotech', 'Oric',
  'Sharp', 'Sony', 'Thomson', 'Timex', 'Toshiba',
] as const;

/** The menu's label for a model: `MODEL_LABELS` with the maker's own name
 *  dropped ("Acorn Atom" → "Atom"). A label that does not start with one
 *  ("ZX Spectrum 48K", "Einstein TC-01", "Oric-1") is left alone. */
export function menuLabel(model: MachineModel): string {
  const name = MODEL_LABELS[model];
  const maker = MAKERS.find((m) => name.startsWith(`${m} `));
  return maker ? name.slice(maker.length + 1) : name;
}

export const LOCALE_LABELS: Record<MachineLocale, string> = {
  uk: 'English',
  es: 'Español',
  fr: 'Français',
  it: 'Italiano',
  us: 'NTSC',
};

/** Models that have locale-specific ROM variants, and which locales. */
export const MODEL_LOCALES: Partial<Record<MachineModel, MachineLocale[]>> = {
  'zx48k': ['es'],
  'zx128k': ['es'],
  'zx128kplus2': ['fr', 'es'],
  'zx128kplus2a': ['es'],
  'zx128kplus3': ['es'],
  cpc464: ['fr', 'es'],
  cpc6128: ['fr'],
  // Sold in France and Italy. The bare name gives our own English one, made from
  // Amstrad's ROMs as the machine starts.
  nc150: ['fr', 'it'],
  // The Atari's locales are TV standards: 'uk' is the PAL machine (50 Hz,
  // 312 lines), 'us' the NTSC one (60 Hz, 262 lines). Both are listed, since
  // neither is a "default" a user would assume from the bare name.
  atari400: ['uk', 'us'],
  atari800: ['uk', 'us'],
  atari600xl: ['uk', 'us'],
  atari800xl: ['uk', 'us'],
  atari1200xl: ['uk', 'us'],
  atari65xe: ['uk', 'us'],
  atari130xe: ['uk', 'us'],
  atari800xe: ['uk', 'us'],
  c64: ['uk', 'us'],
  dragon32: ['uk', 'us'],
  dragon64: ['uk', 'us'],
  vic20: ['uk', 'us'],
  c128: ['uk', 'us'],
  ts2068: ['uk', 'us'],
  plus4: ['uk', 'us'],
  c16: ['uk', 'us'],
  'ti99-4a': ['uk', 'us'],
};

/** Models whose locale variants are TV standards rather than languages. */
const TV_STANDARD_MODELS: ReadonlySet<MachineModel> = new Set<MachineModel>([
  'atari400', 'atari800', 'atari600xl', 'atari800xl', 'atari1200xl',
  'atari65xe', 'atari130xe', 'atari800xe', 'c64', 'vic20', 'c128', 'ts2068', 'plus4', 'c16',
  'dragon32', 'dragon64', 'ti99-4a',
]);
const TV_STANDARD_LABELS: Partial<Record<MachineLocale, string>> = { uk: 'PAL', us: 'NTSC' };

/** Name of `locale` for `model`: 'PAL'/'NTSC' for a TV-standard model,
 *  otherwise the language. */
export function localeLabelFor(model: MachineModel, locale: MachineLocale): string {
  return (TV_STANDARD_MODELS.has(model) ? TV_STANDARD_LABELS[locale] : undefined) ?? LOCALE_LABELS[locale];
}

/** Suffix for the model button, or null when the bare model name says it
 *  all. TV-standard models always show theirs; others only a non-default
 *  locale they actually offer. */
export function modelLocaleSuffix(model: MachineModel, locale: MachineLocale): string | null {
  if (TV_STANDARD_MODELS.has(model)) return localeLabelFor(model, locale === 'us' ? 'us' : 'uk');
  if (locale === 'uk' || !MODEL_LOCALES[model]?.includes(locale)) return null;
  return LOCALE_LABELS[locale];
}

const FLAG_EMOJI: Record<MachineLocale, string> = {
  uk: '🇬🇧',
  es: '🇪🇸',
  fr: '🇫🇷',
  it: '🇮🇹',
  us: '🇺🇸',
};

/** Build a model menu entry. Models with locale variants get flag icons. */
/** One model entry. British Obscure mixes makers, so its entries keep the
 *  maker's name (`full`: "Memotech MTX500", "Oric Atmos"); everywhere else the
 *  submenu already names it and `menuLabel` drops it ("Commodore > 64"). */
function modelEntry(model: MachineModel, full = false): MenuItem {
  const label = full ? MODEL_LABELS[model] : menuLabel(model);
  const variants = MODEL_LOCALES[model];
  if (!variants) return { value: model, label };
  return {
    value: model,
    label,
    flags: variants.map(l => ({ locale: localeLabelFor(model, l), emoji: FLAG_EMOJI[l], value: `${model}:${l}` })),
  };
}

/**
 * Model menu: every machine, behind a submenu for the make that built it.
 * The maker submenus sit in alphabetical order, with the catch-all last. A
 * second-level entry carries the model's own name, not the maker's
 * ("Acorn > Atom"): `menuLabel` drops the maker from `MODEL_LABELS`.
 *
 * The niche British machines each sold in small numbers — now including the
 * two Orics — share one "British Obscure" group at the end rather than a
 * one-model submenu apiece.
 */
export const MODEL_MENU: MenuItem[] = [
  {
    value: 'acorn',
    label: 'Acorn',
    children: [
      modelEntry('atom'),
      modelEntry('acorn-system2'),
      modelEntry('acorn-system3'),
      modelEntry('acorn-system4'),
      modelEntry('acorn-system5'),
      modelEntry('bbc-a'),
      modelEntry('bbc-b'),
      modelEntry('bbc-b-plus'),
      modelEntry('bbc-master'),
      modelEntry('bbc-compact'),
      modelEntry('electron'),
    ],
  },
  {
    value: 'amstrad',
    label: 'Amstrad',
    children: [
      modelEntry('cpc464'),
      modelEntry('cpc664'),
      modelEntry('cpc6128'),
      modelEntry('cpc464plus'),
      modelEntry('cpc6128plus'),
      modelEntry('gx4000'),
      modelEntry('pcw8256'),
      modelEntry('pcw8512'),
      modelEntry('pcw9256'),
      modelEntry('pcw9512'),
      modelEntry('nc100'),
      modelEntry('nc150'),
      modelEntry('nc200'),
    ],
  },
  {
    value: 'apple',
    label: 'Apple',
    children: [
      modelEntry('apple1'),
      modelEntry('apple2'),
      modelEntry('apple2-plus'),
      modelEntry('apple2e'),
      modelEntry('apple2e-enhanced'),
      modelEntry('apple2c'),
      modelEntry('apple3'),
      modelEntry('apple3-plus'),
    ],
  },
  {
    value: 'atari',
    label: 'Atari',
    children: [
      // By the year each went on sale: 1977, 1979, 1982, 1983, 1985, 1987.
      modelEntry('atari2600'),
      modelEntry('atari400'),
      modelEntry('atari800'),
      modelEntry('atari5200'),
      modelEntry('atari1200xl'),
      modelEntry('atari600xl'),
      modelEntry('atari800xl'),
      modelEntry('atari65xe'),
      modelEntry('atari130xe'),
      modelEntry('atari800xe'),
    ],
  },
  {
    value: 'coleco',
    label: 'Coleco',
    children: [
      modelEntry('colecovision'),
      modelEntry('colecovision-pal'),
    ],
  },
  {
    value: 'commodore',
    label: 'Commodore',
    children: [
      modelEntry('pet2001'),
      modelEntry('pet3032'),
      modelEntry('pet4032'),
      modelEntry('pet8032'),
      modelEntry('vic20'),
      modelEntry('c16'),
      modelEntry('plus4'),
      modelEntry('c64'),
      modelEntry('c128'),
    ],
  },
  {
    value: 'gce',
    label: 'GCE',
    children: [
      modelEntry('vectrex'),
    ],
  },
  {
    value: 'msx',
    label: 'MSX',
    children: [
      modelEntry('hx-10'),
      modelEntry('hb-55'),
      modelEntry('hb-55p'),
      modelEntry('nms-8245'),
    ],
  },
  {
    value: 'philips',
    label: 'Philips',
    children: [
      modelEntry('g7000'),
      modelEntry('odyssey2'),
      modelEntry('g7400'),
    ],
  },
  {
    value: 'osborne',
    label: 'Osborne',
    children: [
      modelEntry('osborne1'),
    ],
  },
  {
    value: 'sega',
    label: 'Sega',
    children: [
      modelEntry('sg1000'),
      modelEntry('sc3000'),
      modelEntry('sc3000-pal'),
    ],
  },
  {
    value: 'sharp',
    label: 'Sharp',
    children: [
      modelEntry('mz80k'),
    ],
  },
  {
    value: 'sinclair',
    label: 'Sinclair',
    children: [
      modelEntry('zx80'),
      modelEntry('zx81'),
      modelEntry('zx16k'),
      modelEntry('zx48k'),
      modelEntry('zx128k'),
      modelEntry('zx128kplus2'),
      modelEntry('zx128kplus2a'),
      modelEntry('zx128kplus3'),
      // Sinclair-derived machines, one level down: Timex's own, and the clones.
      {
        value: 'timex',
        label: 'Timex',
        children: [
          modelEntry('ts1000'),
          modelEntry('ts1500'),
          modelEntry('tc2048'),
          modelEntry('ts2068'),
        ],
      },
      {
        value: 'sinclair-clones',
        label: 'Clones',
        children: [
          modelEntry('pentagon128'),
          modelEntry('pentagon512'),
          modelEntry('pentagon1024'),
          modelEntry('scorpion256'),
        ],
      },
    ],
  },
  {
    value: 'tandy',
    label: 'Tandy',
    children: [
      modelEntry('trs80m1'),
      modelEntry('trs80m3'),
      modelEntry('coco2'),
      modelEntry('coco2b'),
      modelEntry('coco3'),
    ],
  },
  {
    value: 'texas-instruments',
    label: 'Texas Instruments',
    children: [
      modelEntry('ti99-4a'),
    ],
  },
  {
    value: 'thomson',
    label: 'Thomson',
    children: [
      modelEntry('mo5'),
      modelEntry('to770'),
    ],
  },
  {
    value: 'british-obscure',
    label: 'British Obscure',
    children: [
      modelEntry('dragon32', true),
      modelEntry('dragon64', true),
      // Einstein — Tatung's UK division.
      modelEntry('einstein-tc01', true),
      modelEntry('einstein-256', true),
      // Memotech MTX.
      modelEntry('mtx500', true),
      modelEntry('mtx512', true),
      modelEntry('rs128', true),
      // Camputers Lynx.
      modelEntry('lynx48', true),
      modelEntry('lynx96', true),
      modelEntry('lynx128', true),
      // Miles Gordon Technology.
      modelEntry('sam-coupe', true),
      // Jupiter Cantab.
      modelEntry('jupiter-ace', true),
      // Enterprise.
      modelEntry('ep64', true),
      modelEntry('ep128', true),
      // Oric (Tangerine).
      modelEntry('atmos', true),
      modelEntry('oric1', true),
    ],
  },
];

/** Every model the menu can reach, in menu order, through any depth of submenus. */
export function menuModels(items: readonly MenuItem[] = MODEL_MENU): string[] {
  return items.flatMap(item => item.children ? menuModels(item.children) : [item.value]);
}

/** The submenu `value` is the value of, searched at any depth. */
export function findMenuGroup(value: string, items: readonly MenuItem[] = MODEL_MENU): MenuItem | undefined {
  for (const item of items) {
    if (item.value === value && item.children) return item;
    const found = item.children ? findMenuGroup(value, item.children) : undefined;
    if (found) return found;
  }
  return undefined;
}

/** Preserve submenu order, hiding empty makers and nested groups offline. */
export function offlineMenu(models: ReadonlySet<string>, items: MenuItem[] = MODEL_MENU): MenuItem[] {
  return items.flatMap(item => {
    if (!item.children) return models.has(item.value) ? [item] : [];
    const children = offlineMenu(models, item.children);
    return children.length ? [{ ...item, children }] : [];
  });
}

/** Each submenu gets a separate offline row. Only its direct models count
 * towards the checkbox and size, so a child never belongs to two rows. */
export function offlineGroups(items: readonly MenuItem[] = MODEL_MENU): { label: string; models: MachineModel[] }[] {
  return items.flatMap(group => {
    if (!group.children) return [];
    const models = group.children.filter(item => !item.children && item.value in MODEL_LABELS)
      .map(item => item.value as MachineModel);
    const label = group.value === 'sinclair-clones' ? 'Sinclair Clones' : group.label;
    const nested = offlineGroups(group.children);
    return models.length ? [{ label, models }, ...nested] : nested;
  });
}
