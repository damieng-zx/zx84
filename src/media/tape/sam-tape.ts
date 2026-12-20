import type { TapeBlock } from './tap.ts';

const TYPES = ['BASIC', 'Numeric array', 'String array', 'Code', 'Screen'];

// SAM native headers (sam-coupe-spec/firmware.md). Only identify complete,
// parity-valid files for display. Leave every original byte for the loader.
export function tagSamFiles(blocks: TapeBlock[]): void {
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.kind !== 'data' || block.flag !== 1 || block.usedBits !== 8 ||
        block.data.length !== 80 || block.rawBytes?.length !== 82) continue;
    const d = block.data;
    const typeName = TYPES[d[0] - 16];
    const remainder = d[35] + 256 * d[36] - 0x8000;
    if (!typeName || remainder < 0 || remainder >= 0x4000) continue;
    let parity = 0;
    for (const b of block.rawBytes) parity ^= b;
    if (parity) continue;

    const size = d[34] * 16384 + remainder;
    const name = String.fromCharCode(...d.subarray(1, 11)).trimEnd();
    const file = { name, type: String(d[0]), typeName, command: 'LOAD', size, header: true };
    block.file = file;
    const next = blocks[i + 1];
    if (next?.kind === 'data' && next.flag === 255 && next.data.length === size) {
      next.file = { ...file, header: false };
    }
  }
}
