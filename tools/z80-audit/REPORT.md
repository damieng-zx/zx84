# Z80 core audit

26 December 2026. Branch `z80-cycle`, core at `c6e2cece`.

## Update: findings 1 to 5 are fixed

The rest of this report describes the core as it was at `c6e2cece`. Since then findings 1 to 5 have been fixed on this branch. Finding 6 is unchanged on purpose.

| Finding | Fix |
|---|---|
| 1 | RETN and RETI set the same one-instruction hold as EI when they turn IFF1 back on |
| 2 | `nmi()` reads the opcode at PC through the machine's read hook, then spends 1T with I:R on the bus. The CPC Multiface no longer aligns the cycle itself |
| 3 | `exec-im0.ts` runs the byte on the bus. PC stands still for the whole instruction, and a prefix brings a second acknowledge, which reads an idle bus (FF) |
| 4 | `read16` and `write16` mask the second address |
| 5 | Internal T-states use `refreshAddress`, I:R from before R was stepped. INT acknowledges now report that T-state too |

| Check on the fixed core | Result |
|---|---|
| Netlist against core | 51,338 instructions, 1,783 opcodes: no differences |
| Every IM 0 bus byte against the netlist | 2,560 cases, 256 bytes: no differences |
| Interrupt scenarios | 41 run; only finding 6 differs |
| INT and NMI after every opcode | 7,120 cases; only finding 6 differs |
| A-Z80 table against core | As before: only finding 7 |
| ZX81 and ZX80, old core against new | 700 frames each of four set-ups with the real ROMs: pictures and CPU state identical, over 225,000 NMIs |
| Speed | 812 before, 810 after (million T-states a second, median of 14 runs each) |

The IM 0 comparison corrected a wrong assumption of mine: operand bytes are all read from the same address, because PC does not move.

## Summary

- **Granularity: M-cycle.** The core makes one hook call per bus access and ticks T-states between them. Internal T-states call `contend(address)` one at a time.
- **Groups checked:** all 82 A-Z80 table blocks that describe instructions, over 1,780 opcodes. The other 11 blocks are ALU helpers, the IX+d adder, an unnamed block and the catch-all; they have no cycle list of their own.
- **Ordinary instructions: no errors found.** T-states, access order, addresses, data, registers, all flags (bits 3 and 5 included), WZ, R and prefixes match a simulation of the chip.
- **Confirmed bugs: five.** Two affect behaviour (INT after RETN/RETI, and the NMI acknowledge). IM 0 matters only to hardware we do not emulate. Two are latent and change nothing today.
- **Unsettled: one.** NMI straight after EI.

"Confirmed" means the chip's netlist shows it and at least one other source agrees, or our own code shows it directly. None of the five was checked on a real Z80.

## Findings

| # | Instruction/opcode | Expected | Ours | Source (file and block) | Second source | Status | Impact |
|---|---|---|---|---|---|---|---|
| 1 | RETN, RETI and mirrors (ED 45, 4D, 55, 5D, 65, 6D, 75, 7D) with IFF1=0, IFF2=1, INT pending | One more instruction runs before INT is accepted | INT accepted immediately | Z80Explorer netlist, my simulation | redcode Z80 wiki, "Interrupts"; AtariAge thread 335134 (search extract only). **A-Z80 disagrees**: `Timings.csv`, `reti/retn` restores IFF1 at M1/T4 | Confirmed | After an NMI handler returns with INT pending, the interrupt comes one instruction early. Reachable wherever we raise a Z80 NMI: Multiface, PCW disk, TRS-80 and SAM, for example |
| 2 | NMI acknowledge | A real opcode read at PC, discarded; then 1T and two writes. 11T | 11T and both writes are right, but no read | `Timings.csv`, `rst p`, with `memory_ifc.v` | Netlist; floooh's article | Confirmed | No contention or wait states for that read when PC is in contended memory (Spectrum, SAM) |
| 3 | IM 0 acknowledge | Runs the instruction on the data bus: D7 is RST 10h, 3C is INC A | Always RST 38h | Netlist | redcode wiki, "Interrupts" | Confirmed | None found. Right for an idle bus (FF), and no machine we have appears to need another byte |
| 4 | 16-bit access at FFFF: POP, RET, LD rr,(nn), IM 2 table | Second byte at 0000 | Passes address 10000h to the hook | Netlist (16-bit bus) | `read16`/`write16` in `core.ts` | Confirmed | None today: every Z80 machine masks it. A new machine could miss it |
| 5 | Internal T-states that show I:R (122 opcodes, such as INC rr, PUSH, LD A,I) | R before it is incremented | R after; low byte one too high | Netlist | None. The table does not cover it | Confirmed on netlist only | None today: contention uses only the high address bits |
| 6 | NMI accepted straight after EI | Netlist: IFF1=IFF2=0, so RETN leaves interrupts off | IFF2=1 | Netlist | Z80Decoder wiki, "NMI during EI Anomaly": Visual Z80 gives 0, another simulator gives 1, and the author suspects a simulation artefact. **A-Z80 disagrees with both**: it delays the NMI by an instruction | Can't determine | Very rare. Leave as is without a test on a real chip |
| 7 | DDCB/FDCB rotate, SET and RES (384 opcodes) | Table: read cycle 3T, 22T in total | 4T and 23T | `Timings.csv`, M4 rows of `rlc (hl)`, `set b,(hl)`, `res b,(hl)` | Netlist: 23T | Reference disagrees | None. Ours is right |

