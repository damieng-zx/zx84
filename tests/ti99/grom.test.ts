/** The GROM's address counter: two address writes, a byte fetched ahead, and a
 *  carry that stops at the end of the 8K. */

import { describe, expect, it } from 'vitest';
import { Ti99Grom } from '@/machines/ti99/grom.ts';

/** Each byte tells its address apart from its neighbours' in this GROM and the next. */
const at = (addr: number): number => (addr * 7 + (addr >> 13) * 50) & 0xFF;
function grom(): Ti99Grom {
  const g = new Ti99Grom();
  g.load(Uint8Array.from({ length: 0x6000 }, (_, i) => at(i)));
  return g;
}
function seek(g: Ti99Grom, addr: number): void {
  g.writeAddressByte(addr >> 8);
  g.writeAddressByte(addr & 0xFF);
}
const readAddress = (g: Ti99Grom): number => (g.readAddressByte() << 8) | g.readAddressByte();

describe('GROM', () => {
  it('reads on from the address written', () => {
    const g = grom();
    seek(g, 0x1234);
    expect([g.readData(), g.readData(), g.readData()]).toEqual([at(0x1234), at(0x1235), at(0x1236)]);
  });

  it('gives its address as one more than the next byte\'s, and loses it in the giving', () => {
    const g = grom();
    seek(g, 0x1234);
    expect(readAddress(g)).toBe(0x1235);
    expect(readAddress(g)).toBe(0x3535);
  });

  it('goes round within its own 8K', () => {
    const g = grom();
    seek(g, 0x3FFF);
    expect([g.readData(), g.readData()]).toEqual([at(0x3FFF), at(0x2000)]);
    seek(g, 0x3FFF);
    expect(readAddress(g)).toBe(0x2000);
  });

  it('takes the next address byte as the high one after any read', () => {
    const g = grom();
    g.writeAddressByte(0x55);
    g.readData();
    seek(g, 0x0010);
    expect(g.readData()).toBe(at(0x0010));
  });

  it('reads 0 where no GROM is fitted', () => {
    const g = grom();
    seek(g, 0x6000);
    expect(g.readData()).toBe(0);
  });
});
