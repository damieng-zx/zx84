# Realistic floppy drive timing

Status: **phases 0–2 built for the +3** (uncommitted, 2026-12-19); phase 3
started (see "First results"): OpenCP/M boots with realistic timing after
the loop fixes on its `fix/fdc-contention` branch. CPC and PCW not yet wired. First targets: the
Spectrum +3/+2A, the Amstrad CPC and the Amstrad PCW, which all use the uPD765A.

Decided: realistic timing is **off by default** and opt-in.

## Purpose: a benchmark you can trust for real-world disk times

The main reason for this is to measure and improve real-world disk access in
OpenCP/M +3 (`F:/src/zx/opencpm-plus3`). Its performance comparison
(`docs/comparison.md` in that repository) measures
floppy reads and saves in Z80 T-states under zx84. With today's instant
controller, those numbers count only the CPU time spent in BDOS and BIOS. The
doc says so itself: "Physical +3 timings may differ" and "the zx84
controller also usually reports ready immediately".

So **accuracy and repeatability come before feel**. The realistic mode has to
give the same answer on every run and be close enough to a real +3 that a
change which wins in zx84 also wins on the machine. It also has to say
*where* the time went, not only how much there was.

### What it will probably show first

Two things in `src/bios/fdc765.zpa` are likely to dominate once rotation is
modelled. Both are predictions for phase 3 to confirm.

1. **One sector per command on 1:1 discs.** `fdc_transfer` sets EOT to the
   sector being read ("one sector per command"). Most +3 discs have no
   interleave. Checked 2026-12-19:
   - The +3 ROM's own `FORMAT "a:"` (run in zx84) lays down sectors 1–9 in
     physical order with no track skew and a format gap of 0x52.
   - OpenCP/M's FORMAT uses interleave 1 for its 180K and 720K layouts
     (2 only for the CPC ones), and its `build/*.dsk` images are 1:1.
   - Of the 962 TOSEC +3 images, about 83% of those with standard 9 × 512
     tracks are 1:1. About 16% are 2:1, often with track skew (duplicator
     formats).

   On a 1:1 track formatted by the ROM, the next ID field arrives about
   100 bytes after the previous sector's data ends: CRC 2 + gap 82 + sync
   12 + IDAM 4, so **~3.2 ms or ~11,300 T-states**. In that time the driver
   has to collect 7 result bytes, return through the deblocker, possibly
   copy 512 bytes (LDIR alone is ~10,750 T) and send the next 9-byte
   command. That may well not fit. Each one that misses waits nearly a whole
   revolution, **~180–200 ms**. If all of them miss, the 16 KiB read that
   takes 1.95M T-states (0.55 s) today could take **about 6 s** on a real
   drive.

   Interleave is the format-side cure: on a 2:1 disc the driver gets a whole
   sector slot (~22 ms) to turn round, and 9 sectors take about 2
   revolutions. Multi-sector reads (EOT = last sector) or a track buffer are
   the driver-side cure, and they work on the 1:1 discs most people have.
   The profiler's "missed by N T-states" figure says which applies and by
   how much. Instant timing can never show that either one pays off.
2. **The spin-up wait is shorter than its comment says.** `motor_on`'s loop
   says "~170 × 256 × 24 T-states ≈ 300ms", but `DJNZ` takes 13 T when it
   branches. The loop really runs about 567,000 T-states, **~160 ms** on a
   3.5469 MHz +3. If the CF2 needs ~0.5 s to reach speed, the first command
   after a cold start may fail and retry on a real machine. That depends on
   the spin-up figure and on whether the +3 drive's READY tracks spin-up, and
   phase 0 has to settle both.

`src/cores/upd765a.ts` finishes every command in zero emulated time. Once the
last parameter byte arrives, the seek has already happened, the sector has
already been found and the result bytes are ready. The only timing it has is
made up on the spot:

- **Overrun** fires after 32 MSR polls with no data read (`OVERRUN_THRESHOLD`),
  not after a byte time.
