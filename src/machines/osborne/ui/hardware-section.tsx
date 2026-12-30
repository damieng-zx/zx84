/**
 * Osborne 1 Hardware-pane section: the CP/M system disk, and the RESET button,
 * which is on the front of the computer beside the screen's brightness and
 * contrast knobs and so is not on the on-screen keyboard. Unlike the app's own
 * Reset it keeps the memory.
 */

import { setOsborneCpmEnabled } from '@/shell/media.ts';
import * as settings from '@/store/settings.ts';
import { activeOsborne } from './active.ts';

export function OsborneHardwareSection() {
  return (
    <div class="multiface-row" style={{ 'grid-column': '1 / -1' }}>
      <label
        class="mf-check"
        title="Start CP/M from Osborne's system disk while drive A is empty. Needs the double-density board. Keep your files on a disk in drive B: changes to the system disk are not saved"
      >
        <input
          type="checkbox"
          checked={settings.osborneCpm()}
          onChange={(e) => setOsborneCpmEnabled((e.target as HTMLInputElement).checked)}
        />
        CP/M
      </label>
      <button
        class="btn btn-sm"
        style={{ width: 'auto', 'margin-left': 'auto' }}
        title="Push RESET on the front panel: the computer starts again and keeps what is in its memory"
        onClick={() => activeOsborne()?.pressReset()}
      >
        RESET
      </button>
    </div>
  );
}
