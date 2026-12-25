# SAM Coupé verification notes

[Integration plan](sam-coupe-integration.md) · [Machine guide](../machines/sam-coupe.md) · [Hardware specification](https://github.com/damieng-zx/sam-coupe-spec)

These observations describe ZX84 running local media and synthetic programs.
Use the stated ROM, memory configuration and checkpoints when repeating a run.
Hardware comparisons remain open where noted.

- [Expansion RAM](#expansion-ram)
- [Disk loading](#disk-loading), including [Prince of Persia](#prince-of-persia-on-256k-and-512k)
  and the [read-only controller test](#read-only-drive-1-test)
- [Display and debugger timing](#display-and-debugger-timing)
- [Paused snapshot comparison](#paused-snapshot-comparison)
- [Mouse packet checks](#mouse-packet-checks)

## Expansion RAM

The [expansion tests](../../tests/sam-coupe/expansion.test.ts) cover these
mappings and save states. MasterDOS 2.3 reported 1024K external on both
models. With 512K internal, Daton Walker and Metempsychosis reached their
graphics, and both TransDisk variants reached the target-disk prompt after
`BOOT 1` from MasterDOS and a disk swap. Testing stopped before copying.
All four also passed the 160-track D3 format on 256K with unit 1.

Top Gun 1Mb Demo Disk 1 exposed a difference between detection and
allocation. Its MasterDOS probes all 256 selectors, but its RAM disk
allocator searches down from `$FF` through `$20`. Lower page numbers
refer to internal RAM during transfers. A pack at unit 0 reports 1024K
but only 32 external pages are available to the allocator. Unit 1 puts
all 64 pages at `$40–$7F`. The Memory pane still numbers them 0–63.
The two FORMATs at lines 12 and 13 (109 and 86 tracks) then succeed
on both SAM models. Both reached the Disk 2 prompt, copied files 4–8,
requested Disk 1 again and continued into the demo.

## Disk loading

### B-DOS drive detection

The local B-DOS distribution's `BDOSINFO.T` describes single-floppy operation
and a hard disk as the second drive. In 1.7J the probe writes `$A0` to `$F7`,
then selects other registers through `$F5`. With a fitted drive 2 those
writes only change its data and track latches. The loop at `$690C` checks
Escape and reads `$F6` and `$F7`. It repeats while bit 7 of the second read
is set. No command is pending to change that byte. Inserting a blank disk
has no effect.

Use the shared `drive-count:sam-coupe` setting. With one module, reads of
`$F0–F7` return `$FF` and writes have no effect. The earlier presence test
then takes the absence path. Eleven local images passed detection this way,
including 1.4e, 1.5a, 1.6c, 1.7d/g/i/j/n/q, Blancmange Burps 2 and Open 3D.
The 1.4e and Open 3D disks have no AUTO file. With both drives fitted,
Escape followed by F9 lets these disks continue without changing the bus.

### Damaged SDF record

The Prince of Persia SDF examined here has valid ID checksums but a
damaged record at cylinder 11, head 1 (record 91). Its 512-byte sectors
end midway through the game's 1,022-byte payloads. The first ends in
`FF 00`, which the guest follows to head 1, cylinder 127, sector 0.
The local TransDisk disk's BASIC lines 350 and 450–510 specify seven
sectors for the 6,655-byte `intro` file starting at track 139, sector 1.
All four surviving 512-byte prefixes and the 1,545 bytes on the next
track match that file. Rebuilding just record 91 in a separate copy as
five 1,024-byte sectors with two-byte links reached level 1 on 512K.
The sector order is inferred. Never patch an image during normal import.

### Prince of Persia on 256K and 512K

The two local Revelation disks have different boot programs. The table
identifies the uncompressed images by SHA-256 prefix. Each run started
with MGT 3.0 and two drives and used the disk auto-boot sequence.
Space was pressed after the game title appeared or, for the failed
DSK boot, after the startup bars returned. The times below are checkpoints
from power-on, sampled every 25 frames on ZX84. Turbo changes wall time.

| Disk | 256K internal | 512K internal |
| --- | --- | --- |
| Raw DSK `3678d081cd42` | Returned to startup bars after 380 sector read commands | Level 1 after 504 reads |
| SDF `6d3ee0560dee` | Title by frame 1,725, then level 1 | Title by frame 5,850, then level 1 |
| SDF with only record 91 reconstructed | Same reads and display as the original on 256K | Title by frame 1,550, then level 1 |

For each model, repacking the raw DSK sectors as SDF or extended DSK
gave the same read sequence, sampled screen checksums and post-Space
result as the original. Repacking the SDF sectors as extended DSK also
preserved the results. The 1Mb RAM pack made no difference. Neither
loader used its page selectors. These checks cover entry into level 1.

**DSK demo.** The boot sector loads SAMDOS 2 and `AutoPoP` identifies
itself as a demo. BASIC line 100 loads CODE files 1 through 10 at their
stored addresses. File 6 loads 3,584 bytes into page 13 at offset `$1800`.
On 256K the DOS page indicator at `$5BC2` is 13. During the transfer both
B and C map page 13, so writes to `$9800–$A5FF` change `$5800–$65FF` in
the running DOS. After the read from cylinder 60, head 0, sector 7,
execution entered overwritten code at `$5D3C` and reached the ROM reset
entry via `$5D41`. On 512K SAMDOS occupies page 29, clear of that load.

In a diagnostic run on 256K, buffering the transfers to page 13 from
files 6 and 10 kept DOS intact. Applying those bytes just as file 11
entered the game at `$C000` produced the same level 1 frame checksum as
the unmodified 512K run. Only the temporary test harness delayed these
writes. Normal paging must still let the guest overwrite its own data.

**SDF loader.** The native loader compares its saved page value at
`$0045` against `$10`. With `$0E` (256K) it skips the extra loads at
`$0076`. The common load crosses into absent page 16 at the end of a
transfer. In ZX84 the link reads as `FF FF`. Ten failed reads follow,
then the loader continues to the title. It never requests the short
sectors on cylinder 11, head 1.

With `$1E` (512K) the loader takes the extra path. It reads the damaged
`intro` chain described above. After ten attempts at sector 0 the
loader starts a restore command. The next sector register write arrives
while the controller is busy. ZX84 ignores that write, leaving sector 0
selected. Six more groups of ten failed reads follow before execution
continues. An earlier check ended at frame 4,559, still inside these
retries. The palace screen alone is insufficient evidence of a hang.
On the reconstructed track the 512K run made no such requests. The
busy-write behavior and absent-page read value still need hardware
confirmation.

### Does the VL1772 ignore a sector write during RESTORE?

This is the unresolved part of the 512K Prince of Persia delay. The
[drive specification](https://github.com/damieng-zx/sam-coupe-spec/blob/main/disk.md)
limits **commands** during BUSY. It leaves writes to the separate
**sector register** during head motion unspecified. The
[controller](../../src/cores/wd1772.ts) currently ignores them.
Treat the following as ZX84 measurements pending a hardware check.

On the original SDF, 70 completed READ SECTOR commands returned status
`$90` (motor and record not found), with zero data bytes. The Z80 loader
issued every retry. It keeps a retry counter at `$01C8` and returns to
its caller after the tenth failure. The first ten reads requested
cylinder 127, head 1, sector 0 from the broken link. The next six loads
requested **sector 1** on cylinders 13, 18, 23, 60, 28 and 55. Every
sector selection arrived 723–863 T-states after the preceding RESTORE
(`$09` on `$E4`). All six writes to `$E2` were ignored, so the controller
searched for sector 0 ten times on each cylinder.

An isolated harness changed one condition per run. The last column
gives the first 25-frame checkpoint showing the title after power-on.

| 512K experiment | Failed reads | Title frame |
| --- | ---: | ---: |
| Unmodified disk and controller | 70 | 5,850 |
| Shorten the missing ID search from five revolutions to four | 70 | 5,150 |
| Halve RESTORE duration | 70 | 5,375 |
| Accept only the first busy sector write | 10 | 2,500 |
| Apply the sector write when RESTORE completes | 10 | 2,500 |
| Change only the bad link from `FF 00` to `FF 01` in memory | 10 | 2,500 |
| Reconstruct record 91 in a separate image | 0 | 1,550 |

The `FF 01` control still points beyond the disk but leaves the register
at 1. This isolates the stale register from the damaged track. Eight
other boot images, including SAMDOS, MasterDOS, B-DOS and Lemmings,
made no sector writes during BUSY in normal startup or when a sector
was temporarily hidden for three failed reads. Those runs cannot
resolve the chip behavior.

#### Read-only drive 1 test

Start from fresh BASIC with a formatted, write-protected disk in drive 1.
Run the listing below. Both trials seek to cylinder 13 and preselect
sector 0. Trial 0 issues RESTORE alone. Trial 1 runs a short routine
that disables interrupts, sends the same RESTORE, waits in a counted
loop, writes 1 to the sector register, enables interrupts and returns.
The two OUT transfers were 864 T-states apart in ZX84. The final idle
write checks that sector 1 can be selected normally. No command writes
data to the disk.

```basic
10 clear 65535
20 poke 65536,243,62,9,211,228,6,51,16,254,62,1,211,226,251,201
30 cls: print "SAM drive 1 sector test"
40 out 224,0
50 if in 224 band 1 then go to 50
60 for n=0 to 1
70 out 227,13: out 224,26
80 if in 224 band 1 then go to 80
90 if not (in 225=13) then stop
100 out 226,0
110 if in 226 then stop
120 if n=1 then go to 150
130 out 228,9
140 go to 160
150 call 65536
160 let b=in 224 band 1
170 if in 224 band 1 then go to 170
180 if in 225 then stop
190 print "trial ";n;" busy ";b;" sector ";in 226
200 next n
210 out 226,1
220 print "idle sector ";in 226
```

Both BUSY readings must be 1, the trial 0 sector must be 0, and the
idle sector must be 1. If those controls pass, trial 1 returning **0**
supports the current model. A **1** means that the selection survives
RESTORE and the extra 60 failures need rechecking. End-of-command
readback alone cannot distinguish immediate latching from deferred
application. Record the controller marking and both trial lines when
comparing physical drives. Both ZX84 RAM models gave 0 in trial 1
with the current controller and 1 with a diagnostic latch enabled.

### Distinguishing media failures from controller faults

For a standard SAMDOS image, follow each directory entry through its
510-byte payloads and two-byte links. Compare the chain against the
sector count, allocation bitmap and length in the nine-byte file header.
Check the final link, reject loops and check for sectors shared by files.
These are offline diagnostics. Custom formats need their own interpretation.

The following checks used MGT 3.0 and separate local copies. None of the
reconstructed files or media belong in the repository.

- The raw and SAD versions of **TransDisk & GameDOS** have identical
  sector contents. After cylinder 5, sector 10 the bootstrap requests
  cylinder 180. The link encodes cylinder 52 on head 1. Exchanging the
  last 11 DOS sectors with 11 data sectors on head 0 and updating the
  links, starting addresses and bitmaps preserves all 53 file payloads.
  F9 then reaches the target disk prompt on 512K with the One Meg pack.
  Keep the physical seek and the filesystem's side encoding separate.
- The **Haxagonia** loader requests `hscr`. A SamCo birthday compilation
  has that screen alongside identical `hinit` and `hprgdemo` files.
  Adding only the missing screen restored the title and main menu.
- **NET 23** has a 12,274-byte run of alternating `0F 0E` in the compressed
  TD0 stream at byte offset 539,648. The intact prefix contains 1,426
  sectors with valid data checksums. Of 42 directory entries, 39 have
  complete chains and matching bitmaps. The three incomplete files are
  `Back2_9`, `Back2_10` and `back2_11`. A separate copy with compacted
  entries and a slideshow limit of 39 read all 37 pictures and wrapped
  to the first. Keep normal TD0 import strict.
- With no usable directory, scanning for complete, disjoint SAM file
  chains found 41 candidates on **Sam Adventure System v1.2**, 13 on
  **PC2SAM Disk 6** and 28 on **Pictures & Demos**. File chains alone
  cannot establish original filenames, autorun settings or which files
  had been deleted. Using v1.0 metadata as a guide recovered both
  Adventure System menu options. Disk 6's surviving BASIC loader and
  Disk 5's matching title data allowed a partial slideshow to cycle
  through 11 surviving pictures with the **1** key. The filenames and
  positions of three missing pictures remain inferred.

## Display and debugger timing

### Palette and throughput checks

For a synthetic Mode 3 check, change CLUT entry 0 during a solid row
at line T360. On the 624-dot raster including the border, the transition
falls at x = 2 × (360 − 104) = 512. Applying the palette at fetch time
would defer it to x = 520.

**Big Scroller** changes entry 0 at frame T99840, the beginning of
interval 260. The last eight dots of row 191 are still visible at
raster x = 560–567. They take the new colour before the right border.

**FIDZI Speed Test** provides a separate contention check. In Mode 3,
the ROM test reported 5.988 MHz. RAM reported 4.883 MHz with video on
and 5.561 MHz with video off. These are guest throughput estimates.
The clock remains 6 MHz. The [raster tests](../../tests/sam-coupe/hardware.test.ts)
cover the group boundaries without requiring any disk images.

### Beam reads and display timing checks

The [display bus tests](../../tests/sam-coupe/display-bus.test.ts) run a
synthetic Mode 3 program. Its LINE handler schedules the next row, samples
HPEN and changes CLUT entry 0. One frame should record rows 0–191 exactly
once and show alternating single dots. The second index changes from 1
to 2 when display fetches cross the 16 KiB boundary at row 128. In the
current model, relative to each LINE compare, the next LINE write finishes
at T40, the HPEN sample lands at T63 and the CLUT write finishes at T96.
These phases are observations for comparison with hardware.

LPEN bit 0 follows the output CLUT address, including the final four T of
the picture across the line boundary. The first of the two dots per T is
a provisional choice. Effective SOFF freezes both coordinates until the
screen is enabled. This can happen by changing VMPR with BORDER bit 7
already set. A disabled screen adds the held coordinates to the ASIC
snapshot section. Older saves without them load with zero coordinates.

With MGT 3.0 and 512K, these samples had constant accepted interrupt
counts per frame. The counts include FRAME whenever the guest accepted
it. The demos polled HPEN. The LPEN checks use synthetic inputs.

| Disk and screen | Mode at sample start | Frames sampled | Accepted INT per frame |
| --- | --- | ---: | ---: |
| Solar Flare menu | 3 | 50 | 3 |
| The Entropy Experience startup text | 3 | 70 | 0 |
| SCPDSA menu | 3 | 50 | 8 |
| Kinetik credits | 3 | 70 | 2 |
| Big Scroller | 4 | 60 | 16 |
| Scrolly Bars and Bouncy Balls | 4 with Mode 2 splits | 60 | 97 |

FIDZI's video toggle changed RAM throughput only in modes 3 and 4. The
Mode 1 and 2 results stayed constant for both memory sources. These
checks cover guest behaviour without establishing physical WAIT phase.

### Internal RAM and raster writes

[The local timing specification](https://github.com/damieng-zx/sam-coupe-spec/blob/main/timing.md)
gives a steady-state comparison for consecutive instructions in internal
RAM. The [contention tests](../../tests/sam-coupe/contention.test.ts)
sweep all eight starting offsets and discard the initial alignment step.

| Operation | Normal border or effective screen disable | Picture fetches |
| --- | ---: | ---: |
| NOP or HALT fetch | 4 T | 8 T |
| LD A,(HL) or LD (HL),A in internal RAM | 8 T | 16 T |
| OUT (F8),A | 16 T | 24 T |

The current model checks the next four-T slot before deciding whether
the display owns it. For example, a memory request at line T125 reaches
T128, the first display fetch, and waits until T132. At T381 the next
slot is T384, already outside the fetch window. Using the first slot
of each fetch group for the CPU previously allowed an immediate OUT
every 16 T even during active display. The measured wait windows and
steady-state comparison support giving that slot to the display. The
absolute WAIT sampling edge still needs confirmation on a physical SAM.

The [raster disk](../../tests/sam-coupe/raster-disk.ts) boots directly
with F9 and needs no DOS. Its interrupt handler schedules each Mode 3
row and executes eight register outputs followed by a black reset.
[Boot tests](../../tests/sam-coupe/boot.test.ts) check alternating
single dots across both RAM models. In this implementation the first
red dot is at picture x = 24. The eight red and green bands each occupy
48 dots and end at x = 408 exclusive. For a board comparison, record the
first transition and subsequent spacing separately. Capture LINE,
memory requests, WAIT and I/O strobes relative to horizontal sync.

The six demo windows above retained their LINE programs and interrupt
rows after the slot change. Poll counts and within-line write times
changed. For example, the Entropy startup made 176,960 HPEN reads over
70 frames, down from 187,880. FIDZI's displayed Mode 3 RAM result stayed
at 4.883 MHz, so that benchmark alone cannot distinguish these timings.

### Screen writes close to a fetch

The second diagnostic in [raster-disk.ts](../../tests/sam-coupe/raster-disk.ts),
`fetchRaceDisk()`, boots with F9. Each LINE handler writes two adjacent
Mode 3 bytes and restores them on the same line. Every 32 rows the target
moves right by one four-byte group. The contents of RAM after a frame
should be `11` hex throughout the picture, regardless of the marks seen.

ZX84 writes the right byte (white) at line T143 and the left byte (green)
at T151. It restores them at T175 and T183 respectively. Each byte covers
four dots. For comparison on a board, record which bands show each colour
and whether the marks remain stable. These are predictions of the current
bus phase. The fetch times refer to the target group, before the DAC delay.

| Picture rows | First target dot | Fetch | Left byte | Right byte |
| --- | ---: | ---: | --- | --- |
| 0–31 | 32 | T144 | background | white |
| 32–63 | 48 | T152 | green | white |
| 64–95 | 64 | T160 | green | white |
| 96–127 | 80 | T168 | green | white |
| 128–159 | 96 | T176 | green | background |
| 160–191 | 112 | T184 | background | background |

In modes 3 and 4 each screen byte has a single fetch per frame while
the mapping is fixed. Before changing RAM, catch up only if that fetch
has passed and the renderer has yet to process it. A change of VMPR
first completes any pending fetches using the previous mapping.

Across the six windows above, a separate replay reconstructed all
64,696,320 dots from initial RAM, display registers and timed writes.
Of 432,001 writes in the mapped packed picture, 136,019 changed a byte.
Only two changes were within eight T of the corresponding fetch, both
in Kinetik's credits on page 31. At row 155, x = 152, the store at
T85831 beat the fetch by one T. At row 130, x = 292, the store at
T76311 missed it by seven T. The display bus tests reproduce these
cases with synthetic instructions. The replay checks consistency with
the chosen timing model. Absolute phase still needs a hardware trace.

### Comparing register delays at the same beam position

The local specification's V2 experiment separates output changes from
fetch changes. Boot `registerDisk()` from [raster-disk.ts](../../tests/sam-coupe/raster-disk.ts)
with F9. The starting pattern alternates red and green dots. A single
LINE handler executes the same pair of OUT instructions on every row,
selecting the port and values from a table. The first OUT completes at
line T256 in ZX84. The second follows five NOPs later.

| Rows | Change | Restore | Predicted effect in picture dots (inclusive) |
| --- | --- | ---: | --- |
| 0–31 | CLUT entry 0 | T320 | Solid green at 248–375 |
| 32–63 | HMPR quartet | T320 | Solid green at 248–375 |
| 64–95 | VMPR page pair | T320 | Solid green at 256–383 |
| 96–127 | VMPR Mode 3 to 4 | T320 | Solid green at 256–383 |
| 128–159 | BORDER screen disable | T288 | Black at 248–319 |
| 160–191 | VMPR bit 0 only | T320 | Alternating dots throughout |

At two dots per T, the current output position is 2 × (256 − 132) = 248.
A group fetched at T256 reaches the output four T later at dot 256.
Screen disable shortens the instruction sequence by freeing RAM slots.
At T288 the first enabled fetch starts, with visible output at T292.
The [display bus tests](../../tests/sam-coupe/display-bus.test.ts)
also sweep each operation over the 32 group starts without firmware.

For a physical comparison capture the two I/O strobes, WAIT, horizontal
sync and RGB. Check the eight-dot displacement between bands separately
from the absolute horizontal position. Record whether the last band
stays unchanged. These predictions still need hardware confirmation.

A separate replay of the six demo windows (360 frames, 512K) held CPU
and memory timings fixed and delayed CLUT writes by four T. Only Big
Scroller changed, with 144,728 border dots and 46 picture dots affected.
All 46 fell in the last eight dots of row 191 across six frames. A write
to pen 0 at T99840 coincides with the start of interval 260, while the
last picture dots are leaving the ASIC. The ROM-free regression includes
the case where pen 1 occupies the first two of those dots.

Delaying VMPR alone by one eight-T fetch group had no visible effect.
All 120 changes in Scrolly Bars and Bouncy Balls landed at line T40,
T48 or T56, well before the next fetch. None of the six windows changed
the HMPR quartet or screen disable state. The diagnostic covers these
otherwise untested transitions.

### Moving a mode change across every fetch group

The six screened demo windows contain 120 VMPR writes, all in Scrolly
Bars and Bouncy Balls. A replay of the logged writes reproduced the
active picture in all 360 frames. Holding CPU timing, palette updates
and RAM writes fixed, delay only the effect of VMPR on display fetches.
In this model a write exactly on a fetch applies to that fetch.

| Added delay | Switches affecting RGB | Affected frames out of 60 | Different dots |
| ---: | ---: | ---: | ---: |
| 72 T | 0 | 0 | 0 |
| 73 T | 6 | 6 | 18 |
| 81 T | 22 | 16 | 84 |
| 128 T | 81 | 56 | 416 |
| 384 T | 120 | 60 | 6,376 |

The latest writes at T56 have 72 T to spare before T128. Even a missed
fetch can be invisible if both modes give the same colours. For example,
in the first sampled frame the switch at row 171 T56 first changes RGB
at x = 128. Its first eight groups look identical in both modes.

For a more sensitive comparison boot `modeSweepDisk()` and then
`modeSweepDisk(true)` from [raster-disk.ts](../../tests/sam-coupe/raster-disk.ts)
with F9. Each LINE handler sets the source mode at T104 on an even row.
In each band, number the row pairs from n = 0 to 31. The first disk
switches at T128 + 8n. The extra NOP in the second disk puts the switch
one fetch later. Odd rows stay in the destination mode for reference.

| Rows | Switch | Repeated source pen indices | Repeated destination pen indices |
| --- | --- | --- | --- |
| 0–63 | 3 → 4 | 0, 1, 2, 3 | 1, 1, 11, 11 |
| 64–127 | 4 → 2 | 1, 1, 11, 11 | 4, 4, 5, 5 |
| 128–191 | 2 → 3 | 4, 4, 5, 5 | 3, 2, 1, 0 |

The first band decodes the same byte `$1B` at both resolutions. Mode 2
uses bitmap `$AA` and attribute `$2C` on a separate page. The last band
reads `$E4` from the upper packed page. Compare the even rows at dots
16n through 16n + 15. Exactly 12 dots per pair differ in the first
band and 16 in the other bands, a total of 1,408 dots per frame.
On rows 62, 126 and 190 the later OUT ends at T384. The last eight
dots are still in flight but all 32 groups have already been fetched.

The [boot tests](../../tests/sam-coupe/boot.test.ts) check both disks on
256K and 512K. The [bus tests](../../tests/sam-coupe/display-bus.test.ts)
check all six directions at T256 on row 128 without firmware. ATTR can
reflect the new group immediately while LPEN and RGB retain the outgoing
group through T259. These are model predictions. On a physical board
capture sync, VMPR write strobes, WAIT and RGB together to separate
instruction timing from the delay between fetch and output.

### Separating screen blanking from palette changes

The same six demo windows made no BORDER writes in 360 frames. A separate
table reserved T128, T136, …, T376 on each picture row. For each internal
RAM request in Modes 2–4, round up to the next multiple of four T and
skip a further four T if the slot is reserved. All 5,586,947 requests
matched this schedule. Display fetches delayed 1,329,042 requests,
including 16,680 arriving at T125–127 that had to wait for T132. Another
17,519 at T381–383 got the free T384 slot. All six frame sequences
retained their original hashes.

To exercise SOFF, boot [blankingDisk](../../tests/sam-coupe/raster-disk.ts)
with F9, then repeat with its palette control. Both disks run the same
instructions. Only the port changes. At T160 the handler writes `$80`
to BORDER or CLUT 0. It jumps through HL, executes 0–31 NOPs, then
writes `$22` to the same port. Each even row adds one NOP within a band.
Odd rows show the undisturbed pattern.

| Rows | Mode | BORDER effect | CLUT 0 effect |
| --- | --- | --- | --- |
| 0–63 | 3 | Black across both pens | One green dot survives per four |
| 64–127 | 4 | Black across both pens | Two green dots survive per four |
| 128–191 | 2 | Picture unchanged, late restores leave red in the right border | Two green dots survive per four |

Count one opcode fetch for the jump, one per NOP and two for the OUT.
With SOFF effective each costs 4 T. With video active the first 28 cost
8 T each, then the right border gives the CPU every 4 T slot. Add 4 T
for I/O and round up to the next 8 T boundary. The first restore lands
at T176 with SOFF and T192 with fetching active. With 31 NOPs those
times become T304 and T416. The palette changes immediately. After
SOFF, the first restored group reaches the output four T after its fetch.

The [boot tests](../../tests/sam-coupe/boot.test.ts) check every strobe
and all 624 dots on each picture row. Both RAM sizes reproduced all 96
pairs for 16 consecutive frames per disk in the local sweep. The
[RAM tests](../../tests/sam-coupe/contention.test.ts) also switch SOFF
through VMPR while BORDER D7 stays high. Absolute slot phase and the
delay from re-enabling fetches to visible output still need confirmation
on hardware.

### LINE pulse width and STATUS at frame wrap

An IN can start in the last instruction of a frame and sample STATUS in
the next one. The port sees wrapped time before the frame loop resets
the comparator. Test both ends of the active LINE interval. Otherwise
a sample at T7 can appear to precede the previous pulse's trailing edge
and incorrectly report LINE alongside FRAME.

In 50 frames of Solar Flare's menu, 24 reads of `$F7F9` crossed this
boundary. Each now returns `$F7` instead of `$F6` with keys idle. Across
all six windows, those were the only changed values in 41,734 STATUS
reads. The interrupt timings, port writes and rendered dots matched
before and after the fix. The [interrupt tests](../../tests/sam-coupe/interrupts.test.ts)
include a synthetic IN starting at T119804 and sampling at T7.

| Scene | Frames | FRAME entries | LINE entries | Latest LINE acceptance | Latest active LINE read |
| --- | ---: | ---: | ---: | ---: | ---: |
| Solar Flare menu | 50 | 50 | 100 | T11 | T63 |
| The Entropy Experience startup | 70 | 0 | 0 | — | — |
| SCPDSA menu | 50 | 50 | 350 | T25 | T79 |
| Big Scroller | 60 | 0 | 960 | T22 | T63 |
| Scrolly Bars and Bouncy Balls | 60 | 120 | 5,700 | T22 | T63 |
| Kinetik credits | 70 | 70 | 70 | T13 | T63 |

Times are relative to the LINE compare. Count entries separately from
pulses. Scrolly Bars and Bouncy Balls re-enables interrupts in time to
accept the same FRAME pulse twice, plus 95 distinct LINE pulses per frame.
A pulse that expires during EI's delay produces no deferred entry.

The demos alone cannot distinguish a LINE duration of 120 T from 128 T.
For a closer check, boot `linePulseDisk()` from
[raster-disk.ts](../../tests/sam-coupe/raster-disk.ts) with F9. Each
handler reads STATUS at T39 and requests the next row at T80, then
samples bit 0 twice. Green on even dots means the earlier sample was
active. Red means the later sample was idle. Odd dots stay grey.

| Picture rows | Earlier / later sample | Red span | Green span |
| --- | --- | --- | --- |
| 0–63 and 128–191 | T119 / T135 | 136–279 | 280–327 |
| 64–127 | T127 / T151 | 168–311 | 312–359 |

At the predicted sampling times, seeing both colours in all bands
bounds the width to 128–135 T inclusive. A 120 T pulse loses green in
the middle band. Check the actual I/O strobes, INT and sync on a board
before inferring a physical width. The 128 T LINE duration and write
ordering exactly at the comparator remain provisional.

### Reading the beam at a scanline boundary

The six windows above made 275,610 HPEN reads and no LPEN or ATTR
reads. In the current model, 3,380 HPEN samples would return a different
value if the vertical counter advanced one T earlier. Big Scroller made
8,588 of its 40,125 reads through `$03F8`. Address bit 8 selects HPEN.
The Entropy Experience repeatedly read 243 at T119775 and 255 at T15
in the next frame. The top blank level remains provisional.

To isolate the effect of a single read, start at the first frame of
each window below. Supply the next row number at T383 just once and
stop at the next CLUT write. Normally the loop polls again at T31 of
the next interval. The modified read skips that poll. All four writes
selected the same entry and colour as before and stayed ahead of the
visible left border at T104.

| Scene | Picture row at T383 | Normal write in next interval | Write with early advance |
| --- | ---: | ---: | ---: |
| Solar Flare menu | 16 | T88 | T56 |
| The Entropy Experience startup | 46 | T88 | T56 |
| SCPDSA menu | 50 | T88 | T56 |
| Scrolly Bars and Bouncy Balls | 0 | T64 | T32 |

The [display bus tests](../../tests/sam-coupe/display-bus.test.ts)
reproduce the polling cadence and sample LPEN and ATTR at all 48
aligned I/O positions on selected picture and border rows in modes
3 and 4. For hardware comparison, boot `beamDisk()` from
[raster-disk.ts](../../tests/sam-coupe/raster-disk.ts) with F9.
The first row is a reference. Rows 1–191 should show two uninterrupted
bands on the dots using pen 0. Other dots stay grey or black.

| Rows | Green at x = 120–295 | Red at x = 296–343 |
| --- | --- | --- |
| Odd | LPEN bit 0 set at T135 | ATTR returns `$22` at T255 |
| Even after row 0 | HPEN at preceding T383 still gives the odd row | HPEN at T15 gives the new even row |

Each group contains `11 44 22 88` hex. At T135, dot 6 of `$44` selects
index 1 and dot 7 selects 0. Sampling the other dot would remove green
on odd rows. The odd-row handler sends ATTR directly to CLUT 0, so
a different byte may change the colour. The final HPEN pair should
read 191 then 192. Its second result is in the bottom border, where
internal RAM runs faster and the stripes are no longer visible.

The deliberately shifted reads demonstrate timing sensitivity. Physical
confirmation needs a capture of sync, I/O read strobes, data and RGB,
especially for the vertical counter transition and LPEN dot selection.

### Debugger timing for raster traces

Use `beam_log_read` with `rel=display` to locate a transfer in the
picture. SAM display output starts at frame T26244 (line 68, cycle 132),
four T after the first fetch. Subtract 26244 and divide by 384 to get
the display row and cycle. Cycles 0–255 of rows 0–191 span the picture
at two dots per T. For example, T26496 is frame line 69 cycle 0 but
display row 0 cycle 252. A CLUT change there can affect the last eight
dots of row 0. Screen RAM writes still depend on when the group is fetched.

The log records memory reads at bus grant and port reads at the input
sample. After waits, a memory write completes three T after grant and
a port write four T after the start of the I/O cycle. Carry transfers at
or beyond T119808 into the next frame **before** applying frame and line
filters. Filters use frame coordinates regardless of the output format.
See [beam log tests](../../tests/sam-coupe/beam-log.test.ts) for cases
at fetch, line and frame boundaries.

Across 360 sampled frames from six demos, logging at the start of writes
and leaving overrun timestamps in the old frame placed 734 events on
the wrong line, including 128 in the wrong frame. For example, Big
Scroller changed CLUT 0 at T99840 (row 191, dot 504), previously logged
at T99836. With corrected timestamps all 821,995 checked accesses agreed
with the ASIC callbacks. Replaying the logged writes from each frame's
starting state reproduced all 64,696,320 output dots including borders.
Using the old write times gave 144,950 differing dots in Big Scroller.
This checks debugger consistency with ZX84. Physical timing still needs
hardware measurements.

### Interrupt entry at the first display fetch

Separate the instant the CPU accepts INT from the start of the handler.
The beam log's IRQ entry is **after** acknowledge, stack writes and any
IM 2 vector reads. Watchpoints on these accesses identify the interrupted
PC. A break on one stops at the handler address before its first instruction.
The [watchpoint tests](../../tests/sam-coupe/beam-log.test.ts) cover LINE,
BREAK and a high vector byte that must wait for the display.

The six windows above had 7,470 IM 1 entries, including 7,180 LINE
entries. The LINE handlers started 14–17 T after acceptance, at T15–39
relative to the comparator. Before the fix, the debugger attributed
13,874 of 14,940 interrupt stack writes to a different PC. Stopping at
every entry and resuming reproduced all 360 uninterrupted frames.

Boot `interruptDisk()` from [raster-disk.ts](../../tests/sam-coupe/raster-disk.ts)
with F9 to test later acceptance. Like the double FRAME entry in Scrolly
Bars and Bouncy Balls, this relies on INT remaining active. Here a first
IM 2 handler changes I from `$84` to `$85` and executes EI followed by
a NOP during the same LINE pulse. The nested handler writes red, green
and black to CLUT 0 and returns to DI. The outer handler restores I and
requests the next row. Count 384 LINE entries and one FRAME per frame.

| Picture rows | Second acceptance | Stack writes complete | Vector reads granted | Handler begins | Red dots | Green dots |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0–63, 128–191 | T108 | T119, T123 | T124, T132 | T135 | 56–103 | 104–151 |
| 64–127 | T112 | T123, T127 | T132, T140 | T143 | 72–119 | 120–167 |

Times are relative to the row compare. Only even dots change. Odd dots
stay grey. The display owns T128, so delaying acceptance by four T pushes
the first colour write from T160 to T168, shifting the stripe by 16 dots.
The [boot tests](../../tests/sam-coupe/boot.test.ts) check every dot on
both RAM sizes and verify that the stack unwinds.

In sensitivity runs, moving the first stolen slot from T128 to T120
shifted both stripes 16 dots right. Moving it to T136 shifted them 16
dots left. A 112 T LINE pulse removed only the middle stripe. These
predictions assume the current WAIT phase and IM 2 vector byte `$FF`.
Check INT, M1, WAIT, the vector read strobes and RGB on a physical board
before drawing conclusions from stripe positions.

### Single-stepping a raster handler

Use `run` with `until_line` and `until_cycle` to stop on an instruction
boundary. The next `step` advances one instruction, one HALT fetch or
one accepted interrupt through the same frame loop as normal execution.
The step line names HALT, LINE, FRAME or BREAK when the CPU will not
execute the opcode at PC. An interrupt step ends at the handler address.
The PC trap for the interrupted instruction waits until it can execute.

In the UI, Step Into and Step Over from an enabled HALT advance to the
actual wake-up, which may be a LINE interrupt in the current frame.
With interrupts masked they advance one fetch unless BREAK is pending.
The [stepping tests](../../tests/sam-coupe/stepping.test.ts) also cover
EI delay, a watchpoint spanning frame INT and the first visible dots.

For example, in `interruptDisk()` stop at frame line 68 cycle 108.
The next step enters the nested handler at T135. Six dots have already
left the ASIC. Its first OUT completes at T160, by which time 56 dots
have left. The new red colour starts at dot 56 and becomes visible on
the next step. Repeat on frame line 132, where the second acceptance
is at T112 and the first OUT ends at T168.

The raw CPU shortcut diverged within each of 360 sampled frames.
In The Entropy Experience the first mismatch was an eight-T difference
at the start of display contention, even without accepted interrupts.
With frame-aware stepping, 3,460,240 instruction and interrupt boundaries
agreed on PC and elapsed T. All 437,255 watched port and interrupt events
and 64,696,320 output dots matched uninterrupted runs. The six synthetic
disks also matched on 256K and 512K when alternating the UI step controls
at HALT. Compare at the **next FRAME handler entry** (T23 in these tests)
because the UI step includes the acknowledge after the frame edge.
These are repeatability checks within ZX84.

### Copying ATTR back into a Mode 3 screen

In the current model, port `$FF` reports the attribute fetched for the
current eight-T group. In modes 3 and 4 this is its third packed byte.
A write to that byte after fetch changes RAM immediately. If rendering
stops inside the group, preserve the fetched byte until the next group.
This keeps ATTR consistent with the latched pixels when inspecting the
bus at a write watchpoint. The port returns `$FF` outside the fetch window,
including the final four T of picture output after the line counter wraps.

Boot `attrDisk()` from [raster-disk.ts](../../tests/sam-coupe/raster-disk.ts)
with F9. The third byte of group 1 alternates between `$AA` on even
rows and `$FF` on odd rows. The four dots at x = 24–27 alternate green
and red. Every LINE handler uses INI to read that byte via `$01FF` at
T143, writes it to a later group at T151 and restores `$11` at T175.
The destination moves one group right every 32 rows. After the frame,
RAM contains only the source stripe and the alternating-dot background.

| Rows | Destination x | Fetch | Expected copy |
| --- | ---: | ---: | --- |
| 0–31 | 40–43 | T144 | Absent, before write |
| 32–63 | 56–59 | T152 | Visible |
| 64–95 | 72–75 | T160 | Visible |
| 96–127 | 88–91 | T168 | Visible |
| 128–159 | 104–107 | T176 | Absent, after restore |
| 160–191 | 120–123 | T184 | Absent, after restore |

Removing or adding one NOP before INI moved the read to T135 or T151.
Both selected the background and removed all copies. Adding a NOP after
INI delayed the restore to T183 and exposed a fourth copy on the second
screen page. Check the read strobe, data, memory writes and RGB on a
board to establish the physical phase.

The [boot checks](../../tests/sam-coupe/boot.test.ts) cover both RAM
sizes. Separate [bus checks](../../tests/sam-coupe/display-bus.test.ts)
sample ATTR immediately after stores. A subsequent guest IN cannot reach
that same slot. Live RAM disagreed with the fetched byte at 64 of 384
such stops per model, on the first band's write and fourth band's
restore. Keeping the fetched value removed those differences.

None of the six demo windows issued ATTR or LPEN reads. Passive probes
of ATTR, LPEN and HPEN at T135 + 8n matched a replay of memory and port
writes across all 2,211,840 groups. In Scrolly Bars and Bouncy Balls the
120 switches between modes 4 and 2 all completed at T40, T48 or T56,
at least 72 T before the first fetch. These scenes therefore give no
direct evidence for the exact latency of a VMPR change during fetch.

### Paused snapshot comparison

Across the six demo windows above, restoring each of 360 completed
frames through the refresh path reproduced all 64,696,320 dots. A static
redraw alone differed on 14,352,299 dots. The first portable save from
each window grew by 610–2,448 bytes after compression. The uncompressed
refresh copies grew by 5,938–116,529 bytes. Stopping the beam 13 times
per frame around LINE, fetch, page and border boundaries gave the same
completed images and final refresh states as uninterrupted execution.

## Mouse packet checks

The SAMCo v1.2 disk driver issued nine reads, with 40 T-states to the
second read and 48 between subsequent reads. It stopped at X low.
Retire the latched displacement there so the next packet includes motion
received during the transfer. The BASIC drawing demo confirmed that ten
host moves of (+4, −3) changed (128, 95) to (168, 125). The 180 T-state
inter-read timeout, retaining motion after an aborted read and 12-bit
wraparound remain provisional pending hardware measurements.
