# Acorn BBC Micro

Acorn's 6502 home and school computer, commissioned for the BBC's Computer
Literacy Project. zx84 emulates the Model B with 32 KB of RAM, the Model A
with 16 KB, the Model B+ with 64 KB (shadow screen and paged RAM) or 128 KB, the
Master 128 and the Master Compact, with the MOS and BBC BASIC ROMs, sideways ROM and RAM, Modes 0–6 and Mode 7
teletext, the SN76489 sound chip, cassette, and either of the two period disc interfaces (Intel 8271 or
WD1770 Acorn DFS). The CPU is held for every access to a 1 MHz device, as on
the real machine.

<p align="center">
  <img src="../images/machines/bbc-micro.png" alt="The BBC Micro Model B at its BASIC prompt"><br>
  <img src="../images/machines/bbc-micro-keyboard.png" alt="The Model B keyboard, with its red function keys">
</p>

| | |
| --- | --- |
| **Manufacturer** | Acorn Computers |
| **Released** | 1981 (Master 128 and Master Compact: 1986) |
| **CPU** | MOS 6502 — 2 MHz (6512A on the B+; 65C12 on the Masters) |
| **zx84 kind** | `bbc` — [`src/machines/bbc/`](../../src/machines/bbc/) |
| **Model ids** | `bbc-b`, `bbc-a`, `bbc-b-plus`, `bbc-master`, `bbc-compact` — the MCP `model` target and the `?model=` value (case-insensitive: `?model=BBC-B` works) |
| **Accuracy** | Instruction-stepped 6502 with a running cycle count, stretched by the 1 MHz bus (see below); 6845 CRTC advanced per scanline; the Display pane's Accuracy setting draws the picture as the beam goes (High, to the character), a scanline at a time (Mid) or once at the end of the frame (Low) |
| **Status** | Boots OS 1.20 (Models A and B) or OS 2.00 (B+) and BASIC II, or MOS 3.20 (Master 128) or 5.10 (Compact) and BASIC IV, to BBC BASIC on every model; keyboard, sound, tape (load and save), both disc interfaces, and sideways RAM are covered by tests |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Model A (`bbc-a`) | 1981 | 16 KB (0x0000–0x3FFF, mirrored at 0x4000–0x7FFF) | 16 KB OS + 16 KB BASIC, four sideways sockets | as the Model B | as the Model B | Cassette; a disc interface can be fitted as on the B | No User VIA or analogue port (below) |
| Model B (`bbc-b`) | 1981 | 32 KB (0x0000–0x7FFF) | 16 KB OS + 16 KB BASIC, four sideways sockets (sixteen with sideways RAM) | 6845 CRTC + Video ULA (Modes 0–6), SAA5050 teletext (Mode 7) | SN76489 (3 tone + noise) | Cassette (UEF, CSW); 5.25" DFS drives 0 and 1 via 8271 or WD1770 interface | 312 lines × 50 Hz = 40,000 CPU cycles per frame at 2 MHz |
| Model B+ (`bbc-b-plus`) | 1985 | 128 KB (default) or 64 KB, from **Memory** in the Hardware pane: 32 KB at 0x0000–0x7FFF, 20 KB shadow screen, 12 KB paged RAM and, on the 128K, 64 KB of sideways RAM | 32 KB chip (OS 2.00 and BASIC II), five 32 KB sockets | as the Model B; shadow modes 128–135 | as the Model B | as the Model B | See below |
| Master 128 (`bbc-master`) | 1986 | 128 KB: 32 KB at 0x0000–0x7FFF, 20 KB shadow screen (LYNNE), 4 KB (ANDY) and 8 KB (HAZEL) of paged RAM, 64 KB of sideways RAM in banks 4–7 | One 128 KB ROM: the MOS and banks 9–15 | as the Model B; shadow modes 128–135 | as the Model B | Cassette; drives 0 and 1 on a WD1770, DFS and ADFS | See below |
| Master Compact (`bbc-compact`) | 1986 | as the Master 128 | One 64 KB ROM: the MOS and banks 13–15 | as the Master 128 | as the Model B | 3.5" drives 0 and 1 on a WD1772, ADFS only; no cassette | See below |

**Model A.** The Model A has 16 KB of RAM at 0x0000–0x3FFF. The RAM array does
not decode address line A14, so the same 16 KB also answers at 0x4000–0x7FFF
(a write to one is seen at the other; the MOS 1.20 boots to `BBC Computer 16K`
with HIMEM at &3C00 in Mode 7). The User VIA (user port and printer port) and
the uPD7002 analogue port are not fitted: their windows float high (0xFF),
writes are ignored, and there is no joystick pane.
The cassette interface (ACIA and serial ULA) is fitted. It uses the same OS and
BASIC ROMs.

**Model B+.** The behaviour below is from section 2 of Acorn's *BBC
Microcomputer Service Manual* (October 1985), which covers the 64K. One PAL (IC36) controls the second
32 KB of RAM with two write-only latches. Acorn sold a B+ 64K and a B+ 128K; they are
one board, and the 128K has another 64 KB of sideways RAM. zx84 has one B+ with a
memory setting, whose change rebuilds the machine:

- **Paged RAM.** Bit 7 of the ROM select latch puts 12 KB of RAM at
  0x8000–0xAFFF. The top 4 KB of the ROM selected by bits 0–3 still shows at
  0xB000–0xBFFF.
- **Shadow mode.** Bit 7 of 0xFE34 moves the screen to the 20 KB of shadow RAM.
  VDU driver code then sees the shadow RAM at 0x3000–0x7FFF, and all other code
  sees the main RAM there. The PAL knows VDU driver code by the address the
  opcode is fetched from: 0xC000–0xDFFF, or 0xA000–0xAFFF while the paged RAM is
  in. `MODE 128` to `MODE 135` and `*SHADOW` use it, and leave HIMEM at &8000.
- **Decoding.** 0xFE30–0xFE3F is one block split by A2, so the ROM select latch
  also answers at 0xFE38–0xFE3B and the shadow latch at 0xFE3C–0xFE3F.
- **ROM numbers.** BASIC is half of the OS chip and answers to 14 and 15. The
  five user sockets are 2/3, 4/5, 6/7, 8/9 and 10/11. Each takes a 32 KB chip, or
  a smaller one that is seen at both numbers. 0, 1, 12 and 13 have no socket: they
  are empty with 64 KB and RAM with 128 KB. The DFS finds that RAM and changes the
  start-up line to `Acorn OS 128K`; with no disc interface it stays at `64K`. Link S13 (BASIC at 0/1) is not offered.
- **Disc interface.** On the board, with either controller; the 1770 is the
  standard one. The whole of 0xFE80–0xFE9F is decoded and repeats every eight
  addresses. The DFS is fitted at 11 (IC68).

The paged RAM and the shadow RAM are the two parts of one 32 KB (`aux` in
[`bbc-memory.ts`](../../src/machines/bbc/bbc-memory.ts)), laid out as in the
machine's 64 KB of RAM chips. So a shadow screen that starts below 0x3000 shows
the paged RAM; the manual does not say this, it follows from the chips' layout.

**Master 128.** The behaviour below is from Acorn's *Master Series Service
Manual* (issue 1) and *Master Series Hardware Specification* (February 1986), and
from what the machine's own ROMs do. Nothing has to be fitted: it always has all its RAM and its disc
interface, and the choices made for the other models do not apply to it.

