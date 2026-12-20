// Standalone, DOS-free MGT diagnostic. The ROM loads track 4 sector 1
// into C and enters at $8009. Only the SAM boot marker is required.
function rasterBoot(start: number[], handler: number[]): Uint8Array {
  const disk = new Uint8Array(819200);
  const boot = disk.subarray(40960, 40960 + 512);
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
