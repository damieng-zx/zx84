import { COCO_CAS_LEADER, COCO_CAS_SYNC, COCO_BLOCK_NAME, COCO_BLOCK_DATA, COCO_BLOCK_EOF, splitCocoCas } from './coco-cas.ts';

/**
 * The Dragon ROM waits for the motor after starting the tape and again
 * after finding the name. A compact CAS can have just a couple of $55s
 * at either point. This happens again when a loader starts another
 * file, or before each block in a gapped file. Only follow a chain of
 * checksummed blocks. Preserve the original alignment of every bit.
 */
export function restoreDragonLeaders(data: Uint8Array): Uint8Array {
  const syncAfter = (from: number): number => {
    while (data[from] === COCO_CAS_LEADER) from++;
    return from;
  };
  const valid = (at: number, type: number): boolean => {
    if (data[at] !== COCO_CAS_SYNC || data[at + 1] !== type) return false;
    const checksum = at + 3 + data[at + 2];
    if (checksum >= data.length) return false;
    let sum = 0;
    for (let i = at + 1; i < checksum; i++) sum += data[i];
    return data[checksum] === (sum & 0xFF);
  };
  const pads: { at: number; count: number }[] = [];
  let extra = 0;
  const pad = (start: number, at: number) => {
    // The preceding block also needs its trailing $55.
    const count = 128 + Number(start !== 0) - (at - start);
    if (count > 0) {
      pads.push({ at, count });
      extra += count;
    }
  };

  let start = 0;
  let gaps = false;
  let newFile = true;
  while (start < data.length) {
    const at = syncAfter(start);
    const length = data[at + 2];
    if (newFile && length >= 15 && valid(at, COCO_BLOCK_NAME)) {
      // Extended name records may also carry the loader itself.
      const next = at + 4 + length;
      if (!valid(syncAfter(next), COCO_BLOCK_DATA)) break;
      pad(start, at);
      gaps = data[at + 13] !== 0;
      start = next;
      newFile = true;
      continue;
    }
    const eof = length === 0 && valid(at, COCO_BLOCK_EOF);
    if (!eof && !valid(at, COCO_BLOCK_DATA)) break;
    if (!start) break; // no recognised file at the beginning
    if (newFile || gaps) pad(start, at);
    newFile = eof;
    if (eof) gaps = false;
    start = at + 4 + length;
  }
  // Real recordings can slip off byte boundaries or have stray bytes
  // between leaders. Use the bit-level reader to locate the opening pair
  // in that case. Insert whole bytes outside both checksummed spans.
  if (!start && data.length) {
    const [header, body] = splitCocoCas(data);
    if (header?.type === COCO_BLOCK_NAME && header.data.length >= 15 && header.checksumOk
        && body?.type === COCO_BLOCK_DATA && body.checksumOk) {
      const after = Math.ceil(header.endBit / 8);
      pad(0, header.sync);
      if (body.sync >= after) {
        // The ROM times a rising edge beyond the checksum. If the trailer
        // is dirty, supply that byte before the deck's post-name silence.
        if (header.endBit % 8 === 0 && data[after] !== COCO_CAS_LEADER) {
          pads.push({ at: after, count: 1 });
          extra++;
        }
        pad(after, body.sync);
      }
    }
  }
  if (!extra) return data;
  const out = new Uint8Array(data.length + extra);
  let from = 0;
  let to = 0;
  for (const { at, count } of pads) {
    out.set(data.subarray(from, at), to);
    to += at - from;
    out.fill(COCO_CAS_LEADER, to, to + count);
    to += count;
    from = at;
  }
  out.set(data.subarray(from), to);
  return out;
}
