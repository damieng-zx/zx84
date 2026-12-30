import type { DiskService, SettingsView } from '@/machines/machine.ts';

/** How many of a machine's built-in floppy drives are fitted: the count the user
 *  chose from the first drive's menu, held to what the model can take. With no
 *  choice saved, `fallback` are fitted: every drive, unless the model was sold
 *  with fewer. */
export function resolveDriveCount(view: SettingsView, kind: string, max: number, fallback = max): number {
  const n = Math.trunc(view.get<number>(`drive-count:${kind}`, fallback));
  return Math.min(max, Math.max(1, Number.isFinite(n) ? n : fallback));
}

/** Set the first `count` built-in drives' write protect as the Drives pane's
 *  switches were left. A machine is built with every drive writable, so call it
 *  once the controller is fitted. */
export function restoreWriteProtect(
  disks: Pick<DiskService, 'setWriteProtect'>, view: SettingsView, count: 2 | 4,
): void {
  for (const id of 'abcd'.slice(0, count)) disks.setWriteProtect(id, view.get(`write-protect-${id}`, false));
}
