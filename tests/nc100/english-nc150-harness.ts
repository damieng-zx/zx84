/** The English NC150 and the machines it is held against, driven by their keys. */

import { existsSync, readFileSync } from 'node:fs';
import { ENGLISH_NC150_SIZE, ENGLISH_NC150_SOURCES } from '@/machines/nc100/english-nc150.ts';
import type { NcKeys } from '@/machines/nc100/nc100-keyboard.ts';
import { Nc100Machine } from '@/machines/nc100/nc100-machine.ts';
import type { NcLanguage } from '@/machines/nc100/models.ts';

const file = (source: string) => `mcp/.cache/nc100/${source.split('/').pop()}`;

/** The ROMs are in the cache. Without them these tests are skipped. */
export const haveRoms = [...ENGLISH_NC150_SOURCES, 'nc100.rom'].every(s => existsSync(file(s)));

export const romFile = (source: string) => new Uint8Array(readFileSync(file(source)));

/** What the ROM host's files are joined into for the English NC150. */
export function joined(): Uint8Array {
  const all = new Uint8Array(ENGLISH_NC150_SIZE);
  let at = 0;
  for (const source of ENGLISH_NC150_SOURCES) {
    const rom = romFile(source);
    all.set(rom, at);
    at += rom.length;
  }
  return all;
}

type Which = 'english' | 'italian' | 'nc100' | 'nc200';
const MACHINES = {
  english: ['nc150', 'en'], italian: ['nc150', 'it'], nc100: ['nc100', 'uk'], nc200: ['nc200', 'uk'],
} as const satisfies Record<Which, readonly [string, NcLanguage]>;

/** `which`, with nothing in its memory, at its main menu. */
export function start(which: Which) {
  const [model, language] = MACHINES[which];
  const m = new Nc100Machine(model, null, language);
  m.loadROM(which === 'english' ? joined() : romFile(which === 'italian' ? 'nc150-it.rom' : `${which}.rom`));
  m.clearBatteryRam();
  const wait = (frames: number) => { for (let i = 0; i < frames; i++) m.tick(); };
  /** Press keys together, by the names on a UK Notepad, and wait. */
  const press = (frames: number, ...names: string[]) => {
    const cells = names.map(n => m.keyboard.keys[n as keyof NcKeys]);
    for (const c of cells) { m.keyboard.setCell(c, true); wait(3); }
    for (const c of cells) m.keyboard.setCell(c, false);
    wait(frames);
  };
  /** Type as from a PC. */
  const type = (text: string) => {
    for (const ch of text) {
      if (!m.services.input.charDown!(ch)) throw new Error(`no key types ${ch}`);
      wait(4); m.services.input.charUp!(ch); wait(4);
    }
  };
  const lines = () => m.ocrScreenForMcp().split('\n').map(l => l.trimEnd()).filter(Boolean);
  /** `keys` is one step of a script: "Function+N", "Return 120" to wait longer, or
   *  "'text" to type. */
  const step = (keys: string) => {
    if (keys.startsWith("'")) { type(keys.slice(1)); return; }
    const [names, frames = '80'] = keys.split(' ');
    press(+frames, ...names.split('+'));
  };
  wait(150);
  press(50, 'Stop');
  return { m, wait, press, type, lines, step };
}

export type Notepad = ReturnType<typeof start>;
