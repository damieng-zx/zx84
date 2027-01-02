/**
 * Spectrum registry entry — pure metadata + factory.
 * Imported only by `machines/registry.ts`; must stay headless-safe.
 */

import type { MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities, MemoryRegionInfo } from '@/machines/machine.ts';
import type { SoundDeviceInfo, StatusLedId } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { isCpcModel } from '@/models.ts';
import type { SpectrumModel } from './models.ts';
import { canEdgeLoad, is128kClass, isUspeechCapable, isSaaCardCapable, isPlus2AClass, isScorpionClass, isTimexClass, isTimex2068Class, isPlus3, isInterface2Capable, romPageSlotCount } from './models.ts';
import { TIMEX_JOY_LEFT, TIMEX_JOY_RIGHT } from './peripherals/joysticks.ts';
import { spectrumAddOns } from './add-ons.ts';
import { lightSensorTypesFor } from './peripherals/light-sensor.ts';
import { Spectrum } from './spectrum.ts';
import { SCREEN_WIDTH, SCREEN_HEIGHT } from './ula.ts';

// The Spectrum active display is 256×192; the full ("Normal") border is 48px on
// every side (SCREEN_WIDTH/HEIGHT = 256/192 + 48·2). The border-size crop is
// applied generically by Screen.tsx.
const SPECTRUM_BORDER = 48;

/** ROM regions the Memory pane offers: one entry per 16K system-ROM page. */
function spectrumMemoryRegions(model: MachineModel): MemoryRegionInfo[] {
  const romCount = isPlus2AClass(model) || isScorpionClass(model) ? 4 : is128kClass(model) ? 2 : 1;
  return Array.from({ length: romCount }, (_, i) => ({ value: `rom${i}`, label: `ROM ${i}` }));
}

function spectrumStatusLeds(model: MachineModel): StatusLedId[] {
  const leds: StatusLedId[] = ['kbd', 'kemp', 'mouse', 'ear', 'load', 'text', 'rainbow', 'beep'];
  // The Timex board decodes only its own ports: no mouse interface answers.
  if (isTimexClass(model)) leds.splice(leds.indexOf('mouse'), 1);
  // Its joysticks are read through the AY, not a Kempston port the LED is named for.
  if (isTimex2068Class(model)) leds.splice(leds.indexOf('kemp'), 1);
  if (is128kClass(model) || isTimex2068Class(model)) leds.push('chip');
  if (isPlus3(model)) leds.push('dsk');
  // Shown only while an .rzx recording plays.
  leds.push('rzx');
  return leds;
}

/** The Spectrum's sound devices: the ULA beeper, the 128K's AY, and the fitted
 *  SpecDrum, SAA1099 card and Currah µSpeech. spectrum.ts reads the same list in applySettings. */
function spectrumSoundDevices(model: MachineModel): SoundDeviceInfo[] {
  const devices: SoundDeviceInfo[] = [{ id: 'beeper', label: 'Beeper', volumeSetting: 'beeper-volume' }];
  if (is128kClass(model) || isTimex2068Class(model)) devices.push({ id: 'psg', label: 'AY-3-8912', volumeSetting: 'psg-volume' });
  // The DAC may be pushed past the speaker: drum samples use only part of its range.
  devices.push({ id: 'specdrum', label: 'SpecDrum', volumeSetting: 'specdrum-volume', enabledSetting: 'specdrum', maxVolume: 200 });
  if (isSaaCardCapable(model)) {
    devices.push({ id: 'saa1099', label: 'SAA1099', volumeSetting: 'saa1099-volume', enabledSetting: 'saa1099', maxVolume: 200 });
  }
  if (isUspeechCapable(model)) {
    devices.push({ id: 'uspeech', label: 'µSpeech', volumeSetting: 'uspeech-volume', enabledSetting: 'uspeech', maxVolume: 200 });
  }
  return devices;
}

/** The Save menu: exports that are not snapshots (the tape recorded, screen
 *  dumps — plus the multicolour one where the hardware has an attribute per 8x1
 *  line: the Timex and the Pentagon 1024 — and the RAM). Snapshots are added by
 *  the pane from `SnapshotService.formats()`. */
function spectrumSaveMenu(model: MachineModel): MachineUiCapabilities['saveMenu'] {
  const screens: MachineUiCapabilities['saveMenu'] = isTimexClass(model) || model === 'pentagon1024'
    ? ['screenshot-png', 'screen-scr', 'screen-mlt']
    : ['screenshot-png', 'screen-scr'];
  return ['tape-tap', ...screens, 'ram-bin'];
}

