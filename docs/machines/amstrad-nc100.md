# Amstrad NC100, NC150 and NC200

Amstrad's A4-sized Notepad Computer: a Z80, an 80-column by 8-line LCD, a word
processor, calculator, diary, address book and BBC BASIC in ROM, and a memory
that keeps its files on batteries. zx84 runs the UK firmware with its keyboard,
clock and alarms, memory card, sound, and files that outlast a page reload.

The NC150 is an NC100 with twice the memory, a spreadsheet and three games, sold
only in France and Italy. zx84 has both, each with its own firmware (v1.10 French,
v1.11 Italian) and its own keyboard. What it starts with is an unofficial English one,
which Amstrad never made (see below).

The NC200 Notebook is the same design in a clamshell case, with twice the screen,
twice the memory, a spreadsheet, a backlight and a 3.5" disk drive. It runs its UK
firmware (v2.01).

<p align="center">
  <img src="../images/machines/amstrad-nc100.png" alt="The NC100's main menu, which asks for its programs by the colours of the keys"><br>
  <img src="../images/machines/amstrad-nc100-keyboard.png" alt="The NC100 keyboard, with its yellow, red, green and blue keys"><br>
  <img src="../images/machines/amstrad-nc200.png" alt="The NC200's main menu, with a calendar and clock among its programs">
</p>

| | |
| --- | --- |
| **Manufacturer** | Amstrad |
| **Released** | 1992 (NC100), 1993 (NC150, NC200) |
| **CPU** | Zilog Z80 at 4.606 MHz |
| **zx84 kind** | `nc100` — [`src/machines/nc100/`](../../src/machines/nc100/) |
| **Model ids** | `nc100`, `nc150`, `nc200` — the MCP `model` target and `?model=` value |
| **Accuracy** | Per-instruction Z80; the 10 ms key scan and its interrupt fall at their own T-state. The LCD has no raster and is drawn from RAM 50 times a second |
| **Status** | All run their own firmware and its programs; the printer and serial ports are not connected to anything |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| NC100 (`nc100`) | 1992 | 64 KB, battery-backed | 256 KB | 480×64 monochrome LCD | Two-channel beeper | Files in RAM; memory card up to 1 MB | |
| NC150 (`nc150`) | 1993 | 128 KB, battery-backed | 512 KB | As the NC100 | Two-channel beeper | As the NC100 | Our own unofficial English, or French or Italian from the flags in the model menu |
| NC200 (`nc200`) | 1993 | 128 KB, battery-backed | 512 KB | 480×128 monochrome LCD, backlit | Two-channel beeper | As the NC100, and a 720 KB 3.5" drive | |

### ROM sets

| Model | Locale | ROM pages | Source |
| --- | --- | --- | --- |
| NC100 | UK | One 256 KB image (sixteen 16 KB pages) | Hosted |
| NC150 | French, Italian | One 512 KB image each (thirty-two 16 KB pages) | `amstrad/nc150-fr.rom`, `amstrad/nc150-it.rom` |
| NC150 | Unofficial English | The Italian NC150's and the NC200's, both unmodified, put together in the browser | `amstrad/nc150-it.rom`, `amstrad/nc200.rom` |
| NC200 | UK | One 512 KB image (thirty-two 16 KB pages) | Hosted |

A different image can be loaded in the ROM pane or dropped on the window. A 256 KB
one is taken for an NC100's, and a 512 KB one for an NC150's or an NC200's if it says
so inside. Pick the NC150's language in the model menu first: the keyboard follows
the menu, not the ROM.

### The unofficial English NC150

Amstrad sold the NC150 in France and Italy only. This is zx84's own answer to what a
UK one might have been: the Italian NC150's programs with the UK keyboard, the English
spelling checker, and English text throughout, with the decimal point and commas of an
English spreadsheet. Its system settings give the version as "v1.11 (zx84)".

