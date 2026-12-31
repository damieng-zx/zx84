/**
 * The disk controller's ROM: what is fetched, and a driver of our own for it.
 *
 * The ROM on the host is Libre99's, a free rewrite of TI's (see THIRD_PARTY.md).
 * Its file system is complete, but it was written for an emulator whose controller
 * finds any sector it is asked for: it never moves the head, starts the motor or
 * deselects a drive, and it formats by writing over sectors that must already be
 * there. This card is the real one, on which none of that works. So the routines
 * that touch the hardware are replaced here with ones that drive an FD1771: seek
 * and verify, restore when the head is not where it was thought to be, and Write
 * Track to format.
 *
 * Its two calls for copying whole files (subprograms >14 and >15), which the Disk
 * Manager is built on, fell short too: reading did not say how many sectors there
 * had been, and making a file did not give it any. They are replaced as well. So is
 * part of `DSK.VOLUME.FILE`, where it kept only ten characters of the two names.
 * The number of the drive is now read from the request, as the console's copy of the
 * device's name is not there when Editor/Assembler or a program calls by itself.
 * Everything else in the ROM is used as it comes, and so is any other ROM, TI's
 * included.
 *
 * The words below are its machine code, with the source beside them. A program reads
 * and writes the controller through an inverted data bus, so its commands and the
 * bytes of a track are inverted too.
 */

import type { AuxRomRequest } from '@/machines/machine.ts';
import { crc32 } from '@/utils/crc32.ts';

export const TI99_DISK_ROM_SIZE = 0x2000;
const LIBRE99_CRC = 0x52fc4364;
const ROM_START = 0x4000;

/** Reads and writes a sector: RDSEC >41BC and WRSEC >41F4, each called with BL.
 *  Uses R0 to R5, R7 and R11; returns with EQ set if it worked.
 *    ABS >834A sector   DRIVE >834C (byte)   DMA >834E buffer in video memory
 *    VSETW >40F0 and VSETR >40F4 are the ROM's own: set the video address in R0 */
