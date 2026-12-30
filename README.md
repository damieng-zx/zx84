# ZX84

<img src="public/mascot.svg" align="right" width="100" height="140" alt="Blip, the ZX84 robot mascot">

**A browser-based emulator for classic 8-bit computers: Sinclair and Timex, Amstrad, Acorn, Apple, Atari, Commodore, Oric, MSX, Enterprise, Sharp and more, with an MCP server for automated testing.**

https://zx84.envytech.workers.dev

ZX84 is an 8-bit computer emulator with machine-specific hardware models, browser-based media management, inspection tools, and a configurable CRT presentation layer.

## Supported Machines

Each machine has its own sheet covering its models, built-in hardware, peripherals, media formats, tools and known issues.

| Machine | Models | CPU |
| --- | --- | --- |
| [Acorn Atom](docs/machines/acorn-atom.md) | Acorn Atom (2K or 12K) | 6502 |
| [Acorn BBC Micro](docs/machines/bbc-micro.md) | Model A, Model B, Model B+, Master 128, Master Compact | 6502, 65C12 |
| [Acorn Electron](docs/machines/acorn-electron.md) | Electron | 6502 |
| [Acorn System](docs/machines/acorn-system.md) | System 2, 3, 4, 5 | 6502 / 6502A |
| [Amstrad CPC](docs/machines/amstrad-cpc.md) | CPC 464, CPC 664, CPC 6128, 464 Plus, 6128 Plus, GX4000 | Z80 |
| [Amstrad NC100, NC150 and NC200](docs/machines/amstrad-nc100.md) | NC100 Notepad, NC150 Notepad, NC200 Notebook | Z80 |
| [Amstrad PCW](docs/machines/amstrad-pcw.md) | 8256, 8512, 9256, 9512 | Z80 |
| [Apple I](docs/machines/apple-i.md) | Apple I | 6502 |
| [Apple II](docs/machines/apple-ii.md) | Apple ][, ][+, //e, Enhanced //e, //c | 6502 / 65C02 |
| [Apple III](docs/machines/apple-iii.md) | Apple ///, /// Plus | 6502B |
| [Atari 2600](docs/machines/atari-2600.md) | Atari 2600 (NTSC and PAL) | 6507 |
| [Atari 8-bit](docs/machines/atari-8bit.md) | 400, 800, 600XL, 800XL, 1200XL, 65XE, 130XE, 800XE, 5200 | 6502 |
| [Camputers Lynx](docs/machines/camputers-lynx.md) | 48K, 96K, 128K | Z80 |
| [ColecoVision](docs/machines/colecovision.md) | ColecoVision (NTSC and PAL) | Z80 |
| [Commodore 64](docs/machines/commodore-64.md) | Commodore 64 (PAL and NTSC) | 6510 |
| [Commodore 128](docs/machines/commodore-128.md) | Commodore 128 (PAL and NTSC) | 8502 / Z80 |
| [Commodore PET](docs/machines/commodore-pet.md) | PET 2001, 3032, 4032, 8032 (8096) | 6502 |
| [Commodore Plus/4 and Commodore 16](docs/machines/commodore-plus-4.md) | Plus/4, C16 (PAL and NTSC) | 7501 |
| [Commodore VIC-20](docs/machines/commodore-vic-20.md) | VIC-20 (PAL and NTSC) | 6502 |
| [Dragon Data](docs/machines/dragon.md) | Dragon 32 and Dragon 64 (PAL and NTSC) | 6809 |
| [Enterprise](docs/machines/enterprise.md) | 64, 128 | Z80 |
| [GCE Vectrex](docs/machines/gce-vectrex.md) | Vectrex | 6809 |
| [Osborne 1](docs/machines/osborne-1.md) | Osborne 1 | Z80 |
| [SAM Coupé](docs/machines/sam-coupe.md) | SAM Coupé (256K or 512K) | Z80 |
| [Jupiter Ace](docs/machines/jupiter-ace.md) | Jupiter Ace | Z80 |
| [Memotech MTX](docs/machines/memotech-mtx.md) | MTX500, MTX512, RS128 | Z80 |
| [MSX](docs/machines/msx.md) | Toshiba HX-10, Sony HB-55, Sony HB-55P, Philips NMS 8245 (MSX2) | Z80 |
| [Oric-1 / Oric Atmos](docs/machines/oric-atmos.md) | Oric-1, Oric Atmos (+ Microdisc) | 6502 |
| [Philips Videopac](docs/machines/philips-videopac.md) | G7000, Magnavox Odyssey², Videopac+ G7400 | 8048 |
| [Sega SG-1000 and SC-3000](docs/machines/sega-sc3000.md) | SG-1000, SC-3000 (NTSC and PAL) | Z80 |
| [Sharp MZ-80](docs/machines/sharp-mz-80.md) | MZ-80K | Z80 |
| [Sinclair clones](docs/machines/sinclair-clones.md) | Pentagon 128, 512, 1024; Scorpion ZS-256 | Z80 |
| [Sinclair ZX Spectrum](docs/machines/zx-spectrum.md) | 16K, 48K, 128K, +2, +2A, +3 | Z80 |
| [Sinclair ZX80 / ZX81](docs/machines/zx80-zx81.md) | ZX80, ZX81, Timex Sinclair 1000, Timex Sinclair 1500 | Z80 |
| [Tandy TRS-80 Color Computer](docs/machines/coco.md) | Color Computer 2, 2B, 3 | 6809 |
| [Tandy TRS-80](docs/machines/trs-80.md) | Model I, Model III | Z80 |
| [Tatung Einstein](docs/machines/tatung-einstein.md) | TC-01, 256 | Z80 |
| [Texas Instruments TI-99/4A](docs/machines/ti-99-4a.md) | TI-99/4A (PAL and NTSC) | TMS9900 |
| [Timex Computer 2048](docs/machines/timex-computer-2048.md) | Timex Computer 2048 | Z80 |
| [Timex Sinclair 2068](docs/machines/timex-sinclair-2068.md) | Timex Sinclair 2068, Timex Computer 2068 | Z80 |

## Features

### Hardware And Peripherals

- Broad hardware support: shared CPU, video, sound and disk-controller cores, with each model's built-in hardware (memory paging, video chips, sound chips) emulated.
- Peripherals and expansions: floppy and microdrive interfaces, cartridge ports, cassette decks, joystick and mouse interfaces, memory expansions and other add-ons, fitted from the Peripherals pane where the machine supports them.
- Real firmware: machines boot their own ROMs, which you supply, with custom ROMs selectable.

See the [machine sheets](#supported-machines) for each machine's models, hardware, peripherals and media.

### Inspection And Tools

- Debugger with breakpoints, watchpoints and stepping on every machine, plus memory and paging views, disassembly, and instruction tracing.
- OCR: screen text can be read back as text, on screen and through the MCP server.
- Machine-aware BASIC listings and system-variable views where applicable.
- A headless MCP server for scripted and AI-driven testing.

### Media

Load by picker or drag-and-drop. ZIP archives are unpacked and routed to compatible machines where supported.

Each machine accepts the media its real hardware used: tapes, floppy disks, snapshots, cartridges and ROM packs, plus programs typed in at the keyboard on the machines that have no storage in their base configuration. Floppy images share common readers across machines, so `.dsk`, `.hfe` and `.scp` flux images work wherever a disk drive is emulated. The exact formats for each machine are listed under *Media formats* in its [machine sheet](#supported-machines).

The tape deck provides block navigation, transport controls, a mechanical tape counter, fast ROM loading, turbo loading, loading sound where applicable, and original-media download. The disk UI supports drive selection, write protection, disk sounds, changed-image saving, blank image creation, and flippy disks.

Media can also be mounted at startup from HTTP(S) URLs. URL-encode each value;
disk units are zero-based:

```text
?snap=https%3A%2F%2Fexample.com%2Fstate.sna
&disk0=https%3A%2F%2Fexample.com%2Fsystem.dsk
&disk1=https%3A%2F%2Fexample.com%2Fdata.dsk
&tape=https%3A%2F%2Fexample.com%2Fgame.tap
```

Snapshots are applied first, then disks in unit order, then tape. Relative URLs
are supported. Cross-origin hosts must permit browser CORS access, and the URL
path or `Content-Disposition` response header must supply a recognised filename
extension.

The starting machine can be chosen with `?model=` (alias `?machine=`), e.g.
`?model=cpc6128&disk0=...`. It takes precedence over the last-used machine,
becomes the new saved choice, and is removed from the address bar once applied.
Values are case-insensitive, and the same ids drive the MCP server's `model`
tool. The Spectrum's earlier ids (`48k`, `+3`, `plus2a`, …) still work in URLs.
Known models:

`zx16k` `zx48k` `tc2048` `ts2068` `zx128k` `zx128kplus2` `zx128kplus2a` `zx128kplus3`
`pentagon128` `pentagon512` `pentagon1024` `scorpion256` `zx80` `zx81` `ts1000` `ts1500`
`cpc464` `cpc664` `cpc6128` `cpc464plus` `cpc6128plus` `gx4000` `nc100` `nc150` `nc200` `pcw8256` `pcw8512` `pcw9256` `pcw9512`
`einstein-tc01` `einstein-256` `hx-10` `hb-55` `hb-55p` `nms-8245` `mtx500` `mtx512` `rs128`
`lynx48` `lynx96` `lynx128` `sam-coupe` `jupiter-ace` `ep64` `ep128` `dragon32` `dragon64`
`acorn-system2` `acorn-system3` `acorn-system4` `acorn-system5` `atom`
`atmos` `oric1`
`bbc-b` `bbc-a` `bbc-b-plus` `bbc-master` `bbc-compact` `electron` `apple1` `apple2` `apple2-plus` `apple2e` `apple2e-enhanced` `apple2c` `apple3` `apple3-plus`
`trs80m1` `trs80m3` `coco2` `coco2b` `coco3` `osborne1` `ti99-4a`
`atari400` `atari800` `atari600xl` `atari800xl` `atari1200xl` `atari65xe` `atari130xe` `atari800xe` `atari5200` `atari2600`
`pet2001` `pet3032` `pet4032` `pet8032` `c64` `c128` `vic20` `plus4` `c16` `vectrex`
`g7000` `odyssey2` `g7400` `mz80k` `colecovision`
`colecovision-pal` `sg1000` `sc3000` `sc3000-pal`.

### Display And Audio

- WebGL2 CRT renderer that models the signal, beam, mask, phosphor and glass in linear light, with a Canvas fallback.
- Integer scaling plus xBR and ScaleFX/MMPX upscalers, and Depixelize, which redraws pixels as smooth outlines. Contour, for the Spectrum, follows shapes across colour clash and turns dithering into shading.
- Scanline accuracy controls, Spectrum rainbow rendering, selectable palettes, border cropping, and CPC pixel-aspect correction.
- RGB, S-Video, composite and aerial connections, with PAL or NTSC dot crawl and colour bleed computed from the encoded signal.
- CRT controls for brightness, contrast, saturation, gamma, noise, scanlines, softness, glow, afterglow, gun alignment, masks and dot pitch, grille wires, a rolling bar, and curvature.
- Presets for period colour monitors, televisions and monochrome screens, plus your own, which can be shared as JSON files.
- Shadow-mask, aperture-grille, slot-mask, LCD, orange-plasma, and attribute-grid options.
- Web Audio output with AudioWorklet and SharedArrayBuffer paths where available, plus a ScriptProcessor fallback.
- Master volume, beeper-to-AY mix, AY stereo placement, and anti-aliasing filter.

### Input And Interface

- Keyboard mapping, configurable two-player joystick mappings, physical gamepads, and touch/mouse D-pads.
- Spectrum joystick interfaces: Kempston, Cursor, Sinclair 1, and Sinclair 2.
- Kempston and AMX mouse modes on supported machines.
- Light guns and pens aimed with the pointer: the Magnum Light Phaser, Cheetah Defender and dk'tronics light pens on the Spectrum, the Gunstick on the Spectrum, CPC and MSX, the XG-1 gun and CX-75 pen on the Atari 8-bit computers, and the Vectrex light pen.
- Customizable pane ordering, placement, visibility, collapse state, and persistent per-pane settings.

### Saving, Library, And Persistence

- Export standard snapshots where a machine has one (Spectrum `.szx` and `.z80`, CPC `.sna`) and zx84's own exact save states on every other machine, plus screenshots and supported screen/RAM exports.
- Every machine resumes where it left off after a browser refresh.
- Record what software SAVEs to cassette and download it as a tape the machine loads back (`.tzx` on the Spectrum, `.cdt` on the CPC, `.wav` on the Apple I and II, and the machine's own format elsewhere), and download what the Electron and PCW sent to their printers as text.
- Persist settings, pane layout, custom ROMs and fonts, and supported media in browser storage.
- Spectrum and ZX80/ZX81 software libraries with ZXDB-derived search, screenshots, automatic model selection, and cached catalog data, and Vectrex, Memotech MTX and TI-99/4A libraries that download their software straight from archive.org.

## Development

ZX84 is written in TypeScript with SolidJS and Vite, and runs entirely in the browser. Each machine is assembled from shared chip cores — Z80, 6502 and other CPUs, video chips, sound chips and disk controllers — behind a common machine interface. That same interface powers the built-in developer tools: a debugger with breakpoints and stepping on every machine, memory and paging views, and, depending on the machine, BASIC listings, system variables, instruction tracing and screen-text extraction. It also powers a headless MCP server, so any machine can be driven by scripts and AI assistants for automated testing and reverse engineering.

- **[Developer tools](docs/developer-tools.md)** — a guided tour of the debugger, memory, BASIC and tracing tools, with screenshots, and everything you need to build, test and contribute to ZX84.
- **[MCP server](mcp/README.md)** — set up the headless server and drive any machine from an MCP client: run, step and set breakpoints and watchpoints, read and write memory, load media, read the screen as text, and inspect disks.

## License

[MIT](LICENSE), apart from the third-party work listed in [THIRD_PARTY.md](./THIRD_PARTY.md). The app shows the same notices, with the thanks below, under **Credits and licences** in its menu.

The emulated machines, their names and associated trademarks, and their ROMs are copyright of their respective owners. The ROMs are not included in this repository and are not covered by the MIT licence.

## Acknowledgments

zx84 stands on decades of work by people who documented, emulated and preserved these machines, and who have shared that work freely. Third-party code and data used in zx84, with their licences, are listed in [THIRD_PARTY.md](./THIRD_PARTY.md).

### Acorn

- **Ben Harris**, for the Bedstead font, which carries the SAA5050 teletext glyphs.
- **Tom Walker** and the **Atomulator** contributors, for the Acorn Atom ROM set and a clear reference for the 8255/6847 wiring.
- The authors of **BeebEm** and **beebjit**, whose BBC Micro emulators showed how the hardware behaves.

### Amstrad

- **John Elliott**, for JOYCE, LibDsk and his many emulators, tools and documents on the Amstrad PCW, CPC and disk formats.
- The **CPCWiki** and **Grimware** contributors, for their CPC hardware references.
- The authors of **Arnold** and **Caprice32**, whose CPC emulators showed how the hardware behaves.
- **Cliff Lawson** and **Jacob Nevins**, for their PCW references.

### Apple

- The **AppleWin** developers, whose emulator showed how the Disk ][ steps between tracks.

### Atari

- **Avery Lee**, for AltirraOS, Altirra BASIC and the Altirra 5200 OS, which the Atari models can run in place of Atari's own firmware, and for the Altirra Hardware Reference Manual, which their colour palettes follow.
- **Andrew Towers**, for his TIA Hardware Notes, and the author of **jigo2600**, for a study of the chip's schematics. Together they show how the Atari 2600 makes its picture and sound.
- **Kevin Horton**, for his notes on the bank switching in Atari 2600 cartridges, and **Christopher Salomon**, for his on the Starpath Supercharger.

### Camputers Lynx

- **Robbbert** and **Nigel Barnes**, whose MAME work is the only public description of the machine.

### ColecoVision

- The authors of MAME's ColecoVision driver, which showed how the console and its controllers are wired.
- **Joe Huber** and **James Carter**, for the Coleco FAQ.

### Color Computer and Dragon

- The author of [6809.org.uk](https://www.6809.org.uk/dragon/hardware.shtml), for the Dragon hardware and timing notes.
- The **World of Dragon** contributors, for their archive of manuals and software.

### Commodore

- **Christian Bauer**, whose article on the MOS 6567/6569 describes the VIC-II cycle by cycle.

### Enterprise

- **István Varga** for ep128emu and **Thomas Harte** for Clock Signal, whose Enterprise emulation showed how EXOS behaves.

### Jupiter Ace

- **Curt Coder**, **Robbbert** and **Wilbert Pol**, for the Ace work in MAME.

### Memotech MTX

- **Andy Key**, for MEMU and the Memotech MTX community resources, including his transcription of the FDX 80-column character font used in zx84.

### MSX

- **The openMSX team**, whose emulator showed how the MSX and its video chips behave.
- **Sean Young**, for notes on the TMS9918A, the SCC sound chip and the Z80.

### Oric

- The **Oricutron** developers, whose emulator showed how the keyboard and disk images work.

### Osborne

- **Dave Dunfield**, for ImageDisk, the format most Osborne disks survive in, and for documenting it.
- Everyone who kept and scanned the Osborne 1's technical and service manuals.

### Philips

- **Daniel Boris**, for the Odyssey 2 Technical Specs, worked out from the console itself.
- **Kevin Horton** and the authors of MAME's Odyssey² driver, whose measurements of the 8244 and the 8048's timer we test against.
- **Whipmywillows**, for the public-domain picture of the Odyssey² character set that ours was read from.

### SAM Coupé

- **Simon Owen**, for SimCoupe and for his many years of work on SAM Coupé emulation, documentation and tools.
- The **World of SAM** contributors, for their archive of ROMs, software and documents.

### Sega

- **Charles MacDonald**, whose notes from measuring a real SC-3000H are the main source for the machine.
- **Marc Le Dourain**, for documenting the SC-3000 and the SF-7000 disk station.
- The authors of MAME's SG-1000 driver and software lists, which show what is on each cartridge board.
- The **SMS Power** community, for its SG-1000 and SC-3000 research.

### Sharp

- **Philip Smart**, whose SharpMZ core for the MiSTer showed how the MZ series fits together.
- The [sharpmz.net](https://www.sharpmz.net/) archive, for its manuals and technical pages, and **G. P. Ridley**, for *Peeking and Pokeing the Sharp MZ-80K*.

### Sinclair and Timex

- **Philip Kendall** and the **Fuse and libspectrum contributors**, for Fuse, one of the most accurate and best-documented Spectrum emulators, and for the libspectrum file-format library.
- The authors of **EightyOne**, for their ZX81 emulator and its library of ROMs and example tapes.
- **r-lyeh**, for the [4bit-palettes](https://github.com/r-lyeh/4bit-palettes) collection, from the Spectral emulator, which the extra Spectrum colour palettes come from.

### Tatung Einstein

- The authors of MAME's Einstein driver, which showed how the machine behaves.

### TI-99/4A

- **Joel Odom**, for [Libre99](https://github.com/joelodom/libre99), the rewritten console firmware the TI-99/4A runs in place of Texas Instruments' own.
- The **Ninerpedia** contributors, for their TI-99/4A hardware, disk and BASIC reference.
- **[TOSEC](https://www.tosecdev.org)** and the **Internet Archive**, for the software set the TI-99/4A's library reads.
- **Frank Palazzolo, Couriersud and Jonathan Gevaryahu** of the MAME project, for the speech chip's tables, read from the chip itself.

### TRS-80

- The TRS-80 community, whose manuals and disk archives keep the Model I and Model III alive.

### Vectrex

- **Malban**, for Vide and the notes and photographs that show how the beam really draws.
- The author of [Vectrex_EMU](https://github.com/hugonl31/Vectrex_EMU), whose test cartridges and measurements of a real Vectrex set our timing.

### Every machine

- **The MAME team** and the authors of HxC and the other open-source emulators and tools whose published behaviour and documentation taught us how the hardware works.
- The many people who wrote hardware references, ROM disassemblies and technical notes.
- **Einar Saukas** and the contributors to [ZXDB](https://github.com/zxdb/ZXDB), the open database that powers the Sinclair software libraries. The catalogs zx84 builds from it are derived from ZXDB and are meant to stay open.
- The communities around all of these machines, whose documentation, emulators and tools keep them alive.

### The app itself

- **Hyllian**, for the xBR scaling shaders.
- **Morgan McGuire** and **Mara Gagiu**, for MMPX, and **Sp00kyFox**, for ScaleFX.
- **Johannes Kopf** and **Dani Lischinski**, whose paper [Depixelizing Pixel Art](https://johanneskopf.de/publications/pixelart) describes the method behind Depixelize.
