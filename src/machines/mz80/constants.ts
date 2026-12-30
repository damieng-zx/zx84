/**
 * Sharp MZ-80K hardware constants, from the MZ-80K service manual and the
 * SP-1002 monitor ROM.
 *
 * One 8 MHz crystal runs the machine. The Z80 gets a quarter of it. The
 * picture is 40 characters of 8 dots, 320 across, and the manual gives lines
 * of 63 µs and frames of 17 ms. Counter 1 of the 8253 is fed 31.25 kHz from the
 * same divider chain: 8 MHz ÷ 256, which is twice a line of 512 dots (64 µs).
 * 260 of those lines, the nearest to the 60 Hz the manual quotes, are 16.64 ms.
 */

export const MZ80_CRYSTAL = 8_000_000;
/** Z80 clock (Hz): 8 MHz ÷ 4. */
export const MZ80_CPU_CLOCK = MZ80_CRYSTAL / 4;

/** Dot clocks a line, and the T-states they take. */
export const MZ80_DOTS_PER_LINE = 512;
export const MZ80_T_PER_LINE = MZ80_DOTS_PER_LINE / 4;
export const MZ80_LINES_PER_FRAME = 260;
export const MZ80_T_PER_FRAME = MZ80_T_PER_LINE * MZ80_LINES_PER_FRAME;

/** Text: 40 × 25 characters of 8 × 8 dots. */
export const MZ80_COLS = 40;
export const MZ80_ROWS = 25;
export const MZ80_CELL = 8;
export const MZ80_ACTIVE_WIDTH = MZ80_COLS * MZ80_CELL;
export const MZ80_ACTIVE_HEIGHT = MZ80_ROWS * MZ80_CELL;

/** Border padding around the active area. */
export const MZ80_BORDER_LEFT = 32;
export const MZ80_BORDER_TOP = 24;
export const MZ80_SCREEN_WIDTH = MZ80_ACTIVE_WIDTH + MZ80_BORDER_LEFT * 2;
export const MZ80_SCREEN_HEIGHT = MZ80_ACTIVE_HEIGHT + MZ80_BORDER_TOP * 2;

/** The 320 × 200 picture shown at 4:3, so a dot is narrower than it is tall. */
export const MZ80_PIXEL_ASPECT_X = (MZ80_ACTIVE_HEIGHT * 4 / 3) / MZ80_ACTIVE_WIDTH;

/** T-states between clocks of 8253 counter 1: 31.25 kHz. */
export const MZ80_T_PER_CLK1 = MZ80_CPU_CLOCK / 31_250;

/** Half a period of the tempo oscillator, in T-states. An RC circuit of about
 *  34 Hz: the monitor times a crotchet at tempo 4 as 32 of its periods. */
export const MZ80_TEMPO_HALF_T = MZ80_CPU_CLOCK / 34 / 2;

/** How long the cursor timer spends in each state, in T-states: about 0.55 s,
 *  another RC timing the manual does not give a figure for. */
export const MZ80_CURSOR_HALF_T = MZ80_CPU_CLOCK * 0.55;

/** Memory map. */
export const MZ80_ROM_SIZE = 0x1000;
export const MZ80_CHARGEN_SIZE = 0x800;
export const MZ80_RAM_BASE = 0x1000;
export const MZ80_RAM_SIZE = 0xC000;
export const MZ80_VRAM_BASE = 0xD000;
export const MZ80_IO_BASE = 0xE000;
export const MZ80_IO_END = 0xE00C;