const SECTOR_DRIVER: readonly number[] = [
  0xC1CB,                  // 41BC RDSEC  MOV  R11,R7
  0x06A0, 0x422A,          // 41BE        BL   @SETUP
  0x1631,                  // 41C2        JNE  RWEXIT
  0xC020, 0x834E,          // 41C4        MOV  @DMA,R0
  0x06A0, 0x40F0,          // 41C8        BL   @VSETW
  0x0201, 0x7700,          // 41CC        LI   R1,>7700  Read Sector (88)
  0xD801, 0x5FF8,          // 41D0        MOVB R1,@FDCMD
  0x0202, 0x0100,          // 41D4        LI   R2,256
  0xD060, 0x5FF6,          // 41D8 RDLP   MOVB @FDDAT,R1  held until the byte is ready
  0x0541,                  // 41DC        INV  R1
  0xD801, 0x8C00,          // 41DE        MOVB R1,@VDPWD
  0x0602,                  // 41E2        DEC  R2
  0x16F9,                  // 41E4        JNE  RDLP
  0x0203, 0x9C00,          // 41E6        LI   R3,>9C00  not ready, not found, CRC, lost data
  0x101B,                  // 41EA        JMP  RWDONE
  0xC020, 0x8356,          // 41EC LAST   MOV  @AFTER,R0  for DRIVE_NUMBER below: the end of the device's name
  0x0600,                  // 41F0        DEC  R0
  0x1080,                  // 41F2        JMP  VSETR
  0xC1CB,                  // 41F4 WRSEC  MOV  R11,R7
  0x06A0, 0x422A,          // 41F6        BL   @SETUP
  0x1615,                  // 41FA        JNE  RWEXIT
  0xC020, 0x834E,          // 41FC        MOV  @DMA,R0
  0x06A0, 0x40F4,          // 4200        BL   @VSETR
  0x0201, 0x5700,          // 4204        LI   R1,>5700  Write Sector (A8)
  0xD801, 0x5FF8,          // 4208        MOVB R1,@FDCMD
  0x0202, 0x0100,          // 420C        LI   R2,256
  0xD060, 0x8800,          // 4210 WRLP   MOVB @VDPRD,R1
  0x0541,                  // 4214        INV  R1
  0xD801, 0x5FFE,          // 4216        MOVB R1,@FDDWR  held until the controller wants it
  0x0602,                  // 421A        DEC  R2
  0x16F9,                  // 421C        JNE  WRLP
  0x0203, 0xFC00,          // 421E        LI   R3,>FC00  and protected, and write fault
  0x06A0, 0x5FA8,          // 4222 RWDONE BL   @FDWAIT
  0x1E02,                  // 4226 RWEXIT SBZ  2  no more wait states
  0x0457,                  // 4228        B    *R7
  // Drive, side, track and sector for @ABS. EQ when the head is over the track.
  0xC14B,                  // 422A SETUP  MOV  R11,R5
  0x04C2,                  // 422C        CLR  R2
  0xC0E0, 0x834A,          // 422E        MOV  @ABS,R3
  0x0200, 0x0009,          // 4232        LI   R0,9
  0x3C80,                  // 4236        DIV  R0,R2
  0x04C4,                  // 4238        CLR  R4
  0x0282, 0x0028,          // 423A        CI   R2,40
  0x1A06,                  // 423E        JL   SIDE0
  0x0200, 0x004F,          // 4240        LI   R0,79  the second side runs from track 39 back to 0
  0x6002,                  // 4244        S    R2,R0
  0xC080,                  // 4246        MOV  R0,R2
  0x0204, 0x0800,          // 4248        LI   R4,>0800
  0x06A0, 0x5F7E,          // 424C SIDE0  BL   @SELECT
  0x06C3,                  // 4250        SWPB R3
  0x0543,                  // 4252        INV  R3
  0xD803, 0x5FFC,          // 4254        MOVB R3,@FDSEC
  0x06C2,                  // 4258        SWPB R2
  0x0542,                  // 425A        INV  R2
  0x0204, 0x0002,          // 425C        LI   R4,2
  0xD802, 0x5FFE,          // 4260 SEEK   MOVB R2,@FDDWR
  0x0201, 0xE100,          // 4264        LI   R1,>E100  Seek and verify (1E)
  0x06A0, 0x5FA0,          // 4268        BL   @TYPE1
  0x1308,                  // 426C        JEQ  SEEKOK
  0x0201, 0xF500,          // 426E        LI   R1,>F500  the head is not where the last drive's was: Restore (0A)
  0x06A0, 0x5FA0,          // 4272        BL   @TYPE1
  0x0604,                  // 4276        DEC  R4
  0x16F3,                  // 4278        JNE  SEEK
  0x0701,                  // 427A        SETO R1
  0xC041,                  // 427C        MOV  R1,R1
  0x1D02,                  // 427E SEEKOK SBO  2  wait states from here
  0x0455,                  // 4280        B    *R5
];

/** The drive of `DSK1`, from the last character of the name, and 0 for `DSK`. The ROM
 *  took it from >834D, where only the console's own search for a device puts it.
 *    LENGTH >8354 of the device's name, then PAB   AFTER >8356 where the rest starts */
const DRIVE_NUMBER: readonly number[] = [
  0xD160, 0x8355,          // 4318        MOVB @LENGTH+1,R5
  0x0985,                  // 431C        SRL  R5,8
  0x06A0, 0x41EC,          // 431E        BL   @LAST
  0x0285, 0x0003,          // 4322        CI   R5,3
  0x1305,                  // 4326        JEQ  NODIG  R4 is 0
  0xD120, 0x8800,          // 4328        MOVB @VDPRD,R4
  0x0984,                  // 432C        SRL  R4,8
  0x0224, 0xFFD0,          // 432E        AI   R4,->30
  0xC804, 0x8352,          // 4332 NODIG  MOV  R4,@T1
  0x6005,                  // 4336        S    R5,R0
  0x0220, 0xFFF7,          // 4338        AI   R0,-9
  0xC800, 0x8354,          // 433C        MOV  R0,@PAB
  0x1000,                  // 4340        NOP
];

/** For `DSK.VOLUME.FILE`: find the drive with the volume, then go back to where the
 *  ROM splits a name, this time with `DSK.VOLUME` as the device. The ROM's own loop
 *  counted drives in R5, which the driver above uses.
 *    T0 >8350 length of the volume's name   T1 >8352 drive   PAB >8354   FNAME >8360 */
