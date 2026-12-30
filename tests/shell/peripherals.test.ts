/**
 * Peripherals: the fitting rules (`peripheral-rules.ts`) and the add-on lists
 * every model declares for the Peripherals pane.
 *
 * The lists are data the pane trusts blindly — it writes `setting` with a
 * boolean for a switch and a choice value for a list, and removes whatever
 * `excludes` names — so each is checked here against the settings catalogue
 * rather than against itself.
 */

import { describe, expect, it } from 'vitest';
import type { LightSensorTypeInfo, PeripheralInfo } from '@/machines/machine.ts';
import { registry } from '@/machines/registry.ts';
import { SETTINGS, type SettingDef } from '@/store/settings.ts';
import { chosen, isFittedValue, lightSensorAddOns, peripheralWrites } from '@/shell/peripheral-rules.ts';

const catalogue = SETTINGS as Record<string, SettingDef>;

function sw(id: string, excludes?: string[]): PeripheralInfo {
  return { id, label: id, title: id, category: 'storage', setting: `t-${id}`, fit: 'rebuild', excludes };
}

// The Spectrum's slot-0 trio: Beta shares slot 0 with both, which coexist.
const plusd = sw('plusd', ['betadisk']);
const if1 = sw('interface1', ['betadisk']);
const beta = sw('betadisk', ['plusd', 'interface1']);
const trio = [plusd, if1, beta];
const ram: PeripheralInfo = {
  id: 'ram', label: 'RAM', title: 'RAM', category: 'memory', setting: 't-ram', fit: 'rebuild',
  choices: [{ value: 'none', label: 'None' }, { value: '256k', label: '256K' }],
  excludes: ['plusd'],
};

describe('peripheral fitting rules', () => {
  it('fitting one removes every excluded peripheral that is fitted', () => {
    const writes = peripheralWrites(trio, beta, true, () => true);
    expect(writes.map(w => [w.info.id, w.value])).toEqual([
      ['betadisk', true], ['plusd', false], ['interface1', false],
    ]);
  });

  it('leaves an excluded peripheral that is not fitted alone', () => {
    const writes = peripheralWrites(trio, beta, true, p => p === plusd);
    expect(writes.map(w => [w.info.id, w.value])).toEqual([['betadisk', true], ['plusd', false]]);
  });

  it('removing a peripheral excludes nothing', () => {
    expect(peripheralWrites(trio, beta, false, () => true)).toHaveLength(1);
  });

  it("a list's 'none' is not fitted, so choosing it excludes nothing", () => {
    expect(isFittedValue(ram, 'none')).toBe(false);
    expect(isFittedValue(ram, '256k')).toBe(true);
    expect(peripheralWrites([ram, plusd], ram, 'none', () => true)).toHaveLength(1);
    expect(peripheralWrites([ram, plusd], ram, '256k', () => true).map(w => w.value)).toEqual(['256k', false]);
  });

  it('a switch counts as fitted only when its setting is true', () => {
    expect(isFittedValue(plusd, true)).toBe(true);
    expect(isFittedValue(plusd, false)).toBe(false);
    expect(isFittedValue(plusd, 'on')).toBe(false);
    expect(isFittedValue(plusd, undefined)).toBe(false);
  });
});

describe('the light gun and pen row', () => {
  const type = (id: string, kind: 'gun' | 'pen'): LightSensorTypeInfo =>
    ({ id, kind, label: id.toUpperCase(), title: `${id} title.`, hint: `${id} hint.` });

  it('is not there on a machine that takes neither', () => {
    expect(lightSensorAddOns()).toEqual([]);
    expect(lightSensorAddOns([])).toEqual([]);
  });

  it('offers None and then each gun and pen, with how to use it', () => {
    const [row] = lightSensorAddOns([type('a', 'gun'), type('b', 'pen')]);
    expect(row.choices).toEqual([
      { value: 'none', label: 'None' },
      { value: 'a', label: 'A', title: 'a title. a hint.' },
      { value: 'b', label: 'B', title: 'b title. b hint.' },
    ]);
  });

  it('is named after what the machine takes', () => {
    const label = (...types: LightSensorTypeInfo[]) => lightSensorAddOns(types)[0].label;
    expect(label(type('a', 'gun'))).toBe('Light gun');
    expect(label(type('b', 'pen'))).toBe('Light pen');
    expect(label(type('b', 'pen'), type('a', 'gun'))).toBe('Light gun / pen');
  });

  it('shows None when the saved one has no socket on this model', () => {
    const [row] = lightSensorAddOns([type('a', 'gun')]);
    expect(chosen(row, 'a')?.value).toBe('a');
    expect(chosen(row, 'magnum-aux')?.value).toBe('none');
  });
});

