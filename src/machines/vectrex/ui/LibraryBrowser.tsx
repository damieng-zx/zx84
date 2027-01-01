import { createMemo, createSignal, For, onMount, Show } from 'solid-js';
import { HiOutlineFunnel, HiOutlinePlay } from 'solid-icons/hi';
import { DropDownMenuButton, type MenuItem } from '@/ui/components/DropDownMenuButton.tsx';
import { LibraryProviderNotice } from '@/ui/components/LibraryProviderNotice.tsx';
import { LibraryShots } from '@/ui/components/LibraryShots.tsx';
import { parseLibraryQuery } from '@/library/catalog.ts';
import { downloadLibraryFile, fetchLibrary } from '@/library/library-source.ts';
import {
  describeVectrexDump, matchesVectrexGame, vectrexCartFileName, vectrexOrigin, VECTREX_IMAGE_EXTENSIONS,
  type VectrexFile, type VectrexFilters, type VectrexLibrary, type VectrexOrigin, type VectrexTitle,
} from '@/library/vectrex-library.ts';
import { loadFile } from '@/shell/media.ts';

/** Categories in menu order; any the library adds later follow, sorted. */
const CATEGORY_ORDER = ['Games', 'Compilations', 'Applications', 'Demos - Various', 'Demos - Music', 'Demos - Slideshows'];

const ORIGINS: { value: VectrexOrigin; label: string }[] = [
  { value: 'commercial', label: 'Commercial' },
  { value: 'homebrew', label: 'Homebrew' },
];

const STATUSES: { value: 'release' | 'prototype'; label: string }[] = [
  { value: 'release', label: 'Released' },
  { value: 'prototype', label: 'Prototypes & betas' },
];

const HARDWARE_LABELS: Record<string, string> = {
  controller: 'Controller only',
  lightpen: 'Light pen',
  spinner: 'Spinner',
  '3d-imager': '3D Imager',
};

/** What a title needs beside a controller, shown with it. */
const HARDWARE_NOTES: Record<string, string> = {
  lightpen: 'Made for the light pen: plug it in from the Peripherals pane.',
  spinner: 'Tagged for the spinner controller, which is not emulated yet.',
  '3d-imager': 'Made for the 3D Imager, which is not emulated yet.',
};

function categoryLabel(category: string): string {
  return category.replace(/^Demos - /, 'Demos: ');
}