- **INT** is held back by `intResponseTicks`, just so the PCW BIOS does not
  see the result before it is ready to wait for it.
- **Multi-sector reads on protection tracks** stop after one sector
  (`exSingleSector`), standing in for "rotation means R+1 has already gone by".
- **Specify** values (step rate, head load, head unload) are thrown away, and
  the MSR drive-busy bits D0–D3 never go high.

Instant stays the default: loading is fast and the protections we know about
work. Besides the benchmark, a realistic mode also gives:

- The real feel: the pause before a CAT, the rattle of a seek, `Retry, Ignore
  or Cancel?` taking seconds on a bad disk, LocoScript's disc grinding.
- Protections and loaders that time the drive (rotation-period checks,
  sector-gap timing, deliberate overruns) working because the timing is real,
  not because of special cases.

## How the hardware behaves

### Media and drives

All the drives involved spin at 300 rpm and record MFM at 250 kbit/s, so they
share the same rotation model. They differ in mechanics.

| | 3" CF2 "180K" | 3" CF2DD "720K/800K" | 3.5" DD 720K |
| --- | --- | --- | --- |
| Fitted in | +3/+2A A:, CPC 464/6128 A:, PCW 8256 A: | PCW 8512 B:, PCW 9512 A: | PCW 9256, +3/CPC B: add-ons, +D/Beta |
| Tracks × sides | 40 × 1 (flippy) | 80 × 2 | 80 × 2 |
| Rotation | 300 rpm, so **200 ms** a revolution | same | same |
| Index pulse | once a revolution, a few ms wide | same | same, ~2–4 ms |
| Data rate | 250 kbit/s MFM, so **32 µs per byte** | same | same |
| Raw track | ~6,250 bytes | same | same |
| Track-to-track, drive rating | ~12 ms | ~6 ms (to confirm) | ~3 ms |
| Head settle | ~15 ms | ~15 ms | ~15 ms |
| Spin-up to READY | ~0.5 s | ~0.5 s | ~0.3–0.5 s |
| Spin-down after motor off | a few hundred ms of coast | same | same |
| Full-stroke seek at 12 ms | 39 steps, 468 ms | 79 steps, 948 ms | 79 steps, 948 ms |

The numbers marked "~" are typical drive-datasheet figures and still need
checking against the Hitachi/Matsushita CF2 and the Citizen/Sony 3.5" sheets
before they go in the code. The table is not where most of the time comes
from, though. Two other things set it:

1. **The controller steps at the rate Specify asks for.** The uPD765A sends
   step pulses every SRT, whatever the drive is rated for. On these machines
   it runs at **4 MHz**, which doubles every Specify unit compared with the
   8 MHz figures in the datasheet: SRT = (16 − n) × 2 ms, HUT = n × 32 ms,
   HLT = n × 4 ms. +3DOS and AMSDOS both appear to ask for 12 ms steps (to be
   confirmed from `fdc_log` in phase 0). So stepping time comes from the
   software, and the drive rating only matters if software asks for faster
   steps than the drive can manage.
2. **The firmware times a lot of things itself.** AMSDOS waits ~1 s after
   motor on, waits ~15 ms for head settle after a seek, and turns the motor
   off ~5 s after the last access. +3DOS and the PCW BIOS do much the same.
   These are CPU delay loops or interrupt counts, so **they already run at the
   real speed in the emulator**. What is missing is only the time spent
   inside the controller and the drive.

### uPD765A command timing (realistic mode)

