// Standalone, DOS-free MGT diagnostic. The ROM loads track 4 sector 1
// into C and enters at $8009. Only the SAM boot marker is required.
function bootSector(disk: Uint8Array): Uint8Array {
  return disk.subarray(40960, 40960 + 512);
}

function rasterBoot(start: number[], handler: number[]): Uint8Array {
  const disk = new Uint8Array(819200);
  const boot = bootSector(disk);
  boot.set([0x42, 0x4f, 0x4f, 0xd4], 256); // BOOT

  boot.set([
    0xf3, 0x31, 0xf0, 0xbf,             // DI / LD SP,BFF0
    0xdb, 0xfb, 0xe6, 0x1f, 0xd3, 0xfb, // retain C, select CLUT quartet 0
    0xe6, 0x0e, 0xee, 8, 0x6f,          // choose a different even page pair
    0xf6, 0x20, 0xd3, 0xfa,             // map it at 0000 and 4000
    0x3e, 0x82, 0xd3, 0xfe,             // blank display, border pen 2
    0x7d, 0xf6, 0x40, 0xd3, 0xfc,       // Mode 3 with that pair
    0x21, 0, 0, 0x11, 1, 0, 0x01, 0xff, 0x5f,
    0x36, 0x11, 0xed, 0xb0,             // fill 24 KiB with 00 01 00 01
    0x01, 0xf8, 2, 0xaf, 0xed, 0x79,    // CLUT 2 black
    0x05, 0x3e, 8, 0xed, 0x79,          // CLUT 1 grey
    0x05, 0xaf, 0xed, 0x79,             // CLUT 0 black, BC now 00F8
    0x3e, 2, 0xd3, 0xfe,                // enable display
    0x3e, 255, 0xd3, 0xf9,              // inhibit LINE until next FRAME
    0x3e, 0x84, 0xed, 0x47,             // LD I,84
    0x21, 0x80, 0x80, 0x22, 0xff, 0x84, // vector 84FF points to 8080
    0xed, 0x5e,                         // IM 2
    ...start,
  ], 9);
  boot.set(handler, 128);
  return disk;
}

// The register OUTs alternate red/green on pen 0. Pen 1 stays grey,
// separating the coloured dots and exposing Mode 3's full resolution.
export function rasterDisk(): Uint8Array {
  return rasterBoot([
    0x11, 0x44, 0x22,                   // LD DE,2244
    0x21, 0, 0, 0xfb, 0x76, 0x18, 0xfd, // LD HL,0 / EI / HALT / JR HALT
  ], [
    0xdb, 0xf9, 0xe6, 8, 0x20, 11,      // skip FRAME handler on LINE
    0xaf, 0x6f, 0xd3, 0xf9,             // clear L and request row 0
    0x3e, 8, 0x3d, 0x20, 0xfd,          // wait past FRAME pulse
    0xfb, 0xc9,                         // EI / RET
    0x2c, 0x7d, 0xd3, 0xf9,             // request next row, 192 inhibits
    0xed, 0x61,                         // OUT (C),H resets pen 0
    0, 0, 0, 0, 0, 0, 0,                // seven NOPs to reach the picture
    0xed, 0x51, 0xed, 0x59,             // OUT (C),D / OUT (C),E
    0xed, 0x51, 0xed, 0x59,
    0xed, 0x51, 0xed, 0x59,
    0xed, 0x51, 0xed, 0x59,
    0xed, 0x61, 0xfb, 0xc9,             // black, EI / RET
  ]);
}

