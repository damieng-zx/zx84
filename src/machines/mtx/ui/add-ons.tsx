/**
 * The MTX's own Peripherals-pane code. The RAM expansion and the floppy
 * subsystem are found at reset; the 80-column display is fitted live. CP/M
 * needs both the floppy and the 80-column card, so while it is on those two
 * read as fitted and cannot be taken out.
 */

import { machine } from '@/shell/context.ts';
import { resetMachine, switchModel } from '@/shell/lifecycle.ts';
import { applyBootDisk } from '@/shell/media.ts';
import * as settings from '@/store/settings.ts';
import type { PeripheralControlProps, PeripheralUi } from '@/ui/machine-ui.ts';
import { PeripheralSwitch } from '@/ui/components/PeripheralSwitch.tsx';
import type { MtxMachine } from '../mtx-machine.ts';

function activeMtx(): MtxMachine | null {
  return machine?.kind === 'mtx' ? machine as unknown as MtxMachine : null;
}

/** A switch CP/M holds on. */
function HeldByCpm(props: PeripheralControlProps & { on: () => boolean }) {
  return (
    <PeripheralSwitch
      label={props.info.label}
      title={settings.mtxCpm() ? `${props.info.title}. CP/M needs it.` : props.info.title}
      checked={props.on() || settings.mtxCpm()}
      disabled={settings.mtxCpm()}
      onChange={(on) => props.fit(on)}
    />
  );
}

export const mtxAddOnUi: PeripheralUi = {
  apply: {
    ram512k: (on) => {
      activeMtx()?.set512kRamEnabled(on === true);
      resetMachine();
    },
    floppy: (on) => {
      activeMtx()?.setFloppyEnabled(on === true);
      resetMachine();
    },
    col80: (on) => {
      activeMtx()?.set80ColumnEnabled(on === true);
    },
    cpm: async (on) => {
      const mtx = activeMtx();
      // CP/M needs the 512's RAM: an MTX500 becomes an MTX512.
      if (on === true && mtx?.model === 'mtx500') {
        await switchModel('mtx512');
        return;
      }
      mtx?.setCpmSystemEnabled(on === true);
      await applyBootDisk();
      resetMachine();
    },
  },
  controls: {
    floppy: (props) => <HeldByCpm {...props} on={settings.mtxFloppy} />,
    col80: (props) => <HeldByCpm {...props} on={settings.mtx80Column} />,
  },
};
