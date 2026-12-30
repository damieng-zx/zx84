# Plan: second processors for the BBC Micro

Status: **all four phases built** (2026-12-30): the chip, the 6502 and the Z80 on the Model B,
B+ and Master 128, the 65C102 Turbo on the Master, and exact speed.

A second processor is a separate computer, with its own CPU and 64K of RAM, joined to the
BBC by one Acorn chip, the Tube ULA. The BBC becomes the "host": it keeps the keyboard,
screen, sound and discs. The language or program runs on the second CPU, the "parasite".

The design below was tried first, as a throwaway model of about 100 lines that is not in
the repo. It ran Acorn's own boot ROMs on our BBC. See [What was tried](#what-was-tried).

Each fact is tagged with where it came from: **[doc]** an Acorn document, **[rom]** read in
the ROM itself, **[measured]** reported by others from real chips, **[tried]** seen in the
throwaway model.

## Scope

| | CPU | For | Why |
| --- | --- | --- | --- |
| 1 | 6502 Second Processor: 65C02, 3 MHz | B, B+, Master | Tube Elite, faster BASIC with more memory. We have the CPU core and the ROM |
| 2 | 65C102 Co-Processor ("Turbo"), 4 MHz | Master | The same thing, faster, inside the case |
| 3 | Z80 Second Processor: Z80B, 6 MHz | B, B+, Master | CP/M 2.2. We have the core, the ROM and a CP/M disc |

**Not planned**

- **A debugger for the second CPU.** The debug panes, breakpoints and memory views go on
  showing the BBC. When the BBC is paused or stepped, the second CPU waits with it.
- **32016, 80186, ARM, 68000**: no core for any of them, and very little software.
- **Torch Z80, Cumana 68008, Casper 68000 and the 1980s 6809 boxes**: none uses Acorn's
  chip. Each has its own interface, built from 6522s or PIAs.
- **6809 on the Tube chip**: we have the core, but the only client ROM is a modern one with
  no licence stated, and there is almost no software for it.
- **The Master Compact and Model A.** The Compact has no socket for one, and its MOS 5.10 has
  only the test for a Tube, not the code to run it **[rom]**.
- **The Electron.** It needs an add-on that puts the chip at &FCE0, with its own support ROM.
  The chip and the boards written here could be used for it later.

## The Tube ULA

Eight addresses on each side: four registers, each a status byte and a data byte. A byte
written on one side is read on the other, and nothing keeps the two sides in step.

| | Host | 6502 parasite | Z80 port | Host to parasite | Parasite to host | Used for |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | &FEE0, &FEE1 | &FEF8, &FEF9 | 0, 1 | 1 byte | **24 bytes** | Characters to print; events and Escape |
| R2 | &FEE2, &FEE3 | &FEFA, &FEFB | 2, 3 | 1 byte | 1 byte | Operating system calls |
| R3 | &FEE4, &FEE5 | &FEFC, &FEFD | 4, 5 | 2 bytes | 2 bytes | Fast block transfer |
| R4 | &FEE6, &FEE7 | &FEFE, &FEFF | 6, 7 | 1 byte | 1 byte | Starting a transfer; errors |

Application Note 004 says 10 bytes in one place and 24 in another for R1. Its own diagram,
the Z80 Service Manual **[doc]** and tests on real chips **[measured]** all say 24.

**Status bits.** Bit 7 is "data is waiting for me", bit 6 "there is room for me to write".
Bits 0–5 of R1's status are the control flags, readable from both sides. On R2–R4 they read
as 1 **[doc]**.

**Control flags.** The host writes R1's status address. Bit 7 says whether to set (1) or
clear (0) the flags named by the other bits **[doc]**.

| Bit | Flag | Does |
| --- | --- | --- |
| 6 | T | As it is set, empties all the registers but for the dummy byte (see Reset). The other flags are left alone. Has to be cleared before it works again |
| 5 | P | Holds the parasite in reset |
| 4 | V | R3 works in pairs of bytes |
| 3 | M | Lets R3 raise NMI on the parasite |
| 2 | J | Lets R4 raise IRQ on the parasite |
| 1 | I | Lets R1 raise IRQ on the parasite |
| 0 | Q | Lets R4 raise IRQ on the host |

