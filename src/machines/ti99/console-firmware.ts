/**
 * Corrections to Libre99's console ROM and GROMs, laid over them as they are
 * loaded. Any other firmware, TI's included, is left as it is.
 *
 * In the ROM, the start-up and the cassette routines:
 *
 *   >002A  is what R14 of the GPL interpreter's workspace starts as. Its bit >0008
 *          says the video chip has 16K, and the interpreter then keeps that
 *          setting in register 1 whatever a program writes there. Libre99 tests
 *          the bit but never sets it, so any of TI's own games that writes >62
 *          switched the chip to 4K, which moves everything in video memory.
 *   >0050  and >166C point to the routines that put the GROM address on GPL's
 *          subroutine stack and take it off, and >0060 carries on in GPL at the
 *          address in R6. Libre99 has neither pointer and looks in R1. Machine
 *          code in Extended BASIC has no GPLLNK of the cartridge's to call the
 *          console's GPL with, and the one programmers passed round needs all
 *          three. Disks that start with CALL LINK("LOAD") ended in a syntax error.
 *   >00CE  is where machine code goes back to GPL to say yes, as >006A is to say no.
 *          Libre99 has only the second, and code of its own at the first.
 *          Editor/Assembler ends there when it has found the program to run, and
 *          started the console again in its place. The code that was there picks
 *          the routine for a GPL instruction, and moves to the empty words after.
 *          It has to stay as it is: GPL's status byte takes in the carry and
 *          overflow it leaves, and Video Chess goes wrong if they are not clear.
 *   >0BB0  writes each block twice. Its jump back lands one instruction early and
 *          does over the setting that says which of the two it is, so the first
 *          block goes on the tape for ever.
 *   >0BBC  ends the recording. A bit ends with a change of level, which belongs to
 *          the next bit, and the last one never got its own. Reading it failed
 *          wherever the first copy of the last block was damaged.
 *   >192E  starts to read. It jumps over the search for the start of a tape, straight to the
 *          reading of a block, and always fails.
 *
 * In the GROMs:
 *
 *   >0008  is the list of devices, which was empty: the recorder, `CS1`, is in
 *          `console-tape.ts`.
 *   >0010  finds a device. The DSRLNK that programmers passed round enters TI's
 *          routine two bytes in, at >03DE. It reads the second byte here to know
 *          that, but a program saved after it has run goes straight there.
 *   >0012  is where a subprogram called from BASIC goes when it has finished, by
 *          GPL's CALL. Libre99 just returns from the CALL. It has to drop that
 *          return address and go back to BASIC with the one below, and the GROM
 *          base below that. Without it every CALL in Extended BASIC, even CALL
 *          CLEAR, ends in a syntax error.
 *   >0022  is the greatest-integer routine. Libre99 has none and returns the number
 *          as it was, which makes Extended BASIC's RND always 0.
 *   >0046  has to hold the speech synthesizer's two ports, counted from >8300.
 *          Extended BASIC and Speech Editor look there.
 *   >004C  has to say where the large capitals of the console's title are. Menus
 *          for GROM games on disk copy them from there, and were a mess of dots.
 *   >0147  sets GPL's two stack pointers for the power-up programs, and what they
 *          leave is what a cartridge starts with. The data stack's should come to
 *          >9E. Libre99's comes to >FE, so the first thing a cartridge puts on it
 *          lands in the workspace of the GPL interpreter: Disk Manager 2 lost the
 *          address of the video chip.
 *   >0379  starts the program picked from the menu, and leaves the menu on the
 *          screen. Some games draw their title on a screen they take to be empty:
 *          Protector II had "PRESS 1 FOR TI PYTHON" behind its own.
 *   >125B  is the table of numbers in `console-maths.ts`. Libre99 has its routines
 *          there that find a device and load the characters, so those are moved.
 */

import { crc32 } from '@/utils/crc32.ts';
import { MATHS_ADDRESS, mathsTable } from './console-maths.ts';
import { TAPE, TAPE_ADDRESS, TAPE_ENTRY } from './console-tape.ts';

const LIBRE99_ROM_CRC = 0x085503e9;
const LIBRE99_GROM_CRC = 0x9d41cf0a;

type Patches = ReadonlyArray<readonly [address: number, bytes: readonly number[]]>;

