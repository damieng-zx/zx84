# Enterprise 64 and 128

A British Z80 home computer built around two custom chips: Nick, which draws
the picture from a list of per-line mode records in video RAM, and Dave, which
pages a 4 MB address space into the Z80's 64 KB and also provides sound, timers
and interrupts. zx84 emulates both models with Nick drawn a scanline at a time
in every video mode, Dave's paging, wait states, interrupts and stereo sound,
an optional EXDOS disk card, and an emulated FILE: device that runs bare EXOS
programs straight from the host.

<p align="center">
  <img src="../images/machines/enterprise.png" alt="The Enterprise 128 showing its animated EXOS copyright screen">
</p>

| | |
| --- | --- |
| **Manufacturer** | Enterprise Computers (UK) |
| **Released** | 1985 |
| **CPU** | Zilog Z80A — 4 MHz (Dave's 8 MHz input divided by two) |
| **zx84 kind** | `enterprise` — [`src/machines/enterprise/`](../../src/machines/enterprise/) |
| **Model ids** | `ep64` `ep128` — the MCP `model` target and `?model=` value |
| **Accuracy** | Per-T-state CPU with Dave's memory wait states and Nick's video-RAM slot waits; Nick drawn per scanline (256 T-states × 312 lines = 79,872 T-states per frame). No accuracy setting (`descriptor.ui.accuracy` is off) |
| **Status** | Boots EXOS 2.0/2.1 and IS-BASIC 2.1; FILE: and EXDOS loading are boot-tested against the real ROMs |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Enterprise 64 (`ep64`) | 1985 | 64 KB (segments 0xFC–0xFF) | EXOS 2.0 + IS-BASIC 2.1 cartridge (16 KB) | Nick | Dave (stereo) | FILE: device; optional EXDOS card | All RAM is Nick's video RAM, so every CPU access to it can wait for Nick |
| Enterprise 128 (`ep128`) | 1985 | 128 KB (segments 0xF8–0xFF) | EXOS 2.1 + IS-BASIC 2.1 cartridge (16 KB) | Nick | Dave (stereo) | FILE: device; optional EXDOS card | Segments 0xF8–0xFB are RAM Nick cannot see: the CPU reaches them without video waits |

Both models are one board with 64 KB or 128 KB fitted. The frame is 768 × 288
pixels with half-width pixels (pixel aspect 0.5); the border is a single Nick
colour, so the border-size setting has no effect.

### ROM sets

All system ROMs are fetched from the ROM host; there is one locale (UK). Any of
the images can be replaced from the ROM pane.

| Model | Locale | ROM pages | Source |
| --- | --- | --- | --- |
| `ep64` | UK | `enterprise/exos20.rom` then `enterprise/basic21.rom` | hosted |
| `ep128` | UK | `enterprise/exos21.rom` then `enterprise/basic21.rom` | hosted |
| EXDOS card (either model) | — | `enterprise/exdos13.rom` (EXDOS 1.3, up to 32 KB, repeated through segments 0x20–0x2F) | hosted |

The ROM pane has one system slot holding the combined image: EXOS first, then
the BASIC cartridge. EXOS occupies up to four segments from segment 0x00; the
cartridge image goes at segments 0x04–0x07. A dropped raw ROM of 32 KB, 48 KB,
64 KB or 80 KB (EXOS alone, or EXOS plus BASIC) is accepted as a system ROM only
when an Enterprise is already running, because those sizes belong to other
machines too. A 48 KB or 80 KB image is split as EXOS plus a 16 KB cartridge.

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| Z80A CPU | both | ✅ | Shared core [`src/cores/z80.ts`](../../src/cores/) |
| Nick (video) | both | ✅ | [`nick.ts`](../../src/machines/enterprise/nick.ts). Walks the line parameter table in video RAM; per-block mode, margins, data pointers and an eight-entry palette. Modes: VSYNC, pixel, low-resolution pixel, attribute, and the three character modes (256, 128 and 64 characters); colour modes of 2, 4, 16 and 256 colours; LSBALT/MSBALT and ALTIND alternative palettes; FIXBIAS (port 0x80) for palette entries 8–15; border (port 0x81). Mode 6 is not a defined mode and draws blank |
| Nick colour | both | ✅ | Fixed 256-colour DAC (3 bits red, 3 green, 2 blue); there is no palette to choose |
| Dave (sound) | both | ✅ | [`dave.ts`](../../src/machines/enterprise/dave.ts). Three tone channels with 12-bit dividers, optional 4/5/7-bit polynomial distortion, high-pass and ring modulation between channels; a noise channel clocked from a 31.25 kHz oscillator or a tone; 6-bit left and right volume per channel; DAC mode on channel 0. Stereo output |
| Dave (timers and interrupts) | both | ✅ | 1 kHz / 50 Hz / tone-driven sound interrupt, 1 Hz interrupt, INT1 from Nick's VINT; per-source enable and latch (port 0xB4). Input clock 8 MHz or 12 MHz per port 0xBF |
| Dave (memory paging) | both | ✅ | [`memory.ts`](../../src/machines/enterprise/memory.ts). Any four of 256 16 KB segments into the Z80's four pages (ports 0xB0–0xB3, readable). Empty segments read 0xFF and ignore writes; ROM segments ignore writes |
| Wait states | both | ✅ | Dave port 0xBF: wait on all non-video accesses, on M1 only, or none. Accesses to video RAM and Nick's ports wait for Nick's next free slot |
| Keyboard | both | ✅ | Ten-row active-low matrix on port 0xB5; host keys map by position onto a UK-style layout (see Tools) |
| Built-in joystick | both | ✅ | Wired into the keyboard matrix (cursor keys on row 7, fire on space); no separate device |
| Cassette interface | both | ✗ | Remote relay bits are stored; no tape deck and no tape input |
| Serial and printer ports | both | ✗ | See Not emulated |

---

## Peripherals

| Peripheral | Type | Models | Status | Notes |
| --- | --- | --- | --- | --- |
| EXDOS disk card | disk | both | ✅ | Hardware pane checkbox "EXDOS disk card", on by default. WD1770 at ports 0x10–0x13 (mirrored to 0x17), control latch (write) and status (read) at 0x18–0x1F, EXDOS 1.3 ROM. Four drives A:–D: (EXDOS formats 720 KB 3.5" disks, 9 sectors a track; other geometries mount and are up to EXDOS). Latch bit 5 selects single density. The ROM repeats across the 256 KB from segment 0x20, as the card leaves A14–A17 undecoded (A15–A17 for a 32 KB ROM). The drives follow the Sony OA-D32W: disk change set at power-on and by an eject; ready 400 ms after the motor starts and 1.6 s after a disk goes in; an empty drive reads write-protected. The WD1770 turns the motor off after 1.8 s idle, so a program that reads now and then waits for it to start again. Seeks, rotation and the data rate are not timed. Toggling it rebuilds the machine. Drives pane appears while it is fitted |
| Extension ROM sockets (×4) | ROM | both | ✅ | ROM pane, "Extension ROM 1–4". Up to 32 KB each, at segments 0x30, 0x32, 0x34, 0x36; EXOS finds a newly fitted ROM at the next reset. Empty by default. EPDOS (HFONT) and ZozoTools commands are extension ROMs: a program that calls one without it stops with "Unrecognised command string" |
| FILE: device | ROM / host files | both | ✅ | zx84's own EXOS extension ROM at segment 0x10, fitted only while files are mounted. EXOS opens, reads, creates, writes and deletes files on it; the machine traps the device's entry points and serves them from the mounted files. Names are matched case-blind, with or without extension, directory and drive parts dropped. Files a program creates are held in memory only |

**Combination rules:** disks mount only while the EXDOS card is fitted. Mounting
programs through FILE: with the card fitted also writes the same files to a
fresh disk in A: (when they fit in 112 root entries and 720 KB), because many
loaders name their next part on `DISK:`/`A:`. Mounting a disk in A: removes the
FILE: files and restarts the machine. The four extension sockets are
independent of both.

---

## Media formats

ZIP archives are offered whole to the Enterprise first (see `.zip` below).

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.com`, `.bas` | EXOS program | FILE: | ✅ | ✗ | Offered on their own, along with `.prg`, `.ep`, `.app` and `.exe`. Any file is checked by header, not extension: first byte 0, module type 2–7 (BASIC uses type 4, a program type 5) or it is refused |
| `.zip` | Multi-file program set | FILE: | ✅ | ✗ | All files mount as one set, because multi-part programs load their other parts by name. The key file is a runnable file named after the archive, else the first `.com`/`.bas`, else the first runnable file. An archive containing a disk image (`.img`, `.dsk`, `.hfe`, `.scp`) is handed to the ordinary disk path instead; one with no runnable file falls back to the standard ZIP picker |
| `.img` | Disk (raw FAT12 sector dump) | EXDOS card, drives A:–D: | ✅ | ✅ | Needs the EXDOS card fitted. Geometry from the boot sector, else from the standard file sizes (720 KB, 360 KB, 1.44 MB and others), else from the MSX media descriptor; an MSX `.img` header byte is skipped. Saved from the Drives pane as `.img` |
| `.dsk` | Disk | EXDOS card, drives A:–D: | ✅ | ✅ | A CPC-style (extended) DSK, recognised by its signature, or else a raw sector dump read as `.img`. A plain 512-byte-sector layout saves as `.img`; anything else as `.hfe` |
| `.hfe` | Disk | EXDOS card, drives A:–D: | ✅ | ✅ | HFE v1 or v3 bitstream, decoded track by track (MFM, or FM for single density). Saved back as `.hfe` (v1), only written sectors re-encoded |
| `.scp` | Disk | EXDOS card, drives A:–D: | ✅ | ◐ | SuperCard Pro flux, decoded at load. Saved as `.img` when its layout is plain, otherwise as `.hfe` |
| `.epstate` | Snapshot | Machine | ✅ | ✅ | zx84's own exact save state (see below) |

Loading a program resets the machine, fits the FILE: ROM and types `RUN "FILE:"`
at the start-up screen. Loading a disk into A: resets and starts it: nothing if
it has an `EXDOS.INI`, `RUN` of the program if it has exactly one `.COM`/`.BAS`
with an EXOS header, otherwise a `:DIR` listing (a lone IS-DOS program cannot be
run from BASIC).

Blank disks can be created in the Drives pane: 720 KB double-sided 80-track or
360 KB double-sided 40-track, pre-formatted FAT12.

**Snapshots.** `.epstate` is zx84's native save state, in the same container
as the Atari's `.a8state` (magic `ZXEP`, a CRC-32 and length checked before the
machine is touched, deflated when saved): the Z80 with its hidden MEMPTR/Q
latches and interrupt delays, all RAM and the four page registers, Nick's
registers, palette and place in the line parameter table, Dave's counters,
tone and noise channels, timebase and interrupt latches, the frame grid and
frame-buffer row, the typer if it is part-way through typing, the EXDOS card's
WD1770 down to the byte a transfer has reached, and the FILE: device's files
and open channels. A saved file also carries the disks in the drives (with
their names and write protect). The header records the CRCs of EXOS, the BASIC
cartridge, EXDOS and the four extension sockets (a different ROM is loaded
anyway, with a warning); a state from the other model asks to switch to it,
and one saved with the EXDOS card fitted or removed, or with a different number
of drives, is refused until the Hardware and Drives panes match. A state is
taken between frames (a frame a debugger stop left open is run to its end
first). The same state, without the disks, backs browser-refresh resume: the
shell puts the persisted disks back and the machine takes them without the
restart a disk in A: normally brings.

**Save menu exports:** Snapshot `.epstate`, PNG screenshot, RAM `.bin` (all
fitted RAM, 64 KB or 128 KB).

---

## Emulation features

| Feature | Status | Notes |
| --- | --- | --- |
| Bus timing | ✅ | Dave wait modes plus video-RAM waits for Nick's free slot (Nick keeps ten of every sixteen clocks for display fetch) |
| Per-scanline display | ✅ | Frame follows the line parameter table; the frame row counter restarts at the end of the VSYNC block |
| Boot turbo | ✅ | Runs flat out while the typer is driving a program or disk start (follows the "turbo while loading" setting) |
| Automatic start | ✅ | Typer presses a key at the start-up screen then types the start command; gives up after one emulated minute if the ROM never scans the keyboard |
| Media persistence | ✅ | `persistMedia` is on, so mounted disks come back after a reload |
| Disk sounds | ✅ | Fixed 3.5" drive profile; drive LEDs show motor, read and write, with track and sector |
| Frame probe indicators | ✅ | Status LEDs for keyboard, load (FILE: access), disk and sound chip |

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger (breakpoints, stepping, disassembly) | ✅ | Z80 debug service; breakpoints, step, memory and port watchpoints, registers |
| Memory pane | ✅ | Shows each 16 KB Z80 page's segment (EXOS, Cartridge, FILE: ROM, EXDOS, RAM, VRAM, empty), the wait-state mode, the line parameter table base and the border |
| Trace | ✅ | Full (address, disassembly, registers, T-states and operand context, with tight loops folded), a port I/O tally, and ZXTrace — the shared Z80 trace engine; a trace stops capturing at 500,000 lines |
| Screen OCR / TEXT overlay | ✅ | Reads character-mode text from Nick's line parameter table rather than from pixels; bitmap-mode screens return no text |
| Software library | ✗ | Not available |
| On-screen keyboard | ✗ | None; host keyboard only |
| Host keyboard | ✅ | Positional UK-style mapping onto the matrix; Alt is the Enterprise ALT key, Home is HOLD, Pause/End is STOP, Insert/Delete/Backspace map to INS/DEL/ERASE |
| Hidden panes | — | Tape, microdrive, mouse, joystick and system-variables panes are hidden |
| MCP tools | ✅ | Generic execution, register, memory, disassembly, breakpoint/watchpoint, trap, port, `key`, `type`, `ocr`, `screenshot`, `load` and `eject` tools. `type` presses characters on the typer's layer rather than by key name. No Enterprise-specific tools: the disk inspection tools (`disk_geometry`, `track_geometry`, `sector_read`, `weak`, `fdc_log`) only attach to the Spectrum +3 and CPC controllers, and nothing in the MCP toggles the EXDOS card. `chip_state` dumps `dave` (the four page registers and the segment each maps, wait states, input clock, each tone's divider, pitch, distortion, filters and volumes, the noise channel, DAC mode, the four interrupt sources with enable and latch, the keyboard row, the tape remotes), `nick` (LPT base, border and FIXBIAS by colour, where Nick is, and the line parameter table decoded from video RAM: the first blocks, the VSYNC blocks and the current one) and `fdc` while the EXDOS card is fitted (the WD1770, and the card's control latch and status in words) |
| Drive count | ✅ | One to four EXDOS drives, from **Drive count** in drive A's options menu; saved, rebuilds the machine. Unconnected units give a seek error |

---

## Known issues

None known.

## Not emulated

- **Serial port.** Port 0xB7 reads 0xFF and writes are ignored.
- **Printer port.** Port 0xB6 data writes are ignored and reads return a constant 0xFF.
- **External joystick inputs and tape input.** Port 0xB6 returns 0xFF, so nothing is attached.
- **Cassette.** No tape service; Dave's remote relay bits are stored but drive nothing.
- **Dave INT2.** The external input is unused.
- **Snapshots: the picture and what the shell does not persist.** `.epstate` does not hold the frame buffer, so rows the line parameter table does not reach keep what the target machine last drew there until something draws them (a table with a VSYNC block redraws every row each frame). A refresh restore does not carry the disks: a disk the shell does not persist (the one built in A: from FILE: programs) is gone after a reload. No other emulator's snapshot format is read or written.
- **Saving files made through FILE:.** Files a program creates on the FILE: device live in memory only and cannot be downloaded.

## Faithful quirks

- **Empty drive A: slows the boot.** With the EXDOS card fitted and no disk in A:, EXDOS waits out one read timeout before BASIC, about 1.3 seconds more than with a disk in: a WD1770 with no disk never sees an index pulse, so the read never ends by itself. `:DIR` then says "Not ready -- drive A:". Mounting any program or disk avoids it, since a disk is put in A:.
- **EXOS 2.1 can crash as it starts a program.** If an interrupt falls due in the last 500 or so T-states before the program's first instruction (0.6% of a frame), EXOS's handler overwrites its own return address on the system stack and the machine crashes. Timing decides it, so the same disk mounted the same way does the same thing each time.
- **Video RAM accesses are slower than other RAM.** The 64's RAM is all video RAM, so its CPU accesses wait for Nick; on the 128, segments 0xF8–0xFB do not.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| `tests/enterprise/enterprise-hardware.test.ts` | Nick colour byte decode, 2/4-colour pixel and attribute slots, VINT; Dave 1 kHz, 50 Hz, tone and 1 Hz interrupts and latch/enable; segment layout on the 64 and 128 and ROM write protection; the EXDOS ROM's repeats; keyboard port B5 and cursor keys on row 7; FILE: ROM signature, descriptor, traps, file open/read and EXOS header type; FAT12 blank-disk format and root directory listing | — |
| `tests/enterprise/enterprise-boot.test.ts` (real EXOS 2.1, IS-BASIC 2.1, EXDOS 1.3) | Starts IS-BASIC and evaluates `PRINT 6*7`; runs a program from FILE:; runs a program from an EXDOS disk in A:; "Not ready" on an empty A:, then a listing once a disk goes in. Skipped when the ROMs are absent from `mcp/.cache` or `EP_ROM_DIR` | — |
| `tests/enterprise/enterprise-chips.test.ts` | `chip_state`: the sections with and without the EXDOS card; page registers named by segment on the 64 and 128; the wait-state mode; a tone's pitch (divider 249 → 500 Hz), distortion, filters and volumes; the interrupt enables and the sound interrupt's source; the keyboard row; the border and FIXBIAS colours by name; a line parameter table written into video RAM; the WD1770's INTRQ left set by a dump and cleared by a status read; with EXOS 2.1 (skipped without the ROMs), its 1 Hz and VINT interrupts and its 312-line table | — |
| `tests/enterprise/exdos-formats.test.ts`, `tests/disc-formats-boot.test.ts` | Raw dumps of other geometries, MSX `.img`, CPC DSK and HFE routing; every bit of the card's control latch and status, disk change, ready timing, spin-up and motor-off, empty and unfitted drives and none selected, port mirrors, state round trip; save as `.img` or `.hfe`; a disk boots the same from `.img`, `.hfe` (v1 and v3), `.scp` and `.dsk` with the real ROMs | — |
| Enterprise software collection (1,688 zips, headless, 1,500 frames each) | 1,624 ran clean. Expected non-failures: 39 titles needing an extension-ROM BASIC, 7 IS-DOS programs that need an IS-DOS system disk, and slow Spectrum conversions that need more than 1,500 frames | 2026-10-18 |