| Command | Real duration |
| --- | --- |
| Specify, Sense Interrupt, Sense Drive, Version | Microseconds. Stays instant. |
| Seek | \|NCN − PCN\| × SRT. The MSR D*n* busy bit is high while it runs and INT rises at the end. Seeks on different drives can overlap. |
| Recalibrate | Steps until TRK0, **at most 77 pulses**. From cylinder 78 or 79 on an 80-track drive it stops with SE + EC, and software recalibrates a second time. The PCW and +3 BIOS both do this. |
| Read/Write Data, Read Deleted, Scan | Head load (HLT, if the head was unloaded) → wait for the wanted ID to come round (0–200 ms, average **100 ms**) → data field at 32 µs a byte (512 bytes = **16.4 ms**) → next sector if multi-sector. One slot of a 9 × 512 track is ~22 ms. |
| Sector not found | Gives up at the **second index pulse**, so 200–400 ms, then reports ST1 MA/ND. DOS retries (about 10 tries in AMSDOS before `Retry, Ignore or Cancel?`), which adds up to seconds. That is right. |
| Read ID | Returns at the next ID field to pass the head: 0 to ~22 ms on a normal track. With no ID marks, two index pulses (≤400 ms) and then MA. |
| Format Track | Waits for index (0–200 ms) and writes one full revolution (200 ms), ending at the next index: **200–400 ms a side**. A 40-track single-sided format works out at 40 × (step + settle + ~300 ms), about 13–15 s before any verify pass. |
| Read Track | Waits for index, then reads from the index onwards. |
| Overrun (non-DMA) | The CPU must take each byte within about one byte time (~32 µs at 250 kbit/s; the exact window is in the datasheet). That is 112 T-states on the +3 and ~128 on the CPC and PCW. Missing it sets ST1 OR and ends the transfer. |
| Head unload | HUT after the last read/write with no new command. The next one pays HLT again. |

Motor and READY:

- The +3 (port 0x1FFD bit 3), the CPC (&FA7E bit 0) and the PCW (port F8
  commands) switch the motor with a latch outside the FDC.
- In realistic mode READY rises only after spin-up and drops after the coast.
  All three firmwares wait longer than spin-up, so this should never show as
  an error. It will show in software that skips the wait, as it would on the
  real machine.
- Rotation stops while the motor is off. The disk's angle freezes and carries
  on from there at the next spin-up.

### WD177x/179x (phase 4, the +D and Beta 128 on the Spectrum)

- WD1772 (+D): step rates of 6/12/2/3 ms; 15 ms settle if E is set; spin-up
  waits **6 index pulses (~1.2 s)** unless the h flag is set; the motor
  switches itself off after **9 idle revolutions (~1.8 s)**.
- WD1793 at 1 MHz (Beta 128): step rates of 6/12/20/30 ms; 15 ms settle; the
  motor and head load are run by the interface, not the chip.
- Type I status shows a real 200 ms index pulse instead of the status-read
  counter (`indexCounter`) used now.
- The core already has `tick(cycles)` at a 1 MHz disc clock, so it is
  half-way there. The Spectrum does not call it yet.

## Design

### 1. Drive mechanics: `src/cores/floppy-drive.ts`

A drive mechanism is commodity hardware: CF2 drives went into three of these
machines. So it goes in `cores/`, as a pure class with no allocation on the
hot path:

```ts
interface DriveMechanics {        // one constant per profile
  rpm: number; bytesPerSec: number; tracks: number;
  minStepUs: number; settleUs: number; spinUpUs: number; coastUs: number;
  indexWidthUs: number;
}
// Profiles: CF2_40 (3" 180K), CF2DD_80 (3" 720K), DD35_80 (3.5" 720K)

class FloppyDrive {
  motor(on: boolean, nowUs: number): void;
  ready(nowUs: number): boolean;      // spun up and a disk in it
  angleBytes(nowUs: number): number;  // byte position after the index, 0..trackBytes-1
  usUntilByte(pos: number, nowUs: number): number; // rotational wait until `pos` comes round
}
```

The phase is kept against a frozen angle while the motor is off, so it
restores exactly from snapshots.

