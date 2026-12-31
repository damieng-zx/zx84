/** The TI-99/4A's Hardware-pane option: what is in the cartridge port while the
 *  user has nothing of their own in it. */

import { For } from 'solid-js';
import { DISK_CARTRIDGES } from '@/machines/ti99/disk-cartridges.ts';
import { setTi99Cartridge } from '@/shell/media.ts';
import * as settings from '@/store/settings.ts';

export function Ti99HardwareSection() {
  return (
    <div class="slider-row">
      <span
        class="slider-label"
        title="What is in the cartridge port while you have nothing of your own there. Most disks and listings need Extended BASIC, and the library picks the one a disk needs. It is downloaded from archive.org the first time. The console restarts when this changes."
      >Cartridge</span>
      <select
        aria-label="Cartridge"
        value={settings.ti99Cartridge()}
        onChange={(event) => setTi99Cartridge(event.currentTarget.value)}
      >
        <option value="none">None</option>
        <For each={DISK_CARTRIDGES}>{({ id, label }) => <option value={id}>{label}</option>}</For>
      </select>
    </div>
  );
}
