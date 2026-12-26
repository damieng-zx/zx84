/**
 * Teledisk's "advanced compression": everything after the header of a 'td' file.
 *
 * The data is a run of symbols. Symbols 0-255 are plain bytes. Symbols 256-313
 * copy 3-60 bytes from earlier in the output, and a distance of 1-4096 follows.
 * Copies can reach back past the start, where there are 4096 spaces.
 *
 * Symbols use a Huffman code that adapts to the data as it goes, by algorithm
 * FGK: J. S. Vitter, "Design and Analysis of Dynamic Huffman Codes", Journal of
 * the ACM 34(4), 1987, section 2. Distances use a fixed code.
 *
 * Bits are read from the top of each byte. The length of the output is not
 * stored, so the data ends when no whole symbol is left.
 */

const LITERALS = 256;
const SHORTEST_COPY = 3;
const LONGEST_COPY = 60;
const SYMBOLS = LITERALS + LONGEST_COPY - SHORTEST_COPY + 1;

const WINDOW = 4096;
const SPACE = 0x20;

/** The tree's total weight at which all the weights are halved. */
const WEIGHT_LIMIT = 0x8000;

/** Guards a corrupt file from expanding into an unbounded buffer. */
const MAX_OUTPUT = 8 * 1024 * 1024;

// ── Symbols ──────────────────────────────────────────────────────────────

interface TreeNode {
  weight: number;
  /** Place in the tree's order of weight, lightest first. */
  number: number;
  parent: TreeNode | null;
  /** The branches for a 0 and a 1 bit, or null for a leaf. */
  children: [TreeNode, TreeNode] | null;
  symbol: number;
}

/**
 * The Huffman tree, kept so that it has Vitter's "sibling property": numbered by
 * weight, each pair of nodes (0 and 1, 2 and 3...) shares a parent, which has a
 * higher number. The even one of a pair is its parent's 0 branch.
 */
class SymbolTree {
  private nodes: TreeNode[] = [];

  constructor() {
    const leaves: TreeNode[] = [];
    for (let symbol = 0; symbol < SYMBOLS; symbol++) {
      leaves.push({ weight: 1, number: 0, parent: null, children: null, symbol });
    }
    this.build(leaves);
  }

  get root(): TreeNode {
    return this.nodes[this.nodes.length - 1];
  }

  /** Huffman's algorithm: keep joining the two lightest nodes. `leaves` are in
   *  order of weight, and so are the joined nodes as they are made, so the
   *  lightest is at the front of one or the other. A leaf goes first in a tie. */
  private build(leaves: readonly TreeNode[]): void {
    const nodes: TreeNode[] = [];
    const joined: TreeNode[] = [];
    let nextLeaf = 0, nextJoined = 0;

    const lightest = (): TreeNode => {
      const leaf = leaves[nextLeaf], join = joined[nextJoined];
      const node = leaf && (!join || leaf.weight <= join.weight) ? leaf : join;
      if (node === leaf) nextLeaf++; else nextJoined++;
      node.number = nodes.length;
      nodes.push(node);
      return node;
    };

    while (joined.length < leaves.length - 1) {
      const children: [TreeNode, TreeNode] = [lightest(), lightest()];
      const parent: TreeNode = {
        weight: children[0].weight + children[1].weight, number: 0, parent: null, children, symbol: -1,
      };
      children[0].parent = children[1].parent = parent;
      joined.push(parent);
    }
    lightest().parent = null;   // the root
    this.nodes = nodes;
  }

  /** Count one more use of a leaf's symbol. */
  count(leaf: TreeNode): void {
    if (this.root.weight === WEIGHT_LIMIT) this.halve();
    // Each node on the way up first moves to the highest number of its weight, so
    // that one more keeps the numbering in order of weight.
    for (let node: TreeNode | null = leaf; node; node = node.parent) {
      let highest = node.number;
      while (this.nodes[highest + 1]?.weight === node.weight) highest++;
      if (highest !== node.number) this.exchange(node, this.nodes[highest]);
      node.weight++;
    }
  }

  /** Swap two nodes' places, along with everything below them. */
  private exchange(a: TreeNode, b: TreeNode): void {
    const place = a.number, parent = a.parent;
    this.put(a, b.number, b.parent);
    this.put(b, place, parent);
  }

  private put(node: TreeNode, number: number, parent: TreeNode | null): void {
    node.number = number;
    node.parent = parent;
    this.nodes[number] = node;
    if (parent?.children) parent.children[number & 1] = node;
  }

  /** Halve every symbol's weight, rounding up, and build the tree again. */
  private halve(): void {
    const leaves = this.nodes.filter(node => !node.children);
    for (const leaf of leaves) leaf.weight = Math.ceil(leaf.weight / 2);
    this.build(leaves);
  }
}

// ── Distances ────────────────────────────────────────────────────────────

/** How many of the 64 codes for the top six bits of a distance have each
 *  length, from 0 bits to 8. The codes count up in order, shortest first. */
const DISTANCE_CODES = [0, 0, 0, 1, 3, 8, 12, 24, 16];

// ── Decompression ────────────────────────────────────────────────────────

/** Thrown inside {@link decompressTd0} when the input runs out. */
class EndOfData extends Error {}

export function decompressTd0(src: Uint8Array): Uint8Array {
  let bitsRead = 0;
  const readBit = (): number => {
    const at = bitsRead++;
    if (at >> 3 >= src.length) throw new EndOfData();
    return (src[at >> 3] >> (7 - (at & 7))) & 1;
  };

  const tree = new SymbolTree();
  const readSymbol = (): number => {
    let node = tree.root;
    while (node.children) node = node.children[readBit()];
    tree.count(node);
    return node.symbol;
  };

  const readDistance = (): number => {
    let code = 0;         // the bits so far, less the first code of this length
    let shorter = 0;      // how many codes are shorter than this length
    let length = 0;
    while (code >= DISTANCE_CODES[length]) {
      code -= DISTANCE_CODES[length];
      shorter += DISTANCE_CODES[length];
      code = code * 2 + readBit();
      length++;
    }
    let distance = shorter + code;
    for (let i = 0; i < 6; i++) distance = distance * 2 + readBit();
    return distance + 1;
  };

  // The output follows the spaces that the first copies can reach.
  let out = new Uint8Array(WINDOW + src.length * 4 + LONGEST_COPY).fill(SPACE, 0, WINDOW);
  let end = WINDOW;
  try {
    for (;;) {
      if (end + LONGEST_COPY > out.length) {
        if (end - WINDOW > MAX_OUTPUT) throw new Error('TD0: compressed stream too large');
        const larger = new Uint8Array(out.length * 2);
        larger.set(out);
        out = larger;
      }
      const symbol = readSymbol();
      if (symbol < LITERALS) {
        out[end++] = symbol;
      } else {
        const distance = readDistance();
        // One byte at a time: a copy can run on into the bytes it is writing.
        for (let left = symbol - LITERALS + SHORTEST_COPY; left > 0; left--) {
          out[end] = out[end - distance];
          end++;
        }
      }
    }
  } catch (error) {
    if (!(error instanceof EndOfData)) throw error;
  }
  return out.slice(WINDOW, end);
}
