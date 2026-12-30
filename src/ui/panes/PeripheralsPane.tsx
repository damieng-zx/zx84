/**
 * Peripherals pane — the add-ons the active model can be fitted with: disk and
 * microdrive interfaces, RAM packs and expansion cards, sound and speech
 * boards, light guns and pens, printers, freeze cartridges.
 *
 * Machine-blind. It draws the active model's `MachineUiCapabilities.peripherals`,
 * and its `lightSensorTypes` as one more row (grouped by category once there are enough to need headings) and fits each
 * through `setPeripheral`. A machine whose add-on needs more than a switch or a
 * list contributes that piece through the UI manifest's `Peripherals` module
 * (`PeripheralUi`): its own applier, control, accessory button or printout.
 * Board facts that were never sold separately stay in the Hardware pane.
 */

import { createEffect, createMemo, createSignal, For, Show, untrack, type Component } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import type { PeripheralCategory, PeripheralInfo } from '@/machines/machine.ts';
import { Pane } from '@/ui/components/Pane.tsx';
import { machineCaps, machineKind } from '@/state/machine-caps.ts';
import { auxRomFailure, currentModel } from '@/state/machine-state.ts';
import { settingValue, resetSettingsGroup } from '@/store/settings.ts';
import { settingEnabled } from '@/shell/settings.ts';
import { switchModel } from '@/shell/lifecycle.ts';
import { chosen, lightSensorAddOns } from '@/shell/peripheral-rules.ts';
import { isFitted, setPeripheral } from '@/shell/peripherals.ts';
import { machineUi, type PeripheralControlProps, type PeripheralUi } from '@/ui/machine-ui.ts';
import { PeripheralSwitch } from '@/ui/components/PeripheralSwitch.tsx';

/** Category headings, in the order the pane lists them. */
const CATEGORIES: readonly { id: PeripheralCategory; label: string }[] = [
  { id: 'storage', label: 'Storage' },
  { id: 'memory', label: 'Memory' },
  { id: 'video', label: 'Video' },
  { id: 'sound', label: 'Sound & speech' },
  { id: 'input', label: 'Input' },
  { id: 'printer', label: 'Printers' },
  { id: 'comms', label: 'Comms' },
  { id: 'expansion', label: 'Expansion' },
  { id: 'utility', label: 'Utilities' },
];

/** Below this many rows the pane is a plain list; headings would outweigh it. */
const HEADINGS_FROM = 4;

function PeripheralRow(props: {
  info: PeripheralInfo;
  list: readonly PeripheralInfo[];
  ui: PeripheralUi | undefined;
}) {
  const info = () => props.info;
  const failed = () => auxRomFailure(info().romFailId);
  // A ROM that failed to load stops the peripheral being fitted, but one that
  // is fitted can always be taken out again.
  const blocked = () => !!failed() && !isFitted(info());
  const choice = () => chosen(info(), settingValue(info().setting));
  const control = (): Component<PeripheralControlProps> | undefined => props.ui?.controls?.[info().id];
  const accessory = (): Component | undefined => props.ui?.accessories?.[info().id];
  const detail = (): Component | undefined => props.ui?.details?.[info().id];
  const fit = async (value: boolean | string) => {
    // Wait for the machine's own module so a click before it has loaded still
    // gets the machine's applier rather than the generic fit.
    const own = await machineUi(untrack(machineKind)).Peripherals?.();
    await setPeripheral(props.list, info(), value, own?.apply?.[info().id]);
  };

  return (
    <div
      class="periph-row"
      classList={{ 'periph-wide': !!info().choices || (!!detail() && isFitted(info())) }}
      data-peripheral={info().id}
    >
      <Show
        when={control()}
        fallback={
          <Show
            when={info().choices}
            fallback={
              <PeripheralSwitch
                label={info().label}
                title={info().title}
                checked={isFitted(info())}
                disabled={blocked()}
                failure={failed()}
                onChange={(on) => void fit(on)}
              >
                <Show when={isFitted(info()) && accessory()}>
                  {(Accessory) => <Dynamic component={Accessory()} />}
                </Show>
              </PeripheralSwitch>
            }
          >
            {(choices) => (
              <div class="slider-row">
                <span class="slider-label" title={failed() || choice()?.title || info().title}>{info().label}</span>
                <select
                  value={choice()?.value}
                  title={failed() || choice()?.title || info().title}
                  disabled={blocked()}
                  onChange={(e) => void fit(e.currentTarget.value)}
                >
                  <For each={choices()}>
                    {(c) => <option value={c.value} title={c.title}>{c.label}</option>}
                  </For>
                </select>
              </div>
            )}
          </Show>
        }
      >
        {(Control) => <Dynamic component={Control()} info={info()} fit={(v: boolean | string) => void fit(v)} />}
      </Show>
      <Show when={isFitted(info()) && detail()}>
        {(Detail) => <Dynamic component={Detail()} />}
      </Show>
    </div>
  );
}

export function PeripheralsPane() {
  // Memoised so the rows keep their identity while the model stays the same
  // (the descriptor builds a fresh list on every read).
  const all = createMemo(() => {
    const caps = machineCaps();
    return [...(caps.peripherals ?? []), ...lightSensorAddOns(caps.lightSensorTypes)];
  });
  // A peripheral that works through another (a DFS ROM on the Plus 3) is
  // listed only while that one is fitted.
  const shown = () => all().filter(p => settingEnabled(p.needs));
  const groups = () => CATEGORIES
    .map(c => ({ ...c, items: shown().filter(p => p.category === c.id) }))
    .filter(g => g.items.length > 0);
  const headed = () => shown().length >= HEADINGS_FROM && groups().length > 1;
  // Without headings the categories only set the order: one grid, so rows
  // pack together instead of leaving unexplained gaps and half-empty lines.
  const sections = () => headed()
    ? groups()
    : [{ id: 'all', label: 'Peripherals', items: groups().flatMap(g => g.items) }];
  // The machine's own pieces load with its UI bundle, when the pane first
  // shows a machine of that kind. A plain signal, not a resource, so loading
  // never suspends the sidebar.
  const [ui, setUi] = createSignal<PeripheralUi>();
  createEffect(() => {
    const load = machineUi(machineKind()).Peripherals;
    setUi(undefined);
    if (!load) return;
    void load().then((own) => {
      if (machineUi(untrack(machineKind)).Peripherals === load) setUi(own);
    });
  });

  return (
    <Pane
      id="peripherals-panel"
      label="Peripherals"
      visible={all().length > 0}
      onResetSettings={() => {
        resetSettingsGroup('peripherals');
        // Unplugging everything at once is a power-off job: rebuild so every
        // add-on, live or not, goes back to its default fit.
        void switchModel(currentModel());
      }}
    >
      <For each={sections()}>
        {(group) => (
          <section class="periph-group" aria-label={group.label}>
            <Show when={headed()}>
              <h3 class="periph-heading">{group.label}</h3>
            </Show>
            <div class="periph-grid">
              <For each={group.items}>
                {(info) => <PeripheralRow info={info} list={all()} ui={ui()} />}
              </For>
            </div>
          </section>
        )}
      </For>
    </Pane>
  );
}
