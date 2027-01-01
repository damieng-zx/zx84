# Sinclair ZX Spectrum

Sinclair's Z80 home computer and the Amstrad-era models that followed it. zx84
emulates the whole family from the 16K to the +3, with the Ferranti ULA and the
Amstrad gate array modelled separately, and most of the period disk, ROM and
input add-ons.

<p align="center">
  <img src="../images/machines/zx-spectrum.png" alt="The ZX Spectrum 48K at its © 1982 copyright prompt"><br>
  <img src="../images/machines/zx-spectrum-keyboard.png" alt="The 48K rubber membrane keyboard, every cap carrying its keyword and symbol legends">
</p>

| | |
| --- | --- |
| **Manufacturer** | Sinclair Research (16K–128K); Amstrad (+2, +2A, +3). Spanish models by Investrónica |
| **Released** | 1982–1987 |
| **CPU** | Zilog Z80A — 3.5 MHz (16K/48K), 3.5469 MHz (128K-class) |
| **zx84 kind** | `spectrum` — [`src/machines/spectrum/`](../../src/machines/spectrum/) |
| **Model ids** | `zx16k` `zx48k` `zx128k` `zx128kplus2` `zx128kplus2a` `zx128kplus3` — the MCP `model` target and `?model=` value. The earlier ids (`48k`, `128k`, `+2`, `+2A`, `+3`, URL spelling `plus2a`) still work in a URL and for `--model` |
| **Accuracy** | Per-T-state CPU and contention; scanline display with mid-line (rainbow) rendering |
| **Status** | Mature — passes azesmbog's ULA timing tests on 48K, 128K and +3 |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 16K (`zx16k`) | 1982 | 16 KB | 16 KB | Ferranti ULA | Beeper | Cassette | Upper 32 KB unfitted: reads 0xFF, writes dropped |
| 48K (`zx48k`) | 1982 | 48 KB | 16 KB | Ferranti ULA | Beeper | Cassette | 224 T/line × 312 lines = 69,888 T/frame |
| 128K (`zx128k`) | 1985 | 128 KB | 32 KB (2 pages) | Ferranti ULA | Beeper + AY-3-8912 | Cassette | 7FFD paging; 228 T/line × 311 lines = 70,908 T/frame |
| +2 (`zx128kplus2`) | 1986 | 128 KB | 32 KB (2 pages) | Ferranti ULA | Beeper + AY-3-8912 | Built-in cassette | Same board design as the 128K, Amstrad ROM |
| +2A (`zx128kplus2a`) | 1987 | 128 KB | 64 KB (4 pages) | Amstrad gate array | Beeper + AY-3-8912 | Built-in cassette | 1FFD paging incl. special all-RAM modes |
| +3 (`zx128kplus3`) | 1987 | 128 KB | 64 KB (4 pages) | Amstrad gate array | Beeper + AY-3-8912 | 3" floppy (uPD765A) + cassette | +3DOS v4.1 |

### ROM sets

All system ROMs are hosted; any page can be replaced from the ROM pane. A
non-UK locale falls back to the UK set when no ROM exists for it.

| Model | UK | Spanish (`es`) | French (`fr`) |
| --- | --- | --- | --- |
| 16K / 48K | `48.rom` | 48K only | — |
| 128K | `128-0/1.rom` | ✅ | — |
| +2 | `plus2-0/1.rom` | ✅ | ✅ |
| +2A / +3 | `plus3-41-0…3.rom` | ✅ | — |

The Spanish 128K has no boot menu: it starts in 128 BASIC, so library tapes are
started by typing `LOAD ""` there.

