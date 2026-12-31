# Documentation

## Using zx84

- [Use offline](offline.md) to save selected machines and their firmware in your browser.
- [Machine index](machines/README.md): every machine, its model ids, and a sheet for each family.
- [Developer tools](developer-tools.md): the debugger, memory, BASIC, tracing and text tools in the app.
- [MCP server](../mcp/README.md): driving a headless machine from scripts and AI assistants.

## Working on zx84

- [AGENTS.md](../AGENTS.md): architecture, layer rules, testing, branches and releases. Read this first.
- [Building and testing](developer-tools.md#working-on-zx84): commands and local setup.
- [Adding a machine](adding-a-machine.md): the checklist for a new machine or CPU family.
- [Spectrum timing](timing-comparison.md): the ULA timing zx84 uses for each model.

## Design plans

Plans are written before the work and kept for their reasoning and sources. For
what a machine does today, read its sheet.

| Plan | State | Not built |
| --- | --- | --- |
| [Apple III](plans/apple-iii.md) | Built | Hard disks, Apple II emulation mode |
| [Atari 2600](plans/atari-2600.md) | Built | Most of the optional phase 6 |
| [BBC second processors](plans/bbc-second-processors.md) | Built | |
| [ColecoVision](plans/colecovision.md) | Built | Larger boards other than MegaCarts, the Adam, Expansion Module #1 |
| [Color Computer](plans/coco.md) | Built | PAL CoCo 3, the CoCo 3's BASIC tokens, a software library |
| [Commodore 128](plans/commodore-128.md) and [research](plans/commodore-128-research.md) | Built | CP/M disks in 1571 MFM format |
| [Commodore Plus/4](plans/commodore-plus-4.md) | Built | |
| [Commodore VIC-20](plans/commodore-vic-20.md) | Built | |
| [Floppy timing](plans/floppy-timing.md) | Built for the +3 | CPC, PCW, +D and Beta Disk |
| [Light guns and pens](plans/light-guns-and-pens.md) | Audit; guns and pens built on several machines | 6845 light pens on the CPC and BBC, C64, Atari 2600 |
| [MSX2](plans/msx2.md) | Built | |
| [NC150 in English](plans/nc150-english.md) | Built | |
| [Osborne 1](plans/osborne-1.md) | Phases 1–3 built | SCREEN-PAC, printing |
| [SAM Coupé](plans/sam-coupe-integration.md) and [verification notes](plans/sam-coupe-verification.md) | Built | |
| [Sharp MZ-80](plans/sharp-mz-80.md) | MZ-80K built | MZ-80A, on-screen keyboard, BASIC listing, disks |
| [TI-99/4A](plans/ti-99-4a.md) | Built | Super Space cartridges, RS232, double-density disks |
| [Sega SG-1000 and SC-3000](plans/sega-sc3000.md) | Phases 1–5 built | Instant tape loading, most of phase 6 |
| [TRS-80](plans/trs-80.md) | Built | Disk doublers, 50 Hz Model III |
| [ULAplus and Spectrum graphics](plans/ula-plus-graphics.md) | ULAplus built | Timex video on other models, Radastan mode |
| [Videopac](plans/videopac.md) | Built | |
| [Vectrex](plans/vectrex.md) | Built | GPU renderer, save states, 3D Imager, overlays, speech |
