/**
 * A Model B, B+ or Master 128 with a second processor, for the tests that run Acorn's own
 * ROMs. They are not in the repo: put them under mcp/.cache/bbc.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BbcMachine } from '@/machines/bbc/bbc-machine.ts';
import type { BbcModel } from '@/machines/bbc/models.ts';
import type { SettingsView } from '@/machines/machine.ts';

export type Settings = Record<string, string>;
const viewOf = (values: Settings): SettingsView =>
  ({ get: (key: string, fallback: unknown) => values[key] ?? fallback }) as unknown as SettingsView;

export const FITTED: Settings = { 'bbc-second-processor': '6502' };
export const Z80: Settings = { 'bbc-second-processor': 'z80' };
export const EMPTY_ROM = new Uint8Array(0x1000).fill(0xEA);

/** A machine built as the shell does it, each ROM it asks for being `rom(id)`. */
export function build(model: BbcModel, settings: Settings, rom: (source: string) => Uint8Array): { m: BbcMachine; asked: string[] } {
  const m = new BbcMachine(model, null);
  const asked: string[] = [];
  for (const request of m.prepare(viewOf(settings))) {
    asked.push(request.failId);
    request.apply(rom(request.source));
  }
  return { m, asked };
}

const CACHE = resolve(import.meta.dirname, '../mcp/.cache/bbc');
/** Whether every one of `names` is there. */
export const haveFiles = (...names: string[]): boolean => names.every(f => existsSync(resolve(CACHE, f)));

export const file = (name: string): Uint8Array => new Uint8Array(readFileSync(resolve(CACHE, name)));

/** A Master's settings for the second processor `kind`. */
export const master = (kind: string): Settings => ({ 'bbc-master-second-processor': kind });

export function boot(model: 'bbc-b' | 'bbc-b-plus' | 'bbc-master', settings: Settings = FITTED): BbcMachine {
  const { m } = build(model, settings, source => file(source.replace('bbc/', '')));
  if (model === 'bbc-master') {
    m.loadROM(file('mos320.rom'));
    m.reset();
    run(m, 200);
    return m;
  }
  const system = new Uint8Array(0x8000);
  system.set(file(model === 'bbc-b' ? 'os12.rom' : 'os20.rom'));
  system.set(file('basic2.rom'), 0x4000);
  m.loadROM(system);
  m.reset();
  run(m, 200);
  return m;
}
export function run(m: BbcMachine, frames: number): void { for (let i = 0; i < frames; i++) m.tick(); }
export function type(m: BbcMachine, text: string): void {
  for (const ch of text) {
    const enter = { code: 'Enter', key: 'Enter', shift: false, ctrl: false, alt: false };
    if (ch === '\n') m.services.input.keyDown(enter); else m.services.input.charDown(ch);
    run(m, 3);
    if (ch === '\n') m.services.input.keyUp(enter); else m.services.input.charUp(ch);
    run(m, 3);
  }
  run(m, 30);
}
export const screen = (m: BbcMachine): string => m.ocrScreenForMcp();
/** BREAK: the reset line, and the OS starting again. */
export function pressBreak(m: BbcMachine): void { m.bootWithShift(); m.keyboard.reset(); run(m, 150); }
/** Run until the screen has `text` (a string at its end), or `frames` have gone:
 *  what is on it then is for the test to judge. */
export function until(m: BbcMachine, text: string | RegExp, frames: number): void {
  const there = (): boolean =>
    typeof text === 'string' ? screen(m).trimEnd().endsWith(text) : text.test(screen(m));
  let gone = 0;
  do { run(m, 10); gone += 10; } while (gone < frames && !there());
}
