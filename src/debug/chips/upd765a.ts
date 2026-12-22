/**
 * The uPD765A floppy controller as a chip dump shows it: the main status
 * register, the last command and its result bytes decoded, and each drive's
 * cylinder and disc. Read through `debugState`, which has none of the status
 * read's side effects.
 *
 * Register and status bits follow the NEC uPD765A data sheet: MSR bits RQM 7,
 * DIO 6, EXM 5, CB 4; ST0 IC (bits 7-6), SE, EC, NR, HD, US1-0; ST1 EN, DE, OR,
 * ND, NW, MA; ST2 CM, DD, WC, SH, SN, BC, MD; ST3 FT, WP, RY, T0, TS, HD, US.
 */

import type { UPD765A } from '@/cores/upd765a.ts';
import { setBits, type HexFormat } from './format.ts';

const IC = ['normal termination', 'abnormal termination', 'invalid command', 'ready changed'] as const;
const ST1 = ['missing address mark', 'not writable', 'no data', null, 'overrun', 'data error', null, 'end of cylinder'];
const ST2 = ['missing data address mark', 'bad cylinder', 'scan not satisfied', 'scan equal hit',
  'wrong cylinder', 'data error in data field', 'control mark', null];
const ST3 = [null, null, 'head 1', 'two-sided', 'track 0', 'ready', 'write-protected', 'fault'];

function st0(v: number, hx: HexFormat): string {
  const flags = setBits(v & 0x38, [null, null, null, 'not ready', 'equipment check', 'seek end']);
  return `ST0 ${hx(v)} ${IC[v >> 6]}, unit ${v & 3} head ${(v >> 2) & 1}${flags === 'none' ? '' : `, ${flags}`}`;
}

/** The result bytes, decoded by the shape the command that made them returns. */
function resultLines(name: string | null, res: readonly number[], hx: HexFormat): string[] {
  if (res.length === 0) return [];
  const bytes = res.map(b => hx(b)).join(' ');
  if (name === 'SENSE_INT' && res.length >= 2) return [`  ${st0(res[0], hx)}; present cylinder ${res[1]}`];
  if (name === 'SENSE_DRIVE' && res.length >= 1) {
    return [`  ST3 ${hx(res[0])} unit ${res[0] & 3}: ${setBits(res[0] & 0xFC, ST3)}`];
  }
  if (res.length === 7) {
    return [
      `  ${st0(res[0], hx)}`,
      `  ST1 ${hx(res[1])} ${setBits(res[1], ST1)}`,
      `  ST2 ${hx(res[2])} ${setBits(res[2], ST2)}`,
      `  ending at C ${res[3]} H ${res[4]} R ${res[5]} N ${res[6]}`,
    ];
  }
  if (res.length === 1 && (res[0] & 0xC0) === 0x80) return [`  ${st0(res[0], hx)}`];
  return [`  ${bytes}`];
}

export function upd765Lines(fdc: UPD765A, hx: HexFormat, driveNames: readonly string[] = ['A', 'B']): string[] {
  const s = fdc.debugState();
  const msr = setBits(s.msr & 0xF0, [null, null, null, null, 'command busy', 'execution', 'FDC to CPU', 'ready']);
  const lines = [`MSR ${hx(s.msr)}  ${s.phase} phase: ${msr}`];
  const cmd = s.command;
  if (s.commandName === null) {
    lines.push('no command since reset');
  } else {
    const raw = cmd.map(b => hx(b)).join(' ');
    let detail = '';
    if (cmd.length >= 2 && s.commandName !== 'SPECIFY') detail = `unit ${cmd[1] & 3} head ${(cmd[1] >> 2) & 1}`;
    if (cmd.length >= 9) detail += `, C ${cmd[2]} H ${cmd[3]} R ${cmd[4]} N ${cmd[5]} EOT ${cmd[6]}`;
    else if (s.commandName === 'SEEK' && cmd.length >= 3) detail += `, to cylinder ${cmd[2]}`;
    const flags = [cmd[0] & 0x80 ? 'MT' : '', cmd[0] & 0x40 ? 'MFM' : '', cmd[0] & 0x20 ? 'SK' : ''].filter(Boolean).join(' ');
    lines.push(`${s.phase === 'command' ? 'receiving' : 'last command'} ${s.commandName}` +
      `${flags ? ` (${flags})` : ''}  ${raw}${detail ? `  ${detail}` : ''}`);
  }
  if (s.result.length > 0) {
    lines.push(`result ${s.result.map(b => hx(b)).join(' ')}  (${s.resultRead} of ${s.result.length} read)`,
      ...resultLines(s.commandName, s.result, hx));
  }
  for (let u = 0; u < s.cylinders.length; u++) {
    const disk = fdc.getDiskImage(u);
    const name = driveNames[u] ?? String(u);
    if (!fdc.connected[u]) { lines.push(`drive ${name}: not connected`); continue; }
    const disc = disk === null ? 'empty'
      : `disc in, ${disk.numTracks} tracks × ${disk.numSides} side${disk.numSides === 1 ? '' : 's'}` +
        `${fdc.writeProtect[u] ? ', write-protected' : ''}`;
    const seek = s.seekPending[u] || s.seekPending[u + 2] ? '; a seek result is waiting' : '';
    lines.push(`drive ${name}: cylinder ${s.cylinders[u]}, ${disc}${seek}`);
  }
  lines.push(`motor ${s.motorOn ? 'on' : 'off'}, ${s.nonDma ? 'non-DMA' : 'DMA'} mode, INT ${s.interrupt ? 'asserted' : 'clear'}`);
  return lines;
}
