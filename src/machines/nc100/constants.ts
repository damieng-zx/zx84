/**
 * Amstrad NC100 Notepad hardware constants. What the NC200 has different is in
 * board.ts.
 *
 * A 1992 portable: a Z80 at 4.606MHz, 64K of battery-backed RAM and 256K of ROM
 * paged through four 16K windows by a custom gate array, a 480x64 monochrome
 * LCD read straight out of RAM, a PCMCIA memory-card slot, a µPD71051 serial
 * port, a Centronics port, a TC8521 clock and a two-channel beeper.
 *
 * The port map and the paging model are from Amstrad's "I/O Specification for
 * Amstrad NC100" as reproduced on the retroisle NC technical pages, checked
 * against what the A2 (UK) firmware does with each port.
 */

/** Z80 clock. */
export const NC100_CPU_CLOCK = 4_606_000;

/** Presentation rate. The LCD has no frame of its own — it scans RAM
 *  continuously — so this only paces the host. */
export const NC100_FRAME_HZ = 50;

/** T-states in one presentation frame. */
export const NC100_TSTATES_PER_FRAME = NC100_CPU_CLOCK / NC100_FRAME_HZ;

/** The gate array scans the keyboard, and raises the key-scan interrupt, every 10ms. */
export const NC100_KEYSCAN_HZ = 100;
export const NC100_TSTATES_PER_KEYSCAN = NC100_CPU_CLOCK / NC100_KEYSCAN_HZ;

// ── Memory ────────────────────────────────────────────────────────────────

/** Paging granularity: the Z80's 64K is four of these. */
export const NC100_PAGE_SIZE = 0x4000;
export const NC100_SLOTS = 4;

export const NC100_ROM_SIZE = 0x40000;      // 256K = 16 pages
export const NC100_RAM_SIZE = 0x10000;      // 64K = 4 pages
export const NC200_ROM_SIZE = 0x80000;      // 512K = 32 pages, in the NC150 too
export const NC200_RAM_SIZE = 0x20000;      // 128K = 8 pages, in the NC150 too
/** A card is at most 1MB: the paging port has six page bits above A14. */
export const NC100_CARD_MAX = 0x100000;

/** Bits 7-6 of a paging port say what the window shows. */
export const SRC_ROM = 0;
export const SRC_RAM = 1;
export const SRC_CARD = 2;

// ── Display ───────────────────────────────────────────────────────────────

export const NC100_LCD_WIDTH = 480;
export const NC100_LCD_HEIGHT = 64;
export const NC200_LCD_HEIGHT = 128;
/** Bytes per raster line in RAM: 60 carry the 480 dots, 4 are unused. */
export const NC100_LCD_STRIDE = 64;

/** ABGR. Off and on LCD pixels. */
export const NC100_LCD_OFF = 0xFFA8BCB0;
export const NC100_LCD_ON = 0xFF1C2018;
/** The NC200's LCD is the blue sort, here with its backlight off and on. */
export const NC200_LCD_OFF = 0xFFA0A893;
export const NC200_LCD_ON = 0xFF663C28;
export const NC200_LIT_OFF = 0xFFD2D6A4;
export const NC200_LIT_ON = 0xFF863F1E;

/** The same on a flat panel, which has a colour of its own to give the picture:
 *  the NC100's would be a tint over it, and on a panel with few shades, dither. */
export const NC100_FLAT_OFF = 0xFFFFFFFF;
export const NC100_FLAT_ON = 0xFF000000;

// ── I/O ports ─────────────────────────────────────────────────────────────
//
// The gate array decodes A7-A4, so each of these answers across its whole
// sixteen-port block; the paging and beeper blocks use A1-A0 to pick a
// register within it, the keyboard and clock use A3-A0.

export const PORT_DISPLAY = 0x00;       // write: display start (A15-A12 in bits 7-4)
export const PORT_PAGE = 0x10;          // 10-13: read/write, one per 16K window
export const PORT_CARD_WAIT = 0x20;     // write: card wait states; on the NC200 the floppy's lines too
export const PORT_CONTROL = 0x30;       // write: baud, UART clock, line driver, strobe, card register
export const PORT_PARALLEL = 0x40;      // write: Centronics data
export const PORT_BEEPER = 0x50;        // 50-53: write, two channels, low then high
export const PORT_IRQ_MASK = 0x60;      // write
export const PORT_POWER = 0x70;         // write: bit 0 low powers off
export const PORT_PRINTER_BUSY = 0x80;  // read, NC200: bit 0 is the printer's BUSY
export const PORT_IRQ_STATUS = 0x90;    // read/write
export const PORT_CARD_STATUS = 0xA0;   // read: card, battery and printer status
export const PORT_KEYBOARD = 0xB0;      // B0-B9: read, ten key bytes
export const PORT_UART = 0xC0;          // C0 data, C1 control/status
export const PORT_RTC = 0xD0;           // D0-DF: TC8521 registers; on the NC200 D0 is the MC146818's
                                        // address latch and D1 its data
export const PORT_FDC = 0xE0;           // NC200: E0 the µPD765A's status, E1 its data

/** Interrupt sources, as bits of the NC100's mask and status registers. */
export const IRQ_UART_RX = 0x01;
export const IRQ_UART_TX = 0x02;
export const IRQ_PARALLEL_ACK = 0x04;
export const IRQ_KEYSCAN = 0x08;

/** The NC200's. Bit 6 is a floppy fault, which nothing here raises; 1 and 7 are unused. */
export const NC200_IRQ_PARALLEL_ACK = 0x01;
export const NC200_IRQ_UART_RX = 0x04;
export const NC200_IRQ_KEYSCAN = 0x08;
export const NC200_IRQ_POWER = 0x10;
export const NC200_IRQ_FDC = 0x20;

/** Port 0x30 bits. */
export const CTRL_BAUD_MASK = 0x07;
export const CTRL_UART_CLOCK_OFF = 0x08;
export const CTRL_LINE_DRIVER_OFF = 0x10;
/** NC200: the drive motor, on while this is 0. */
export const CTRL_MOTOR_OFF = 0x20;
export const CTRL_PARALLEL_STROBE = 0x40;
export const CTRL_CARD_COMMON = 0x80;

/** The NC200's port 0x20: the floppy controller's Terminal Count, and the drive
 *  at rest while bit 2 is 1. */
export const DISK_TERMINAL_COUNT = 0x01;
export const DISK_IDLE = 0x04;

/** Port 0x70 bits. */
export const POWER_ON = 0x01;
/** NC200: the backlight, off while this is 1. */
export const POWER_BACKLIGHT_OFF = 0x04;

/** T-states between the NC200's floppy controller raising INT and the interrupt
 *  that reports it. Commands finish at once here, so without it one would arrive
 *  while the driver is still on its way to waiting for it. MAME found its own
 *  controller needed the same 100µs. */
export const NC200_FDC_IRQ_DELAY = Math.round(NC100_CPU_CLOCK * 100e-6);

/** UART baud rates selected by port 0x30 bits 2-0. */
export const NC100_BAUD_RATES = [150, 300, 600, 1200, 2400, 4800, 9600, 19200] as const;

/** The beeper's tone clock: a channel with period P toggles every
 *  P x 1.6276µs, giving 1,000,000 / (P x 2 x 1.6276) Hz. */
export const NC100_BEEPER_UNIT_SECONDS = 1.6276e-6;

/** The memory-card slot, among the drives. */
export const CARD_DRIVE = 'card';
/** A card's raw contents. The first is what one is saved as. */
export const CARD_EXTENSIONS = ['.card', '.crd'] as const;