Dropping a raw ROM image picks the model by size: 16 KB → 48K, 32 KB → 128K,
64 KB → +2A (the current model is kept when it is already that class).

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| Z80A CPU | all | ✅ | Shared core [`src/cores/`](../../src/cores/); M1 refresh cycle never contended (per azesmbog) |
| Ferranti ULA | 16K, 48K, 128K, +2 | ✅ | Display, border, beeper, EAR/MIC, keyboard. Contention pattern 6,5,4,3,2,1,0,0 |
| Amstrad gate array | +2A, +3 | ✅ | Contention pattern 1,0,7,6,5,4,3,2 for 129T of each display line; banks 4–7 contended |
| Memory contention | all | ✅ | 48K: 0x4000–0x7FFF. 128K/+2: odd banks. +2A/+3: banks 4–7 |
| Floating bus | all | ✅ | Ferranti: any unattached port, first pixel byte at T14338 (48K) or T14364 (128K/+2). +2A/+3: only `0000 xxxx xxxx xx01` ports while paging is unlocked, first pixel byte at T14367; bit 0 reads 1, and between fetches and through the borders it holds the last byte moved to or from contended memory by the gate array or the CPU (opcode fetches, reads and writes) |
| Frame interrupt | all | ✅ | INT stays low for its full pulse (32T; 36T on the 128K/+2) even after the CPU accepts it, so a very short handler is entered twice |
| 128K paging (7FFD) | 128K-class | ✅ | Bank, screen, ROM select, lock bit. On the 128K/+2 a read of the port pages too, latching the byte on the bus |
| +2A/+3 paging (1FFD) | +2A, +3 | ✅ | 4-page ROM select and the special RAM configurations |
| AY-3-8912 | 128K-class | ✅ | Stereo placement (ABC by default), anti-aliasing filter, DC block, beeper/AY mix |
| Beeper / EAR / MIC | all | ✅ | Speaker level mixed from EAR and MIC through the ULA's two resistor paths |
| Board issue (port FE bit 6) | all | ✅ | What `IN 0xFE` bit 6 reads back after an `OUT` with no tape signal, per the ULA pin-28 measurements: 16K/48K can be fitted as **Issue 1/2** (bit 6 follows OUT bit 3 or bit 4) or **Issue 3** (bit 4 alone, the default), chosen in the Hardware pane and saved; 128K and +2 behave as Issue 3; +2A/+3 always read 0 with no signal. A playing tape overrides all of them |
| Keyboard matrix | all | ✅ | Host keyboard mapping plus on-screen keyboards (rubber-key and +2/+3 legends) |
| Cassette interface | all | ✅ | Pulse-level playback, and recording of what `SAVE` (or any saver) writes to MIC |
| uPD765A FDC + 3" drives | +3 | ✅ | Drives A:/B:, weak-sector copies, protection-correct status bits |

---

## Peripherals

