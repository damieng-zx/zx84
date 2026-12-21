import { cocoNameBlock, COCO_BLOCK_DATA, COCO_BLOCK_EOF, type CocoCasBlock } from '@/media/tape/coco-cas.ts';

const PAGE = 0x600; // one Dragon graphics page (1536 bytes)
const DEFAULT_PAGES = 4;
const textStart = (pages: number) => PAGE * (pages + 1) + 1;

function fileAt(blocks: CocoCasBlock[], index: number) {
  const name = blocks[index];
  if (!name?.checksumOk) return null;
  const file = cocoNameBlock(name);
  if (!file || file.ascii || file.fileType === 1) return null;
  let bytes = 0;
  let next = index + 1;
  while (blocks[next]?.type === COCO_BLOCK_DATA) {
    const block = blocks[next++];
    if (!block.checksumOk) return null;
    bytes += block.data.length;
  }
  const eof = blocks[next];
  if (!bytes || eof?.type !== COCO_BLOCK_EOF || !eof.checksumOk || eof.data.length) return null;
  return { ...file, bytes, first: blocks[index + 1].data, next: next + 1 };
}

/** Use only complete files and the layout of the data. A saved BASIC
 * address alone is not a requirement: the ROM relinks programs on load. */
export function dragonPClear(blocks: CocoCasBlock[], native: boolean): number | null {
  const first = fileAt(blocks, 0);
  if (!first) return null;
  let program = first;
  let minimum = 1;
  if (first.fileType === 2) {
    // Low-memory autorun loaders can include a picture right through
    // $35FF. BASIC requires a zero immediately before its first line.
    if (first.load !== 0x100 || first.exec !== 0x302) return null;
    const second = fileAt(blocks, first.next);
    if (!second) return null;
    program = second;
    const end = first.load + first.bytes;
    if (end > textStart(DEFAULT_PAGES) - 1) {
      if (end % PAGE) return null;
      minimum = end / PAGE - 1;
    }
  }
  if (program.fileType !== 0) return null;
  // Reserve stack space below the stock string area in each interpreter.
  const top = (native ? 0xBF28 : 0x7F36) - 0x40;
  const fits = (pages: number) => textStart(pages) + program.bytes <= top;
  if (minimum > 8 || !fits(minimum)) return null;
  if (minimum > DEFAULT_PAGES) return minimum;
  if (fits(DEFAULT_PAGES)) return null;

  // A long listing may need fewer graphics pages. Recover its original
  // base from the first linked line and check it against the available RAM.
  const d = program.first;
  const end = d.indexOf(0, 4);
  if (end < 5) return null;
  const base = (d[0] << 8 | d[1]) - end - 1;
  const saved = (base - textStart(0)) / PAGE;
  if (!Number.isInteger(saved) || saved < 0 || saved > 8) return null;
  const pages = Math.max(minimum, saved);
  return fits(pages) ? pages : minimum;
}