// Move the target by one 16-dot group every 32 rows. The two PUSHes
// briefly replace adjacent packed bytes, then restore the background.
export function fetchRaceDisk(): Uint8Array {
  return rasterBoot([
    0x01, 0xf8, 2, 0x3e, 0x44, 0xed, 0x79, // pen 2 green
    0x04, 0x3e, 0x7f, 0xed, 0x79,          // pen 3 white
    0xaf, 0xd3, 0xfe,                      // black border
    0x11, 0xaa, 0xff, 0x01, 0x11, 0x11,    // DE markers, BC background
    0xfb, 0x76, 0x18, 0xfd,                // EI / HALT / JR HALT
  ], [
    0xdb, 0xf9, 0xe6, 8, 0x20, 13,         // skip FRAME handler on LINE
    0x21, 10, 0, 0xaf, 0xd3, 0xf9,         // first PUSH at 8/9, request row 0
    0x3e, 8, 0x3d, 0x20, 0xfd, 0xfb, 0xc9, // wait past FRAME pulse, EI / RET
    0x3e, 1, 0xdb, 0xf8, 0x3c, 0xd3, 0xf9, // HPEN + 1 selects next LINE
    0xf9, 0, 0, 0, 0, 0, 0,                // LD SP,HL / six NOPs
    0xd5, 0xf9, 0xc5,                      // PUSH DE / LD SP,HL / PUSH BC
    0x01, 128, 0, 0x09, 0x01, 0x11, 0x11,  // advance HL one row, restore BC
    0xe6, 31, 0x20, 4, 0x2c, 0x2c, 0x2c, 0x2c, // advance L at band edges
    0x31, 0xee, 0xbf, 0xfb, 0xc9,          // restore interrupt stack, EI / RET
  ]);
}

// Compare six different register writes with the same LINE handler.
// Each table entry is a port (BC), restore value (E) and probe value (D).
export function registerDisk(): Uint8Array {
  const disk = rasterBoot([0xc3, 0x20, 0x81], [ // JP 8120
    0xdb, 0xf9, 0xe6, 8, 0x20, 10,         // skip FRAME handler on LINE
    0xaf, 0xd3, 0xf9,                      // request row 0
    0x3e, 8, 0x3d, 0x20, 0xfd, 0xfb, 0xc9, // wait past FRAME pulse, EI / RET
    0x3e, 1, 0xdb, 0xf8, 0x3c, 0xd3, 0xf9, // HPEN + 1 selects next LINE
    0x3d, 0xe6, 0xe0, 0x0f, 0x0f, 0x0f,    // 4 * (row >> 5)
    0xf6, 0xc0, 0x6f, 0x26, 0x81,          // HL = 81C0 + offset
    0xf9, 0xc1, 0xd1, 0x31, 0xee, 0xbf,    // POP BC,DE from table, restore SP
    0xed, 0x51, 0, 0, 0, 0, 0,             // OUT (C),D / five NOPs
    0xed, 0x59, 0xfb, 0xc9,                // OUT (C),E / EI / RET
  ]);
  const boot = bootSector(disk);
  // Patch the table from the boot-time mapping. Toggling bit 2 of
  // the screen pair leaves bit 3 opposite to the boot code page.
  boot.set([
    0x3e, 0x82, 0xd3, 0xfe,                // disable while filling second pair
    0xdb, 0xfc, 0xe6, 0x5e,                // original even Mode 3 VMPR
    0x32, 0xca, 0x81, 0x32, 0xce, 0x81,    // save page and mode restore values
    0x32, 0xd6, 0x81, 0x3c, 0x32, 0xd7, 0x81, // odd alias control
    0x3d, 0xee, 0x20, 0x32, 0xcf, 0x81,    // same pair, Mode 4
    0xee, 0x24, 0x32, 0xcb, 0x81,          // different pair, Mode 3
    0xe6, 0x1e, 0xf6, 0x20, 0xd3, 0xfa,    // map second pair at 0000
    0x21, 0, 0, 0x11, 1, 0, 0x01, 0xff, 0x5f,
    0x36, 0x55, 0xed, 0xb0,                // fill with index 1
    0xdb, 0xfb, 0x32, 0xc6, 0x81,          // retain code page during HMPR tests
    0xf6, 0x20, 0x32, 0xc7, 0x81,          // select quartet 4
    0x01, 0xf8, 0, 0x3e, 0x22, 0xed, 0x79, // pen 0 red
    0x04, 0x3e, 0x44, 0xed, 0x79,          // pen 1 green
    0x06, 4, 0xed, 0x79, 0x04, 0xed, 0x79, // pens 4 and 5 green
    0x3e, 2, 0xd3, 0xfe,                   // enable display
    0xfb, 0x76, 0x18, 0xfd,                // EI / HALT / JR HALT
  ], 0x120);
  boot.set([
    0xf8, 0, 0x22, 0x44, // CLUT 0
    0xfb, 0, 0, 0,       // HMPR quartet
    0xfc, 0, 0, 0,       // VMPR page
    0xfc, 0, 0, 0,       // VMPR mode
    0xfe, 0, 2, 0x82,    // SOFF
    0xfc, 0, 0, 0,       // VMPR bit 0
  ], 0x1c0);
  return disk;
}

