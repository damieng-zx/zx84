/**
 * The BBC's own Peripherals-pane code: the sideways RAM switches. Every group of
 * sockets is one bit-mask setting (`bbc-swr`), so each switch writes the whole
 * mask with its own bits set or cleared.
 */

import * as settings from '@/store/settings.ts';
import type { PeripheralControlProps, PeripheralUi } from '@/ui/machine-ui.ts';
import { PeripheralSwitch } from '@/ui/components/PeripheralSwitch.tsx';
import { BBC_SWR_GROUPS } from '../models.ts';

/** The fitted sideways-RAM sockets as a bit mask (bit n = socket n). */
const swrMask = (): number => Number(settings.bbcSwr()) || 0;

function swrSwitch(mask: number) {
  return (props: PeripheralControlProps) => (
    <PeripheralSwitch
      label={props.info.label}
      title={props.info.title}
      checked={(swrMask() & mask) === mask}
      onChange={(on) => props.fit(String(on ? swrMask() | mask : swrMask() & ~mask))}
    />
  );
}

export const bbcAddOnUi: PeripheralUi = {
  controls: Object.fromEntries(BBC_SWR_GROUPS.map(g => [`swr${g.mask.toString(16)}`, swrSwitch(g.mask)])),
};
