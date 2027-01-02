import { createTitleLibrary } from '@/ui/components/TitleLibrary.tsx';
import { ACE_IMAGE_EXTENSIONS, aceFileRamPack, type AceFile } from '@/library/ace-library.ts';
import { downloadLibraryFile } from '@/library/library-source.ts';
import { joinTapes } from '@/library/title-library.ts';
import { autoBootLoad, switchModel } from '@/shell/lifecycle.ts';
import { loadFile } from '@/shell/media.ts';
import { currentModel } from '@/state/machine-state.ts';
import { aceRamPack, persistSetting, setAceRamPack } from '@/store/settings.ts';

const PACKS = { none: 0, '16k': 16, '48k': 48 } as const;

async function fitRamPack(kb: 0 | 16 | 48): Promise<void> {
  const pack = kb ? (`${kb}k` as '16k' | '48k') : 'none';
  if (aceRamPack() === pack) return;
  setAceRamPack(pack);
  persistSetting('ace-ram-pack', pack);
  await switchModel(currentModel());
}

export const AceLibraryBrowser = createTitleLibrary<AceFile>({
  library: 'jupiter-ace',
  machine: 'Jupiter Ace',
  media: 'Tape',
  extensions: ACE_IMAGE_EXTENSIONS,
  models: { 'jupiter-ace': 'Jupiter Ace' },
  start: async (image, file, library) => {
    const parts = await Promise.all((file.parts ?? []).map(part => downloadLibraryFile(part, library.sources, ACE_IMAGE_EXTENSIONS)));
    if (!file.swap) await fitRamPack(aceFileRamPack(library, file, PACKS[aceRamPack()]));
    await loadFile(joinTapes([image, ...parts]), file.name);
    if (!file.swap) autoBootLoad('menu', file.start);
  },
});
