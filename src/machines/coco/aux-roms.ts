/**
 * The CoCo's peripheral ROM: Disk Extended Color BASIC 1.1, the FD-500 disk
 * controller's 8K chip. The machine says which ROM and how to wire it in; the
 * shell (or the MCP server) fetches and caches it.
 */

import type { AuxRomRequest } from '@/machines/machine.ts';
import type { CocoMachine } from './coco-machine.ts';

/** Hosted under the ROM base (`roms/coco/…`). */
export const COCO_DISK_ROM = 'coco/disk11.rom';

export function cocoDiskAuxRom(m: CocoMachine): AuxRomRequest {
  return {
    cacheKey: 'coco-disk11-rom', source: COCO_DISK_ROM,
    fetchingMsg: 'Fetching Disk Extended Color BASIC ROM…',
    loadedMsg: (n) => `Disk Extended Color BASIC 1.1 loaded (${n} bytes)`,
    failMsg: 'Failed to load the Disk Extended Color BASIC ROM', failId: 'cocodisk',
    apply: (d) => m.loadDiskRom(d), awaitLoad: true,
  };
}
