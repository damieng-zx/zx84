/**
 * PcwDaisywheel — what the 9512's printer controller says back.
 *
 * The printer itself is not emulated: what is sent to it is logged (printer.ts)
 * and its paper never moves. But the controller is asked questions and answers
 * them, and the 9512's own CP/M waits for ever for an answer that does not come:
 * the first thing it sends is "initialise", which is answered with 0 for OK.
 *
 * From John Elliott's PCW hardware guide, §6.2 and §6.3. A command is two bytes,
 * the first to &01FC and the second to &00FC. A command that answers sets bit 0
 * of &FD until its byte is read from &00FC. &01FC reads the printer's condition.
 */

import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** &FD with no answer waiting: b7 will take a command, b5 idle, b4 "always seems
 *  to be 1". */
export const DAISYWHEEL_STATUS = 0xB0;
/**
 * &FD b6. The guide has it "usually 0" and unexplained: the 9512's CP/M looks at
 * the ribbon and paper again whenever it is set, for as long as it is.
 *
 * On a dot matrix controller b6 means "finished", and the 8256's CP/M waits for
 * it. zx84 starts that on a 9512 too, so the bit is set until the controller is
 * initialised, which only software written for it does.
 */
export const DAISYWHEEL_ATTENTION = 0x40;
/** &FD b0: a byte is waiting at &00FC. */
export const DAISYWHEEL_REPLY_READY = 0x01;

/** &01FC: ribbon in (b5), paper in (b4), cover down (b3), bail bar in (b2). None
 *  of the faults: failed (b7), missing (b6), controller failed (b1). */
export const DAISYWHEEL_CONDITION = 0x3C;

/** The PAR port's Centronics lines with a printer there and ready: ACK (b7) and
 *  ERROR (b5), both active low, SELECT (b4), not BUSY (b6), paper in (b3), and
 *  b0, which the guide has as always 1. */
export const DAISYWHEEL_PAR_READY = 0xB1;

const INITIALISE = 0x12;

/** The answer to a command by its first byte, or null for one with none. */
function answerTo(command: number): number | null {
  switch (command) {
    case INITIALISE: return 0;                 // 0 is OK
    case 0x02: return DAISYWHEEL_PAR_READY;    // the PAR port's lines
    case 0x06:                                 // "re-check paper sensor?"
    case 0x0A:                                 // the guide knows no more of
    case 0x0B: return 0;                       //   these than that they answer
    default: return null;
  }
}

export class PcwDaisywheel {
  private command = 0;
  private initialised = false;
  /** The answer waiting to be read. */
  reply: number | null = null;

  reset(): void {
    this.command = 0;
    this.initialised = false;
    this.reply = null;
  }

  /** OUT to &01FC (`high`) or &00FC. The second byte completes the command. */
  write(high: boolean, value: number): void {
    if (high) { this.command = value; return; }
    if (this.command === INITIALISE) this.initialised = true;
    const answer = answerTo(this.command);
    if (answer !== null) this.reply = answer;
  }

  /** IN from &FD. */
  get status(): number {
    return DAISYWHEEL_STATUS | (this.initialised ? 0 : DAISYWHEEL_ATTENTION)
      | (this.reply !== null ? DAISYWHEEL_REPLY_READY : 0);
  }

  /** IN from &01FC (`high`) or &00FC, which reads `idle` with no answer due. */
  read(high: boolean, idle: number): number {
    if (high) return DAISYWHEEL_CONDITION;
    const value = this.reply ?? idle;
    this.reply = null;
    return value;
  }

  saveState(w: StateWriter): void {
    w.u8(this.command); w.bool(this.initialised); w.bool(this.reply !== null); w.u8(this.reply ?? 0);
  }

  loadState(r: StateReader): void {
    this.command = r.u8();
    this.initialised = r.bool();
    const waiting = r.bool(), value = r.u8();
    this.reply = waiting ? value : null;
  }
}