function spectrumUi(model: MachineModel): MachineUiCapabilities {
  return {
    hiddenPanes: [],
    memoryLayout: is128kClass(model),
    trace: true,
    colorMapChoice: {
      setting: 'color-map',
      options: [
        { value: 'basic', label: 'Basic' },
        { value: 'measured', label: 'Measured' },
        { value: 'vivid', label: 'Vivid' },
        { value: 'magazine', label: 'Magazine', title: 'Muted and dusky, softened towards purple' },
        { value: 'endesga', label: 'Endesga', title: 'Clean and natural, on true black' },
        { value: 'quirkafleeg', label: 'Quirkafleeg', title: 'Night blues, with warm reds and golds' },
        { value: 'skin', label: 'Skin', title: 'Peach yellows, which suit faces' },
        { value: 'tic80', label: 'TIC-80', title: 'Soft pastels, after the TIC-80 fantasy console' },
        { value: 'kid15', label: 'Kid15', title: 'Rich and warm, with cream whites' },
        { value: 'remixskin', label: 'Remix Skin', title: 'The Remix palette, with the peach yellows of Skin' },
        { value: 'damieng', label: 'DamienG', title: 'Bold colours and sandy yellows, on true black' },
      ],
    },
    accuracy: 'scanline',
    frameBlendHint: 'GigaScreen pictures and demos',
    builtinDisk: isPlus3(model),
    diskTiming: isPlus3(model),
    // The +3's pair, and the +D / Beta Disk pairs, are the most drives it can fit.
    builtinDrives: 2,
    joystick: true,
    fixedJoystick: false,
    // The 2068 has two Atari-style ports on the AY's I/O port instead of a Kempston
    // interface: each player picks the port their stick is in (the Nth is the Nth player's).
    ...(isTimex2068Class(model) ? {
      joystickTypes: [
        { id: TIMEX_JOY_LEFT, label: 'Left joystick port' },
        { id: TIMEX_JOY_RIGHT, label: 'Right joystick port' },
      ],
      joystickFireButtons: 1 as const,
    } : {}),
    mouseTypes: isTimexClass(model) ? [] : [
      { id: 'kempston', label: 'Kempston' },
      { id: 'amx', label: 'AMX' },
    ],
    lightSensorTypes: lightSensorTypesFor(model as SpectrumModel),
    // The Interface 2 slot on the 16K/48K, the dock connector on the 2068.
    cartridge: isInterface2Capable(model) || isTimex2068Class(model),
    systemRomLabel: 'ROM',
    romPages: romPageSlotCount(model),
    beeper: true,
    soundChip: is128kClass(model) || isTimex2068Class(model) ? 'AY-3-8912' : undefined,
    // The 2068 mixes its AY to one speaker: there is no stereo to place.
    psgControls: isTimex2068Class(model) ? ['filter'] : ['stereo', 'filter'],
    soundDevices: spectrumSoundDevices(model),
    peripherals: spectrumAddOns(model),
    statusLeds: spectrumStatusLeds(model),
    keyboardBus: 'ula',
    tape: 'deck',
    // LD-BYTES is trapped at LD-START when the 48K BASIC owns slot 0.
    fastRomLoading: true,
    edgeLoading: canEdgeLoad(model),
    tapeSound: true,
    // `.cdt` is a TZX container with a different name, and mount() routes it
    // exactly like `.tzx` — the picker must accept what the service does.
    tapeExtensions: ['.tap', '.tzx', '.cdt', '.csw', '.wav', '.zip'],
    // 'tape-tap' downloads what SAVE has written to the MIC line (as .tzx).
    // .z80 holds at most 128K of RAM (and has no Scorpion paging), so the
    // Pentagon 512/1024 and the Scorpion save only as .szx.
    saveMenu: spectrumSaveMenu(model),
    zipPolicy: 'all',
    persistMedia: true,
    bootDisk: false,
    library: true,
    memoryRegions: spectrumMemoryRegions(model),
    charset: 'spectrum',
  };
}

/** Build a ROM lookup key from model + locale. Returns just the model for 'uk'
 *  (the default, matching existing CDN paths with no locale suffix). */
function romKey(model: SpectrumModel, locale?: MachineLocale): string {
  return locale && locale !== 'uk' ? `${model}-${locale}` : model;
}

