/**
 * Debug State - debugging and inspection signals.
 *
 * Tracks state for debug panels:
 * - CPU registers (revision-based updates)
 * - System variables
 * - BASIC program listing
 * - Memory banks
 * - Disassembly
 * - Execution tracing
 */

import { createSignal } from 'solid-js';
import type { BasicListingLine, BasicVariable } from '@/basic/types.ts';
import type { MemoryMapSnapshot } from '@/machines/machine.ts';

// CPU registers
const _regsHtml = createSignal('');
export const regsHtml = _regsHtml[0];
export const setRegsHtml = _regsHtml[1];

const _regsRev = createSignal(0);
export const regsRev = _regsRev[0];
export const setRegsRev = _regsRev[1];

// System variables
const _sysvarHtml = createSignal('');
export const sysvarHtml = _sysvarHtml[0];
export const setSysvarHtml = _sysvarHtml[1];

const _sysvarRev = createSignal(0);
export const sysvarRev = _sysvarRev[0];
export const setSysvarRev = _sysvarRev[1];

// BASIC program listing (structured; the pane renders + escapes)
const _basicListing = createSignal<BasicListingLine[]>([]);
export const basicListing = _basicListing[0];
export const setBasicListing = _basicListing[1];

// BASIC variables (structured; the pane renders + escapes)
const _basicVars = createSignal<BasicVariable[]>([]);
export const basicVars = _basicVars[0];
export const setBasicVars = _basicVars[1];

function sameLabels(a?: readonly string[], b?: readonly string[]): boolean {
  return a === b || (!!a && !!b && a.length === b.length && a.every((s, i) => s === b[i]));
}

// Inspectors return fresh rows. Retain the last snapshot while the layout is
// unchanged so Solid's keyed lists keep their DOM nodes across frames.
export function sameMemoryMap(a: MemoryMapSnapshot | null, b: MemoryMapSnapshot | null): boolean {
  if (a === b) return true;
  if (!a || !b || !sameLabels(a.columns, b.columns)
    || a.slots.length !== b.slots.length || a.registers.length !== b.registers.length) return false;
  for (let i = 0; i < a.slots.length; i++) {
    const x = a.slots[i], y = b.slots[i];
    if (x.range !== y.range || x.read !== y.read || x.write !== y.write || !sameLabels(x.flags, y.flags)) return false;
  }
  for (let i = 0; i < a.registers.length; i++) {
    const x = a.registers[i], y = b.registers[i];
    if (x.name !== y.name || x.value !== y.value) return false;
  }
  return true;
}

const _memoryMap = createSignal<MemoryMapSnapshot | null>(null, { equals: sameMemoryMap });
export const memoryMap = _memoryMap[0];
export const setMemoryMap = _memoryMap[1];

// Disassembly
const _disasmText = createSignal('');
export const disasmText = _disasmText[0];
export const setDisasmText = _disasmText[1];

// Execution tracing
const _tracing = createSignal(false);
export const tracing = _tracing[0];
export const setTracing = _tracing[1];
