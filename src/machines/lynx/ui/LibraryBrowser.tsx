import { createTitleLibrary } from '@/ui/components/TitleLibrary.tsx';
import { downloadLibraryFile } from '@/library/library-source.ts';
import { LYNX_IMAGE_EXTENSIONS, LYNX_PART_GAP, type LynxFile } from '@/library/lynx-library.ts';
import { joinTapes } from '@/library/title-library.ts';
import { autoBootLoad } from '@/shell/lifecycle.ts';
import { loadFile } from '@/shell/media.ts';

export const LynxLibraryBrowser = createTitleLibrary<LynxFile>({
  library: 'lynx',
  machine: 'Lynx',
  media: 'Tape',
  extensions: LYNX_IMAGE_EXTENSIONS,
  models: { lynx48: 'Lynx 48K', lynx96: 'Lynx 96K', lynx128: 'Lynx 128K' },
  versions: true,
  start: async (image, file, library) => {
    const parts = await Promise.all((file.parts ?? []).map(part => downloadLibraryFile(part, library.sources, LYNX_IMAGE_EXTENSIONS)));
    await loadFile(joinTapes([image, ...parts], LYNX_PART_GAP), file.name);
    if (!file.swap) autoBootLoad('menu', file.start);
  },
});
