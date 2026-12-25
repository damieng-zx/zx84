/** Upscaler (scaling mode) numbers shared by the renderer, the Display pane and
 *  the shell. 0 is nearest/bilinear, 4 and 5 are xBR. */

/** Mullard SAA5050 character rounding as a general upscaler: each source line
 *  becomes two, and where two lit pixels meet diagonally the half-dot between
 *  them is filled. See `shaders/saa5050.ts`. */
export const SCALING_MODE_SAA5050 = 6;
