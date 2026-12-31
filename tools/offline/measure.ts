/** Refresh the byte counts after changing ROM sources with
 *  pnpm exec tsx tools/offline/measure.ts. Builds stay network-independent. */
import { writeFileSync } from 'node:fs';
import { firmwareManifest } from './firmware.ts';

const { firmware } = firmwareManifest();
const sizes: Record<string, number> = {};
let next = 0;
async function measure() {
  while (next < firmware.length) {
    const url = firmware[next++];
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!response.ok || response.headers.get('content-type')?.includes('text/html'))
      throw new Error(`${url} returned ${response.status}`);
    sizes[url] = (await response.arrayBuffer()).byteLength;
  }
}
await Promise.all(Array.from({ length: 6 }, measure));
writeFileSync(new URL('./sizes.json', import.meta.url), JSON.stringify(sizes, firmware, 2) + '\n');
console.log(`Measured ${firmware.length} files`);
