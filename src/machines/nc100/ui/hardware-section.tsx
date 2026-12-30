/**
 * NC100 and NC200 Hardware-pane section: the power button and the battery-backed
 * RAM. "On/Off" is the machine's own button. "Clear memory" wipes the RAM, as taking
 * the batteries out would. The memory card is in the Drives pane.
 */

import { setStatus } from '@/shell/context.ts';
import { activeNc100 } from './active.ts';

export function Nc100HardwareSection() {
  function clearMemory(): void {
    if (!window.confirm('Clear the machine\'s memory and restart? Everything stored in its RAM is lost.')) return;
    activeNc100()?.clearBatteryRam();
    setStatus('Memory cleared');
  }

  return (
    <div class="multiface-row">
      <button
        class="btn btn-sm"
        title="Press the machine's On/Off button. It carries on where it was when you switch it back on"
        onClick={() => activeNc100()?.pressPower()}
      >
        On/Off
      </button>
      <button
        class="btn btn-sm"
        title="Wipe the battery-backed RAM and restart, as taking out the batteries would"
        onClick={clearMemory}
      >
        Clear memory
      </button>
    </div>
  );
}
