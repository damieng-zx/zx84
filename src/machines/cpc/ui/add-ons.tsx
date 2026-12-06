/**
 * The CPC's own Peripherals-pane code: the Multiface Two, fitted live (its ROM
 * is fetched in the background and paged only on the button press), and its
 * red STOP button.
 */

import { machine, setStatus } from '@/shell/context.ts';
import { fulfillAuxRoms } from '@/shell/rom.ts';
import type { PeripheralUi } from '@/ui/machine-ui.ts';
import type { CpcMachine } from '@/machines/cpc/cpc-machine.ts';

/** The active machine as a CPC (this file is CPC-owned; kind-narrowing to the
 *  folder's own machine is the sanctioned pattern for machine `ui/` files). */
function activeCpc(): CpcMachine | null {
  return machine && machine.kind === 'cpc' ? (machine as unknown as CpcMachine) : null;
}

/** Fit or remove the Multiface Two live (no machine rebuild). */
function setCpcMultiface(on: boolean): void {
  const cpc = activeCpc();
  if (!cpc) return;
  cpc.multiface.enabled = on;
  if (on) {
    cpc.seedMultifaceShadow();
    if (!cpc.multiface.romLoaded) {
      // Fire-and-forget: the ROM is paged only on the button press.
      void fulfillAuxRoms([cpc.multifaceAuxRom(false)]);
    }
  } else {
    cpc.multiface.pageOut(cpc.memory);
  }
}

/** Press the red STOP button (NMI). */
function triggerNMI(): void {
  const cpc = activeCpc();
  if (!cpc) return;
  const mf = cpc.multiface;
  if (!mf.enabled) { setStatus('Multiface not enabled'); return; }
  if (!mf.romLoaded) { setStatus('Multiface ROM not loaded'); return; }
  mf.pressButton(cpc.memory, cpc.cpu);
  setStatus('Multiface NMI triggered');
}

function StopButton() {
  return (
    <button
      class="mf-trigger"
      title="Press the red STOP button (NMI)"
      aria-label="Press the Multiface STOP button"
      onClick={triggerNMI}
    />
  );
}

export const cpcAddOnUi: PeripheralUi = {
  apply: { multiface: (on) => setCpcMultiface(on === true) },
  accessories: { multiface: StopButton },
};
