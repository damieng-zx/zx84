import { createEffect, createMemo, createSignal, For, onMount, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import {
  availableCopy, installedCopy, fileBytes, modelFiles, savedManifest, saveOffline,
  type OfflineManifest,
} from '@/shell/offline.ts';
import { setStatusText } from '@/state/machine-state.ts';
import { offlineGroups, MODEL_LABELS } from '@/ui/panes/model-menu.ts';
import type { MachineModel } from '@/models.ts';
import './offline-dialog.css';

const groups = offlineGroups();
const all = groups.flatMap(group => group.models);

function formatSize(bytes: number): string {
  const mb = (bytes / (1024 * 1024)).toFixed(1);
  return bytes > 0 && mb === '0.0' ? '<0.1 MB' : mb + ' MB';
}

export default function OfflineDialog(props: { close(): void }) {
  const [manifest, setManifest] = createSignal<OfflineManifest>();
  const [selected, setSelected] = createSignal(new Set(all));
  const [message, setMessage] = createSignal('Checking download sizes…');
  const [online, setOnline] = createSignal(false);
  const [progress, setProgress] = createSignal<{ done: number; total: number }>();
  let dialog!: HTMLDialogElement;
  let cancel: AbortController | undefined;

  onMount(async () => {
    dialog.showModal();
    if (!import.meta.env.PROD || !window.isSecureContext || !navigator.serviceWorker ||
        !navigator.locks || !('caches' in window) || !AbortSignal.any) {
      setMessage('Offline downloads require the released app and a browser with secure storage.');
      return;
    }
    try {
      const copy = await installedCopy();
      if (copy?.models) setSelected(new Set(all.filter(model => copy.models.includes(model))));
      const latest = navigator.onLine ? await availableCopy().catch(() => undefined) : undefined;
      setManifest(latest ?? (copy && await savedManifest(copy)));
      setOnline(!!latest);
      if (!latest) setMessage('Connect to the internet to download machines.');
      else if (copy && copy.id !== latest.id) setMessage('Update available.');
      else setMessage('');
    } catch {
      setMessage('Could not access offline storage.');
    }
  });

  function GroupCheck(props: { models: MachineModel[]; changed: (on: boolean) => void }) {
    let input!: HTMLInputElement;
    const count = createMemo(() => props.models.filter(m => selected().has(m)).length);
    createEffect(() => { input.indeterminate = count() > 0 && count() < props.models.length; });
    return <input ref={input} type="checkbox" checked={count() === props.models.length}
      disabled={!!progress()} onChange={e => {
        const on = e.currentTarget.checked;
        toggle(props.models, on);
        props.changed(on);
      }} />;
  }

  function toggle(models: MachineModel[], checked: boolean) {
    const next = new Set(selected());
    for (const model of models) checked ? next.add(model) : next.delete(model);
    setSelected(next);
  }

  async function save() {
    const data = manifest();
    if (!data || !selected().size || cancel) return;
    cancel = new AbortController();
    setProgress({ done: 0, total: 1 });
    setMessage('');
    try {
      const copy = await saveOffline(data, [...selected()], (done, total) => setProgress({ done, total }), cancel.signal);
      dialog.close();
      setStatusText(copy.missing.length ? 'Saved offline. Some optional firmware is unavailable.' : 'Ready to use offline');
    } catch (error) {
      if (cancel.signal.aborted) dialog.close();
      else setMessage(error instanceof Error ? error.message : 'Download failed. Please try again.');
    } finally {
      cancel = undefined;
      setProgress(undefined);
    }
  }

  function dismiss() {
    if (cancel) cancel.abort();
    else dialog.close();
  }

  return (
    <Portal>
      <dialog ref={dialog} class="pane dialog offline-dialog" aria-labelledby="offline-title"
        onKeyDown={e => e.stopPropagation()} onKeyUp={e => e.stopPropagation()}
        onCancel={e => { e.preventDefault(); dismiss(); }} onClose={props.close}>
        <div class="section-label dialog-title" id="offline-title">Use offline</div>
        <div class="dialog-content">
          <p>Which machines do you want to use offline?</p>
          <Show when={manifest()}>{data => {
            const bytes = (models: Iterable<string>) => fileBytes(data(), modelFiles(data(), models));
            const base = fileBytes(data(), data().assets);
            const [expanded, setExpanded] = createSignal(new Set(groups.filter(g =>
              g.models.some(m => selected().has(m)) && !g.models.every(m => selected().has(m)))));
            function expand(group: typeof groups[number], open: boolean) {
              const next = new Set(expanded());
              if (open) next.add(group);
              else next.delete(group);
              setExpanded(next);
            }
            return (
              <>
                <div class="offline-list" role="region" aria-label="Machines" tabIndex={0}>
                  <label class="offline-row offline-all">
                    <GroupCheck models={all} changed={() => setExpanded(new Set<typeof groups[number]>())} />
                    All machines
                    <span class="offline-size">{formatSize(bytes(all))}</span>
                  </label>
                  <For each={groups}>{group => {
                    const open = () => expanded().has(group);
                    const size = formatSize(bytes(group.models));
                    return (
                      <div class="offline-group">
                        <div class="offline-heading">
                          <button type="button" class="offline-expand" aria-expanded={open()}
                            aria-label={`${group.label} models`} onClick={() => expand(group, !open())}>
                            {open() ? '▾' : '▸'}
                          </button>
                          <label class="offline-row">
                            <GroupCheck models={group.models} changed={on => expand(group, !on)} />
                            {group.label}
                            <span class="offline-size">{size}</span>
                          </label>
                        </div>
                        <Show when={open()}>
                          <For each={group.models}>{model => (
                            <label class="offline-row offline-model">
                              <input type="checkbox" checked={selected().has(model)} disabled={!!progress()}
                                onChange={e => toggle([model], e.currentTarget.checked)} />
                              {MODEL_LABELS[model]}
                              <span class="offline-size">{formatSize(bytes([model]))}</span>
                            </label>
                          )}</For>
                        </Show>
                      </div>
                    );
                  }}</For>
                  <div class="offline-row offline-total">
                    Total including ZX84
                    <span class="offline-size">{formatSize(base + bytes(selected()))}</span>
                  </div>
                </div>
              </>
            );
          }}</Show>
          <Show when={message()}><p role="status">{message()}</p></Show>
          <Show when={progress()}>{p => (
            <div class="offline-progress">
              <progress max={p().total} value={p().done} /> {p().done} / {p().total}
            </div>
          )}</Show>
          <div class="dialog-actions">
            <button class="btn btn-md active" disabled={!online() || !selected().size || !!progress()}
              onClick={save}>Download and use offline</button>
            <button class="btn btn-md" onClick={dismiss}>Cancel</button>
          </div>
        </div>
      </dialog>
    </Portal>
  );
}
