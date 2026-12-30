/**
 * Doing at the keyboard what a user would to run the tape in the deck.
 *
 *   machine code     LOAD at the monitor's prompt, which runs what it loads
 *   a BASIC program  LOAD and RUN at BASIC's; at the monitor's, BASIC first
 *
 * The MZ-80K has no BASIC in ROM. zx84 is given one (SP-5025) as the file its
 * tape holds, and starting it does what the monitor's LOAD leaves behind: the
 * header at 10F0, the program at its address, and a jump to its start.
 *
 * It waits for the prompt it needs and never makes one: the machine is not
 * reset, and a program in BASIC is not written over. So a tape that goes in
 * while something is running starts at the next reset.
 *
 * A prompt is recognised by who is waiting for a line. The monitor's line
 * editor (07E6) saves its registers and calls 09B3 for a key, so the stack
 * holds 07F1, four register pairs, and then the address in the caller: 0090
 * for the monitor's prompt, 3E94 for SP-5025's READY and something else for a
 * program's INPUT.
 */

import { MZF_BASIC, type MzfFile } from '@/media/tape/sharp-mzf.ts';
import type { Mz80Machine } from './mz80-machine.ts';

/** Where the line editor's call for a key returns to. */
const EDITOR_KEY_RETURN = 0x07F1;
/** From there on the stack to the editor's own return: DE, HL, BC and AF. */
const EDITOR_FRAME = 10;
/** How far up the stack to look: the key routines nest a few calls deep. */
const STACK_WORDS = 24;

const MONITOR_PROMPT = 0x0090;
const BASIC_READY = 0x3E94;
/** Where SP-5025 keeps the program: a link to the second line, 0 with none. */
const BASIC_TEXT = 0x4806;

/** Where the monitor puts a tape's header, below its stack. */
const HEADER_BUFFER = 0x10F0;

/** Frames a key is down, and up, and the wait at a new prompt before the first
 *  key, which is lost if it comes at once, and after ENTER before the next
 *  prompt counts, while a loader gets going. */
const KEY_FRAMES = 4;
const SETTLE_FRAMES = 25;

/** Frames with the tape stopped, or run out, and no prompt before a program is taken to
 *  have run itself as it loaded, and RUN is not typed. That is once its data
 *  is in, the tape's second stop. Before then the stop may be a long one: a
 *  name with no end has BASIC print the rest of the header, a character to a
 *  frame, and BASIC itself takes about 120 frames to start. */
const SELF_RUN_FRAMES = 150;
const GIVE_UP_FRAMES = 600;
/** The times the motor stops for one file: after the header, and the data. */
const STOPS_PER_FILE = 2;

type Prompt = 'monitor' | 'basic';
interface Step { readonly at: Prompt; readonly type: string }

export type Mz80StartKind = 'code' | 'basic' | null;

/** How a file is started: a type the BASICs own, or anything else that has
 *  a start address the monitor would jump to. */
export function mz80StartKind(file: MzfFile): Mz80StartKind {
  if (file.type === MZF_BASIC) return 'basic';
  return (file.type < 2 || file.type > 5) && file.start >= 0x1200 ? 'code' : null;
}

export class Mz80Autostart {
  /** The BASIC to start, once the host has fetched it. */
  basic: MzfFile | null = null;
  /** "Start in BASIC": go there from the first prompt after a reset. */
  startInBasic = false;

  private steps: Step[] = [];
  /** The first step has been taken, so a key from the user calls it off. */
  private begun = false;
  private basicWanted = false;
  private text = '';
  private at = 0;
  private wait = 0;
  private idle = 0;
  private stops = 0;
  private motorWas = false;
  private held = '';

  constructor(private readonly m: Mz80Machine) {}

  /** Which prompt the machine is at, if either. */
  get prompt(): Prompt | null {
    const { memory, cpu } = this.m;
    const word = (a: number): number => memory.peekByte(a & 0xFFFF) | (memory.peekByte((a + 1) & 0xFFFF) << 8);
    for (let i = 0; i < STACK_WORDS; i++) {
      const a = cpu.sp + i * 2;
      if (word(a) !== EDITOR_KEY_RETURN) continue;
      const caller = word(a + EDITOR_FRAME);
      return caller === MONITOR_PROMPT ? 'monitor' : caller === BASIC_READY ? 'basic' : null;
    }
    return null;
  }

