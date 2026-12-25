# SAM Coupé

ZX84 runs the MGT 3.0 ROM on a 6 MHz Z80 with 256 or 512 KiB of internal RAM.
It has two 3½-inch drives by default and runs SAM BASIC and disk software.

<p align="center">
  <img src="../images/machines/sam-coupe.png" alt="SAM Coupé colour bars and 512K startup message">
</p>

## Start BASIC

1. In **Hardware → British Obscure**, select **SAM Coupé**.
   The URL option is `?model=sam-coupe`.
2. Wait for the RAM check to finish. The colour bars show the installed memory at the bottom.
3. Press and release **Space** to dismiss the bars. The ROM consumes this first key.
4. Type `PRINT 2+2` and press **Enter**. Look for `4` at the top and `0 OK` near the bottom.

## Choose 256K or 512K

Set **Hardware → RAM** to **256K** or **512K**. The default is 512K.
Changing it restarts the machine but keeps the disks mounted, so save
your work first.

## Fit the One Meg RAM pack

Enable **Peripherals → 1Mb RAM** with either RAM size. The pack is
off by default. Changing the checkbox restarts the machine, so save your
work first. The startup bars still report the internal RAM size. With a
MasterDOS 2.3 disk in drive 1, type `BOOT 1` at the BASIC cursor and look
for `1024K External Memory`.

For **Top Gun 1Mb Demo**, enable the pack and use **Load** to boot Disk 1.
This also resets the RAM mapping if a restored session stopped at
`1 Out of memory, 13:1`. At each prompt, use **Drives** to swap the disk
in **drive 1** and press **Space**. Insert Disk 2 first, then return to
Disk 1 and leave it in the drive. Using **Load** for a swap restarts the demo.

If Top Gun Disk 1 reports `53 No DOS`, the raw DSK copy may lack a
bootable DOS. Boot MasterDOS 2.3 with `BOOT 1`, use **Drives** to put
Disk 1 back in drive 1, then type `LOAD "auto"`. Follow the same disk
swap prompts. This worked with both RAM sizes.

Daton Walker and Metempsychosis (The Wizard) also use the pack. Both
can create their 160-track RAM disk with either RAM size.

The **Memory** pane offers **External 0** through **External 63** while the
pack is fitted. A RAM export appends those pages in order after internal
RAM. Only internal RAM can supply the display.

## Boot a disk

Use **Load** or drop a bootable disk on ZX84 to start it automatically.
This replaces the disk in **drive 1**, resets the SAM and sends Space
and SAM F9 when the ROM is ready. Save any running work first.

Use the **Drives** pane to swap disks during a program or insert a data
disk. Drive swaps and disks restored on reload leave the machine running.
A brief tip over the screen shows how to load the disk.

1. To boot manually, put the bootable disk in **drive 1**. Press **Space**
   once if the startup bars are visible.
2. At the BASIC cursor, press **Page Up** or **numpad 9** for SAM F9. You can
   also type `BOOT` and press Enter.
