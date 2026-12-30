# Amstrad CPC

Amstrad's Z80 home computer line: the cassette-based 464, the disk-equipped 664
and 6128, and the 1990 "Plus" generation (464 Plus, 6128 Plus and the GX4000 console)
built around the Amstrad ASIC. zx84 emulates all six, with the discrete Gate
Array and the Plus ASIC modelled separately, the uPD765A floppy controller
shared with the Spectrum +3, and a small set of period add-ons.

<p align="center">
  <img src="../images/machines/amstrad-cpc.png" alt="The CPC 6128 at the Locomotive BASIC prompt"><br>
  <img src="../images/machines/amstrad-cpc-keyboard.png" alt="The CPC 6128 keyboard, with its numeric keypad">
</p>

| | |
| --- | --- |
| **Manufacturer** | Amstrad |
| **Released** | 1984–1990 |
| **CPU** | Zilog Z80A — 4 MHz, with every bus cycle stretched onto the Gate Array's 1 µs grid |
| **zx84 kind** | `cpc` — [`src/machines/cpc/`](../../src/machines/cpc/) |
| **Model ids** | `cpc464` `cpc664` `cpc6128` `cpc464plus` `cpc6128plus` `gx4000` — the MCP `model` target and `?model=` value (URL matching is case-insensitive; no id contains a `+`, so there is no spelling quirk) |
| **Accuracy** | Per-scanline raster driven by the CRTC's programmed registers; Z80 memory and I/O cycles aligned to the Gate Array `/WAIT` grid. No accuracy selector (`ui.accuracy` is `false`) |
| **Status** | Working — all six models boot from firmware ROM or cartridge; Plus ASIC sprites, soft scroll, split screen, raster interrupt and DMA sound are implemented |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CPC 464 (`cpc464`) | 1984 | 64 KB | OS + BASIC 1.0 | Gate Array + CRTC 6845 (type 0-3, selectable) | AY-3-8912 | Cassette (3" drives with the optional DDI-1) | No disk controller unless the DDI-1 is fitted; no RAM banking unless a RAM expansion is fitted (otherwise the bank command is ignored) |
| CPC 664 (`cpc664`) | 1985 | 64 KB | OS + BASIC 1.1 + AMSDOS | Gate Array + CRTC 6845 (type 0-3, selectable) | AY-3-8912 | 3" floppy (uPD765A) + cassette | No RAM banking unless a RAM expansion is fitted |
| CPC 6128 (`cpc6128`) | 1985 | 128 KB (8 × 16 KB banks); 320 KB / 576 KB with a RAM expansion | OS + BASIC 1.1 + AMSDOS | Gate Array + CRTC 6845 (type 0-3, selectable) | AY-3-8912 | 3" floppy (uPD765A) + cassette | Eight bank configurations plus 64 KB block bits in the Gate Array RAM command |
| CPC 464 Plus (`cpc464plus`) | 1990 | 64 KB | None on board — boots from a cartridge | Amstrad ASIC (integrated type 3 CRTC) | AY-3-8912 + ASIC DMA sound | Cartridge + cassette | A 6128 Plus without the disk controller and the second 64 KB; the RAM bank command does nothing. Plus features hidden until software unlocks the ASIC |
| CPC 6128 Plus (`cpc6128plus`) | 1990 | 128 KB (as configured) | None on board — boots from a cartridge | Amstrad ASIC (integrated type 3 CRTC) | AY-3-8912 + ASIC DMA sound | Cartridge + 3" floppy + cassette | Plus features hidden until software unlocks the ASIC |
| GX4000 (`gx4000`) | 1990 | 64 KB | None on board — boots from a cartridge | Amstrad ASIC (integrated type 3 CRTC) | AY-3-8912 + ASIC DMA sound | Cartridge only | No disk controller and no cassette deck; no tape pane, no drives pane, no on-screen keyboard |

### ROM sets

The ROM host serves every set below; the system ROM can be replaced from the ROM
pane (one slot, labelled "ROM"). On the non-Plus models the slot takes a
concatenated image: 32 KB is OS + BASIC, 48 KB adds AMSDOS; anything under 32 KB
is rejected. A non-UK locale falls back to the UK set when none exists for it.

| Model | Locale | ROM pages | Source |
| --- | --- | --- | --- |
| 464 | UK | OS `os-464.rom`, BASIC 1.0 `basic-1-0.rom` | hosted |
| 464 | Spanish (`es`) | `os-464-es.rom`, `basic-1-0-es.rom` | hosted |
| 464 | French (`fr`) | `os-464-fr.rom`, `basic-1-0-fr.rom` | hosted |
| 664 | UK | `os-664.rom`, `basic-1-1-664.rom`, `amsdos.rom` | hosted |
| 6128 | UK | `os-6128.rom`, `basic-1-1-6128.rom`, `amsdos.rom` | hosted |
| 6128 | French (`fr`) | `os-6128-fr.rom`, `basic-1-1-6128-fr.rom`, `amsdos-fr.rom` | hosted |
| 464 Plus, 6128 Plus, GX4000 | UK | `plus-system.cpr`: firmware (OS, BASIC 1.1, AMSDOS and the start menu) on cartridge pages 0–3, the bundled Burnin' Rubber game on pages 4–7 | hosted; hidden-mounted when the cartridge slot is empty |

Upper ROM 0 is BASIC and upper ROM 7 is AMSDOS on the non-Plus models. On the
Plus the ROM-select byte is translated: logical 0 selects cartridge page 1,
logical 7 selects page 3, and a byte with bit 7 set addresses a physical page
directly, page 0 included. The translation is the same on all three Plus models:
page 3 also carries the "f1 Amstrad BASIC / f2 Burnin' Rubber" menu, so the 464
Plus needs it although it has no disk controller. On the non-Plus models a
selected upper ROM that does not exist falls back to BASIC (upper ROM 0); on the
Plus, a page the cartridge does not have reads 0xFF.

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| Z80A CPU | all | ✅ | Shared core [`src/cores/`](../../src/cores/). Memory cycles, I/O cycles and interrupt acknowledge each wait for their phase of the 1 µs grid ([`wait-states.ts`](../../src/machines/cpc/wait-states.ts)); internal cycles are never stretched |
| CRTC 6845 | all | ✅ | [`src/cores/crtc-6845.ts`](../../src/cores/crtc-6845.ts). Per-scanline sequencing from R0–R9, R12/R13; frame length follows the programmed registers (nominal 64 chars × 312 lines = 79,872 T-states). Type 0 by default on the 464/664/6128, selectable 0-3 in the Hardware pane; the Plus is type 3 (the ASIC's AMS40489; the Pre-ASIC, type 4, behaves identically). Per type: register read-back (type 0 reads R12-R17, types 1/2 R14-R17 with R12/R13 write-only, the UM6845R's dummy R31 reads &FF, types 3/4 repeat R16, R17, status 1, status 2, R12, R13, 0, 0 every eight registers); the UM6845R status register on &BExx (bit 5 = vertical display off); VSYNC fixed at 16 lines on types 1/2; HSYNC width 0 meaning no HSYNC (and no Gate Array interrupts) on types 0/1 but 16 characters on 2/3/4; R8 skew 3 blanking the display on types 0/3/4; the VCC = R6 compare made continuously on types 0-2 but only at a row start on 3/4, with R6 = 0 forcing the border on type 1; R12/R13 re-read each line while VCC = 0 on type 1 |
| Gate Array (40010 style) | 464, 664, 6128 | ✅ | [`gate-array.ts`](../../src/machines/cpc/gate-array.ts). 16 pens + border from the 27-colour hardware palette; screen modes 0, 1, 2 and the undocumented mode 3 (160×200, four colours); mode latched at HSYNC; lower/upper ROM enable; RAM bank command (%11bbbccc: configuration and 64 KB block); 52-HSYNC interrupt counter with VSYNC re-sync and bit-5 clear on acknowledge |
| Amstrad ASIC | 464 Plus, 6128 Plus, GX4000 | ✅ | [`asic.ts`](../../src/machines/cpc/asic.ts). Superset of the Gate Array; behaves identically to it while locked. See the ASIC rows below |
| ASIC lock sequence | 464 Plus, 6128 Plus, GX4000 | ✅ | Written to the CRTC register-select port (&BC00): any non-zero byte and one or more zeros to synchronise, the 14-byte key, then 0xEE unlocks; any other last byte locks. Reset re-locks |
| ASIC 12-bit palette | 464 Plus, 6128 Plus, GX4000 | ✅ | 32 entries (16 pens, border, 15 sprite colours), 4 bits per channel. Classic pen/border colour writes are mirrored into it whether locked or not |
| ASIC hardware sprites | 464 Plus, 6128 Plus, GX4000 | ✅ | 16 sprites of 16×16 pixels, magnification ×1/×2/×4 per axis (field 0 hides), pen 0 transparent, lower sprite number wins, 10-bit X / 9-bit Y signed position |
| ASIC soft scroll and split screen | 464 Plus, 6128 Plus, GX4000 | ✅ | Soft scroll register &6804: vertical scroll 0-7 lines (added to the raster part of the byte address); horizontal delay 0-15 mode-2 pixels inside the fixed display window, so the picture moves right, the last pixels fall behind the right border and stale data shows at the left; bit 7 covers the first 16 mode-2 pixels (two bytes) of each line with the border. Coarse (character) steps are R12/R13. Split-screen address and scanline |
| ASIC programmable raster interrupt | 464 Plus, 6128 Plus, GX4000 | ✅ | Fires at the programmed scanline; the 52-line flyback is suppressed while armed; IM 2 vector byte with priority raster > DMA 2 > DMA 1 > DMA 0 |
| ASIC DMA sound | 464 Plus, 6128 Plus, GX4000 | ✅ | Three channels, one instruction per HSYNC from base 64 KB RAM: LOAD (PSG register), PAUSE (scaled by the channel prescaler), REPEAT, LOOP, INT, STOP. Drives the AY-3-8912 directly |
| ASIC RMR2 banking | 464 Plus, 6128 Plus, GX4000 | ✅ | `%101xxxxx` on the Gate Array port while unlocked: selects which of the low eight cartridge pages backs the lower ROM, where it overlays (&0000, &4000 or &8000), and pages the 16 KB ASIC register window into &4000–&7FFF |
| ASIC analogue inputs | 464 Plus, 6128 Plus, GX4000 | ✅ | &6808–&680F in the register window, read-only, 6 bits. ADC0/ADC1 (&6808/&6809) are joystick 1 X/Y, ADC2/ADC3 joystick 2; &00 is left / up, &3F right / down, a centred stick &20. ADC4 and ADC6 read &3F, ADC5 and ADC7 &00 (tied to +5V and ground on a real Plus). The analogue stick's buttons are the digital port's fire buttons |
| ASIC ghost writes | 464 Plus, 6128 Plus, GX4000 | ✅ | An `IN` from the Gate Array or CRTC write ports writes the floating bus value (0xFF) to the register, as on the real ASIC |
| Intel 8255 PPI | all | ✅ | Port A to the AY data bus; Port B returns VSYNC, the distributor code on LK1-LK3 (Amstrad by default; see the Hardware options), the LK4 refresh bit (50 Hz by default), expansion/printer lines pulled high, and the cassette read bit; Port C carries the keyboard line, AY BDIR/BC1, the cassette motor bit and the cassette write-data bit |
| AY-3-8912 | all | ✅ | Shared core, 1 MHz clock, stereo placement ABC by default; stereo and anti-aliasing controls in the Sound pane. No beeper |
| Keyboard matrix | all | ✅ | Ten lines read through the AY's I/O port A, active low. Typed characters press the key their CPC cap prints, not the PC position — `+` is Shift+`;`, `|` is Shift+`@` (the key left of Z), `:` its own unshifted key, and the `= +` key carries `↑`/`£`. A held SHIFT also appears on its own matrix bit. The numeric keypad gives f0–f9 |
| Cassette interface | 464, 664, 6128, 464 Plus, 6128 Plus | ✅ | Pulse-level playback, and recording of what the firmware (or any saver) writes to the cassette. Absent on the GX4000 |
| uPD765A FDC + 3" drives | 664, 6128, 6128 Plus; 464 with a DDI-1 | ✅ | Shared core [`src/cores/upd765a.ts`](../../src/cores/upd765a.ts), drives A: and B: on ports &FA7E / &FB7E / &FB7F. Weak-sector copies, per-drive write-protect, drive B force-ready, flippy-disk side flip |
| Memory banking | 6128, 6128 Plus; 464/664 with a RAM expansion | ✅ | Eight standard RAM configurations; with an expansion the 64 KB block bits (bits 3-5 of the RAM command) pick one of four or eight 64 KB blocks; ROM overlays on RAM with writes always falling through to RAM; video fetch always reads the base 64 KB (banks 0–3) |
| Cartridge port | 464 Plus, 6128 Plus, GX4000 | ✅ | Up to 32 × 16 KB pages from a `.cpr` image; inserting or ejecting power-cycles the machine |

---

## Peripherals

| Peripheral | Type | Models | Status | Notes |
| --- | --- | --- | --- | --- |
| MHT Gunstick light gun | input | all | ✅ | In the joystick socket, keyboard line 9: bit 1 (down) low on light, held for 16 scan lines, bit 4 (Fire 2) low while the trigger is pulled. Plugged in from the Peripherals pane; the pointer aims it. Mike Gunner, Trigger, Guillermo Tell and Space Smugglers score only where the shot lands on a figure |
| Joystick (two ports) | input | all | ✅ | Wired into the keyboard matrix: player 1 on line 9, player 2 on line 6. The emulator's primary fire button drives CPC Fire 2 (the main button on a one-button stick) and its secondary button drives Fire 1. Physical gamepads and the touch D-pad. On the Plus models the same sticks also drive the ASIC's analogue inputs: keys at full deflection, a gamepad's analogue stick proportionally (and the digital port past half travel) |
| Kempston mouse | input | all | ✅ | Ports &FBEE (X), &FBEF (Y), &FAEF (buttons, active low); Y counts upward |
| AMX mouse | input | all | ✅ | Presented on keyboard line 9 as one-mickey pulses retired on line deselect; left/right/middle buttons map to Fire 2/Fire 1/Fire 3 |
| Multiface Two | ROM + RAM / NMI | all | ✅ | 8 KB ROM + 8 KB RAM overlaid on &0000–&3FFF. `OUT &FEE8` pages in, `OUT &FEEA` pages out; the red STOP button (Hardware pane) pages in and raises an NMI to &0066. Records writes to the Gate Array, CRTC, ROM-select and PPI control ports into its RAM so the toolkit's Return restores the machine. Can be enabled and disabled without rebuilding the machine. The code does not restrict it by model |
| ParaDOS | ROM (AMSDOS replacement) | 664, 6128, 6128 Plus; 464 with a DDI-1 | ◐ | Hardware-pane toggle shown on every disk-capable model; loads `parados.rom` into upper ROM 7 after reset. Toggling rebuilds the machine |
| RAM expansion (256 KB / 512 KB) | RAM | 464, 664, 6128 | ✅ | Hardware-pane option, Dk'tronics-compatible: blocks 0-3 (256 KB) or 0-7 (512 KB), selected by RAM command bits 3-5 (`OUT &7Fxx`). On the 6128 the expansion's block 0 is hidden behind the internal second 64 KB (320 KB / 576 KB in all), and a block the expansion lacks leaves the internal RAM mapped; on a 464/664 the expansion brings the banking, and a block it lacks leaves the base RAM mapped. The video fetch still reads only the base 64 KB. Rebuilds the machine |
| DDI-1 disk interface | ROM + FDC | 464 | ✅ | Hardware-pane option: the uPD765A on the 6128's ports (&FA7E, &FB7E/&FB7F) with AMSDOS in upper ROM 7, drives A:/B: and the Drives pane, ParaDOS available. Rebuilds the machine |
| CRTC type, PPI links | board | 464, 664, 6128 (CRTC); all (links) | ✅ | Hardware-pane selects. CRTC type 0-3 (the Plus keeps its ASIC CRTC); distributor name (Amstrad, Orion, Schneider, Awa, Solavox, Saisho, Triumph, Isp) on LK1-LK3 and 50/60 Hz on LK4, read through PPI port B (the firmware shows the name in its banner and programs a 262-line frame at 60 Hz). Rebuild the machine |
| Cartridge | ROM | 464 Plus, 6128 Plus, GX4000 | ✅ | `.cpr` image in the cartridge slot; a user cartridge supersedes the hidden firmware cartridge, ejecting restores it |
| Cassette deck | tape | 464, 664, 6128, 464 Plus, 6128 Plus | ✅ | See Media formats and Emulation features |
| 3" disk drives A:/B: | disk | 664, 6128, 6128 Plus; 464 with a DDI-1 | ✅ | Hardware pane exposes write-protect per drive and a force-ready override for drive B |

**Combination rules:** the Kempston and AMX mice are mutually exclusive (one mode
is active at a time), and the AMX mouse shares keyboard line 9 with player 1's
joystick. ParaDOS and AMSDOS both occupy upper ROM 7, so enabling
ParaDOS replaces AMSDOS. The Multiface Two overlays slot 0 and wins over the
lower ROM while paged in. A cartridge slot exists only on the Plus models; the
464, 664 and 6128 have none. The DDI-1 exists only for the 464 (the 664 and 6128 have the controller built in, and it does not work on a 464 Plus without modification).

---

## Media formats

ZIP archives are refused on this machine (`zipPolicy: none`); load the contained
file directly. Persistence across reloads covers tapes and Plus cartridges;
disks and snapshots are session-only (`persistMedia: false`).

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.sna` | Snapshot | Machine | ✅ | ✅ | v1, v2 and v3 load (flat dump or `MEMn` chunks, RLE supported); save writes v2 (flat) or v3 (RLE). The snapshot's CPC-type byte selects the model and the machine rebuilds as that model first (type 5 is the 464 Plus). Memory beyond 128 KB is carried when a RAM expansion is fitted: the dump is 320 KB or 576 KB (v2 flat, v3 `MEM0`-`MEM8`), and a snapshot that holds more RAM than the machine has is refused with a message naming the expansion to fit. v3 also carries the CRTC type (0xA4, honoured on load on the 464/664/6128) and the CRTC's internal counters (0xA9-0xB1: character, row, raster, vertical adjust, VSYNC width, flags), so a mid-frame snapshot resumes at the same raster position with the 52-line interrupt phase intact. Page-refresh resume uses the same v3 snapshot. Plus snapshots carry an ASIC chunk (own format) and load the standard `CPC+` chunk |
| `.cdt` | Tape | Tape deck | ✅ | ✅ | CDT/TZX container; timings rescaled from 3.5 MHz to the CPC's 4 MHz. Listed in the Load picker. Save is a recording of what the machine wrote to the cassette since the last reset, not a re-save of the mounted tape: each firmware record (any SPEED WRITE speed) becomes a turbo block (0x11) holding its bytes verbatim (sync character, CRCs and trailer) with the measured timings; anything else that starts with a pilot tone is kept as exact pulse widths (CSW block 0x18). Named after the first header record, else `cpc-tape.cdt` |
| `.tzx` | Tape | Tape deck | ✅ | ✗ | Same parser as `.cdt` |
| `.tap` | Tape | Tape deck | ✅ | ✗ | Parsed by the shared TAP parser |
| `.dsk` | Disk | A: / B: | ✅ | ✅ | Standard and extended DSK; drive B via the drive pane. 664 / 6128 / 6128 Plus only |
| `.hfe` | Disk | A: / B: | ✅ | ✅ | HFE bitstream kept as the disk's identity; saved back as `.hfe` |
| `.scp` | Disk | A: / B: | ✅ | ✗ | SuperCard Pro flux image, decoded to tracks on load |
| `.cpr` | Cartridge | Cartridge slot | ✅ | ✗ | Plus models only (RIFF `AMS!`, up to 32 pages). A cartridge with page 0 replaces the firmware; one without page 0 overlays its pages onto the running firmware. The slot also takes a bare 16 KB ROM image as a one-page cartridge |

Blank disks for A: and B: can be created as DSK or HFE in the CPC System, CPC
Data and CPC IBM AMSDOS formats (alongside the PCW/+3 formats in the same menu).
Switching between CPC models keeps the disks in the drives.

**Save menu exports:** SNA v2 snapshot, SNA v3 snapshot, Saved tape (`.cdt`; not on the GX4000), PNG screenshot, `.scr`
screen dump (a raw copy of the 16 KB RAM bank the CRTC displays from; it does not
include Plus soft-scroll offsets or a split screen's second base, so use the PNG
for the exact picture), RAM `.bin` (`ram-64k.bin`, the 64 KB currently mapped
beneath the ROM overlays).

---

## Emulation features

| Feature | Status | Notes |
| --- | --- | --- |
| 1 µs Gate Array wait states | ✅ | Memory, I/O and interrupt-acknowledge cycles each start on their phase of the 4 T-state grid. Reproduces the published CPC "NOP" instruction timings |
| Raster timing | ✅ | HSYNC and VSYNC follow the CRTC registers; the interrupt counter clocks on the HSYNC falling edge and re-syncs on the second HSYNC after VSYNC onset |
| Mid-frame effects | ✅ | Screen mode, palette, CRTC and (Plus) scroll, split and sprites are applied per scanline |
| Overscan centring | ✅ | The active area is centred in the 768×272 frame buffer by its displayed width and height, so overscan displays stay centred |
| Colour maps | ✅ | Display pane: Basic (idealised levels), Gate Array (measured), ASIC (measured), CPCEC (brighter half levels), Magazine (muted, ZX84's own) |
| Border size | ✅ | None / small / normal crop of the frame buffer |
| Pixel aspect | ✅ | The frame buffer is 2× oversampled horizontally and is displayed at half width |
| Fast ROM loading | ✅ | Traps the firmware's CAS READ routine (found by signature scan of the lower ROM, so it works across 464/664/6128 ROMs) and delivers the next tape block straight into RAM. CRC-gated: any mismatch, wrong sync byte or custom loader falls through to real pulse-level loading |
| Turbo loading | ✅ | Runs flat out (audio skipped) while the firmware is reading the cassette |
| Loader detection | ◐ | Cadence-based: a burst of Port B reads under 500 T-states apart counts as loading and auto-plays a paused tape; a gap of 5000 T-states or more ends it. The motor bit is tracked for the UI but does not gate playback |
| Tape auto-rewind | ✅ | Optional: rewinds when the tape runs out |
| Tape sound | ✗ | Descriptor sets `tapeSound: false` |
| Media persistence | ◐ | Tapes and Plus cartridges come back after a reload; disks and snapshots do not |
| Disk sounds | ✅ | Shared floppy sound model, fed from the uPD765A's motor and track |
| Status LEDs | ✅ | Keyboard, mouse, text, sound chip, plus tape (not GX4000) and disk (disk models) |

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger (breakpoints, stepping, disassembly) | ✅ | Z80 debug service shared with the Spectrum: breakpoints, memory and port watchpoints, step into/over/out, disassembly. Memory pane can show the lower ROM, BASIC and AMSDOS (cartridge pages 0, 1 and 3 on the Plus) |
| Memory layout pane | ✅ | Per 16 KB slot: the CPU-read source (ROM or RAM bank) and the RAM bank written beneath it, RAM configuration, selected upper ROM, video DMA bank, screen mode |
| Trace | ✅ | Full (address, disassembly, registers, T-states and operand context, with tight loops folded), a port I/O tally, and ZXTrace — the shared Z80 trace engine; a trace stops capturing at 500,000 lines |
| Screen OCR / TEXT overlay | ✅ | Reads the 20-, 40- or 80-column grid for the current screen mode against the character set in the lower ROM, normal and inverse video. Text drawn with a redefined font is not recognised |
| BASIC tools | ✅ | Locomotive BASIC listing and variables viewers read the program from RAM at &0170. The system-variables and font panes are hidden |
| Software library | ✗ | `library: false` |
| On-screen keyboard | ✅ | Separate faces for the 464, 664 and 6128, and the 464 Plus's and 6128 Plus's own colours and moulded cases on the 6128 layout. None for the GX4000 |
| Machine-specific panes | ✅ | Hardware pane: CRTC type, RAM expansion, DDI-1 (464), name and refresh links, Multiface Two with STOP button, ParaDOS. Drives pane (disk models), tape pane (tape models), cartridge slot (Plus models), Mouse pane (Kempston / AMX) |
| MCP tools | ✅ | Generic tools (including `trace`, `stop_trace` and `trace_read`) plus `load` / `eject` (tape, drives A:/B:), `ocr`, `screenshot`, and the uPD765A inspectors `disk_geometry`, `track_geometry`, `sector_read`, `weak`, `fdc_log`. `chip_state` dumps `ga` (mode, pens and border by colour name, ROM and RAM paging, the 52-line interrupt counter), `crtc` (with the fitted type), `ppi`, `psg`, `fdc` when a disc interface is fitted, and `asic` on the Plus range (lock, raster interrupt, split, scroll, 12-bit palette, sprites, DMA). `key` accepts `f0`–`f9` for the keypad. These decline on a CPC: `multiface`, `vtx5000`, `plusd`, `betadisk`, `disk_boot`, `disk_trace`, `save` (SZX only), `frame_trace` |
| Drive count | ✅ | Disk models: one or two drives, chosen from **Drive count** in drive A's options menu. Saved per machine; rebuilds the machine. With one drive the uPD765A reports unit 1 not connected (equipment check on seek, not ready) |

---

## Known issues

| Issue | Affects | Severity | Notes |
| --- | --- | --- | --- |
| Snapshot resume rebuilds the row address | all | low | The CRTC counters of a v3 snapshot put the raster back at the same character, row and raster; the 6845's latched row address is not in the file, so it is rebuilt from R12/R13 and R1 as if the frame so far ran on the current registers (a snapshot taken after a mid-frame R12/R13 change shows the new base for the rest of that frame) |
| No Exit (cartridge) stays blank | Plus models | low | It makes a `CALL` before it sets SP. SP is &FFFF at power-on, so the return address goes under the upper ROM, which is on, and the `RET` reads the ROM instead. What differs on a real machine is not known |

## Not emulated

- **Printer port.** Port B's printer-busy and expansion lines read as pulled high; nothing is attached.
- **Other RAM expansions.** Only the Dk'tronics-compatible 256 KB / 512 KB layout (RAM command bits 3-5) is modelled; Yarek/Vortex-style variants, the silicon-disc cartridges' own ports and 4 MB expansions are not. The 464 and 664 ignore the bank command unless an expansion is fitted.
- **Light pen.** CRTC registers 16 and 17 never change; nothing models a pen strobe.
- **CRTC fine points.** Types differ in more edge cases than the core models (the interline border byte when R1 > R0, MC6845 HSYNC behaviour during the border, half-clock-edge timing); the Plus CRTC's status 1/2 bits of unknown function read 0. R8 skew values 1 and 2 are not applied. Timing is per scanline, not per character.

## Faithful quirks

- **Main fire button is Fire 2.** A one-button CPC joystick wires its button to Fire 2, so the emulator's primary fire drives Fire 2 and the secondary drives Fire 1. Swapping them reverses Burnin' Rubber's launch and options.
- **Unmapped upper ROM falls back to BASIC.** Selecting a ROM number with nothing fitted reads the on-board BASIC ROM, which the firmware's own ROM-select code relies on. The Plus has no on-board ROM, so a page its cartridge lacks reads 0xFF.
- **Unmapped ports float high.** Reads from undecoded ports return 0xFF, and the FDC ports on a 464 without a DDI-1, a 464 Plus and a GX4000 do the same.
- **ASIC hides behind the lock.** Until the unlock sequence is written, the ASIC answers like a discrete Gate Array, so unmodified CPC software runs unchanged on a Plus.
- **ASIC ghost writes.** `IN` from the Gate Array or CRTC write ports performs a write of 0xFF on the Plus.
- **Interrupt acknowledge clears counter bit 5.** Servicing the 52-line interrupt leaves the counter at its low five bits, which is what makes raster splits stable.
- **AMX mouse pulses.** The mouse has no counters; each direction is a single low pulse retired when the driver deselects line 9, so reading without deselecting returns the same pulse forever.
- **Mode 3.** The undocumented mode decodes like mode 0 but honours only the low two pen bits (four colours).

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| `tests/cpc/cpc-wait-states.test.ts` | Instruction timings on the 1 µs grid: every opcode, prefixed and undocumented ones included, against times worked out from the machine cycles in Zilog's Z80 CPU User Manual, and every documented mnemonic group against the CPCWiki CPC timing table; interrupt response in modes 1 and 2 | — |
| `tests/cpc/cpc-raster-timing.test.ts`, `crtc-6845.test.ts`, `gate-array.test.ts` | VSYNC, HSYNC and interrupt-counter timing through the real frame loop; CRTC sequencing against the 6845 datasheet and standard CPC register values; 52-line interrupt, VSYNC re-sync and address scramble | — |
| `tests/cpc/asic.test.ts` | Locked-mode parity with the Gate Array; unlock state machine; RMR2; 12-bit palette; sprites; raster interrupt; soft scroll and split; DMA sound | — |
| `tests/cpc/cpc-boot.test.ts` | Boots to the BASIC 1.1 banner on 19,968 µs frames, then SAVE and CAT on a formatted disk. Skipped when the firmware ROMs are not in `mcp/.cache` | — |
| `tests/cpc/cpc-tape-instant-load.test.ts`, `cpc-tape-loader.test.ts`, `cpc-tape-io.test.ts` | CAS READ routine offsets found by scan on the 464, 664 and 6128 OS ROMs; CRC-gated block extraction; 1942 instant-loads on 464 and 6128 (skipped without ROMs and tape); PPI cassette bit and cadence gating | — |
| Fast ROM loading, trap on vs trap off, real CDTs (1942, 180, 10th Frame, 1943, 2048, 3D Starstrike) | CAS READ results and bytes identical on 464, 664 and 6128 | 2026-09-25 |
| `tests/cpc/cpc-multiface.test.ts`, `cpc-mouse.test.ts`, `cpc-keyboard.test.ts`, `joystick-fire.test.ts` | Multiface port decode, paging and NMI; Kempston and AMX behaviour; joystick matrix lines; fire-button mapping; the measured UK matrix→character legend (cells derived from the caps, not from the map's own logic) | — |
| `tests/cpc/cpc-keyboard-typing.test.ts` | Types through the production character-intent input path on the real 6128 firmware: the CPC legend characters the PC chord layout would get wrong (`+ * | @ : ; = < > , .`), a BASIC expression that only parses if those symbols landed on the right keys, and a quoted string containing `|` and `@`. Skipped without ROMs | 2026-11-24 |
| `tests/cpc/plus-analogue.test.ts` | ASIC analogue channel map, direction and tied-off levels from CPCWiki's measurements of a real Plus, read through the unlocked register window; read-only writes; proportional input and the digital port; held stick across a reset | — |
| `tests/cpc/crtc-types.test.ts` | Per-type CRTC behaviour against CPCWiki's CRTC page and the Plus hardware notes: register read maps, &BExx status on the UM6845R, HSYNC/VSYNC widths, R8 skew, VCC = R6 timing, R12/R13 re-read in row 0 | 2026-10-31 |
| `tests/cpc/cpc-fit-options.test.ts`, `cpc-fit-boot.test.ts` | RAM expansion banking by the %11bbbccc command; PPI links; HSYNC-less lines and the Gate Array interrupt; DDI-1 port decode. With real firmware: the distributor name in the banner, a 262-line frame at 60 Hz, `POKE`/`PEEK` through block 2 of a 256 KB expansion from BASIC, and `SAVE` then `|DIR` on a 464 with a DDI-1 (skipped without ROMs) | 2026-10-31 |
| `tests/cpc/render-centering.test.ts`, `tests/snapshot/cpc-sna.test.ts` | Soft-scroll delay and border extend on the rendered line; `.sna` CRTC type and counters, expansion RAM, the 464 Plus (type 5) and refresh resume | 2026-10-31 |
| `tests/cpc/cpc-memory.test.ts`, `cpc-fdc-ports.test.ts`, `cpc-models.test.ts`, `plus-debug.test.ts`, `render-centering.test.ts` | ROM split and paging; FDC port decode (absent on 464, 464 Plus and GX4000); model classification; Plus cartridge boot; display centring | — |
| `tests/cpc/cpc-tape-save.test.ts` | Recorded records against the firmware guide's cassette format and the TZX 0x11 layout; CAS WRITE then CAS READ of the recording on the real 464 and 6128 firmware, at pulse level and through the fast-load trap (skipped without ROMs) | — |
| `tests/cpc/cpc-chips.test.ts` | `chip_state`: the chips per model; pens and border named from the firmware guide's colour table; a pending mode change; RAM configuration &C4; the screen address and size from R12-R13, R1, R6 and R9; R3 by CRTC type; the PPI control word and port C; PSG pitch, envelope and the 8912's single port; FDC phases and Specify's ND bit; with the 6128 firmware (skipped without it), the default inks by name | — |
| `tests/machines/cpc/media-routing.test.ts` | Extension routing to tape, snapshot (with model auto-switch), disk and cartridge; `.cpr` refused on non-Plus models | — |
| `tests/cpc/cpc-screen-text.test.ts`, `tests/basic/cpc-basic-parser.test.ts` | OCR across screen modes; Locomotive BASIC detokenizer against byte sequences captured from the real 6128 firmware | — |

### Compatibility sweeps

Real software is the harshest test, so a sweep harness lives beside the MCP cache
(`mcp/.cache/cpclab/`, git-ignored) and runs whole directories of disks through a
6128 headlessly. It exists because a passing unit suite never exercises what a
1980s loader actually does with the CRTC, the Gate Array and the FDC at once.

- `reliability.ts <dir> [count] [budget] [start]` — the main sweep. Reads each
  disk's AMSDOS directory **straight out of the image** (`amsdos.ts`; OCR of
  `|DIR` mis-reads AMSDOS's padded 8.3 names), picks a launch command
  (`RUN"DISC` for a boot record, `RUN"<name>` for a `.BAS` or a bare-name BASIC
  program, `|CPM` for CP/M-era disks), runs it, and judges the result.
- `demos.ts` — the same over unpacked demo archives. Demos are the better test:
  they push raster splits, mode changes and border effects harder than games.
- `live.ts`, `classify.ts`, `attrib.ts`, `deep.ts`, `where.ts`, `profile.ts` —
  single-title forensics: what the disk holds, where the CPU actually is, which
  ports it polls, and where it loops.

**Judging is the hard part, and the first sweeps got it wrong.** A picture-change
count calls a title screen waiting for FIRE a failure, and a menu waiting for a
number key a hang; every one of the 40 disks in `disks/games` that an early
classifier reported as BLANK or frozen turned out to be running (a loading screen,
an adventure's "press any key", a level-select prompt). The verdict used now is
*sustained change over a long window* (a scroller, logo anim or raster effect
keeps the picture moving; a dead machine does not), with a separate `NO-LAUNCH`
bucket for "never left BASIC" — that one is a launch-command problem, not an
emulator bug.

Before recording a sweep result as an emulator bug, confirm the launch command is
the one the disk expects: a bare-name BASIC program does not answer `RUN"DISC`, a
`.BIN` with a 128-byte AMSDOS header needs `LOAD"…,addr` + `CALL`, a "disk 2 of 2"
often only makes sense from the game's own front end, and some loaders are
copy-protected (720 Degrees prints an "ALKATRAZ protection system" message and its
`RUN DISK` loader never gets further under emulation or on a machine whose drive
timing it dislikes).
