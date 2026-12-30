# Plan: ColecoVision, bringing the September branch up to date

Status: **built and in `dev`** (2026-12-30): phases 1 to 3, and phase 4's cartridge,
memory and controller items. What it does today is in
[the machine sheet](../machines/colecovision.md). A sweep of 499 cartridge images
found one fault, now fixed, and it has been tried in the running app. What was found
on the way is under [Findings](#findings).

The ColecoVision was emulated once, NTSC and PAL, in a single commit:
`37ffb3fa` (2026-09-18) on `feature/colecovision`. That branch is local only
and was never merged. This plan moves the work onto today's `dev` (`aa4cd1d4`)
and finishes it to the standard of the machines added since.

Follow [`docs/adding-a-machine.md`](../adding-a-machine.md) for the definition
of done. Other emulators are behaviour references only; no code is copied.

## Approach: move the files, do not merge or rebase

- `feature/colecovision` has 54 commits that `dev` does not, and `dev` has 716
  that it does not. Only the last of the 54 is ColecoVision work.
- That commit adds 18 files (13 source, 5 test), which do not conflict with
  anything, and edits six shared files, all of which conflict.
- The six shared edits are small, and two are no longer wanted, so making them
  again is safer than resolving the conflicts.

Start a new branch from the tip of `origin/dev` in a sibling worktree, bring the
18 files across from `37ffb3fa`, and redo the shared edits by hand. Keep the old
branch until the new one is merged.

## What a trial showed

The 18 files were put into a throwaway copy of `dev` with the least glue that
type-checks. Result: `tsc` clean, all 55 ColecoVision tests pass, and nothing
that already worked on `dev` broke. The full suite had 12 failures, every one a
check on the ColecoVision that `dev` has gained since September:

| Failing check | Tests | Cause |
|---|---|---|
| `beam-all-machines` | 4 | extends `BaseMachine`, not `Z80MachineBase`; no beam position |
| `trace-all-machines` | 3 | `startTrace` is an empty stub |
| `stop-all-machines` | 2 | its own breakpoint code; stops are not reported |
| `machine-capabilities` | 2 | shows the System Variables pane with nothing in it |
| `ui/notices` | 1 | no ColecoVision entry in the README's thanks |

The trial did not boot a real BIOS or run a game, and `depcheck` was not run.

## Phase 1: bring it over

1. Copy the 18 files.
2. Shared edits:

| File | Then | Now |
|---|---|---|
| `machines/base-machine.ts` | added a `frameHz` field | **Drop.** `dev` has a `frameHz` getter; override it in the machine |
| `ui/panes/DisplayPane.tsx` | hid the colour map for `'fixed'` | **Drop.** Leaving out `colorMapChoice` hides it |
| `machines/machine.ts` | added the kind and `'fixed'` | add the kind only |
| `machines/registry.ts` | import and entry | same; the entry needs `as const` models and `satisfies MachineEntry` |
| `models.ts` | type, guard, union member | same |
| `ui/panes/model-menu.ts` | labels and a Coleco group | same |
| `ui/notices.ts` | not there | add the `CREDITS_HEADING` entry and the README thanks |

3. Descriptor: remove `colorMap`; status light `'psg'` becomes `'chip'`; add
   `soundChip` (one sound device declares no mix); hide the panes
   a console has no use for, as the Vectrex does; leave `persistMedia` off and
   carry the cartridge in the native state, which is what survives a refresh.
4. Machine class: extend `Z80MachineBase` and rebuild `runFrame` on `openFrame`,
   `checkStops`, `beforeInsn` and `afterInsn`, with `mtx`/`msx` as the pattern.
   This gives breakpoints, traps, beam position and resuming part-way through a
   frame. Then add `Z80Trace`, `noteInterrupt`, `hardwareColors`, `chips()`,
   `cpu.powerOn()` and `resetFrameCount()`.
5. I/O hooks: use `recordMemWatch` and `recordPortWatch`.

Done when: `tsc`, the full suite and `depcheck` are clean.

## Phase 2: correct the hardware

Do each with a test written from the documentation, not from the code.

1. **`*` and `#` are swapped.** The code has `*` = 0x06 and `#` = 0x09. MAME has
   `#` = 0x06 and `*` = 0x09 in both its controller sources, and the old test
   repeats the mistake while naming MAME as its source. Fix both, then confirm
   against the BIOS's own decoding.
2. **Opcode fetches are too fast.** One wait clock is missing from every M1
   cycle. The core already supports it (`cpu.m1WaitStates = 1`, as on the MSX).
   MAME models it; look for a hardware source as well.
3. **Sound writes should hold the CPU.** The SN76489's READY line drives the
   Z80's WAIT. The length is not yet sourced: take it from the datasheet.
4. **Work RAM is cleared on reset.** The code does this on every reset. Check
   what a reset button does on the real console.
5. **Small cartridges are mirrored** through the window. No source found so far
   settles whether real ones mirror or read as open bus.

Already right as far as it could be checked: the VDP interrupt goes to the NMI,
the other ten keypad codes, and the fire buttons and idle value. That the NMI is
edge-triggered is how the Z80 itself works.

Done when: both BIOSes boot to their title screen headless, and a few cartridges
of different sizes play. Both BIOS files are already on the ROM host
(`roms/colecovision/ntsc-bios.rom` and `pal-bios.rom`, 8K each). The cartridges came from the
user's TOSEC collection.

### Findings

- **`*` and `#`**: the BIOS's own table (at 0x10F5, indexed by the inverted
  code) gives 0x0A for raw 9 and 0x0B for raw 6, so `*` = 0x09 and `#` = 0x06.