// Sample STATUS on either side of the provisional LINE trailing edge.
// The later sample drives red and the earlier one drives green.
export function linePulseDisk(): Uint8Array {
  return rasterBoot([
    0x0c, 0x21, 0, 0,                   // BC = 00F9, HL = 0
    0xfb, 0x76, 0x18, 0xfd,             // EI / HALT / JR HALT
  ], [
    0xdb, 0xf9, 0xe6, 8, 0x20, 11,      // skip FRAME handler on LINE
    0xaf, 0x6f, 0xd3, 0xf9,             // clear L and request row 0
    0x3e, 8, 0x3d, 0x20, 0xfd,          // wait past FRAME pulse
    0xfb, 0xc9,                         // EI / RET
    0x2c, 0x7d, 0xd3, 0xf9,             // request next row during this pulse
    0x3d, 0xcb, 0x77, 0x28, 3, 0, 0, 0, // test current row bit 6, JR Z over three NOPs
    0xed, 0x50, 0xed, 0x78, 0x0d,       // IN D,(C) / IN A,(C) / DEC C
    0x0f, 0x9f, 0xe6, 0x22, 0xed, 0x79, // red if LINE released
    0x7a, 0x0f, 0x9f, 0x2f, 0xe6, 0x44, // green if LINE was still asserted
    0xed, 0x79, 0xed, 0x61,             // output sample, restore black
    0x0c, 0xfb, 0xc9,                   // INC C / EI / RET
  ]);
}

// The odd row shows LPEN bit 0 and the raw ATTR colour. The following
// row checks HPEN on either side of the counter wrap.
export function beamDisk(): Uint8Array {
  return rasterBoot([
    0x21, 0x11, 0x44, 0x22, 0, 0,       // first two bytes: 11 44
    0x21, 0x22, 0x88, 0x22, 2, 0,       // next two: 22 88
    0x21, 0, 0, 0x11, 4, 0, 0x01, 0xfc, 0x5f,
    0xed, 0xb0,                         // repeat group across both pages
    0x01, 0xf8, 0, 0x26, 0,             // BC = CLUT 0, H = black
    0xfb, 0x76, 0x18, 0xfd,             // EI / HALT / JR HALT
  ], [
    0xdb, 0xf9, 0xe6, 8, 0x20, 12,      // skip FRAME handler on LINE
    0x2e, 1, 0x7d, 0xd3, 0xf9,          // L = 1, request first odd row
    0x3e, 8, 0x3d, 0x20, 0xfd,          // wait past FRAME pulse
    0xfb, 0xc9,                         // EI / RET
    0x7d, 0x3c, 0x3c, 0xd3, 0xf9,       // request L + 2
    ...Array(8).fill(0),                // LPEN at T135, picture dot 6
    0xed, 0x78, 0x0f, 0x9f, 0xe6, 0x44, // LPEN bit 0 selects green
    0xed, 0x79, ...Array(5).fill(0),    // output, wait for ATTR
    0xdb, 0xff, 0xed, 0x79,             // read ATTR, output
    0xed, 0x61, 0x04,                   // black, BC = HPEN
    ...Array(6).fill(0),                // reach T383, just before wrap
    0xed, 0x50, 0xed, 0x58, 0x05,       // IN D,(C) / IN E,(C) / DEC B
    ...Array(25).fill(0),               // align the two rows' colour strobes
    0x7a, 0xad, 0xd6, 1, 0x9f, 0xe6, 0x44, // green if D = L
    0xed, 0x79, 0x2c,                   // output, advance to even row
    0x7b, 0xad, 0xd6, 1, 0x9f, 0xe6, 0x22, // red if E = L
    0xed, 0x79, 0xed, 0x61,             // output, restore black
    0x2c, 0xfb, 0xc9,                   // advance to odd row, EI / RET
  ]);
}

