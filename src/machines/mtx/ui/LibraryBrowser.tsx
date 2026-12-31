import { createTitleLibrary } from '@/ui/components/TitleLibrary.tsx';
import { MEMOTECH_IMAGE_EXTENSIONS, type MemotechFile } from '@/library/memotech-library.ts';
import { loadFile } from '@/shell/media.ts';
import { autoBootLoad } from '@/shell/lifecycle.ts';

export const MtxLibraryBrowser = createTitleLibrary<MemotechFile>({
  library: 'memotech',
  machine: 'Memotech',
  media: 'Tape',
  extensions: MEMOTECH_IMAGE_EXTENSIONS,
  models: { mtx500: 'MTX500', mtx512: 'MTX512', rs128: 'RS128' },
  async start(image, file) {
    await loadFile(image, file.name);
    autoBootLoad('menu');
  },
});
