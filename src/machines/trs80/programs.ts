/**
 * TRS-80 program files that load straight into memory: `/CMD` load modules
 * and tokenised BASIC (`.bas`).
 *
 * `/CMD` (trs-80.com file formats page; Tim Mann's notes agree): a run of
 * records, each a type byte then a length byte.
 *
 *   0x01  load block: the length counts the 2-byte load address (LSB first)
 *         and the data, so the data is length - 2 bytes, except that a length
 *         of 0, 1 or 2 means 254, 255 or 256 data bytes
 *   0x02  transfer address: length (normally 2), then the entry address. Ends
 *         the file.
 *   0x05  module name
 *   0x03-0x1F  anything else a DOS wrote: skipped by its length
 *   others: not a load module
 *
 * Tokenised BASIC as Disk BASIC saves it: 0xFF, then the program exactly as
 * it sits in memory: lines of [link to the next line, LSB first][line number,
 * LSB first][tokens][0x00], ending with a 0x0000 link. The links are the
 * addresses of the machine that saved it, so a loader relinks them for where
 * it puts the program.
 */

/** One `/CMD` load module. */
export interface Trs80CmdModule {
  blocks: { addr: number; data: Uint8Array }[];
  /** The transfer (entry) address, or null when the file has none. */
  entry: number | null;
  name: string;
}

/** Parse a `/CMD` load module. Throws for anything that is not one. */
export function parseCmd(data: Uint8Array): Trs80CmdModule {
  const blocks: { addr: number; data: Uint8Array }[] = [];
  let entry: number | null = null;
  let name = '';
  let i = 0;
  while (i < data.length) {
    const type = data[i];
    if (i + 1 >= data.length) break;   // a trailing pad byte
    const len = data[i + 1];
    i += 2;
    if (type === 0x01) {
      const dataLen = len <= 2 ? len + 254 : len - 2;
      if (i + 2 + dataLen > data.length) throw new Error('The /CMD file ends inside a load block');
      const addr = data[i] | (data[i + 1] << 8);
      blocks.push({ addr, data: data.slice(i + 2, i + 2 + dataLen) });
      i += 2 + dataLen;
    } else if (type === 0x02) {
      if (i + 2 > data.length) throw new Error('The /CMD file ends inside its transfer address');
      entry = data[i] | (data[i + 1] << 8);
      break;
    } else if (type >= 0x03 && type <= 0x1F) {
      if (type === 0x05) name = String.fromCharCode(...data.subarray(i, i + len)).trim();
      i += len;
    } else {
      throw new Error(`Not a TRS-80 /CMD file (record type 0x${type.toString(16).padStart(2, '0')} at offset ${i - 2})`);
    }
  }
  if (blocks.length === 0) throw new Error('The /CMD file has no load blocks');
  return { blocks, entry, name };
}

/** True when `data` looks like tokenised BASIC rather than text. */
export function isTokenisedBasic(data: Uint8Array): boolean {
  return data.length >= 3 && data[0] === 0xFF;
}

/**
 * Lay a tokenised BASIC file (with its leading 0xFF) out for memory at
 * `base`, with every line's link pointing at the next line there. Returns
 * the program bytes, ending with the 0x0000 end link. Throws for a file whose
 * lines run off its end.
 */
export function relinkBasic(file: Uint8Array, base: number): Uint8Array {
  const src = file.subarray(1);
  const out: number[] = [];
  let i = 0;
  for (;;) {
    if (i + 2 > src.length) throw new Error('The BASIC file ends before its end marker');
    if (src[i] === 0 && src[i + 1] === 0) break;
    const end = src.indexOf(0, i + 4);
    if (end < 0) throw new Error('A BASIC line runs off the end of the file');
    const line = src.subarray(i + 2, end + 1);   // line number, tokens, 0x00
    const next = base + out.length + 2 + line.length;
    out.push(next & 0xFF, next >> 8, ...line);
    i = end + 1;
  }
  out.push(0, 0);
  return Uint8Array.from(out);
}
