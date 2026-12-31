/**
 * Concrete-machine access for MCP tools — THE single sanctioned module that
 * narrows the machine-blind handle to a concrete class.
 *
 * The generic debug tools (registers, stepping, memory, trace, breakpoints) go
 * through `state.spec.services.debug`; the tools here are genuinely machine-
 * specific (Multiface button, VTX-5000, Beta Disk paging, +3 FDC forensics,
 * keyboard matrices) and reach the concrete machine the way a bench probe
 * reaches a board. TODO(P9): fold the remaining media/peripheral tools onto
 * service seams where worthwhile; until then all concrete access funnels here.
 */

import type { Spectrum } from '../src/machines/spectrum/spectrum.ts';
import type { CpcMachine } from '../src/machines/cpc/cpc-machine.ts';
import type { AtariMachine } from '../src/machines/atari/atari-machine.ts';
import type { AtariFirmware } from '../src/machines/atari/models.ts';
import type { MsxMachine } from '../src/machines/msx/msx-machine.ts';
import type { Sg1000Machine } from '../src/machines/sg1000/sg1000-machine.ts';
import type { EinsteinMachine } from '../src/machines/einstein/einstein-machine.ts';
import type { SamCoupeMachine } from '../src/machines/sam-coupe/sam-coupe.ts';
import type { ColecovisionMachine } from '../src/machines/colecovision/colecovision-machine.ts';
import type { MtxMachine } from '../src/machines/mtx/mtx-machine.ts';
import type { C64Machine } from '../src/machines/c64/c64-machine.ts';
import type { C128Machine } from '../src/machines/c128/c128-machine.ts';
import type { PetMachine } from '../src/machines/pet/pet-machine.ts';
import type { Plus4Machine } from '../src/machines/plus4/plus4-machine.ts';
import type { ElectronMachine } from '../src/machines/electron/electron-machine.ts';
import type { VectrexMachine } from '../src/machines/vectrex/vectrex-machine.ts';
import type { UPD765A } from '../src/cores/upd765a.ts';
import type { Machine } from '../src/machines/machine.ts';
import { isZx81Class, zx8xBuiltinRamKb } from '../src/machines/zx8x/models.ts';
import { session, state, type InitMachineOptions } from './state.ts';
import { fetchRomSource } from './rom-fetch.ts';

function narrow<T>(kind: Machine['kind']): T | null {
  const m: Machine | undefined = state.spec;
  return m && m.kind === kind ? (m as unknown as T) : null;
}

export function dragonDosFitted(): boolean {
  return state.spec?.descriptor.ui.requires?.builtinDisk === 'dragon-fdc' && !!state.spec.services.disks?.drives.length;
}

/** Internal RAM of the active SAM Coupé, or undefined on another machine. */
export function samRam(): '256k' | '512k' | undefined {
  const sam = narrow<SamCoupeMachine>('sam-coupe');
  return sam ? `${sam.memory.ramKb}k` : undefined;
}

/** The active machine as a Spectrum, or null. Spectrum-only tools use this to
 *  bail gracefully on other machines. */
export function activeSpectrum(): Spectrum | null {
  return narrow<Spectrum>('spectrum');
}

/** The active machine as a VectrexMachine, or null otherwise. */
export function activeVectrex(): VectrexMachine | null {
  return narrow<VectrexMachine>('vectrex');
}

/** The active machine as an AtariMachine, or null. The Atari-only beam events
 *  (display list, DMA, the renderer's HSCROL decisions) are switched on here. */
export function activeAtari(): AtariMachine | null {
  return narrow<AtariMachine>('atari');
}

/** The active machine as a CpcMachine, or null otherwise. */
export function activeCpc(): CpcMachine | null {
  return narrow<CpcMachine>('cpc');
}

/** The active machine as an MsxMachine, or null otherwise. */
export function activeMsx(): MsxMachine | null {
  return narrow<MsxMachine>('msx');
}

/** The active machine as an SG-1000 or SC-3000, or null otherwise. */
export function activeSg1000(): Sg1000Machine | null {
  return narrow<Sg1000Machine>('sg1000');
}

/** The active machine as an EinsteinMachine, or null otherwise. */
export function activeEinstein(): EinsteinMachine | null {
  return narrow<EinsteinMachine>('einstein');
}

