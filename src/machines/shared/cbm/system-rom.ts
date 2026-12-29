/** The system ROM of a machine with BASIC V2, as the ROM host serves it. */

const BASIC_SIZE = 0x2000;
const KERNAL_SIZE = 0x2000;
const CHARGEN_SIZE = 0x1000;

/**
 * Split a system ROM into its chips: BASIC, the KERNAL and the character ROM,
 * end to end. An 8K image on its own replaces just the KERNAL, and 16K is BASIC
 * and KERNAL. A null leaves the chip that is fitted.
 */
export function splitBasicKernalChars(data: Uint8Array): {
  basic: Uint8Array | null; kernal: Uint8Array | null; chars: Uint8Array | null;
} {
  if (data.length === KERNAL_SIZE) return { basic: null, kernal: data, chars: null };
  const kernalAt = BASIC_SIZE;
  const charAt = kernalAt + KERNAL_SIZE;
  const end = charAt + CHARGEN_SIZE;
  return {
    basic: data.subarray(0, kernalAt),
    kernal: data.length >= charAt ? data.subarray(kernalAt, charAt) : null,
    chars: data.length >= end ? data.subarray(charAt, end) : null,
  };
}