const FIND_VOLUME: readonly number[] = [
  0x05A0, 0x8352,          // 4446 VRDRV  INC  @T1  T1 starts at 0
  0xC020, 0x8352,          // 444A        MOV  @T1,R0
  0x06C0,                  // 444E        SWPB R0
  0xD800, 0x834C,          // 4450        MOVB R0,@DRIVE
  0x06A0, 0x4118,          // 4454        BL   @LD0  its first sector, to >3E00; leaves R6
  0x1616,                  // 4458        JNE  VRNXT
  0x04C6,                  // 445A        CLR  R6
  0x0200, 0x3E00,          // 445C VRCMP  LI   R0,>3E00
  0xA006,                  // 4460        A    R6,R0
  0x06A0, 0x40F4,          // 4462        BL   @VSETR
  0xD0A0, 0x8800,          // 4466        MOVB @VDPRD,R2
  0x0203, 0x2000,          // 446A        LI   R3,>2000  spaces after the name
  0x8806, 0x8350,          // 446E        C    R6,@T0
  0x1402,                  // 4472        JHE  VRPAD
  0xD0E6, 0x8360,          // 4474        MOVB @FNAME(R6),R3
  0x9083,                  // 4478 VRPAD  CB   R3,R2
  0x1605,                  // 447A        JNE  VRNXT
  0x0586,                  // 447C        INC  R6
  0x0286, 0x000A,          // 447E        CI   R6,10
  0x1AEC,                  // 4482        JL   VRCMP
  0x1009,                  // 4484        JMP  VRHIT
  0xC020, 0x8352,          // 4486 VRNXT  MOV  @T1,R0
  0x0280, 0x0003,          // 448A        CI   R0,3
  0x1ADB,                  // 448E        JL   VRDRV
  0x0200, 0x0007,          // 4490        LI   R0,7  no such disk
  0x0460, 0x43EA,          // 4494        B    @ERREX
  0xC020, 0x8354,          // 4498 VRHIT  MOV  @PAB,R0
  0x0220, 0x0009,          // 449C        AI   R0,9
  0x06A0, 0x40F4,          // 44A0        BL   @VSETR
  0xD1A0, 0x8800,          // 44A4        MOVB @VDPRD,R6  the length of it all
  0x0986,                  // 44A8        SRL  R6,8
  0xC160, 0x8350,          // 44AA        MOV  @T0,R5
  0x0225, 0x0004,          // 44AE        AI   R5,4
  0x8146,                  // 44B2        C    R6,R5
  0x1401,                  // 44B4        JHE  VRSPLT
  0xC185,                  // 44B6        MOV  R5,R6  no file, nor a full stop before it
  0x0460, 0x4360,          // 44B8 VRSPLT B    @DEVLEN
];

/** Subprograms >14 and >15, which move whole sectors of a file, and >11, which
 *  formats a disk, with what they and the driver above share.
 *    T3 >834D sectors to move, or tracks a side   T0 >8350   T1 >8352 the file's descriptor
 *    SIDES >8351   RETH >83DA, R1SV >83DE saved registers
 *  The ROM's own that they call:
 *    LD0, WR0 >4118, >414E  the disk's first sector to and from the buffer at >3E00
 *    WRA >4138  that buffer to the sector T1     RDW >416E  a word of video memory at R0, in R2
 *    PUTNM >419E  the file's name to the buffer  VVCOPY >44C4  R4 bytes of video memory, R2 to R3
 *    CHAIN >44E4  where sector R2 of a file is   FNDFDR >4894  find a file
 *    ALTEST, BITSET >50C8, >5022  is sector R3 free; take it   ZBUFA >50F2  clear the buffer
 *    FDIINS >53DE  a file into the directory     FREECH >531C  free a file's sectors
 *    VNAME >5BAE  fetch a file's name            SUBST >5BD6  end with the error R1 */