**Where sectors sit on the track.** HFE and SCP tracks already record real
bit offsets (`HfeSectorLayout.dataBit`), so we use those. For DSK and EDSK we
build the standard System 34 layout from the track's sector sizes and `gap3`:
gap 4a 80, sync 12, IAM 4, gap 1 50, then for each sector sync 12, IDAM 4,
CHRN 4, CRC 2, gap 2 22, sync 12, DAM 4, data, CRC 2, gap 3. If a protection
track adds up to more than 6,250 bytes, we scale it to fit. The layout is
worked out once per track and cached next to `sectorMap`.

### 2. A time base for the uPD765A: catch-up on access, not per-T-state ticking

Tiers 1 and 2 must not gain a call per instruction. So the FDC **catches up
lazily**:

- The machine passes the current cycle stamp on each port access, e.g.
  `fdc.readStatus(now)` or a `fdc.sync(now)` placed in front of the existing
  calls in each `io.ts`. Each machine already has a monotonic cycle count
  (the `cpuCycles` debug seam: frame base plus T-states into the frame).
- The core keeps a small queue of deadlines (`stepDue[drive]`, `byteDue`,
  `indexDue`, `phaseDue`) and runs everything that has fallen due up to
  `now`. Between accesses, nothing runs.
- Two hosts need an event without an access first:
  - the PCW's INT/NMI, which it already samples once per scan line through
    `tickIntResponse()`. That becomes `sync(now)`, and in realistic mode
    `intResponseTicks` is no longer needed.
  - the motor/READY/LED update in `tickFrame()`, which gets a `now` too.
- A machine passes its clock rate once (3.5469 MHz on the +3, 4 MHz on the
  CPC and PCW) so the core can turn cycles into µs.

`timing: 'instant' | 'real'` is a field on the core. **`'instant'` keeps
today's code paths exactly**, so every existing test and protection result
stays as it is. `'real'` switches on:

| Area | Instant (today) | Real |
| --- | --- | --- |
| Seek/Recalibrate | Done at once, interrupt pending | Steps at SRT, D*n* busy, 77-step recalibrate limit |
| Execution start | At once | HLT, then rotational wait for the ID |
| Data bytes | Whenever the CPU asks | RQM every 32 µs, on the rotation clock |
| Overrun | 32 MSR polls | Missed byte deadline |
| Protection R+1 | `exSingleSector` special case | Falls out of the rotation |
| Missing sector | MA at once | MA at the second index |
| Format/Read Track | At once | Index to index |
| READY | Disk present (or `forceReady`) | Also needs the motor to be spun up |

### 3. Machines

- **Spectrum +3/+2A** (`machines/spectrum/spectrum.ts`, `io.ts`): pass `now`
  on 0x2FFD and 0x3FFD and feed the 0x1FFD motor bit to the drive. Drive
  profile: A: is CF2_40. B: (and A: when a 720K disk is mounted) uses the same
  `byCapacity` rule as the drive sound, so DD35_80.
- **CPC** (`machines/cpc/cpc-io.ts`, `cpc-machine.ts`): the same at
  &FB7E/&FB7F and the &FA7E motor latch. A: is CF2_40, B: goes `byCapacity`.
- **PCW** (`machines/pcw/pcw-machine.ts`): `sync(now)` on the per-line tick
  and the port accesses. The profile comes from the model: 8256 A: CF2_40;
  8512 A: CF2_40 and B: CF2DD_80; 9512 A: CF2DD_80; 9256 A: DD35_80. The model
  helpers already know which drive is which (`pcw/models.ts`).
- **"Turbo while loading"**: the +3's disk trigger counts data-port reads
  (`activity.fdcAccesses`). In realistic mode the CPU spends most of a load
  polling the MSR during rotational waits, so turbo would drop out mid-load.
  In realistic mode the trigger should be "an FDC command is in progress or a
  seek is pending". Turbo plus realistic timing then gives authentic
  behaviour without the wait, which may be the combination most people want.
- **Drive sound**: step events then arrive at the real step rate, so the
  seek rattle and grinding come out right with no change to the synth beyond
  being given the event times.

### 4. Setting and UI

