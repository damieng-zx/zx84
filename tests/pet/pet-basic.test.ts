/** PET BASIC listings: where each version keeps its pointers, and BASIC 4's
 *  disk commands in the order of the keyword table in its ROM. */

import { describe, expect, it } from 'vitest';
import { parsePetBasic, parsePetBasicVariables, type PetBasicVersion } from '@/basic/pet-basic-parser.ts';

/** 32K of RAM with one line, 10, at $0401 and one variable, A = 1, after it. */
function program(version: PetBasicVersion, body: number[]): Uint8Array {
  const ram = new Uint8Array(0x8000);
  const end = 0x0401 + 4 + body.length + 1;
  ram.set([end & 0xFF, end >> 8, 10, 0, ...body, 0, 0, 0], 0x0401);
  const vars = end + 2;
  ram.set([0x41, 0, 0x81, 0, 0, 0, 0], vars);
  const at = version === 1 ? 0x7A : 0x28;
  [0x0401, vars, vars + 7, vars + 7].forEach((v, i) => ram.set([v & 0xFF, v >> 8], at + i * 2));
  return ram;
}
const list = (version: PetBasicVersion, body: number[]) => parsePetBasic(program(version, body), version).map((l) => l.text);

describe('PET BASIC', () => {
  it.each([1, 2, 4] as const)('finds a BASIC %i program and its variables', (version) => {
    expect(list(version, [0x99, 0x20, 0x41])).toEqual(['PRINT A']);
    expect(parsePetBasicVariables(program(version, [0x80]), version)).toEqual([{ name: 'A', kind: 'number', value: '1' }]);
  });

  it('does not look where the other versions keep their pointers', () => {
    expect(parsePetBasic(program(1, [0x80]), 2)).toEqual([]);
    expect(parsePetBasic(program(4, [0x80]), 1)).toEqual([]);
  });

  it('has the disk commands in BASIC 4 only, from CONCAT to DIRECTORY', () => {
    expect(list(4, [0xCC])).toEqual(['CONCAT']);
    expect(list(4, [0xD5, 0x22, 0x41, 0x22])).toEqual(['DSAVE"A"']);
    expect(list(4, [0xD6, 0x22, 0x41, 0x22])).toEqual(['DLOAD"A"']);
    expect(list(4, [0xDA])).toEqual(['DIRECTORY']);
    expect(list(4, [0xDB])).toEqual(['{$db}']);
    expect(list(2, [0xCC])).toEqual(['{$cc}']);
  });

  it('has a backslash where the 64 has a pound sign', () => {
    expect(list(2, [0x99, 0x22, 0x5C, 0x22])).toEqual(['PRINT"\\"']);
  });
});
