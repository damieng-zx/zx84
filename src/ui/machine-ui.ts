/**
 * UI-side machine manifest — maps a machine *kind* to the Solid components each
 * machine folder contributes to the otherwise machine-blind UI.
 *
 * This is the ONE file under `src/ui` allowed to import a concrete
 * machine folder (see the `ui-no-concrete-machines` dependency-cruiser rule).
 * Everything else in the UI reaches machine specifics through services, the
 * descriptor's `ui` capabilities (`@/state/machine-caps.ts`), or this manifest.
 *
 * Contributions are code-split (`lazy`) so a machine's UI bundle only loads when
 * that machine is selected — the registry itself stays headless (no solid-js).
 */

import { lazy, type Component } from 'solid-js';
import type { MachineKind } from '@/machines/machine.ts';
import type { PeripheralInfo } from '@/machines/machine.ts';
import type { PeripheralApplier, PeripheralValue } from '@/shell/peripherals.ts';

/** What a machine's own Peripherals-pane control is given: its entry, and the
 *  pane's fitting path (settings, exclusions, then the applier). */
export interface PeripheralControlProps {
  readonly info: PeripheralInfo;
  readonly fit: (value: PeripheralValue) => void;
}

/**
 * A machine's own code for some of its Peripherals-pane entries, each keyed by
 * peripheral id. Every field is optional: an entry it does not name is drawn
 * and fitted generically from its `PeripheralInfo`.
 */
export interface PeripheralUi {
  /** Fits or removes the peripheral in place of its generic `fit`. Runs after
   *  the setting (and any removals it excludes) have been written. */
  readonly apply?: Readonly<Record<string, PeripheralApplier>>;
  /** Replaces the row's generic switch or list (several settings behind one
   *  entry, say). */
  readonly controls?: Readonly<Record<string, Component<PeripheralControlProps>>>;
  /** Drawn beside the switch while the peripheral is fitted (a freeze button). */
  readonly accessories?: Readonly<Record<string, Component>>;
  /** Drawn under the row, across the pane, while it is fitted (a printout). */
  readonly details?: Readonly<Record<string, Component>>;
}

/** Per-machine UI contributions. Any field may be absent (the machine doesn't
 *  contribute that piece of UI); the generic host then renders nothing there. */
export interface MachineUiContribution {
  /** Machine-specific options block inside the Hardware pane. */
  readonly HardwareSection?: Component;
  /** The machine's own Peripherals-pane code (see {@link PeripheralUi}),
   *  imported when the pane first shows the machine. */
  readonly Peripherals?: () => Promise<PeripheralUi>;
  /** On-screen keyboard overlay rendered beneath the screen. */
  readonly Keyboard?: Component;
  /** System-variables pane body. */
  readonly SysVars?: Component;
  /** Software-library browser. */
  readonly LibraryBrowser?: Component;
  /** Scan live RAM for character fonts into the shared font store (Fonts
   *  pane "Hunt"). Dynamically imported on first use, so the machine's
   *  bundle only loads when its Hunt actually runs. */
  readonly HuntFonts?: () => void;
}

/**
 * Keys are held to `MachineKind` by `satisfies`, so a machine renamed in the
 * SPI fails `tsc` here rather than silently losing its contributions. The map
 * is `Partial` because a machine with no UI contribution is legitimate.
 */