3. On the [SAMDOS 2.0 distribution](https://www.worldofsam.org/products/samdos),
   choose **Exit to BASIC** from the menu. The shortcut is **L** or **M**
   depending on the release. Dismiss the bars again with **Space**.

### Choose one or two drives

Open **Drives → Drive 1 options (⋮) → Drive count** and select **1** or
**2**. Changing it restarts the
machine and keeps drive 1 mounted. Export any drive 2 edits before removing
its controller.

### If the disk stops at startup

- **B-DOS** uses the second floppy controller's ports to detect a hard
  disk. Select **1** drive before booting. Ejecting the disk leaves the
  controller fitted. To keep both drives, press **Escape** during detection,
  wait for BASIC, then press **Page Up** (SAM F9) again. Older releases
  may display a detection message while newer ones leave the screen blank.
  On Open 3D, use `LOAD "womblerama"` after `101 No AUTO* file`.
- **Prince of Persia** has two different loaders in the Revelation images
  tested here. Use **512K** for the DSK demo. On 256K its loader overwrites
  SAMDOS and the startup bars return. The SDF reached level 1 on **both**
  sizes. Try **256K** for a shorter wait. On 512K this dump spends nearly
  two minutes of emulated time at the palace retrying disk reads. Wait
  until the **Prince of Persia** lettering appears, then press **Space**.
  The external RAM pack does not change either loader's behavior.
  See the [loader comparison](../plans/sam-coupe-verification.md#prince-of-persia-on-256k-and-512k).
- **Banzai Pictures** and **Archimedes Graphics** ask for DOS. Insert a
  SAMDOS disk, enter `BOOT 1`, wait for `0 OK`, reinsert the picture
  disk and press **Page Up**.
- **Haxagonia** tries to load a missing `hscr` file after turning the screen
  black. Wait for the drive to stop and type `RUN 50`, then **Enter**, to
  reach the menu. For **Joypen**, wait until the title fades and the drive
  stops, then enter `RUN`. The **SNA to SAM converter** also accepts `RUN`
  after its statement error.
- **Pickasso's Gfx** has a broken menu file. After the end-of-file error,
  try `LOAD "lobo" SCREEN$` or `LOAD "samcoupe" SCREEN$`.
- **Capricorn disk 3** is unfinished. From a fresh start, type `BOOT 1`,
  wait for `0 OK`, then enter `LOAD "menu"` to open Program Manager.
  If the intro already stopped on a black screen, `LOAD "cube"` opens
  the cube demo directly.
- **TransDisk & GameDOS** uses the **1Mb RAM** pack.
  Boot MasterDOS 2.3 with `BOOT 1`, swap in TransDisk and enter
  `LOAD "auto"`. Stop at the target disk prompt unless you intend to
  write a disk.
- **SAM Adventure System Test Disk** contains a template that tries to
  load `GAME  .CMP` (two spaces). Supply a compiled adventure under that
  name. The separate v1.0 disk includes `SPAMCO.CMP` and its graphics.
- A loader can set all colours to black before a missing file or a BASIC
  error stops it. Check **BASIC Listing** for the requested filename.
  Some disks also need expansion RAM or a peripheral such as a sampler.

### Keep a program on drive 2

Use the **New disk** button on drive 2 to create a blank 800K MGT data disk.
With SAMDOS loaded, try the following lines in BASIC.

```basic
10 PRINT 42
SAVE "d2:hello"
```

Use **Save drive 2** to download the changed disk before ejecting, replacing
it or leaving the page. The browser remembers the mounted file. Guest changes
are held in memory until you export them. To check the download, insert it
in drive 2, clear BASIC with `NEW`, dismiss the bars, enter `LOAD "d2:hello"`
and then `RUN`. The result should be `42`.

Each drive has independent write protection, motor and head position.
The track and sector indicators follow the controller. ZIP files use the
first supported disk. Startup URLs can pass `disk0` and `disk1` for drives
1 and 2 respectively.

| Image | Handling |
| --- | --- |
| MGT or raw DSK | 80 cylinders with interleaved heads and 512-byte sectors. Ten sectors per track for 800 KiB or nine for 720 KiB Pro-DOS disks |
| SAD | 22-byte header with side-major data. Supports 80 cylinders with nine or ten sectors per track and 81–84 cylinders with ten |
| SAM SDF | 80 cylinders per side in side-major order, 512- and 1024-byte sectors with valid IDs. Preserves mixed sizes and physical order. Unknown flags or padding are rejected |
| Teledisk TD0 | Single-volume images, including compressed archives. Downloads use extended DSK |
| CPC DSK or extended DSK | Detected by signature and saved as extended DSK. Sector IDs, marks and error flags travel with the image |

ZX84 recognizes a SAD header even under a `.dsk` name. Some `.sad` files
contain an 800 KiB raw dump instead. ZX84 checks for a boot marker at the
interleaved offset and exports these as `.dsk`. A gzip wrapper inside a
disk file is expanded up to 860,182 bytes, or 983,040 bytes for SDF.
Downloads are uncompressed.

A `53 No DOS` response to F9 can mean the disk contains data only.
Boot a compatible DOS first, swap disks and use `DIR`. For a Pro-DOS
system disk, start with the boot disk in drive 1, replace it at the
prompt and press **Space**.

An image that develops a layout or sector flags a raw dump cannot represent
exports as extended DSK. Index timing, rotational delays and track commands
are approximations. Flux images and copy-protected track layouts are outside
the current support.

## Load a tape

1. Insert a TAP, TZX, CSW or WAV file with **Load** or the **Tape** pane.
   The tape waits for the loader. TAP and TZX data blocks with a valid
   native header show the SAM filename, type and size.
2. Dismiss the startup bars with **Space**. With the tape device selected,
   press **numpad 7** (SAM F7) for BASIC or **numpad 8** (F8) for CODE.
   After using a disk, enter `DEVICE t112` to select tape first.
3. The deck starts when the loader repeatedly reads EAR. Wait for `0 OK`
   and type `RUN` for a BASIC program without an automatic start line.

**Pause** holds the current pulse. Release it to continue. **Stop** holds
the deck until you press **Play**, which restarts the selected block.
If a custom loader doesn't trigger automatic playback, release **Pause**
to start it manually. The Tape options include **Auto-rewind** and
**Turbo while loading**. Turbo speeds up the whole machine while the ROM
reads the waveform.

### Record a tape

In BASIC, enter the following lines.

```basic
10 PRINT 42
SAVE "hello"
```

At the tape prompt press **Space** and wait for `0 OK`. Choose
**Save → Saved tape** to download `sam-recording.tzx`. The recording
contains MIC pulses since the last reset, including any earlier saves.
Export it before resetting or switching machines. The Tape pane's
**Download tape** button downloads the original mounted file.

Try loading the saved TZX on a fresh SAM with **numpad 7**, then type
`RUN`. The result should be `42`. For faster recordings enter `DEVICE t35`
before `SAVE`. Both speeds use the same pulse capture path.

## Read text and inspect BASIC

Click **TEXT** for a selectable text overlay. The **Text** pane and the
debugger's OCR command read the same completed frame. Recognition uses the
live MGT 3.0 font and the standard 32-column layout in modes 1, 2 and 4,
or 85 columns in mode 3. Graphics and unmatched characters remain visible
under the overlay. Custom fonts, spacing and graphics may leave gaps in
copied text.

In **Panes → Developer**, enable **BASIC Listing** and **BASIC Variables**.
Try entering the following lines, then type `LIST`.

```basic
10 PRINT "hello"
20 PRINT SIN (1)
LET count=-2.5
LET t$="ok"
DIM a(2,4)
LET a(2,3)=12
```

The listing shows the two stored lines even when the screen is clear.
Variables include `count`, `t$` and `a(2,4)` alongside the ROM's own
variables. Arrays show up to 16 entries. FOR counters show the limit and
step. The inspectors expect the supplied MGT 3.0 firmware and an initialized
BASIC workspace. Other firmware and programs reusing this memory may
produce empty or incomplete results.

## Save and restore a snapshot

Choose **Save** and select `.samstate`. The file includes RAM, processor
and peripheral state, mounted disks with edits, the tape and any
recording. It requires the same ROM, which is excluded from the file.
If the fitted ROM is a different one, the current session stays open.

Use **Load** with the SAM selected to open the file. ZX84 fits the
saved 256K or 512K of RAM and restores the drive count, RAM pack setting,
pack contents and both page selectors. Files made before the drive-count
option restore with two drives.
Export any current disk edits and tape recording first because loading
replaces the running session and its media. Saving during a debugger stop finishes the current frame.

Browser refresh can also resume the machine using the locally stored
media. It depends on browser storage and matching media. Keep a downloaded
snapshot for sessions you want to keep.

## Check stereo sound

The **Speaker** and **SAA1099** volume controls are independent. Turn the
volume down before trying this sustained tone test. Enter the lines in
BASIC, then type `RUN`. Listen for a low note (250 Hz) on the left and
a higher note (2 kHz) on the right.

```basic
10 OUT 511,28:OUT 255,2
20 OUT 511,0:OUT 255,15
30 OUT 511,1:OUT 255,240
40 OUT 511,8:OUT 255,11
50 OUT 511,9:OUT 255,11
60 OUT 511,16:OUT 255,99
70 OUT 511,20:OUT 255,3
80 OUT 511,28:OUT 255,1
```

Enter `OUT 511,28:OUT 255,0` to silence the chip. The computer's reset
button leaves the sound registers intact until the ROM writes to them.

## Keyboard

The ROM scans the keyboard matrix and handles repeat. Use the host keyboard
for letters, numbers, arithmetic operators and double quotes.
For comparisons in BASIC, type `<` and `>` directly or use Symbol with Q and W.
Symbol with X gives `?`, R and T give square brackets, and F and G give braces.

| Host | SAM |
| --- | --- |
| Enter, Backspace | Return, Delete |
| Arrow keys | Cursor keys |
| Shift, Alt, Ctrl | Shift, Symbol, Control |
| Insert, Home | Edit, Inv |
| Numeric keypad 0–9 | F0–F9 |
| Numpad 7, Numpad 8 | F7 (tape BASIC), F8 (tape CODE) |
| Page Up | F9 (normally BOOT) |
| Pause | BREAK (NMI) |

The browser reserves some function keys. Click the corresponding key on
the right-hand pad or use the numeric keypad. On the on-screen keyboard,
tap **Shift**, **Symbol** or **CNTRL** before the key to modify. Tap the
modifier again to cancel.

![SAM Coupé on-screen keyboard](../images/machines/sam-coupe-keyboard.png)

The layout follows the [SAM Coupé photograph](https://www.samcoupe.com/2021k/sam1.jpg)
and the [Centre for Computing History close-up](https://www.computinghistory.org.uk/userdata/images/large/99/37/product-119937.jpg).
The case is shortened to fit under the display.

## Joysticks and mouse

Open **Joysticks** to use either player's on-screen pad. Each has one
fire button. Select **Cursor keys** (Space or right Alt fires), **WASD + Space**
or **Configure Gamestick** to bind a gamepad. Choose **No mapping** to
return the mapped keys to BASIC. Space fires both sticks if both players
use keyboard mappings.

The SAM joystick splitter shares these keys with the keyboard. For games
that ask you to define keys, use the row for your player.

| Player | Left | Right | Down | Up | Fire |
| --- | --- | --- | --- | --- | --- |
| 1 | 6 | 7 | 8 | 9 | 0 |
| 2 | 5 | 4 | 3 | 2 | 1 |

For mouse-aware software, select **Mouse → SAMCo mouse** and press
**Esc** to release the pointer. The guest receives relative movement and
three buttons. To try it with the SAMCo v1.2 disk, boot the disk, select
**2** and press **Space** at the prompt. Hold the right button to draw.
The left button clears the picture and centers the cursor.

## Hardware and limits

| Component | Current behavior |
| --- | --- |
| CPU and memory | Z80B at 6 MHz, four 16 KiB slots, two ROM halves, 16 or 32 RAM pages, slot A write protection |
| SAM ASIC | 312 lines of 384 T-states, frame and line interrupts, CLUT and border changes, display fetches from physical RAM |
| Display | Mode 4 startup and BASIC tested. Modes 1–3 have initial rendering paths. The full frame contains 624 × 288 dots at half-width pixel aspect |
| Sound | Six stereo SAA1099 channels, two noise generators, two envelopes and a centered one-bit speaker on BORDER D4 |
| Debugging | Z80 register access, tracing, memory map, beam stops, RAM export and screenshots |
| Floppy | One or two independently addressed 1772 controllers with polled data requests at 250 kbit/s |
| Cassette | Timed EAR input and MIC output, pulse playback and TZX recording. The shared electrical behavior of EAR and MIC is provisional |
| Peripherals | Two single-button joysticks, SAMCo mouse and optional 1Mb RAM pack. MIDI is pending |

Memory wait phases, mode 1 slowdown, LINE pulse width, pen counters and
mid-scanline effects are provisional. Booting BASIC establishes firmware
compatibility for this path. Raster accuracy still needs hardware measurements.

The sound model integrates levels over each sample. Noise feedback, the
combined tone and noise levels, envelope clocks, pitch changes during a
note and the analogue balance still need hardware measurements.

## ROM and verification

Both RAM sizes use one [32 KiB MGT 3.0 image](https://zx84files.bitsparse.com/roms/mgt/sam30-plc.rom)
from the [World of SAM ROM archive](https://www.worldofsam.org/products/rom)
(`SAM30-PLC.zip`, [distribution permission](https://www.worldofsam.org/index.php/copyrights/sam-coupe-rom-images)).
The SHA-1 is `58186fd34a8b9c1929913e2b1d7dc4efa507c160`.
The ROM pane accepts a complete 32 KiB replacement.

Run `pnpm exec tsx tools/machine-images.ts screen sam-coupe` to populate
the headless ROM cache and regenerate the startup picture. Then run
`pnpm exec vitest run tests/sam-coupe`. The MGT boot tests also accept a local
file via `SAM_ROM`. They skip when the file is absent. The synthetic ROM,
paging, keyboard and raster tests run offline.

Set `SAM_TOP_GUN_DISK` to the first Top Gun 1Mb Demo `.sad` or its ZIP
to test both RAM sizes through the Disk 2 prompt. The [expansion tests](../../tests/sam-coupe/expansion.test.ts)
also accept `SAM_MASTERDOS_DISK` for a MasterDOS 2.3 RAM disk save and reload.

Set `SAM_MOUSE_DISK` to the extracted SAMCo v1.2 driver disk to include
the [BASIC drawing test](../../tests/sam-coupe/input.test.ts). It checks
the coordinates reported by the driver and the drawn and erased endpoint.

Set `SAM_DOS_DISK` to the path of `SAMDOSVersion2.0.dsk` to include the
[dual-drive test](../../tests/sam-coupe/disks.test.ts). It verifies the ROM
handoff at `$8009`, the distribution disk's AUTO menu, saving to drive 2
and running the reloaded program. The test reads the local fixture and
writes only to a separate in-memory disk.

The [cassette tests](../../tests/sam-coupe/tape.test.ts) include ROM saves
at speeds 112 and 35. Each recording loads on a fresh machine via F7.
The test checks the digits rendered by the reloaded program.

The [inspection tests](../../tests/sam-coupe/inspection.test.ts) compare
the program, variables and `LIST` output in all four modes. The
[snapshot tests](../../tests/sam-coupe/snapshots.test.ts) exercise portable
and browser saves, including invalid input and active peripherals.

### Survey local disks

With a cached ROM or `SAM_ROM`, run
`pnpm exec tsx tools/sam-disks.ts "path to disks" --limit 10`. Supply a
file or a directory containing DSK, MGT, SAD, SDF, TD0 or ZIP files. Each disk
starts in a fresh 512K guest with an empty second drive. Add `--256` to
test the smaller size, `--one-meg` to fit the pack or `--single-drive`
to remove the second controller. For B-DOS try `--single-drive --frames 1350`.
The tool never writes back to the source files. It skips emulator directories
and filenames containing `SimCoupe`.

Each JSON line records a mount error or a boot observation with the image format and geometry. `handoff`
means execution reached `$8009` after F9. This alone cannot establish
that a program works. Check the captured text, BASIC line count and
variable names, or increase the observation time with `--frames 500`
(default 250 frames after handoff). Data disks may have no boot loader.
Use `--screens "new directory"` to capture each final frame for visual
review. The tool numbers the PNGs and refuses to overwrite them.

[Machine source](../../src/machines/sam-coupe/) · [Integration plan](../plans/sam-coupe-integration.md)