function Detail(props: { game: VectrexTitle; loading: VectrexFile | null; onPlay: (file: VectrexFile) => void }) {
  const byline = () => [props.game.publishers.join(', ') || 'Unknown publisher', props.game.year ?? ''].filter(Boolean).join(', ');
  const facts = () => [
    categoryLabel(props.game.category),
    vectrexOrigin(props.game) === 'homebrew' ? 'Homebrew' : '',
    props.game.status,
  ].filter(Boolean).join(' · ');
  return (
    <div class="library-detail">
      <div class="library-detail-pub">
        <span class="library-detail-pubname">{byline()}</span>
        <span class="library-detail-genre">{facts()}</span>
      </div>
      <LibraryShots library="vectrex" id={props.game.id} title={props.game.title} shots={props.game.shots ?? []} models={['vectrex']} />
      <For each={(props.game.hardware ?? []).filter(tag => HARDWARE_NOTES[tag])}>
        {tag => <div class="library-detail-note">{HARDWARE_NOTES[tag]}</div>}
      </For>
      <Show when={props.game.files.length > 1}>
        <div class="library-dumps">
          <For each={props.game.files}>
            {file => (
              <div class="library-dump" classList={{ bad: file.bad, loading: props.loading === file }} title={file.label || 'Clean dump'} onClick={() => props.onPlay(file)}>
                <span class="library-title">{describeVectrexDump(file)}</span>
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

export function VectrexLibraryBrowser() {
  const [library, setLibrary] = createSignal<VectrexLibrary | null>(null);
  const [query, setQuery] = createSignal('');
  const [error, setError] = createSignal('');
  const [selected, setSelected] = createSignal<VectrexTitle | null>(null);
  const [loading, setLoading] = createSignal<VectrexFile | null>(null);
  const [mounted, setMounted] = createSignal<string>('');
  const [categories, setCategories] = createSignal<Set<string>>(new Set());
  const [origins, setOrigins] = createSignal<Set<VectrexOrigin>>(new Set());
  const [statuses, setStatuses] = createSignal<Set<'release' | 'prototype'>>(new Set());
  const [hardware, setHardware] = createSignal<Set<string>>(new Set());

  onMount(async () => {
    try { setLibrary(await fetchLibrary<VectrexLibrary>('vectrex')); }
    catch { setError('Could not load the Vectrex software library.'); }
  });

  const games = () => library()?.titles ?? [];

  const categoryList = createMemo(() => {
    const present = new Set(games().map(game => game.category));
    const known = CATEGORY_ORDER.filter(category => present.has(category));
    const extra = [...present].filter(category => !CATEGORY_ORDER.includes(category)).sort();
    return [...known, ...extra];
  });

  const hardwareList = createMemo(() => {
    const tags = new Set(games().flatMap(game => game.hardware ?? []));
    return ['controller', ...[...tags].sort()];
  });

  const filters = createMemo<VectrexFilters>(() => ({
    categories: categories(), origins: origins(), status: statuses(), hardware: hardware(),
  }));

  const filterCount = () => categories().size + origins().size + statuses().size + hardware().size;

  const filtered = createMemo(() => {
    const parsed = parseLibraryQuery(query());
    const active = filters();
    return games().filter(game => matchesVectrexGame(game, parsed, active));
  });

  function group<T extends string>(heading: string, prefix: string, options: { value: T; label: string }[], chosen: Set<T>): MenuItem[] {
    return [
      { value: `_${prefix}`, label: heading, heading: true },
      ...options.map(option => ({ value: `${prefix}:${option.value}`, label: option.label, checked: chosen.has(option.value) })),
    ];
  }

  const filterItems = createMemo<MenuItem[]>(() => [
    ...group('Category', 'category', categoryList().map(value => ({ value, label: categoryLabel(value) })), categories()),
    { value: '_separator1', label: '', separator: true },
    ...group('Origin', 'origin', ORIGINS, origins()),
    { value: '_separator2', label: '', separator: true },
    ...group('Status', 'status', STATUSES, statuses()),
    { value: '_separator3', label: '', separator: true },
    ...group('Hardware', 'hardware', hardwareList().map(value => ({ value, label: HARDWARE_LABELS[value] ?? value })), hardware()),
  ]);

  function toggle<T>(get: () => Set<T>, set: (next: Set<T>) => void, value: T): void {
    const next = new Set(get());
    if (next.has(value)) next.delete(value);
    else next.add(value);
    set(next);
  }

  function toggleFilter(item: string): void {
    const separator = item.indexOf(':');
    if (separator < 0) return;
    const facet = item.slice(0, separator);
    const value = item.slice(separator + 1);
    if (facet === 'category') toggle(categories, setCategories, value);
    else if (facet === 'origin') toggle(origins, setOrigins, value as VectrexOrigin);
    else if (facet === 'status') toggle(statuses, setStatuses, value as 'release' | 'prototype');
    else if (facet === 'hardware') toggle(hardware, setHardware, value);
  }

  async function play(game: VectrexTitle, file: VectrexFile = game.files[0]): Promise<void> {
    const sources = library()?.sources;
    if (loading() || !file || !sources) return;
    setLoading(file);
    setError('');
    try {
      const image = await downloadLibraryFile(file, sources, VECTREX_IMAGE_EXTENSIONS);
      await loadFile(image, vectrexCartFileName(game, file));
      setMounted(file.crc32);
    } catch {
      setError(`Could not download "${game.title}".`);
    } finally { setLoading(null); }
  }

  const isMounted = (game: VectrexTitle) => game.files.some(file => file.crc32 === mounted());
  const isLoading = (game: VectrexTitle) => game.files.some(file => file === loading());

  return (
    <div class="library-browser">
      <div class="library-search">
        <div class="library-search-field">
          <input class="library-search-input" type="search" placeholder="Search Vectrex software…" value={query()} onInput={event => setQuery(event.currentTarget.value)} />
          <Show when={query()}><button class="library-search-clear" onClick={() => setQuery('')} aria-label="Clear search">×</button></Show>
        </div>
        <Show when={library()}>
          <div class="library-search-menu" classList={{ active: filterCount() > 0 }}>
            <DropDownMenuButton size="sm" icon={<HiOutlineFunnel />} title="Filter software" items={filterItems()} onSelect={toggleFilter} />
          </div>
        </Show>
      </div>
      <Show when={error()}><div class="library-status library-error">{error()}</div></Show>
      <Show when={library()} fallback={<Show when={!error()}><div class="library-status">Loading the library…</div></Show>}>
        <Show when={!query() && filterCount() === 0}><LibraryProviderNotice provider={library()?.provider} /></Show>
        <div class="library-status">{filtered().length === games().length ? `${games().length} titles` : `${filtered().length} of ${games().length} titles`}</div>
        <div class="library-list">
          <For each={filtered()} fallback={<div class="library-status">No matches.</div>}>
            {game => (
              <div class="library-entry">
                <div
                  class="library-row"
                  classList={{ selected: selected() === game, loading: isLoading(game), mounted: isMounted(game) && selected() !== game }}
                  title={game.publishers.join(', ')}
                  onClick={() => setSelected(selected() === game ? null : game)}
                >
                  <span class="library-title">{game.title}</span>
                  <span class="library-meta">{game.year ?? ''}</span>
                  <span class="library-play" title="Play" onClick={event => { event.stopPropagation(); void play(game); }}>
                    <Show when={isLoading(game)} fallback={<HiOutlinePlay />}><span class="library-spinner" /></Show>
                  </span>
                </div>
                <Show when={selected() === game}>
                  <Detail game={game} loading={loading()} onPlay={file => void play(game, file)} />
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
