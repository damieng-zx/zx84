/**
 * The Spectrum's own Peripherals-pane code: fitting the interfaces that carry a
 * ROM, and the Multiface's red button. The pane writes the settings (and clears
 * whatever an interface excludes) before an applier runs; an applier wires the
 * change into the running machine.
 *
 * The ROM-carrying interfaces load their ROM on demand rather than rebuild the
 * machine: the Multiface and VTX-5000 are paged in live, the disk and speech
 * interfaces initialise at reset, so those reset once the ROM is in.
 */

import { resetMachine } from '@/shell/lifecycle.ts';
import type { PeripheralUi } from '@/ui/machine-ui.ts';
import { activeSpectrum } from '@/machines/spectrum/ui/active.ts';
import {
  loadMultifaceROM, loadVTX5000ROM, loadPlusDROM, loadInterface1ROM, loadBetaDiskROM, loadUspeechROMs, triggerNMI,
} from '@/machines/spectrum/ui/hardware-actions.ts';

/** Reset once `load` has fetched a missing ROM (straight away if none is
 *  missing). With `needRom`, a ROM that fails to load leaves the machine
 *  running as it was instead. */
async function resetAfter(missing: boolean, load: () => Promise<boolean>, needRom = false): Promise<void> {
  if (missing && !(await load()) && needRom) return;
  resetMachine();
}

function MultifaceButton() {
  return (
    <button
      class="mf-trigger"
      title="Trigger NMI (Multiface button)"
      aria-label="Trigger Multiface NMI"
      onClick={triggerNMI}
    />
  );
}

export const spectrumAddOnUi: PeripheralUi = {
  apply: {
    multiface: async (on) => {
      const s = activeSpectrum();
      if (!s) return;
      s.multiface.enabled = on === true;
      if (on === true && !s.multiface.romLoaded) await loadMultifaceROM(s);
    },
    vtx5000: async (on) => {
      const s = activeSpectrum();
      if (!s) return;
      s.vtx5000.enabled = on === true;
      if (on === true && !s.vtx5000.romLoaded) await loadVTX5000ROM(s);
    },
    // The +D boots at reset (its shadow ROM pages in at 0x0000).
    plusd: async (on) => {
      const s = activeSpectrum();
      if (!s) return;
      if (on === true) s.betaDisk.enabled = false;
      s.mgtPlusD.enabled = on === true;
      await resetAfter(on === true && !s.mgtPlusD.romLoaded, () => loadPlusDROM(s));
    },
    // The IF1 ROM initialises at reset (its M1 traps map it in).
    interface1: async (on) => {
      const s = activeSpectrum();
      if (!s) return;
      if (on === true) s.betaDisk.enabled = false;
      s.interface1.enabled = on === true;
      await resetAfter(on === true && !s.interface1.romLoaded, () => loadInterface1ROM(s));
    },
    // TR-DOS maps itself in through the 0x3Dxx trap after reset.
    betadisk: async (on) => {
      const s = activeSpectrum();
      if (!s) return;
      if (on === true) { s.mgtPlusD.enabled = false; s.interface1.enabled = false; }
      s.betaDisk.enabled = on === true;
      await resetAfter(on === true && !s.betaDisk.romLoaded, () => loadBetaDiskROM(s));
    },
    // The µSpeech ROM sets BASIC's RAMTOP on the first interrupt after
    // power-up, so fitting or removing it needs a reset.
    uspeech: async (on) => {
      const s = activeSpectrum();
      if (!s) return;
      s.currah.enabled = on === true;
      await resetAfter(on === true && !(s.currah.romLoaded && s.currah.speechRomLoaded), () => loadUspeechROMs(s), true);
    },
  },
  accessories: { multiface: MultifaceButton },
};
