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
  const pads: { at: number; count: number; tone?: number }[] = [];
  let extra = 0;
  // The preceding block also needs its trailing $55.
  const pad = (start: number, at: number, minimum = 128 + Number(start !== 0), tone = COCO_CAS_LEADER) => {
    const count = minimum - (at - start);
    if (count > 0) {
      pads.push({ at, count, tone });
      extra += count;
    }
  };

  // A BASIC loader may leave the motor on while it initialises its
  // arrays before OPEN. Allow about five seconds of leader before a
  // gapped data file (a $55 takes 5 ms at the Dragon cassette rate).
  const dataLeader = 1024;
  let start = 0;
  let gaps = false;
  let extended = false;
  let afterEof = false;
  let afterName = false;
  while (start < data.length) {
    const at = syncAfter(start);
    const length = data[at + 2];
    if ((!start || afterEof) && length >= 15 && valid(at, COCO_BLOCK_NAME)) {
      // Extended name records may also carry the loader itself.
      const next = at + 4 + length;
      if (!valid(syncAfter(next), COCO_BLOCK_DATA)) break;
      gaps = data[at + 13] !== 0;
      if (start && gaps && data[at + 11] === 1) pad(start, at, dataLeader);
      else pad(start, at);
      extended = length > 15;
      start = next;
      afterName = true;
      afterEof = false;
      continue;
    }
    if (!start) break; // no recognised file at the beginning
    // A gapped loader uses an empty name as a stage marker before
    // short data blocks. Keep the gap flag through the following EOF.
    if (gaps && !afterName && length === 0 && valid(at, COCO_BLOCK_NAME)
        && valid(syncAfter(at + 4), COCO_BLOCK_DATA)) {
      pad(start, at, 257);
      start = at + 4;
      continue;
    }
    // Headerless stages with their own block types. The adventure
    // loader ($87) copies 512 screen bytes after four blocks, so even
    // continuous blocks need a short sync margin for the copy.
    const type = data[at + 1];
    if (afterEof && (type === 0x87 || type === 0x2A)) {
      let pos = at;
      while (data[pos + 2] === 128 && valid(pos, type)) {
        pad(start, pos, pos === at ? 257 : 4);
        start = pos + 132;
        pos = syncAfter(start);
      }
      break;
    }
    // Some extended headers install a loader that uses $FF records with
    // payloads, and $3C FF 00 00 as its first stage delimiter. It reads
    // the original checksum itself. Never change it or scan past damage.
    const marker = extended && length === 0 && data[at] === COCO_CAS_SYNC
      && data[at + 1] === COCO_BLOCK_EOF && data[at + 3] === 0
      && valid(syncAfter(at + 4), COCO_BLOCK_DATA);
    const eof = marker || ((extended || length === 0) && valid(at, COCO_BLOCK_EOF));
    if (!eof && !valid(at, COCO_BLOCK_DATA)) break;
    // Headerless machine-code stages can call the ROM motor routine
    // ($8021) then the binary reader ($B75B), which starts it again.
    // Each waits for a leader. Keep two tones at these boundaries.
    if (afterEof && !eof) pad(start, at, 257);
    else if (afterName || gaps) pad(start, at);
    afterName = false;
    afterEof = eof;
    if (eof) gaps = false;
    start = at + 4 + length;
  }
  // Real recordings can slip off byte boundaries or have stray bytes
  // between leaders. Locate each name/data pair with the bit-level
  // reader. Insert whole bytes outside both checksummed spans.
  if (!start && data.length) {
    const blocks = splitCocoCas(data);
    for (let i = 0; i + 1 < blocks.length; i++) {
      const header = blocks[i];
      const body = blocks[i + 1];
      if (header.type !== COCO_BLOCK_NAME || header.data.length < 15 || !header.checksumOk
          || body.type !== COCO_BLOCK_DATA || !body.checksumOk) continue;
      if (!i) pad(0, header.sync);
      else if (header.data[8] === 1 && header.data[10] !== 0) {
        // Extend the alternating tone in its existing bit phase.
        const tone = header.syncBit & 1 ? 0xAA : COCO_CAS_LEADER;
        pad(header.start, header.sync, dataLeader, tone);
      }
      const after = Math.ceil(header.endBit / 8);
      if (body.sync < after) continue;
      // The ROM times a rising edge beyond the checksum. If the trailer
      // is dirty, supply that byte before the deck's post-name silence.
      if (header.endBit % 8 === 0 && data[after] !== COCO_CAS_LEADER) {
        pads.push({ at: after, count: 1 });
        extra++;
      }
      pad(after, body.sync);
    }
  }
  if (!extra) return data;
  const out = new Uint8Array(data.length + extra);
  let from = 0;
  let to = 0;
  for (const { at, count, tone = COCO_CAS_LEADER } of pads) {
    out.set(data.subarray(from, at), to);
    to += at - from;
    out.fill(tone, to, to + count);
    to += count;
    from = at;
  }
  out.set(data.subarray(from), to);
  return out;
}
