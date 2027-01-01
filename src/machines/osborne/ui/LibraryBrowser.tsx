import { createTitleLibrary } from '@/ui/components/TitleLibrary.tsx';
import { goesInDriveB, OSBORNE_IMAGE_EXTENSIONS, type OsborneFile } from '@/library/osborne-library.ts';
import { autoBootLoad } from '@/shell/lifecycle.ts';
import { ejectDisk, fitOsborneCpm, loadFile } from '@/shell/media.ts';
import { currentDiskName } from '@/state/disk-state.ts';

export const OsborneLibraryBrowser = createTitleLibrary<OsborneFile>({
  library: 'osborne',
  machine: 'Osborne',
  media: 'Disk',
  extensions: OSBORNE_IMAGE_EXTENSIONS,
  models: { osborne1: 'Osborne 1' },
  start: async (image, file) => {
    if (!goesInDriveB(file)) { await loadFile(image, file.name, 0, { autoBoot: true, typed: file.start ?? '' }); return; }
    await loadFile(image, file.name, 1);
    if (file.swap) return;
    if (currentDiskName()) ejectDisk(0);
    await fitOsborneCpm();
    autoBootLoad('disk', file.start);
  },
});
