# MSX (Toshiba HX-10, Sony HB-55 and HB-55P, Philips NMS 8245)

Toshiba's MSX1 home computer: a Z80, a TMS9929A video chip, an AY-3-8910-compatible sound chip and MSX BASIC in ROM, with four primary memory slots selected through an 8255 PPI. zx84 emulates the Toshiba HX-10 (PAL) and the Sony HB-55 (Japan, NTSC) and HB-55P (PAL), each with its cartridge slot, cassette interface and two joystick ports, plus an optional WD2793 floppy disk interface in the rear expansion slot. The Philips NMS 8245 is an MSX2: a V9938 video chip, 128 KB of RAM behind a memory mapper, a second ROM, a battery-backed clock and a built-in 3.5-inch disk drive.

<p align="center">
  <img src="../images/machines/msx.png" alt="The Toshiba HX-10 at the MSX BASIC boot screen"><br>
  <img src="../images/machines/msx-keyboard.png" alt="The Toshiba HX-10 keyboard"><br>
  <img src="../images/machines/msx-nms-8245.png" alt="The Philips NMS 8245 at the Disk BASIC prompt"><br>
  <img src="../images/machines/msx-nms-8245-keyboard.png" alt="The Philips NMS 8245 keyboard, with its cursor pad">
</p>

| | |
| --- | --- |
| **Manufacturer** | Toshiba, Sony (MSX1 standard); Philips (MSX2) |
| **Released** | — |
| **CPU** | Z80 — 3.579545 MHz, one WAIT state added to each opcode fetch |
| **zx84 kind** | `msx` — [`src/machines/msx/`](../../src/machines/msx/) |
| **Model ids** | `hx-10`, `hb-55`, `hb-55p`, `nms-8245` — the MCP `model` target and `?model=` value |
| **Accuracy** | Scanline: the CPU runs line by line (313 lines per 50 Hz field on PAL models, 262 lines per 60 Hz field on the NTSC HB-55; the NMS 8245 switches between the two) and the VDP renders each active line after it; no memory contention; no accuracy setting |
| **Status** | Boots to MSX BASIC; keyboard, joysticks, cartridges (including mega-ROM mappers, battery SRAM and the Konami SCC sound chip), pulse-level cassette load and save, and the optional floppy interface all work. The NMS 8245 boots to MSX BASIC 2.1 and MSX-DOS from its built-in drive, and most of the MSX1 cartridges and disks we hold. All 508 MSX2 cartridges and 684 MSX2 disk titles we hold have been started on it, headless, and most run; the rest mostly need more RAM, a Kanji ROM, an MSX2+ or a cartridge board not listed below |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Sony HB-55 (`hb-55`) | 1983 | 16 KB (slot 0, page 3) | 32 KB (BIOS + MSX BASIC 1.0, Japanese character set) + optional 8 KB Personal Data Bank | TMS9918A, 256×192, NTSC 60 Hz | AY-3-8910 PSG + key click | Cassette (`.cas`); cartridge slot; optional floppy interface | 59,736 T-states per field (262 lines × 228); JIS keyboard (the matrix is the standard one, the BIOS key table differs; かな = the CODE key); no secondary-slot expansion |
| Sony HB-55P (`hb-55p`) | 1984 | 16 KB (slot 0, page 3) | 32 KB (BIOS + MSX BASIC 1.0) + optional 16 KB Personal Data Bank | TMS9929A, 256×192, PAL 50 Hz | AY-3-8910 PSG + key click | Cassette (`.cas`); cartridge slot; optional floppy interface | 71,591 T-states per frame; UK keyboard layout; with the Data Bank ROM it boots to the Sony menu, whose BASIC entry reaches the prompt; no secondary-slot expansion |
| Toshiba HX-10 (`hx-10`) | — | 64 KB (slot 2) | 32 KB (BIOS + MSX BASIC 1.0) | TMS9929A, 256×192, PAL 50 Hz | AY-3-8910 PSG + key click | Cassette (`.cas`); cartridge slot; optional floppy interface | 71,591 T-states per frame; UK keyboard layout; no secondary-slot expansion |
| Philips NMS 8245 (`nms-8245`) | 1986 | 128 KB (slot 3-2, memory mapper) | 32 KB (BIOS + MSX BASIC 2.1) + 16 KB sub-ROM | V9938, 128 KB VRAM, up to 512×212, 50 or 60 Hz | YM2149-type PSG + key click | Cassette (`.cas`); one of its two cartridge slots; built-in 3.5-inch drive, a second can be added | 71,364 T-states per frame at 50 Hz (313 lines × 228), 59,736 at 60 Hz; slot 3 is expanded; clock chip |

### ROM sets

All ROMs are fetched from the ROM host on demand.