**Interrupts** **[doc]**. All are levels, cleared by dealing with the cause.

- Host IRQ: Q, and R4 has a byte for the host. The link that carries it was left open on the
  6502 box and Acorn's software does not use it. We wire it nowhere.
- Parasite IRQ: I and R1 has a byte, or J and R4 has a byte.
- Parasite NMI: M, and either R3 has data for the parasite (one byte, or two when V is set)
  or R3 to the host is empty. One byte ends the second case even in pairs: the boot ROM's
  do-nothing NMI routine writes just one **[rom]**. Both CPUs take NMI on the edge, so the line has to be seen to
  drop between transfers.
- Bit 7 of the *parasite's* R3 status is that NMI condition, not plain "data waiting".

**R3 in pairs.** "Data waiting" comes on once both bytes are in and stays on until both are
taken. "Room" comes on once it is empty and stays on until both are in **[doc]**.

**Too much and too little.** A write to a full R1 or R3 is ignored, except R1 towards the
parasite, which is overwritten, as are R2 and R4. The host is never held up **[measured]**.
Reading an empty register gives a leftover value; 0 will do, as software checks the flags.

**Reset.** The BBC's reset line (power-on and BREAK) clears every flag, empties every register,
leaves **one dummy byte in R3 towards the host**, and resets the parasite. Without the dummy
byte the parasite would take an NMI at once **[doc]**.

## The three boards

**6502 Second Processor** **[doc]** (Service Manual), **[rom]**

- 64K of RAM, all of the address space. A 4K ROM, of which only the top 2K holds anything.
- After a reset the ROM answers reads of the top 32K; writes go to the RAM
  underneath. The ROM copies itself down, then **the first access to the Tube addresses
  switches it off** until the next reset. The manual says every read comes from the ROM in this
  state, but the circuit has A15 in its chip enable, and the code uses zero page.
