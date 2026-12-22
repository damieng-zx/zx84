/**
 * BBC-specific Hardware-pane options: what the RS423 and printer ports send
 * and receive. The disc interface and sideways RAM are the Peripherals pane's,
 * listed in `add-ons.ts`.
 *
 * This contribution may narrow to its own machine folder; the generic Hardware
 * pane remains machine-blind and loads it through the UI manifest.
 */

import { Show, createSignal } from 'solid-js';
import { currentModel } from '@/state/machine-state.ts';
import { downloadFile } from '@/shell/download.ts';
import { activeBbc } from './active.ts';

function SerialAndPrinterRows() {
  const [text, setText] = createSignal('');
  const [sent, setSent] = createSignal(0);
  const [printed, setPrinted] = createSignal(0);
  const refresh = (): void => {
    const m = activeBbc();
    setSent(m?.rs423.sent.length ?? 0);
    setPrinted(m?.printer.length ?? 0);
  };
  const send = (): void => {
    const m = activeBbc();
    if (!m) return;
    // Lines end CR for the BBC; the terminal's own newline is turned into one.
    const bytes = Array.from(text().replace(/\r?\n/g, '\r'), c => c.charCodeAt(0) & 0xFF);
    m.rs423.send(bytes);
    setText('');
    refresh();
  };
  return (
    <>
      <div class="slider-row">
        <span
          class="slider-label"
          title={'Text to send to the BBC down the RS423 port as 8N1 at the baud rate the ACIA is set up '
            + 'for. Select RS423 with *FX2,1 (input) and read it with *FX7/*FX8 as usual.'}
        >
          RS423 in
        </span>
        <input
          type="text"
          value={text()}
          placeholder="text to send"
          onInput={(event) => setText((event.target as HTMLInputElement).value)}
          onKeyDown={(event) => { if (event.key === 'Enter') send(); }}
        />
        <button type="button" onClick={send}>Send</button>
      </div>
      <div class="slider-row">
        <span class="slider-label" title="What the BBC has sent out of the RS423 port (*FX3,1 / *FX5,2)">
          RS423 out
        </span>
        <span>{sent()} bytes</span>
        <button type="button" onClick={refresh}>Refresh</button>
        <button
          type="button"
          disabled={sent() === 0}
          onClick={() => {
            const m = activeBbc();
            if (m) downloadFile(m.rs423.sent.slice(), 'bbc-rs423.txt');
          }}
        >
          Download
        </button>
        <button
          type="button"
          disabled={sent() === 0}
          onClick={() => { activeBbc()?.rs423.clearSent(); refresh(); }}
        >
          Clear
        </button>
      </div>
      <div class="slider-row">
        <span
          class="slider-label"
          title="What the BBC has printed on the parallel printer (*FX5,1, VDU 2). Download it from the Save menu."
        >
          Printer
        </span>
        <span>{printed()} bytes</span>
        <button type="button" onClick={refresh}>Refresh</button>
        <button
          type="button"
          disabled={printed() === 0}
          onClick={() => { activeBbc()?.printer.clear(); refresh(); }}
        >
          Clear
        </button>
      </div>
    </>
  );
}

export function BbcHardwareSection() {
  return (
    <>
      <Show when={currentModel() !== 'bbc-a'}>
        <SerialAndPrinterRows />
      </Show>
    </>
  );
}
