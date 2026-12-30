/**
 * The console's cassette recorder as a device, `CS1`, in GPL. Libre99 has the
 * routines that put blocks on a tape and read them back but nothing that uses
 * them, so BASIC cannot find the recorder at all.
 *
 * It is called as every device is, with the address of the request (the PAB) in
 * video RAM to be worked out from >8356, just after the device's name, and >8354,
 * the name's length. The request is
 *
 *   0    what to do: 0 open, 1 close, 2 read, 3 write, 5 load, 6 save
 *   1    how the file is opened; the top three bits answer with the error
 *   2-3  where the data is in video RAM
 *   4    the length of a record: a tape has 64, 128 or 192
 *   5    how much of a record was read
 *   6-7  the length of a program
 *   8    what BASIC adds to a character to get the one on the screen
 *
 * The recorder has no control but its motor, so the user is told what to press.
 * The motor stops while the computer waits for ENTER, except to let the user
 * rewind. CLEAR gives up.
 *
 * In the listing, V is video RAM and G is GROM. The names in the scratch pad:
 *
 *   PAB   >8358  the request         KMODE >8361  how the keyboard was read
 *   OFS   >835A  its byte 8          FL    >8362  how a file is opened, or how it went
 *   OP    >835B  its byte 0          MOTL  >834A  the motor's list, for GPL's IO
 *   COL   >835C  across the screen   MV    >834E  the motor: 1 on, 0 off
 *   TP    >835E  the text            LEN   >8350  the data's list, for GPL's IO:
 *   CH    >8360  a character         ADR   >8352  its length and where it is
 */

export const TAPE_ADDRESS = 0x0AE0;
/** The device's entry for the list the console's GROM header points to. */
export const TAPE_ENTRY = 0x0E70;