// Accept the same LINE pulse twice. The second IM 2 vector goes to a
// short colour handler whose entry straddles the first display fetch.
export function interruptDisk(): Uint8Array {
  const disk = rasterBoot([
    0x21, 0x20, 0x81, 0x22, 0xff, 0x85, // second vector 85FF points to 8120
    0x11, 0x44, 0x22, 0x21, 0, 0,       // D red, E green, H black, L row
    0xfb, 0x76, 0x18, 0xfd,             // EI / HALT / JR HALT
  ], [
    0xdb, 0xf9, 0xe6, 8, 0x20, 11,      // skip FRAME handler on LINE
    0xaf, 0x6f, 0xd3, 0xf9,             // clear L and request row 0
    0x3e, 8, 0x3d, 0x20, 0xfd,          // wait past FRAME pulse
    0xfb, 0xc9,                         // EI / RET
    0x3e, 0x85, 0xed, 0x47,             // LD A,85 / LD I,A
    0xcb, 0x75, 0x28, 2, 0, 0,          // BIT 6,L / JR Z over two NOPs
    0xfb, 0, 0xf3,                      // EI / NOP / DI
    0x3e, 0x84, 0xed, 0x47,             // restore the main vector
    0x2c, 0x7d, 0xd3, 0xf9,             // request next row
    0xfb, 0xc9,                         // EI / RET
  ]);
  bootSector(disk).set([
    0xed, 0x51, 0xed, 0x59, 0xed, 0x61, // red, green, black
    0xc9,                               // RET to DI
  ], 0x120);
  return disk;
}

// Read the third byte of a group via ATTR and feed it back to the screen
// with INI. Move the destination one group later every 32 lines, then
// restore the background before the handler returns.
export function attrDisk(): Uint8Array {
  return rasterBoot([
    0x01, 0xf8, 2, 0x3e, 0x44, 0xed, 0x79, // pen 2 green
    0x04, 0x3e, 0x22, 0xed, 0x79,          // pen 3 red
    0xaf, 0xd3, 0xfe,                      // black border
    0x21, 6, 0, 0x11, 128, 0, 0x06, 192,   // HL = source, DE = stride
    0x3e, 0xaa, 0x77, 0x19, 0xee, 0x55,    // alternate AA and FF each row
    0x10, 0xfa, 0x16, 0x11,                // DJNZ / D = background
    0xfb, 0x76, 0x18, 0xfd,                // EI / HALT / JR HALT
  ], [
    0xdb, 0xf9, 0xe6, 8, 0x20, 13,         // skip FRAME handler on LINE
    0x21, 10, 0, 0xaf, 0xd3, 0xf9,         // reset destination, request row 0
    0x3e, 8, 0x3d, 0x20, 0xfd, 0xfb, 0xc9, // wait past FRAME pulse, EI / RET
    0x3e, 1, 0xdb, 0xf8, 0x3c, 0xd3, 0xf9, // HPEN + 1 selects next LINE
    0x01, 0xff, 1, 0, 0, 0, 0,             // BC = 01FF, four NOPs
    0xed, 0xa2, 0x2b, 0x72,                // INI / DEC HL / LD (HL),D
    0x01, 128, 0, 0x09,                    // advance HL one row
    0xe6, 31, 0x20, 4, 0x2c, 0x2c, 0x2c, 0x2c, // next group every 32 rows
    0xfb, 0xc9,                            // EI / RET
  ]);
}

