/**
 * NC100 and NC200 Hardware-pane section: the memory-card slot and the battery-backed RAM.
 *
 * A card goes in through the Load pane or the Insert button here, comes out
 * with Eject, and can be saved back to a file with whatever the machine has
 * written to it. "Clear memory" wipes the RAM, as taking the batteries out
 * would. The card and RAM persist across reloads on their own (the machine
 * hands them to the host); nothing here has to. "On/Off" is the machine's own
 * power button.
 */

import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import { openFile } from '@/ui/file-picker.ts';
import { downloadFile } from '@/shell/download.ts';
import { loadFile } from '@/shell/media.ts';
import { setStatus } from '@/shell/context.ts';
import { activeNc100 } from './active.ts';

/** How often the section looks at the slot, since a card can arrive by drag and
 *  drop or the Load pane without passing through here. */
const POLL_MS = 500;

export function Nc100HardwareSection() {
  const [cardName, setCardName] = createSignal('');
  const [cardSize, setCardSize] = createSignal(0);
  const [protectedCard, setProtectedCard] = createSignal(false);

  function refresh(): void {
    const m = activeNc100();
    setCardName(m?.memory.card ? m.cardName : '');
    setCardSize(m?.memory.card?.length ?? 0);
    setProtectedCard(m?.memory.cardWriteProtected ?? false);
  }

  onMount(() => {
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    onCleanup(() => clearInterval(timer));
  });

  async function insert(): Promise<void> {
    const files = await openFile({ id: 'zx84-nc100-card', extensions: ['.card', '.crd', '.zip'] });
    if (files && files.length > 0) await loadFile(files[0].data, files[0].name);
    refresh();
  }

  function eject(): void {
    activeNc100()?.ejectCard();
    setStatus('Memory card removed');
    refresh();
  }

  function save(): void {
    const m = activeNc100();
    const image = m?.cardImage();
    if (!m || !image) return;
    downloadFile(image, m.cardName || `${m.model}.card`);
  }

  function clearMemory(): void {
    if (!window.confirm('Clear the machine\'s memory and restart? Everything stored in its RAM is lost.')) return;
    activeNc100()?.clearBatteryRam();
    setStatus('Memory cleared');
  }

  return (
    <>
      <div class="multiface-row">
        <span class="mf-check" title="The PCMCIA memory-card slot">
          {cardName() ? `Card: ${cardName()} (${cardSize() >> 10}K)` : 'No memory card'}
        </span>
      </div>
      <div class="multiface-row">
        <button title="Put a card image (.card) in the slot" onClick={() => void insert()}>Insert card</button>
        <Show when={cardName()}>
          <button title="Take the card out of the slot" onClick={eject}>Eject</button>
          <button title="Save the card's contents, with anything the machine has written to it" onClick={save}>
            Save card
          </button>
        </Show>
      </div>
      <Show when={cardName()}>
        <div class="multiface-row">
          <label class="mf-check" title="Slide the card's write-protect switch">
            <input
              type="checkbox"
              checked={protectedCard()}
              onChange={(e) => {
                activeNc100()?.setCardWriteProtected((e.target as HTMLInputElement).checked);
                refresh();
              }}
            />
            Write-protect card
          </label>
        </div>
      </Show>
      <div class="multiface-row">
        <button
          title="Press the machine's On/Off button. It carries on where it was when you switch it back on"
          onClick={() => activeNc100()?.pressPower()}
        >
          On/Off
        </button>
        <button
          title="Wipe the battery-backed RAM and restart, as taking out the batteries would"
          onClick={clearMemory}
        >
          Clear memory
        </button>
      </div>
    </>
  );
}