- **ROMSEL (0xFE30–0xFE33)** can be read back. Bits 0–3 pick the bank, and bit 7
  puts the 4 KB ANDY at 0x8000–0x8FFF.
- **ACCCON (0xFE34–0xFE37)** can be read back too. D shows the screen from LYNNE.
  E gives LYNNE at 0x3000–0x7FFF to code fetched from 0xC000–0xDFFF, X to all
  code. Y puts the 8 KB HAZEL over 0xC000–0xDFFF. TST lets the ROM show through
  reads of the hardware pages, and IRR interrupts the CPU. IFJ and ITU are kept and do nothing, as there is no
  cartridge or Tube to switch to.
- **Banks.** 9 DFS, 10 ViewSheet, 11 Edit, 12 BASIC, 13 ADFS, 14 View, 15
  Terminal. 8 is a spare socket, 4–7 are RAM and 0–3 the two cartridges; a ROM image
  can be put in any of them from the ROM pane.
- **Devices.** The ADC is at 0xFE18, the disc latch at 0xFE24 and the WD1770 at
  0xFE28. 0xFE80–0xFEDF is empty and at 2 MHz.
- **Clock and configuration.** An MC146818 on the System VIA. Its time is the
  host's, wound on by real time whatever the emulation speed, and `TIME$` sets it.
  Its RAM holds what `*CONFIGURE` sets. The browser keeps both from one session to
  the next. **Restore** in the Hardware pane, or holding R at power-on, puts the
  configuration back.
- **As it comes.** BASIC, the DFS, Mode 7, no Tube (until a second processor is fitted) and no hard disc. Acorn
  did not publish the factory's settings, so these are chosen here.
- **Discs.** Loading one into drive 0 holds SHIFT with D for a DFS disc or A for an ADFS
  one, the machine's own way to pick the filing system at BREAK.

**Master Compact.** The Master 128's board with less on it, from Acorn's *Master
Compact Service Manual* (October 1986), *Master Compact Configuration Status* (May
1987) and MOS 5.10 itself. ROMSEL, ACCCON, the paged RAM and the disc registers are as above.

- **Banks.** 13 ADFS 2.10, 14 BASIC IV, 15 the utilities (`*SRLOAD` and the rest).
  4–7 are RAM. 2, 3 and 8 are the board's free sockets, and 0 and 1 are on the
  expansion connector; a ROM image can be put in any of these five.
- **Left out.** The cassette, the ACIA and serial ULA (RS423 was an option), the
  ADC, the clock, the Tube, and the DFS.
- **Configuration.** What `*CONFIGURE` sets is in a 128-byte EEPROM on a two-wire
  bus: System VIA PB4 is its data and PB5 its clock. The browser keeps it from one
  session to the next, and **Restore** puts it back. It starts as the settings
  the MOS writes into a blank one.
- **Joystick.** One, digital, on User VIA PB0–PB4 (fire, left, down, up, right). The
  MOS turns it into the analogue readings of `ADVAL`.
- **Mouse.** Acorn's, on the same port, from the **Mouse** pane: the X and Y wheels
  step on CB1 and CB2 with their direction on PB3 and PB4, and the three buttons are PB0–PB2.
  The Welcome disc has a driver for it; the MOS has none.
- **Keyboard.** The Master's, but `@` is SHIFT+0 and its old key is CODE, which does
  nothing on its own.
- **Discs.** The Drives pane refuses a DFS disc, as this machine has no DFS.

### Video modes

The mode is derived from the Video ULA control register and the CRTC. The frame
buffer is 640 pixels wide in every mode.

| Mode | Kind | Resolution | Colours | Notes |
| --- | --- | --- | --- | --- |
| 0 | Bitmap | 640 × 256 | 2 | |
| 1 | Bitmap | 320 × 256 | 4 | |
| 2 | Bitmap | 160 × 256 | 16 logical (8 physical) | |
| 3 | Text bitmap | 640 wide | 2 | 10 scanlines per character row; the last two are blanked |
| 4 | Bitmap | 320 × 256 | 2 | |
| 5 | Bitmap | 160 × 256 | 4 | |
| 6 | Text bitmap | 320 wide | 2 | 10 scanlines per character row; the last two are blanked |
| 7 | Teletext | 40 × 25 cells, 12 × 20 pixels each | 8 | SAA5050 character generator with character rounding, contiguous and separated mosaics |

At 1× scale the buffer holds one line per scanline and Mode 7's interlaced
half-lines are blended (both lit = ink, one lit = 50 % mix, none = paper). At
even scales from 2× the hi-res layout is used instead: 512 lines, each bitmap
scanline drawn twice and all 20 Mode 7 lines drawn unblended.

### ROM sets

The machine has a single locale (UK). Sources are fetched at start-up through
the shared ROM loader; any of them can be replaced from the ROM pane.

| ROM | Fitted when | Socket | Source |
| --- | --- | --- | --- |
| MOS OS 1.20 (`os12.rom`, 16 KB) | Models A and B | OS window 0xC000–0xFFFF | `bbc/os12.rom`, or user-supplied |
| MOS OS 2.00 (`os20.rom`, 16 KB, SHA-1 `d9426dd7454ca199cdef9435daa332cdf405c965`) | Model B+ | OS window 0xC000–0xFFFF | `bbc/os20.rom`, or user-supplied |
| Master ROM (`mos320.rom`, 128 KB, SHA-1 `0275719aa7746dd3b627f95ccc4362b564063a5e`): MOS 3.20, DFS 2.24, ViewSheet, Edit, BASIC IV, ADFS 1.50, View and Terminal | Master 128 | OS window, then banks 9–15 | `bbc/mos320.rom`, or user-supplied |
| Compact ROM (`mos510.rom`, 64 KB, SHA-1 `094ab37b0b6437c4f1653eaa0602ef102737adb6`): MOS 5.10, ADFS 2.10, BASIC IV and the utilities | Master Compact | OS window, then banks 13–15 | `bbc/mos510.rom`, or user-supplied |
| BBC BASIC II (`basic2.rom`, 16 KB) | Models A, B and B+ | Sideways socket 12 (IC52); 14 and 15 on the B+ | `bbc/basic2.rom`, or user-supplied |
| Acorn DNFS (`dnfs.rom`: DFS 1.20 + NFS 3.60) | Disk system = Acorn DFS (8271) | Sideways socket 13 (11 on the B+) | `bbc/dnfs.rom`, or user-supplied |
| Acorn 1770 DFS 2.26 (`dfs-2.26.rom`) | Disk system = Acorn 1770 DFS (default) | Sideways socket 13 (11 on the B+) | `bbc/dfs-2.26.rom`, or user-supplied |
| 6502 Second Processor boot ROM 1.10 (`tube-6502-1.10.rom`, 4 KB, SHA-1 `338269d03cf6bfa28e09d1651c273ea53394323b`) | Second processor = 6502 | On the second processor's own board | `bbc/tube-6502-1.10.rom` |
| Z80 Second Processor boot ROM 1.20 (`tube-z80-1.20.rom`, 4 KB, SHA-1 `59f05c752a29863ce538de2e532c1de77bd5f0cd`) | Second processor = Z80 | On the second processor's own board | `bbc/tube-z80-1.20.rom` |
| 65C102 Co-Processor boot ROM 1.20 (`tube-65c102-1.20.rom`, 4 KB, SHA-1 `7dc03d3c4862159baefebf1662de7e05987ddf7b`) | Master 128, second processor = 65C102 Turbo | On the co-processor's own board | `bbc/tube-65c102-1.20.rom` |

