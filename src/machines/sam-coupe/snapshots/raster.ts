import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { FRAME, SamAsic, samColour } from '../asic.ts';
import type { SamCoupeMachine } from '../sam-coupe.ts';

const colours = Uint32Array.from({ length: 128 }, (_, code) => samColour(code));
const codes = new Map<number, number>();
colours.forEach((colour, code) => codes.set(colour, code));

// The normal restore redraws the frame using the final RAM and registers.
// Compare against that redraw only at save time, never on the rendering path.
export function saveRaster(w: StateWriter, m: SamCoupeMachine): void {
  if (!m.frameNumber) return; // no completed picture since reset
  const still = new SamAsic(m.memory);
  still.beginFrame(m.frameNumber - 1);
  still.vmpr = m.asic.vmpr;
  still.border = m.asic.border;
  still.palette.set(m.asic.palette);
  still.flush(FRAME);

  const actual = new Uint32Array(m.pixels.buffer);
  const base = new Uint32Array(still.pixels.buffer);
  if (actual.every((dot, i) => dot === base[i])) return;

  // Each byte is either a seven-bit SAM colour or a skip of 1–128
  // unchanged dots. Every command advances, bounding the encoded size.
  w.section('RAST', () => {
    for (let i = 0; i < actual.length;) {
      if (actual[i] !== base[i]) {
        const code = codes.get(actual[i++]);
        if (code === undefined) throw new Error('Invalid SAM raster colour');
        w.u8(code);
      } else {
        const start = i++;
        while (i < actual.length && i - start < 128 && actual[i] === base[i]) i++;
        w.u8(127 + i - start);
      }
    }
  });
}

// Apply once to the completed frame. Leave RAM, CLUT and beam untouched.
export function loadRaster(r: StateReader, pixels: Uint8Array): void {
  const dots = new Uint32Array(pixels.buffer);
  let i = 0;
  while (r.remaining && i < dots.length) {
    const code = r.u8();
    if (code < 128) dots[i++] = colours[code];
    else i += code - 127;
  }
  if (i !== dots.length || r.remaining) throw new Error('Invalid SAM raster length');
}