- **No modified ROM is stored or hosted.** Each time the machine starts, zx84 lays
  parts of the NC200's ROM over the Italian one in memory. The repository holds where
  each part goes, the few words neither ROM has, and the changes to the pictures that
  carry text. [`english-nc150.ts`](../../src/machines/nc100/english-nc150.ts)
- **It checks both ROMs first.** If either is not the one expected, it changes nothing.
  A 512 KB ROM loaded by hand is used as it is.
- **Its keyboard is the NC100's**, on the NC150's case. No real one exists to copy.
- **It keeps its own files**, apart from the French and Italian machines'.

How it was made is in [the plan](../plans/nc150-english.md).

---

## Built-in hardware

| Part | Status | Notes |
| --- | --- | --- |
| Z80 CPU | ✅ | Shared core; interrupt mode 1; the On/Off button is its /NMI while it runs |
| Gate array — paging | ✅ | Ports 10h–13h map a 16 KB page of ROM, RAM or memory card into each quarter of the address space. [`nc100-memory.ts`](../../src/machines/nc100/nc100-memory.ts) |
| Gate array — LCD | ✅ | 480×64 dots read from a 4 KB block of RAM that port 00h picks, 64 bytes to a line; on the NC200, 480×128 from an 8 KB block, and its backlight on port 70h. [`nc100-video.ts`](../../src/machines/nc100/nc100-video.ts) |
| Gate array — interrupts | ✅ | Key scan, printer acknowledge and the two serial sources, masked by port 60h and reported by port 90h, active low. The NC200 has the bits in another order, and adds the On/Off button and the disk controller. [`asic.ts`](../../src/machines/nc100/asic.ts) |
| Gate array — power latch | ✅ | Port 70h switches the machine off, which stops the CPU and blanks the LCD |
| Keyboard | ✅ | 64 keys as ten bytes at B0h–B9h, scanned every 10 ms; reading the last acknowledges the interrupt on the NC100. The NC200 has eight of the top row's keys wired elsewhere; the NC150 has the NC100's keys with other characters on them. [`nc100-keyboard.ts`](../../src/machines/nc100/nc100-keyboard.ts) |
| Beeper | ✅ | Two square-wave channels, ports 50h–53h. [`beeper.ts`](../../src/machines/nc100/beeper.ts) |
| TC8521 clock (NC100, NC150), MC146818 clock (NC200) | ✅ | Follows the host's time from wherever the user sets it, whether the page is open or not. Its alarm switches the machine on. [`tc8521.ts`](../../src/cores/tc8521.ts), [`mc146818.ts`](../../src/cores/mc146818.ts) |
| µPD765A disk controller (NC200) | ✅ | Shared core with one drive at E0h–E1h; its Terminal Count and motor lines are on ports 20h and 30h. [`upd765a.ts`](../../src/cores/upd765a.ts) |
| Memory-card slot | ✅ | A drive: cards of 16 KB to 1 MB, with the write-protect switch. The battery warnings always read healthy |
| µPD71051 serial port | ◐ | The chip and its interrupts work; nothing is on the other end |
| Parallel port | ◐ | Bytes are accepted and collected, but not printed or saved |

---