**ROM sockets of the Models A and B.** The board has four, IC52, IC88, IC100 and
IC101, with BASIC in IC52 (Acorn's *BBC Microcomputer Service Manual*, October 1985). Only the low
two bits of the ROM select latch reach them, so each answers to four ROM numbers;
the ROM pane calls them 12 to 15, the highest. Fitting sideways RAM fits a board
that decodes all four bits, and there are then sixteen. ROM images stored for 0–11
are kept, but are in the machine only while that board is.

The OS and BASIC are replaced together as one 32 KB image (16 KB OS followed by
16 KB BASIC). The other sideways sockets (2 to 11 on
the B+) start empty and each accepts a user-supplied ROM image from the ROM pane. An 8 KB image is mirrored across both
halves of the 16 KB socket. The DNFS ROM falls back to plain DFS because no
Econet hardware is fitted.

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| 65C12 CPU | `bbc-master`, `bbc-compact` | ✅ | Core in [`src/cores/m65c02.ts`](../../src/cores/m65c02.ts), without the Rockwell bit instructions. A read-modify-write reads its address twice, where the 6502 writes it twice |
| MOS 6502 CPU | `bbc-a`, `bbc-b`, `bbc-b-plus` | ✅ | Core in [`src/cores/m6502.ts`](../../src/cores/m6502.ts): official opcodes plus the stable undocumented ones (SLO, RLA, SRE, RRA, SAX, LAX, DCP, ISC, ANC, ALR, ARR, AXS); IRQ level-sensitive, NMI edge-triggered; decimal mode including the NMOS Z-flag quirk |
| Memory map | all | ✅ | RAM below 0x8000 (16 KB mirrored on the Model A; for the B+ see Models); sideways ROM or RAM at 0x8000–0xBFFF selected by the ROMSEL latch, which is write-only, decoded across 0xFE30–0xFE3F and latches the low four bits; OS ROM above 0xC000; hardware window 0xFC00–0xFEFF. Writes to ROM are ignored |
| 1 MHz bus | all | ✅ | Every access to a slow device holds the 2 MHz CPU until the 1 MHz clock catches up ([`bus-timing.ts`](../../src/machines/bbc/bus-timing.ts)). The slow devices are the extension bus (FRED and JIM, 0xFC00–0xFDFF), the CRTC, ACIA and serial ULA (0xFE00–0xFE1F), the VIAs (0xFE40–0xFE7F) and the ADC (0xFEC0–0xFEDF; 0xFE18–0xFE1F on the Master). The video ULA, the ROM select latch, the disc controller, Econet and the Tube run at 2 MHz (Service Manual, section 1, 3.1 and section 2, 5.2). An access that begins on a cycle in phase with the 1 MHz clock (an even CPU cycle) takes one extra cycle; one that begins half a 1 MHz cycle out (an odd cycle) waits for the edge and then takes two; either way it ends in phase. The cycle of the instruction the access falls on is worked out from the opcode (a load or store on its last cycle, a read-modify-write's read two before the end, an indexed read's page-crossing cycle before the read). A read-modify-write on the bus also writes the old value back first: a second held access and a second write to the device. The VIAs, disc controller, ADC, tape and sound all run on the stretched time. Chips are still brought up to date once per instruction, not at the cycle of the access, so a register read sees timers as they stood when the instruction ended |
| MC146818 clock and RAM | `bbc-master` | ✅ | [`mc146818.ts`](../../src/cores/mc146818.ts), wired in [`master-clock.ts`](../../src/machines/bbc/peripherals/master-clock.ts): port B bits 6 and 7 enable it and strobe its address, IC32 outputs 1 and 2 are its read line and data strobe. Its interrupt is not connected, as the link for it was left out |
| PCD8572 EEPROM | `bbc-compact` | ✅ | [`i2c-eeprom.ts`](../../src/cores/i2c-eeprom.ts), wired in [`compact-eeprom.ts`](../../src/machines/bbc/peripherals/compact-eeprom.ts). Clocked bit by bit by the MOS; busy for 7 ms after a write, as a typical part. Its rules are from the data sheet of the PCA8581, which replaced it |
| Sideways RAM | `bbc-a`, `bbc-b` | ✅ | On the B+ it is the **Memory** setting (above), and the Masters have it built in. On the Models A and B, a RAM board adds twelve sockets to the four on the main board, with 16 KB of writeable RAM in those chosen: writes to 0x8000–0xBFFF land in it while the ROM select latch names it. The Hardware pane offers banks 0–3, 4–7 and 8–11 (12–15 are the main board's, with BASIC and the DFS); the choice is saved and rebuilds the machine. Contents survive BREAK, are blank after a rebuild, and are in the `.bbcstate`. A ROM image loaded into the socket from the ROM pane fills the RAM and is re-applied at every rebuild. No battery backup |
| 6845 CRTC | all | ✅ | [`crtc-6845.ts`](../../src/cores/crtc-6845.ts); per-scanline stepping, interlace sync-and-video (needed for Mode 7's 312-line frame), VSYNC drives System VIA CA1 |
| Video ULA | all | ✅ | Control register at 0xFE20 and palette at 0xFE21; the whole 0xFE20–0xFE2F block aliases to those two registers. Logical-to-physical palette, 8 physical colours |
| SAA5050 teletext | all | ✅ | [`saa5050.ts`](../../src/cores/saa5050.ts); Mode 7 only; the English character set; every row starts afresh as white alpha on black. Alpha and graphics colours, the contiguous and separated mosaics and hold graphics, double height (the lower row of a pair shows the bottom halves of its own double-height characters, so programs print the line twice) and conceal are decoded to the rules of ETS 300 706 section 12.2; the flash and box codes are accepted but not drawn |
| System VIA and User VIA (6522) | all | ✅ | [`m6522.ts`](../../src/cores/m6522.ts), ticked at 1 MHz. System VIA: 50 Hz VSYNC on CA1, Timer 1 as the 100 Hz clock, keyboard, sound bus, IC32 latch. User VIA (not on the Model A): the printer port (port A, CA1, CA2) and the user port (port B, CB1, CB2) have nothing attached and read high. Both timers count down continuously from power-up (RES does not gate them); loading T1C-H/T2C-H re-arms the interrupt, and a one-shot sets its flag once until reloaded |
| IC32 addressable latch | all | ◐ | Sound write strobe, keyboard auto-scan enable, screen-wrap C0/C1 (hardware scroll address wrap), CAPS LOCK and SHIFT LOCK lamps. Outputs 1 and 2 work the Master 128's clock; on the others they go to the speech processor and are ignored |
| SN76489 sound | all | ✅ | [`sn76489.ts`](../../src/cores/sn76489.ts), 4 MHz clock, TI 15-bit noise variant; reached through the System VIA slow data bus. Optional stereo placement of the three tone channels |
| Numeric keypad | `bbc-master`, `bbc-compact` | ✅ | 19 keys in matrix columns 10–12, worked by the host's keypad. Its # and DELETE are on the on-screen keyboard only |
| Keyboard matrix | all | ✅ | Host keys mapped by produced character (so BBC shifted symbols type correctly) or by physical position; SHIFT is matrix cell (0,0). The host's SHIFT holds it too, except while a typed character needs no SHIFT |
| Keyboard option links | all | ◐ | Modelled as row-0 matrix bits that the MOS reads at power-on. None are fitted by default, giving the standard Model B start-up (Mode 7, SHIFT+BREAK boots the disc). There is no control for changing them |
| 6850 ACIA + serial ULA | not the Compact | ✅ | [`mc6850.ts`](../../src/cores/mc6850.ts); serial ULA at 0xFE10 (baud rates, motor relay, and bit 6: cassette or RS423 for the ACIA; nothing is attached to RS423, so its receive line is idle) |
| Cassette interface | not the Compact | ✅ | Pulse-level playback through an FSK demodulator into the ACIA, 1200 and 300 baud; motor relay moves the tape; what the OS writes to the ACIA is recorded |
| Disc controller | all | ✅ | Intel 8271 or WD1770, or none (see Peripherals). Floppy window 0xFE80–0xFE87 (0xFE80–0xFE9F on the B+; a WD1770 at 0xFE28 with a readable latch at 0xFE24 on the Masters); interrupt output on the CPU NMI line |
| Floppy drives | all | ✅ | Two DFS drives (0 and 1), 5.25" (drive sounds use the 5.25" profile; 3.5" on the Compact), 40 or 80 tracks, one or two sides; write-protect per drive |
| uPD7002 ADC (analogue port) | not the Compact | ✅ | [`upd7002.ts`](../../src/machines/bbc/peripherals/upd7002.ts) at 0xFEC0–0xFEDF (repeating every four bytes): channel/flag/precision write, status (/EOC, /BUSY, top two result bits), result high and low bytes. A conversion takes 4 ms (8-bit) or 10 ms (12-bit); end of conversion is a falling edge on System VIA CB1, the MOS's ADC interrupt |
| Joystick fire buttons | not the Compact | ✅ | System VIA PB4 (joystick 1) and PB5 (joystick 2), low while pressed |

---

## Peripherals

| Peripheral | Type | Models | Status | Notes |
| --- | --- | --- | --- | --- |
| Acorn DFS, Intel 8271 | disk | not the Masters | ✅ | Original interface; single-density command/parameter/result chip ([`i8271.ts`](../../src/cores/i8271.ts)) mapped at 0xFE80–0xFE84. Functional model on decoded sectors: reads single-density (FM) tracks only; a read stops at a deleted-data mark with "deleted data found" (result bit 5) or at a bad data CRC with 0x0E; WRITE DELETED DATA lays a deleted mark down; a weak sector (from SCP or HFE v3) reads one of its recorded readings |
| Acorn 1770 DFS, WD1770 | disk | all | ✅ | Later upgrade, and standard on the B+ ([`wd179x.ts`](../../src/cores/wd179x.ts) base). Registers at 0xFE84–0xFE87 with a write-only drive-control latch at 0xFE80–0xFE83 (drive select, side, density, reset). Latch bit 3 selects single density; a track recorded in the other density reads as unformatted. Default |
| No disc interface | — | all | ✅ | No DFS ROM fitted and the Drives pane is hidden |
| Joystick (digital) | input | `bbc-compact` | ✅ | One stick, four directions and fire (see Models) |
| Joysticks (analogue port) | input | not the Compact | ✅ | Two sticks, one fire button each. Player 1 is ADC channels 0/1 (ADVAL(1)/(2)) and PB4, player 2 channels 2/3 and PB5. A stick reads highest at full left and full up (ADVAL 65520) and 0 at full right and full down. Keys and the on-screen pad give full deflection; a gamepad's analogue stick is proportional |
| AMX mouse | input | not the Model A or the Compact | ✅ | [`bbc-mouse.ts`](../../src/machines/bbc/peripherals/bbc-mouse.ts): quadrature lines on the user port. X steps on CB1 with its direction on PB0, Y on CB2 with PB2, and PB5–PB7 are the left, middle and right buttons, as the AMX support ROM reads them. That ROM is not supplied: load it into a free ROM socket. The host's movement is paid out a step at a time, each held up to 8 ms for the program to answer |
| Compact mouse | input | `bbc-compact` | ✅ | The same on the joystick port, with the pins the Welcome disc's driver reads (see Models) |
| 6502 Second Processor | expansion | `bbc-b`, `bbc-b-plus`, `bbc-master` | ◐ | A 65C02 (GTE's G65SC02) at 3 MHz with 64 KB of its own ([`tube-6502.ts`](../../src/machines/bbc/second-processor/tube-6502.ts)), joined by the Tube ULA at 0xFEE0–0xFEFF ([`tube-ula.ts`](../../src/machines/bbc/second-processor/tube-ula.ts)). See below |
| 65C102 Co-Processor (Master Turbo) | expansion | `bbc-master` | ◐ | The same board at 4 MHz, inside the Master ([`tube-6502.ts`](../../src/machines/bbc/second-processor/tube-6502.ts)). See below |
| Z80 Second Processor | expansion | `bbc-b`, `bbc-b-plus`, `bbc-master` | ◐ | A Z80B at 6 MHz with 64 KB of its own ([`tube-z80.ts`](../../src/machines/bbc/second-processor/tube-z80.ts)), on the same Tube ULA. Runs Acorn's CP/M 2.2. See below |
| Cartridge slot | — | — | ✗ | None offered |

**Combination rules:** The disc interface is chosen with the **Disk system**
selector in the Hardware pane (None, Acorn DFS (8271), Acorn 1770 DFS; default
1770). The interface ROM is fitted at build time, so changing the selector
rebuilds the machine, and switching to a different interface ejects any mounted
discs. Exactly one interface is fitted at a time.

**Second processor.** Chosen with **Second processor** in the Peripherals pane
(None, 6502 or Z80, and on the Master the 65C102 Turbo; default None), which rebuilds
the machine. On the Model B and B+ the row is there only with a disc interface fitted, as
the BBC's half of the Tube's software is in the DFS ROM. The Master has it in its OS, and
a setting of its own.

- Languages and programs run on the second processor: on the 6502 one BASIC has `PAGE`
  at &800 and `HIMEM` at &8000. Programs that write to the BBC's own screen memory or hardware
  need it set to None.
- The Z80 one starts CP/M from Acorn's system disc in drive 0, and asks for the disc when
  there is none. A DFS language ROM such as BASIC II is 6502 code and does not run on it.
- A program in its memory survives BREAK, and on the 6502 one comes back with `OLD`.
- They run after every instruction of the BBC's, because the fastest block transfers have
  no handshake. When the BBC goes to the Tube, the board is first brought up to that cycle, so
  each side sees what the other did in the order it was done
  ([`tube-board.ts`](../../src/machines/bbc/second-processor/tube-board.ts)).
- The 6502 one starts at 3/16 MHz from its boot ROM and goes up to 3 MHz at its first
  access to the Tube. Refresh then takes a cycle in every 40, or 44 if the opcode fetch it
  waits for is late, and each write takes 5 cycles of its 12 MHz crystal, not 4. The clock
  stops while the BBC is at the Tube with it (Service Manual, 5.3, 7.5.1 and the circuit).
  A published test of `LDA zp` and `STA zp` gives 2.922 and 2.704 MHz here, against 2.922
  and 2.703 on a real one.
- The Z80 one's boot ROM, with a wait state on each read, hides its RAM after a reset. An
  instruction fetched from &8000 up takes it out, and one from &0066 (an NMI) brings it
  back, as CP/M keeps data there. Interrupts are IM 2 with &FE on the bus. I/O ports repeat
  every eight (Z80 Second Processor Service Manual, 5.3 to 5.6).
- The Master has two Tubes at &FEE0: ACCCON bit 4 (ITU) picks the one inside it, for the
  65C102, or the one on its connector, for the others. One second processor is fitted at a
  time, and reads of the empty Tube return 0x00.
- The Master's OS looks for a second processor only when it is configured to. Fitting or
  removing one does what `*CONFIGURE TUBE` or `NOTUBE`, and `INTUBE` or `EXTUBE`, would:
  byte 15 bit 0, and byte 16 bit 2, of the battery-backed RAM. It does so once, so a later
  `*CONFIGURE` stands until a different one is fitted.
- The 65C102 runs at 4 MHz from the start, with a wait on each read of its boot ROM.
  Refresh takes a cycle in every 64. Writes are not held, and nothing stops it at the Tube.
  The same test gives 3.936 MHz for both, against 3.939 on a real one. There is no Acorn
  circuit for this board that we know of: this is from
  [Simon Inns's drawing of one](https://www.domesday86.com/?p=1962).
- The Z80 one waits at the Tube only when the BBC got there first (Service Manual, 5.9).
- Registers, breakpoints and memory in the debugger are the BBC's, and pausing or
  stepping the BBC holds the second processor. `chip_state` has a `tube` section. The
  `.bbcstate` carries all of it, and loads only with the same second processor fitted.

---

## Media formats

ZIP archives are unpacked and their contents routed as below. HFE and SCP disks
are recognised by their signature whatever the file is called; other disks by
extension. For tapes the content decides (a UEF signature or gzip wrapper is
UEF, anything else is tried as CSW).

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.ssd` | Disk | DFS drive 0 (or 1) | ✅ | ✅ | Single-sided raw sector dump (10 × 256-byte sectors per track). Truncated images are padded to 40 or 80 tracks per the catalogue |
| `.dsd` | Disk | DFS drive 0 (or 1) | ✅ | ✅ | Double-sided, sides interleaved per track |
| `.adf` `.adl` `.ads` `.adm` `.dsk` | Disk | ADFS drive 0 (or 1), the Masters only | ✅ | ✅ | ADFS sector dumps (16 × 256-byte sectors per track, double density). Blank ones in the three sizes come formatted, as the ADFS has no format command |
| `.img` | Disk | DFS drive 0 (or 1) | ✅ | ✅ | Treated as double-sided when larger than 204,800 bytes, otherwise single-sided; saved back as `.ssd` or `.dsd` |
| `.hfe` | Disk | DFS drive 0 (or 1) | ✅ | ✅ | HFE v1 or v3 bitstream, decoded track by track. Keeps deleted-data marks, CRC errors, odd sector IDs and sizes, and duplicate IDs; v3 weak bytes become weak sectors. Saved back as `.hfe` (v1), only written sectors re-encoded. A disc with no single-density track is refused, as the DFS cannot read it |
| `.scp` | Disk | DFS drive 0 (or 1) | ✅ | ◐ | SuperCard Pro flux, decoded at load; a sector that reads differently across revolutions is weak. Saved as `.ssd`/`.dsd` when its layout is plain DFS, otherwise as `.hfe` |
| `.uef` | Tape | Tape deck | ✅ | ✅ | Gzip-wrapped UEF also accepted. Save is whatever the OS wrote to the cassette port |
| `.csw` | Tape | Tape deck | ✅ | ✗ | Sampled tape |
| `.bbcstate` | Snapshot | Machine | ✅ | ✅ | zx84's own exact save state (see below) |

Loading a disk into drive 0 resets the machine and holds SHIFT (SHIFT+BREAK) so
the DFS auto-boots it; drive 1 is mounted without a reset. A tape is mounted
with play armed and waits for `*TAPE` then `CHAIN""` (or `*RUN`). Blank discs can be created in the Drives pane as `.ssd`
(100K SS/40T, 200K SS/80T) or `.dsd` (200K DS/40T, 400K DS/80T). A disc whose
layout a sector dump cannot hold (a protection track, deleted-data or bad-CRC
sectors) is saved as `.hfe` instead of `.ssd`, so nothing on it is lost.

The DFS sees a double-sided drive's two heads as two volumes: `*DRIVE 0`/`1`
are the physical drives and `*DRIVE 2`/`3` their reverse sides (side 1 of
drive 0 and 1), which the control latch selects with its side bit. An image
therefore only answers for the sides it holds — a single-sided dump of a
"flippy" disc has no reverse side, and a loader that reads drive 2/3 faults on
it. Ultimate's *Alien 8* does exactly that (its clean `.ssd` carries side 0
only, so a boot ends in "Disc fault 18 at :2"); the `[h3]` image has the check
removed and runs.

**Snapshots.** `.bbcstate` is zx84's native save state, in the same container as the Atari's `.a8state` (a CRC-32 and length checked before the machine is touched, deflated when saved from the Save menu), magic
`ZXBB`: the 6502 (with the one-instruction IRQ lag after CLI/SEI/PLP), the
32 KB of RAM and the ROM select latch, the 6845's registers and raster
counters, the video ULA's control and palette, the IC32 latch, both 6522 VIAs
(timers mid-count, handshake lines), the SN76489's generators, the 6850 ACIA
and serial ULA with a byte half received or held for sending, the cassette
relay, tone demodulator and what has been recorded, the uPD7002 ADC with a
conversion in progress and the joysticks as held, the beam's frame grid, the sideways RAM, and
the fitted disc controller (8271 or 1770) down to a transfer in flight. States
from before sideways RAM was modelled load with none, those from 0.14.0 or before get BASIC back in
socket 15, where their programs look for it, and the printer and
RS423 port sections in states from 0.13.0 are ignored. A file
saved from the Save menu also carries the discs (exactly as the controller
sees them, writes included, with names and write-protect tabs) and the tape
with the deck's position to the cycle. The header records the CRCs of the OS
and all sixteen sideways sockets (a mismatch loads with a warning; a socket fitted with RAM counts as empty); a state
saved with another disc interface or drive count is refused until the
Hardware or Drives pane matches (the same for sideways RAM: which sockets are
RAM and their contents are in the state, in sections early in the file so a
mismatch is refused before anything changes; their contents are not counted as
firmware in the ROM CRCs). A state is taken between frames (a frame a
debugger stop left open is run to its end first), and restores cycle for
cycle. The same state without the media backs browser-refresh resume; the
shell then remounts the persisted discs without a SHIFT+BREAK or a head move,
and the tape from its start.

The state of either Master also carries ANDY, HAZEL and LYNNE and the two latches. It leaves out the clock
and the configuration, which belong to the machine and not to the program. A B+ state also carries the shadow and paged RAM, their two latches and, on the
128K, the sideways RAM.

**Save menu exports:** Snapshot `.bbcstate`, recorded tape (`.uef`, offered as `bbc-tape.uef`), PNG
screenshot and RAM `.bin` (32 KB, `bbc-b-ram-32k.bin`; 16 KB on the Model A; 128 KB on the Masters and 64 or 128 KB on the B+: main RAM, paged RAM at 0x8000, shadow RAM at 0xB000, then the sideways RAM). Disks are
saved from the Drives pane.

---

## Emulation features

| Feature | Status | Notes |
| --- | --- | --- |
| Tape turbo | ✅ | Runs flat out while the tape is being read, staying engaged across inter-block gaps; the "Turbo while loading" option in the Drives pane (`tape-turbo-load`, on by default) disables it. Not a ROM trap |
| Tape sound | ✗ | Not offered, because the hardware does not do it: the cassette input and output go only to the DIN socket and the serial ULA, and the sound amplifier is fed from the SN76489 alone, so the tape signal is never heard from the machine's own speaker (only an external recorder's speaker plays it). Descriptor sets `tapeSound: false` |
| Tape transport | ✅ | A mounted tape is armed to play and only moves while the OS switches the cassette motor relay on; play, pause, stop, rewind and seek by block are available |
| Tape recording | ✅ | `SAVE` to tape is captured and exported as UEF; verified by a SAVE then LOAD round trip in the tests |
| Palette family | ✅ | Display pane: fully saturated `pal`, or muted `measured` levels (`bbc-color-map`) |
| Border size | ✅ | None / small / normal; the border is always black and fully rendered, the setting crops it |
| Resolution layout | ✅ | 1× layout at 1× and odd scales; hi-res 512-line layout at even scales from 2× |
| Flashing colours | ✅ | Logical colours 8–15 flash between a colour and its inverse. The MOS toggles bit 0 of the Video ULA control register on its flash timer; the renderer swaps the flashing entries whenever it is set |
| SN76489 stereo and filter | ✅ | Sound pane: tone-channel stereo placement and anti-aliasing mode |
| Media persistence | ✅ | `persistMedia` is on: mounted tapes and discs survive a reload |
| Disk sounds and LEDs | ✅ | Shared floppy sound model; drive LEDs show motor, read and write; track and sector tracked per drive |
| Cassette motor, CAPS LOCK and SHIFT LOCK lamps | ✅ | Shown on the on-screen keyboard |
| Hardware scroll wrap | ✅ | The IC32 C0/C1 outputs select the address wrap amount applied when the display address passes the top of RAM |

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger (breakpoints, stepping, disassembly) | ✅ | Shared 6502 debug service ([`src/debug/m6502/`](../../src/debug/m6502/)): A, X, Y, P, SP, PC, flags N V D I Z C; memory watchpoints (read, write or either; the frame stops after the accessing instruction); step into, step over (JSR), step out; 6502 disassembly. The memory pane shows RAM as two 16 KB banks (four on the B+ and the Masters). The banks, system-variables and font panes are hidden |
| Trace | ✅ | Full (address, disassembly, registers, cycles and operand context, with interrupt entries marked and tight loops folded) and an I/O tally of the CPU's reads and writes in FC00-FEFF (FRED, JIM and SHEILA) — the shared 6502 trace engine; no ZXTrace, which is a Z80 layout; a trace stops capturing at 500,000 lines |
| Screen OCR / TEXT overlay | ✅ | Mode 7 is read directly from the 40 × 25 teletext bytes (control codes blank, mosaics blank, bit 7 dropped, the SAA5050's own characters such as ← and ½ read as such); bitmap modes are matched against the MOS font from the OS ROM (bank 15 on the Masters), including inverse video and multi-colour cells. Overlay blanks the matched cells in the framebuffer |
| BASIC tools | ✅ | BBC BASIC listing and variables panes read the tokenised program from RAM |
| Software library | ✗ | `library: false` |
| Boot disk helper | ✗ | `bootDisk: false`; disc boot is the automatic SHIFT+BREAK on mount |
| Machine-specific panes | ✅ | On-screen BBC keyboard with the acrylic strip over the speaker slots and overlay card, function keys, working BREAK key and lamps; the Master 128's and the Compact's own keyboards with keypad, lamps and badges; Hardware-pane Memory setting (B+) and Configuration restore (both Masters); Hardware-pane Disk system selector; Display-pane colour map; Sound-pane stereo and filter controls |
| MCP tools | ✅ | Generic: `run`, `step`, `step_frame`, `continue`, `registers`, `set_register`, `read_memory`, `write_memory`, `find`, `disassemble`, `breakpoint`, `delete_breakpoint`, `memory_watchpoint`, `delete_memory_watchpoint`, `symbols`, `symbols_load`, `key`, `type`, `ocr`, `screenshot`, `load` (`.ssd/.dsd/.img/.hfe/.scp` disks and `.uef/.csw` tapes), `eject` (tape or disk), `model`. `chip_state` dumps `crtc`, `ula` (control bits, the logical-to-physical palette, and the screen's mode, size and start address), `sysvia` (with the IC32 latch and fire buttons), `uservia`, `psg` (pitch and level per channel) and `adc`; the Model A has no `uservia` or `adc`, the B+ and the Master add `paging` (their two latches), and the Master `clock` (the time and the configuration). `port_in` and `port_out` report that the machine has no I/O port space (hardware is memory-mapped). `trace` and `stop_trace` work in full and portio modes. The Spectrum- and CPC-specific disk, FDC, Multiface and `frame_trace` tools do not apply, and `save` (SZX snapshot) is Spectrum-only |
| Drive count | ✅ | One or two drives, from **Drive count** in drive 0's options menu; saved, rebuilds the machine. With one drive the 8271 reports drive 1 neither ready nor at track 0 (as the DFS expects), and the 1770 ends a restore on it with a seek error |

---

## Known issues

| Issue | Affects | Severity | Notes |
| --- | --- | --- | --- |
| No teletext flash or boxed characters | Mode 7 screens that use flash (0x08/0x09) or box (0x0A/0x0B) | low | The codes are decoded without disturbing the colour, but the cell is drawn steady and unboxed. The bitmap modes' flashing colours (the ULA's flash bit) are unaffected |
| Chips are brought up to date once per instruction | A VIA, ADC or disc register read inside a 1 MHz-bus instruction | low | The CPU's wait for the 1 MHz bus is exact, but the chips are advanced after each instruction, so a read of a timer sees the count at the instruction's end rather than at the cycle of the access (a one-to-few 1 MHz count difference). The read-modify-write dummy write does reach the device |

## Not emulated

- **Tube on the Model A and the Master Compact**, which have no connector for it. With no second processor fitted, on any model, reads of the Tube window return 0x00 and writes are ignored.
- **Econet.** 0xFEA0–0xFEBF reads 0xFF and writes are ignored; DNFS therefore runs as plain DFS.
- **Speech processor.** The IC32 latch outputs that would select it are ignored.
- **Printer and user ports.** The User VIA is fitted but nothing is attached to either port (inputs read high). A printer never acknowledges, so text sent to one with `*FX5,1` and `VDU 2` waits in the MOS's printer buffer, as on a real machine with no printer plugged in.
- **RS423.** The serial ULA can select it, but nothing is attached: what the ACIA transmits is lost and nothing is received.
- **Other models.** No Master ET or Master 512.
- **Compact RS423.** The serial port option is not there.
- **MOS 3.50 and cartridges.** The Master has MOS 3.20 unless another ROM is supplied. Cartridges' ROMs can be loaded into banks 0–3, but not hardware in a cartridge.
- **ADFS discs on the B and B+.** A 1770 can read double density, but the Drives pane refuses a disc with no single-density track, on the B+ as on the B.
- **Cartridges.** No cartridge hardware.
- **Snapshots from other emulators.** Only zx84's own `.bbcstate` is read and
  written (not BeebEm's `.uefstate` or b2's states). Keys held on the host are
  not part of a state, and a disc transfer in flight when a refresh copy is
  taken loses its place (the drive is empty until the shell remounts it).
- **ADC conversion noise.** A converted value is the stick's position exactly; a real uPD7002 jitters in its low bits.
- **Tape sound.** The BBC does not play the cassette through its speaker, so nothing is offered (see Emulation features).
- **8271 and WD1770 at bitstream level.** Both controllers work on sectors decoded once at load, from HFE and SCP tracks as from sector dumps. Deleted-data marks, CRC errors, odd sector IDs and sizes, duplicate IDs and weak sectors carry over, but protections that time the track itself (gap lengths, where a sector sits relative to the index, sectors spanning both densities) are not reproduced. An ID field with a bad CRC drops its sector, and the 8271's plain READ DATA stops at a deleted mark just as READ DATA AND DELETED DATA does.

## Faithful quirks

- **Unfitted Tube reads 0x00.** The MOS presence test reads the Tube ULA and requires bit 0 clear, so an absent Tube reads 0x00 rather than the 0xFF of other unclaimed addresses.
- **1770 drive-control latch reads 0xFF.** It is a write-only register, and the DFS presence probe reads it and requires a bit set, so it must not echo what was written.
- **ROM select answers over 0xFE30–0xFE3F.** The Model B takes the ROM number from any write there; bit 7 does nothing (the B+ decodes more, see Models). A program that sets up a Master's ACCCON at 0xFE34 without looking what machine it is on therefore selects a ROM: Micro Power's *Castle Quest* writes 0x18, ROM 8, which on Acorn's four sockets is BASIC again, and the game goes on. With sideways RAM fitted it is not, and the game stops with an error.
- **`TIME$` says 1926.** MOS 3.20 puts 19 before the clock's two-digit year.
- **`TIME$` on the Compact is always the last second of 1999.** `Fri,31 Dec 1999.23:59:59` is what MOS 5.10 answers without a clock.
- **B+ latches cannot be read.** A read of 0xFE30–0xFE3F gives 0xFF. OS 2.00 sets the shadow latch with `ROR &FE34` and clears it with `LSR &FE34`: both decide bit 7 without needing the value read.
- **Model A RAM mirror.** Address line A14 is not decoded by the 16 KB of RAM, so 0x4000–0x7FFF is the same bytes as 0x0000–0x3FFF, which the video circuit sees as well.
- **Sideways RAM keeps its contents across BREAK.** Only the ROM select latch is reset, as on the real board.
- **Read-modify-write on the 1 MHz bus writes twice.** The NMOS 6502 writes the old value back before the new one; to a device that is two writes and two held cycles.
- **Video ULA aliasing.** The whole 0xFE20–0xFE2F block mirrors the two ULA registers (Acorn DFS 1.20 probes 0xFE29).
- **The 6522 timers count from power-up.** `RES` leaves the T1/T2 counters alone and does not gate the count, so software can read them for entropy or as a chip-presence check without loading them first. The Acornsoft disc loaders (Planetoid, Snapper) do exactly that: they set ACR to free-run and report "IC 69 missing / faulty" if two reads of &FE64 agree, which is how they detect an early Model A without the User VIA.
- **8K sideways ROMs mirror.** An 8 KB image such as Acorn DFS 1.20 ignores the socket's A13 line and appears in both halves of the 16 KB window.
- **Mode 7 uses a 312-line interlaced CRTC frame.** The 6845 interlace sync-and-video mode steps the raster address by two, which is how Mode 7 keeps a 50 Hz frame and its VSYNC interrupt.
- **Mode 3 and 6 character rows have two blank scanlines.** Rows are 10 scanlines tall and the last two are blanked by the ULA.
- **NMOS decimal-mode Z flag.** Z is taken from the binary result, as on the original 6502.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| [`tests/bbc-tube.test.ts`](../../tests/bbc-tube.test.ts) — the Tube ULA and the three second processor boards, from Acorn's manuals and circuits: every register, flag and interrupt, the boot ROMs, speed with refresh and writes, transfers at the documented rates, and both sides at the chip at once. `bbc-tube-roms`, `bbc-tube-cpm` and `bbc-tube-master` run Acorn's own ROMs (skipped when the cached ROMs are absent) | Tests | — |
| [`tests/snapshot/bbc-state.test.ts`](../../tests/snapshot/bbc-state.test.ts) — `.bbcstate`: synthetic firmware with a 1770 or 8271 multi-sector read, the tape, a free-running VIA timer, the SN76489, the ADC with sticks held and Mode 1 drawing all in flight; a fresh machine restored from the file matches the original's registers, cycle count, picture and whole state for 40 frames at High, Mid and Low accuracy; damaged files and another disc interface refused with the machine untouched; refresh resume with the disc remounted and no SHIFT+BREAK; a BASIC program on MOS 1.20 (skipped when the cached ROMs are absent) | Tests | — |
| [`tests/bbc-plus.test.ts`](../../tests/bbc-plus.test.ts) — the B+ against the Service Manual: paged RAM, latch decoding, which code sees the shadow RAM, the shadow screen, ROM numbers, the 128K's banks, the disc window, the 1 MHz devices, snapshots; OS 2.00 start-up lines and MODE 128 under BASIC (skipped when the cached ROMs are absent) | Tests | 2026-12-29 |
| [`tests/bbc-master.test.ts`](../../tests/bbc-master.test.ts) — the Master 128 against its manuals: ROMSEL and ACCCON, which code sees LYNNE, the devices' addresses and speeds, the clock through the System VIA, the configuration kept between sessions, the disc latch, the keypad, snapshots; MOS 3.20 start-up, `TIME$`, `*CONFIGURE` over a reset, the filing system picked for a disc, and a program saved to an ADFS disc and run (skipped when the cached ROM is absent) | Tests | 2026-12-30 |
| [`tests/bbc-compact.test.ts`](../../tests/bbc-compact.test.ts) and [`tests/i2c-eeprom.test.ts`](../../tests/i2c-eeprom.test.ts) — the Master Compact against its manuals: its banks and what is left out, the EEPROM through the System VIA and between sessions, the joystick, the discs it takes, snapshots; MOS 5.10 start-up, `*HELP` as in a photograph of a machine, `*CONFIGURE` over a reset, `ADVAL`, a blank EEPROM set up by the MOS, and a program saved to an ADFS disc and run (skipped when the cached ROM is absent) | Tests | 2026-12-30 |
| [`tests/bbc-mouse.test.ts`](../../tests/bbc-mouse.test.ts) — both mice from the program's side of the User VIA: steps, directions, buttons, pace and light, and none on the Model A | Tests | 2026-12-30 |
| AMX Mouse support ROM 2.1 on the Models B and B+ and the Master 128: `*MOUSE ON`, movement as cursor keys and the three buttons as RETURN, COPY and DELETE. AMX Art from tape on the Model B: an icon opened and a picture drawn with the mouse | Headless | 2026-12-30 |
| Master Compact software: Acorn's Welcome disc to its desktop and through a menu with the mouse, and 184 other ADFS discs started with SHIFT+BREAK, most of them magazines, utilities and public domain — all are read, and those with a menu or a program show it | Headless | 2026-12-30 |
| *Crypt Paint II* on the Compact — draws no picture or panels: its `!BOOT` points the OSCLI vector at 0xE802, which is MOS 3.20's own address (MOS 5.10's is 0xE92D), so its `*` commands are lost. It runs on the Master 128 | Headless | 2026-12-30 |
| Master 128 software: Acorn's Welcome disc and BBC PD disc 141 (ADFS), the Master *Elite* to its docked screen, the Master *Dunjunz*, *Doctor Who and the Mines of Terror*, *Baron*, *White Magic* and *XOR* — all start | Headless | 2026-12-30 |
| *Castle Quest* (a copy with Master code added) on the Model B with no sideways RAM — reaches its first screen | Headless | 2026-12-30 |
| *Castle Quest* from tape (`CastleQuest_B.hq.uef`, its own loader) — loads all its blocks and plays on the Model B. The B+ and Master load it too, but it draws wrongly there: it reads a table out of OS 1.20 at 0xC375–0xC3AC | Headless | 2026-12-30 |
| *Elite* (Acornsoft, 1984) on the B+ and Master — refuses to run, as on the real machines: its loader accepts only `INKEY(-256)` of 0 or −1 | Headless | 2026-12-30 |
| *Doctor Who and the Mines of Terror* (B+ and Master version) — runs on the B+ with 64 KB and with 128 KB; the Model B gets its "Needs a machine with OS2.0 or higher" | Headless | 2026-12-29 |
| [`tests/bbc.test.ts`](../../tests/bbc.test.ts) — registration with the `m6502` CPU family, memory map (RAM, sideways ROM, OS, write-ignoring ROM windows), two 16 KB RAM banks, boot smoke test, RAM dump export | Tests | — |
| [`tests/bbc-hardware.test.ts`](../../tests/bbc-hardware.test.ts) — SAA5050 alpha and mosaics, sheila IO decode, ROMSEL, IC32 latch, keyboard matrix, option links and CA2, sound strobe, Mode 7 half-line blending, double-height rows, scale-dependent layout, bitmap mode pixel unpacking, ULA palette decode | Tests | — |
| [`tests/bbc-dfs.test.ts`](../../tests/bbc-dfs.test.ts) — SSD/DSD parse and serialize round trip, 1770 and 8271 register access through the memory bus, drive and ROM socket exposure, NMI handshake per byte | Tests | — |
| [`tests/i8271.test.ts`](../../tests/i8271.test.ts) — 8271 registers, read and write commands, errors (not found, not ready, write-protected), interrupt, format | Tests | — |
| [`tests/cores/disc-density.test.ts`](../../tests/cores/disc-density.test.ts) — WD1770 single/double density selection and WRITE TRACK density; 8271 refusing MFM tracks, deleted-data and CRC-error results, WRITE DELETED DATA, weak sectors | Tests | — |
| [`tests/floppy/fm-track.test.ts`](../../tests/floppy/fm-track.test.ts), [`tests/floppy/hfe-v3.test.ts`](../../tests/floppy/hfe-v3.test.ts), [`tests/media/acorn-disc.test.ts`](../../tests/media/acorn-disc.test.ts) — FM track decode/encode from an IBM 3740 encoder written in the test, FM in HFE and SCP, HFE v3 opcodes, Acorn disc sniffing and save formats | Tests | — |
| [`tests/disc-formats-boot.test.ts`](../../tests/disc-formats-boot.test.ts) — a DFS disc made in the test boots identically from `.ssd`, FM `.hfe` (v1 and v3) and `.scp` on both controllers (skipped without the cached MOS, BASIC, DNFS and DFS 2.26 ROMs) | Tests | — |
| [`tests/bbc-tape.test.ts`](../../tests/bbc-tape.test.ts) — motor-gated tape, carrier detect, one interrupt for each leader, ordered byte delivery at 1200 baud, recording to UEF, RS423 ignores recording; SAVE then LOAD/LIST/RUN round trip on the real OS and BASIC ROMs (skipped when the cached ROMs are absent) | Tests | — |
| [`tests/bbc-joystick.test.ts`](../../tests/bbc-joystick.test.ts) — uPD7002 register layout and 4 ms / 10 ms conversion times from the data sheet, CB1 end-of-conversion edge, channel and fire-button wiring, proportional input; ADVAL(0), (1), (2) and (4) through MOS 1.20's OSBYTE 128 on the real ROMs (skipped when the cached ROMs are absent) | Tests | — |
| [`tests/bbc-ocr.test.ts`](../../tests/bbc-ocr.test.ts) — Mode 7 text read-back, overlay masks and framebuffer blanking, bitmap-mode OCR against the MOS font, BASIC listing provider | Tests | — |
| [`tests/bbc-accuracy.test.ts`](../../tests/bbc-accuracy.test.ts) — the four ROM sockets, a state from when BASIC was in 15; 1 MHz bus: hand-assembled loops against the in-phase (+1) and out-of-phase (+2) hold, derived by hand (LDA &FE40 = 6 cycles from cycle 0, a LDA / DEX / BNE loop settling at 10, INC &FE60 = 10, an indexed read across a page, VIA timer counts, the User VIA T1 counter already running at power-up as the Acornsoft loaders' chip check reads it); sideways RAM paging, write and read-back, bank independence, ROMSEL decode, BREAK persistence, running code from a RAM bank; Model A mirror and absent User VIA; `.bbcstate` of sideways RAM, a refused mismatch, an older state without that section, and a 0.13.0 state with its printer and RS423 sections; through MOS 1.20 and BASIC 2 (skipped without the cached ROMs): the Model A banner and HIMEM, and a 24-byte routine paging a RAM bank and reading a byte back (and reading 0 from a ROM socket). With `ZX84_BBC_RAMUTIL` set to a RAMUtil (D. Walker, 1994) ROM image and the cached 1770 DFS ROM, `*BRLOAD` loads a file from a DFS disc into a sideways RAM bank | Tests | — |
| [`tests/bbc-chips.test.ts`](../../tests/bbc-chips.test.ts) — `chip_state`: the chips offered on the Model B and Model A, a shortened Mode 2 screen at &4400 (Citadel's), the palette with flashing colours, Mode 7 at &7C00, the MOS's 100 Hz free-running T1 and VIA flags left set by a dump, the IC32 latch and fire buttons, SN76489 pitch and attenuation | Tests | — |
| [`tests/bbc-video-accuracy.test.ts`](../../tests/bbc-video-accuracy.test.ts) — a mid-scanline palette write shows from the character the beam had reached at High, from that scanline at Mid and over the whole frame at Low (the write's cycle includes the 1 MHz-bus hold); a stop mid-scanline leaves the picture as an unbroken run; the ULA flash bit swaps a flashing colour | Tests | — |
| [`tests/cores/crtc-6845-interlace.test.ts`](../../tests/cores/crtc-6845-interlace.test.ts) — 312-line frames with the Mode 7 and Mode 0 register sets | Tests | — |
| [`tests/tape/uef.test.ts`](../../tests/tape/uef.test.ts) — UEF codec, 300 baud, gzip, recorder, UEF to demodulator round trip, UEF/CSW choice by content | Tests | — |
| Oracle or real-media results | No recorded reference results. | — |