- **Opcode fetches**: confirmed by the BIOS's title pause, published as 12.7
  seconds on NTSC consoles and 3.3 on PAL ones. With one wait per fetch it takes
  12.6 and 3.3; without, 11.0 and 2.9.
- **Sound writes**: held for about 32 clocks, the time the SN76489 is described
  as needing to load a byte. No measurement of a real console was found.
- **Small cartridges** do not repeat: the cartridge port has four separate
  chip selects, one for each 8K, so the sections a cartridge lacks are empty.
- **Work RAM on reset**: still cleared, because zx84's reset is a power cycle on
  every machine. What the console's own button does was not found.
- **Frame interrupt**: it came one line late, after line 192 instead of 191. The
  loop had followed the MSX's.
- **Real cartridges**: of 499 images run headless, the only one the emulator got
  wrong was a 32K game with four stray bytes on the end, refused as too large.
  Coleco's own Final Test Cartridge passes. Seven images need more RAM than the
  console has.
- **24K RAM** (added after the sweep): a Peripherals switch, off by default, that
  makes 0x2000-0x7FFF one run of RAM from power-on, as on an Adam. All seven run
  with it. None of them writes port 0x53, so the Super Game Module's switched RAM
  would not have helped. The switch has since become one of the choices below.
- **Key release**: losing the window's focus also reset the controller mode the
  game had chosen.

## Phase 3: make it feel finished

1. **On-screen keypad** in the Keyboard pane. Many games need the keypad to
   choose a skill level before they start. The Atari 5200's `Controller5200.tsx`
   is the pattern; draw it from photographs.
2. **Native snapshots**, including resuming after a refresh. The CPU, VDP and
   PSG can already save their state; only the memory and controllers are new.
3. **Cartridge checks**: a clear message for a file that is empty, too large, or
   lacks the `AA 55` or `55 AA` header. Accept `.bin` as well as `.col`/`.rom`.
4. `detectModelForRom`, so that dropping a BIOS picks the right model.
5. Machine sheet, boot and keypad pictures, README table and credits.

Done when: it has been tried in the running app, with sound heard.

## Phase 4: what was built

- **MegaCart**: the sources agree once the bank number is masked. Each size uses
  the select addresses it has banks for, counted back from FFFF. Only a read by
  the CPU switches; the debugger's reads do not. Three 128K homebrew games play.
- **Super Game Module**: bit 0 of port 0x53 for the 24K, bit 1 of 0x7F for the
  BIOS. Space Trouble plays, and Tursi's memTest passes. Its notes suggest that
  0x7F does nothing until 0x53 is on, but call that a theory, and the module's
  own programming notes do not say so. If it is right, Super DK! needs no
  exception below. The AY's loudness against the SN76489 is an estimate.
- **Expansion on Auto**: a cartridge is known by its CRC. Seven get the 24K RAM.
  One, the Super DK! prototype, gets nothing: it writes the Adam's memory-map
  port, 0x7F, and the module would take the BIOS away.
- **Super Action, roller and wheel**: a step interrupts through INT, with bit 4
  of the port low and bit 5 giving the direction, as the BIOS's own routine
  reads it. The roller's sideways axis and the wheel run backwards on port 1.
- **Donkey Kong Arcade (2005)**: unfinished, not a fault here. Its table of game
  states points at routines that are not in the image.

What follows is the original list.

## Phase 4: optional, each its own change

- **MegaCart** bank switching, for homebrew over 32K. One secondary source says
  reads of FFE0-FFFF select the bank; others say FFC0-FFFF. Settle this first.
  Reads then have side effects, so memory will need `peekByte` and the machine
  `peekOpcode`.
- **Super Game Module**: 32K RAM and an AY chip (ports 0x50-0x52), as a
  peripheral. Much recent homebrew needs it. openMSX and an AtariAge post
  agree that bit 0 of port 0x53 switches in the 24K at 0x2000, and that
  0x0D at port 0x7F puts RAM in place of the BIOS (0x0F puts the BIOS back). Two
  memory-map posts say bit 1 of 0x53 instead; test before trusting either.
- **Super Action Controller, roller and steering wheel**: the extra buttons and
  the spinner, which interrupts through INT rather than NMI.
- **Sega SG-1000/SC-3000**: a separate machine, but it would use the same chips.

## Decisions for the user

1. **Scope of the first PR.** Recommended: phases 1 to 3, leaving phase 4 out.
2. **Colours.** Recommended: keep them fixed by region, as the branch does. The
   alternative is the MSX's four-way choice, but it shares a setting that
   defaults to PAL, which would be wrong for the NTSC console.
