/**
 * Shared TapeBlock → TapeBlockInfo mapping for every pulse-level TapeDeck
 * machine (the Spectrum, CPC, Einstein, Ace, ZX8x, MSX, Lynx, Atom and the
 * Commodore datasettes). One implementation, so the tape pane sees the same
 * one-line labels regardless of which deck backs them.
 */

import type { TapeBlockInfo } from '@/machines/machine.ts';
import type { TapeBlock } from '@/media/tape/tap.ts';

/** One-line pane label for a tape block (data blocks show flag + length). */
export function tapeBlockInfo(b: TapeBlock, index: number): TapeBlockInfo {
  let label: string;
  switch (b.kind) {
    case 'data':
      // A format-tagged file entry (the Lynx's name + typed data pair) lists as
      // the load line rather than a bare byte count.
      if (b.file) {
        const f = b.file;
        return {
          index,
          label: f.name
            ? (f.quoted === false ? `${f.command} ${f.name}` : `${f.command} "${f.name}"`)
            : f.command,
          kind: b.source,
          detail: `${f.typeName} · ${f.size} bytes`,
          name: f.name,
          type: f.type,
          size: f.size,
        };
      }
      label = `${b.flag === 0x00 ? 'Header' : 'Data'} (${b.data.length} bytes)`;
      break;
    case 'csw':
      if (b.label) return { index, label: b.label, kind: b.role ?? 'csw', detail: b.detail };
      label = b.kind;
      break;
    case 'group-start': label = b.name; break;
    case 'text': label = b.text; break;
    case 'pause': label = `Pause ${b.duration}ms`; break;
    case 'repeat': label = `Repeat from block ${b.target}`; break;
    default: label = b.kind; break;
  }
  return { index, label, kind: b.kind === 'data' ? b.source : b.kind };
}