// Each model lists its ROM pages in order; they are fetched and concatenated
// by the shared rom-manager machinery. The +3 is resolved to the +2A's v4.1
// set by the shell's effectiveROMModel() before lookup, but keep its own row
// so the table is total over the family.
//
// International variants: 'es' = Spanish (Investrónica), 'fr' = French.
// Keyed by model (UK) or `${model}-${locale}` for non-UK variants.
// Falls back to UK when a locale ROM is not registered.
const ROM_SOURCES: Record<string, string[]> = {
  // ── UK defaults ──────────────────────────────────────────────────────────
  'zx16k':  ['sinclair/48.rom'],
  'zx48k':  ['sinclair/48.rom'],
  // Timex Computer 2048: a lightly modified 48K BASIC ROM, 16K.
  'tc2048': ['timex/tc2048.rom'],
  // Timex 2068: the 16K HOME ROM then the 8K EXROM. Hosted as the TC2068 pair, which
  // both TV standards use here (the TS2068's differs from it by no documented byte).
  'ts2068': ['timex/tc2068-0.rom', 'timex/tc2068-1.rom'],
  'zx128k': ['sinclair/128-0.rom', 'sinclair/128-1.rom'],
  'zx128kplus2':   ['sinclair/plus2-0.rom', 'sinclair/plus2-1.rom'],
  'zx128kplus2a':  ['sinclair/plus3-41-0.rom', 'sinclair/plus3-41-1.rom', 'sinclair/plus3-41-2.rom', 'sinclair/plus3-41-3.rom'],
  'zx128kplus3':   ['sinclair/plus3-0.rom', 'sinclair/plus3-1.rom', 'sinclair/plus3-2.rom', 'sinclair/plus3-3.rom'],

  // ── Russian clones ───────────────────────────────────────────────────────
  // The Pentagon 128's system ROM is the Sinclair 128K ROM pair (menu + 48K
  // BASIC); TR-DOS comes from the built-in Beta Disk's own ROM. A dedicated
  // Pentagon-branded ROM can replace these once one is hosted.
  pentagon128: ['sinclair/128-0.rom', 'sinclair/128-1.rom'],
  pentagon512: ['sinclair/128-0.rom', 'sinclair/128-1.rom'],
  pentagon1024: ['sinclair/128-0.rom', 'sinclair/128-1.rom'],
  // Scorpion ZS-256: one 64K ROM = Scorpion 128K menu / 48K BASIC / service
  // ROM / TR-DOS 5.03 (ZS-256 "Yellow" v2.5c). Must be uploaded to the ROM host.
  // The TURBO+ v2.92/2.95 BIOS also boots but its "128 TR-DOS" entry polls FDC
  // behaviour that is not modelled, so v2.5c is the reference image.
  scorpion256: ['clones/scorpion-zs256-v25c.rom'],

  // ── Spanish (Investrónica) ───────────────────────────────────────────────
  'zx48k-es':  ['sinclair/48-es.rom'],
  'zx128k-es': ['sinclair/128-0-es.rom', 'sinclair/128-1-es.rom'],
  'zx128kplus2-es':   ['sinclair/plus2-0-es.rom', 'sinclair/plus2-1-es.rom'],
  'zx128kplus2a-es':  ['sinclair/plus3-0-es.rom', 'sinclair/plus3-1-es.rom', 'sinclair/plus3-2-es.rom', 'sinclair/plus3-3-es.rom'],
  'zx128kplus3-es':   ['sinclair/plus3-0-es.rom', 'sinclair/plus3-1-es.rom', 'sinclair/plus3-2-es.rom', 'sinclair/plus3-3-es.rom'],

  // ── French ───────────────────────────────────────────────────────────────
  'zx128kplus2-fr':   ['sinclair/plus2-0-fr.rom', 'sinclair/plus2-1-fr.rom'],
};

/** Descriptor for one Spectrum model — shared by the registry entry and the
 *  machine instance's own `descriptor` getter. */
export function spectrumDescriptor(
  model: MachineModel, locale: MachineLocale = 'uk', xScale: 1 | 2 = 1,
): MachineDescriptor {
  // A Timex hi-res frame is 512 pixels across inside a buffer twice as wide,
  // each pixel half the width of a normal one so the picture stays the same size.
  return {
    kind: 'spectrum',
    model,
    locale,
    cpuFamily: 'z80',
    screen: {
      width: SCREEN_WIDTH * xScale, height: SCREEN_HEIGHT, pixelAspectX: 1 / xScale,
      activeWidth: 256 * xScale, activeHeight: 192,
      borderLeft: SPECTRUM_BORDER * xScale, borderTop: SPECTRUM_BORDER,
      colorBlock: [8, 8],
    },
    ui: spectrumUi(model),
  };
}

export const spectrumEntry = {
  kind: 'spectrum',
  models: ['zx16k', 'zx48k', 'tc2048', 'ts2068', 'zx128k', 'zx128kplus2', 'zx128kplus2a', 'zx128kplus3', 'pentagon128', 'pentagon512', 'pentagon1024', 'scorpion256'] as const,
  descriptor: spectrumDescriptor,
  // The default machine ships in the entry chunk.
  load() {
    return (model, display, locale?: MachineLocale) => new Spectrum(model as SpectrumModel, display, locale);
  },
  romSources(model: MachineModel, locale?: MachineLocale) {
    const sm = model as SpectrumModel;
    const key = romKey(sm, locale);
    return ROM_SOURCES[key] ?? ROM_SOURCES[sm];
  },
  /** ROM-size → Spectrum model: a raw image always lands on a Spectrum (a CPC
   *  falls back to a 128K base), keeping the current model when its class
   *  already matches the image size. Ported verbatim from the shell's applyROM. */
  detectModelForRom(data: Uint8Array, current: MachineModel): MachineModel | null {
    const cur: SpectrumModel = isCpcModel(current) ? 'zx128k' : current as SpectrumModel;
    // A 24K image is a 2068's HOME ROM and EXROM together.
    if (data.length === 24576) return isTimex2068Class(cur) ? cur : 'ts2068';
    if (data.length >= 65536) return isPlus2AClass(cur) || isScorpionClass(cur) ? cur : 'zx128kplus2a';
    if (data.length >= 32768) return is128kClass(cur) ? cur : 'zx128k';
    // A 16K image is a 48K-class ROM: keep the Timex model already in use.
    if (data.length >= 16384) return isTimexClass(cur) ? cur : 'zx48k';
    return null;   // too small to be a system ROM
  },
} satisfies MachineEntry;
