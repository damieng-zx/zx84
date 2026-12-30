# Documentation

## Using zx84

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
| [Color Computer](plans/coco.md) | Built | PAL CoCo 3, the CoCo 3's BASIC tokens, a software library |
| [Commodore 128](plans/commodore-128.md) and [research](plans/commodore-128-research.md) | Built | CP/M disks in 1571 MFM format |
| [Commodore Plus/4](plans/commodore-plus-4.md) | Built | |
| [Commodore VIC-20](plans/commodore-vic-20.md) | Built | |
| [Floppy timing](plans/floppy-timing.md) | Built for the +3 | CPC, PCW, +D and Beta Disk |
| [MSX2](plans/msx2.md) | Built | |
| [NC150 in English](plans/nc150-english.md) | Built | |
| [SAM Coupé](plans/sam-coupe-integration.md) and [verification notes](plans/sam-coupe-verification.md) | Built | |
| [TRS-80](plans/trs-80.md) | Built | Disk doublers, 50 Hz Model III |
| [ULAplus and Spectrum graphics](plans/ula-plus-graphics.md) | ULAplus built | Timex video on other models, Radastan mode |
| [Videopac](plans/videopac.md) | Built | |
| [Vectrex](plans/vectrex.md) | Built | GPU renderer, save states, light pen, 3D Imager, overlays, speech |