| Model | Locale | ROM pages | Source |
| --- | --- | --- | --- |
| `hx-10` | UK | One 32 KB image: BIOS + MSX BASIC (`hx-10_basic-bios1.rom`) | hosted |
| `hb-55` | Japan | One 32 KB image: BIOS + MSX BASIC (`hb-55_basic-bios1.rom`, SHA-1 302afb5d…) | hosted |
| `hb-55` Data Bank | Japan | Optional 8 KB Personal Data Bank (`hb-55_firmware.rom`, MAME `hb55note.rom`) | not hosted yet; the machine runs without it |
| `hb-55p` | UK | One 32 KB image: BIOS + MSX BASIC (`hb-55p_basic-bios1.rom`, SHA-1 8963fc04…) | hosted |
| `hb-55p` Data Bank | UK | Optional 16 KB Personal Data Bank (`hb-55p_firmware.rom`, SHA-1 b262aedc…) | hosted |
| `nms-8245` | International | One 32 KB image: BIOS + MSX BASIC (`nms-8245_basic-bios2.rom`, SHA-1 6103b39f…) | hosted |
| `nms-8245` sub-ROM | International | One 16 KB image (`nms-8245_msx2sub.rom`, SHA-1 5c1f9c7f…); the machine does not start without it | hosted |
| Floppy interface on an MSX1, and the `nms-8245`'s own drive | — | One 16 KB Disk BASIC ROM (`msx1_disk-basic.rom`), fetched only when the machine has the interface. The 8245's own ROM differs in its last eight bytes only, which the controller's registers cover | hosted |

The system ROM can be replaced from the ROM / Carts pane (the image is truncated or padded to 32 KB; on the NMS 8245 a 48 KB image is the BIOS followed by the sub-ROM, and a 32 KB one leaves the sub-ROM alone); resetting the slot restores the hosted ROM. The Memory pane can show the internal ROM (`ROM 0`) and, when the floppy interface is fitted, the Disk ROM.

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| Z80 CPU | all | ✅ | Shared core [`src/cores/z80.ts`](../../src/cores/z80.ts); one M1 WAIT state per opcode fetch (5 T-states for NOP) |
| TMS9929A VDP | MSX1 models | ◐ | [`src/cores/tms9918a.ts`](../../src/cores/tms9918a.ts). Text (40×24), Graphics I, Graphics II, Multicolor and sprites (32, four per line). The core documents Multicolor mode and exact 5th-sprite/coincidence reporting as approximations. Vertical blank is raised as the last active line (191) ends, and drives the Z80 /INT in interrupt mode 1 |
| V9938 VDP | `nms-8245` | ◐ | [`src/cores/v9938.ts`](../../src/cores/v9938.ts), shared with the Einstein 256: every text and bitmap mode, sprite mode 2, the palette, scrolling, the line interrupt and the drawing commands. Each command takes the least time measured on a real chip; the extra time it takes while the chip is also fetching a picture is not modelled. R13 flips pages in the bitmap modes and R18 moves the picture into the border. R9 bit 1 picks a 313-line (50 Hz) or 262-line (60 Hz) field, from the next field on |
| Memory mapper | `nms-8245` | ✅ | Ports 0xFC–0xFF choose which of eight 16 KB segments each page of slot 3-2 shows; a port reads its segment back with the unused bits set. A reset selects segment 0 everywhere and the BIOS then sets 3, 2, 1, 0 |
| Clock (RP-5C01) | `nms-8245` | ✅ | Register select at 0xB4, four-bit data at 0xB5. Starts at the host's time and date and runs on; a reset does not touch it. The settings BASIC's `SET` keeps in its RAM are saved in the browser and in a `.msxstate`, as the machine's battery kept them |
| AY-3-8910 PSG | all | ✅ | Shared core [`src/cores/ay-3-8910.ts`](../../src/cores/ay-3-8910.ts), clocked at 1.789772 MHz (half the CPU clock); stereo placement (ABC by default), filter and DC-block controls |
| Key click | all | ✅ | 8255 port C bit 7, mixed into the 1-bit sound path |
| Intel 8255 PPI | all | ✅ | Ports 0xA8–0xAB: port A = primary-slot select, port B = keyboard columns, port C = keyboard row (low nibble) plus key click (bit 7), control port with mode-set and bit set/reset |
| Slots | all | ✅ | [`msx-memory.ts`](../../src/machines/msx/msx-memory.ts), from a table of what each model has in each slot. Four 16 KB pages, each selecting one of four slots. HX-10: slot 0 = ROM (pages 0–1; pages 2–3 empty), slot 1 = cartridge, slot 2 = 64 KB RAM, slot 3 = rear expansion (empty unless the floppy interface is fitted). NMS 8245: slot 0 = BIOS, slot 1 = cartridge, slot 2 empty (its second cartridge slot is not emulated), slot 3 expanded through 0xFFFF into 3-0 = sub-ROM (page 0 only), 3-1 empty, 3-2 = mapped RAM, 3-3 = disk ROM (page 1 only) with the controller's registers in pages 1 and 2. Empty areas read 0xFF |
| Keyboard matrix | all | ✅ | 11 rows × 8 columns, active-low, scanned through the PPI. Host keys map by physical key code; Numpad keys map to rows 9–10 |
| Joystick ports | all | ✅ | Two Atari-style ports read through PSG registers 14 and 15 (see Peripherals) |
| Cassette interface | all | ✅ | Pulse-level: the tape's signal drives PSG register 14 bit 7, gated by the motor relay on PPI port C bit 4; BIOS routine traps serve normal loads instantly (see Emulation features) |

I/O ports are decoded on the low byte: VDP 0x98/0x99 (and 0x9A/0x9B on the V9938), PSG 0xA0/0xA1/0xA2, PPI 0xA8–0xAB; on the NMS 8245 also the clock at 0xB4/0xB5 and the memory mapper at 0xFC–0xFF.

---

## Peripherals

