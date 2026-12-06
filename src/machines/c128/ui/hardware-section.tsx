/**
 * C128-specific Hardware-pane options: the VDC's RAM and chip. Contributed to
 * the generic Hardware pane via the UI manifest; each takes a whole row of the
 * options grid. Which video chip the canvas shows (40 or 80 columns) is the
 * status bar's 40COL/80COL item. The disk drive on the serial bus is the
 * Peripherals pane's (`add-ons.ts`).
 *
 * The VDC's RAM and its chip are fitted with the power off, so each change
 * rebuilds the machine (the Drives pane and the ROM pane follow).
 */

import { currentModel } from '@/state/machine-state.ts';
import { switchModel } from '@/shell/lifecycle.ts';
import * as settings from '@/store/settings.ts';

function rebuild(): void {
  void switchModel(currentModel());
}

export function C128HardwareSection() {
  return (
    <>
      <div class="slider-row c128-hw-row">
        <span
          class="slider-label"
          title={'The 8563 VDC\'s RAM: 16K as on the 128, or 64K as on the 128D and later boards '
            + '(more room for the character sets and bitmap modes). The machine rebuilds when this changes.'}
        >
          VDC RAM
        </span>
        <select
          id="c128-vdc-ram-select"
          value={settings.c128VdcRam()}
          onChange={(event) => {
            const value = (event.target as HTMLSelectElement).value as '16k' | '64k';
            settings.setC128VdcRam(value);
            settings.persistSetting('c128-vdc-ram', value);
            rebuild();
          }}
        >
          <option value="16k">16K (128)</option>
          <option value="64k">64K (128D)</option>
        </select>
      </div>
      <div class="slider-row c128-hw-row">
        <span
          class="slider-label"
          title={'Which VDC chip is fitted: the early 8563 R7A, the 8563 R8/R9 of the flat 128 and the 128D, or the 8568 of the 128DCR. '
            + 'Software reads the version from the status register (the editor writes a different scroll value for the R7A). '
            + 'The machine rebuilds when this changes.'}
        >
          VDC chip
        </span>
        <select
          id="c128-vdc-chip-select"
          value={settings.c128VdcChip()}
          onChange={(event) => {
            const value = (event.target as HTMLSelectElement).value as 'r7a' | 'r8' | '8568';
            settings.setC128VdcChip(value);
            settings.persistSetting('c128-vdc-chip', value);
            rebuild();
          }}
        >
          <option value="r8">8563 R8/R9 (128, 128D)</option>
          <option value="8568">8568 (128DCR)</option>
          <option value="r7a">8563 R7A (early)</option>
        </select>
      </div>
    </>
  );
}