const SUBPROGRAMS: readonly number[] = [
  // Subprogram >14: read @T3 sectors of a file, or for none, its details.
  0xC80B, 0x83DA,          // 5CA2 FILEIN MOV  R11,@RETH
  0x06A0, 0x5D38,          // 5CA6        BL   @LOOKUP
  0x16F5,                  // 5CAA        JNE  SUB7
  0xD0A0, 0x834D,          // 5CAC        MOVB @T3,R2
  0x1615,                  // 5CB0        JNE  FIREAD
  0xC1E0, 0x835E,          // 5CB2        MOV  @BLOCK,R7
  0x0200, 0x3E0C,          // 5CB6        LI   R0,>3E0C
  0x06A0, 0x40F4,          // 5CBA        BL   @VSETR
  0x0201, 0x8800,          // 5CBE        LI   R1,VDPRD
  0x8DF7,                  // 5CC2        C    *R7+,*R7+
  0xDDD1,                  // 5CC4        MOVB *R1,*R7+  flags
  0xDDD1,                  // 5CC6        MOVB *R1,*R7+  records a sector
  0xD9D1, 0xFFFC,          // 5CC8        MOVB *R1,@-4(R7)  sectors
  0xD9D1, 0xFFFD,          // 5CCC        MOVB *R1,@-3(R7)
  0xDDD1,                  // 5CD0        MOVB *R1,*R7+  where the last one ends
  0xDDD1,                  // 5CD2        MOVB *R1,*R7+  record length
  0xD9D1, 0x0001,          // 5CD4        MOVB *R1,@1(R7)  records, low byte first on the disk
  0xD5D1,                  // 5CD8        MOVB *R1,*R7
  0x10E0,                  // 5CDA        JMP  SUBOK
  0x0200, 0x41BC,          // 5CDC FIREAD LI   R0,RDSEC
  // Move sectors with the driver R0. @T3 comes back as how many there were.
  0xC800, 0x8368,          // 5CE0 XFER   MOV  R0,@DRIVER
  0x0982,                  // 5CE4        SRL  R2,8
  0xC802, 0x8362,          // 5CE6        MOV  R2,@LEFT
  0x7820, 0x834D, 0x834D,  // 5CEA        SB   @T3,@T3
  0xC1E0, 0x835E,          // 5CF0        MOV  @BLOCK,R7
  0xC837, 0x8364,          // 5CF4        MOV  *R7+,@BUFFER
  0xC817, 0x8366,          // 5CF8        MOV  *R7,@SECTOR
  0xC0A0, 0x8366,          // 5CFC XFLOOP MOV  @SECTOR,R2
  0x06A0, 0x44E4,          // 5D00        BL   @CHAIN
  0x1613,                  // 5D04        JNE  XFEND
  0xC820, 0x8364, 0x834E,  // 5D06        MOV  @BUFFER,@DMA
  0xC020, 0x8368,          // 5D0C        MOV  @DRIVER,R0
  0x0690,                  // 5D10        BL   *R0
  0x16BE,                  // 5D12        JNE  SUB6
  0x0200, 0x0100,          // 5D14        LI   R0,>0100
  0xA800, 0x8364,          // 5D18        A    R0,@BUFFER
  0x05A0, 0x8366,          // 5D1C        INC  @SECTOR
  0xB800, 0x834D,          // 5D20        AB   R0,@T3
  0x0620, 0x8362,          // 5D24        DEC  @LEFT
  0x16E9,                  // 5D28        JNE  XFLOOP
  0x10B8,                  // 5D2A        JMP  SUBOK
  // Past the end of the file: a read stops short, a write fails.
  0xC020, 0x8368,          // 5D2C XFEND  MOV  @DRIVER,R0
  0x0280, 0x41F4,          // 5D30        CI   R0,WRSEC
  0x13B0,                  // 5D34        JEQ  SUB7
  0x10B2,                  // 5D36        JMP  SUBOK
  // The block at >8300 + @T0, and the file named at @DMA. EQ if there is one; if not, R0 is -1, or 1 for a disk error.
  0xC801, 0x83DE,          // 5D38 LOOKUP MOV  R1,@R1SV
  0xC80B, 0x835C,          // 5D3C        MOV  R11,@LIMIT
  0xD1E0, 0x8350,          // 5D40        MOVB @T0,R7
  0x0987,                  // 5D44        SRL  R7,8
  0x0227, 0x8300,          // 5D46        AI   R7,>8300
  0xC807, 0x835E,          // 5D4A        MOV  R7,@BLOCK
  0xC0A0, 0x834E,          // 5D4E        MOV  @DMA,R2
  0x06A0, 0x5BAE,          // 5D52        BL   @VNAME
  0x06A0, 0x4894,          // 5D56        BL   @FNDFDR
  0xC2E0, 0x835C,          // 5D5A        MOV  @LIMIT,R11
  0xC000,                  // 5D5E        MOV  R0,R0
  0x045B,                  // 5D60        B    *R11
  // Subprogram >15: write @T3 sectors of a file, or for none, make it with the sectors it is to have.
  0xC80B, 0x83DA,          // 5D62 FILEOU MOV  R11,@RETH
  0x06A0, 0x5D38,          // 5D66        BL   @LOOKUP
  0x1308,                  // 5D6A        JEQ  FOHIT
  0x0580,                  // 5D6C        INC  R0
  0x1690,                  // 5D6E        JNE  SUB6
  0xD0A0, 0x834D,          // 5D70        MOVB @T3,R2
  0x1690,                  // 5D74        JNE  SUB7
  0x0720, 0x8358,          // 5D76        SETO @NEW
  0x100B,                  // 5D7A        JMP  FOMAKE
  0xD0A0, 0x834D,          // 5D7C FOHIT  MOVB @T3,R2
  0x1304,                  // 5D80        JEQ  FOOLD
  0x0200, 0x41F4,          // 5D82        LI   R0,WRSEC
  0x0460, 0x5CE0,          // 5D86        B    @XFER
  0x04E0, 0x8358,          // 5D8A FOOLD  CLR  @NEW
  0x06A0, 0x531C,          // 5D8E        BL   @FREECH  replace it
  0x04E0, 0x836A,          // 5D92 FOMAKE CLR  @CODE
  0xC1E0, 0x835E,          // 5D96        MOV  @BLOCK,R7
  0xC827, 0x0002, 0x835A,  // 5D9A        MOV  @2(R7),@N
  0x06A0, 0x4118,          // 5DA0 FOSCAN BL   @LD0
  0x166A,                  // 5DA4        JNE  FOE6
  0x0200, 0x3E0A,          // 5DA6        LI   R0,>3E0A
  0x06A0, 0x416E,          // 5DAA        BL   @RDW
  0xC802, 0x835C,          // 5DAE        MOV  R2,@LIMIT  the disk's sectors
  0x04C3,                  // 5DB2        CLR  R3
  0xC020, 0x8358,          // 5DB4        MOV  @NEW,R0
  0x1304,                  // 5DB8        JEQ  FOOWN
  0x06A0, 0x5FC4,          // 5DBA        BL   @TAKE
  0xC803, 0x8352,          // 5DBE        MOV  R3,@T1  its descriptor
  0x0203, 0x0021,          // 5DC2 FOOWN  LI   R3,>0021  its sectors go from >22
  0x04C6,                  // 5DC6        CLR  R6
  0x0720, 0x834E,          // 5DC8        SETO @DMA  the last one taken
  0x0207, 0x3F19,          // 5DCC        LI   R7,>3F19  clusters, built in the ROM's second buffer
  0x8806, 0x835A,          // 5DD0 FOLOOP C    R6,@N
  0x1320,                  // 5DD4        JEQ  FOBUILT
  0x0583,                  // 5DD6        INC  R3
  0x06A0, 0x5FC4,          // 5DD8        BL   @TAKE
  0x05A0, 0x834E,          // 5DDC        INC  @DMA
  0x8803, 0x834E,          // 5DE0        C    R3,@DMA
  0x1305,                  // 5DE4        JEQ  FOSAME
  0xC803, 0x834E,          // 5DE6        MOV  R3,@DMA
  0xC043,                  // 5DEA        MOV  R3,R1  a new cluster starts here
  0x0227, 0x0003,          // 5DEC        AI   R7,3
  0xC007,                  // 5DF0 FOSAME MOV  R7,R0
  0x06A0, 0x40F0,          // 5DF2        BL   @VSETW
  0x0205, 0x8C00,          // 5DF6        LI   R5,VDPWD
  0xC081,                  // 5DFA        MOV  R1,R2
  0x06C2,                  // 5DFC        SWPB R2
  0xD542,                  // 5DFE        MOVB R2,*R5
  0xC086,                  // 5E00        MOV  R6,R2
  0x0A42,                  // 5E02        SLA  R2,4
  0xC101,                  // 5E04        MOV  R1,R4
  0x0984,                  // 5E06        SRL  R4,8
  0xE084,                  // 5E08        SOC  R4,R2
  0x06C2,                  // 5E0A        SWPB R2
  0xD542,                  // 5E0C        MOVB R2,*R5
  0x06C2,                  // 5E0E        SWPB R2
  0xD542,                  // 5E10        MOVB R2,*R5
  0x0586,                  // 5E12        INC  R6
  0x10DD,                  // 5E14        JMP  FOLOOP
  0xC187,                  // 5E16 FOBUILTMOV  R7,R6
  0x06A0, 0x414E,          // 5E18        BL   @WR0
  0x162E,                  // 5E1C        JNE  FOE6
  0x06A0, 0x50F2,          // 5E1E        BL   @ZBUFA
  0x06A0, 0x419E,          // 5E22        BL   @PUTNM
  0xC1E0, 0x835E,          // 5E26        MOV  @BLOCK,R7
  0x0200, 0x3E0C,          // 5E2A        LI   R0,>3E0C
  0x06A0, 0x40F0,          // 5E2E        BL   @VSETW
  0x0201, 0x8C00,          // 5E32        LI   R1,VDPWD
  0x8DF7,                  // 5E36        C    *R7+,*R7+
  0xD477,                  // 5E38        MOVB *R7+,*R1
  0xD477,                  // 5E3A        MOVB *R7+,*R1
  0xD460, 0x835A,          // 5E3C        MOVB @N,*R1
  0xD460, 0x835B,          // 5E40        MOVB @N+1,*R1
  0xD477,                  // 5E44        MOVB *R7+,*R1
  0xD477,                  // 5E46        MOVB *R7+,*R1
  0xD467, 0x0001,          // 5E48        MOVB @1(R7),*R1
  0xD457,                  // 5E4C        MOVB *R7,*R1
  0x0226, 0xC0E7,          // 5E4E        AI   R6,->3F19
  0x1307,                  // 5E52        JEQ  FONONE
  0x0202, 0x3F1C,          // 5E54        LI   R2,>3F1C
  0x0203, 0x3E1C,          // 5E58        LI   R3,>3E1C
  0xC106,                  // 5E5C        MOV  R6,R4
  0x06A0, 0x44C4,          // 5E5E        BL   @VVCOPY
  0x06A0, 0x4138,          // 5E62 FONONE BL   @WRA
  0x1609,                  // 5E66        JNE  FOE6
  0xC020, 0x8358,          // 5E68        MOV  @NEW,R0
  0x1302,                  // 5E6C        JEQ  FOOK
  0x06A0, 0x53DE,          // 5E6E        BL   @FDIINS
  0xC060, 0x836A,          // 5E72 FOOK   MOV  @CODE,R1
  0x0460, 0x5BD6,          // 5E76        B    @SUBST
  0x0460, 0x5BCC,          // 5E7A FOE6   B    @SUBE6
  // No room. A new file is not made; one being replaced is left empty.
  0x0201, 0x0400,          // 5E7E FULL   LI   R1,>0400
  0xC801, 0x836A,          // 5E82        MOV  R1,@CODE
  0x04E0, 0x835A,          // 5E86        CLR  @N
  0xC020, 0x8358,          // 5E8A        MOV  @NEW,R0
  0x1388,                  // 5E8E        JEQ  FOSCAN
  0x10F0,                  // 5E90        JMP  FOOK
  // Subprogram >11: drive @DRIVE, tracks a side @TRKS, sides @SIDES.
  0xC80B, 0x83DA,          // 5E92 SFMT   MOV  R11,@RETH
  0xC801, 0x83DE,          // 5E96        MOV  R1,@R1SV
  0xD220, 0x834D,          // 5E9A        MOVB @TRKS,R8
  0x0988,                  // 5E9E        SRL  R8,8
  0x1602,                  // 5EA0        JNE  FT1
  0x0208, 0x0028,          // 5EA2        LI   R8,40
  0xD260, 0x8351,          // 5EA6 FT1    MOVB @SIDES,R9
  0x0989,                  // 5EAA        SRL  R9,8
  0x1601,                  // 5EAC        JNE  FT2
  0x0589,                  // 5EAE        INC  R9
  0xC088,                  // 5EB0 FT2    MOV  R8,R2  the sectors made, for the caller
  0x3889,                  // 5EB2        MPY  R9,R2
  0x38E0, 0x5FB8,          // 5EB4        MPY  @NINE,R3
  0xC804, 0x834A,          // 5EB8        MOV  R4,@ABS
  0x04C4,                  // 5EBC        CLR  R4
  0x06A0, 0x5F7E,          // 5EBE FSIDE  BL   @SELECT
  0xC144,                  // 5EC2        MOV  R4,R5
  0x0935,                  // 5EC4        SRL  R5,3
  0x0545,                  // 5EC6        INV  R5
  0x0201, 0xF500,          // 5EC8        LI   R1,>F500  Restore (0A)
  0x06A0, 0x5FA0,          // 5ECC        BL   @TYPE1
  0x1647,                  // 5ED0        JNE  FERR
  0x04C6,                  // 5ED2        CLR  R6
  0x06A0, 0x5F7E,          // 5ED4 FTRACK BL   @SELECT  keeps the motor on
  0xC286,                  // 5ED8        MOV  R6,R10
  0x06CA,                  // 5EDA        SWPB R10
  0x054A,                  // 5EDC        INV  R10
  0xD80A, 0x5FFE,          // 5EDE        MOVB R10,@FDDWR
  0x0201, 0xE500,          // 5EE2        LI   R1,>E500  Seek (1A)
  0x06A0, 0x5FA0,          // 5EE6        BL   @TYPE1
  0x163A,                  // 5EEA        JNE  FERR
  0x0201, 0x0B00,          // 5EEC        LI   R1,>0B00  Write Track (F4)
  0xD801, 0x5FF8,          // 5EF0        MOVB R1,@FDCMD
  0x1D02,                  // 5EF4        SBO  2
  0x06A0, 0x5F6A,          // 5EF6        BL   @FILL
  0xFF10, 0x0000,          // 5EFA        DATA >FF10,0  16x00
  0x04C7,                  // 5EFE        CLR  R7
  0x06A0, 0x5F6A,          // 5F00 FSECT  BL   @FILL
  0xFF06, 0x0101, 0x0000,  // 5F04        DATA >FF06,>0101,0  6x00, ID mark FE
  0xD80A, 0x5FFE,          // 5F0A        MOVB R10,@FDDWR  track
  0xD805, 0x5FFE,          // 5F0E        MOVB R5,@FDDWR  side
  0xD827, 0x5FBA, 0x5FFE,  // 5F12        MOVB @ORDER(R7),@FDDWR  sector
  0x06A0, 0x5F6A,          // 5F18        BL   @FILL
  // 5F1C        DATA >FE01,>0801,>000B,>FF06,>0401,>1A00,>0801,>002D,0
  0xFE01, 0x0801, 0x000B, 0xFF06, 0x0401, 0x1A00, 0x0801, 0x002D, 0x0000,
  0x0587,                  // 5F2E        INC  R7
  0x0287, 0x0009,          // 5F30        CI   R7,9
  0x1AE5,                  // 5F34        JL   FSECT
  0x06A0, 0x5F6A,          // 5F36        BL   @FILL
  0x00E7, 0x0000,          // 5F3A        DATA >00E7,0  231xFF
  0x0203, 0xFC00,          // 5F3E        LI   R3,>FC00
  0x06A0, 0x5FA8,          // 5F42        BL   @FDWAIT
  0x160C,                  // 5F46        JNE  FERR
  0x0586,                  // 5F48        INC  R6
  0x8206,                  // 5F4A        C    R6,R8
  0x1AC3,                  // 5F4C        JL   FTRACK
  0x0204, 0x0800,          // 5F4E        LI   R4,>0800
  0x0609,                  // 5F52        DEC  R9
  0x16B4,                  // 5F54        JNE  FSIDE
  0xD820, 0x5FB9, 0x834D,  // 5F56        MOVB @NINE+1,@TRKS  the sectors on a track
  0x04C1,                  // 5F5C        CLR  R1
  0x1002,                  // 5F5E        JMP  FEXIT
  0x0201, 0x0600,          // 5F60 FERR   LI   R1,>0600
  0x1E02,                  // 5F64 FEXIT  SBZ  2
  0x0460, 0x5BD6,          // 5F66        B    @SUBST
  // Write the list after the call to the disk: each word is a byte, inverted, and how many (0 for 256).
  0xC0BB,                  // 5F6A FILL   MOV  *R11+,R2
  0x1318,                  // 5F6C        JEQ  RETURN
  0xD002,                  // 5F6E        MOVB R2,R0
  0x0A82,                  // 5F70        SLA  R2,8
  0xD800, 0x5FFE,          // 5F72 FILL1  MOVB R0,@FDDWR
  0x0222, 0xFF00,          // 5F76        AI   R2,->0100
  0x16FB,                  // 5F7A        JNE  FILL1
  0x10F6,                  // 5F7C        JMP  FILL
  // Motor on, wait states off, head down, drive @DRIVE and side R4 (>0800 for the second).
  0x1E01,                  // 5F7E SELECT SBZ  1
  0x1D01,                  // 5F80        SBO  1
  0x1E02,                  // 5F82        SBZ  2  the CPU must not wait at the data register to give a seek its track
  0x1D03,                  // 5F84        SBO  3
  0xD020, 0x834C,          // 5F86        MOVB @DRIVE,R0
  0x0980,                  // 5F8A        SRL  R0,8
  0x0201, 0x0080,          // 5F8C        LI   R1,>0080
  0x0A01,                  // 5F90        SLA  R1,0
  0xE044,                  // 5F92        SOC  R4,R1
  0x022C, 0x0008,          // 5F94        AI   R12,8
  0x3101,                  // 5F98        LDCR R1,4
  0x022C, 0xFFF8,          // 5F9A        AI   R12,-8
  0x045B,                  // 5F9E RETURN B    *R11
  // Start the head command in R1, inverted.
  0xD801, 0x5FF8,          // 5FA0 TYPE1  MOVB R1,@FDCMD
  0x0203, 0x9800,          // 5FA4        LI   R3,>9800  not ready, seek error, CRC
  // Wait for the command to end. EQ when none of the status bits in R3 is set.
  0x0200, 0x0100,          // 5FA8 FDWAIT LI   R0,>0100
  0xD060, 0x5FF0,          // 5FAC FDW1   MOVB @FDSTA,R1
  0x2440,                  // 5FB0        CZC  R0,R1
  0x13FC,                  // 5FB2        JEQ  FDW1
  0x2043,                  // 5FB4        COC  R3,R1
  0x045B,                  // 5FB6        B    *R11
  0x0009,                  // 5FB8 NINE   DATA 9
  // 5FBA ORDER  DATA >FFF8,>FAFC,>FEF7,>F9FB,>FDFF
  0xFFF8, 0xFAFC, 0xFEF7, 0xF9FB, 0xFDFF,
  // Take the first free sector from R3 on, going round once to 2, in the bitmap in the ROM's first buffer.
  0xC24B,                  // 5FC4 TAKE   MOV  R11,R9
  0x8803, 0x835C,          // 5FC6 TAKE1  C    R3,@LIMIT
  0x1A0A,                  // 5FCA        JL   TAKE2
  0x0203, 0x0022,          // 5FCC        LI   R3,>0022
  0x8803, 0x835C,          // 5FD0        C    R3,@LIMIT
  0x1602,                  // 5FD4        JNE  TAKE3
  0x0460, 0x5E7E,          // 5FD6        B    @FULL
  0xC803, 0x835C,          // 5FDA TAKE3  MOV  R3,@LIMIT
  0x0943,                  // 5FDE        SRL  R3,4  2
  0x06A0, 0x50C8,          // 5FE0 TAKE2  BL   @ALTEST
  0x1302,                  // 5FE4        JEQ  TAKEN
  0x0583,                  // 5FE6        INC  R3
  0x10EE,                  // 5FE8        JMP  TAKE1
  0x06A0, 0x5022,          // 5FEA TAKEN  BL   @BITSET
  0x0459,                  // 5FEE        B    *R9
];