export const TAPE: readonly number[] = [
  0xBD, 0x58, 0x56,              // 0AE0 CS1    DST  @PAB,@>8356          just after the name
  0xA5, 0x58, 0x54,              // 0AE3        DSUB @PAB,@>8354          its length
  0xA7, 0x58, 0x00, 0x0A,        // 0AE6        DSUB @PAB,10
  0xBF, 0x4A, 0x00, 0x16,        // 0AEA        DST  @MOTL,>0016          CRU bit 22, the motor
  0xBF, 0x4C, 0x01, 0x4E,        // 0AEE        DST  @MOTL+2,>014E        one bit, from MV
  0xBC, 0x61, 0x74,              // 0AF2        ST   @KMODE,@>8374
  0x86, 0x74,                    // 0AF5        CLR  @>8374               the keyboard as last used, not half of it
  0xBC, 0x5A, 0xE0, 0x08, 0x58,  // 0AF7        ST   @OFS,V@8(@PAB)       BASIC's characters are >60 further on
  0xB2, 0xE0, 0x01, 0x58, 0x1F,  // 0AFC        AND  V@1(@PAB),>1F        no error so far
  0xBD, 0x52, 0xE0, 0x02, 0x58,  // 0B01        DST  @ADR,V@2(@PAB)
  0xBC, 0x5B, 0xE0, 0x00, 0x58,  // 0B06        ST   @OP,V@0(@PAB)
  0xCA, 0x5B, 0x0A,              // 0B0B        CHE  @OP,10
  0x6B, 0x3A,                    // 0B0E        BS   BADOP
  0x8A, 0x5B,                    // 0B10        CASE @OP
  0x4B, 0xF0,                    // 0B12        BR   OPEN
  0x4C, 0x35,                    // 0B14        BR   CLOSE
  0x4C, 0x3B,                    // 0B16        BR   READ
  0x4C, 0x59,                    // 0B18        BR   WRITE
  0x4B, 0x3A,                    // 0B1A        BR   BADOP                RESTORE
  0x4B, 0xB5,                    // 0B1C        BR   LOAD
  0x4B, 0x48,                    // 0B1E        BR   SAVE
  0x4B, 0x3A,                    // 0B20        BR   BADOP                DELETE
  0x4B, 0x3A,                    // 0B22        BR   BADOP                SCRATCH
  0x86, 0xE0, 0x08, 0x58,        // 0B24        CLR  V@8(@PAB)            STATUS: nothing to tell
  0x05, 0x0B, 0x42,              // 0B28        B    DONE
  // Ends: an error in bits 5 to 7 of the PAB's second byte, or none.
  0x06, 0x0C, 0x76,              // 0B2B ABORT  CALL MOTON
  0xBE, 0x5B, 0xC0,              // 0B2E        ST   @OP,>C0              6, the device
  0x05, 0x0B, 0x3D,              // 0B31        B    FAIL
  0xBE, 0x5B, 0x40,              // 0B34 BADATR ST   @OP,>40              2, it cannot be opened like that
  0x05, 0x0B, 0x3D,              // 0B37        B    FAIL
  0xBE, 0x5B, 0x60,              // 0B3A BADOP  ST   @OP,>60              3, it cannot do that
  0xB4, 0xE0, 0x01, 0x58, 0x5B,  // 0B3D FAIL   OR   V@1(@PAB),@OP
  0xBC, 0x74, 0x61,              // 0B42 DONE   ST   @>8374,@KMODE
  0x06, 0x00, 0x12,              // 0B45        CALL >0012                back to whoever asked
  // Whole programs.
  0xBD, 0x50, 0xE0, 0x06, 0x58,  // 0B48 SAVE   DST  @LEN,V@6(@PAB)
  0x06, 0x0C, 0xAE,              // 0B4D        CALL RECORD
  0x6B, 0x2B,                    // 0B50        BS   ABORT
  0xBF, 0x5E, 0x0D, 0xC0,        // 0B52        DST  @TP,TRECG
  0x06, 0x0D, 0x02,              // 0B56        CALL MSG
  0x06, 0x0C, 0x6A,              // 0B59        CALL PUT
  0x06, 0x0C, 0xA3,              // 0B5C        CALL STOP
  0xBF, 0x5E, 0x0D, 0xD6,        // 0B5F        DST  @TP,TCHECK
  0x06, 0x0D, 0x02,              // 0B63        CALL MSG
  0x06, 0x0C, 0xF3,              // 0B66 YESNO  CALL KEY
  0xD6, 0x60, 0x4E,              // 0B69        CEQ  @CH,'N'
  0x6B, 0x42,                    // 0B6C        BS   DONE
  0xD6, 0x60, 0x59,              // 0B6E        CEQ  @CH,'Y'
  0x4B, 0x66,                    // 0B71        BR   YESNO
  0x06, 0x0C, 0xBA,              // 0B73 CHECK  CALL PLAY
  0x6B, 0x2B,                    // 0B76        BS   ABORT
  0xBF, 0x5E, 0x0D, 0xED,        // 0B78        DST  @TP,TCHKG
  0x06, 0x0D, 0x02,              // 0B7C        CALL MSG
  0x06, 0x0C, 0x76,              // 0B7F        CALL MOTON
  0xF6, 0x50, 0x06,              // 0B82        IO   @LEN,6
  0xBC, 0x62, 0x7C,              // 0B85        ST   @FL,@>837C           before a CALL clears it
  0x06, 0x0C, 0x7D,              // 0B88        CALL RESULT
  0x4B, 0x42,                    // 0B8B        BR   DONE
  0xBF, 0x5E, 0x0E, 0x2E,        // 0B8D        DST  @TP,TAGAIN
  0x06, 0x0D, 0x02,              // 0B91        CALL MSG
  0xBF, 0x5E, 0x0E, 0x47,        // 0B94        DST  @TP,TOR
  0x06, 0x0D, 0x02,              // 0B98        CALL MSG
  0x06, 0x0C, 0xF3,              // 0B9B SVKEY  CALL KEY
  0xD6, 0x60, 0x43,              // 0B9E        CEQ  @CH,'C'
  0x6B, 0x73,                    // 0BA1        BS   CHECK
  0xD6, 0x60, 0x52,              // 0BA3        CEQ  @CH,'R'
  0x6B, 0x48,                    // 0BA6        BS   SAVE
  0xD6, 0x60, 0x45,              // 0BA8        CEQ  @CH,'E'
  0x6B, 0x2B,                    // 0BAB        BS   ABORT
  0xD6, 0x60, 0x02,              // 0BAD        CEQ  @CH,>02
  0x4B, 0x9B,                    // 0BB0        BR   SVKEY
  0x05, 0x0B, 0x2B,              // 0BB2        B    ABORT
  0xBD, 0x50, 0xE0, 0x06, 0x58,  // 0BB5 LOAD   DST  @LEN,V@6(@PAB)
  0x06, 0x0C, 0xBA,              // 0BBA        CALL PLAY
  0x6B, 0x2B,                    // 0BBD        BS   ABORT
  0xBF, 0x5E, 0x0D, 0xCC,        // 0BBF        DST  @TP,TREADG
  0x06, 0x0D, 0x02,              // 0BC3        CALL MSG
  0x06, 0x0C, 0x76,              // 0BC6        CALL MOTON
  0xF6, 0x50, 0x05,              // 0BC9        IO   @LEN,5
  0xBC, 0x62, 0x7C,              // 0BCC        ST   @FL,@>837C
  0x06, 0x0C, 0x7D,              // 0BCF        CALL RESULT
  0x4B, 0x42,                    // 0BD2        BR   DONE
  0xBF, 0x5E, 0x0E, 0x47,        // 0BD4        DST  @TP,TOR
  0x06, 0x0D, 0x02,              // 0BD8        CALL MSG
  0x06, 0x0C, 0xF3,              // 0BDB LDKEY  CALL KEY
  0xD6, 0x60, 0x52,              // 0BDE        CEQ  @CH,'R'
  0x6B, 0xB5,                    // 0BE1        BS   LOAD
  0xD6, 0x60, 0x45,              // 0BE3        CEQ  @CH,'E'
  0x6B, 0x2B,                    // 0BE6        BS   ABORT
  0xD6, 0x60, 0x02,              // 0BE8        CEQ  @CH,>02
  0x4B, 0xDB,                    // 0BEB        BR   LDKEY
  0x05, 0x0B, 0x2B,              // 0BED        B    ABORT
  // Files: records of 64, 128 or 192, one after another, in or out.
  0xDA, 0xE0, 0x01, 0x58, 0x11,  // 0BF0 OPEN   CLOG V@1(@PAB),>11        neither RELATIVE nor VARIABLE
  0x4B, 0x34,                    // 0BF5        BR   BADATR
  0x8E, 0xE0, 0x04, 0x58,        // 0BF7        CZ   V@4(@PAB)
  0x4C, 0x02,                    // 0BFB        BR   OPEN1
  0xBE, 0xE0, 0x04, 0x58, 0x40,  // 0BFD        ST   V@4(@PAB),64
  0xCA, 0xE0, 0x04, 0x58, 0xC1,  // 0C02 OPEN1  CHE  V@4(@PAB),193
  0x6B, 0x34,                    // 0C07        BS   BADATR
  0xA2, 0xE0, 0x04, 0x58, 0x3F,  // 0C09        ADD  V@4(@PAB),63
  0xB2, 0xE0, 0x04, 0x58, 0xC0,  // 0C0E        AND  V@4(@PAB),>C0
  0xBC, 0x62, 0xE0, 0x01, 0x58,  // 0C13        ST   @FL,V@1(@PAB)
  0xB2, 0x62, 0x06,              // 0C18        AND  @FL,>06
  0xD6, 0x62, 0x02,              // 0C1B        CEQ  @FL,>02              OUTPUT
  0x4C, 0x28,                    // 0C1E        BR   OPEN2
  0x06, 0x0C, 0xAE,              // 0C20        CALL RECORD
  0x6B, 0x2B,                    // 0C23        BS   ABORT
  0x05, 0x0B, 0x42,              // 0C25        B    DONE
  0xD6, 0x62, 0x04,              // 0C28 OPEN2  CEQ  @FL,>04              INPUT
  0x4B, 0x34,                    // 0C2B        BR   BADATR
  0x06, 0x0C, 0xBA,              // 0C2D        CALL PLAY
  0x6B, 0x2B,                    // 0C30        BS   ABORT
  0x05, 0x0B, 0x42,              // 0C32        B    DONE
  0x06, 0x0C, 0xA3,              // 0C35 CLOSE  CALL STOP
  0x05, 0x0B, 0x42,              // 0C38        B    DONE
  0x06, 0x0C, 0x62,              // 0C3B READ   CALL SIZE
  0x06, 0x0C, 0x76,              // 0C3E        CALL MOTON
  0xF6, 0x50, 0x05,              // 0C41        IO   @LEN,5
  0xBC, 0x62, 0x7C,              // 0C44        ST   @FL,@>837C
  0x06, 0x0C, 0x70,              // 0C47        CALL MOTOFF
  0xDA, 0x62, 0x20,              // 0C4A        CLOG @FL,>20
  0x4B, 0x2B,                    // 0C4D        BR   ABORT
  0xBC, 0xE0, 0x05, 0x58, 0xE0, 0x04, 0x58,// 0C4F        ST   V@5(@PAB),V@4(@PAB)
  0x05, 0x0B, 0x42,              // 0C56        B    DONE
  0x06, 0x0C, 0x62,              // 0C59 WRITE  CALL SIZE
  0x06, 0x0C, 0x6A,              // 0C5C        CALL PUT
  0x05, 0x0B, 0x42,              // 0C5F        B    DONE
  0x86, 0x50,                    // 0C62 SIZE   CLR  @LEN
  0xBC, 0x51, 0xE0, 0x04, 0x58,  // 0C64        ST   @LEN+1,V@4(@PAB)
  0x00,                          // 0C69        RTN
  0x06, 0x0C, 0x76,              // 0C6A PUT    CALL MOTON
  0xF6, 0x50, 0x04,              // 0C6D        IO   @LEN,4
  0x86, 0x4E,                    // 0C70 MOTOFF CLR  @MV
  0xF6, 0x4A, 0x03,              // 0C72        IO   @MOTL,3
  0x00,                          // 0C75        RTN
  0xBE, 0x4E, 0x01,              // 0C76 MOTON  ST   @MV,1
  0xF6, 0x4A, 0x03,              // 0C79        IO   @MOTL,3
  0x00,                          // 0C7C        RTN
  // Say how it went, as FL has it, and ask for the recorder to be stopped. Condition set: badly.
  0x06, 0x0C, 0x70,              // 0C7D RESULT CALL MOTOFF
  0xDA, 0x62, 0x20,              // 0C80        CLOG @FL,>20
  0x6C, 0x9C,                    // 0C83        BS   GOOD
  0xBF, 0x5E, 0x0E, 0x02,        // 0C85        DST  @TP,TNONE
  0xDA, 0x62, 0x01,              // 0C89        CLOG @FL,>01              set once the start of the data has been read
  0x6C, 0x92,                    // 0C8C        BS   BAD
  0xBF, 0x5E, 0x0E, 0x1A,        // 0C8E        DST  @TP,TBAD
  0x06, 0x0D, 0x02,              // 0C92 BAD    CALL MSG
  0x06, 0x0C, 0xA3,              // 0C95        CALL STOP
  0xD4, 0x62, 0x62,              // 0C98        CEQ  @FL,@FL
  0x01,                          // 0C9B        RTNC
  0xBF, 0x5E, 0x0D, 0xF8,        // 0C9C GOOD   DST  @TP,TGOOD
  0x06, 0x0D, 0x02,              // 0CA0        CALL MSG
  0xBF, 0x5E, 0x0D, 0x90,        // 0CA3 STOP   DST  @TP,TSTOP
  0x06, 0x0C, 0xD7,              // 0CA7        CALL PROMPT
  0x06, 0x0C, 0x76,              // 0CAA        CALL MOTON
  0x00,                          // 0CAD        RTN
  // What to do with the recorder. Condition set: the user pressed CLEAR.
  0x06, 0x0C, 0xC6,              // 0CAE RECORD CALL REWIND
  0x6C, 0xEF,                    // 0CB1        BS   QUIT
  0xBF, 0x5E, 0x0D, 0x56,        // 0CB3        DST  @TP,TREC
  0x05, 0x0C, 0xD7,              // 0CB7        B    PROMPT
  0x06, 0x0C, 0xC6,              // 0CBA PLAY   CALL REWIND
  0x6C, 0xEF,                    // 0CBD        BS   QUIT
  0xBF, 0x5E, 0x0D, 0x73,        // 0CBF        DST  @TP,TPLAY
  0x05, 0x0C, 0xD7,              // 0CC3        B    PROMPT
  0x06, 0x0C, 0x76,              // 0CC6 REWIND CALL MOTON                or the recorder could not rewind
  0xBF, 0x5E, 0x0D, 0x39,        // 0CC9        DST  @TP,TREW
  0x06, 0x0C, 0xD7,              // 0CCD        CALL PROMPT
  0x06, 0x0C, 0x70,              // 0CD0        CALL MOTOFF
  0xD6, 0x60, 0x02,              // 0CD3        CEQ  @CH,>02
  0x01,                          // 0CD6        RTNC
  0x06, 0x0D, 0x02,              // 0CD7 PROMPT CALL MSG
  0xBF, 0x5E, 0x0D, 0xAD,        // 0CDA        DST  @TP,TENTER
  0x06, 0x0D, 0x02,              // 0CDE        CALL MSG
  0x06, 0x0C, 0xF3,              // 0CE1 ENTER  CALL KEY
  0xD6, 0x60, 0x02,              // 0CE4        CEQ  @CH,>02
  0x6C, 0xEF,                    // 0CE7        BS   QUIT
  0xD6, 0x60, 0x0D,              // 0CE9        CEQ  @CH,>0D
  0x4C, 0xE1,                    // 0CEC        BR   ENTER
  0x00,                          // 0CEE        RTN
  0xD4, 0x60, 0x60,              // 0CEF QUIT   CEQ  @CH,@CH
  0x01,                          // 0CF2        RTNC
  0x03,                          // 0CF3 KEY    SCAN
  0x4C, 0xF3,                    // 0CF4        BR   KEY
  0xBC, 0x60, 0x75,              // 0CF6        ST   @CH,@>8375
  0xCA, 0x60, 0x61,              // 0CF9        CHE  @CH,>61
  0x4D, 0x01,                    // 0CFC        BR   KEY1
  0xA6, 0x60, 0x20,              // 0CFE        SUB  @CH,>20
  0x00,                          // 0D01 KEY1   RTN
  // Text at TP on the bottom line, the screen moved up. >01 starts a line, 0 ends.
  0x35, 0x02, 0xE0, 0xA0, 0x00, 0xA0, 0x20,// 0D02 MSG    MOVE >02E0,V@>0000,V@>0020
  0xBE, 0xA2, 0xE0, 0x20,        // 0D09        ST   V@>02E0,32
  0xA0, 0xA2, 0xE0, 0x5A,        // 0D0D        ADD  V@>02E0,@OFS
  0x35, 0x00, 0x1F, 0xA2, 0xE1, 0xA2, 0xE0,// 0D11        MOVE 31,V@>02E1,V@>02E0
  0x87, 0x5C,                    // 0D18        DCLR @COL
  0x33, 0x00, 0x01, 0x60, 0x00, 0x00, 0x5E,// 0D1A MSG1   MOVE 1,@CH,G@0(@TP)
  0x91, 0x5E,                    // 0D21        DINC @TP
  0x8E, 0x60,                    // 0D23        CZ   @CH
  0x6D, 0x01,                    // 0D25        BS   KEY1
  0xD6, 0x60, 0x01,              // 0D27        CEQ  @CH,1
  0x6D, 0x02,                    // 0D2A        BS   MSG
  0xA0, 0x60, 0x5A,              // 0D2C        ADD  @CH,@OFS
  0xBC, 0xE2, 0xE2, 0x5C, 0x60,  // 0D2F        ST   V@>02E2(@COL),@CH
  0x91, 0x5C,                    // 0D34        DINC @COL
  0x05, 0x0D, 0x1A,              // 0D36        B    MSG1
  0x2A, 0x20, 0x52, 0x45, 0x57, 0x49, 0x4E, 0x44,// 0D39 TREW   TEXT '* REWIND CASSETTE TAPE   CS1'
  0x20, 0x43, 0x41, 0x53, 0x53, 0x45, 0x54, 0x54,
  0x45, 0x20, 0x54, 0x41, 0x50, 0x45, 0x20, 0x20,
  0x20, 0x43, 0x53, 0x31,
  0x00,                          // 0D55        BYTE 0
  0x2A, 0x20, 0x50, 0x52, 0x45, 0x53, 0x53, 0x20,// 0D56 TREC   TEXT '* PRESS CASSETTE RECORD  CS1'
  0x43, 0x41, 0x53, 0x53, 0x45, 0x54, 0x54, 0x45,
  0x20, 0x52, 0x45, 0x43, 0x4F, 0x52, 0x44, 0x20,
  0x20, 0x43, 0x53, 0x31,
  0x00,                          // 0D72        BYTE 0
  0x2A, 0x20, 0x50, 0x52, 0x45, 0x53, 0x53, 0x20,// 0D73 TPLAY  TEXT '* PRESS CASSETTE PLAY    CS1'
  0x43, 0x41, 0x53, 0x53, 0x45, 0x54, 0x54, 0x45,
  0x20, 0x50, 0x4C, 0x41, 0x59, 0x20, 0x20, 0x20,
  0x20, 0x43, 0x53, 0x31,
  0x00,                          // 0D8F        BYTE 0
  0x2A, 0x20, 0x50, 0x52, 0x45, 0x53, 0x53, 0x20,// 0D90 TSTOP  TEXT '* PRESS CASSETTE STOP    CS1'
  0x43, 0x41, 0x53, 0x53, 0x45, 0x54, 0x54, 0x45,
  0x20, 0x53, 0x54, 0x4F, 0x50, 0x20, 0x20, 0x20,
  0x20, 0x43, 0x53, 0x31,
  0x00,                          // 0DAC        BYTE 0
  0x20, 0x20, 0x54, 0x48, 0x45, 0x4E, 0x20, 0x50,// 0DAD TENTER TEXT '  THEN PRESS ENTER'
  0x52, 0x45, 0x53, 0x53, 0x20, 0x45, 0x4E, 0x54,
  0x45, 0x52,
  0x00,                          // 0DBF        BYTE 0
  0x2A, 0x20, 0x52, 0x45, 0x43, 0x4F, 0x52, 0x44,// 0DC0 TRECG  TEXT '* RECORDING'
  0x49, 0x4E, 0x47,
  0x00,                          // 0DCB        BYTE 0
  0x2A, 0x20, 0x52, 0x45, 0x41, 0x44, 0x49, 0x4E,// 0DCC TREADG TEXT '* READING'
  0x47,
  0x00,                          // 0DD5        BYTE 0
  0x2A, 0x20, 0x43, 0x48, 0x45, 0x43, 0x4B, 0x20,// 0DD6 TCHECK TEXT '* CHECK TAPE (Y OR N)?'
  0x54, 0x41, 0x50, 0x45, 0x20, 0x28, 0x59, 0x20,
  0x4F, 0x52, 0x20, 0x4E, 0x29, 0x3F,
  0x00,                          // 0DEC        BYTE 0
  0x2A, 0x20, 0x43, 0x48, 0x45, 0x43, 0x4B, 0x49,// 0DED TCHKG  TEXT '* CHECKING'
  0x4E, 0x47,
  0x00,                          // 0DF7        BYTE 0
  0x2A, 0x20, 0x44, 0x41, 0x54, 0x41, 0x20, 0x4F,// 0DF8 TGOOD  TEXT '* DATA OK'
  0x4B,
  0x00,                          // 0E01        BYTE 0
  0x2A, 0x20, 0x45, 0x52, 0x52, 0x4F, 0x52, 0x20,// 0E02 TNONE  TEXT '* ERROR - NO DATA FOUND'
  0x2D, 0x20, 0x4E, 0x4F, 0x20, 0x44, 0x41, 0x54,
  0x41, 0x20, 0x46, 0x4F, 0x55, 0x4E, 0x44,
  0x00,                          // 0E19        BYTE 0
  0x2A, 0x20, 0x45, 0x52, 0x52, 0x4F, 0x52, 0x20,// 0E1A TBAD   TEXT '* ERROR IN THE DATA'
  0x49, 0x4E, 0x20, 0x54, 0x48, 0x45, 0x20, 0x44,
  0x41, 0x54, 0x41,
  0x00,                          // 0E2D        BYTE 0
  0x20, 0x20, 0x50, 0x52, 0x45, 0x53, 0x53, 0x20,// 0E2E TAGAIN TEXT '  PRESS C TO CHECK AGAIN'
  0x43, 0x20, 0x54, 0x4F, 0x20, 0x43, 0x48, 0x45,
  0x43, 0x4B, 0x20, 0x41, 0x47, 0x41, 0x49, 0x4E,
  0x00,                          // 0E46        BYTE 0
  0x20, 0x20, 0x50, 0x52, 0x45, 0x53, 0x53, 0x20,// 0E47 TOR    TEXT '  PRESS R TO TRY AGAIN'
  0x52, 0x20, 0x54, 0x4F, 0x20, 0x54, 0x52, 0x59,
  0x20, 0x41, 0x47, 0x41, 0x49, 0x4E,
  0x01,                          // 0E5D        BYTE 1
  0x20, 0x20, 0x50, 0x52, 0x45, 0x53, 0x53, 0x20,// 0E5E        TEXT '  PRESS E TO EXIT'
  0x45, 0x20, 0x54, 0x4F, 0x20, 0x45, 0x58, 0x49,
  0x54,
  0x00,                          // 0E6F        BYTE 0
  0x00, 0x00, 0x0A, 0xE0,        // 0E70 LIST   DATA 0,CS1                the console's list of devices: this one, and no more
  0x03,                          // 0E74        BYTE 3
  0x43, 0x53, 0x31,              // 0E75        TEXT 'CS1'
];
