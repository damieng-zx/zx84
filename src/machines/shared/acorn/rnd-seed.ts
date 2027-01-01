/**
 * The random number register of Acorn's first BASIC, the Atom's and the System
 * computers'. RND comes from a shift register at $08-$0C that nothing sets: it
 * starts from whatever the RAM chips held at power-on. Were that all zeros, as a
 * new array is, the register would never leave zero, every RND would be 0, and a
 * program waiting for a different number would wait for ever.
 */
export function powerOnRndSeed(ram: Uint8Array): void {
  for (let addr = 0x08; addr <= 0x0C; addr++) ram[addr] = Math.floor(Math.random() * 256);
  ram[0x08] |= 1;
}
