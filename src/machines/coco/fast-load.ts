/**
 * Fast cassette loading: Color BASIC's block reader, done at once.
 *
 * Color BASIC's entry table at $A000 points BLKIN ($A006) at its block reader,
 * $A70B in 1.2 and 1.3. The reader, as the ROM has it:
 *
 *   ORCC #$50; flips bit 6 of the top-left character ($0400) when BASIC
 *   is in direct mode (CURLIN, $68, is $FFxx: the blinking F of CLOAD);
 *   LDX <$7E (CBUFAD, the buffer);
 *   hunts bit by bit for the $3C sync byte; reads the block type into $7C
 *   (BLKTYP) and the length into $7D (BLKLEN); stores each data byte at ,X+,
 *   reading it back (a mismatch is error 2, no RAM there); then reads the
 *   checksum, the sum of type, length and data. $81 (CSRERR) and A end up
 *   0 for a good block, 1 for a bad checksum, 2 for a memory error, with the
 *   flags as LDA/STA leave them. $80 holds the running sum.
 *
 * The trap does the same from the `.cas` bytes the deck is playing, at the
 * first block whose sync byte is at or after the head, then moves the tape
 * on to just past that block's checksum, as if it had been read. Positions
 * are in bits (two pulses each), since a recording that slipped leaves its
 * blocks off byte alignment and the ROM's bitwise sync hunt reads them all
 * the same. CSRDON (the
 * motor and leader sync before each block) still runs in real time; the
 * tape turbo covers it.
 *
 * It stands aside, and the ROM reads the signal itself, when the deck is not
 * playing a `.cas` (a `.wav`, a user stop), when the block the head is in is
 * cut short, or when the code at BLKIN is not Color BASIC's.
 */

import { CC_F, CC_I, CC_N, CC_V, CC_Z } from '@/cores/mc6809.ts';
import {
  COCO_PULSES_PER_BYTE, cocoCasRun, splitCocoCas, type CocoCasBlock,
} from '@/media/tape/coco-cas.ts';
import type { CocoMachine } from './coco-machine.ts';

/** BLKIN's slot in Color BASIC's entry table. */
const BLKIN_VECTOR = 0x0006;
/** The reader's first bytes: ORCC #$50 / BSR / LDX <$7E. */
const BLKIN_HEAD = [0x1A, 0x50, 0x8D];
const BLKTYP = 0x7C;
const BLKLEN = 0x7D;
const CBUFAD = 0x7E;
const CHECKSUM = 0x80;
const CSRERR = 0x81;
const CURLIN = 0x68;
const TOP_LEFT = 0x0400;

/** The address BLKIN points at in this Color BASIC, or -1 when the ROM does
 *  not look like one whose reader we know. */
export function cocoBlkinAddress(basicRom: Uint8Array): number {
  const addr = (basicRom[BLKIN_VECTOR] << 8) | basicRom[BLKIN_VECTOR + 1];
  if (addr < 0xA000 || addr > 0xBFF0) return -1;
  const at = addr - 0xA000;
  return BLKIN_HEAD.every((b, i) => basicRom[at + i] === b) ? addr : -1;
}

/** Two pulses a bit: one cycle of 1200 Hz (0) or 2400 Hz (1). */
const PULSES_PER_BIT = COCO_PULSES_PER_BYTE / 8;

const blockCache = new WeakMap<Uint8Array, CocoCasBlock[]>();
function blocksOf(image: Uint8Array): CocoCasBlock[] {
  let blocks = blockCache.get(image);
  if (!blocks) { blocks = splitCocoCas(image); blockCache.set(image, blocks); }
  return blocks;
}

/**
 * Run BLKIN at once if the tape allows it. The CPU is at the routine's first
 * instruction; on success it is at the caller's return address with the
 * registers and memory as the ROM would leave them. False: nothing changed.
 */
export function cocoFastBlkin(m: CocoMachine): boolean {
  const cassette = m.cassette;
  cassette.advanceTo(m.clock);
  if (!cassette.running) return false;
  const deck = cassette.deck;

  // Where the head is, as a bit offset into the image it is playing.
  let image: Uint8Array | undefined;
  let head = 0;
  const pos = deck.cswPosition();
  if (pos) {
    const run = cocoCasRun(deck.blocks[pos.block]);
    if (run) {
      image = run.image;
      head = run.from * 8 + Math.ceil(pos.pulse / PULSES_PER_BIT);
    }
  }
  if (!image) {
    // Silence or a pause: the next block that plays bytes.
    for (let i = Math.max(0, pos?.block ?? deck.position); i < deck.blocks.length && !image; i++) {
      const run = cocoCasRun(deck.blocks[i]);
      if (run && run.to > run.from) { image = run.image; head = run.from * 8; }
    }
  }
  if (!image) return false;

  const block = blocksOf(image).find((b) => b.syncBit >= head);
  if (!block) return false;
  const after = block.endBit;

  // The reader's work.
  const cpu = m.cpu;
  const mem = m.memory;
  cpu.cc |= CC_I | CC_F;
  if (mem.readByte(CURLIN) === 0xFF) mem.writeByte(TOP_LEFT, mem.readByte(TOP_LEFT) ^ 0x40);
  const len = block.data.length;
  mem.writeByte(BLKTYP, block.type);
  mem.writeByte(BLKLEN, len);
  let sum = (block.type + len) & 0xFF;
  let x = (mem.readByte(CBUFAD) << 8) | mem.readByte(CBUFAD + 1);
  let error = 0;
  for (const b of block.data) {
    mem.writeByte(x, b);
    const back = mem.readByte(x);
    x = (x + 1) & 0xFFFF;
    if (back !== b) { error = 2; break; }
    sum = (sum + b) & 0xFF;
  }
  if (error === 0 && !block.checksumOk) error = 1;
  mem.writeByte(CHECKSUM, sum);
  mem.writeByte(CSRERR, error);
  cpu.x = x;
  cpu.a = error;
  cpu.cc = (cpu.cc & ~(CC_N | CC_Z | CC_V)) | (error === 0 ? CC_Z : 0);
  // RTS.
  cpu.pc = (mem.readByte(cpu.s) << 8) | mem.readByte((cpu.s + 1) & 0xFFFF);
  cpu.s = (cpu.s + 2) & 0xFFFF;

  // The tape, on past the checksum. A memory error stops the ROM mid-block;
  // the head is left at the end of the block all the same.
  for (let i = 0; i < deck.blocks.length; i++) {
    const run = cocoCasRun(deck.blocks[i]);
    if (run?.image === image && after >= run.from * 8 && after <= run.to * 8) {
      deck.seekCsw(i, (after - run.from * 8) * PULSES_PER_BIT);
      return true;
    }
  }
  return true;
}