- The CPU runs at 3/16 MHz until then, so starting takes about a quarter of a second.
- The CPU is a **65C02**. Acorn's manual says 6502C, but Tube Elite uses CMOS-only
  instructions throughout **[tried]**, and a [photograph of the board](https://chrisacorns.computinghistory.org.uk/8bit_Upgrades/Acorn_65022ndprocFL.html)
  shows GTE's G65SC02P-1, marked 3 MHz. That part has none of Rockwell's bit instructions.
- Refresh and writes slow it to 2.70–2.92 MHz in practice **[measured]**. See
  [Settled in phase 4](#settled-in-phase-4).

**65C102 Turbo** **[doc]** (Master manuals)

- A newer design at 4 MHz (about 3.94 in practice **[measured]**), fitted inside the Master.
- The Master's ACCCON bit 4 (ITU) picks the internal Tube (1) or the external one (0).

**Z80 Second Processor** **[doc]** (Service Manual)

- 6 MHz, with one extra wait on each read of the ROM. Refresh costs nothing.
- The chip answers every I/O port, repeating every eight.
- Reset puts the 4K ROM over low memory. **An instruction fetch at &8000 or above removes it.
  A fetch from &0066 brings it back**, so that NMI works although CP/M keeps data there. The ROM
  has a jump to &FC61 there **[rom]**, which removes it again.
- IRQ puts &FE on the bus. The ROM sets IM 2 with I = &FF, so the vector is at &FFFE.

## How the host behaves

Checked in our own ROMs **[rom]**:

- OS 1.20 sets Q and tests that it reads back. OS 2.00 and MOS 3.20 are stricter: they
  clear Q, test that it is clear, then set it. All read "no Tube" when nothing is fitted.
- **The host half of the Tube software is in the disc ROM.** DFS 2.26 (shown as "TUBE HOST
  2.30") and DNFS both have it, so the Model B and B+ need a disc interface.
- The Master has it in the MOS. It looks for a Tube only if configured to. Bit 2 of CMOS
  byte 16 then says which to try first, and MOS 3.20 tries the other one if that fails.
- The long transfers have **no handshake**. The host writes a byte about every 10 µs and
  trusts the parasite to have taken the last one.

## What was tried

Our BBC, unchanged, with a throwaway chip and board around it.

| Test | Result |
| --- | --- |
| 6502 on the Model B, B+ and Master | "Acorn TUBE 6502 64K", then BASIC with `PAGE` &800 |
| BREAK, then `OLD` | The program is still there, as it should be |
| Tube Elite on the Model B, by hand and by SHIFT+BREAK | Title screen, ship turning. Not played |
| Tube Elite on the Master | The ship is right but the lettering is garbled: the game reads its letters from &C000, where MOS 3.20 has code. The Master version of the disc is right |
| Z80 on the Model B, with the CP/M disc | "Acorn CP/M 2.2", `DIR` lists the disc |
| Z80 on the Master | CP/M starts, `STAT` runs |
| Both, through the older DNFS and 8271 | Same results |

**How closely the two CPUs must keep in step.** This decides the design.

| Second CPU caught up | CP/M | Tube Elite |
| --- | --- | --- |
| After every host instruction | Works | Works |
| Every 16 host cycles (8 µs) | Works | Not tried |
| Every 32 (16 µs) | Bytes lost, does not start | Not tried |
| Every 64 or more | Bytes lost, does not start (at 128) | Bytes lost, does not start |

A Z80 at 3 MHz loses bytes too; 5.5, 6 and 12 MHz all work. The 6502 works at 2.7, 3 and 4.

**Cost.** A BBC frame takes 1.1 ms to emulate on a desktop PC. It takes 2.2 ms with a 3 MHz 6502,
2.3 ms with a 4 MHz one and 1.7 ms with the Z80, stepping after every host instruction. A frame
has 20 ms, so there is no reason to risk larger steps.

## Design

```
src/machines/bbc/second-processor/
  tube-ula.ts        the chip: registers, flags, resets, three interrupt lines
  tube-board.ts      what the boards share: the chip, and keeping time with the BBC
  tube-6502.ts       the 6502 board and the 65C102 one
  tube-z80.ts        the Z80 board
```

The chip was only ever made for Acorn, so it belongs with the machine and not in `src/cores/`.

- **Running.** `BbcMachine.tickChips(elapsed)` already runs after every host instruction. It
  gives the board the same time, in the board's own cycles, with the fraction carried over
  in whole numbers. With nothing fitted this is one null check.
- **Host access.** `readBbcIo` and `writeBbcIo` pass &FEE0–&FEFF to the chip when one is
  fitted, and the Master's versions the same when ITU agrees. The eight
  addresses repeat up to &FEFF, as only A0 to A2 reach the chip **[doc]** (circuit).
- **Reset.** `resetHardware` runs for power-on and BREAK, and pulses the chip's reset. The
  board's RAM is cleared only when it is fitted, so programs survive BREAK.
- **The CPUs** are the existing `M65C02` and `Z80`, unchanged. The Z80's ROM switch needs only
  a look at PC before each instruction.
- **Hot path.** The board holds its CPU, RAM and chip as concrete fields. The two boards share
  no interface in the inner loop; the BBC has one field for each.

**Fitting one.** One row, "Second processor", in the Peripherals pane, setting
`bbc-second-processor`, default None. It rebuilds the machine, as the disc interface does.

| Model | Choices |
| --- | --- |
| B, B+ | None, 6502 (3 MHz), Z80 (6 MHz). Shown only when a disc interface is fitted |
| Master 128 | None, 65C102 Turbo (4 MHz, internal), 6502 (external), Z80 (external) |
| A, Compact | No row |

- On the Master, fitting one also sets the Tube bits in its CMOS memory, as
  `*CONFIGURE TUBE` and `INTUBE` or `EXTUBE` would. Otherwise it would appear to do nothing.
- The boot ROM is fetched like the DFS ROM. If it cannot be loaded, the row says so and the
  BBC starts without it.
- **Snapshots** get one new section with the board's CPU, RAM, ROM switch and chip. Old
  snapshots have no such section and load as before.
- Screen reading, typing, sound and discs belong to the host and need no change.

**Starting discs.** The Z80 loads CP/M by itself at power-on, but after a plain BREAK it stops at
its `*` prompt. Opening a disc in the app does a power-on reset with SHIFT held, which should suit
both.

## ROMs and discs

| File | Size | SHA-1 | Where |
| --- | --- | --- | --- |
| 6502 boot ROM 1.10 | 4K | `338269d03cf6bfa28e09d1651c273ea53394323b` | |
| Z80 boot ROM 1.20 | 4K | `59f05c752a29863ce538de2e532c1de77bd5f0cd` | |
| 65C102 boot ROM 1.20 (part 2201,243-02) | 4K | `7dc03d3c4862159baefebf1662de7e05987ddf7b` | Rebuilt from mdfs.net's `Tube65c120`: see [Settled in phase 3](#settled-in-phase-3) |
| CP/M utilities disc | 400K | `ec4cf1810d43e0000b92943204dfd593bec883f1` | |
| Tube Elite, and the Master version | 50K, 175K | | |
| HiBASIC 3 | 16K | `99234b55fde57680e4217b72ef4ccb8fc56edeff` | Optional: gives BASIC 44K of program space instead of 30K |

- Acorn's ROMs are hosted beside the other BBC ROMs: `bbc/tube-6502-1.10.rom`,
  `bbc/tube-z80-1.20.rom` and `bbc/tube-65c102-1.20.rom`.
- No free replacement was found for the 6502 or Z80 ROM. Patched versions exist, with no
  licence stated, so we use Acorn's.
- The Z80 ROM has a known fault: long date strings are cut short. That is Acorn's, not ours.

## Phases

Each one ends with something to try in the app.

1. **The chip, and the 6502 on the Model B and B+.** Setting, ROM, reset, snapshots.
   *To try:* BASIC on the second processor, and Tube Elite.
2. **The Z80.** ROM switching and interrupts. *To try:* CP/M.
3. **The Master.** CMOS settings, the ITU bit, all three processors.
   *To try:* the Master version of Tube Elite.
4. **Exact speed.** The 6502's refresh cycles, and the pause when both sides use the
   chip at once. Compare with the published speeds.

`docs/machines/bbc-micro.md` is updated in each phase, and the changelog at release.

The Z80 comes before the Master because everything it needs is already here.

## Tests

- **The chip**, from the rules above: each depth, each flag, writes when full, the pair
  mode's stickiness, every term of each interrupt, both kinds of reset, and the dummy byte.
  Published logs from a real chip give expected values to check by. The test programs
  themselves carry no licence, so we write our own.
- **Each board**, with a small ROM of our own: when the ROM switches off and, for the Z80,
  back on; the interrupt vector; the clock ratio staying exact over many frames.
- **No drift**: a transfer at the documented 10 µs a byte loses nothing. This guards the
  stepping, which is the part most easily broken later.
- **Snapshots**: saved in the middle of a transfer, then carried on.
- **With the real ROMs**, when present: the start-up text, `PAGE`, BREAK then `OLD`, CP/M's
  `DIR`, on each model. Skipped when the ROMs are missing, as our other ROM tests are.
- **Nothing fitted**: OS 1.20, 2.00 and MOS 3.20 still start with no Tube, at the same speed.

## Settled in phase 1

- **Transfers from parasite to host**: 16K saved with `*SAVE` and loaded back has no wrong
  byte, with the 1770 and the 8271.
- **Tube Elite** docks, trades, launches, flies and fires on the B and the B+.
- **Cost**: 2.2 ms a frame in flight, as the model said.

## Settled in phase 2

- **CP/M 2.2** starts from Acorn's disc on the B with either disc interface, and on the B+.
  `DIR`, `STAT`, `DDT`, `PIP` from disc and keyboard, and a second drive work, and a program
  copied with `PIP` has the same CRC as the original.
- **The ROM answers every read** while it is in the map, not only those of low memory
  (Service Manual, 5.3).
- **An NMI routine is too slow for the 10 µs transfers**: Acorn's ROM polls for those, and
  uses NMIs only for the 24 µs and 26 µs ones. The tests cover both.
- **Cost**: 3.3 ms a frame, against 2.0 with none fitted.

## Settled in phase 3

- **Which Tube.** MOS 3.20 clears ITU when byte 16 bit 2 is set (external) and sets it when
  clear, looks, and tries the other one if there is nothing **[rom]**.
- **The options are set once**, when a board is fitted or removed, and remembered with the
  battery. After that `*CONFIGURE` is the user's.
- **The Master has its own setting**, as the Turbo cannot go on a Model B.
- **Tube Elite**, the Master version, launches, steers and fires at 3 and 4 MHz. CP/M starts.
- **The Turbo's ROM.** `Tube65c120` is the top 2K of the ROM as it stood in a running
  machine's memory: the code rewrites its own jump at &F85D (to skip the banner next time)
  and the NMI vector, and the Tube's addresses are not ROM. With &F85E back to &60, &FFFA
  to &B4, and the Tube's eight bytes and the bottom 2K &FF, it has the CRC-32 and SHA-1
  that MAME lists for Acorn's chip, so it is that chip's contents. As it comes, it starts
  with no banner.
- **The Turbo's speed.** A BASIC loop took 2.30 s against 3.06, the 4 to 3 it should be.
- **Cost**: 2.2 ms a frame in flight at 3 MHz, 2.6 at 4.

## Settled in phase 4

Times are in cycles of the board's crystal: 12 MHz for the 6502, with 4 to a CPU cycle.

- **Refresh, 6502.** One cycle in 40 when the next opcode fetch comes within a cycle of being
  asked for, 44 when it is two to five late **[doc]** (circuit). The "1 in 44" often quoted
  is the second case only.
- **Writes, 6502.** 5 crystal cycles, not 4 **[doc]** (7.5.1, figure 6).
- **Both at the chip, 6502.** The CPU's clock stops until the BBC has gone. The BBC is never
  held **[doc]** (5.3, circuit).
- **Both at the chip, Z80.** It waits if the BBC was first, and carries on if not **[doc]** (5.9).
- **The 65C102 board** has no Acorn circuit that we found. Simon Inns drew one from a board:
  refresh is one cycle in 64 on a count that never restarts, writes are not held, a read of
  its ROM waits a cycle, only a *read* of the Tube takes the ROM out, and nothing stops the CPU
  at the Tube. So it does not start slowly.
- **Speeds**, with the test program real owners used, run whole on our machines:

  | | Real **[measured]** | Here |
  | --- | --- | --- |
  | 6502, `LDA zp` | 2.922 MHz | 2.922 |
  | 6502, `STA zp` | 2.703 | 2.704 |
  | 65C102, `LDA zp` and `STA zp` | 3.939 | 3.936 |

  It times about 12 to 17 s in hundredths, so its last figure is not exact.
- **Not checked against a real board**: the length of the pause at the chip, and the 65C102's
  speed in its ROM. Nobody seems to have measured either.
- **The 10 µs rate is for polling loops only.** The 6502 test of it used an NMI routine, which
  the real one is too slow for. It now has both of Acorn's rates, as the Z80's does.
- **Cost**: about 3 to 4 ms a frame of Elite in flight, on a busy computer.

## Sources

- [Acorn Application Note 004, the Tube](https://mdfs.net/Info/Comp/Acorn/AppNotes/004)
- [6502 Second Processor Service Manual](https://chrisacorns.computinghistory.org.uk/docs/Acorn/Manuals/Acorn_65022ndprocSM.pdf)
  and [User Guide](https://chrisacorns.computinghistory.org.uk/docs/Acorn/Manuals/Acorn_65022ndprocUG.pdf)
- [Z80 Second Processor documents](https://mdfs.net/Docs/Books/Z80CoPro/), its Service Manual, and Acorn Application Note 007 (CP/M)
- [Master hardware specification](https://chrisacorns.computinghistory.org.uk/docs/Acorn/Manuals/Acorn_MasterHwSpec.pdf)
- [Tests on real Tube chips](https://stardot.org.uk/forums/viewtopic.php?t=28080) and
  [real speeds of the 6502 boards](https://github.com/rob-smallshire/beebium/issues/70)
- [The 65C102 board's circuit](https://www.domesday86.com/?p=1962), drawn by Simon Inns, and
  [its speed and the 6502's, measured](https://stardot.org.uk/forums/viewtopic.php?t=25167)
- [How Tube Elite uses the Tube](https://elite.bbcelite.com/deep_dives/6502sp_tube_communication.html)
- [Transfer timing trouble in another emulator](https://stardot.org.uk/forums/viewtopic.php?t=11672)
- [The Compact has no Tube](https://stardot.org.uk/forums/viewtopic.php?t=10381)

Other emulators were read about, not copied from. No GPL code or data is used.
