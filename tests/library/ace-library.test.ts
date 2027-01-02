/** The Jupiter Ace library: which RAM pack a title is given. */

import { describe, expect, it } from 'vitest';
import { aceFileRamPack, type AceFile, type AceLibrary } from '@/library/ace-library.ts';

const file = (name: string): AceFile => ({ name, crc32: '00000000', size: 1, models: ['jupiter-ace'], links: [`x:${name}`] });

describe('aceFileRamPack', () => {
  const plain = file('zombies.tap'), large = file('large.tap'), bare = file('bare.tap');
  const library: AceLibrary = {
    sources: { x: { name: 'x', url: 'https://x/' } },
    titles: [
      { id: 'ace-zombies', title: 'Zombies & Potholes', genre: 'Arcade Game: Action', files: [plain] },
      { id: 'ace-large', title: 'Large', genre: 'Utility', tags: ['48k-ram-pack'], files: [large] },
      { id: 'ace-bare', title: 'Bare', genre: 'Utility', tags: ['no-ram-pack'], files: [bare] },
    ],
  };

  it.each([
    [0, 16, 48, 0],
    [16, 16, 48, 0],
    [48, 48, 48, 0],
  ] as const)('with %i KB fitted: most get %i, a 48K title %i, and one that wants none %i', (fitted, most, big, none) => {
    expect(aceFileRamPack(library, plain, fitted)).toBe(most);
    expect(aceFileRamPack(library, large, fitted)).toBe(big);
    expect(aceFileRamPack(library, bare, fitted)).toBe(none);
  });
});