| Peripheral | Type | Models | Status | Notes |
| --- | --- | --- | --- | --- |
| Kempston joystick | Input | all | ✅ | Port `xxx0 0000`; physical gamepads and touch D-pad |
| Cursor / Sinclair 1 / Sinclair 2 joystick | Input | all | ✅ | Keyboard-mapped (Cursor also holds Caps Shift) |
| Kempston mouse | Input | all | ✅ | Ports FADF / FBDF / FFDF |
| AMX mouse | Input | all | ✅ | Z80 PIO with IM2 interrupts spread across the frame |
| Magnum Light Phaser, AUX socket | Input | 128K, +2, +2A, +3, Pentagon, Scorpion | ✅ | AY register 14: bit 5 low while the trigger is pulled, bit 4 high on light. The 128K version of the Cheetah Defender uses the same socket. Plugged in from the Peripherals pane; the pointer aims it |
| Magnum Light Phaser, tape socket | Input | all but the Timex models | ✅ | Port FE bit 6: low while the trigger is pulled, high on light. A playing tape takes the socket |
| Cheetah Defender, joystick port | Input | all but the Timex models | ✅ | Port 1F: bit 3 low while the trigger is pulled, bit 4 high on light, the rest 0. Takes the place of a Kempston joystick |
| MHT Gunstick, Sinclair joystick port | Input | all but the Timex models | ✅ | Port EFFE: bit 2 low on light (joystick 1's down), bit 0 low while the trigger is pulled. No Kempston joystick answers port 1F while it is in, as three of the games would use that instead |
| MHT Gunstick, Kempston interface | Input | all but the Timex models | ✅ | Port 1F: bit 2 high on light, bit 4 high while the trigger is pulled |
| dk'tronics light pen, expansion port | Input | all but the Timex models | ✅ | Port 3F (any with A6 low): bit 0 low on light. For the version 4 software. No switch: a key does the picking |
| dk'tronics light pen, EAR socket | Input | all but the Timex models | ✅ | The first model, with a knob on its box: port FE bit 6, low on light. For the MK2/3 software. A playing tape takes the socket |
| Multiface 1 / 128 / 3 | ROM + RAM / NMI | 48K / 128K, +2 / +2A, +3 | ✅ | Variant picked by model; NMI button in the Hardware pane |
| ZX Interface 2 | Cartridge | 16K, 48K | ✅ | 16 KB ROM cartridge replaces the internal ROM; writes ignored |
| ZX Interface 1 + Microdrives | Storage | 48K, 128K, +2 | ◐ | Shadow ROM and up to 8 Microdrives work; RS-232 and ZX Net stubbed |
| MGT +D | Disk | 48K, 128K, +2 | ◐ | WD1772, G+DOS, drives C:/D:, read-write and format; printer port not implemented |
| Beta Disk (TR-DOS) | Disk | 48K, 128K, +2 | ✅ | WD1793, auto-paging at 0x3D00–0x3DFF, drives A:/B: |
| VTX-5000 | Viewdata modem | 48K | ◐ | 8 KB ROM and 8251 USART; no network connection behind it |
| Cheetah SpecDrum | Sound (DAC) | all | ✅ | Write-only 8-bit ZN428E DAC on port 0xDF (high byte ignored); needs no ROM; own volume slider in the Sound pane |
| SAA1099 sound card | Sound (six-channel stereo) | all | ✅ | The SAM Coupé's sound chip, as on the [ZXM-SoundCard](http://micklab.ru/My%20Soundcard/ZXMSoundCard.htm): register select on 0x01FF, data on 0x00FF, its own 8 MHz crystal. After a reset the chip is silent until software sends 0xF6 to 0xFFFD; 0xFE stops it again. Needs no ROM; off by default; own volume slider in the Sound pane. The card's two AY-compatible chips are not emulated, and the chip's state is not kept in snapshots |
| ULAplus | Video (64-colour palette) | all | ✅ | Register port 0xBF3B, data port 0xFF3B (both fully decoded); 64 G3R3B2 entries in four CLUTs picked by FLASH/BRIGHT, border from entry 8 + n, Timex hi-res from 24-31. Needs no ROM; off by default. Reset turns the palette off and keeps the entries. The optional Timex modes on non-Timex models and the ZX-Uno Radastan mode are not implemented (see `docs/plans/ula-plus-graphics.md`) |
| Currah µSpeech | Speech synthesiser | 16K, 48K, 128K, +2 | ✅ | SP0256-AL2 allophone chip (`src/cores/sp0256.ts`) behind a 2 KB ROM that any access to 0x0038 (fetch, read, write, IN or OUT) switches in or out; `LET s$="…"` speaks. Registers at 0x1000–0x1FFF (status/allophone) and 0x3000–0x3FFF (pitch, by address bit 0), for memory and port cycles alike; needs `currah-uspeech.rom` and `sp0256-al2.rom` on the ROM host. Reset drops the unit out. On a 128K/+2 its ROM leaves the menu for the 48K editor, so auto-loading starts those in 48 BASIC with paging unlocked. With a +D fitted too, the +D waits for its interrupt routine to finish |

**Light guns:** the bits come from the games' own code. The sensor sees 7 × 11
pixels of the frame buffer round the aim point and answers three scan lines
after the beam lights them. Missile Ground Zero's column sums need that delay;
the size of the spot and the brightness it takes for light are assumptions. The
gun sees nothing in turbo, which draws no picture, and while one is plugged in
the display is drawn at High accuracy. Missile Ground Zero still puts its
explosions about ten lines above the aim point.

**Gunstick:** its light line stays on for 16 scan lines, as Target Plus wants at least 12;
anything past that is an assumption. All nine of its tape games load and react to it.
Shooting Range times the beam to a character square, and its loop only keeps step on a
+2A or +3: on a 128K or +2 its shots mostly miss.

**Light pens:** the ports, bits and senses come from the code on dk'tronics' own
tapes. The spot is 7 × 7 pixels, and any lit pixel on a line of it is enough. The
expansion port pen answers at once and the EAR pen 18 lines late, the values that
put v4.0 and MK2/3 (48K versions) within a line of the aim point at their factory
timing. The knob on the EAR pen's box is not modelled, so the 16K MK2/3 program,
whose timing loop runs in contended memory, reads 5 lines high; the 16K v4.0 reads
2 lines high, which its calibration keys 1 and Q can correct. Some copies of the
first program were changed to look for the opposite level (light = high) and do not
work with either pen.

**Combination rules:** Interface 1, MGT +D and Beta Disk all overlay slot 0 and
cannot be fitted together; Beta Disk wins when more than one is enabled. The +D
is also excluded from the +2A/+3, which have their own FDC and a different
paging scheme. The SAA1099 card and the VTX-5000 both answer port 0xFF, so fitting one
removes the other.

---

## Media formats

ZIP archives are unpacked and their contents routed as below.

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.szx` | Snapshot | Machine | ✅ | ✅ | Preferred save format. The KEYB block's Issue 2 flag (16K/48K only) and SPCR's last write to port FE are read and written; a file with no KEYB block leaves the board alone. The PLTT block (ULAplus) is written when ULAplus is fitted; loading one that shows the palette in use fits ULAplus |
| `.z80` | Snapshot | Machine | ✅ | ✅ | v1–v3. Byte 29 bit 2 (Issue 2 emulation) is read and written for 48K-class snapshots |
| `.sna` | Snapshot | Machine | ✅ | ✗ | 48K and 128K variants |
| `.sp` | Snapshot | Machine | ✅ | ✗ | |
| `.rzx` | Input recording | Machine | ✅ | ✗ | Playback only. Loads the embedded `.z80`/`.szx`/`.sna` snapshot, then replays the recorded port reads frame by frame, each frame ending on its opcode-fetch count. Later parts with their own snapshots are loaded as they come. A frame that reads a different number of ports than recorded ends playback as out of sync; at the end, or on clicking the RZX indicator, the machine carries on under your control. Encrypted (competition) recordings and external snapshot files are refused |
| `.tap` | Tape | Tape deck | ✅ | ✗ | |
| `.tzx` / `.cdt` | Tape | Tape deck | ✅ | ✅ | Turbo and custom loaders at pulse level. Save is a recording of what the machine wrote to MIC since the last reset, not a re-save of the mounted tape: ROM-speed blocks become standard blocks (0x10), or turbo blocks (0x11) with the measured timings when the leader length or a partial last byte differs from the ROM's; anything else that starts with a pilot tone (a turbo saver) is kept as exact pulse widths (CSW block 0x18); clicks and sound with no pilot are dropped. Named after the first header, else `spectrum-tape.tzx` |
| `.csw` | Tape | Tape deck | ✅ | ✗ | Sampled tape |
| `.dsk` | Disk | +3 drives | ✅ | ✅ | Standard and extended DSK |
| `.hfe` | Disk | +3, +D, Beta | ✅ | ✅ | HFE v1 or v3 bitstream (v3 weak `RAND` bytes become weak sectors); only changed sectors rewritten, so protection is preserved. Saved back as v1 |
| `.scp` | Disk | +3, +D, Beta | ✅ | ✗ | Flux images; weak sectors recovered from repeated revolutions |
| `.mgt` / `.img` | Disk | MGT +D | ✅ | ✅ | Saved as `.mgt` |
| `.trd` / `.scl` | Disk | Beta Disk | ✅ | ✅ | Saved in the same format it was loaded in. Opened with Load or by drag-and-drop it also runs through TR-DOS (`RUN` once TR-DOS is entered) |
| `.mdr` / `.mdv` | Microdrive cartridge | Interface 1 | ✅ | ✅ | Saved as `.mdr`, write-protect flag kept |
| `.rom` | Cartridge | Interface 2 | ✅ | — | 16K/48K only |

Blank disks can be created for the +3 (DSK or HFE), +D (800K MGT or HFE) and
Beta Disk.

**Save menu exports:** SZX snapshot, Z80 snapshot, Saved tape (`.tzx`), PNG
screenshot, `.scr` screen dump, RAM `.bin`. Models with an attribute per 8×1 line
in hardware (the Timex Computer 2048, the Pentagon 1024's multicolour) also offer a
multicolour `.mlt` and write the larger `.scr` sizes; see the
[Timex Computer 2048](timex-computer-2048.md) page for the layouts. While the
ULAplus palette is on, the `.scr` carries its 64 palette bytes too (6976, 12352 or
12353 bytes), and library thumbnails of those sizes are drawn in their palette.

---

## Emulation features

| Feature | Status | Notes |
| --- | --- | --- |
| T-state contention | ✅ | Per-model patterns and contended regions (see Built-in hardware) |
| Rainbow / multicolour rendering | ✅ | High accuracy draws up to the beam before a picture change or sensor read and at a debugger stop. Mid draws whole scanlines and low draws once per frame. Border colours change on 8-pixel cells. On the 48K and 128K/+2 each cell takes the colour set 1T before it is shown |
| Border size | ✅ | None / small (24px) / normal (48px) |
| Fast ROM loading | ✅ | Traps LD-BYTES when the 48K BASIC ROM is paged in; falls back to real-speed loading for anything that doesn't match. Leaves the registers as the ROM does, a bad checksum is a loading error, and a loader that takes part of a block can read on from there |
| Turbo loading | ✅ | Runs the CPU flat out while a custom loader polls EAR |
| Tape sound | ✅ | |
| Loader detection | ✅ | Auto play/stop when the ROM or a loader starts or stops reading EAR |
| Media persistence | ✅ | Mounted tapes, disks and cartridges come back after a reload |
| Disk sounds | ✅ | Shared floppy sound model |
| Palettes and CRT effects | ✅ | Shared display layer, plus an attribute-mask option |

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger | ✅ | Breakpoints, step into/over/out, run-to-cursor, Z80 disassembly, registers, memory views per ROM page and RAM bank |
| Trace | ✅ | Full execution, port I/O and ZXTrace; repeated loops coalesced |
| Screen OCR / TEXT overlay | ✅ | Reads the ROM character set or a custom font found in RAM |
| BASIC tools | ✅ | BASIC listing, BASIC variables, system-variables pane |
| Software library | ✅ | ZXDB-derived search with screenshots; picks the right model automatically. Filters by media format, machine, language and genre; under a language, a title loads its files in that language |
| On-screen keyboard | ✅ | 48K rubber-key, 128K and +2/+3 faces |
| MCP tools | ✅ | All generic tools, plus `multiface`, `vtx5000`, `specdrum`, `saa1099`, `uspeech`, `plusd`, `betadisk`, `disk_trace`, `fdc_log`, `sector_read`, `track_geometry`, `disk_geometry`, `weak`, `frame_trace`, `reset_trap` |
| Drive count | ✅ | +3 internal drives, and the +D and Beta Disk pairs: one or two, from **Drive count** in the first drive's options menu; saved, rebuilds the machine. Unconnected units give a seek error (WD179x) or equipment check (uPD765A) |

---

## Known issues

None known.

## Not emulated

- **Analogue decay of port FE bit 6.** After OUT bit 4 falls, the ULA pin follows the output through the EAR/MIC capacitors (about 180–2800 T-states, longer the longer bit 4 was high); bit 6 here follows the write at once. Software timing a read within that window sees the settled value.
- **Interface 1 RS-232 and ZX Net.** The ports are decoded but return idle-line values.
- **MGT +D printer port.** Reads 0xFF (never busy); writes are ignored.
- **VTX-5000 network.** The modem has nothing connected to it.

## Faithful quirks

- **Arkanoid hangs on the +3.** It reads port 0xFF, which the gate array doesn't float, so the game never sees the value it waits for. Real +3s hang the same way.
- **16K upper RAM reads 0xFF.** Correct for an unexpanded Issue 1/2 16K.
- **Interface 2 cartridges ignore writes to 0x0000–0x3FFF.** The edge connector has no write line, just like the real slot.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| azesmbog ULA timing tests (48K, 128K, +3) | Pass | 2026-06-09 |
| `tests/machines/spectrum/tape-save.test.ts` | MIC recording against the TZX standard-block timings (0x10/0x11/0x18 layouts, closing edge, partial byte, turbo fallback); SA-BYTES then LD-BYTES of the recording on the real 48K ROM, at pulse level and through the fast-load trap (skipped without the ROM) | 2026-10-26 |
| Protected +3 disks (Speedlock, Alkatraz, Three-Inch Loader…) as HFE vs DSK | 38/47 byte-identical; the rest are corrupt dumps | 2026-07-14 |
| +3 HFE and SCP boots vs DSK boot | Framebuffer bit-identical | 2026-07-14 |
| Platoon, Barbarian II (+3 DDAM / CRC protections) | Load | 2026-06 |
| `tests/cores/ula.test.ts`, `tests/machines/spectrum/board-issue.test.ts` | Port FE bit-6 truth table per issue (comp.sys.sinclair FAQ / WoS pin-28 voltages), the 8bitchip BASIC probe values (191/255), SZX KEYB/SPCR and .z80 byte 29 round trips, and the real 48K ROM's BEEPER leaving IN 254 at 255 on Issue 2 and 191 on Issue 3 (ROM run skipped without the ROM) | 2026-10-31 |
| `tests/machines/spectrum/ulaplus.test.ts` | ULAplus against the 1.1 specification: G3R3B2 widening and blue multiplexing, CLUT/ink/paper/border/hi-res entries, no FLASH under the palette, port read-back, a palette write splitting a display line at the beam, the .scr palette sizes and the SZX PLTT block | 2026-12-04 |
| Uwol: Quest for Money [ULAplus Support] (128K, TZX) | Detects ULAplus, loads its palette and draws the title and play screens in it | 2026-12-04 |
| `tests/cores/upd765a-scan.test.ts` | SCAN EQUAL / LOW OR EQUAL / HIGH OR EQUAL against the NEC µPD765 datasheet and SMSC TN6.6: SH/SN per comparison, unsigned compare, 0xFF either side always matches, STP, the datasheet's STP 2 abnormal-termination example, deleted marks with SK 0/1, MT, TC, save state mid-scan | 2026-10-31 |
| G+DOS (+D) and TR-DOS `CAT` | Working | 2026-07-14 |
