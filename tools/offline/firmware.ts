/** Build-time only. Ask the same catalogue and machine hooks as the shell,
 * so no second list of ROM filenames (or extra runtime code) is needed. */
import { effectiveROMModel } from '@/models.ts';
import { registry } from '@/machines/registry.ts';
import { resolveRomSource } from '@/managers/rom-manager.ts';
import type { AuxRomRequest, MachineKind, MachineLocale, SettingsView } from '@/machines/machine.ts';

const locales: Record<MachineLocale, true> = { uk: true, us: true, es: true, fr: true, it: true };

// Exercise mutually exclusive hardware choices on fresh machines. Most
// peripherals are simple switches. Enable the ROM-bearing ones explicitly.
const fitted = new Set([
  'apple1-aci', 'apple2-80col', 'apple2-disk2', 'coco-fdc', 'cpc-ddi1', 'dragon-fdc',
  'electron-plus1', 'electron-plus3', 'enterprise-exdos', 'interface1',
  'msx-floppy', 'mtx-cpm', 'mtx-floppy', 'multiface', 'mz80-basic', 'plusd',
  'sc3000-sf7000', 'thomson-disk', 'ti99-disk', 'ti99-speech', 'trs80-expansion', 'trs80-ldos',
  'uspeech', 'vtx5000', 'zx81-memotech-hrg',
]);

const serialDrives = ['1541', '1541-II', '1571', '1581'];
const alternatives: Partial<Record<MachineKind, Record<string, unknown>[]>> = {
  bbc: [
    { 'bbc-disk-system': 'acorn', 'bbc-second-processor': '6502' },
    { 'bbc-master-second-processor': '65c102', 'bbc-second-processor': 'z80' },
  ],
  c64: [{ 'drive-models:c64': serialDrives }],
  vic20: [{ 'drive-models:vic20': serialDrives }],
  c128: [{ 'drive-models:c128': serialDrives }],
  plus4: [{ 'drive-models:plus4': serialDrives }, { 'drive-models:plus4': ['1551'] }],
  cpc: [{ 'cpc-parados': true }],
  electron: [{ 'electron-dfs': true }],
  spectrum: [{ betadisk: true }],
  zx8x: [{ 'zx81-quicksilva-hrg': true }],
};

const boards = await Promise.all(registry.map(async entry => ({ entry, create: await entry.load() })));

export function firmwareManifest() {
  const optional: Record<string, string> = {};
  const models: Record<string, { kind: MachineKind; files: string[] }> = {};
  const urls = new Set<string>();
  function add(source?: string) {
    if (!source) return;
    // ZIP member selectors are fragments, never part of the HTTP request.
    const url = new URL(resolveRomSource(source));
    url.hash = '';
    urls.add(url.href);
    return url.href;
  }
  function auxiliary(r: AuxRomRequest) {
    const url = add(r.source);
    if (url && r.optional) optional[url] = r.failMsg;
  }
  for (const { entry, create } of boards) for (const model of entry.models) {
    urls.clear();
    const sets = entry.firmware?.(model)?.options.map(o => o.value) ?? [undefined];
    for (const locale of Object.keys(locales) as MachineLocale[]) for (const set of sets) {
      entry.romSources(model, locale, set).forEach(add);
      const alias = effectiveROMModel(model);
      if (alias !== model) entry.romSources(alias, locale, set).forEach(add);
      add(entry.bootCartridgeSource?.(model, locale, set));
    }
    const profiles: Record<string, unknown>[] = [{}, ...(alternatives[entry.kind] ?? [])];
    for (const options of profiles) {
      const view: SettingsView = {
        get<T>(key: string, fallback: T): T {
          if (key in options) return options[key] as T;
          return fitted.has(key) ? true as T : fallback;
        },
      };
      const machine = create(model, null);
      try {
        machine.applySettings(view);
        machine.prepare?.(view).forEach(auxiliary);
        machine.bootRoms?.(view).forEach(auxiliary);
        add(machine.services.disks?.bootDisk?.source);
        machine.services.roms.bootCartridge?.sources.forEach(add);
      } finally {
        machine.destroy();
      }
    }
    models[model] = { kind: entry.kind, files: [...urls].sort() };
  }
  const firmware = [...new Set(Object.values(models).flatMap(m => m.files))].sort();
  return { models, firmware, optional };
}
