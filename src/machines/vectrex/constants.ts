/** GCE Vectrex hardware constants. See docs/plans/vectrex.md §1. */

/** MC68A09 E clock: the 6 MHz crystal divided by four. */
export const VECTREX_CPU_CLOCK = 1_500_000;

/**
 * The Vectrex has no video timing of its own: the executive paces its frame
 * with VIA timer 2 (Wait_Recal loads 30000 cycles), so a "frame" here is that
 * 50 Hz slice of CPU time.
 */
export const VECTREX_FRAME_HZ = 50;
export const VECTREX_TSTATES_PER_FRAME = VECTREX_CPU_CLOCK / VECTREX_FRAME_HZ;

/**
 * The CPU raster the vector picture is splatted into (plan §4.2): portrait,
 * about 0.80 wide to tall like the tube.
 */
export const VECTREX_SCREEN_WIDTH = 640;
export const VECTREX_SCREEN_HEIGHT = 800;

/** The 8K system ROM: Mine Storm at $E000-$EFFF, the executive at $F000-$FFFF. */
export const VECTREX_ROM_BASE = 0xE000;
export const VECTREX_ROM_SIZE = 0x2000;

/** 1K of RAM at $C800, seen twice through $C800-$CFFF (and again at $D800). */
export const VECTREX_RAM_SIZE = 0x400;

/** The cartridge window, $0000-$7FFF (a 48K cart also decodes $8000-$BFFF). */
export const VECTREX_CART_WINDOW = 0x8000;

/** Executive entry points used by tests and the debugger. */
export const VECTREX_BIOS_WAIT_RECAL = 0xF192;
export const VECTREX_MINE_STORM = 0xE000;
