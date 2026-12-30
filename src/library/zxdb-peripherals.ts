/**
 * The peripherals a title works with, for the library's Peripheral filter.
 *
 * ZXDB lists hardware as entries of its own, and its `relations` table says which
 * programs require (`h`) or support (`t`) one. Joysticks are left out: nearly every
 * game takes one.
 */

/** Filter headings, in menu order. */
export const PERIPHERAL_GROUPS = [
  'Light gun', 'Light pen', 'Mouse', 'Speech', 'Sound & music', 'Video', 'Graphics',
  'Storage', 'Modem & network', 'Printer', 'Other',
] as const;
export type PeripheralGroup = typeof PERIPHERAL_GROUPS[number];

/** ZXDB's own hardware genres. Those not named here go under Other. */
const GENRE_GROUPS: Readonly<Record<string, PeripheralGroup | null>> = {
  'Hardware: Mouse': 'Mouse',
  'Hardware: Sound/Speech': 'Sound & music',
  'Hardware: Music': 'Sound & music',
  'Hardware: Graphics': 'Graphics',
  'Hardware: Disk': 'Storage',
  'Hardware: Cassette': 'Storage',
  'Hardware: Network': 'Modem & network',
  'Hardware: Printer': 'Printer',
  'Hardware: Joystick': null,
  'Hardware: Computer': null,
};

/** ZXDB has no genre for the first three, and files Turbo Sound as an add-on. */
const BY_NAME: readonly [RegExp, PeripheralGroup][] = [
  [/light (gun|phaser|rifle)|gun ?stick/i, 'Light gun'],
  [/light ?(pen|writer)|datapen|l[aá]piz [oó]ptico/i, 'Light pen'],
  [/speech|talk|orator|vox|voice|vocal|chatterbox|speak easy/i, 'Speech'],
  [/turbo ?sound/i, 'Sound & music'],
];

/** The heading a ZXDB hardware entry goes under, or null for one to leave out. */
export function peripheralGroup(name: string, genre: string | null): PeripheralGroup | null {
  const group = GENRE_GROUPS[genre ?? ''];
  if (group === null) return null;
  return BY_NAME.find(([re]) => re.test(name))?.[1] ?? group ?? 'Other';
}

/** ZXDB hardware entry ids used below. */
const AMX_MOUSE = 1000014, MAGNUM = 1000237, MUSIC_MACHINE = 1000280, GENERAL_SOUND = 1000171, PIN_PEN = 1000752;

/** What ZXDB says only in a program's remarks: program entry → hardware entry. */
export const REMARKED_LINKS: readonly (readonly [number, number])[] = [
  [7915, AMX_MOUSE],         // The Art Studio
  [11292, MAGNUM],           // James Bond 007 Action Pack
  [11305, MAGNUM],           // Megaplay 2
  [12467, MUSIC_MACHINE],    // Sample Editor
  [17867, PIN_PEN],          // Sistema Grafico PIN
  [25426, GENERAL_SOUND],    // Sea Dragon
];

/** Light pen software whose pen has no hardware entry in ZXDB, or no link to one. */
export const OTHER_LIGHT_PENS: readonly number[] = [
  8361,    // Light Pen (Apina)
  17612,   // Tenkolek Light Pen
  20812,   // Trojan Light Pen
  20892,   // The Light Pen (Add-On Electronics)
  42037,   // Light Pen (JG Componentes)
  43374,   // Light Pen Turbo
];

/** ZXDB files this one as a feature of the program: `tags` id. */
export const ULAPLUS_TAG = 1023;
/** ULAplus in the remarks alone. */
export const REMARKED_ULAPLUS: readonly number[] = [
  20176,   // Arcade Game Designer
  30259,   // R-Swype Reloaded
  39536,   // Advanced Fishing Simulator
];