| Peripheral | Type | Models | Status | Notes |
| --- | --- | --- | --- | --- |
| MHT Gunstick light gun | Input | all | ✅ | In joystick port 1, PSG register 14: bit 1 (down) low on light, held for 16 scan lines, bit 4 (trigger A) low while the trigger is pulled. Plugged in from the Peripherals pane; the pointer aims it. Mike Gunner, Target Plus, Solo, Guillermo Tell, Space Smugglers and Duck Hunt score only where the shot lands on a target (HX-10; not tried on the NMS 8245) |
| Joystick, ports 1 and 2 | Input | all | ✅ | Up/down/left/right, trigger A (fire) and trigger B (fire 2). The Joystick pane has no type selector: the player number picks the port |
| Cartridge slot (slot 1) | ROM | all | ✅ | `.rom` images; plain ROMs and ten mega-ROM boards (see below). Inserting or ejecting power-cycles the machine so the BIOS slot scan finds the cartridge |
| Konami SCC | Sound | all | ✅ | Built into the Konami SCC mapper: five wavetable channels mixed through the cartridge slot's sound line, with its own Sound-pane volume ("Konami SCC (cartridge)", up to 200 %) |
| Floppy disk interface (slot 3) | Disk | MSX1 models | ✅ | Peripherals-pane checkbox "Disk interface", off by default. WD2793 with Disk BASIC ROM; two 3.5-inch drives A: and B:, per-drive write protect. |
| Built-in disk drive (slot 3-3) | Disk | `nms-8245` | ✅ | The same controller and Disk BASIC ROM, always fitted. One 3.5-inch drive, as sold; the Drives pane adds a second. With one drive Disk BASIC asks for the disks of A: and B: in turn |

**Cartridge handling.** The BIOS looks for a cartridge header (`AB`) at 0x4000 and 0x8000, so a plain image is placed by its header: the page of its INIT address (or, without one, of its BASIC text) says where the code belongs. An 8 or 16 KB image for page 2 goes at 0x8000; a 32 KB image goes at 0x4000 even if its INIT is in page 2; an image with its header in its second 16 KB goes at 0x0000, unless it is 32 KB with its code in page 2, which goes at 0x4000. An image whose INIT is in page 0 starts at 0x0000, and if it is 16 KB or less it repeats through the whole space, since the BIOS has to find the header at 0x4000. An image without a header goes at 0x4000. Everything over 64 KB is a mega-ROM, and so is a 40-64 KB image that would start at 0x4000, because the part past 0xBFFF would be out of reach. 8 KB images mirror across their page. Mega-ROMs decode 0x4000-0xBFFF only; pages 0 and 3 read 0xFF. A reset keeps the cartridge in place, restores power-on banking and keeps battery SRAM.

| Mapper | Bank registers | SRAM | Notes |
| --- | --- | --- | --- |
| ASCII 8 KB | 0x6000, 0x6800, 0x7000, 0x7800 select 8 KB banks at 0x4000/6000/8000/A000 | - | Power-on bank 0 everywhere |
| ASCII 8 KB + 8 KB SRAM | as above | 8 KB; the first bank-value bit above the ROM's segment bits maps it (bit 5 on a 256 KB Xanadu) | SRAM is readable in all four windows, writable at 0x8000-0xBFFF only |
| ASCII 8 KB + 8 KB SRAM, bit 7 | as above | 8 KB; bit 7 maps it (Royal Blood, Wizardry) | as above |
| ASCII 8 KB + 32 KB SRAM | as above | 32 KB; the bit above the segment bits maps it, the low two bits pick one of four 8 KB blocks (Koei) | as above |
| ASCII 16 KB | 0x6000-0x67FF (0x4000 half), 0x7000-0x77FF (0x8000 half) | - | Power-on bank 0 |
| ASCII 16 KB + 2 KB / 8 KB SRAM | as above | bit 4 maps it (Hydlide 2); a 2 KB chip repeats through the 16 KB window | Writable at 0x8000-0xBFFF only |
| Konami | any write in 0x6000-0xBFFF selects that 8 KB segment's bank | - | 0x4000 fixed to bank 0; power-on banks 0-3 |
| Konami SCC | 0x5000/0x7000/0x9000/0xB000 (2 KB windows) | - | Konami's own ROMs stop at 512 KB; bigger ones use all eight bits. A bank number ending in 0x3F (bits 0-5) in the 0x9000 register switches the SCC in at 0x9800-0x9FFF |
| R-Type | 0x7000-0x77FF (0x8000 half only) | - | 384 KB; 0x4000-0x7FFF fixed to 16 KB segment 0x0F; with bit 4 set the register picks segments 0x10-0x17 |
| Cross Blaim | a write to 0x4045 | - | 64 KB; 0x4000-0x7FFF fixed to segment 0; the value's bits 0-1 pick the 0x8000-0xBFFF segment, 0 acting as 1; power-on segment 0 |

**Mapper detection and override.** The board is guessed from the program. The image is read once for stores to fixed addresses (`LD (nn),A`, `LD (HL),A`, `LD (HL),n`), with the value where a constant load just before gives it. Each different bank number seen going to a register counts for the boards that have a register there, if the image is large enough to have that bank; the board with the most wins. Stores of unknown values are only used when no bank number is visible, and an image that shows nothing gets ASCII 8 KB. R-Type is known by its header in 16 KB segment 0x0F, Cross Blaim by a write to 0x4045. An SRAM board is only recognised when the program writes the SRAM's bank number as a constant (Xanadu and Hydlide 2 do); many programs work it out. The size of the SRAM seldom shows: the 8 KB board on ASCII 16 KB is never guessed, and the 32 KB one only when the program counts its SRAM blocks up to the fourth, as some of the Koei games do. Sixteen images that give nothing useful away (Aleste 2, Hero Quest, Penguin-Kun Wars 2 and others) are known by their CRC-32. For the rest, and for a wrong guess, the Hardware pane has a **Cartridge mapper** selector while a cartridge is inserted: it lists every board, marks the detected one, and re-inserts the cartridge with the chosen board and power-cycles. Battery SRAM is kept for the session and in `.msxstate` files; it is not written to a file of its own.

