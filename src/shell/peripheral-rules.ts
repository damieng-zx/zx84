/**
 * The rules for fitting peripherals, kept pure (no settings, no machine) so
 * they can be tested on their own: what counts as fitted, and which settings
 * fitting one writes. `peripherals.ts` applies them.
 */

import type { LightSensorTypeInfo, PeripheralChoice, PeripheralInfo } from '@/machines/machine.ts';

/**
 * The light guns and pens a machine takes, as the one row the Peripherals pane
 * lists them by: only one can be plugged in at a time. None for a machine that
 * takes none.
 */
export function lightSensorAddOns(types: readonly LightSensorTypeInfo[] = []): PeripheralInfo[] {
  if (types.length === 0) return [];
  const has = (kind: LightSensorTypeInfo['kind']) => types.some(t => t.kind === kind);
  return [{
    id: 'light-sensor', category: 'input', setting: 'light-sensor', fit: 'live',
    label: has('gun') && has('pen') ? 'Light gun / pen' : has('gun') ? 'Light gun' : 'Light pen',
    title: 'Aimed by pointing at the screen. Plug it in before the software starts.',
    choices: [
      { value: 'none', label: 'None' },
      ...types.map(t => ({ value: t.id, label: t.label, title: `${t.title} ${t.hint}` })),
    ],
  }];
}

/** The choice a setting's value stands for: the first (nothing fitted) when it
 *  names one that this model does not offer. */
export function chosen(info: PeripheralInfo, value: unknown): PeripheralChoice | undefined {
  return info.choices?.find(c => c.value === String(value)) ?? info.choices?.[0];
}

/** A setting value that fits or removes a peripheral. */
export type PeripheralValue = boolean | string;

/** The value that means "not fitted": off for a switch, `none` for a choice. */
export function removedValue(info: PeripheralInfo): PeripheralValue {
  return info.choices ? 'none' : false;
}

/** Whether a value of this peripheral's setting means it is fitted. */
export function isFittedValue(info: PeripheralInfo, value: unknown): boolean {
  return info.choices ? value !== undefined && value !== 'none' : value === true;
}

/**
 * The setting writes that fitting `info` with `value` makes: its own, then one
 * removal per excluded peripheral that `fitted` says is in. Removing a
 * peripheral (or choosing `none`) excludes nothing. Pure, so the rules can be
 * tested without a machine.
 */
export function peripheralWrites(
  list: readonly PeripheralInfo[],
  info: PeripheralInfo,
  value: PeripheralValue,
  fitted: (other: PeripheralInfo) => boolean,
): { info: PeripheralInfo; value: PeripheralValue }[] {
  const writes = [{ info, value }];
  if (!isFittedValue(info, value)) return writes;
  for (const id of info.excludes ?? []) {
    const other = list.find(p => p.id === id);
    if (other && other !== info && fitted(other)) writes.push({ info: other, value: removedValue(other) });
  }
  return writes;
}