const ROM_PATCHES: Patches = [
  [0x002A, [0x01, 0x08]],              // LI   R14,>0108, not >0100
  [0x0050, [0x16, 0x70]],              // DATA >1670
  [0x005E, [0xC1, 0x80]],              // MOV  R0,R6, not R1
  [0x0060, [
    0xDB, 0x46, 0x04, 0x02,            //      MOVB R6,@>0402(R13)
    0xDB, 0x60, 0x83, 0xED, 0x04, 0x02, //     MOVB @>83ED,@>0402(R13)
  ]],
  [0x00C2, [
    0x10, 0x0A,                        //      JMP  >00D8
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0xF8, 0x20, 0x00, 0xCF, 0x83, 0x7C, // >00CE SOCB @>00CF,@>837C    set the condition bit, >20
    0x04, 0x60, 0x00, 0x70,            //      B    @>0070      the next GPL instruction
    0x09, 0x81,                        // >00D8 SRL  R1,8        as it was at >00C2
    0x02, 0x21, 0xFF, 0x60,            //      AI   R1,>FF60
    0x02, 0x41, 0x00, 0xFC,            //      ANDI R1,>00FC
    0x09, 0x11,                        //      SRL  R1,1
    0x02, 0x21, 0x00, 0x20,            //      AI   R1,>0020    leaves carry and overflow clear
    0xC0, 0x61, 0x0C, 0x7E,            //      MOV  @>0C7E(R1),R1
    0x04, 0x51,                        //      B    *R1
  ]],
  [0x0BB0, [0x16, 0xE7]],              // JNE  >0B80, not >0B7E
  [0x0BBC, [0x04, 0x60, 0x16, 0x3C]],  // B    @>163C, which is free, not @>1A46
  [0x163C, [0x04, 0x88, 0x04, 0x60, 0x1A, 0x46]],  // X    R8, the change of level; B    @>1A46
  [0x166C, [0x16, 0x8C]],              // DATA >168C
  [0x1670, [
    0x05, 0xE0, 0x83, 0x73,            //      INCT @>8373      the subroutine stack
    0xD1, 0x20, 0x83, 0x73,            //      MOVB @>8373,R4
    0x09, 0x84,                        //      SRL  R4,8
    0xD9, 0x2D, 0x00, 0x02, 0x83, 0x00, //     MOVB @>0002(R13),@>8300(R4)
    0xD9, 0x2D, 0x00, 0x02, 0x83, 0x01, //     MOVB @>0002(R13),@>8301(R4)
    0x06, 0x24, 0x83, 0x00,            //      DEC  @>8300(R4)  a GROM answers one too many
    0x04, 0x5B,                        //      RT
    0xD1, 0x20, 0x83, 0x73,            // >168C MOVB @>8373,R4
    0x09, 0x84,                        //      SRL  R4,8
    0x06, 0x60, 0x83, 0x73,            //      DECT @>8373
    0xDB, 0x64, 0x83, 0x00, 0x04, 0x02, //     MOVB @>8300(R4),@>0402(R13)
    0xDB, 0x64, 0x83, 0x01, 0x04, 0x02, //     MOVB @>8301(R4),@>0402(R13)
    0x04, 0x5B,                        //      RT
  ]],
  [0x192E, [0x10, 0x00]],              // JMP  >1930, not >19B4
];

/** Libre99's routines that stand where the numbers go, and how far up they move. */
const MOVED_FROM = 0x1205;
const MOVED_END = 0x128F;
const MOVED_BY = 0x20B;
/** Their branches to one another. A branch holds the low 13 bits of an address. */
const BRANCHES = [0x1217, 0x121D, 0x1221, 0x1225, 0x122D, 0x1249, 0x1258];

/** The greatest integer not above the number in FAC, >834A: an exponent of 100
 *  plus >40, and seven digits in base 100. Uses >8352, >8353 and >8356. */
const INT: readonly number[] = [
  0x8F, 0x4A,                    // 149E INT    DCZ  @>834A               zero stays zero
  0x74, 0xE1,                    // 14A0        BS   RET
  0xBC, 0x52, 0x4A,              // 14A2        ST   @>8352,@>834A        keep the sign
  0x86, 0x53,                    // 14A5        CLR  @>8353               no fraction seen
  0xDA, 0x52, 0x80,              // 14A7        CLOG @>8352,>80
  0x74, 0xAE,                    // 14AA        BS   POS
  0x83, 0x4A,                    // 14AC        DNEG @>834A               a negative number has its first word negated
  0xBC, 0x56, 0x4A,              // 14AE POS    ST   @>8356,@>834A        the exponent, >40 for 1 to 99
  0xCA, 0x56, 0x46,              // 14B1        CHE  @>8356,>46
  0x74, 0xE2,                    // 14B4        BS   SIGN                 all seven digits are before the point
  0xA2, 0x56, 0x0C,              // 14B6        ADD  @>8356,>0C           where the first digit after the point is
  0xCA, 0x56, 0x4C,              // 14B9        CHE  @>8356,>4C
  0x74, 0xC1,                    // 14BC        BS   CUT
  0xBE, 0x56, 0x4B,              // 14BE        ST   @>8356,>4B           all of them are
  0x8E, 0x90, 0x56,              // 14C1 CUT    CZ   *>8356
  0x74, 0xCB,                    // 14C4        BS   NEXT
  0x90, 0x53,                    // 14C6        INC  @>8353
  0x86, 0x90, 0x56,              // 14C8        CLR  *>8356
  0x90, 0x56,                    // 14CB NEXT   INC  @>8356
  0xD6, 0x56, 0x52,              // 14CD        CEQ  @>8356,>52
  0x54, 0xC1,                    // 14D0        BR   CUT
  0x8E, 0x4B,                    // 14D2        CZ   @>834B
  0x54, 0xE2,                    // 14D4        BR   SIGN
  0x87, 0x4A,                    // 14D6        DCLR @>834A               nothing left: 0, or -1
  0xDA, 0x52, 0x80,              // 14D8        CLOG @>8352,>80
  0x74, 0xE1,                    // 14DB        BS   RET
  0xBF, 0x4A, 0xBF, 0xFF,        // 14DD        DST  @>834A,>BFFF
  0x00,                          // 14E1 RET    RTN
  0xDA, 0x52, 0x80,              // 14E2 SIGN   CLOG @>8352,>80
  0x74, 0xE1,                    // 14E5        BS   RET
  0x8E, 0x53,                    // 14E7        CZ   @>8353
  0x75, 0x09,                    // 14E9        BS   NEG
  0xBC, 0x56, 0x4A,              // 14EB        ST   @>8356,@>834A        below a negative fraction: one more
  0xA2, 0x56, 0x0B,              // 14EE        ADD  @>8356,>0B           the last digit before the point
  0x90, 0x90, 0x56,              // 14F1 CARRY  INC  *>8356
  0xD6, 0x90, 0x56, 0x64,        // 14F4        CEQ  *>8356,100
  0x55, 0x09,                    // 14F8        BR   NEG
  0x86, 0x90, 0x56,              // 14FA        CLR  *>8356
  0x92, 0x56,                    // 14FD        DEC  @>8356
  0xD6, 0x56, 0x4A,              // 14FF        CEQ  @>8356,>4A
  0x54, 0xF1,                    // 1502        BR   CARRY
  0x90, 0x4A,                    // 1504        INC  @>834A               99...9 becomes 100...0
  0xBE, 0x4B, 0x01,              // 1506        ST   @>834B,1
  0x83, 0x4A,                    // 1509 NEG    DNEG @>834A
  0x00,                          // 150B        RTN
];

