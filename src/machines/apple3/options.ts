/** What an Apple III is fitted with, from the shared settings. */

import type { SettingsView } from '@/machines/machine.ts';
import { resolveDriveCount } from '@/machines/shared/drive-count.ts';
import { APPLE3_MAX_DRIVES } from './apple3-disk.ts';
import { APPLE3_RAM_SIZES, type Apple3Ram } from './models.ts';

export interface Apple3Options {
  readonly ram: Apple3Ram;
  /** Drives connected, the internal one included. */
  readonly drives: number;
}

export const APPLE3_DEFAULT_OPTIONS: Apple3Options = { ram: 256, drives: APPLE3_MAX_DRIVES };

export function readApple3Options(view: SettingsView): Apple3Options {
  const ram = Number(view.get('apple3-ram', String(APPLE3_DEFAULT_OPTIONS.ram)));
  return {
    ram: APPLE3_RAM_SIZES.find(size => size === ram) ?? APPLE3_DEFAULT_OPTIONS.ram,
    drives: resolveDriveCount(view, 'apple3', APPLE3_MAX_DRIVES),
  };
}
