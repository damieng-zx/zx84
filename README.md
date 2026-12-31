# ZX84

<img src="public/mascot.svg" align="right" width="100" height="140" alt="Blip, the ZX84 robot mascot">

**A browser-based emulator for classic computers and consoles, with machine-specific hardware models, inspection tools, a configurable CRT display, and an MCP server for automated testing.**

https://zx84.envytech.workers.dev

## Supported Machines

Each machine has its own sheet covering its models, built-in hardware, peripherals, media formats, tools and known issues. The [machine index](docs/machines/README.md) lists every model with its CPU and id.

| Maker | Machines |
| --- | --- |
| Acorn | [System 2, 3, 4, 5](docs/machines/acorn-system.md) · [Atom](docs/machines/acorn-atom.md) · [BBC Micro](docs/machines/bbc-micro.md) Model A, B, B+, Master 128, Master Compact · [Electron](docs/machines/acorn-electron.md) |
| Amstrad | [CPC](docs/machines/amstrad-cpc.md) 464, 664, 6128, 464 Plus, 6128 Plus, GX4000 · [PCW](docs/machines/amstrad-pcw.md) 8256, 8512, 9256, 9512 · [NC100, NC150, NC200](docs/machines/amstrad-nc100.md) |
| Apple | [Apple I](docs/machines/apple-i.md) · [Apple II](docs/machines/apple-ii.md) ][, ][+, //e, Enhanced //e, //c · [Apple III](docs/machines/apple-iii.md) ///, /// Plus |
| Atari | [2600](docs/machines/atari-2600.md) · [8-bit](docs/machines/atari-8bit.md) 400, 800, 600XL, 800XL, 1200XL, 65XE, 130XE, 800XE, 5200 |
| Coleco | [ColecoVision](docs/machines/colecovision.md) |
| Commodore | [PET](docs/machines/commodore-pet.md) 2001, 3032, 4032, 8032 · [VIC-20](docs/machines/commodore-vic-20.md) · [C16, Plus/4](docs/machines/commodore-plus-4.md) · [64](docs/machines/commodore-64.md) · [128](docs/machines/commodore-128.md) |
| GCE | [Vectrex](docs/machines/gce-vectrex.md) |
| MSX | [MSX and MSX2](docs/machines/msx.md) Toshiba HX-10, Sony HB-55, HB-55P, Philips NMS 8245 |
| Osborne | [Osborne 1](docs/machines/osborne-1.md) |
| Philips | [Videopac](docs/machines/philips-videopac.md) G7000, G7400, Magnavox Odyssey² |
| Sega | [SG-1000, SC-3000](docs/machines/sega-sc3000.md) |
| Sharp | [MZ-80K](docs/machines/sharp-mz-80.md) |
| Sinclair | [ZX80, ZX81](docs/machines/zx80-zx81.md) · [ZX Spectrum](docs/machines/zx-spectrum.md) 16K, 48K, 128K, +2, +2A, +3 |
| Sinclair clones | [Pentagon 128, 512, 1024, Scorpion ZS-256](docs/machines/sinclair-clones.md) |
| Tandy | [TRS-80](docs/machines/trs-80.md) Model I, Model III · [Color Computer](docs/machines/coco.md) 2, 2B, 3 |
| Texas Instruments | [TI-99/4A](docs/machines/ti-99-4a.md) |
| Thomson | [MO5, TO7/70](docs/machines/thomson.md) |
| Timex | [Timex Sinclair 1000, 1500](docs/machines/zx80-zx81.md) · [Timex Computer 2048](docs/machines/timex-computer-2048.md) · [Timex 2068](docs/machines/timex-sinclair-2068.md) |
| Other British | [Camputers Lynx](docs/machines/camputers-lynx.md) 48K, 96K, 128K · [Dragon 32, 64](docs/machines/dragon.md) · [Enterprise 64, 128](docs/machines/enterprise.md) · [Jupiter Ace](docs/machines/jupiter-ace.md) · [Memotech MTX500, MTX512, RS128](docs/machines/memotech-mtx.md) · [Oric-1, Oric Atmos](docs/machines/oric-atmos.md) · [SAM Coupé](docs/machines/sam-coupe.md) · [Tatung Einstein TC-01, 256](docs/machines/tatung-einstein.md) |

## Features

- **Hardware:** shared CPU, video, sound and disk-controller cores, with each model's memory paging and custom chips emulated. Disk and microdrive interfaces, second processors, sound boards, RAM packs and other add-ons are fitted from the Peripherals pane.
- **Firmware:** machines boot their own ROMs, which can be replaced with your own.
- **Input:** keyboard mapping and on-screen keyboards, two-player joysticks, gamepads and touch D-pads, and mice, light guns and light pens on machines that had them.
- **Display:** a WebGL2 CRT renderer that models signal, beam, mask, phosphor and glass in linear light, with period monitor, television, LCD and plasma presets, RGB to aerial connections with PAL or NTSC artifacts, and shareable custom presets. Integer scaling or the xBR, ScaleFX/MMPX, Depixelize and Contour (Spectrum) upscalers. Canvas fallback.
- **Sound:** AudioWorklet output, a volume for each sound device, AY stereo placement, a graphic equalizer, a spectrum analyzer, and a view of the notes being played.
- **Tools:** a debugger with breakpoints and stepping on every machine, plus memory, paging, BASIC and tracing views, and screen text you can select and copy. See the [developer tools](docs/developer-tools.md).
- **Saving:** standard snapshots on the Spectrum (`.szx`, `.z80`) and CPC (`.sna`), and zx84's own save states elsewhere. Machines resume where they left off after a refresh. The Acorn System and Vectrex have no save states yet. Screenshots, RAM and what software saves to tape can be downloaded too.
- **Library:** searchable software libraries for the Spectrum, ZX80/ZX81, Vectrex, Memotech MTX and TI-99/4A.

Settings, pane layout, custom ROMs and fonts, and supported media are kept in browser storage.

### Media

Load by picker or drag-and-drop. ZIP archives are unpacked and routed to compatible machines where supported.

Each machine takes the media its real hardware used: tapes, floppy disks, snapshots, cartridges and ROM packs. The exact formats are listed under *Media formats* in its [machine sheet](#supported-machines). The tape deck has block navigation, a mechanical counter, and fast and turbo loading where the machine allows. The drives support write protection, blank disks, flippy disks and saving changed images.

Media can also be mounted at startup from HTTP(S) URLs. URL-encode each value;
disk units are zero-based:

```text
?model=cpc6128
&snap=https%3A%2F%2Fexample.com%2Fstate.sna
&disk0=https%3A%2F%2Fexample.com%2Fsystem.dsk
&disk1=https%3A%2F%2Fexample.com%2Fdata.dsk
&tape=https%3A%2F%2Fexample.com%2Fgame.cdt
```

- `model` (alias `machine`) picks the starting machine by its [model id](docs/machines/README.md), in any case. It becomes the new saved choice and is then removed from the address bar.
- Snapshots are applied first, then disks in unit order, then tape.
- Relative URLs work. Other hosts must permit CORS, and the URL path or `Content-Disposition` header must give a recognised filename extension.

## Development

ZX84 is written in TypeScript with SolidJS and Vite, and runs entirely in the browser. Each machine is assembled from shared chip cores behind a common interface, which the app, the developer tools and the MCP server all use.

- **[Developer tools](docs/developer-tools.md)**: the debugger, memory, BASIC and tracing tools, and how to build, test and contribute.
- **[MCP server](mcp/README.md)**: drive any machine headless from scripts and AI assistants.
- **[Documentation index](docs/README.md)**: every guide, machine sheet and design plan.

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

### Thomson

- **Antoine Miné**, whose Thomson drivers in MESS and MAME describe how the MO5 and TO7/70 are wired.
- **Michel Oury**, whose technical manuals for the MO5 and the TO7/70 give their timing and circuits.
- The members of the **Logiciels Moto** forum, for their notes and measurements on real machines.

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
