/**
 * NC100, NC150 and NC200 Hardware-pane section. "Clear memory" wipes the battery-backed
 * RAM, as taking the batteries out would. The On/Off button is on the on-screen
 * keyboard, and the memory card in the Drives pane.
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
    <div class="multiface-row" style={{ 'grid-column': '1 / -1' }}>
      <button
        class="btn btn-md"
        title="Wipe the battery-backed RAM and restart, as taking out the batteries would"
        onClick={clearMemory}
      >
        Clear memory
      </button>
    </div>
  );
}