## Media formats

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.card`, `.crd` | Memory card | Card slot | ✅ | ✅ | A plain image of the card. The slot is in the Drives pane with the NC200's A:, and makes blank cards too, for the firmware to format |
| `.img`, `.ima` | PC disk | NC200 drive A: | ✅ | ✅ | 720 KB disks, as a PC reads them |
| `.dsk` | Disk | NC200 drive A: | ✅ | ✅ | What anything but a plain PC disk saves as, the firmware's own program disks included |
| `.hfe`, `.scp`, `.td0` | Disk | NC200 drive A: | ✅ | ◐ | HFE saves as HFE; the others as `.img` or `.dsk` |
| `.nc100state` | Snapshot | Machine | ✅ | ✅ | zx84's own exact save state for any of them, card and disk included (see below) |

**What the batteries keep.** The RAM, with the user's files in it, the clock and
the card are stored in the browser and come back with the page. The firmware only
trusts its memory after an orderly switch-off, so a copy is taken as if the On/Off
button had just been pressed; the running machine is not disturbed. An NC200 using
its disk ignores the button until it has finished, so the copy waits too. **Clear
memory** in the Hardware pane is the same as taking the batteries out.

**Snapshots.** `.nc100state` is zx84's native save state (magic `ZXNC`): the Z80,
the RAM and paging, the gate array, the serial port, the clock and the card, and on an
NC200 the disk controller and its disk. The header carries the ROM's CRC. Loading one replaces everything in the machine's
memory, files included, and puts the clock on by however long ago it was saved.
Held keys are not part of it. The same state without the card or disk resumes a refreshed
page.

**Save menu exports:** Snapshot `.nc100state`, PNG screenshot, RAM `.bin` (64 KB, or 128 KB from an NC150 or NC200).

---

## Emulation features

| Feature | Status | Notes |
| --- | --- | --- |
| On/Off button | ✅ | On the on-screen keyboard. While the machine is on, the firmware puts its state away and switches itself off; the next press carries on from there |
| Waking | ✅ | Any key wakes a Notepad that has switched itself off, since a PC keyboard has no On/Off button |
| Alarms | ✅ | The firmware leaves its next alarm in the clock as it switches off, and shows the alarm call when the clock switches it back on. An alarm that passed while the page was closed is not sounded late |
| Status-bar LEDs | ✅ | `kbd`, `beep`, `text`, and `dsk` on the NC200 |

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger (breakpoints, stepping, disassembly) | ✅ | Shared Z80 debug service |
| Trace | ✅ | Shared Z80 trace engine |
| Memory Layout pane | ✅ | What each 16 KB window shows |
| Screen OCR / TEXT overlay | ✅ | 80×8 cells of 6×8 dots (80×16 on the NC200), matched against the plain and bold fonts in the ROM, in any mix of bold, italic, underlined and inverse. In the overlay, rules and arrows stay in the picture, as does anything off that grid, such as the calculator's large digits. The NC150's ROMs have the same fonts. A ROM without them reports that OCR is unavailable |
| BASIC listing | ✗ | BBC BASIC programs are not listed |
| Software library | ✗ | `library: false` |
| On-screen keyboard | ✅ | All 64 keys and the On/Off button. Function, Control, Symbol and the Shifts stay down until the next key, so a menu's "press YELLOW & RED" takes two clicks |
| Host keyboard | ✅ | Characters are typed by what they are, whatever the host's layout. **Escape** Stop, **Backspace** ←Del, **Delete** Del→, **left Alt** or **F1** Function (yellow), **right Alt** or **F2** Symbol, **F10** or the menu key Secret/Menu, **←** red, **→** green, **↓** blue, and on the NC150 and NC200 **↑** white. On the French and Italian NC150, Shift and Symbol are pressed for any character that needs them, and a letter with Function or Control goes to the key it is printed on |

---

## Known issues

None known.

## Not emulated

- **Printing.** The parallel port's bytes go nowhere the user can see.
- **Serial port.** Nothing can be connected, so file transfer and the terminal find no one there.
- **Low batteries.** Every battery always reads as good.
- **The NC150's disk drive.** An external 3.5" drive was sold for it. How it was connected is not known to us.
- **The NC200's disk fault signal.** Port 90h has a bit for it, which never comes on.

## Faithful quirks

- **A cold start asks for the time.** With its memory cleared, the firmware starts at 00:00 on 1 January 1990, and the NC100's opens the clock.
- **It switches itself off.** After five minutes without a key, as the real one does to save its batteries. The count only starts right with the first key: a cold machine that is never touched takes about fifteen.
- **The Italian NC150 asks for the date until it has a real one**, and so does the English one made from it. It takes any date before 1992 for a clock that was never set, and goes back to 1 January 1990 at each switch-on. The files are not touched.
- **The French NC150's Maj/Min locks the whole keyboard.** It shifts the digits and punctuation too, and Shift does not undo it. The Italian lock is for letters alone.
- **The English NC150 is not word for word an NC100.** Its firmware is newer: dates have no leading zero, some menus have an entry more, and some lists show a line more on each page.
- **The NC150's accents wait for a letter.** ^ and ¨ on the French keyboard, and °, ¨ and ^ on the Italian one, appear on the letter typed next. A French PC's own accent key works them; from another PC, use the on-screen keys.
- **The NC200's backlight setting waits.** Changing it in the system settings takes effect at the next switch-on. On "Auto" the light goes out after a minute without a key.
- **The calculator has its own number keys.** It takes the green legends, not the top row: 7 8 9 are in their usual places, but 4 5 6 are U I O, 1 2 3 are J K L and 0 is M. The top row's 1 to 5 do nothing there, its 6 is memory recall and its 0 divides. A PC's numeric keypad sends the top row's keys, so it is no different.
- **Keys that arrive in one scan are taken one at a time.** The firmware keeps one new key from each scan, so two host keys that land together are shown to it 10 ms apart.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| [`tests/nc100/nc100.test.ts`](../../tests/nc100/nc100.test.ts), [`nonvolatile.test.ts`](../../tests/nc100/nonvolatile.test.ts) | Port decode, paging, interrupts, beeper, card rules, and what is kept and when | Unit test |
| [`tests/nc100/keyboard-power.test.ts`](../../tests/nc100/keyboard-power.test.ts) | Host keys to matrix, the On/Off button, and a document that survives a reload on the real firmware | Unit test |
| [`tests/nc100/keyboard-face.test.ts`](../../tests/nc100/keyboard-face.test.ts) | On-screen caps, geometry and latching; every printing cap types its legends into the real word processor | Unit test |
| [`tests/nc100/ocr.test.ts`](../../tests/nc100/ocr.test.ts) | The grid, each style, the overlay, and the real main menu | Unit test |
| [`tests/nc100/snapshot.test.ts`](../../tests/nc100/snapshot.test.ts) | Exact resume, damaged files refused, card, clock and power state | Unit test |
| [`tests/nc100/nc200.test.ts`](../../tests/nc100/nc200.test.ts), [`tests/cores/mc146818.test.ts`](../../tests/cores/mc146818.test.ts) | The NC200's memory, display, interrupts, keys, disk drive, snapshots and clock, through its ports; and the real firmware's menu, typing, copying a document to a PC disk, and a reset part-way through using one | Unit test |
| [`tests/nc100/nc150.test.ts`](../../tests/nc100/nc150.test.ts) | The NC150's memory, languages, host keys, faces and snapshots; and on both real firmwares the menu, the spreadsheet, every cap plain, shifted and with Symbol, the accents, and a document that survives a reload | Unit test |
| [`tests/nc100/english-nc150.test.ts`](../../tests/nc100/english-nc150.test.ts) | The English NC150: the list of parts, the checker's answers and every key against the NC100, and the Function commands against the Italian NC150 | Unit test |
| [`tests/nc100/english-nc150-screens.test.ts`](../../tests/nc100/english-nc150-screens.test.ts) | Its screens and menu letters against the NC100; its sums, all seven demonstration sheets and a sheet that is kept against the NC200 | Unit test |
| [`tests/nc100/alarm.test.ts`](../../tests/nc100/alarm.test.ts), [`tests/cores/tc8521.test.ts`](../../tests/cores/tc8521.test.ts) | The clock and its alarm, and the real firmware waking to show an alarm call | Unit test |

The tests that run the real firmware are skipped where its ROM is not in `mcp/.cache/nc100/`.
