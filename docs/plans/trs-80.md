# Plan: Tandy TRS-80 Model I and Model III

Status: **phases 1 and 2 committed** (1b907c42), **phase 3a committed**
(97dae02f) and **phase 3b built** (uncommitted) on `feature/trs80`, in the
sibling worktree `F:/src/zx/zx84-trs80` cut from `dev` at d3955005. The Model I boots Level II to `READY` and runs typed
BASIC. Its cassette works both ways through the ROM's own CLOAD, SYSTEM and
CSAVE (`.cas`, `.wav`, and saving to `.cas`); `/CMD` and tokenised `.bas` files
load straight in; the cassette output is the beeper; and `.trs80state`
snapshots save and load. Text uses the real MCM6670P character generator. Phase
3a adds the Expansion Interface (48K, the 40 Hz clock, the FD1771 and four
drives) and JV1/JV3/DMK disks: LDOS 5.3.1 boots, lists and copies between
drives. Phase 3b adds the Model III (`trs80m3`): its ROM boots to BASIC, the
cassette works at 500 and 1500 baud, and LDOS 5.3.1 boots from a JV3
double-density disk, lists and copies. When the machine lands, this file becomes `docs/machines/trs-80.md`, written to
[`TEMPLATE.md`](../machines/TEMPLATE.md). Follow
[`docs/adding-a-machine.md`](../adding-a-machine.md) for the definition of done.

One machine kind, `trs80`, with two model ids: `trs80m1` (Model I, Level II
BASIC) and `trs80m3` (Model III). They share the keyboard matrix, the video RAM
address, the cassette port and most of the address map, so one folder holds both
and the differences live in a per-model `variants/` table. The Color Computer
(6809, MC6847) is a different machine and is out of scope; so are the Model 4
(banking, 80×24) and Level I BASIC.