/** The active Commodore 64, or null otherwise. */
export function activeC64(): C64Machine | null {
  return narrow<C64Machine>('c64');
}

/** The active Commodore 128, or null otherwise. */
export function activeC128(): C128Machine | null {
  return narrow<C128Machine>('c128');
}

/** The active Commodore 64 or 128 (they share the serial bus, drives and SID), or null otherwise. */
export function activeCbm64(): C64Machine | C128Machine | null {
  return activeC64() ?? activeC128();
}

/** The active machine if its Commodore disk drives can be fitted from the
 *  bench: a 64, a 128, a Plus/4, a C16 or a PET. Null otherwise. */
export function activeCbmDriveHost(): C64Machine | C128Machine | Plus4Machine | PetMachine | null {
  return activeCbm64() ?? narrow<Plus4Machine>('plus4') ?? narrow<PetMachine>('pet');
}

/** The active ColecoVision, or null otherwise. */
export function activeColecovision(): ColecovisionMachine | null {
  return narrow<ColecovisionMachine>('colecovision');
}

/** The active Memotech MTX motherboard, or null otherwise. */
export function activeMtx(): MtxMachine | null {
  return narrow<MtxMachine>('mtx');
}

/** The built-in uPD765A of the active +3/CPC, or null (sector-level tools). */
export function activeFdc(): UPD765A | null {
  return activeSpectrum()?.fdc ?? activeCpc()?.fdc ?? null;
}

/** Structural view of a machine's floppy chip for log wiring. Every machine
 *  carries a concrete `fdc` field (the MSX's is an unwired stub); probing it
 *  here keeps the cast inside the sanctioned seam. */
export interface FdcLogSink {
  logFn: ((...args: unknown[]) => void) | null;
}

/** The machine's FDC log sink, or null when the machine has no floppy chip. */
export function fdcLogSink(machine: Machine): FdcLogSink | null {
  return (machine as unknown as { fdc?: FdcLogSink }).fdc ?? null;
}

// ── Headless launch knobs ─────────────────────────────────────────────
// Family-specific headless tweaks, consolidated here so state.ts stays
// machine-blind. The zx8x hardware flags double as MCP session state: the
// model tool reports them and the library loader applies catalog requirements.

let zx8x16k = false;
let zx81Udg = false;
let zx81Udg128 = false;
let zx81Wrx = false;
let zx81Memotech = false;
let zx81QuickSilva = false;
let electronPlus1 = false;
let electronPlus3 = false;
let electronDfs = false;
// Realistic floppy timing is a session setting the `disk_timing` tool sets, so
// a machine rebuilt by a model switch keeps it.
let diskRealTiming = false;
export function mcpDiskRealTiming(): boolean { return diskRealTiming; }
export function setMcpDiskRealTiming(on: boolean): void { diskRealTiming = on; }

/** Whose firmware the active Atari runs. */
export function atariFirmwareSet(): AtariFirmware | undefined {
  return activeAtari()?.firmware;
}

export function atariVbxe(): 'none' | 'd640' | 'd740' {
  const base = activeAtari()?.vbxe?.base;
  return base === 0xd640 ? 'd640' : base === 0xd740 ? 'd740' : 'none';
}

/** Whether the active ZX80/ZX81 session has the 16KB RAM pack fitted. */
export function zx8x16kRam(): boolean { return zx8x16k; }

/** Whether the active ZX81 session has UDG character RAM fitted. */
export function zx81UdgRam(): boolean { return zx81Udg; }

/** Whether the active ZX81 session has 128-character UDG RAM fitted. */
export function zx81Udg128Ram(): boolean { return zx81Udg128; }

/** Whether the active ZX81 session has WRX bitmap RAM fitted. */
export function zx81WrxHires(): boolean { return zx81Wrx; }

/** Whether the active ZX81 session has a Memotech HRG board fitted. */
export function zx81MemotechHrg(): boolean { return zx81Memotech; }

/** Whether the active ZX81 session has a QuickSilva HRG board fitted. */
export function zx81QuickSilvaHrg(): boolean { return zx81QuickSilva; }

/** The active Acorn Electron, or null otherwise. Its expansions (Plus 1,
 *  Plus 3, DFS) are fitted at build time, so the MCP tool drives them through
 *  initMachine and reads their state from the machine. */
