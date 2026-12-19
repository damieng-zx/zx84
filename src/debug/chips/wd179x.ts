/**
 * The WD179x / WD1770 family's registers, as `chip_state` shows them (WD1770
 * and FD179x data sheets). The status bits mean different things after a
 * Type I command (restore, seek, step) and a Type II/III one (read, write,
 * read address, track): bit 2 is track 0 or lost data, bit 1 the index pulse
 * or DRQ, bit 5 head loaded / spin-up or the record type. Bit 7 is motor on
 * on the 1770/1772 and not ready on the others.
 */

import type { WD179x } from '@/cores/wd179x.ts';
import { setBits, type HexFormat } from './format.ts';

const COMMANDS = ['RESTORE', 'SEEK', 'STEP', 'STEP', 'STEP IN', 'STEP IN', 'STEP OUT', 'STEP OUT',
  'READ SECTOR', 'READ SECTORS', 'WRITE SECTOR', 'WRITE SECTORS', 'READ ADDRESS', 'FORCE INTERRUPT', 'READ TRACK', 'WRITE TRACK'];

export function wd179xLines(fdc: WD179x, hx: HexFormat, driveNames: readonly string[] = ['0', '1', '2', '3']): string[] {
  const d = fdc.debugState();
  const typeI = ['busy', 'index', 'track 0', 'CRC error', 'seek error', 'head loaded', 'write-protected', d.bit7];
  const typeII = ['busy', 'DRQ', 'lost data', 'CRC error', 'record not found', 'record type / write fault', 'write-protected', d.bit7];
  const lines = [
    `status ${hx(d.status)}  ${d.typeI ? 'Type I' : 'Type II/III'}: ${setBits(d.status, d.typeI ? typeI : typeII)}`,
    `track ${hx(d.track)} (${d.track})  sector ${hx(d.sector)} (${d.sector})  data ${hx(d.data)}`,
    d.command < 0 ? 'no command since reset' : `last command ${hx(d.command)} ${COMMANDS[d.command >> 4]}`,
  ];
  if (d.transfer) {
    lines.push(`${d.transfer.writing ? 'writing' : 'reading'}: byte ${d.transfer.position} of ${d.transfer.length}`);
  }
  lines.push(`selected drive ${driveNames[d.drive] ?? d.drive}, side ${d.side}, ${d.singleDensity ? 'single (FM)' : 'double (MFM)'} density, motor ${d.motorOn ? 'on' : 'off'}`);
  lines.push(`INTRQ ${d.intrq ? 'set' : 'clear'}, DRQ ${d.drq ? 'set' : 'clear'}`);
  d.disks.forEach((disk, i) => {
    if (i >= driveNames.length) return;
    const what = disk === null ? 'empty' : `disc in, ${disk.tracks} tracks × ${disk.sides} side${disk.sides === 1 ? '' : 's'}`;
    lines.push(`drive ${driveNames[i]}: head on track ${d.heads[i]}, ${what}${disk && d.writeProtect[i] ? ', write-protected' : ''}`);
  });
  return lines;
}