const GROM_PATCHES: Patches = [
  [0x0008, [TAPE_ENTRY >> 8, TAPE_ENTRY & 0xFF]],
  [0x0010, [0x43, 0xDC]],              // BR   >03DC, was >1205
  [0x0012, [0x54, 0x9A]],              // BR   >149A
  [0x0016, [0x54, 0x7A]],              // BR   >147A, was >126F
  [0x0018, [0x54, 0x82]],              // BR   >1482, was >1277
  [0x0022, [0x54, 0x9E]],              // BR   >149E
  [0x0046, [0x0D, 0x00, 0x11, 0x00]],  // >9000 to read, >9400 to write
  [0x004A, [0x54, 0x8E]],              // BR   >148E, was >1283
  [0x004C, [0x04, 0xB4]],              // where the title's capitals are: menus of GROM games on disk copy them
  [0x0147, [0xBF, 0x72, 0xA0, 0x80]],  // DST  @>8372,>A080: the first program takes 2 off
  [0x0379, [0x05, 0x15, 0x10]],        // B    >1510, was CZ @>8352; BS >0382
  [0x1510, [
    0x07, 0x20,                        //      ALL  >20                the menu goes
    0x8E, 0x52, 0x63, 0x82,            //      CZ   @>8352; BS >0382   a program in GROM
    0x05, 0x03, 0x7D,                  //      B    >037D              or in ROM
  ]],
  [0x03D9, [
    0x05, 0x15, 0x19,                  //      B    >1519   what was here is there
    0x88, 0x6D,                        // >03DC FETCH @>836D        as at >1410
    0x05, 0x14, 0x12,                  // >03DE B    >1412
  ]],
  [0x1519, [
    0xA0, 0x53, 0x50,                  //      ADD  @>8353,@>8350
    0xBD, 0x48, 0x4E,                  //      DST  @>8348,@>834E
    0xBC, 0xB0, 0x48, 0x53,            //      ST   V*>8348,@>8353
    0x05, 0x03, 0xE3,                  //      B    >03E3
  ]],
  [TAPE_ADDRESS, TAPE],
  [MATHS_ADDRESS, mathsTable()],
  [0x149A, [0xA6, 0x73, 0x02, 0x13]],  // SUB  2 from the subroutine stack pointer, >8373; RTGR
  [0x149E, INT],
];

function lay(image: Uint8Array, patches: Patches): void {
  for (const [address, bytes] of patches) image.set(bytes, address);
}

export function patchConsoleRom(rom: Uint8Array): Uint8Array {
  if (crc32(rom) !== LIBRE99_ROM_CRC) return rom;
  const patched = rom.slice();
  lay(patched, ROM_PATCHES);
  return patched;
}

export function patchConsoleGrom(grom: Uint8Array): Uint8Array {
  if (crc32(grom) !== LIBRE99_GROM_CRC) return grom;
  const patched = grom.slice();
  patched.set(grom.subarray(MOVED_FROM, MOVED_END), MOVED_FROM + MOVED_BY);
  for (const at of BRANCHES) {
    const branch = (grom[at] << 8 | grom[at + 1]) + MOVED_BY;
    patched.set([branch >> 8, branch & 0xFF], at + MOVED_BY);
  }
  lay(patched, GROM_PATCHES);
  return patched;
}