// Sweep VMPR over all 32 group starts in each band. The even row
// changes mode, the following odd row keeps the destination mode.
export function modeSweepDisk(extraNop = false): Uint8Array {
  const entry = extraNop ? 0xbf : 0xc0; // last switch at T384 or T376
  const disk = rasterBoot([0xc3, 0x20, 0x81], [ // JP 8120
    0xdb, 0xf9, 0xe6, 8, 0x20, 20,         // skip FRAME handler on LINE
    0x01, 0xfc, 0, 0x21, entry, 0x81,      // B = row, C = VMPR, HL = delay entry
    0xed, 0x5b, 0xf0, 0x81,                // E = Mode 3, D = Mode 4
    0xaf, 0xd3, 0xf9,                      // request row 0
    0x3e, 8, 0x3d, 0x20, 0xfd, 0xfb, 0xc9, // wait past FRAME pulse, EI / RET
    0x04, 0x04, 0x78, 0xd3, 0xf9,          // schedule next even row
    0xed, 0x59, 0, 0, 0xe9,                // OUT (C),E / two NOPs / JP (HL)
  ]);
  const boot = bootSector(disk);
  const fill = (hi: number, size: number, value: number) => [
    0x21, 0, hi, 0x11, 1, hi,              // HL = start, DE = start + 1
    0x01, 0xff, (size >> 8) - 1,           // BC = size - 1
    0x36, value, 0xed, 0xb0,               // LD (HL),value / LDIR
  ];
  boot.set([
    0x3e, 0x80, 0xd3, 0xfe,                // SOFF, border pen 0
    ...fill(0, 0x4000, 0x1b),              // Mode 3 pairs 0,1,2,3 or Mode 4 nibbles 1,B
    ...fill(0x40, 0x2000, 0xe4),           // reversed pairs on second page
    0xdb, 0xfc, 0xe6, 0x5e,                // original even Mode 3 VMPR
    0x32, 0xf0, 0x81, 0x32, 0xf3, 0x81,    // overlapping pairs 3→4, 4→2, 2→3
    0xee, 0x20, 0x32, 0xf1, 0x81,          // Mode 4 on same pair
    0xee, 0x44, 0x32, 0xf2, 0x81,          // Mode 2 on a separate page
    0xd3, 0xfa,                            // map Mode 2 page into A
    ...fill(0, 0x1800, 0xaa),              // alternate ink and paper
    ...fill(0x20, 0x1800, 0x2c),           // ink 4, paper 5
    0x01, 0xf8, 1,                         // CLUT 1–5, then 11
    ...[0x22, 0x44, 0x7f, 0x66, 0x55].flatMap(c => [0x3e, c, 0xed, 0x79, 0x04]),
    0x06, 11, 0x3e, 0x11, 0xed, 0x79,
    0xaf, 0xd3, 0xfe,                      // enable display
    0xfb, 0x76, 0x18, 0xfd,                // EI / HALT / JR HALT
  ], 0x120);
  // The zero bytes at 81A0–81BF are NOPs. Enter one byte earlier on
  // each successive pair of rows to add one group before the switch.
  boot.set([
    0xed, 0x51, 0x2d,                      // OUT (C),D / DEC L
    0x78, 0xe6, 63, 0x20, 16,              // change pair at rows 64 and 128
    0x2e, entry, 0xcb, 0x78, 0x20, 6,      // reset delay / BIT 7,B
    0xed, 0x5b, 0xf1, 0x81, 0xfb, 0xc9,    // 4→2 / EI / RET
    0xed, 0x5b, 0xf2, 0x81, 0xfb, 0xc9,    // 2→3 / EI / RET
  ], 0x1c0);
  return disk;
}
