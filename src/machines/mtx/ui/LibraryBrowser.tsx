import { createMemo, createSignal, For, onMount, Show } from 'solid-js';
import { HiOutlineFunnel, HiOutlinePlay } from 'solid-icons/hi';
import { DropDownMenuButton, type MenuItem } from '@/ui/components/DropDownMenuButton.tsx';
import { LibraryProviderNotice } from '@/ui/components/LibraryProviderNotice.tsx';
import { parseLibraryQuery } from '@/library/catalog.ts';
import { downloadLibraryFile, fetchLibrary } from '@/library/library-source.ts';
import {
  matchesMemotechTitle, MEMOTECH_IMAGE_EXTENSIONS, modelForFile,
  type MemotechFile, type MemotechLibrary, type MemotechTitle,
} from '@/library/memotech-library.ts';
import { loadFile } from '@/shell/media.ts';
import { autoBootLoad, switchModel } from '@/shell/lifecycle.ts';
import { currentModel } from '@/state/machine-state.ts';
import type { MtxModel } from '../models.ts';

const MODEL_LABELS: Record<string, string> = { mtx500: 'MTX500', mtx512: 'MTX512', rs128: 'RS128' };

function Detail(props: { title: MemotechTitle; loading: MemotechFile | null; onPlay: (file: MemotechFile) => void }) {
  const credits = () => [...new Set([props.title.publisher, props.title.developer])].filter(Boolean).join(' / ') || 'Unknown publisher';
  const models = () => Object.keys(MODEL_LABELS).filter(model => props.title.files.some(file => file.models.includes(model)));
  return (
    <div class="library-detail">
      <div class="library-detail-pub">
        <span class="library-detail-pubname">{[credits(), props.title.year].filter(Boolean).join(', ')}</span>
        <span class="library-detail-genre">{[props.title.genre, ...(props.title.tags ?? [])].join(' · ')}</span>
      </div>
      <Show when={models().length < Object.keys(MODEL_LABELS).length}>
        <div class="library-detail-note">Runs on the {models().map(model => MODEL_LABELS[model]).join(' and ')}.</div>
      </Show>
      <Show when={props.title.files.length > 1}>
        <div class="library-dumps">
          <For each={props.title.files}>
            {(file, index) => (
              <div class="library-dump" classList={{ loading: props.loading === file }} title={file.name} onClick={() => props.onPlay(file)}>
                <span class="library-title">Tape {index() + 1}</span>
                <span class="library-meta">{Math.round(file.size / 1024)}K</span>
                <span class="library-play">
                  <Show when={props.loading === file} fallback={<HiOutlinePlay />}><span class="library-spinner" /></Show>
                </span>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

// Outside the component: playing a title may switch model, which rebuilds the
// pane, and the search and the playing title should survive that.
const [library, setLibrary] = createSignal<MemotechLibrary | null>(null);
const [query, setQuery] = createSignal('');
const [error, setError] = createSignal('');
const [selected, setSelected] = createSignal<MemotechTitle | null>(null);
const [loading, setLoading] = createSignal<MemotechFile | null>(null);
const [mounted, setMounted] = createSignal('');
const [genres, setGenres] = createSignal<ReadonlySet<string>>(new Set<string>());

export function MtxLibraryBrowser() {
  onMount(async () => {
    if (library()) return;
    setError('');
    try { setLibrary(await fetchLibrary<MemotechLibrary>('memotech')); }
    catch { setError('Could not load the Memotech software library.'); }
  });

  const titles = () => library()?.titles ?? [];
  const filtered = createMemo(() => {
    const parsed = parseLibraryQuery(query());
    return titles().filter(title => matchesMemotechTitle(title, parsed, genres()));
  });
  const filterItems = createMemo<MenuItem[]>(() => [
    { value: '_genre', label: 'Genre', heading: true },
    ...[...new Set(titles().map(title => title.genre))].sort()
      .map(genre => ({ value: genre, label: genre, checked: genres().has(genre) })),
  ]);

  function toggleGenre(genre: string): void {
    const next = new Set(genres());
    if (!next.delete(genre)) next.add(genre);
    setGenres(next);
  }

  async function play(title: MemotechTitle, file: MemotechFile = title.files[0]): Promise<void> {
    const sources = library()?.sources;
    if (loading() || !file || !sources) return;
    setLoading(file);
    setError('');
    try {
      const image = await downloadLibraryFile(file, sources, MEMOTECH_IMAGE_EXTENSIONS);
      const model = modelForFile(file, currentModel());
      if (model !== currentModel()) await switchModel(model as MtxModel);
      await loadFile(image, file.name);
      autoBootLoad('menu');
      setMounted(file.crc32);
    } catch {
      setError(`Could not download "${title.title}".`);
    } finally { setLoading(null); }
  }

  const isMounted = (title: MemotechTitle) => title.files.some(file => file.crc32 === mounted());
  const isLoading = (title: MemotechTitle) => title.files.some(file => file === loading());

  return (
    <div class="library-browser">
      <div class="library-search">
        <div class="library-search-field">
          <input class="library-search-input" type="search" placeholder="Search Memotech software…" value={query()} onInput={event => setQuery(event.currentTarget.value)} />
          <Show when={query()}><button class="library-search-clear" onClick={() => setQuery('')} aria-label="Clear search">×</button></Show>
        </div>
        <Show when={library()}>
          <div class="library-search-menu" classList={{ active: genres().size > 0 }}>
            <DropDownMenuButton size="sm" icon={<HiOutlineFunnel />} title="Filter software" items={filterItems()} onSelect={toggleGenre} />
          </div>
        </Show>
      </div>
      <Show when={error()}><div class="library-status library-error">{error()}</div></Show>
      <Show when={library()} fallback={<Show when={!error()}><div class="library-status">Loading the library…</div></Show>}>
        <Show when={!query() && genres().size === 0}><LibraryProviderNotice provider={library()?.provider} /></Show>
        <div class="library-status">{filtered().length === titles().length ? `${titles().length} titles` : `${filtered().length} of ${titles().length} titles`}</div>
        <div class="library-list">
          <For each={filtered()} fallback={<div class="library-status">No matches.</div>}>
            {title => (
              <div class="library-entry">
                <div
                  class="library-row"
                  classList={{ selected: selected() === title, loading: isLoading(title), mounted: isMounted(title) && selected() !== title }}
                  title={title.publisher ?? title.developer}
                  onClick={() => setSelected(selected() === title ? null : title)}
                >
                  <span class="library-title">{title.title}</span>
                  <span class="library-meta">{title.year ?? ''}</span>
                  <span class="library-play" title="Play" onClick={event => { event.stopPropagation(); void play(title); }}>
                    <Show when={isLoading(title)} fallback={<HiOutlinePlay />}><span class="library-spinner" /></Show>
                  </span>
                </div>
                <Show when={selected() === title}>
                  <Detail title={title} loading={loading()} onPlay={file => void play(title, file)} />
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
