/**
 * PET machines for the tests: with synthetic firmware, which is always there,
 * and with the real ROMs where they are to hand (`romImage`).
 */

import { PET_ROMS, petRomSize, type PetModel } from '@/machines/pet/models.ts';
import { PetMachine } from '@/machines/pet/pet-machine.ts';
import { Asm, OP, romImage } from '../snapshot/native-state-helpers.ts';

/** A settings view of `values`, everything else at its default. */
export const settings = (values: Record<string, unknown> = {}) =>
  ({ get: <T>(key: string, def: T): T => (key in values ? values[key] as T : def) });

/**
 * A KERNAL-shaped firmware: the first PIA set up as the real one leaves it
 * (row outputs, CB1 interrupting on the falling edge of the retrace), then a
 * loop counting in $04. The IRQ handler counts in $03 and acknowledges the
 * retrace by reading port B.
 */
export function firmware(model: PetModel): Uint8Array {
  const a = new Asm(0xF000);
  a.label('reset').b(OP.SEI, OP.CLD, OP.LDX_IMM, 0xFF, OP.TXS);
  a.b(OP.LDA_IMM, 0x0F).abs(OP.STA_ABS, 0xE810);
  a.b(OP.LDA_IMM, 0x3C).abs(OP.STA_ABS, 0xE811);
  a.b(OP.LDA_IMM, 0x3D).abs(OP.STA_ABS, 0xE813);
  a.b(OP.LDA_IMM, 0x1E).abs(OP.STA_ABS, 0xE842);
  a.b(OP.LDA_IMM, 0x1E).abs(OP.STA_ABS, 0xE840);
  a.b(OP.CLI);
  a.label('loop').b(OP.INC_ZP, 0x04).abs(OP.JMP, 'loop');
  a.label('irq').b(OP.PHA).abs(OP.LDA_ABS, 0xE812).b(OP.INC_ZP, 0x03, OP.PLA, OP.RTI);
  const code = a.assemble();
  const kernal = new Uint8Array(0x1000);
  kernal.set(code);
  for (const [at, label] of [[0xFFC, 'reset'], [0xFFE, 'irq']] as const) {
    kernal[at] = a.addr(label) & 0xFF;
    kernal[at + 1] = a.addr(label) >> 8;
  }
  const rom = new Uint8Array(petRomSize(model));
  let at = 0;
  for (const { size, base } of PET_ROMS[model]) {
    if (base === 0xF000) rom.set(kernal, at);
    else rom.fill(base === null ? 0xF0 : 0x11, at, at + size);
    at += size;
  }
  return rom;
}

export function machine(model: PetModel, rom = firmware(model), values: Record<string, unknown> = {}): PetMachine {
  const m = new PetMachine(model);
  m.prepare(settings(values));
  m.loadROM(rom);
  m.applySettings(settings(values));
  m.reset();
  return m;
}

/** The real firmware of `model`, or null when some of it is not here. */
export function realRom(model: PetModel): Uint8Array | null {
  const chips = PET_ROMS[model].map((r) => romImage(r.source));
  return chips.every((c) => c !== null) ? Uint8Array.from(chips.flatMap((c) => [...c])) : null;
}

export const screenText = (m: PetMachine): string => m.ocrScreenForMcp().replace(/ +$/gm, '').trimEnd();

/** Run until the screen matches, for at most `frames`. */
export function runTo(m: PetMachine, wanted: RegExp, frames: number): boolean {
  for (let i = 0; i < frames; i++) {
    if (wanted.test(screenText(m))) return true;
    m.tick();
  }
  return wanted.test(screenText(m));
}

/** Type on the host's keyboard. */
export function type(m: PetMachine, text: string): void {
  for (const ch of text) {
    const enter = ch === '\n';
    const e = { code: enter ? 'Enter' : '', key: enter ? 'Enter' : ch, shift: false, ctrl: false, alt: false };
    m.services.input.keyDown(e);
    m.runUntil(3);
    m.services.input.keyUp(e);
    m.runUntil(3);
  }
}
