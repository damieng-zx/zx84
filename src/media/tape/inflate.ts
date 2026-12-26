/**
 * Synchronous zlib (RFC 1950) / DEFLATE (RFC 1951) decoder.
 *
 * The rest of the codebase inflates through the shared
 * `src/utils/compress.ts` (`DecompressionStream`), which is async. The TZX
 * parser is synchronous (and called synchronously by every machine's tape
 * service), yet a TZX 0x18 CSW Recording block may carry its pulse stream Z-RLE
 * compressed — so it needs an inflater it can call inline. Tape blocks are
 * small, so a straightforward table-driven decoder is plenty fast.
 */

// Length codes 257..285: base lengths and extra bits (RFC 1951 §3.2.5).
const LEN_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
];
const LEN_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
// Distance codes 0..29.
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
/** The literal/length symbol that ends a block. */
const END_OF_BLOCK = 256;
// Order in which code-length code lengths are transmitted (dynamic blocks).
const CLEN_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/**
 * A Huffman code as a lookup table: index it with the next `bits` bits of the
 * stream and it gives the symbol and the length of its code, packed as
 * symbol << 4 | length. 0 marks bits that are no code.
 */
interface CodeTable { entries: Uint16Array; bits: number; }

/**
 * Build the table from the code length of each symbol (RFC 1951 §3.2.2): codes
 * run upwards through the lengths, and through the symbols of each length.
 */
function codeTable(lengths: Uint8Array): CodeTable {
  const bits = lengths.reduce((a, b) => Math.max(a, b), 0);
  const size = 1 << bits;
  const entries = new Uint16Array(size);
  // Written out to `bits` bits, a code of length n covers 2^(bits - n) values,
  // and the next code starts where it ends.
  let next = 0;
  for (let length = 1; length <= bits; length++) {
    for (let symbol = 0; symbol < lengths.length; symbol++) {
      if (lengths[symbol] !== length) continue;
      if (next >= size) throw new Error('Invalid deflate code lengths');
      // A code arrives first bit first, so in the index it is back to front.
      let index = 0;
      for (let b = 0; b < length; b++) index |= ((next >> (bits - 1 - b)) & 1) << b;
      for (; index < size; index += 1 << length) entries[index] = (symbol << 4) | length;
      next += size >> length;
    }
  }
  return { entries, bits };
}

class Output {
  buf: Uint8Array;
  len = 0;
  constructor(private readonly max: number) {
    this.buf = new Uint8Array(Math.min(max, 1 << 16) || 1);
  }
  private grow(need: number): void {
    if (need > this.max) throw new Error(`Inflated data exceeds ${this.max} bytes`);
    let size = this.buf.length;
    while (size < need) size *= 2;
    const next = new Uint8Array(Math.min(size, this.max));
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }
  push(b: number): void {
    if (this.len >= this.buf.length) this.grow(this.len + 1);
    this.buf[this.len++] = b;
  }
  copy(dist: number, length: number): void {
    if (dist > this.len) throw new Error('Invalid deflate distance');
    if (this.len + length > this.buf.length) this.grow(this.len + length);
    for (let i = 0; i < length; i++, this.len++) this.buf[this.len] = this.buf[this.len - dist];
  }
}

class BitReader {
  private held = 0;
  private heldBits = 0;
  constructor(private readonly d: Uint8Array, private pos: number) {}

  /** The next `n` bits (up to 15), left in place. Past the end they are 0. */
  private peek(n: number): number {
    while (this.heldBits < n) {
      this.held |= (this.d[this.pos++] ?? 0) << this.heldBits;
      this.heldBits += 8;
    }
    return this.held & ((1 << n) - 1);
  }
  private skip(n: number): void {
    this.held >>>= n;
    this.heldBits -= n;
    if (this.pos - (this.heldBits >> 3) > this.d.length) throw new Error('Truncated deflate stream');
  }
  bits(n: number): number {
    const v = this.peek(n);
    this.skip(n);
    return v;
  }
  symbol(table: CodeTable): number {
    const entry = table.entries[this.peek(table.bits)];
    if (entry === 0) throw new Error('Invalid deflate Huffman code');
    this.skip(entry & 15);
    return entry >> 4;
  }
  /** `n` whole bytes, from the next byte boundary. */
  bytes(n: number): Uint8Array {
    const from = this.pos - (this.heldBits >> 3);
    if (from + n > this.d.length) throw new Error('Truncated deflate stream');
    this.pos = from + n;
    this.held = this.heldBits = 0;
    return this.d.subarray(from, this.pos);
  }
}