- A new setting, `disk-timing`: `'instant'` (default) | `'real'`, in
  `store/settings.ts` and the `shell/settings.ts` SettingsView map. The
  pattern is the same as `drive-b-force-ready`, which already reaches all
  three machines' `applySettings`.
- A capability `MachineUiCapabilities.diskTiming?: true`, declared by the
  three descriptors. `DrivePane` shows a **"Realistic timing"** checkbox in
  each drive's ⋮ menu next to "Turbo while loading" only when the capability
  is there, so the UI never branches on machine kind.
- It is one global setting rather than one per machine. Somebody who wants
  authentic disk timing usually wants it everywhere. It can be split later if
  that turns out to be wrong.
- Switching it mid-session takes effect at the next command, never in the
  middle of one.

### 5. Accuracy rules (benchmark grade)

- **Deterministic.** Exactly 300 rpm and no random jitter. The disk's angle
  at insert or power-on is fixed (index at cycle 0), so a headless run gives
  the same T-state counts every time. A `rpmError` override (e.g. +1.5%) is
  there only to test that a driver copes with speed drift. It is never on by
  default.
- **Exact track geometry.** Rotational waits come from the real byte
  positions: the DSK's own `gap3` and sector sizes, or the HFE/SCP bit
  offsets. The gap between sectors is what decides whether a driver catches
  the next sector, so the layout has to be exact for the standard +3 and CPC
  formats (and for OpenCP/M's own FORMAT layouts, which come from the
  XDPB_GAP2 format gap). Tests pin them byte for byte.
  The physical gap is the **format** gap the disc was written with (0x52 for
  the +3 ROM), not the read/write GPL in the command (0x2A). A DSK's track
  `gap3` usually records the format gap, but dumping tools disagree: the TOSEC
  images say 0x4E. Take the gap from the image, and when it is missing or
  implausible, fall back to the standard format gap for that sector size.
  Sector order is the physical order of the DSK's sector list. That is how
  interleave and track skew get in.
- **Phase-exact end of sector.** The result phase opens after the data CRC
  has gone under the head, not at the last data byte. A few bytes either
  way move the gap budget by ~100 µs.
- **Head settle as a drive property.** The uPD765A doesn't wait for settle,
  and OpenCP/M doesn't add a delay either. Model ID fields as unreadable
  until ~15 ms after the last step. Reading too soon then costs latency
  (the controller waits for the next ID it can read), as it does on a real
  drive, and the report says so.
- **Steps too fast for the drive.** If Specify asks for a step rate below the
  drive's rating, the drive misses steps and the seek lands on the wrong
  track, as on real hardware. The report always flags it.

### 6. Measurement: where the time went

A disk profiler built into the core. It costs nothing unless it is on, and it
counts in T-states and µs.

- **Per command**: what kind; the time from the first command byte to the
  last result byte; that time split into **step**, **head settle**, **head
  load**, **rotational wait**, **transfer** and **retry/index time-out**; and
  the **CPU gap** since the previous command ended.
- **Missed sectors**: when a Read or Write arrives just after its ID went by,
  record **how late it was** in µs and T-states. "Missed by 410 µs" tells the
  BIOS author exactly how much faster the turnaround has to be to save a
  whole revolution. This is the most useful number for OpenCP/M.
- **Totals** over a window: revolutions spent waiting, bytes moved, the
  effective KB/s, and how much of the window was CPU time and how much was
  drive time.
- **MCP**: a new `disk_profile` tool (`start` / `stop` / `read`) that
  returns the table, and a `disk_timing: 'instant' | 'real'` argument on
  `model` (or a setting call). OpenCP/M's benchmark harness can then run
  each test in both modes and report a real-hardware estimate next to the
  CPU-only figure.
- `fdc_log` lines gain a timestamp and the profile fields.

### 7. State and headless

- Snapshot and save-state: the time-base fields (deadlines, drive phase,
  motor stamps, the timing mode) go into the uPD765A state stream with a
  version bump. Old states load as instant.
