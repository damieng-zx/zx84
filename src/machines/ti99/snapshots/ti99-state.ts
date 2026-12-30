/**
 * zx84's native TI-99/4A snapshot (`.ti99state`).
 *
 * The shared native container (`machines/shared/native-state.ts`, magic 'ZXTI')
 * around the machine's own sections, written by `Ti99Machine.saveState`:
 *
 *   CPU   the TMS9900 (`TMS9900.saveState`)
 *   MACH  f64 frame start, frame end and frame number, bool ALPHA LOCK down
 *   PSI   the TMS9901
 *   VDP   the video chip and its 16K
 *   PSG   the sound chip
 *   MEM   the scratch pad, bool 32K fitted, and its contents if so
 *   CART  bool cartridge fitted, and if so its name ('' for the console's default
 *         one), board, ROM, GROM, RAM and bank
 *   GROM  the GROMs' address counter
 *   SPCH  bool speech synthesizer fitted, and if so the CPU clock of its next
 *         sample and the TMS5200
 *   DISK  bool disk controller fitted, and if so the drives with their disks, the
 *         card's CRU bits, the clock its motor stops at, and the FD1771
 *   TAPE  the recording and where it is, and what has been sent to the recorder
 *
 * The HEAD carries the TV standard, which changes the machine's timing, whether
 * the synthesizer had its vocabulary and the disk controller was fitted, whose
 * ROMs are not saved, and the CRCs of the console ROM and its GROMs.
 */

import type { NativeStateMachine, NativeStateSpec } from '@/machines/shared/native-state.ts';
import { isTi99Model } from '../models.ts';

const standard = (ntsc: unknown): string => (ntsc ? 'NTSC' : 'PAL');
interface Head { readonly ntsc: boolean; readonly vocabulary: boolean; readonly disk: boolean }
type Console = NativeStateMachine & {
  readonly ntsc: boolean;
  readonly speech: { readonly fitted: boolean; readonly vocabulary: boolean };
  readonly disk: { readonly present: boolean; readonly romLoaded: boolean };
};
const isNtsc = (m: NativeStateMachine): boolean => (m as Console).ntsc;
const disk = (m: NativeStateMachine): Console['disk'] => (m as Console).disk;
const speech = (m: NativeStateMachine): Console['speech'] => (m as Console).speech;

export const TI99_STATE: NativeStateSpec = {
  ext: '.ti99state',
  magic: 'ZXTI',
  version: 1,
  machineName: 'TI-99/4A',
  maxBody: 1 << 22,
  modelName: (model) => (isTi99Model(model) ? 'TI-99/4A' : null),
  writeHead: (w, m) => {
    w.bool(isNtsc(m));
    w.bool(speech(m).fitted && speech(m).vocabulary);
    w.bool(disk(m).present);
  },
  readHead: (r): Head => ({ ntsc: r.bool(), vocabulary: r.bool(), disk: r.bool() }),
  refuse: (m, info, filename) => {
    const head = info.head as Head;
    if (head.ntsc !== isNtsc(m)) {
      return `${filename} was saved on ${standard(head.ntsc)} TV; this console is ${standard(isNtsc(m))}. Change the TV standard and load it again`;
    }
    if (head.disk && !disk(m).romLoaded) {
      return `${filename} was saved with disk drives: fit the disk controller in the Peripherals pane and load it again`;
    }
    return head.vocabulary && !speech(m).vocabulary
      ? `${filename} was saved with the speech synthesizer: fit it in the Peripherals pane and load it again`
      : '';
  },
};