/** The ROM to run: Libre99's with the driver above, any other as it is. */
export function patchDiskRom(image: Uint8Array): Uint8Array {
  const rom = image.slice(0, TI99_DISK_ROM_SIZE);
  if (crc32(rom) !== LIBRE99_CRC) return rom;
  const lay = (address: number, words: readonly number[]): void => {
    words.forEach((word, i) => {
      rom[address - ROM_START + 2 * i] = word >> 8;
      rom[address - ROM_START + 2 * i + 1] = word & 0xFF;
    });
  };
  // Where the ROM's list says subprograms >11 and >15 are.
  lay(0x4044, [0x5E92]);
  lay(0x405C, [0x5D62]);
  lay(0x41BC, SECTOR_DRIVER);
  lay(0x4318, DRIVE_NUMBER);
  lay(0x4446, FIND_VOLUME);
  lay(0x5CA2, SUBPROGRAMS);
  return rom;
}

export function ti99DiskRom(apply: (data: Uint8Array) => void): AuxRomRequest {
  return {
    expectedBytes: TI99_DISK_ROM_SIZE,
    cacheKey: 'ti99-disk-rom', source: 'ti99/libre99-disk-dsr.bin',
    fetchingMsg: 'Fetching the disk controller’s ROM…',
    loadedMsg: (n) => `Disk controller ROM loaded (${n} bytes)`,
    failMsg: 'Failed to load the disk controller’s ROM', failId: 'ti99disk',
    apply, awaitLoad: true, optional: true,
  };
}
