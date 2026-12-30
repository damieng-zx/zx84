/** Small hand-assembled cartridges for the SG-1000 / SC-3000 tests. */

import { Sg1000Machine } from '@/machines/sg1000/sg1000-machine.ts';
import type { Sg1000Model } from '@/machines/sg1000/models.ts';

/** An image of `size` bytes, FF where nothing is placed. */
export function rom(size: number, parts: Readonly<Record<number, readonly number[] | string>>): Uint8Array {
  const out = new Uint8Array(size).fill(0xFF);
  for (const [at, bytes] of Object.entries(parts)) {
    out.set(typeof bytes === 'string' ? [...bytes].map(c => c.charCodeAt(0)) : bytes, Number(at));
  }
  return out;
}

/** A machine reset with `image` in its slot, not running. */
export function machineWith(image: Uint8Array | null, model: Sg1000Model = 'sg1000'): Sg1000Machine {
  const m = new Sg1000Machine(model);
  if (image) m.insertCartridge(image);
  m.reset();
  return m;
}

/** DI : JR $ */
export const IDLE = [0xF3, 0x18, 0xFE];
