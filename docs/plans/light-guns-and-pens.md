# Light guns and pens: what every machine had

An audit from 2026-12-30, covering every machine on `dev` plus the Thomson branch and
the planned QL. It lists what existed, how each device works and what it would take to
add. Nothing here is built except where it says so.

**How sure each fact is**

- **[code]** read from the software made for the device.
- **[doc]** from a manual, data sheet or schematic.
- **[web]** from a wiki, forum or search extract only. Read the source again before building.

"Held" means a copy is in the local collection, so it can be tested.

## Built

| Machine | Device |
|---|---|
| ZX Spectrum | Magnum Light Phaser (AUX and tape socket), Cheetah Defender, Gunstick (Sinclair and Kempston), both dk'tronics pens |
| Amstrad CPC, MSX | Gunstick, player 1's only |
| Atari 400/800/XL/XE | XG-1 gun, CX-75 pen |
| Vectrex | Light pen |
| Thomson MO5, TO7/70 | Light pen, on `feature/thomson`; needs joining to the drop-down in Peripherals |

## Suggested order

| # | Work | Why |
|---|---|---|
| 1 | **6845 light pen strobe**: Magnum, Trojan and dk'tronics on the CPC, pens on the BBC | One change to a shared chip serves two families |
| 2 | **C64** gun and Inkwell pen (the C128's 40-column side comes with it) | Many games held, but which trigger belongs to which gun is unclear |
| 3 | **Stack Light Rifle** on the Spectrum | Two port bits, three games held |
| 4 | **Atari 2600 XG-1** | Two games held; needs exact beam timing |
| 5 | Plus-X (MSX), West Phaser (CPC), Sanyo MSX pen, other Spectrum pens, Dragon pens | One or a few titles each |

## Devices that answer a single port bit

The software lights a target, or counts lines itself. The machine needs only the
sensor bit and the trigger bit.

| Machine | Device | Light | Trigger | Games held | Sure? |
|---|---|---|---|---|---|
| Spectrum | Gunstick (MHT, 1988) | joystick DOWN: EFFE or F7FE bit 2 low, or 1F bit 2 high | FIRE: EFFE bit 0 low, F7FE bit 4 low, or 1F bit 4 high | Mike Gunner, Target Plus, Space Smugglers, Trigger, Solo, Guillermo Tell, Bestial Warrior, Cosmic Sheriff, Shooting Range | [code] |
| CPC | Gunstick | row 9 bit 1 low (DOWN) | row 9 bit 4 low (Fire 2) | Mike Gunner, Space Smugglers, Trigger, Guillermo Tell, A-Team | [code] |
| MSX | Gunstick | PSG R14 bit 1 low (DOWN) | bit 4 low | Space Smugglers, Target Plus, Trigger, Solo, Guillermo Tell, Mike Gunner, Cosmic Sheriff | [code] |
| MSX | Plus-X Terminator Laser (ASCII) | bit 4 **high** | bit 5 low | Dungeon Hunter | [code] |
| CPC | West Phaser (Loriciels, 1989) | row 9 bit 0 low (UP), timed to 4 µs | row 9 bit 5 low (Fire 1) | West Phaser, Crazy Shot, Steve McQueen Westphaser | light [code], trigger [web] |
| Spectrum | Stack Light Rifle (1983) | port DF bit 4 low | port DF bit 1 low | High Noon, Grouse Shoot, Shooting Gallery | [code] |
| Atari 2600 | XG-1, left port | INPT4 bit 7 low | SWCHA bit 4, **0 at rest, 1 when pulled** | Sentinel, Shooting Arcade | [code] |

**The Gunstick holds its output for a long time.** Dinamic's games (Target Plus CBA1)
take 1,400 looks 69 T apart and want more than 40 lit, about 12 scan lines. We hold it
for 16. No measurement of a real one was found: the figures on the openMSX tracker (24
to 28 lines) are for the Plus-X. Shooting Range needs the light 6 to 20 character
columns after the beam. Mike Gunner and Space Smugglers take two guns.

**The 2600's gun routine** looks every 5 CPU cycles, then narrows by 3 pixels on each
of up to five more lines. The spot has to cover about six lines and start at a steady
column.

**On the 2600 and the Atari 8-bit machines the XG-1's trigger line is low at rest**, so
plugging it in changes what an idle joystick reads.

## Devices that latch a position in the video chip

### Atari 400/800/XL/XE

- Any falling edge on the port's trigger line latches ANTIC PENH (D40C) and PENV
  (D40D). It latches on every edge, not once a frame, and holds through the vertical
  blank. The 400 has it on port 4 only [doc].
- **XG-1 gun** (1987): trigger is PORTA bit 0, 0 at rest and 1 when pulled. Across the
  160 clocks of the playfield PENH runs from 90 up to 227, then from 0 to about 30, and
  down it PENV runs from 17 to 112 [doc, Analog Computing 75, August 1989]. The games
  subtract much the same [code].
- Crossbow and AtariGraphics tell a gun or pen by TRIG0 with GTIA's trigger latch
  (GRACTL bit 2), as the light pulse is too short to poll [code].
- **CX-70 and CX-75 pens:** the switch is the same bit with the opposite sense, 0 when
  pressed. A white pixel at colour clock 80h gives PENH 96h to 9Ch, and the pulse
  lasts 32 to 35 colour clocks [doc].
- **Stack pen:** switch on PORTA bit 2, 1 when pressed.
- Held: Bug Hunt, Barnyard Blaster, Crime Buster, Crossbow, Alien Blast, Operation
  Blood, Sharp Shooter and others; AtariGraphics and Letter Tutor for the pens.
- Operation Blood and Special Forces need Atari's own OS ROM.
- **Atari 5200:** ANTIC has the registers, but no device or software was found.

### Commodore 64 and 128

- A falling edge on control port 1's fire line latches D013 (X / 2) and D014 (line)
  once a frame and sets D019 bit 3. Joystick 1's fire button does the same [doc].
- **Gun:** the trigger is POTY (D41A): FF at rest, low when pulled. X offsets differ
  from game to game: Army Days 14h, Gangster 16h [code].
- **Fault to fix first:** those games select both paddle ports at once, and
  `vic-ii-machine.ts` answers only when exactly one is selected. By reading the code,
  the trigger would never be seen.
- **Inkwell pen:** button is LEFT (DC01 bit 2 low). GEOS takes off 5Ch and 32h [code].
- **Not known:** the trigger lines of the Magnum and the Stack rifle, and which gun
  each game shipped with.
- Held: Army Days, Gangster, Goosebusters, Operation Wolf, Operation Thunderbolt,
  Space Gun, Mike Gunner, Target Plus and more; GEOS and Blazing Paddles for pens.
- The C128's VDC has its own pair, R16 and R17, with status bit 6. It needs a beam
  position for the 80-column screen.

### Amstrad CPC, Plus and GX4000 (6845 R16 and R17)

- **Magnum:** the trigger shares the strobe line with data bus D7. A game reads R17,
  writes 7F and then 80 to port FBFE, and reads it again: unchanged means pulled. The
  address is 3 characters late [code]. Held: Missile Ground Zero, Solar Invasion, and
  a file named Bulls Eye.
- **Trojan Light Phazer** (Plus AUX socket): the same strobe, trigger on row 9 bit 4
  [code]. Held: Skeet Shoot, The Enforcer.
- **dk'tronics pen:** 4 characters late, the space bar picks [code]. Held.
- **Fault to fix first:** the dk'tronics program uses ports 1C00 and 1F00. Our CRTC
  decode wants A13 high as well as A14 low, so it never reaches the chip. The program
  implies that the real chip looks at A14 alone.
- **Amstrad LP-1 / CAD-Master:** a plain sensor on joystick DOWN [web]. Not held.
- **Electric Studio pens:** signals not found, no software held.

### BBC Micro and Master 128 (6845 R16 and R17)

- The analogue socket's LPSTB goes to the 6845 and to System VIA CB2. The switch is
  joystick button 1 (PB4 low) [doc].
- Take off 0606h in modes 0 to 2, 0806h in mode 3, 0B04h in modes 4 and 5, 0C04h in
  mode 6 and 2808h in mode 7 [doc].
- Manuals disagree on whether the strobe is a high or a low pulse.
- Held: High Noon, Mad Bomb and Nebulons (Stack, which use the line only), several
  pen programs and a pen programming course.
- Leave out the Master Compact: its strobe goes to a link that is not fitted.

### MSX

- **Sanyo pen** (I/O ports B8 to BB): 9-bit Y, 10-bit X, a button and an interrupt.
  The MSX2 BIOS supports it already. One drawing ROM held [code].
- **V9938 pen pins:** latched into S#3 to S#6. No sign that the NMS 8245 connects
  them. The Einstein 256, which we do not have, does.

### Others

| Machine | Device | Notes |
|---|---|---|
| Amstrad PCW | Electric Studio pen | Ports A6 and A7 are documented [doc]. No software held |
| SAM Coupé | Pen input on the board, no product found | Latches LPEN and HPEN. `asic.ts` has the free-running counters, not the latch |
| VIC-20 | Several pens, Stack rifle | 9006 and 9007. Button bit not found, nothing held |
| PET 8032 | Strobe on an internal connector, no product found | Skip |

## Smaller devices

| Machine | Device | How it works | Held? |
|---|---|---|---|
| Spectrum | The Light Pen (Add-On), Tenkolek | As the dk'tronics EAR pen. The issue 3 version has the opposite sense and a longer delay | yes |
| Spectrum | Trojan pen, CAD-Master | EAR socket: any change of the bit counts | yes |
| Spectrum +2 | CAD-Master +2 | F7FE: bit 1 low = light, bit 0 low = switch | yes |
| Spectrum | Investronica, Spectrum Doodler | Own interfaces that latch X in hardware, both on BF and 7F but used differently | yes |
| Spectrum | Ventamatic, Apina pens | Same as the dk'tronics expansion port pen; should work now, not tried | yes |
| Dragon | Trojan pen, Datapen | Brightness as a voltage on the right joystick | yes |
| CoCo 3 | Diecom adaptor for a Sega gun | Clocked state machine; large job. Iron Forest, Medieval Madness | no |
| Plus/4, C16 | Trojan CAD-Master | The TED has no latch: software samples while sweeping a white bar | no |
| ZX81, TS2068 | Zebra pen | EAR socket, flashes rows and columns | no |
| TI-99/4A | Home-made photocell pens | Close a joystick contact in the light | yes |
| TRS-80 | Photopoint | Through the cassette lead | no |
| Apple II | Gibson, Magellan | Hardware cards; registers not found | no |
| Apple II | Nibble pen (type-in) | Pushbutton 0 high = light | no |

## None found

ColecoVision, SG-1000/SC-3000, Memotech MTX, Einstein TC-01, Videopac, MZ-80K,
Osborne 1, QL, Jupiter Ace, Apple 1, Apple III, Lynx, Enterprise, Oric, Electron, Atom,
Acorn System, and the Timex TC2048. That is a failed search, not proof. The Lynx board has
a pen input with no known pen. The NC100, NC150 and NC200 have an LCD with no beam to
see, so a pen could not work.

## Main sources

- Atari: [XG-1 article](https://atarimagazines.com/v7n8/xg1light.php),
  [pen article](https://atarimagazines.com/v3n1/lightpen.php), the
  [Altirra hardware manual](https://www.virtualdub.org/downloads/Altirra%20Hardware%20Reference%20Manual.pdf)
- C64: [VIC-II article](https://www.zimmers.net/cbmpics/cbm/c64/vic-ii.txt),
  [guns](https://c64-wiki.com/wiki/Light_gun), [pens](https://www.c64-wiki.com/wiki/Lightpen)
- CPC: [Magnum](https://www.cpcwiki.eu/index.php/Amstrad_Magnum_Phaser),
  [Trojan](https://cpcwiki.eu/index.php/Trojan_Light_Phazer),
  [Gunstick](https://www.cpcwiki.eu/index.php/Gunstick),
  [West Phaser](https://cpcwiki.eu/index.php/West_Phaser) (search extracts only)
- PCW: [hardware notes](https://www.seasip.info/Unix/Joyce/hardware.pdf), section 11.4
- BBC: Advanced User Guide 18.9, [RH pen manual](https://chrisacorns.computinghistory.org.uk/docs/RHE/RHE_LightPenUM.pdf)
- MSX: [light pen](https://www.msx.org/wiki/Light_pen),
  [Plus-X](https://www.msx.org/wiki/ASCII_Plus-X_Terminator_Laser),
  [Gunstick measurements](https://sourceforge.net/p/openmsx/feature-requests/115),
  [V9938 manual](https://vgamuseum.info/images/doc/yamaha/v9938.pdf)
- SAM: [technical manual](https://sam.speccy.cz/systech/sam-coupe_tech-man_v3-0.txt)
- CoCo: [Diecom gun](https://tlindner.macmess.org/diecom-light-gun/)
- Plus/4: [Trojan pen](https://plus4world.com/hardware/Trojan_Lightpen)