/** Every row the pane draws, labelled by model. */
const lists: [string, readonly PeripheralInfo[]][] = registry.flatMap(entry =>
  entry.models.map((model): [string, readonly PeripheralInfo[]] => {
    const { peripherals, lightSensorTypes } = entry.descriptor(model).ui;
    return [model, [...(peripherals ?? []), ...lightSensorAddOns(lightSensorTypes)]];
  }));

describe('every model’s add-on list', () => {
  it('gives each add-on a unique id', () => {
    for (const [model, list] of lists) {
      const ids = list.map(p => p.id);
      expect(new Set(ids).size, model).toBe(ids.length);
    }
  });

  it('fits each add-on through a setting the Peripherals reset clears', () => {
    for (const [model, list] of lists) {
      for (const p of list) {
        expect(catalogue[p.setting]?.pane, `${model} ${p.id} (${p.setting})`).toBe('peripherals');
      }
    }
  });

  it('pairs switches with boolean settings and lists with string settings', () => {
    for (const [model, list] of lists) {
      for (const p of list) {
        const def = catalogue[p.setting];
        const where = `${model} ${p.id}`;
        if (p.choices) {
          expect(def.kind, where).toBe('string');
          const values = p.choices.map(c => c.value);
          // Removing it writes 'none', and Reset writes the default.
          expect(values, where).toContain('none');
          expect(values, where).toContain(def.def);
        } else if (def.kind !== 'bool') {
          // A string behind a switch is a mask several rows share (the BBC's
          // sideways RAM); the machine draws those rows itself.
          expect(def.kind, where).toBe('string');
          expect(list.filter(o => o.setting === p.setting).length, where).toBeGreaterThan(1);
        }
      }
    }
  });

  it('only excludes add-ons the same model lists, and both ways round', () => {
    for (const [model, list] of lists) {
      for (const p of list) {
        for (const id of p.excludes ?? []) {
          const other = list.find(o => o.id === id);
          expect(other, `${model} ${p.id} excludes ${id}`).toBeDefined();
          expect(other!.excludes ?? [], `${model} ${id} excludes ${p.id}`).toContain(p.id);
        }
      }
    }
  });

  it('gates an add-on only on a setting that exists', () => {
    for (const [model, list] of lists) {
      for (const p of list) {
        if (!p.needs) continue;
        const key = typeof p.needs === 'string' ? p.needs : p.needs.setting;
        expect(catalogue[key], `${model} ${p.id} needs ${key}`).toBeDefined();
      }
    }
  });

  it('leaves no Peripherals-reset setting that no model lists', () => {
    const used = new Set(lists.flatMap(([, list]) => list.map(p => p.setting)));
    const orphans = Object.entries(catalogue)
      .filter(([key, def]) => def.pane === 'peripherals' && !used.has(key))
      .map(([key]) => key);
    expect(orphans).toEqual([]);
  });

  it('lists the ZX81 graphics boards as mutually exclusive', () => {
    const zx81 = lists.find(([model]) => model === 'zx81')![1];
    const boards = ['udg', 'udg128', 'wrx', 'memotech', 'quicksilva'];
    for (const id of boards) {
      const board = zx81.find(p => p.id === id)!;
      expect([...(board.excludes ?? [])].sort(), id).toEqual(boards.filter(b => b !== id).sort());
    }
  });

  it('offers no add-ons on a model with nothing to plug in', () => {
    for (const model of ['atom', 'einstein-tc01', 'pcw8256']) {
      const list = lists.find(([m]) => m === model)?.[1];
      expect(list, model).toBeDefined();
      expect(list, model).toEqual([]);
    }
  });
});
