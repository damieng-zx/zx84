/**
 * The MCP server starts an NTSC machine with that machine's own ROMs. The
 * VIC-20, C16 and Plus/4 have a different KERNAL for each TV standard; the
 * Commodore part numbers are the chips' own.
 */

import { afterEach, expect, it, vi } from 'vitest';
import { initMachine, state } from '../../mcp/state.ts';

// No ROM is in the cache, and none is written to it.
vi.mock('node:fs', async (original) => ({
  ...await original<typeof import('node:fs')>(),
  existsSync: () => false,
  mkdirSync: () => undefined,
  writeFileSync: () => undefined,
}));

afterEach(() => {
  state.spec?.destroy();
  vi.unstubAllGlobals();
});

it.each([
  ['vic20', undefined, '901486-07'],
  ['vic20', 'us', '901486-06'],
  ['c16', undefined, '318004-05'],
  ['c16', 'us', '318005-05'],
  ['plus4', undefined, '318004-05'],
  ['plus4', 'us', '318005-05'],
] as const)('starts %s, locale %s, with KERNAL %s', async (model, locale, kernal) => {
  const fetched: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.push(url);
    return new Response(new Uint8Array(model === 'vic20' ? 0x2000 : 0x4000));
  });
  await initMachine(model, { locale });
  const kernals = fetched.map(u => /kernal-([\d-]+)\.rom$/.exec(u)?.[1]).filter(Boolean);
  expect(kernals).toEqual([kernal]);
});
