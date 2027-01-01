/** The Amstrad PCW library: finding the CP/M disc that starts the others. */

import { describe, expect, it } from 'vitest';
import { PCW_SYSTEM_DISC, pcwSystemDisc, type PcwFile, type PcwLibrary } from '@/library/pcw-library.ts';

const file = (name: string, crc32: string): PcwFile => ({ name, crc32, size: 194816, models: ['pcw8256'], links: [`x:${name}`] });
const library = (...files: PcwFile[]): PcwLibrary => ({
  sources: { x: { name: 'x', url: 'https://x/' } },
  titles: [{ id: 'pcw-goody', title: 'Goody', genre: 'Arcade Game: Platform', files: [file('Goody.dsk', '9da20000')] }, { id: 'pcw-cpm-plus', title: 'CP/M Plus', genre: 'Utility', files }],
});

describe('pcwSystemDisc', () => {
  it('finds the CP/M disc by its checksum, whatever it is called', () => {
    expect(pcwSystemDisc(library(file('other.dsk', '66480000'), file('renamed.dsk', PCW_SYSTEM_DISC)))?.name).toBe('renamed.dsk');
  });

  it('gives null when the list lacks it', () => {
    expect(pcwSystemDisc(library(file('CPM Plus v1.4.dsk', '66480000')))).toBeNull();
  });
});
