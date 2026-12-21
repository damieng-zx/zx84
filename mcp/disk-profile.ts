/**
 * Text report of a realistic-disk-timing profile (`disk_profile` tool).
 */

import type { DiskTimingProfile } from '../src/machines/machine.ts';

/** Milliseconds, one decimal. */
function ms(cycles: number, hz: number): string {
  return (cycles * 1000 / hz).toFixed(1);
}

export function formatDiskProfile(p: DiskTimingProfile): string {
  const hz = p.clockHz;
  const lines: string[] = [];
  lines.push(`Disk timing profile (emulated time, ${(hz / 1e6).toFixed(4)} MHz clock)`);
  lines.push(`  commands ${p.commands}  sectors ${p.sectors}  bytes ${p.bytes}`
    + `  steps ${p.steps}${p.fastSteps ? ` (${p.fastSteps} faster than the drive is rated)` : ''}`);
  const drive = p.spinUp + p.settle + p.headLoad + p.rotation + p.transfer + p.errorWait;
  lines.push('');
  lines.push('  Inside transfer commands (ms):');
  lines.push(`    spin-up      ${ms(p.spinUp, hz).padStart(9)}`);
  lines.push(`    head settle  ${ms(p.settle, hz).padStart(9)}`);
  lines.push(`    head load    ${ms(p.headLoad, hz).padStart(9)}`);
  lines.push(`    rotation     ${ms(p.rotation, hz).padStart(9)}   waiting for the sector to come round`);
  lines.push(`    transfer     ${ms(p.transfer, hz).padStart(9)}   ID + data passing the head`);
  lines.push(`    not found    ${ms(p.errorWait, hz).padStart(9)}   two index pulses per missing sector`);
  lines.push(`    total        ${ms(drive, hz).padStart(9)}`);
  lines.push(`  Seeking (ms):  ${ms(p.seek, hz)}`);
  if (p.gaps > 0) {
    lines.push(`  CPU between commands: ${ms(p.cpuGap, hz)} ms over ${p.gaps} gaps`
      + ` (mean ${(p.cpuGap * 1e6 / hz / p.gaps).toFixed(0)} µs)`);
  }
  if (p.bytes > 0 && drive > 0) {
    const kbs = p.bytes / 1024 / ((drive + p.seek) / hz);
    lines.push(`  Throughput: ${kbs.toFixed(1)} KiB/s of disc time (seeks included, CPU gaps not)`);
  }
  lines.push('');
  lines.push(`  Missed sectors (reached < 1/4 turn late, ~200 ms each): ${p.misses}`);
  if (p.missedBy.length > 0) {
    const us = p.missedBy.map(c => c * 1e6 / hz).sort((a, b) => a - b);
    const med = us[Math.floor(us.length / 2)];
    lines.push(`    late by: min ${us[0].toFixed(0)} µs, median ${med.toFixed(0)} µs, max ${us[us.length - 1].toFixed(0)} µs`);
  }
  if (p.overruns) lines.push(`  Overruns: ${p.overruns}`);
  if (p.notReady) lines.push(`  Refused with the motor off: ${p.notReady}`);
  return lines.join('\n');
}