- MCP and headless runs stay `'instant'` unless asked, so the existing tools
  and `disk_boot` checks stay fast.

## First results (2026-12-19, +3, headless)

Measured with `mcp/.cache/disk-timing-*.ts` (gitignored scratch harnesses:
boot a disc in both modes, log FDC commands and byte timing, print the
profile).

**Phase 0: what the firmware programs.**

| Software | Specify | Step | HUT | HLT | Note |
|---|---|---:|---:|---:|---|
| +3 ROM / +3DOS | 0xAF, 0x03 | 12 ms | 480 ms | 4 ms | ND set |
| OpenCP/M BIOS | 0x4F, 0x05 | 24 ms | 480 ms | 8 ms | `fdc_specify` computes (16 − step) as if the controller ran at 8 MHz: its 12 ms parameter becomes 24 ms on the +3 |

- +3DOS reads one sector per command (EOT = R), with a SENSE INT between, as
  predicted. OpenCP/M's boot sector reads R2–R9 in one command (EOT = 9); its
  BIOS and loader read single sectors and issue redundant SEEKs to the
  cylinder already under the head.
- +3 FORMAT writes [N 2, SC 9, GPL 0x52, D 0xE5] per track, 1:1, no skew.

**Commercial discs still load with realistic timing on.** Licence to Kill
(Alkatraz), Chase H.Q. and Batman – The Caped Crusader reach their title or
menu screens, same as instant mode. They take much longer:

| Disc | Instant: last FDC access | Real: last FDC access | Sectors | Missed (< ¼ turn late) | Late by (median) |
|---|---:|---:|---:|---:|---:|
| Licence to Kill | frame 350 | frame 1404 | 115 | 104 | 11.4 ms |
| Chase H.Q. | frame 1300 | frame 4049 | 250 | 229 | 13.7 ms |
| Batman | frame 194 | frame 277 | 18 | – | – |

That answers "does +3DOS need interleave on a real drive?" for these loaders,
if the model is right. They leave about 11 ms between sectors (mean CPU gap
11.1 ms on Licence to Kill). A 1:1 track gives them 3 ms, so they miss almost
every sector and lose a revolution each time: about 2.5 KiB/s. One sector slot
is 21 ms, so 2:1 interleave would catch them. Check this against a real +3
before believing it (phase 3).

**OpenCP/M needed two fixes to boot with realistic timing on.** Both are on
OpenCP/M branch `fix/fdc-contention` (sibling worktree
`opencpm-plus3-fdc-contention`, uncommitted).

1. *Loops in contended memory.* Its stage-2 loader and its BIOS both ran
   their polled sector loops from bank 4, which is contended on the
   +2A/+3. The first loader read on cylinder 1 (pc 0x0328, 1FFD = 0x0D)
   overran at byte 2 or 3: the trace showed 44–88 T from the status read
   that sees RQM to the INI, and 110–170 T per byte, against 113.5 T per
   byte from the disc. The boot sector's own loop runs from bank 3
   (uncontended) and kept up at about 110 T per byte. The fix moves the
   loops to bank 3: the loader copies its loop to `FF80` and reads the one
   sector that would overwrite it through a buffer, and the BIOS's
   `fdc_exec_rd`/`fdc_exec_wr` moved into the common stub (`F600-FDFF`).
   The wait path samples RQM with `IN F,(C)`, so no sample touches memory.
2. *A first-byte timeout shorter than a revolution.* The BIOS loop gave up
   after 254 failed polls, about 3–5 ms. A sector is up to a turn (200 ms)
   away, so most reads timed out, read their data bytes as the result
   phase (an overrun) and retried. Instant mode hid it because data is
   ready at once. The wait is now 255 × 256 samples, about 0.7 s, longer
   than the two index pulses after which the controller reports a missing
   sector.

With both fixes it boots to `A>` with no overruns and no missing sectors:

