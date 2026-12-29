/**
 * A RAM-card slot in the Drives pane, for a machine that uses cards as a drive
 * (`ui.cardDrive`). It has the disk drives' layout and controls, less what a card
 * has not got: a light, a track, a sector and a sound.
 */

import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import { HiOutlineEllipsisVertical, HiOutlineDocumentPlus, HiOutlineArrowDownTray } from 'solid-icons/hi';
import { DropDownMenuButton } from '@/ui/components/DropDownMenuButton.tsx';
import { openFile } from '@/ui/file-picker.ts';
import { machine } from '@/shell/context.ts';
import { cardDrive, ejectCard, insertBlankCard, loadFile, saveCard } from '@/shell/media.ts';
import type { DriveDescriptor, MachineUiCapabilities } from '@/machines/machine.ts';

/** How often the slot is looked at: a card can also arrive by drag and drop, from
 *  a snapshot, or from where the machine keeps it, and programs write to it. */
const POLL_MS = 500;

const sizeLabel = (bytes: number) => (bytes >= 1 << 20 ? `${bytes >> 20}M` : `${bytes >> 10}K`);

/** Nothing to redraw: a menu that is open must not be rebuilt under the pointer. */
function sameDrive(a: DriveDescriptor | null, b: DriveDescriptor | null): boolean {
  return a?.loaded === b?.loaded && a?.mediaName === b?.mediaName && a?.dirty === b?.dirty
    && a?.writeProtected === b?.writeProtected && a?.capacity === b?.capacity;
}

export function CardDrive(props: { slot: NonNullable<MachineUiCapabilities['cardDrive']> }) {
  const [drive, setDrive] = createSignal<DriveDescriptor | null>(null, { equals: sameDrive });
  const refresh = () => setDrive(cardDrive());
  const loaded = () => drive()?.loaded ?? false;
  const dirty = () => drive()?.dirty ?? false;

  onMount(() => {
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    onCleanup(() => clearInterval(timer));
  });

  /** Do something to the slot, and show the result straight away. */
  const then = (action: () => void) => () => { action(); refresh(); };

  async function insert(): Promise<void> {
    const files = await openFile({ id: 'zx84-card', extensions: [...props.slot.extensions, '.zip'] });
    if (!files) return;
    await loadFile(files[0].data, files[0].name);
    refresh();
  }

  return (
    <div class="disk-section">
      <div class="drive-header">
        <span class="disk-label">{props.slot.label}</span>
        <span class="drive-track-info" />
        <DropDownMenuButton
          icon={<HiOutlineDocumentPlus />}
          title="New memory card"
          size="sm"
          items={props.slot.sizes.map(bytes => ({ value: String(bytes), label: `Blank ${sizeLabel(bytes)}` }))}
          onSelect={(value) => then(() => insertBlankCard(Number(value)))()}
        />
        <button
          class="btn btn-sm ddmenu-btn"
          classList={{ 'btn-dirty': dirty() }}
          title={dirty() ? 'Save memory card (unsaved changes)' : 'Save memory card'}
          disabled={!loaded()}
          onClick={then(saveCard)}
        >
          <HiOutlineArrowDownTray />
        </button>
        <DropDownMenuButton
          icon={<HiOutlineEllipsisVertical />}
          title="Memory card options"
          size="sm"
          items={[{ value: 'wp', label: 'Write protect', checked: drive()?.writeProtected ?? false }]}
          onSelect={then(() => machine?.services.disks?.setWriteProtect('card', !drive()?.writeProtected))}
        />
      </div>
      <div class="disk-slot">
        <div
          class="disk-name"
          classList={{ 'disk-name-clickable': !loaded() }}
          onClick={() => { if (!loaded()) void insert(); }}
        >
          <span class="disk-name-text" title={drive()?.mediaName ?? ''}>
            {loaded() ? drive()!.mediaName : 'No card inserted'}
          </span>
          <Show when={loaded()}>
            <button class="tape-eject" title="Eject memory card" onClick={(e) => { e.stopPropagation(); then(ejectCard)(); }}>
              <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor">
                <path d="M8 2L2 10h12L8 2zM2 12v2h12v-2H2z" />
              </svg>
            </button>
          </Show>
        </div>
      </div>
      <Show when={loaded() && drive()?.capacity}>
        {(bytes) => (
          <pre class="disk-info-output"><span class="reg-name">Format</span>{`   RAM card (${bytes() >> 10} KB)`}</pre>
        )}
      </Show>
    </div>
  );
}
