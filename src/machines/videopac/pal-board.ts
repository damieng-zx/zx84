/**
 * What the G7000's board does around its 8245 at the bottom of the picture
 * (Philips service manual: schematic, and waveforms 13 to 20).
 *
 * The 8245 counts 263 lines, as the NTSC chip does. When its vertical blanking
 * ends, flip-flop IC659a puts it in slave mode and the board counts 50 more
 * horizontal syncs (IC664 to IC666) before letting it carry on, which makes 313.
 * In slave mode the chip's VBL pin is an input, and the board drives it with
 * inverted horizontal sync.
 *
 *  - INT is held low by a second flip-flop (IC659b), clocked by each rise of VBL
 *    with the master/slave line as its data. The start of the blanking sets it.
 *    The first rise in slave mode clears it, about 1.35 ms later, if the program
 *    has not. The 8245's own request is ANDed with it (IC668b).
 *  - A read of $A1 clears it through a decoder of the board's own (IC675,
 *    IC676), which looks at the address and the read strobe that P16 gates, but
 *    not at which chip P13 and P14 select.
 *  - T1 is HBL OR VBL (IC668c). Inverted horizontal sync is low only inside HBL,
 *    so T1 stays high through all 50 lines and the 8048's counter does not count
 *    them.
 */
export class PalBoard {
  /** IC659b: true holds the CPU's INT low. */
  interrupt = false;

  reset(): void { this.interrupt = false; }

  /** VBL rises, with the 8245 in slave mode or not. */
  vblRise(slave: boolean): void { this.interrupt = !slave; }

  /** The strobe from the $A1 decoder. */
  statusRead(): void { this.interrupt = false; }
}