**Konami SCC.** The chip is [`src/machines/msx/scc.ts`](../../src/machines/msx/scc.ts): five channels of 32 signed 8-bit samples, each with a 12-bit period (f = 3,579,545 / (32 x (TP + 1))), 4-bit volume and an enable bit; channels 4 and 5 share one waveform, as on the original SCC. Registers at 0x9800-0x98FF, mirrored every 256 bytes up to 0x9FFF: 0x00-0x7F waveforms (read/write, behave as RAM), 0x80-0x89 periods, 0x8A-0x8E volumes, 0x8F enables, 0x90-0x9F a mirror of 0x80-0x8F, 0xE0-0xFF the test ("deformation") register. Everything from 0x80 up is write-only and reads 0xFF. The test register's pitch bits are applied (bits 1-0: 01 = x256, 1x = x16); its noise bits are stored but not modelled. Output is generated per output sample by box-averaging the waveform steps inside it, so periods shorter than a sample do not alias; the generator allocates nothing.

**Floppy interface.** The interface only appears once it is enabled and its Disk BASIC ROM has loaded. The BIOS finds it in its power-on slot scan, so fitting or removing it resets the machine. Removing it ejects both drives. The ROM appears at 0x4000 and mirrors at 0x8000 (the card decodes only A0–A13; the NMS 8245 does not mirror it), with the controller registers overlaying the top of the image. Two register layouts exist; the layout is chosen automatically from the address constants in the ROM:

| Layout | Registers | Drive select | Flags |
| --- | --- | --- | --- |
| Standard | 0x7FF8–0x7FFB; side 0x7FFC; drive and motor 0x7FFD | Binary in bits 0–1 (0 = A:, 1 = B:, 3 = none); motor bit 7 | 0x7FFF: DRQ bit 7 and INTRQ bit 6, both active low |
| Compact | 0x7FB8–0x7FBB; combined latch 0x7FBC | One-hot bits 0–1; side bit 2; motor bit 3 | 0x7FBC: INTRQ bit 7 active high, DRQ bit 6 active low |

**Combination rules:** Floppy interface and cartridge occupy different slots (3 and 1) and can be used together. A disk image can only be mounted while the interface is fitted; otherwise the load is refused with a message pointing at the Peripherals pane.

---

## Media formats

