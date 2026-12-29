/**
 * Atari Hardware-pane option: whose firmware the machine starts with, Atari's
 * own or Altirra's open-source replacements. The ROMs are read at power-on, so
 * a change rebuilds the machine; a cartridge stays in its slot.
 */

import { For } from 'solid-js';
import { AtariCartridge } from '@/machines/atari/cartridge.ts';
import { atariFirmware, atariFirmwareChoice, isAtariModel, type AtariModel } from '@/machines/atari/models.ts';
import { activeAtari } from '@/machines/atari/ui/active.ts';
import { switchModel } from '@/shell/lifecycle.ts';
import { updateRomPaneInfo } from '@/shell/rom.ts';
import { currentModel } from '@/state/machine-state.ts';
import * as settings from '@/store/settings.ts';

async function setFirmware(model: AtariModel, value: string): Promise<void> {
  const before = activeAtari();
  const cart = before?.cartridgeName ? before.memory.cart : null;
  const name = before?.cartridgeName ?? '';
  settings.setTextSetting(atariFirmwareChoice(model).setting, value);
  await switchModel(model);

  // The shell puts back only the cartridges it keeps across a reload.
  const after = activeAtari();
  if (!cart || !after || after === before || after.model !== model || after.cartridgeName) return;
  after.swapCartridge(() => {
    after.memory.cart = new AtariCartridge(cart.type, cart.image);
    after.cartridgeName = name;
  });
  updateRomPaneInfo();
}

export function AtariHardwareSection() {
  const model = (): AtariModel => {
    const m = currentModel();
    return isAtariModel(m) ? m : 'atari800xl';
  };
  const choice = () => atariFirmwareChoice(model());
  const value = () => atariFirmware(model(), settings.settingValue(choice().setting));
  return (
    <div class="slider-row">
      <span
        class="slider-label"
        title={`${model() === 'atari5200' ? 'The BIOS' : 'The OS and BASIC'}: Atari's own, or Altirra's open-source replacement. The machine restarts when this changes.`}
      >Firmware</span>
      <select
        aria-label="Firmware"
        value={value()}
        onChange={(event) => { void setFirmware(model(), event.currentTarget.value); }}
      >
        <For each={choice().options}>
          {(option) => <option value={option.value} selected={option.value === value()}>{option.label}</option>}
        </For>
      </select>
    </div>
  );
}
