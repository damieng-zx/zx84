import { expect } from 'vitest';
import type { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';

export function expectBasicOutput(m: SamCoupeMachine, text: string): void {
  // Read the output glyphs back from mode 4 pixels at the top left.
  const pixels = new Uint32Array(m.pixels.buffer);
  const paper = pixels[48 * 624 + 56];
  for (const [col, digit] of [...text].entries()) {
    const font = 0x5190 + (digit.charCodeAt(0) - 32) * 8;
    for (let y = 0; y < 8; y++) {
      let bits = 0;
      for (let x = 0; x < 8; x++) {
        const index = (48 + y) * 624 + 56 + 16 * col + x * 2;
        bits = bits * 2 + Number(pixels[index] !== paper);
      }
      expect(bits).toBe(m.memory.readByte(font + y));
    }
  }
}