ZIP archives are unpacked and their contents routed as below. The Load picker offers `.rom`, `.cas`, `.tsx`, `.tzx`, `.wav`, `.msxstate` and `.zip`, plus the disk extensions while the floppy interface is fitted.

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.rom` | Cartridge | Slot 1 | ✅ | — | Mounting power-cycles the machine. Not restored after a reload |
| `.cas` | Cassette | Cassette | ✅ | ✅ | Played as 1200-baud FSK on the cassette input, and also served instantly through the BIOS traps (`CLOAD`, `BLOAD"CAS:"`) while "Fast ROM loading" is on. Save exports what the BIOS has written since the last reset (see below). A mounted cassette is restored after a reload |
| `.tsx`, `.tzx` | Cassette | Cassette | ✅ | - | TZX; the MSX Kansas City Standard block 0x4B (what `.tsx` tapes hold) becomes an exact pulse run, and the usual TZX pulse blocks play as they are. Deck only: no BIOS traps |
| `.wav` | Cassette | Cassette | ✅ | - | A digitised tape, thresholded into pulses. Deck only: no BIOS traps |
| `.dsk` | Disk | Drive A: (or B:) | ✅ | ✅ | Headerless 512-byte-sector dump: 160K, 180K, 320K, 360K, 640K or 720K. Geometry comes from the FAT media descriptor, not only the file size; trimmed and padded dumps are accepted. Saved as `.dsk` when every sector is clean and regular |
| `.img` | Disk | Drive A: (or B:) | ✅ | ◐ | One header byte (1 or 2) before a 360K or 720K dump. Saved back as `.dsk` |
| `.dmk` | Disk | Drive A: (or B:) | ✅ | ◐ | Keeps CRC errors, deleted-data marks and odd layouts. Saved as `.edsk` when irregular, otherwise `.dsk` |
| `.hfe` | Disk | Drive A: (or B:) | ✅ | ✅ | HFE v1 or v3 bitstream; HFE-sourced disks save back as `.hfe` (v1) |
| `.scp` | Disk | Drive A: (or B:) | ✅ | ◐ | Flux image. Saved as `.dsk`, or `.edsk` when irregular |
| `.td0` | Disk | Drive A: (or B:) | ✅ | ◐ | Teledisk. Saved as `.dsk`, or `.edsk` when irregular |
| `.edsk` | Disk | Drive A: (or B:) | ✅ | ✅ | Extended CPC DSK container; used for irregular disks a plain dump cannot hold |
| `.msxstate` | Snapshot | Machine | ✅ | ✅ | zx84's own exact save state (see below) |

Disk images load into drive A: unless the target is drive B:. Blank disks can be created from the Drives pane ("MSX-DOS image"): 720K double-sided/80-track or 360K single-sided/80-track, each with a valid FAT12 volume and boot sector. A completed format (WRITE TRACK) is re-detected so the Drives pane stays accurate.

**Snapshots.** `.msxstate` is zx84's native save state, in the same container
as the Atari's `.a8state` (magic `ZXMS`, a CRC-32 and length checked before
the machine is touched, deflated when saved): the Z80 with its hidden
MEMPTR/Q latches and interrupt delays, the RAM, the primary-slot and
expansion registers, the 8255's port A/C latches, the TMS9918A (VRAM,
registers, port latches, status), the PSG (registers and generators, the
joystick-port select included), the beam's frame grid, the slot-1 cartridge
with its mapper, bank registers, battery SRAM and, on a Konami SCC board, the
SCC (waveforms, registers and running phases), and, with the floppy interface fitted, its latches,
the WD2793 down to a sector transfer caught half-way, and the disks in both
drives. The cartridge and the disks are in every state, the browser-refresh one
too, since the MSX does not otherwise bring its media back after a reload;
loading one does not power-cycle the machine. On the NMS 8245
it also has the mapper registers, the V9938 with its 128 KB, and the clock,
which is brought up to date when the state is loaded. The header records the CRCs of
the BIOS, firmware or sub-ROM, and Disk BASIC ROMs (a different ROM is loaded anyway, with a
warning). The cartridge's bank registers, SRAM and SCC are an extension at the end of
the `MEM` section, so a state saved before they existed still loads. A state from another model asks to switch to it; one saved with or
without the disk interface, or with another drive count, is refused until the
Hardware/Drives pane matches. A state is taken between frames (a frame a
debugger stop left open is run to its end first). The cassette (the tape and its
position) is not part of the state.

**Save menu exports:** Snapshot (`.msxstate`), saved tape (`.cas`, only after the machine has saved something; named from the first saved file header, else `msx.cas`), PNG screenshot, `.scr` screen dump (the VDP's VRAM: 16 KB, or 128 KB on the NMS 8245), RAM `.bin` (all the RAM). Disks are saved from the Drives pane.

---

## Emulation features

| Feature | Status | Notes |
| --- | --- | --- |
| Opcode wait states | ✅ | The MSX adds one WAIT clock to each M1 fetch; checked against published Z80+M1 timings (see Verification) |
| Memory contention | — | None on the MSX |
| Cassette load | ✅ | A pulse-level deck (the Tape pane's play, pause, stop, rewind and block seek work) feeds PSG register 14 bit 7, the BIOS's CASRD input; it moves only while the motor relay (PPI port C bit 4, low = on) is closed, and the line idles high when it is not. A `.cas` is played as 1200-baud FSK: a 0 bit is one cycle of 1200 Hz, a 1 bit two cycles of 2400 Hz, a byte is a 0 start bit, eight data bits LSb first and two 1 stop bits, and each block is led by 2400 Hz header tone (15360 cycles before a file header, 3840 before data) after a silent gap; the deck's blocks line up one-to-one with the Tape pane's block list. Turbo and custom loaders that sample the port work, and "Turbo while loading" runs flat out while the motor turns a playing tape |
| Cassette fast path | ✅ | **Fast ROM loading** (Tape pane option, on by default): while the BIOS ROM is paged into page 0, traps on TAPION (0x00E1) and TAPIN (0x00E4) serve a mounted `.cas` instantly, and the deck moves on to the block after the one read so a custom loader that takes over hears the rest of the tape. Turn it off and the real BIOS reads the FSK signal itself. `.tsx`/`.tzx`/`.wav` tapes have no byte stream, so only the deck plays them |
| Cassette save | ✅ | Traps on TAPOON (0x00EA) and TAPOUT (0x00ED) record `CSAVE` / `BSAVE"CAS:"` output as a `.cas` stream, cleared on reset. The recording is independent of the fast-loading option; a program that drives the cassette output bit itself (PPI port C bit 5) is not recorded |
| Colour map | ✅ | Display pane: PAL (default), NTSC, DamienG and Magazine (both ZX84's own), shared with the MTX setting. Not on the NMS 8245, whose software mixes its own colours |
| Border size | ✅ | None / small / normal around the 256×192 active area (320×240 output; 576×240 on the NMS 8245, for a 512-pixel line) |
| Sound | ✅ | PSG stereo mode, filter and DC-block settings and master volume apply; key click, AY and the cartridge SCC each have a volume slider |
| Disk activity | ✅ | Drive LEDs, track and sector display, and drive sounds using a 3.5-inch profile |
| Media persistence | ◐ | The cassette comes back after a reload (its position does not); cartridges and disks do not, except through a `.msxstate` |

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger | ✅ | Shared Z80 debugger: breakpoints, stepping, disassembly, registers, memory and port watchpoints |
| Trace | ✅ | Full (address, disassembly, registers, T-states and operand context, with tight loops folded), a port I/O tally, and ZXTrace — the shared Z80 trace engine; a trace stops capturing at 500,000 lines |
| Screen OCR / TEXT overlay | ✅ | Reads the VDP name table directly in SCREEN 0 (40×24, and 80×24 on the NMS 8245) and SCREEN 1 (32×24); other modes return a note |
| BASIC tools | ✅ | MSX BASIC listing and variables, parsed from the BASIC work area in RAM |
| Memory Layout pane | ✅ | Shows what each 16 KB page selects (ROM, cartridge, RAM, Disk ROM, empty), the PPI port A value, the sub-slots and RAM segments of the NMS 8245, and the active cartridge mapper |
| Software library | ✗ | Not available for this machine |
| On-screen keyboard | ✅ | UK Toshiba HX-10P layout, 73 keys covering matrix rows 0–8, which the Sonys share with their own legends; and the NMS 8245's own, drawn from photographs, with its CAPS and FDD BUSY lamps working |
| ROM / Carts pane | ✅ | System ROM replacement and cartridge insert/eject; the Hardware pane's Cartridge mapper selector overrides the detected board |
| Drives pane | ✅ | Shown while the floppy interface is fitted; always on the NMS 8245 |
| MCP tools | ✅ | Generic tools (execution, registers, memory, breakpoints and watchpoints, ports, `key`, `type`, `load`, `eject`, `screenshot`, `ocr`, `model`), plus `msxdisk` (`on`, `off`, `status`) to fit or remove the floppy interface of an MSX1. `chip_state` dumps `vdp` (mode, table addresses, colours, status, VRAM pointer, sprites), `psg`, `ppi`, `slots` (what each 16KB page shows), `rtc` on the NMS 8245, `cart` when a cartridge is in (mapper, bank registers, SCC), and `fdc` when the floppy interface is fitted (the card's side, drive, LED and motor latches and INTRQ/DRQ flags, then the WD2793's status, track, sector, last command and the head and disc in drives A: and B:). `trace` works. The `frame_trace`, `save` (SZX), and +3/CPC disk-inspection tools (`disk_geometry`, `track_geometry`, `sector_read`, `weak`) do not apply to this machine |
| Drive count | ✅ | One or two drives on the floppy interface, from **Drive count** in drive A's options menu; saved, rebuilds the machine. Unconnected units give a seek error and stay not-ready |

---

## Known issues

- **A custom loader's first interrupt can land on its own stack.** Rambo III's second-stage loader finishes with TAPIOF, whose `EI` takes the interrupt that built up during the load; the BIOS interrupt handler then runs on the loader's tiny stack, and if the next frame interrupt arrives while it is still running (here 8 lines after it started, in a 313-line frame) the nested handler overwrites the loader's own return code and the machine reboots. Real hardware has the same race; the emulator is deterministic about the phase, so a given tape at a given speed either always loads or never does. Rambo III loads and runs under the pulse path at other tape speeds (a 0.01 % change is enough), reaching the same VRAM contents as the fast path.

- **Some MSX1 software does not run on the NMS 8245, for reasons in the software.** All of it was written for, or cracked on, an MSX1:
  - *Games that wipe the top of memory.* The MSX2 BIOS keeps the slot number of its sub-ROM there and needs it to change screen mode. Boulder Dash (Databyte) comes up in the wrong colours; Hustle Chumy, Megalopolis SOS, Aquapolis SOS, Devil's Heaven, Maze Attack, Bee & Flower, Champion Boulder Dash and Game Land do not start.
  - *Disks that expect RAM in sub-slot 3-3.* Their loaders do `POKE -1,255`; the 8245 has its disk ROM there and its RAM in 3-2. Thirty-four of the disks we hold do this. Disks marked as MSX2-ready use `POKE -1,170`, which is right for this machine.
  - *Disks short of memory.* Two drives' worth of buffers leave less room than some loaders need: they stop with "Out of memory", or load over the disk system's own buffers and crash (Fruity Frank, Sea Hunter). Hold **CTRL** and reset the machine, keeping it down until the beep, to give up the second drive (some disks ask for this themselves, in Japanese that the NMS 8245's European characters turn to nonsense); that starts about twenty of the disks we hold that otherwise fail.

## Not emulated

- **SCC details the documentation does not settle.** The test register's noise modes (bits 7-6) are stored but silent; the original SCC's behaviour for very small periods and any phase reset on a period write are not modelled; the SCC+ (052539, separate per-channel waveforms, registers at 0xB800, mode register at 0xBFFE) and its Snatcher/SD Snatcher RAM cartridges are not emulated.
- **Cartridge mappers beyond the ten boards listed above.** Other mega-ROM mappers (Konami Game Master 2, Konami 4, Harry Fox, Zemina, Panasonic, ...) are not emulated; such an image is not recognised as one. It gets whichever of the boards above its writes fit best, usually Konami, or ASCII 8 KB when nothing fits, and will mostly not run. SRAM is not stored as a file of its own: it lives for the session and in `.msxstate`.
- **Other expansion hardware.** Slot 3 holds only the floppy interface; otherwise it reads as empty. There is no second cartridge slot, though the NMS 8245 has one.
- **Cassette recording at pulse level.** What a program writes through the BIOS is captured as a `.cas`; a program that bit-bangs the cassette output (PPI port C bit 5) with its own timing is not recorded, and there is no `.wav` or `.tsx` export.
- **1.44 MB high-density disks.** Rejected with an error (MSX1 interfaces are double density).
- **Snapshots: the cassette, and other emulators' formats.** `.msxstate` restores the machine exactly but not the cassette's position; no community snapshot format (openMSX/blueMSX save states) is loaded or saved.
- **Numeric keypad hardware.** None of these keyboards has one, so neither do the on-screen ones; host Numpad keys still map to matrix rows 9–10.

## Faithful quirks

- **RAM is not blank when the NMS 8245 is switched on.** It holds 00 FF pairs for 256 bytes, then FF 00 pairs for 256, as measured on a real one (plain 00 FF pairs have been seen on another). Mahjong Friend waits for an FF there and never starts if the RAM is zero. Cartridge images that count on zeros stop: one dump each of Cannon Ball and The Heist, whose other dumps run, and the `[SCC]` and `[SCC+]` patches of about ten early Konami games, which read the disk system's note of where the RAM is before the disk system has written it. The three MSX1 models start with zeros; a real HX-10 has been measured holding 64-byte bands of FF and 00, which is not emulated.
- **Writes to ROM are dropped.** The internal ROM, empty slots and cartridge ROM ignore writes; a mega-ROM cartridge treats writes as bank-register writes.
- **Empty slots read 0xFF.** Unpopulated pages (slot 0 pages 2–3, an empty cartridge slot, an unfitted slot 3) return 0xFF.
- **An 8255 mode-set clears the output latches.** Writing a mode word to the PPI control port resets port A (slot select) and port C, as the datasheet specifies.
- **Disk ROM and registers mirror into page 2.** The card decodes only A0–A13, and MSX-DOS relies on this by polling the controller at 0xBFF8.
- **Drive-select encodings differ between the two card families.** Standard cards select drives in binary; compact cards use one-hot bits. Compact DRQ is active low.
- **The 8255 powers up with the cassette motor relay closed.** Port C resets to 0, which is motor bit 4 low = on, until the BIOS opens it during start-up; a mounted, playing tape moves for those first frames.
- **A deselected drive looks not ready.** Drive-select values that name neither A: nor B: leave the controller with a not-ready drive.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| Opcode timing, [`tests/msx/msx-timing.test.ts`](../../tests/msx/msx-timing.test.ts) | Instruction cycle counts with the M1 wait state match published Z80+M1 timings for NOP, loads, CB/ED/DD/FD prefixes, HALT and LDIR | — |
| Slot paging and cartridges, [`tests/msx/msx-memory.test.ts`](../../tests/msx/msx-memory.test.ts) | Slot mapping, empty-slot reads, cartridge placement by `AB` header, mirroring, reset behaviour | — |
| Mega-ROM mappers, [`tests/msx/msx-megarom.test.ts`](../../tests/msx/msx-megarom.test.ts) | ASCII 8, ASCII 16, Konami and Konami SCC bank switching and mapper detection | — |
| Konami SCC, [`tests/msx/msx-scc.test.ts`](../../tests/msx/msx-scc.test.ts) | Window switch-in at bank 0x3F, RAM-like waveform read-back, write-only registers reading 0xFF, 256-byte mirrors, 12-bit periods and f = 3,579,545 / (32 x (TP + 1)) measured from the output, linear volume and amplitude, shared channel 4/5 waveform, test-register pitch multipliers, no aliasing, state round trip | - |
| More mappers, [`tests/msx/msx-mappers.test.ts`](../../tests/msx/msx-mappers.test.ts) | ASCII 8/16 KB SRAM select bits and writable windows, R-Type and Cross Blaim banking, detection of the SRAM, R-Type and Cross Blaim boards, the mapper override, SRAM kept over reset and in `.msxstate`, the SCC in `.msxstate` | - |
| Pulse-level cassette, [`tests/msx/msx-tape-pulses.test.ts`](../../tests/msx/msx-tape-pulses.test.ts) | `.cas` to FSK: header lengths, bit cells, byte framing and 1200/2400 Hz half-cycle times; TZX block 0x4B decoding; register 14 bit 7 idling high, following the deck only with the motor relay closed | - |
| Cassette against the real BIOS, [`tests/msx/msx-cassette-real-bios.test.ts`](../../tests/msx/msx-cassette-real-bios.test.ts) | The HX-10 BIOS's own CSAVE signal (PPI port C bit 5) matches the synthesised FSK run for run (15360-cycle long header, same bit sequence, half-cycle times within 2 %); `CLOAD` of a `.cas` through the signal alone, with the traps off, finds the program and `RUN` prints its output; skipped without the BIOS in `mcp/.cache` | 2026-10-31 |
| PPI, keyboard, joystick, [`msx-io`](../../tests/msx/msx-io.test.ts), [`msx-keyboard`](../../tests/msx/msx-keyboard.test.ts), [`msx-joystick`](../../tests/msx/msx-joystick.test.ts) | PPI slot select, row scan, BSR and mode-set; matrix cells; PSG-based joystick read; key click | — |
| Cassette and OCR, [`msx-tape`](../../tests/msx/msx-tape.test.ts), [`msx-screen-text`](../../tests/msx/msx-screen-text.test.ts) | `.cas` header search and block listing; TAPOON/TAPOUT recording; name-table OCR per mode | — |
| Floppy interface, [`tests/msx/msx-disk-interface.test.ts`](../../tests/msx/msx-disk-interface.test.ts) | Both register layouts, layout detection, slot-3 mapping and page-2 mirror, read/write/protect, disk service and media routing; the BIOS slot-scan case runs only when the BIOS ROM is cached locally | — |
| Disk image formats, [`tests/floppy/msx-disk.test.ts`](../../tests/floppy/msx-disk.test.ts) | Geometry from media descriptor, trimmed and padded dumps, `.img`, DMK decoding, blank-disk layout | — |
| Media routing, [`tests/machines/msx/media-routing.test.ts`](../../tests/machines/msx/media-routing.test.ts) | `.rom` and `.cas` routing, disk refusal until the interface is fitted | — |
| Real Disk BASIC ROMs, [`tests/msx/msx-disk-real-rom.test.ts`](../../tests/msx/msx-disk-real-rom.test.ts) | Boots MSX-DOS, lists A:, copies to B:; skipped unless the ROM and disk paths are supplied through environment variables | — |
| HB-55 and HB-55P, [`msx-hb55`](../../tests/msx/msx-hb55.test.ts), [`msx-hb55p`](../../tests/msx/msx-hb55p.test.ts), [`msx-hb55-real`](../../tests/msx/msx-hb55-real.test.ts), [`msx-expansion`](../../tests/msx/msx-expansion.test.ts) | Slot-0 RAM and Data Bank layout, NTSC/PAL field timing, kana key and LED, the 0xFFFF expansion register, and real-BIOS boots (skipped without the ROMs in `mcp/.cache`) | — |
| `chip_state`, [`tests/msx/msx-chips.test.ts`](../../tests/msx/msx-chips.test.ts) | Graphics II table addresses and masks, sprites to the 0xD0 terminator, the VRAM pointer and control latch, the frame flag left set by a dump, text-mode colours, PSG pitch and joystick ports, PPI slot select and port C, the slot map, a cartridge; the disk interface's latches and a SEEK then RESTORE through 0x7FF8, with INTRQ left set by a dump until the status read | — |
| HX-10 keyboard geometry, [`tests/ui/hx10-keyboard-geometry.test.ts`](../../tests/ui/hx10-keyboard-geometry.test.ts) | 73 caps cover every matrix cell in rows 0–8 | — |
| NMS 8245 keyboard, [`tests/ui/nms8245-keyboard-geometry.test.ts`](../../tests/ui/nms8245-keyboard-geometry.test.ts) | The same 72 cells on its own 73 caps, no two of which overlap; the four wedges of the cursor pad; the words on the caps | — |
| V9938 timing, [`tests/cores/v9938-timing.test.ts`](../../tests/cores/v9938-timing.test.ts), [`tests/einstein/v9938.test.ts`](../../tests/einstein/v9938.test.ts) | How long each drawing command takes, the HR flag, page flipping, position adjust, per-line border, and 128 KB without the expansion bank | — |
| NMS 8245 without ROMs, [`tests/msx/msx2-nms8245.test.ts`](../../tests/msx/msx2-nms8245.test.ts) | Expanded slots, memory mapper, clock and its saved settings, 50 and 60 Hz, the built-in drive | — |
| NMS 8245 with its real ROMs, [`tests/msx/msx2-real-bios.test.ts`](../../tests/msx/msx2-real-bios.test.ts) | Boots to BASIC 2.1; `SET TITLE` and `SET PROMPT` last over a restart; a disk made by `CALL FORMAT`, `SAVE` and `COPY` is read by an independent FAT12 reader; A: and B: share one drive; skipped without the ROMs in `mcp/.cache` | 2026-12-30 |
| Real HB-55 (Japanese) and HB-55P BIOS | Both boot to "MSX BASIC version 1.0" with about 12 KB free (16 KB RAM); `PRINT 2+2` prints 4 (the Japanese BIOS needs `+` typed as Shift+`;`); the HB-55P Data Bank menu reaches BASIC; a slot-1 cartridge INIT runs | 2026-10-18 |
| Real HX-10 BIOS | Boots to "MSX BASIC version 1.0" with 28815 bytes free; `PRINT 2+2` prints 4 | 2026-07-17 |
| Synthetic `.cas` | `CLOAD` finds the file, `RUN` executes it | 2026-07-17 |
| Rambo III `.cas`, real BIOS, pulse path (traps off) | Both stages load (BIOS `BLOAD,R`, then the game's own TAPION/TAPIN loader reading 23,739 bytes at 1200 baud); the loaded image is byte-identical to the fast path's and the game switches to Graphics II with the same VRAM population as the fast path, at a tape speed that avoids the interrupt race in Known issues | 2026-10-31 |
| Real Disk BASIC ROMs from several vendors with MSX-DOS 1.03 | Boots from a real disk; `DIR`, `COPY` and `FORMAT` work; the formatted disk parses byte-for-byte in an independent FAT12 reader. About 110 game and application disks reached title screens, loaders or DOS | 2026-10-18 |
| Cartridge image collection | Of 1,269 `.rom` images, 1,038 are 32 KB or less and all but 3 damaged ones are placed where their code runs; of the 231 larger ones, 212 get the board they need, 17 need a board not emulated here and 1 is guessed wrong (an overlong Golvellius dump). Bomber King is recognised by its checksum. The rules were tuned on this same collection | 2026-12-30 |
| Cartridge image collection, HX-10 against NMS 8245 | All 1,269 run for 1,800 frames on both with the same key presses, and the screens compared. 1,175 show the same thing. The ones that differ most were traced: damaged dumps, MSX1 software that clashes with the 8245 (see Known issues), images that count on blank RAM, and random or timing differences | 2026-12-30 |
| Disk image collection | All 2232 `.dsk` files in the collection parse | 2026-10-18 |
| Disk image collection, HX-10 against NMS 8245 | All 2,232 run for 2,600 frames on both with the same key presses, and the screens compared. About 1,340 show the same thing. Of the 308 that differ most, 159 are running on the 8245. The rest were sorted by what their loaders do, and the ones with no obvious reason traced; none traced so far is a fault of the emulator (see Known issues). Not every difference was looked at by eye | 2026-12-30 |