export function activeElectron(): ElectronMachine | null {
  return narrow<ElectronMachine>('electron');
}

/** Apply per-family headless knobs to a freshly created machine, before its
 *  ROM is installed and it is reset. Returns a short status fragment for
 *  initMachine's ready line. */
export async function applyHeadlessKnobs(machine: Machine, options: InitMachineOptions): Promise<string> {
  zx8x16k = machine.kind === 'zx8x' ? (options.zx8x16kRam ?? false) : false;
  const requested = isZx81Class(machine.model) ? [
    options.zx81QuickSilvaHrg && 'quicksilva',
    options.zx81MemotechHrg && 'memotech',
    options.zx81WrxHires && 'wrx',
    options.zx81Udg128Ram && 'udg128',
    options.zx81UdgRam && 'udg',
  ].find(Boolean) : undefined;
  zx81Udg = requested === 'udg';
  zx81Udg128 = requested === 'udg128';
  zx81Wrx = requested === 'wrx';
  zx81Memotech = requested === 'memotech';
  zx81QuickSilva = requested === 'quicksilva';
  // The Electron's expansions are fitted at build time too (each loads a ROM),
  // so they are session state that the `electronexp` tool sets and reports.
  electronPlus1 = machine.kind === 'electron' ? (options.electronPlus1 ?? false) : false;
  electronPlus3 = machine.kind === 'electron' ? (options.electronPlus3 ?? false) : false;
  electronDfs = electronPlus3 && (options.electronDfs ?? false);
  // Every machine gets a SettingsView and its prepare() hook, not just the
  // zx8x: a machine that never sees one keeps whatever its constructor left.
  // The Jupiter Ace boots with no RAM pack that way, and since its FORTH ROM
  // probes the expansion once at boot to set RAMTOP, nothing real will load
  // afterwards. Unknown keys fall back, so each machine still chooses its own
  // defaults — the same ones the browser shell's settings view supplies.
  const view = {
    get<T>(key: string, fallback: T): T {
      if (key === 'sam-ram') return (options.samRam ?? fallback) as T;
      if (key === 'dragon-fdc') return (options.dragonDos ?? false) as T;
      if (key === 'atari-vbxe') return (options.atariVbxe ?? fallback) as T;
      if (key === 'atari-firmware' || key === 'atari5200-firmware') return (options.atariFirmware ?? fallback) as T;
      if (key === 'zx8x-16k-ram') return zx8x16k as T;
      if (key === 'zx81-udg-ram') return zx81Udg as T;
      if (key === 'zx81-udg128-ram') return zx81Udg128 as T;
      if (key === 'zx81-wrx-hires') return zx81Wrx as T;
      if (key === 'zx81-memotech-hrg') return zx81Memotech as T;
      if (key === 'zx81-quicksilva-hrg') return zx81QuickSilva as T;
      if (key === 'electron-plus1') return electronPlus1 as T;
      if (key === 'electron-plus3') return electronPlus3 as T;
      if (key === 'electron-dfs') return electronDfs as T;
      if (key === 'scanline-accuracy' && session.fast) return 'low' as T;
      if (key === 'disk-real-timing') return diskRealTiming as T;
      return fallback;
    },
  };
  machine.applySettings(view);
  // Uncapped speed is what makes a frame loop skip its audio work. Nothing
  // paces frames headless, so it has no other effect here.
  if (session.fast) machine.speedMultiplier = null;
  const requests = machine.prepare?.(view) ?? [];
  const images = await Promise.allSettled(requests.map(r => fetchRomSource(r.source)));
  for (const [i, image] of images.entries()) {
    const request = requests[i];
    if (image.status === 'rejected') {
      if (request.optional) continue;
      throw new Error(`${request.failMsg}: ${image.reason.message}`);
    }
    request.apply(image.value);
  }
  if (machine.kind === 'zx8x') {
    const hires = isZx81Class(machine.model)
      ? ` HIRES=${zx81QuickSilva ? 'QuickSilva' : zx81Memotech ? 'Memotech'
        : zx81Wrx ? 'WRX' : zx81Udg128 ? 'UDG-128' : zx81Udg ? 'UDG' : 'off'}`
      : '';
    return ` RAM=${zx8x16k ? 16 : zx8xBuiltinRamKb(machine.model)}KB${hires}`;
  }
  return '';
}