| OpenCP/M (headless, 180K image) | Instant | Realistic |
|---|---:|---:|
| Loader to `A>` | 3.8 s | 12.0 s |
| `PIP X.COM=BBCBASIC.COM[V]` (18.5K, copy and verify) | 6.6 s | 52.2 s |

In the PIP run, 139 of 200 sectors were missed (median 8.4 ms late) and
33 s of the 52 s was rotation. Every read and write is one sector per
command, and the CPU needs more than the 3 ms between sectors on a 1:1
track. That is the next thing to improve: multi-sector commands
(EOT > R) or a 2:1 interleave would each catch the next sector.

**Where OpenCP/M's 12 s boot goes** (realistic timing, Enter to `A>`):

| Phase | Time | Cost |
|---|---:|---|
| +3 ROM and boot sector | ~1.4 s | spin-up, loader read |
| Loader | 5.8 s | ~2.5 s re-reading directory sector C1 R1 for each of 7 files, with a seek back from the file each time; about a turn lost at every track change (CPM3.SYS takes 387 ms per 9-sector track, not 200) |
| BIOS init | 0.9 s | before the first BIOS read |
| BIOS login | 2.9 s | the directory (C1 R1–R4) read three times, 13 ms of CPU between single-sector reads, so every sector waits a turn (~207 ms) |

Multi-sector loader reads (one READ DATA per run of contiguous blocks, to the
end of the track) cut the loader's commands from 77 to 25 and saved **no
time**: 5786 ms either way. Its per-sector CPU work (about 2 ms) already fits
the 3 ms gap, so single-sector reads caught each next sector too. The wins are
elsewhere: read the directory once (loader and BIOS), skew tracks or start
each track at the sector under the head, and speed up the BIOS's path
between reads (or read its directory in one command).

Reading the directory once into bank 4 at `0800` (one command, then every
lookup from memory) cut the loader's share: boot to `A>` went from 12.0 s to
**10.2 s** on the 180K image and from 13.4 s to 12.2 s on the 720K one
(instant: 3.6 s and 4.4 s).

The BIOS gaps between directory sectors (13–50 ms) are CPU, not disc: 40% is
`motor_on` waiting out its 300 ms spin-up loop, because `fdc_login` ends with
`jp motor_off` just before the BDOS reads the directory; the rest is BDOS login
work (`build_alv`, `div_hl_bc`, `map_block_addr`) and a redundant seek per
sector.

The RAM disc holds nothing before boot (a reset clears it), so the loader now
leaves its directory copy in bank 7 after C:'s directory block, and the BIOS
reads all three boot passes from there. Console input, any XBIOS call, any
write and selecting C: end it. Boot to `A>`:

| Image | Realistic | Instant |
|---|---:|---:|
| 180K, before this work | 12.0 s | 3.8 s |
| 180K, loader reads the directory once | 10.2 s | 3.6 s |
| 180K, BIOS uses the loader's copy | **7.8 s** | 3.4 s |
| 720K, loader reads the directory once | 12.2 s | 4.4 s |
| 720K, BIOS uses the loader's copy | **7.4 s** | 4.0 s |

Locomotive CP/M Plus 1.0 (TOSEC side A), same harness:

| Locomotive | Realistic | Instant |
|---|---:|---:|
| First `A>` | 15.0 s | 8.6 s |
| Last boot disc command (its `PROFILE.SUB` copies PIP and SET24X80 to its RAM disc) | 32.2 s | 16.4 s |

To the first `A>`, Locomotive issues 100 commands, misses 24 sectors by a
turn each and spends 5.4 s of its 7.5 s of disc time waiting for sectors to
come round. OpenCP/M's disc has no `PROFILE.SUB`, so only the first row
compares like with like.

`DD_L_READ` (the XBIOS raw read call) still moves each byte through
`fdc_read_byte` and `write_user_byte`, which is too slow for a real disc.
Boot doesn't use it.

