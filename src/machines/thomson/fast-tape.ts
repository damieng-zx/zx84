/**
 * Fast tape loading: the ROMs' own readers, done at once.
 *
 * The MO5's monitor reads a whole block at F105 (SWI 20 with A not 0). It waits
 * for the leader and the sync, then stores the count and what follows it from Y
 * on. On the stack above the return address it leaves the sum of the data and
 * checksum, 0 when they are right, and the block's type; 41, 44 and 45 are its
 * workspace.
 *
 * The TO7/70's reads one byte at F15C (K7CO) into the saved B, and BASIC makes
 * blocks of them. 81 is the length of a bit in its delay loop, CD at the right
 * speed: 0 means it has yet to be measured.
 *
 * Both take the bytes from the pulses under the head, so a recording loads as
 * well as a `.k7` does. They stand aside, and the ROM reads the signal itself,
 * when the tape is not moving, when it ends before the block does, or when the
 * code there is not the ROM's we know. Loaders of their own are left to the tape
 * turbo.
 */

import { CC_N, CC_V, CC_Z } from '@/cores/mc6809.ts';
import { readMoBlock, readToByte } from '@/media/tape/thomson-signal.ts';
import type { Mo5Machine } from './mo5-machine.ts';
import type { ThomsonMachine } from './thomson-machine.ts';
import type { To770Machine } from './to770-machine.ts';

/** LDA ,U / LDB #$FF / STD <$44, and the call for the first bit. */
export const MO5_READ_BLOCK = 0xF105;
const MO5_READ_BLOCK_CODE = [0xA6, 0xC4, 0xC6, 0xFF, 0xDD, 0x44, 0x8D];
const MO5_DONE = 0xF167;

/** CLRB / INCB / BNE / DECB / LDA 3,U / BMI. */
export const TO770_READ_BYTE = 0xF15C;
const TO770_READ_BYTE_CODE = [0x5F, 0x5C, 0x26, 0x01, 0x5A, 0xA6, 0x43, 0x2B];
const TO770_DONE = 0xF1A4;
const TO770_BIT_DELAY = 0xCD;

const isCode = (m: ThomsonMachine, at: number, code: readonly number[]): boolean =>
  code.every((byte, i) => m.memory.peekByte(at + i) === byte);

/** Read a block at once, with the CPU at MO5_READ_BLOCK. False: nothing changed. */
export function mo5ReadBlock(m: Mo5Machine): boolean {
  const { cpu, cassette } = m;
  if (!isCode(m, MO5_READ_BLOCK, MO5_READ_BLOCK_CODE)) return false;
  const spot = cassette.spot;
  const block = spot && readMoBlock(cassette.deck.blocks, spot);
  if (!block) return false;
  const page = cpu.dp << 8;
  let sum = 0;
  let y = cpu.y;
  block.bytes.forEach((byte, i) => {
    cpu.write(y, byte);
    y = (y + 1) & 0xFFFF;
    if (i > 0) sum = (sum + byte) & 0xFF;
  });
  cpu.write((cpu.s + 4) & 0xFFFF, block.type);
  cpu.write((cpu.s + 3) & 0xFFFF, sum);
  cpu.write(page | 0x41, 0);
  cpu.write(page | 0x45, block.bytes[block.bytes.length - 1]);
  cpu.y = y;
  cpu.x = 0;
  cpu.a = sum;
  cpu.b = 0;
  cpu.cc = (cpu.cc & ~(CC_N | CC_V)) | CC_Z;
  cpu.pc = MO5_DONE;
  cassette.deck.seekCsw(block.spot.block, block.spot.pulse);
  return true;
}

/** Read a byte at once, with the CPU at TO770_READ_BYTE. False: nothing changed. */
export function to770ReadByte(m: To770Machine): boolean {
  const { cpu, cassette } = m;
  if (!isCode(m, TO770_READ_BYTE, TO770_READ_BYTE_CODE)) return false;
  const spot = cassette.spot;
  const read = spot && readToByte(cassette.deck.blocks, spot);
  if (!read) return false;
  cpu.write((cpu.s + 4) & 0xFFFF, read.byte);
  cpu.write((cpu.dp << 8) | 0x81, TO770_BIT_DELAY);
  cpu.a = read.byte;
  cpu.pc = TO770_DONE;
  cassette.deck.seekCsw(read.spot.block, read.spot.pulse);
  return true;
}