Hardware facts below come from the Radio Shack *Model III Technical Reference
Manual* (1981) and the *TRS-80 Micro Computer Technical Reference Handbook*
(Model I, 2nd ed., 1982), both on archive.org, and from Tim Mann's
[disk image spec](https://www.tim-mann.org/trs80/dskspec.html). Where the
manuals' scans were unreadable, xtrs and MAME's `trs/` sources were read as
documentation only (no code copied); those facts are tagged *(emu)*. Items marked
**verify** are where the sources disagree or nothing primary was found. Settle
each one against the ROM's own behaviour before building on it.

---

## 1. The machines

| | Model I (`trs80m1`) | Model III (`trs80m3`) |
| --- | --- | --- |
| CPU | Z80 at 1.77408 MHz (10.6445 MHz ÷ 6) | Z80 at 2.02752 MHz (10.1376 MHz ÷ 5) |
| Frame | 60 Hz, 264 lines (192 active), 15.840 kHz line | 60 Hz / 264 lines or 50 Hz / 312 lines (jumper) |
| ROM | Level II, 12K at `0000–2FFF` (three 4K parts) | 14K at `0000–37FF` (8K + 4K + 2K) |
| Char gen | MCM6670P, 1K, 5×7 in a 6×12 cell, upper case only | MCM68A316E, 2K, 8×12 cell, lower case and an alternate set |
| Text | 64×16, or 32×16 (double width) | same |
| Graphics | 2×3 blocks per cell, codes `80–BF` | same |
| RAM | 4K/16K in the unit, up to 48K with the Expansion Interface | 4K/16K/48K |
| Sound | none; software toggles the cassette output | same |
| Disk | FD1771 (FM only) in the Expansion Interface | FD1793 (FM/MFM) on the motherboard |
| Cassette | 500 baud (Level II) | 500 and 1500 baud |

**50 Hz Model I: verify.** The only evidence is a modified Australian unit
(10.483 MHz crystal, 312 lines). Ship the Model I as 60 Hz only unless a
factory 50 Hz part turns up. The Model III's 50 Hz option is a documented
jumper, so it maps onto the `uk` locale.

### Memory map (both models unless noted)

| Range | Model I | Model III |
| --- | --- | --- |
| `0000–2FFF` | Level II ROM | ROM A/B |
| `3000–37DF` | unused (reads `FF`) | ROM C |
| `37E0–37E3` | read: interrupt latch (bit 7 RTC, bit 6 FDC); write: drive select | ROM C |
| `37E4` | cassette select (no-op) | ROM C |
| `37E8–37EB` | printer: write sends a byte, read returns status | printer status (`37E8–37E9`) |
| `37EC–37EF` | FD1771: command/status, track, sector, data | ROM C |
| `3800–3BFF` | keyboard (A0–A7 select rows; rows OR together) | same |
| `3C00–3FFF` | video RAM, 1K | same |
| `4000–FFFF` | RAM, as fitted | same |

On the Model III, ROM C overlays `37xx`, so a Model I program that pokes the
`37E0` latch or the 1771 directly will not work there. That is real hardware
behaviour, not a bug.

### Keyboard (`3800–3BFF`)

| Row | Address bit | Bits 0 → 7 |
| --- | --- | --- |
| 0 | A0 `3801` | `@ A B C D E F G` |
| 1 | A1 `3802` | `H I J K L M N O` |
| 2 | A2 `3804` | `P Q R S T U V W` |
| 3 | A3 `3808` | `X Y Z` (bits 3–7 unused) |
| 4 | A4 `3810` | `0 1 2 3 4 5 6 7` |
| 5 | A5 `3820` | `8 9 : ; , - . /` |
| 6 | A6 `3840` | `ENTER CLEAR BREAK ↑ ↓ ← → SPACE` |
| 7 | A7 `3880` | bit 0 SHIFT; Model III: bit 1 right SHIFT |

A read with several address bits set returns those rows ORed together; the ROM
relies on this to test "any key". The decode is a memory read in the machine's
`cpu.read` hook, so the host keyboard maps into an 8-byte row array that the hook
ORs on demand.

### Video

- **Model I:** 64 cells of 6 dots × 16 rows of 12 lines = 384×192. Video RAM
  has only seven bits fitted: bit 6 is not stored and is generated as
  `NOT(bit 5 OR bit 7)`, so a stock machine cannot show lower case.
  **Settled (4):** the MCM6670P already holds lower case at `60–7F` (the
  descenders pushed up a row), so the lowercase mod is only the extra RAM bit.
- **Model III:** 64 cells of 8 dots × 12 lines = 512×192. The character
  generator holds 256 glyphs of 8 rows: `00–7F` text, `80–BF` special
  symbols, `C0–FF` the yen sign and katakana. Port `EC` bit 3 picks which of
  the last two banks codes `C0–FF` show. **Settled (3b):** set shows the
  special symbols. The ROM sets the bit at power-up (its copy of the port at
  `4210` starts as `28`), and a US machine starts on the symbols.
- **Both:** 32-column mode (port `FF` bit 3 on the Model I, `EC` bit 2 on the
  Model III) halves the dot clock and shows only the even addresses. Codes
  `80–BF` draw a 2×3 block cell (bit 0 upper left … bit 5 lower right). On the
  Model I, bit 6 is ignored, so `C0–FF` repeat the graphics.
- **Contention:** on the Model I, a CPU access to video RAM during the active
  display wins and blanks the beam ("hash" streaks); there are no wait states.
  The Model III can instead hold the CPU in WAIT until blanking (`EC` bit 5).
  Phase 1 draws once per character row and ignores both effects. Phase 4 can add
  the Model I streaks behind the accuracy toggle.

### I/O ports

**Model I:** only port `FF` is decoded. Everything else is memory-mapped.

| Port | Write | Read |
| --- | --- | --- |
| `FF` | bits 1–0 cassette level (`00`/`11` = 0, `01` = +, `10` = −), bit 2 motor, bit 3 32-column | bit 7 cassette flip-flop, bit 6 NOT 32-column, bits 5–0 = 1 |

The cassette flip-flop is set by an input pulse and cleared by any `OUT` to
`FF`.

**Model III:**

| Port | Write | Read |
| --- | --- | --- |
| `E0` | INT mask: 0 cass-rise, 1 cass-fall, 2 RTC, 3 I/O bus, 4–6 RS-232 | INT status, same bits, **active low** |
| `E4` | NMI mask: 7 FDC INTRQ, 6 motor time-out | NMI status (0 = true): 7 INTRQ, 6 time-out, 5 reset |
| `E8–EB` | RS-232: UART (AY-3-1015) + baud generator | RS-232 status/data |
| `EC` | 1 motor, 2 32-column, 3 alt charset, 4 ext I/O, 5 video wait | clears the RTC interrupt |
| `F0–F3` | FD1793 command, track, sector, data | status, track, sector, data |
| `F4` | 0–3 drive, 4 side, 5 precomp, 6 wait, 7 MFM | — |
| `F8` | printer data | printer status: 7 busy, 6 paper out, 5 select, 4 fault |
| `FF` | bits 1–0 cassette level | 7 500-baud flip-flop, 5–1 `EC` readback, 0 1500-baud data; clears the cassette INTs |

Settled against the ROM in 3b:
- The `EC` motor bit is 1 = on: the ROM ORs in `02` to start the tape (`31E8`)
  and ANDs it out to stop (`31C7`).
- `E0` reads active low, and the IM 1 handler (`35C2`) shifts the bits out from
  bit 0: 0 cassette rise, 1 fall, 2 clock, 3 to `403D`, 4–5 RS-232, 6–7 to
  `4040`/`4043`. Which of 3 and 7 is the I/O bus is still open (xtrs says 7,
  the manual 3); nothing here raises either.
- `E4` bit 5 reads 0 while the reset button is down: the NMI handler (`3039`)
  restarts at `0000` then.
- RS-232 not fitted reads `FF` at `EA`, which is how the ROM tells (`35FC`).
- Port `FF` bits 6–1 read 1 here; the manual's table is unreadable.

### Interrupts

- **Model I:** INT is unconnected without the Expansion Interface. With it, a
  40 Hz heartbeat (25 ms) sets latch bit 7, and FDC INTRQ sets bit 6. Both go to
  INT, and the ROM runs in IM 1. NMI is the reset button only. The emulators
  disagree on acknowledgement *(emu)*: xtrs clears only the RTC bit on a latch
  read, while MAME clears everything. **Settled (phase 3a):** a latch read
  clears only the clock bit, and INTRQ stays until the FD1771's status is read
  or it gets a command. LDOS keeps its clock and does its disk I/O that way.
  The 40 Hz clock is an independent 25 ms timer counted from the CPU clock.
- **Model III:** the RTC is vertical drive ÷ 2: 30 Hz at 60 Hz, 25 Hz at 50 Hz.
  It is masked by `E0` bit 2 and cleared by reading `EC`. The cassette 1500-baud
  edges and the UART also go to INT. FDC INTRQ and the motor time-out go to NMI.
  DRQ is not an interrupt: writing `F4` with bit 6 set holds the CPU in WAIT
  until INTRQ, DRQ, reset or a ~1 ms watchdog. **Settled (3b):** the ROM runs
  IM 1 (`3455`); `0038` jumps through `4012` to the dispatcher at `35C2`. The
  boot reads its sector with `INI` after each `OUT F4,C1`, and the
  controller's INTRQ NMI ends the loop (`3502`). The clock latches only while
  enabled in the mask, and reading `EC` acknowledges it.

### Cassette

| Speed | Encoding | Leader / sync |
| --- | --- | --- |
| 250 (Level I) | as 500, at half speed | `00…` / `A5` |
| 500 (Level II, Model III "L") | 2 ms cell: clock pulse, then a second pulse 1 ms later for a 1 (pulse ≈128 µs + 128 µs *(emu)*) | 256 × `00` / `A5` |
| 1500 (Model III "H") | one square cycle per bit: 1 ≈ 376 µs, 0 ≈ 752 µs (1320–2680 Hz) | 256 × `55` / `7F` |

The Model III asks `Cass?` at power-up to choose between L and H. **Built
(3b):** the 1500-baud writer (`3335`) sends each bit as a positive half then a
negative half, so a rising edge starts every bit, and the reader (`32DA`)
times rising edges by interrupt (`E0` bit 0) against a threshold. After the
leader and sync, every byte goes out as a 0 start bit and eight bits, and the
`.cas` keeps that stream as it is. A recording is told 500 from 1500 baud by
its pulse spacing when it is saved.

**`.cas` (Tim Mann / xtrs):** the decoded bit stream, MSB first, leader and sync
included, no header. A 1500-baud file starts with `55`, and the extra 0 bit after
each byte is stored. 250- and 500-baud files both start `00…A5`, so the speed
comes from the model (500 on Level II). The codec emits pulse blocks for the
shared `TapeDeck`, and `.wav` goes through `wavToPulseBlocks` unchanged.

**`.cmd` (load module):** records of `type, len, …`.
- `01` is a load block, with `len` = data + 2, and 0, 1, 2 meaning 254, 255, 256.
- `02` is the entry address.
- `05` is the filename.
- `03–1F` are skipped. Anything else is an error.

Loading a `.cmd` writes its blocks straight into RAM and jumps to the entry
address once the ROM reaches `READY`. That needs no DOS.

### Disk

- **Model I:** an FD1771 at `37EC`, FM only. The drive select at `37E1` takes
  bits 0–3, and bit 3 also selects the side. Writes retrigger a ~2 s motor
  one-shot. Doublers (phase 4) select a 1791 for MFM:
  - **Percom:** write `FE`/`FF` to the command register.
  - **Radio Shack:** write `80`/`A0` to the sector register, with mask `E0`.
- **Model III:** an FD1793 at `F0`, FM/MFM chosen by `F4` bit 7. TRSDOS 1.3 uses
  40 tracks, one side, MFM, 18 × 256-byte sectors from 1, with the directory on
  track 17.

**1771 vs the existing `WD179x` core.** The 1771 has four data address marks
(`FB` `FA` `F9` `F8`). Write Sector picks one from command bits 1–0 (`00` FB,
`01` FA, `10` F9, `11` F8), and Read Sector reports it in status bits 6–5 as
`FB 00`, `FA 01`, `F9 10`, `F8 11`. That is what real 1771s do; the datasheet's
table has the middle two transposed (Tim Mann). TRSDOS 2.3 marks its directory
with `FA`. There is no side compare, and status bit 7 is NOT READY. Built in
phase 3a:
- `variant: '1771'` on the core: single density only (`setDensity` is
  ignored), the four marks, and INTRQ on completion for polled hosts.
- The mark rides in `DskSector.st2` with no new field: bit 6 (CM) set means F8
  or F9, and bit 7 set means the "user" mark of the pair (FA or F9). So FB = 00,
  FA = 80, F9 = C0, F8 = 40, and every existing deleted-data test still holds.
  `sectorDam`/`setSectorDam` in `disk-image.ts` read and write it.
- A master reset makes the FD1771 run RESTORE, so its status reads head loaded
  and track 0 (`0x24`, plus NOT READY with no disk) at power-up. The Level II
  ROM takes a status of `00` or `FF` as "no disk system", so a zero status would
  skip the disk boot.

### Disk images

| Format | Shape | Notes |
| --- | --- | --- |
| JV1 | no header; 10 × 256-byte sectors (0–9) per track, SSSD; size a multiple of 2560 | track 17 sectors carry DAM `FA` |
| JV3 | 2901 × 3-byte headers (track, sector, flags), WP byte at `21FF`, data from `2200`; an optional second header+data block | flags: `80` MFM, `60` DAM, `10` side, `08` CRC error, `03` size code (XOR 1 used, XOR 2 free) |
| DMK | 16-byte header (WP, tracks, track length LE, options `10` SS / `40` SD / `80` ignore density), then per track 64 IDAM pointers (bit 15 MFM) + raw bytes | FM bytes stored doubled unless option bit 6 or 7 is set; the one format that keeps copy protection. Read only: a DMK disk saves as JV3 |

Detection, in xtrs's order:
1. Byte 0 is `00`/`FF`, bytes `0C–0F` are zero and the track length is sane → DMK.
2. The file starts `00 FE` → JV1.
3. Byte `21FF` is `00`/`FF` → JV3.
4. Otherwise → JV1.

The disk model stores `encoding` per track. A DMK or JV3 track that mixes FM and
MFM sectors is rare, but the Model I doubler boot track does it. Phase 3a leaves
such a track's encoding undefined, so either density reads it. A per-sector
encoding or the retained-bitstream path HFE uses can wait for a real disk that
needs it.

JV1 images shorter than 40 tracks (LDOS's second disk is 32) are padded with
formatted (`E5`) tracks when read, so a DOS that writes past the image's end
finds sectors there; trailing blank tracks are trimmed again on save. A disk
saves as JV1 while JV1 can describe it, and as JV3 otherwise.

---

## 2. What already exists

| Need | Existing code | Reusable as-is? |
| --- | --- | --- |
| Z80 core, debugger, trace, disassembler | `src/cores/z80.ts`, `src/debug/z80/` | ✅ |
| Frame loop, pacing, beeper mixing | `Z80MachineBase`, `AudioMixer` | ✅ (cassette-out toggling is a beeper, as on the Ace) |
| Pulse tape deck, `.wav` input, loader detection | `src/media/tape/tap.ts` (`TapeDeck`, `PulsesBlock`), `wav.ts`, `loader-detector.ts` | ✅ |
| FD1793 | `src/cores/wd179x.ts` | ✅ (FM via the `/DDEN` input, polled or `onInterrupt`) |
| FD1771 | `src/cores/wd179x.ts` | ◐ needs a 1771 variant: four DAMs, record-type status, no side compare |
| Disk image model | `src/media/floppy/disk-image.ts` | ◐ per-track FM/MFM is there; per-sector DAM needs adding |
| Floppy sound, disk-state helpers | `floppy-sound.ts`, `disk-state.ts` | ✅ |
| Microsoft BASIC lister | `src/basic/msx-basic-parser.ts` | ◐ same lineage, but Level II tokens differ; a TRS-80 token table is needed |
| Mono display, OCR plumbing | `src/ocr/ocr.ts`; the Ace's `src/ocr/jupiter-ace.ts` is the closest model | ✅ the screen is plain character codes |
| Simplest Z80 template | `src/machines/jupiter-ace/` (≈2K lines incl. services/UI) | — copy the shape, not the code |

The Model I's Expansion Interface, its 7-bit video RAM quirk and the Model III's
interrupt/NMI glue are all TRS-80 custom logic, so they live in the machine
folder. No new core is needed except the 1771 variant. The Model III's UART
(AY-3-1015) is commodity silicon, but nothing needs it until RS-232 is wanted,
which is not in this plan.

---

## 3. Phases

Each phase ends with `pnpm exec tsc --noEmit`, `pnpm exec vitest run` and
`pnpm run depcheck` green, plus a boot check through the MCP (`screenshot`/`ocr`).

### Phase 1: the Model I boots to `READY`

- `src/machines/trs80/`:
  - `models.ts`: `trs80m1`, `trs80m3`, `isTrs80Model`.
  - `constants.ts`: clocks, lines, cell sizes.
  - `variants/`: the per-model table.
  - `memory.ts`: ROM, the unused `3000–37DF` area, RAM size.
  - `keyboard.ts`: the row array and the ORing read.
  - `video.ts`: 64/32 columns, the 7-bit RAM rule, block graphics, the char ROM.
  - `io.ts`: port `FF` and the `cpu.read`/`cpu.write` hooks for `37xx`/`38xx`/`3Cxx`.
  - `trs80-machine.ts`, `descriptor.ts`, `services/` (media, roms, input, probe, inspect).
- Registered in `registry.ts`, `models.ts` and `src/ui/machine-ui.ts`.
- ROM sources: `trs80/level2.rom` (12K) + `trs80/mcm6670p.rom` (1K) on R2.
- Visible: `MEMORY SIZE?` → `RADIO SHACK LEVEL II BASIC` → `READY`. Typing works
  and OCR reads the screen.
- Tests:
  - keyboard row ORing (`3803` returns rows 0|1);
  - the bit-6 rule (`20` → `20`, `00` → `40`, `80` → `80`);
  - the block-graphics cell layout;
  - port `FF` flip-flop set and clear.

### Phase 2: cassette, programs and sound

- `src/media/tape/trs80-cas.ts`: `.cas` → pulse blocks at 250/500/1500 baud, and
  a block lister for the tape pane (SYSTEM, BASIC and Level I layouts). It needs
  a decode round-trip test against hand-built bit streams.
- `.cmd` loader (instant: parse records, poke RAM, jump to the entry address)
  and a `.bas` tokenised-program loader.
- The cassette output bit as the beeper, so game sound is heard.
- Tape save: record port `FF` writes into a `.cas`.
- Snapshots: `.trs80state` (zx84's own; there is no widely used TRS-80 snapshot
  format worth matching).
- Visible: `CLOAD` and `SYSTEM` load real `.cas` games; `.cmd` drops boot straight in.

What was built, and what was learned on the way:

- 500 baud only for now: 250 baud (Level I) and 1500 baud (Model III) wait for
  those ROMs. A 1500-baud `.cas` is refused on the Model I with a message.
- `.cas` playback uses the bit timing the ROM's own CSAVE writes, measured off
  port `FF`: clocks 3570 T apart, data 1780 T after its clock, ~130 T more
  between bytes and ~2020 T more after the sync byte. Exact 2 ms cells do
  **not** load with CLOAD: it runs NEW between the sync byte and the first
  `D3`, comes back to its bit loop ~950 T after the clock, and its own latch
  clear wipes the data pulse. The pause after the sync byte is what real tapes
  have and what the ROM relies on.
- The input flip-flop sets as the signal swings negative (MAME does the same).
  The deck carries the positive swing high, so the latch sets on a falling edge,
  which is also where the WAV reader's Schmitt trigger falls.
- The motor relay (port `FF` bit 2) drives the deck: closing it releases a
  freshly mounted tape, opening it pauses. A user stop or pause holds against
  the relay until Play. Tape turbo runs while the relay is closed and the deck
  moves.
- Programs load the way a user would get them in: reset, ENTER at MEMORY SIZE?,
  then poke once BASIC says READY. `/CMD` jumps to its entry; `.bas` is
  relinked at TXTTAB (`40A4`) and VARTAB/ARYTAB/STREND (`40F9/B/D`) set past its
  end, then the user types RUN. A `/CMD` that loads outside `3C00–7FFF` is
  refused (DOS utilities aimed at 3000h or 5200h with a DOS present); since 3a,
  RAM runs to `FFFF` when the Expansion Interface is in.
- Text `.bas` listings are refused with a hint to paste them instead.
- Not yet verified against real software: no TRS-80 game `.cas`/`.cmd` is in
  the local collection. The ROM's own CSAVE output, read back as `.cas` and as
  a rendered `.wav`, and spec-built SYSTEM tapes and `/CMD` files, all load.

### Phase 3: Model III, disks

Split in two. **3a (built, uncommitted): Model I disks.**
- `expansion.ts`: the Expansion Interface: 48K RAM, the `37E0` latch, the 40 Hz
  clock, drive select and the FD1771 at `37EC`. It plugs itself in when a disk
  goes in a drive or a `/CMD` needs RAM above `7FFF`; that power-cycles the
  machine so the ROM boots drive :0.
- With the interface and no disk, the ROM waits for a boot sector for ever, so
  power-up holds BREAK until the ROM reads the keyboard's row 6 (`068B`, about
  five frames in), with a 30-frame fallback.
- Four drives `:0`–`:3`, the drive LEDs and floppy sound, `.dsk`/`.jv1`/`.jv3`/
  `.dmk`, and snapshots that carry the disks.
- Verified with LDOS 5.3.1 (`ld1-531.dsk`, `ld1x-531.dsk`): boot, `DIR`, and
  `COPY` to drive :1. The test is `tests/trs80/trs80-disk.test.ts`.
- Not tried yet: TRSDOS 2.3, a DMK copy-protected title, and a browser check.

**3b (built, uncommitted): the Model III.**
- `variants.ts` holds what differs per model (clock, line, cell width, ROM and
  character generator sizes, RAM, ROM sources); `model3-board.ts` holds ports
  `E0`/`E4`/`EC`/`F0–F4`/`F8`, the clock, the NMI gate and the FD1793.
- 14K ROM with `37E8–37E9` the printer status, 8-bit video RAM, 48K, the 2K
  character generator in 8×12 cells.
- The drives are an option, as on the Model I: until a disk goes in, `F0–F3`
  read `FF` and the ROM goes straight to `Cass?`. With them fitted and drive
  :0 empty, BREAK is held at power-up, or the ROM asks `Diskette?`.
- Verified with the real ROM: BASIC with 48K, 30 clock interrupts a second,
  CSAVE/CLOAD at both speeds, and LDOS 5.3.1 (`ld3-531.dsk`, JV3 MFM): boot,
  `DIR`, `COPY`, a snapshot round trip. Tests: `tests/trs80/trs80-model3.test.ts`.
- Not yet: TRSDOS 1.3, the motor time-out NMI against a DOS that uses it, a
  browser check, and the right SHIFT key (row 7 bit 1).

The original 3b brief:

- The Model III variant:
  - 14K ROM and 2K char ROM;
  - ports `E0`/`E4`/`EC`/`F4`/`F8`;
  - RTC on vertical ÷ 2, the INT/NMI masks;
  - 8×12 cells with lower case and the alternate set;
  - 500/1500-baud cassette with the edge interrupts.
- The FD1793 on `F0–F3`, INTRQ → NMI, and the `F4` WAIT handshake. With no byte
  clock in the polled core, an `IN` from `F3` while WAIT is armed just completes
  at once.
- The Model I Expansion Interface: a RAM option (16K/32K extra), the `37E0`
  latch, the 40 Hz heartbeat and the 1771 at `37EC`.
- `src/media/floppy/trs80-jv.ts` (JV1, JV3) and `dmk.ts` (DMK), plus detection
  in `disk-detect.ts`. These are the only edits outside the machine folder,
  alongside the 1771 variant in `wd179x.ts` and the DAM field in `disk-image.ts`.
- Visible: TRSDOS 2.3 (Model I, JV1) and TRSDOS 1.3 / LDOS (Model III, JV3)
  boot, `DIR` lists, a BASIC program saves and reloads, and a DMK copy-protected
  title boots.

### Phase 4: tools and polish

**Done so far (4a):**
- The BASIC lister and variables pane (`src/basic/trs80-basic-parser.ts`).
  Level II, Model III and Disk BASIC share a layout: 40A4 program, 40F9
  variables, 40FB arrays, 40FD end. Only keywords are tokenised (80-FB, the
  table at 1650 in both ROMs); ELSE is stored `:ELSE` and `'` as `:REM'`.
  Variable names are stored second letter first; numbers are Microsoft binary
  format, printed to 6 (single) or 16 (double) digits.
- Hardware pane (`options.ts`, `ui/hardware-section.tsx`): RAM (Model I 4K,
  16K, 32K, 48K, the last two in the Expansion Interface; Model III 16K, 32K,
  48K), the Expansion Interface or Model III disk drives, the lowercase mod,
  and the LDOS system disk.
- The field rate: the machine never set `frameHz`, so the browser paced it at
  the 50 Hz default. It is now the CPU clock over a frame, 60 Hz.
- Beam log: already worked (the all-machines beam test covers it).
- The on-screen keyboard (4b, `ui/keyboard/`): both faces measured from
  photographs (Deskthority's Model I, Homecomputermuseum's Model III). The
  main blocks are the same; the Model III's keypad is level with the main
  rows and it has the orange RESET (an unmasked NMI with E4 bit 5 reading 0;
  the ROM restarts and memory survives). The Model III's right SHIFT is its
  own cell, row 7 bit 1, and its ROM reads it.
- **Not done: Model III 50 Hz.** No source gives the 50 Hz line count or what
  the jumper changes (48k.ca's beam-timing notes measured 60 Hz only), so it
  waits for the Technical Reference or a measurement.

- The Level II BASIC lister and variables pane (`src/basic/trs80-basic-parser.ts`).
- Hardware pane:
  - RAM size;
  - Expansion Interface on/off;
  - lowercase mod;
  - doubler (Percom / Radio Shack);
  - Model III 50 Hz.
- The on-screen keyboard: Model I and Model III faces.
- Model I video "hash" streaks behind the accuracy toggle. **Done:** the
  Display pane's High / Low (`accuracy: 'snow'`), video.ts `Trs80VideoHash`.
- Beam log support.
- The machine sheet `docs/machines/trs-80.md`, with screen and keyboard images
  through `tools/machine-images.ts`, and the README row.

---

## 4. Open questions

1. **ROMs.** The Level II and Model III ROMs and both character generators have
   to come from your own dumps before phase 1 can boot. They then go up to R2
   under `roms/trs80/`.
2. **Model ids.** `trs80m1` / `trs80m3` under kind `trs80`, shown in the model
   menu as "TRS-80 Model I" and "TRS-80 Model III". Should they sit with the US
   machines or be grouped as Tandy?
3. **System-80 / Video Genie.** The EACA clone is a 50 Hz Model I with its own
   ROM and a built-in cassette. It would be a cheap third model after phase 2 if
   wanted.
4. **Model 4.** Deliberately out: memory banking, 80×24, a 4 MHz mode and a
   different boot ROM path. Revisit once the Model III is solid.
