/** The Osborne 1 library: which drive a disk goes in. */

import { describe, expect, it } from 'vitest';
import { goesInDriveB } from '@/library/osborne-library.ts';

describe('goesInDriveB', () => {
  it('puts a disk with CP/M on it in drive A, whether or not it needs a command', () => {
    expect(goesInDriveB({})).toBe(false);
    expect(goesInDriveB({ start: 'MBASIC BB' })).toBe(false);
  });

  it('puts a disk in drive B when its first command changes to that drive', () => {
    expect(goesInDriveB({ start: 'B:\nZORK1' })).toBe(true);
  });

  it('puts a second disk in drive B', () => expect(goesInDriveB({ swap: true })).toBe(true));
});
