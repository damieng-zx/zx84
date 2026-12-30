import { createMemo, createSignal, For, onMount, Show } from 'solid-js';
import { HiOutlineFunnel, HiOutlinePlay } from 'solid-icons/hi';
import { DropDownMenuButton, type MenuItem } from '@/ui/components/DropDownMenuButton.tsx';
import { parseLibraryQuery } from '@/library/catalog.ts';
import {
  fetchTi99Catalog, matchesTi99Title, resolveTi99Titles, ti99FileUrl, ti99Items, type Ti99Item, type Ti99Media,
  type Ti99Title,
} from '@/library/ti99-catalog.ts';
import { loadFile } from '@/shell/media.ts';

type Origin = 'commercial' | 'free';

const MEDIA: readonly { value: Ti99Media; label: string }[] = [
  { value: 'cartridge', label: 'Cartridges' }, { value: 'disk', label: 'Disks' },
];
const ORIGINS: readonly { value: Origin; label: string }[] = [
  { value: 'commercial', label: 'Commercial' }, { value: 'free', label: 'Public domain & shareware' },
];

function Detail(props: { entry: Ti99Title; loading: Ti99Item | null; items: readonly Ti99Item[]; onPlay: (item: Ti99Item) => void }) {
  const byline = () => [props.entry.publishers.join(', ') || 'Unknown publisher', props.entry.year ?? ''].filter(Boolean).join(', ');
  return (
    <div class="library-detail">
      <div class="library-detail-pub">
        <span class="library-detail-pubname">{byline()}</span>
        <span class="library-detail-genre">{props.entry.media === 'disk' ? 'Disk' : 'Cartridge'}</span>
      </div>
      <Show when={props.entry.media === 'disk'}>
        <div class="library-detail-note">Goes in drive 1. A disk with a LOAD program starts by itself while Extended BASIC is in the cartridge port. For one without, pick the cartridge it needs from the console's menu.</div>
      </Show>
      <Show when={props.items.length > 1 || props.items[0]?.label.startsWith('needs')}>
        <div class="library-dumps">
          <For each={props.items}>
            {item => (
              <div class="library-dump" classList={{ bad: item.bad, loading: props.loading === item }} onClick={() => props.onPlay(item)}>
                <span class="library-title">{item.label}</span>
                <span class="library-play">
                  <Show when={props.loading === item} fallback={<HiOutlinePlay />}><span class="library-spinner" /></Show>
                </span>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

export function Ti99LibraryBrowser() {
  const [entries, setEntries] = createSignal<readonly { entry: Ti99Title; items: readonly Ti99Item[] }[] | null>(null);
  const [query, setQuery] = createSignal('');
  const [error, setError] = createSignal('');
  const [selected, setSelected] = createSignal<Ti99Title | null>(null);
  const [loading, setLoading] = createSignal<Ti99Item | null>(null);
  const [mounted, setMounted] = createSignal<Ti99Item | null>(null);
  const [media, setMedia] = createSignal<ReadonlySet<Ti99Media>>(new Set());
  const [origins, setOrigins] = createSignal<ReadonlySet<Origin>>(new Set());

  onMount(async () => {
    try { setEntries(resolveTi99Titles(await fetchTi99Catalog()).map(entry => ({ entry, items: ti99Items(entry) }))); }
    catch { setError('Could not load the TI-99/4A software catalogue.'); }
  });

  const filtered = createMemo(() => {
    const parsed = parseLibraryQuery(query());
    const filters = { media: media(), origins: origins() };
    return (entries() ?? []).filter(({ entry }) => matchesTi99Title(entry, parsed, filters));
  });
  const total = () => entries()?.length ?? 0;

  const filterItems = createMemo<MenuItem[]>(() => [
    { value: '_media', label: 'Media', heading: true },
    ...MEDIA.map(({ value, label }) => ({ value: `media:${value}`, label, checked: media().has(value) })),
    { value: '_separator', label: '', separator: true },
    { value: '_origin', label: 'Origin', heading: true },
    ...ORIGINS.map(({ value, label }) => ({ value: `origin:${value}`, label, checked: origins().has(value) })),
  ]);
  const flipped = <T,>(set: ReadonlySet<T>, value: T): ReadonlySet<T> =>
    (set.has(value) ? new Set([...set].filter(v => v !== value)) : new Set([...set, value]));
  function toggleFilter(item: string): void {
    const [facet, value] = item.split(':');
    if (facet === 'media') setMedia(flipped(media(), value as Ti99Media));
    else if (facet === 'origin') setOrigins(flipped(origins(), value as Origin));
  }

  async function play(entry: Ti99Title, item: Ti99Item): Promise<void> {
    if (loading()) return;
    setLoading(item);
    setError('');
    try {
      const files = await Promise.all(item.names.map(async (name) => {
        const response = await fetch(ti99FileUrl(entry.media, name));
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return { name: `${name}.zip`, data: new Uint8Array(await response.arrayBuffer()) };
      }));
      // The chips of one cartridge: each joins the one before it.
      for (const file of files) await loadFile(file.data, file.name, undefined, { autoBoot: true });
      setMounted(item);
    } catch {
      setError(`Could not download "${entry.title}" from archive.org.`);
    } finally { setLoading(null); }
  }

  return (
    <div class="library-browser">
      <div class="library-search">
        <div class="library-search-field">
          <input class="library-search-input" type="search" placeholder="Search TI-99/4A software…" value={query()} onInput={event => setQuery(event.currentTarget.value)} />
          <Show when={query()}><button class="library-search-clear" onClick={() => setQuery('')} aria-label="Clear search">×</button></Show>
        </div>
        <Show when={entries()}>
          <div class="library-search-menu" classList={{ active: media().size + origins().size > 0 }}>
            <DropDownMenuButton size="sm" icon={<HiOutlineFunnel />} title="Filter software" items={filterItems()} onSelect={toggleFilter} />
          </div>
        </Show>
      </div>
      <Show when={error()}><div class="library-status library-error">{error()}</div></Show>
      <Show when={entries()} fallback={<Show when={!error()}><div class="library-status">Loading the catalogue…</div></Show>}>
        <div class="library-status">{filtered().length === total() ? `${total()} titles` : `${filtered().length} of ${total()} titles`}</div>
        <div class="library-list">
          <For each={filtered()} fallback={<div class="library-status">No matches.</div>}>
            {({ entry, items }) => (
              <div class="library-entry">
                <div
                  class="library-row"
                  classList={{
                    selected: selected() === entry, loading: items.includes(loading()!),
                    mounted: items.includes(mounted()!) && selected() !== entry,
                  }}
                  title={entry.publishers.join(', ')}
                  onClick={() => setSelected(selected() === entry ? null : entry)}
                >
                  <span class="library-title">{entry.title}</span>
                  <span class="library-meta">{entry.year ?? ''}</span>
                  <span class="library-play" title="Load" onClick={event => { event.stopPropagation(); void play(entry, items[0]); }}>
                    <Show when={items.includes(loading()!)} fallback={<HiOutlinePlay />}><span class="library-spinner" /></Show>
                  </span>
                </div>
                <Show when={selected() === entry}>
                  <Detail entry={entry} items={items} loading={loading()} onPlay={item => void play(entry, item)} />
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