const CONTRIBUTIONS = {
  'sam-coupe': {
    HardwareSection: lazy(() =>
      import('@/machines/sam-coupe/ui/hardware-section.tsx').then(m => ({ default: m.SamCoupeHardwareSection }))),
    Keyboard: lazy(() =>
      import('@/machines/sam-coupe/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  spectrum: {
    HardwareSection: lazy(() =>
      import('@/machines/spectrum/ui/hardware-section.tsx').then(m => ({ default: m.SpectrumHardwareSection }))),
    Peripherals: () => import('@/machines/spectrum/ui/add-ons.tsx').then(m => m.spectrumAddOnUi),
    Keyboard: lazy(() =>
      import('@/machines/spectrum/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
    SysVars: lazy(() =>
      import('@/machines/spectrum/ui/SysVars.tsx').then(m => ({ default: m.SysVars }))),
    LibraryBrowser: lazy(() =>
      import('@/machines/spectrum/ui/LibraryBrowser.tsx').then(m => ({ default: m.LibraryBrowser }))),
    HuntFonts: () =>
      import('@/machines/spectrum/ui/font-hunt.ts').then(m => m.huntSpectrumFonts()),
  },
  cpc: {
    HardwareSection: lazy(() =>
      import('@/machines/cpc/ui/hardware-section.tsx').then(m => ({ default: m.CpcHardwareSection }))),
    Peripherals: () => import('@/machines/cpc/ui/add-ons.tsx').then(m => m.cpcAddOnUi),
    Keyboard: lazy(() =>
      import('@/machines/cpc/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  einstein: {
    HardwareSection: lazy(() =>
      import('@/machines/einstein/ui/hardware-section.tsx').then(m => ({ default: m.EinsteinHardwareSection }))),
    Peripherals: () => import('@/machines/einstein/ui/add-ons.ts').then(m => m.einsteinAddOnUi),
    Keyboard: lazy(() =>
      import('@/machines/einstein/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
    LibraryBrowser: lazy(() =>
      import('@/machines/einstein/ui/LibraryBrowser.tsx').then(m => ({ default: m.EinsteinLibraryBrowser }))),
  },
  dragon: {
    Peripherals: () => import('@/machines/dragon/ui/add-ons.ts').then(m => m.dragonAddOnUi),
    Keyboard: lazy(() =>
      import('@/machines/dragon/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  ti99: {
    HardwareSection: lazy(() =>
      import('@/machines/ti99/ui/hardware-section.tsx').then(m => ({ default: m.Ti99HardwareSection }))),
    Peripherals: () => import('@/machines/ti99/ui/add-ons.ts').then(m => m.ti99AddOnUi),
    Keyboard: lazy(() =>
      import('@/machines/ti99/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
    LibraryBrowser: lazy(() =>
      import('@/machines/ti99/ui/LibraryBrowser.tsx').then(m => ({ default: m.Ti99LibraryBrowser }))),
  },
  coco: {
    Peripherals: () => import('@/machines/coco/ui/add-ons.tsx').then(m => m.cocoAddOnUi),
    Keyboard: lazy(() =>
      import('@/machines/coco/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  mz80: {
    HardwareSection: lazy(() =>
      import('@/machines/mz80/ui/hardware-section.tsx').then(m => ({ default: m.Mz80HardwareSection }))),
  },
  thomson: {
    Peripherals: () => import('@/machines/thomson/ui/add-ons.ts').then(m => m.thomsonAddOnUi),
    Keyboard: lazy(() =>
      import('@/machines/thomson/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  trs80: {
    HardwareSection: lazy(() =>
      import('@/machines/trs80/ui/hardware-section.tsx').then(m => ({ default: m.Trs80HardwareSection }))),
    Keyboard: lazy(() =>
      import('@/machines/trs80/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  osborne: {
    HardwareSection: lazy(() =>
      import('@/machines/osborne/ui/hardware-section.tsx').then(m => ({ default: m.OsborneHardwareSection }))),
    Keyboard: lazy(() =>
      import('@/machines/osborne/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
    LibraryBrowser: lazy(() =>
      import('@/machines/osborne/ui/LibraryBrowser.tsx').then(m => ({ default: m.OsborneLibraryBrowser }))),
  },
  atari: {
    HardwareSection: lazy(() =>
      import('@/machines/atari/ui/hardware-section.tsx').then(m => ({ default: m.AtariHardwareSection }))),
    Keyboard: lazy(() =>
      import('@/machines/atari/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  atari2600: {
    HardwareSection: lazy(() =>
      import('@/machines/atari2600/ui/hardware-section.tsx').then(m => ({ default: m.Atari2600HardwareSection }))),
    Keyboard: lazy(() =>
      import('@/machines/atari2600/ui/keyboard/SwitchPane.tsx').then(m => ({ default: m.SwitchPane }))),
  },
  msx: {
    HardwareSection: lazy(() =>
      import('@/machines/msx/ui/hardware-section.tsx').then(m => ({ default: m.MsxHardwareSection }))),
    Peripherals: () => import('@/machines/msx/ui/add-ons.tsx').then(m => m.msxAddOnUi),
    Keyboard: lazy(() =>
      import('@/machines/msx/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  mtx: {
    Peripherals: () => import('@/machines/mtx/ui/add-ons.tsx').then(m => m.mtxAddOnUi),
    Keyboard: lazy(() =>
      import('@/machines/mtx/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
    LibraryBrowser: lazy(() =>
      import('@/machines/mtx/ui/LibraryBrowser.tsx').then(m => ({ default: m.MtxLibraryBrowser }))),
  },
  lynx: {
    Keyboard: lazy(() =>
      import('@/machines/lynx/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
    LibraryBrowser: lazy(() =>
      import('@/machines/lynx/ui/LibraryBrowser.tsx').then(m => ({ default: m.LynxLibraryBrowser }))),
  },
  c64: {
    Keyboard: lazy(() =>
      import('@/machines/c64/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  apple2: {
    Keyboard: lazy(() =>
      import('@/machines/apple2/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  apple3: {
    HardwareSection: lazy(() =>
      import('@/machines/apple3/ui/hardware-section.tsx').then(m => ({ default: m.Apple3HardwareSection }))),
    Keyboard: lazy(() =>
      import('@/machines/apple3/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  vic20: {
    Keyboard: lazy(() =>
      import('@/machines/vic20/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  c128: {
    HardwareSection: lazy(() =>
      import('@/machines/c128/ui/hardware-section.tsx').then(m => ({ default: m.C128HardwareSection }))),
    Keyboard: lazy(() =>
      import('@/machines/c128/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  pet: {
    HardwareSection: lazy(() =>
      import('@/machines/pet/ui/hardware-section.tsx').then(m => ({ default: m.PetHardwareSection }))),
    Keyboard: lazy(() =>
      import('@/machines/pet/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  sg1000: {
    HardwareSection: lazy(() =>
      import('@/machines/sg1000/ui/hardware-section.tsx').then(m => ({ default: m.Sg1000HardwareSection }))),
    Keyboard: lazy(() =>
      import('@/machines/sg1000/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  plus4: {
    Keyboard: lazy(() =>
      import('@/machines/plus4/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  apple1: {
    HardwareSection: lazy(() =>
      import('@/machines/apple1/ui/hardware-section.tsx').then(m => ({ default: m.Apple1HardwareSection }))),
    Keyboard: lazy(() =>
      import('@/machines/apple1/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  zx8x: {
    HardwareSection: lazy(() =>
      import('@/machines/zx8x/ui/hardware-section.tsx').then(m => ({ default: m.Zx8xHardwareSection }))),
    Peripherals: () => import('@/machines/zx8x/ui/add-ons.tsx').then(m => m.zx8xAddOnUi),
    Keyboard: lazy(() =>
      import('@/machines/zx8x/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
    LibraryBrowser: lazy(() =>
      import('@/machines/zx8x/ui/LibraryBrowser.tsx').then(m => ({ default: m.Zx8xLibraryBrowser }))),
  },
  colecovision: {
    Keyboard: lazy(() =>
      import('@/machines/colecovision/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
    LibraryBrowser: lazy(() =>
      import('@/machines/colecovision/ui/LibraryBrowser.tsx').then(m => ({ default: m.ColecovisionLibraryBrowser }))),
  },
  vectrex: {
    LibraryBrowser: lazy(() =>
      import('@/machines/vectrex/ui/LibraryBrowser.tsx').then(m => ({ default: m.VectrexLibraryBrowser }))),
  },
  videopac: {
    Keyboard: lazy(() =>
      import('@/machines/videopac/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
    LibraryBrowser: lazy(() =>
      import('@/machines/videopac/ui/LibraryBrowser.tsx').then(m => ({ default: m.VideopacLibraryBrowser }))),
  },
  'jupiter-ace': {
    Keyboard: lazy(() =>
      import('@/machines/jupiter-ace/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
    LibraryBrowser: lazy(() =>
      import('@/machines/jupiter-ace/ui/LibraryBrowser.tsx').then(m => ({ default: m.AceLibraryBrowser }))),
  },
  nc100: {
    HardwareSection: lazy(() =>
      import('@/machines/nc100/ui/hardware-section.tsx').then(m => ({ default: m.Nc100HardwareSection }))),
    Keyboard: lazy(() =>
      import('@/machines/nc100/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  pcw: {
    HardwareSection: lazy(() =>
      import('@/machines/pcw/ui/hardware-section.tsx').then(m => ({ default: m.PcwHardwareSection }))),
    Keyboard: lazy(() =>
      import('@/machines/pcw/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
    LibraryBrowser: lazy(() =>
      import('@/machines/pcw/ui/LibraryBrowser.tsx').then(m => ({ default: m.PcwLibraryBrowser }))),
  },
  bbc: {
    HardwareSection: lazy(() =>
      import('@/machines/bbc/ui/hardware-section.tsx').then(m => ({ default: m.BbcHardwareSection }))),
    Peripherals: () => import('@/machines/bbc/ui/add-ons.tsx').then(m => m.bbcAddOnUi),
    Keyboard: lazy(() =>
      import('@/machines/bbc/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  electron: {
    Keyboard: lazy(() =>
      import('@/machines/electron/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  atom: {
    HardwareSection: lazy(() =>
      import('@/machines/atom/ui/hardware-section.tsx').then(m => ({ default: m.AtomHardwareSection }))),
    Keyboard: lazy(() =>
      import('@/machines/atom/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
    LibraryBrowser: lazy(() =>
      import('@/machines/atom/ui/LibraryBrowser.tsx').then(m => ({ default: m.AtomLibraryBrowser }))),
  },
  // The System machines use the same ASCII deck as the Atom; each supplies its
  // own driver (the Atom a matrix cell, the System an ASCII code).
  'acorn-system': {
    Keyboard: lazy(() =>
      import('@/machines/acorn-system/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
  oric: {
    Keyboard: lazy(() =>
      import('@/machines/oric/ui/keyboard/KeyboardPane.tsx').then(m => ({ default: m.KeyboardPane }))),
  },
} as const satisfies Partial<Record<MachineKind, MachineUiContribution>>;

/** The UI contributions for a machine kind (empty object when none registered). */
export function machineUi(kind: string): MachineUiContribution {
  // The cast widens the known-kind keys so an unknown kind still degrades to an
  // empty contribution; the literal above is what `tsc` checks against the SPI.
  return (CONTRIBUTIONS as Readonly<Record<string, MachineUiContribution>>)[kind] ?? {};
}