## What was run

| Check | Result |
|---|---|
| Existing suite, before | 11,985 passed, 563 skipped, 0 failed |
| Existing suite, after | 11,987 passed, 561 skipped, 0 failed. The first run downloaded ROMs into the gitignored `mcp/.cache`, which fits two fewer tests being skipped |
| `tsc --noEmit`, `depcheck` | Clean |
| A-Z80 table against core | 71,200 runs, 1,780 opcodes. T-states, access order, start times, addresses and next PC differ only in finding 7. All 71 conditional and repeating opcodes, prefixed copies included, were seen with both outcomes |
| Netlist against core | 51,338 instructions, 1,783 opcodes, plus two later runs of about 20,900 with new seeds. Only findings 4 and 5 |
| Interrupt scenarios | 41 run, 19 differ, all explained by findings 1, 2, 3 and 6 |
| INT and NMI after every opcode | 7,120 cases. With finding 2 allowed for, only finding 6 remained |
| Planted faults | 5 in the netlist comparison and 3 in the table comparison. All caught |
| Demonstration tests | 14 fail as expected (13 for findings 1 to 5, one for finding 6); 4 controls pass |

**Table reader spot-check:** I read 22 groups by hand from the raw rows. 20 matched. For `ld (hl),n` and `inc/dec (hl)` my hand list had left out the indexed form that shares the block; the reader's extra cycle lists are correct.

**Interrupt behaviour that matches the chip:** IM 1, IM 2 with odd and even vectors, the EI delay and EI chains, DI, HALT with and without interrupts, DD/FD runs, interrupted block repeats, and the P/V quirk after LD A,I and LD A,R.

## What this design can't express

- Whether a read is an opcode fetch or data (there is only a fetch counter).
- The refresh address, WAIT sampling, BUSRQ, and pin edges within a T-state.
- The point within an instruction where INT and NMI are sampled. The machines offer them between instructions.

## What I couldn't check

- **Real hardware.** Nothing here ran on a physical Z80. The redcode wiki lists a page about testing RETN on real chips, but it has no content yet.
- **Z80Explorer itself.** I did not run the app or its `test_every_pla_bucket.asm`. I wrote a small simulator that reads its netlist data, so an error in that data would affect every "netlist" entry.
- **CMOS parts.** The netlist is one NMOS chip. CMOS versions differ, for example in the LD A,I quirk.
- **A-Z80's flag and ALU columns.** The reader ignores them. Flags were settled by the netlist.
- **Sources read in part.** I read only some of floooh's article in full, and the AtariAge thread refused the request.
- **Reset.** Our core clears every register; the real chip leaves most undefined. I treated this as deliberate, along with the `ED 00` trap hook.

## Licences

Nothing from A-Z80 (GPL v2) or Z80Explorer (CC BY-NC-SA 4.0) is in this repository. The scripts here are my own and read those projects from a path outside it. Their output also stays outside.

Two things would be useful but are blocked by those licences: a stored copy of the extracted timing table, and a regression test in CI that carries the netlist. Tests with values worked out independently, like those in `findings.audit.ts`, avoid the problem.

## Proposed order for the fixes

1. **Finding 1, RETN/RETI.** Defer INT by one instruction when IFF1 and IFF2 differ. Small and self-contained.
2. **Finding 2, NMI read.** Add the discarded read. Two callers need checking in the same fix: the CPC Multiface already aligns the cycle itself before calling `nmi()`, and the ZX81 raises an NMI on every scan line, where its read hook has side effects.
3. **Finding 4, address mask.** Mask the second address in `read16` and `write16`. This is a hot path, so measure it.
4. **Finding 5, I:R address.** Only worthwhile if a machine comes to need the low byte.
5. **Finding 3, IM 0.** Only if a machine needs it. Handling the RST opcodes would cover most uses.
6. **Finding 6.** No change without evidence from a real chip.

## References

| Source | Version |
|---|---|
| [A-Z80](https://github.com/gdevic/A-Z80) | `d70a4f9ab3b068788a72be25352d2ba4a2a9e0d8` |
| [Z80Explorer](https://github.com/gdevic/Z80Explorer) | `acf427cb35197fd11843f6c026239f26f3116119` |
| [redcode Z80 wiki](https://github.com/redcode/Z80/wiki/Interrupts) | `49ac8118e275af155bf605c91555df951094cc26` |
| [floooh, Z80 instruction timing](https://floooh.github.io/2021/12/06/z80-instruction-timing.html) | Read December 2026 |
| [Z80Decoder wiki, NMI during EI Anomaly](https://github.com/hoglet67/Z80Decoder/wiki/NMI-during-EI-Anomaly) | Read December 2026 |
| [AtariAge, New discovery on Z80 interrupts](https://forums.atariage.com/topic/335134-new-discovery-on-z80-interrupts/) | Search extract only |

## Running it again

From the worktree root:

```
pnpm exec vitest run --config tools/z80-audit/vitest.config.ts
pnpm exec tsx tools/z80-audit/az80-table.ts <A-Z80 dir> compare 40
sh tools/z80-audit/run-sweep.sh <Z80Explorer dir> <out dir> 16 6 800 11 0
pnpm exec tsx tools/z80-audit/interrupts.ts <Z80Explorer dir> scenarios
pnpm exec tsx tools/z80-audit/interrupts.ts <Z80Explorer dir> im0 0 1 10
```
