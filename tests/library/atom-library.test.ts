/** The Acorn Atom library: which titles need more RAM than most. */

import { describe, expect, it } from 'vitest';
import { atomFileRam, type AtomFile, type AtomLibrary } from '@/library/atom-library.ts';

const file = (name: string): AtomFile => ({ name, crc32: '00000000', size: 1, models: ['atom'], links: [`x:${name}`] });

describe('atomFileRam', () => {
  const small = file('SNAPPER.uef'), big = file('PASCAL.uef');
  const library: AtomLibrary = {
    sources: { x: { name: 'x', url: 'https://x/' } },
    titles: [
      { id: 'atom-snapper', title: 'Snapper', genre: 'Arcade Game: Action', tags: ['games-pack-9'], files: [small] },
      { id: 'atom-pascal', title: 'Atom Pascal', genre: 'Utility', tags: ['40k'], files: [big] },
    ],
  };

  it('is 12K, which most programs were written for', () => expect(atomFileRam(library, small)).toBe(12));
  it('is 40K for a title tagged as needing a memory board', () => expect(atomFileRam(library, big)).toBe(40));
});