  private get basicEmpty(): boolean {
    const { memory } = this.m;
    return memory.peekByte(BASIC_TEXT) === 0 && memory.peekByte(BASIC_TEXT + 1) === 0;
  }

  /** Run the tape just mounted. Returns what the user should know of it, or
   *  '' when it is on its way. */
  start(kind: Mz80StartKind): string {
    if (this.begun || kind !== null) this.cancel();
    if (kind === null) return '';
    const { prompt } = this;
    // Something is already reading the tape: it is that program's.
    if (this.m.cassette.motor) return '';
    if (kind === 'code') {
      this.steps = [{ at: 'monitor', type: 'LOAD\n' }];
      return prompt === 'monitor' ? '' : 'reset to run it';
    }
    if (prompt === 'basic' && !this.basicEmpty) return 'type LOAD, then RUN';
    this.steps = [{ at: 'basic', type: 'LOAD\n' }, { at: 'basic', type: 'RUN\n' }];
    this.basicWanted = prompt !== 'basic';
    if (this.basicWanted && this.basic === null) return 'starts when Sharp BASIC has been fetched';
    return prompt === null ? 'reset to run it, or type LOAD if a BASIC is waiting' : '';
  }

  /** The machine was reset: whatever was half done is off, and what had not
   *  begun gets its prompt now. */
  reset(): void {
    if (this.begun) this.cancel();
    if (this.steps.length === 0) this.basicWanted = this.startInBasic;
  }

  /** The user typed something, or took the tape out. */
  userKey(): void { if (this.begun) this.cancel(); }

  cancel(): void {
    this.release();
    this.steps = [];
    this.text = '';
    this.at = this.wait = this.idle = this.stops = 0;
    this.begun = this.basicWanted = false;
  }

  /** Part way through starting a tape, and so worth hurrying. */
  get active(): boolean { return this.begun; }

  /** Still something to do. */
  get pending(): boolean { return this.basicWanted || this.steps.length > 0 || this.text !== ''; }

  /** At the end of every frame. */
  tick(): void {
    if (!this.pending) return;
    const { motor, deck } = this.m.cassette;
    if (this.motorWas && !motor) this.stops++;
    this.motorWas = motor;
    const loading = motor && !deck.finished;
    if (this.wait > 0) { this.wait--; return; }
    if (this.text !== '') { this.typeOn(); return; }
    const { prompt } = this;
    this.idle = prompt === null && this.begun && !loading ? this.idle + 1 : 0;
    if (this.idle > (this.stops >= STOPS_PER_FILE ? SELF_RUN_FRAMES : GIVE_UP_FRAMES)) this.cancel();
    if (prompt === null) return;
    // The user got to BASIC first.
    if (prompt === 'basic' && this.basicEmpty) this.basicWanted = false;
    if (this.basicWanted) {
      if (prompt === 'monitor' && this.basic) {
        this.basicWanted = false;
        this.begun = this.steps.length > 0;
        this.enterBasic(this.basic);
      }
      return;
    }
    if (prompt !== this.steps[0]?.at) return;
    this.begun = true;
    this.text = this.steps.shift()!.type;
    this.at = 0;
    this.wait = SETTLE_FRAMES;
  }

  private typeOn(): void {
    if (this.held !== '') {
      const enter = this.held === '\n';
      this.release();
      this.wait = enter ? SETTLE_FRAMES : KEY_FRAMES;
      if (this.at >= this.text.length) {
        this.text = '';
        if (this.steps.length === 0) this.begun = false;
      }
      return;
    }
    this.held = this.text[this.at++];
    this.m.keyboard.charDown(this.held);
    this.wait = KEY_FRAMES;
  }

  private release(): void {
    if (this.held !== '') this.m.keyboard.charUp(this.held);
    this.held = '';
  }

  /** Leave the machine as the monitor's LOAD would have, about to run it. */
  private enterBasic(file: MzfFile): void {
    const { memory, cpu } = this.m;
    file.header.forEach((b, i) => memory.writeByte(HEADER_BUFFER + i, b));
    file.data.forEach((b, i) => memory.writeByte(file.load + i, b));
    cpu.sp = HEADER_BUFFER;
    cpu.pc = file.start;
    cpu.halted = false;
    cpu.iff1 = cpu.iff2 = true;
  }
}