The model's overrun window is generous: a byte is lost only when the next one
arrives, 32 µs after it. The datasheet's non-DMA service time is shorter
(13 µs at 500 kbit/s, so about 27 µs here). In the relocated loops each
byte arrives while the CPU is already polling (the loop takes 68 T a byte),
so the worst case from RQM to the read is one 38 T sample gap plus the
read: about 70 T (20 µs), inside both.

## Phases

0. **Measure.** Log the Specify bytes, motor-on delays and retry counts that
   +3DOS, AMSDOS, CP/M Plus (CPC and PCW) and LocoScript actually use. Check
   the drive figures against datasheets. Fill in the "~" numbers above.
1. **Core.** `FloppyDrive` and its profiles, the track layout model, and the
   uPD765A `'real'` mode with lazy sync. Unit tests derived from the spec, not
   from the code:
   - a seek of 10 cylinders at SRT = 0xA and 4 MHz completes at 120 ms ±1
     step;
   - recalibrate from 79 ends with EC after 77 steps;
   - a missing R reports MA at the second index, never the first;
   - Read ID returns the ID whose position follows the current angle;
   - one byte not taken in time gives OR and ends the transfer;
   - Format starts at an index and ends at the next;
   - READY is low until spin-up has passed, and drops after motor off plus
     the coast.
2. **+3 wiring and profiler.** The +3 comes first because OpenCP/M needs
   it: `now` plumbing, the 0x1FFD motor latch, drive profiles, the setting
   and capability, the Drive-pane item, the turbo trigger, state-stream
   fields, the profiler and the `disk_profile` / `disk_timing` MCP tools.
3. **OpenCP/M and calibration.**
   - Run OpenCP/M's floppy benchmark and Locomotive CP/M Plus in both modes,
     and check the two predictions above.
   - Calibrate against a real +3 if one is available. A small timing program
     (frame-counter or FRAMES-based) that times one sector, sequential
     sectors with EOT = R and with EOT = 9, a full-stroke seek and a cold
     spin-up gives figures to hold the model to.
   - Without real hardware, use published +3 load-time recordings as a rough
     check.
4. **CPC and PCW wiring.** Then the validation sweep with realistic timing
   on: CPC CP/M 2.2 and Plus, PCW CP/M Plus and LocoScript, and the known
   protection corpus (Speedlock +3 and CPC, Alkatraz, Hexagon, the HFE/SCP
   flux titles). Everything must still pass with instant timing.
5. **WD177x/179x**: the +D and Beta 128 on the Spectrum (3.5"), then the
   other WD hosts once the Spectrum is right.

## Decisions

- **Default**: off. Realistic timing is opt-in.
- **Spin-up is a wait, not an error.** A transfer issued while the disc is
  still reaching speed waits for it (charged to `spinUp`). With the motor off
  it fails at once with NR. The CF2 spin-up figure (400 ms) is an estimate,
  and an estimate should not produce errors.
- **Missed steps**: flagged in the profile (`fastSteps`), not yet modelled as
  a mis-positioned head, until the drive ratings are checked.
- **Sense Drive Status** still reports ready with the motor off, as before.
  Only transfers are gated on the motor.
- **Speed**: exactly 300 rpm and deterministic, for repeatable benchmarks.
  `rpmError` exists only as an opt-in robustness test.
- **Turbo while loading**: still applies in realistic mode. It speeds up the
  wall clock, not the emulated time, so benchmark T-state counts don't
  change.

## Open questions

- Does OpenCP/M boot on a real +3, before and after the `fix/fdc-contention`
  loops? Realistic timing says the old loops overrun in contended bank 4
  and the old first-byte timeout expires before most sectors arrive.
- How long do real +3 loads take? Licence to Kill and Chase H.Q. are
  predicted to lose a revolution on nearly every sector.

- Is a real +3 (and CPC or PCW) available for the phase 3 calibration
  program?
- Should OpenCP/M's benchmark harness report both columns (CPU-only and
  realistic) in `comparison.md`, or switch to realistic only once
  calibrated?
