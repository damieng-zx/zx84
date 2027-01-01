import { createTitleLibrary } from '@/ui/components/TitleLibrary.tsx';
import { MEMOTECH_IMAGE_EXTENSIONS, type MemotechFile } from '@/library/memotech-library.ts';
import { loadFile } from '@/shell/media.ts';
import { autoBootLoad } from '@/shell/lifecycle.ts';
import { mtxFloppy, persistSetting, setMtxFloppy } from '@/store/settings.ts';
import { mtxAddOnUi } from './add-ons.tsx';

/** The FDX ROM moves the keyboard routine to F5D4h in RAM, where some tapes
 *  load. They then take no keys, or crash, so the drives come out first. */
function unfitDrives(): void {
  if (!mtxFloppy()) return;
  setMtxFloppy(false);
  persistSetting('mtx-floppy', 'off');
  void mtxAddOnUi.apply?.floppy?.(false);
}

export const MtxLibraryBrowser = createTitleLibrary<MemotechFile>({
  library: 'memotech',
  machine: 'Memotech',
  media: 'Tape',
  extensions: MEMOTECH_IMAGE_EXTENSIONS,
  models: { mtx500: 'MTX500', mtx512: 'MTX512', rs128: 'RS128' },
  async start(image, file) {
    unfitDrives();
    await loadFile(image, file.name);
    autoBootLoad('menu');
  },
});