/** The code tables of a block: literals and lengths, then distances. */
type BlockTables = readonly [CodeTable, CodeTable];

let fixed: BlockTables | null = null;

/** The code every "fixed" block uses (RFC 1951 §3.2.6). */
function fixedTables(): BlockTables {
  return fixed ??= [
    codeTable(Uint8Array.from({ length: 288 }, (_, s) => (s < 144 ? 8 : s < 256 ? 9 : s < 280 ? 7 : 8))),
    codeTable(new Uint8Array(32).fill(5)),
  ];
}

function inflateBlockData(r: BitReader, out: Output, [literals, distances]: BlockTables): void {
  for (let symbol = r.symbol(literals); symbol !== END_OF_BLOCK; symbol = r.symbol(literals)) {
    if (symbol < END_OF_BLOCK) { out.push(symbol); continue; }
    const l = symbol - END_OF_BLOCK - 1;
    if (l >= LEN_BASE.length) throw new Error('Invalid deflate length code');
    const length = LEN_BASE[l] + r.bits(LEN_EXTRA[l]);
    const d = r.symbol(distances);
    if (d >= DIST_BASE.length) throw new Error('Invalid deflate distance code');
    out.copy(DIST_BASE[d] + r.bits(DIST_EXTRA[d]), length);
  }
}

/** The tables a "dynamic" block starts with (RFC 1951 §3.2.7): the code lengths
 *  of both, one after the other, themselves Huffman coded with runs. */
function dynamicTables(r: BitReader): BlockTables {
  const literals = r.bits(5) + 257;
  const total = literals + r.bits(5) + 1;
  const sent = r.bits(4) + 4;
  const runLengths = new Uint8Array(CLEN_ORDER.length);
  for (const symbol of CLEN_ORDER.slice(0, sent)) runLengths[symbol] = r.bits(3);
  const runs = codeTable(runLengths);

  const lengths = new Uint8Array(total);
  let at = 0;
  while (at < total) {
    const symbol = r.symbol(runs);
    let value = 0, count = 1;
    if (symbol < 16) value = symbol;
    else if (symbol === 16) {
      if (at === 0) throw new Error('Invalid deflate code-length repeat');
      value = lengths[at - 1];
      count = 3 + r.bits(2);
    } else count = symbol === 17 ? 3 + r.bits(3) : 11 + r.bits(7);
    if (at + count > total) throw new Error('Invalid deflate code lengths');
    lengths.fill(value, at, at += count);
  }
  return [codeTable(lengths.subarray(0, literals)), codeTable(lengths.subarray(literals))];
}

/** Decode the DEFLATE blocks at `r`, up to the one marked as the last. */
function inflateBlocks(r: BitReader, out: Output): void {
  let last: boolean;
  do {
    last = r.bits(1) === 1;
    switch (r.bits(2)) {
      case 0: {
        const [l0, l1, n0, n1] = r.bytes(4);
        if ((l0 ^ n0) !== 0xFF || (l1 ^ n1) !== 0xFF) throw new Error('Corrupt deflate stored block');
        for (const b of r.bytes(l0 | (l1 << 8))) out.push(b);
        break;
      }
      case 1: inflateBlockData(r, out, fixedTables()); break;
      case 2: inflateBlockData(r, out, dynamicTables(r)); break;
      default: throw new Error('Invalid deflate block type');
    }
  } while (!last);
}

/**
 * Inflate a zlib-wrapped stream (2-byte header, DEFLATE data, Adler-32).
 * Throws on a malformed header or stream, or once the output would exceed
 * `maxOutput` bytes (a guard against decompression bombs).
 */
export function inflateZlibSync(data: Uint8Array, maxOutput: number): Uint8Array {
  if (data.length < 2) throw new Error('Truncated zlib stream');
  const cmf = data[0], flg = data[1];
  if ((cmf & 0x0F) !== 8 || ((cmf << 8) | flg) % 31 !== 0) throw new Error('Not a zlib stream');
  if (flg & 0x20) throw new Error('zlib preset dictionaries are not supported');
  const out = new Output(maxOutput);
  inflateBlocks(new BitReader(data, 2), out);
  return out.buf.slice(0, out.len);
}
