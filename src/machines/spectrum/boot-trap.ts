/**
 * PC of each Spectrum ROM's key-wait loop, where the software library's
 * one-shot auto-boot trap injects the loader keystrokes.
 *
 * The 128K-class boot menus all wait in ROM 0 on
 *   PUSH HL ; LD HL,FLAGS (0x5C3B) ; BIT 5,(HL) ; JR Z,-4
 * and the loop spins on the BIT/JR pair. Its address moves between ROMs —
 * 0x3683 on the 128K, 0x36A9 on the +2, 0x1875 in the +3's v4.0 (plus3-0.rom),
 * 0x187A in v4.1 (plus3-41-0.rom), 0x1891 in the Spanish plus3-0-es.rom — and
 * the ROM pane can install anything. So the trap is found in the installed
 * ROM 0 itself rather than keyed off model + locale.
 *
 * The Spanish 128K (128-0-es.rom) has no menu. It starts in the 128 BASIC editor,
 * which waits on
 *   LD HL,LAST_K (0x5C08) ; LD A,0xFF ; LD (HL),A ; CP (HL) ; JR Z,-3
 * spinning on the CP/JR pair at 0x259F, and needs LOAD "" typed at it instead.
 */

import type { SpectrumModel } from './models.ts';
import { is128kClass, isPlus2AClass, isTimex2068Class } from './models.ts';

/** PUSH HL; LD HL,0x5C3B; BIT 5,(HL); JR Z,-4 — the menu key-wait. */
const MENU_WAIT = [0xE5, 0x21, 0x3B, 0x5C, 0xCB, 0x6E, 0x28, 0xFC];
/** Offset of the BIT 5,(HL) the loop jumps back to. */
const MENU_WAIT_LOOP = 4;

/** LD HL,0x5C08; LD A,0xFF; LD (HL),A; CP (HL); JR Z,-3 — the key-wait of a
 *  128 BASIC editor that is the machine's start-up screen. */
const EDITOR_WAIT = [0x21, 0x08, 0x5C, 0x3E, 0xFF, 0x77, 0xBE, 0x28, 0xFD];
/** Offset of the CP (HL) the loop jumps back to. */
const EDITOR_WAIT_LOOP = 6;

/** For a ROM 0 without either loop: the +3's v4.1 address (the app's +2A set)… */
const PLUS3_MENU_WAIT_V41 = 0x187A;
/** …and the Sinclair 128K's, which the Scorpion's v2.5c ROM shares. */
const MENU_WAIT_128K = 0x3683;

/** Address of `code` in the 16K ROM `rom0`, or -1 if absent. */
function findCode(rom0: Uint8Array, code: number[]): number {
  const end = Math.min(rom0.length, 0x4000) - code.length;
  for (let a = 0; a <= end; a++) {
    if (code.every((b, k) => rom0[a + k] === b)) return a;
  }
  return -1;
}

/** Address of the boot menu's key-wait loop in `rom0`, or -1 if absent. */
export function findMenuWait(rom0: Uint8Array): number {
  const a = findCode(rom0, MENU_WAIT);
  return a < 0 ? -1 : a + MENU_WAIT_LOOP;
}

/** Address of the key-wait loop of a 128K-class ROM 0 that starts in the BASIC
 *  editor, or -1 if it has a boot menu or no such loop. */
export function findEditorWait(rom0: Uint8Array): number {
  const a = findMenuWait(rom0) < 0 ? findCode(rom0, EDITOR_WAIT) : -1;
  return a < 0 ? -1 : a + EDITOR_WAIT_LOOP;
}

/** Trap PC for `model`: the boot menu's wait found in the installed ROM 0 (the
 *  editor's, if that is what the ROM starts in), or the 48K editor's WAIT-KEY on
 *  a machine without a menu. */
export function bootWaitPc(model: SpectrumModel, rom0: Uint8Array): number {
  if (is128kClass(model)) {
    const pc = Math.max(findMenuWait(rom0), findEditorWait(rom0));
    if (pc >= 0) return pc;
    return isPlus2AClass(model) ? PLUS3_MENU_WAIT_V41 : MENU_WAIT_128K;
  }
  // The 2068's ROM keeps the editor's WAIT-KEY loop (CALL KEY-INPUT; RET C; JR Z)
  // but not at the 48K's address.
  if (isTimex2068Class(model)) return 0x11D9;
  return 0x15DE;                                           // 48K editor WAIT-KEY
}
