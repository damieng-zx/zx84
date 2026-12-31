import { Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { SliderRow } from '@/ui/components/Slider.tsx';
import { DropDownMenuButton } from '@/ui/components/DropDownMenuButton.tsx';
import { HiOutlinePause, HiOutlinePlay, HiOutlinePower } from 'solid-icons/hi';
import {
  switchModel, resetMachine, togglePause, setEmulationSpeed, SPEED_LABELS,
} from '@/shell/lifecycle.ts';
import { selectedFirmware } from '@/shell/context.ts';
import { applyDisplaySettings } from '@/shell/settings.ts';
import {
  currentModel, offlineModels, emulationPaused, romStatusText, speedStep, clockSpeedText,
  currentLocale, setCurrentLocale,
} from '@/state/machine-state.ts';
import type { MachineModel } from '@/models.ts';
import type { MachineLocale } from '@/machines/machine.ts';
import { resetSettingsGroup } from '@/store/settings.ts';
import { machineUi } from '@/ui/machine-ui.ts';
import { machineKind } from '@/state/machine-caps.ts';
import {
  MODEL_LABELS, MODEL_MENU, modelLocaleSuffix, offlineMenu,
} from '@/ui/panes/model-menu.ts';

function selectModel(value: string) {
  const colon = value.indexOf(':');
  if (colon === -1) {
    setCurrentLocale('uk');
    switchModel(value as MachineModel);
  } else {
    const model = value.substring(0, colon) as MachineModel;
    const locale = value.substring(colon + 1) as MachineLocale;
    setCurrentLocale(locale);
    switchModel(model);
  }
}

function machineMenu() {
  const models = offlineModels();
  return models ? offlineMenu(models) : MODEL_MENU;
}

function buttonLabel() {
  const model = currentModel();
  const locale = currentLocale();
  const base = MODEL_LABELS[model];
  const suffix = modelLocaleSuffix(model, locale);
  return suffix ? `${base} (${suffix})` : base;
}

export function HardwarePane() {
  const speedValue = () => {
    const stop = SPEED_LABELS[speedStep()];
    const mhz = clockSpeedText();
    const actual = mhz === 'Max' ? (stop === 'max' ? '' : 'max') : `${mhz}MHz`;
    return <>
      <span class="speed-stop">{stop}</span>
      <Show when={actual}><span class="speed-mhz">{actual}</span></Show>
    </>;
  };

  return (
    <Pane id="hardware-panel" label="Hardware" onResetSettings={() => {
      setEmulationSpeed(4);
      const firmware = selectedFirmware(currentModel());
      resetSettingsGroup('hardware');
      // Another firmware set only comes in with a new machine.
      if (selectedFirmware(currentModel()) !== firmware) void switchModel(currentModel());
      // Re-pump so the machine applies the defaults (each machine's
      // applySettings live-disables peripherals whose setting is now off).
      applyDisplaySettings();
    }}>
      <div id="model-row">
        <DropDownMenuButton
          label={buttonLabel()}
          title="Select machine"
          items={machineMenu()}
          onSelect={selectModel}
        />
        <button
          id="cpu-pause"
          classList={{ active: emulationPaused() }}
          title={emulationPaused() ? 'Resume machine' : 'Pause machine'}
          aria-pressed={emulationPaused()}
          onClick={togglePause}
        >{emulationPaused() ? <HiOutlinePlay /> : <HiOutlinePause />}</button>
        <button id="cpu-reset" title="Reset machine" onClick={resetMachine}><HiOutlinePower /></button>
      </div>
      <SliderRow
        label="Speed" id="speed" min={0} max={SPEED_LABELS.length - 1}
        class="speed-slider-row"
        value={speedStep} stops={SPEED_LABELS.map((_, index) => index)}
        valueText={(value) => SPEED_LABELS[value]}
        format={speedValue}
        onInput={setEmulationSpeed}
      />
      <div class="hw-options">
        {/* Machine-specific hardware options, contributed per machine kind. */}
        <Show when={machineUi(machineKind()).HardwareSection} keyed>
          {(Section) => <Section />}
        </Show>
      </div>
      <Show when={romStatusText()}>
        <span class="rom-status" id="rom-status">{romStatusText()}</span>
      </Show>
    </Pane>
  );
}
