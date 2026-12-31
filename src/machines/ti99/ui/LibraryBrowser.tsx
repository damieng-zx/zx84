import { createMemo, createSignal, For, onMount, Show } from 'solid-js';
import { HiOutlineFunnel, HiOutlinePlay } from 'solid-icons/hi';
import { DropDownMenuButton, type MenuItem } from '@/ui/components/DropDownMenuButton.tsx';
import { LibraryProviderNotice } from '@/ui/components/LibraryProviderNotice.tsx';
import { LibraryShots } from '@/ui/components/LibraryShots.tsx';
import { parseLibraryQuery } from '@/library/catalog.ts';
import { downloadLibraryFile, fetchLibrary } from '@/library/library-source.ts';
import {
  matchesTi99Title, TI99_IMAGE_EXTENSIONS,
  type Ti99File, type Ti99Library, type Ti99Media, type Ti99Origin, type Ti99Title,
} from '@/library/ti99-library.ts';
import { diskCartridge, EXTENDED_BASIC_ID } from '@/machines/ti99/disk-cartridges.ts';
import { loadFile, setTi99Cartridge } from '@/shell/media.ts';
import { ti99Cartridge } from '@/store/settings.ts';

const MEDIA: readonly { value: Ti99Media; label: string }[] = [
  { value: 'cartridge', label: 'Cartridges' }, { value: 'disk', label: 'Disks' },
];
const ORIGINS: readonly { value: Ti99Origin; label: string }[] = [
  { value: 'commercial', label: 'Commercial' }, { value: 'free', label: 'Public domain & shareware' },
];

const fileLabel = (file: Ti99File) => file.label ?? 'Clean dump';

/** Which cartridge goes in with a title's disks, and whether they start. */
function diskNote(title: Ti99Title): string {
  const disks = title.files.filter(file => file.media === 'disk');
  const id = disks.find(file => file.cartridge)?.cartridge;
  const cartridge = diskCartridge(id ?? EXTENDED_BASIC_ID)?.label ?? id;
  const starts = id || disks.some(file => file.start) ? 'and starts it' : 'and starts it if it has a LOAD program';
  return `Puts the disk in drive 1 and the ${cartridge} cartridge in the port, in place of any other, ${starts}.`;
}

function Detail(props: { title: Ti99Title; loading: Ti99File | null; onPlay: (file: Ti99File) => void }) {
  const byline = () => [props.title.publisher ?? 'Unknown publisher', props.title.year].filter(Boolean).join(', ');
  const hasDisk = () => props.title.files.some(file => file.media === 'disk');
  const notes = () => [...new Set(props.title.files.flatMap(file => file.note ?? []))];
  return (
    <div class="library-detail">
      <div class="library-detail-pub">
        <span class="library-detail-pubname">{byline()}</span>
        <span class="library-detail-genre">{[hasDisk() ? 'Disk' : 'Cartridge', props.title.genre].join(' · ')}</span>
      </div>
      <LibraryShots library="ti99" id={props.title.id} title={props.title.title} shots={props.title.shots ?? []} />
      <For each={notes()}>{note => <div class="library-detail-note">{note}</div>}</For>
      <Show when={hasDisk()}>
        <div class="library-detail-note">{diskNote(props.title)}</div>
      </Show>
      <Show when={props.title.files.length > 1 || props.title.files[0].label?.startsWith('Needs')}>
        <div class="library-dumps">
          <For each={props.title.files}>
            {file => (
              <div class="library-dump" classList={{ bad: /bad dump/i.test(fileLabel(file)), loading: props.loading === file }} onClick={() => props.onPlay(file)}>
                <span class="library-title">{fileLabel(file)}</span>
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

export function Ti99LibraryBrowser() {
  const [library, setLibrary] = createSignal<Ti99Library | null>(null);
  const [query, setQuery] = createSignal('');
  const [error, setError] = createSignal('');
  const [selected, setSelected] = createSignal<Ti99Title | null>(null);
  const [loading, setLoading] = createSignal<Ti99File | null>(null);
  const [mounted, setMounted] = createSignal<Ti99File | null>(null);
  const [media, setMedia] = createSignal<ReadonlySet<Ti99Media>>(new Set());
  const [origins, setOrigins] = createSignal<ReadonlySet<Ti99Origin>>(new Set());
  const [genres, setGenres] = createSignal<ReadonlySet<string>>(new Set());

  onMount(async () => {
    try { setLibrary(await fetchLibrary<Ti99Library>('ti99')); }
    catch { setError('Could not load the TI-99/4A software library.'); }
  });

  const titles = () => library()?.titles ?? [];
  const filtered = createMemo(() => {
    const parsed = parseLibraryQuery(query());
    const filters = { media: media(), origins: origins(), genres: genres() };
    return titles().filter(title => matchesTi99Title(title, parsed, filters));
  });

  const filterItems = createMemo<MenuItem[]>(() => [
    { value: '_media', label: 'Media', heading: true },
    ...MEDIA.map(({ value, label }) => ({ value: `media:${value}`, label, checked: media().has(value) })),
    { value: '_separator', label: '', separator: true },
    { value: '_origin', label: 'Origin', heading: true },
    ...ORIGINS.map(({ value, label }) => ({ value: `origin:${value}`, label, checked: origins().has(value) })),
    { value: '_separator2', label: '', separator: true },
    { value: '_genre', label: 'Genre', heading: true },
    ...[...new Set(titles().map(title => title.genre))].sort()
      .map(genre => ({ value: `genre:${genre}`, label: genre, checked: genres().has(genre) })),
  ]);
  const flipped = <T,>(set: ReadonlySet<T>, value: T): ReadonlySet<T> =>
    (set.has(value) ? new Set([...set].filter(v => v !== value)) : new Set([...set, value]));
  function toggleFilter(item: string): void {
    const facet = item.slice(0, item.indexOf(':'));
    const value = item.slice(facet.length + 1); // a genre has a colon of its own
    if (facet === 'media') setMedia(flipped(media(), value as Ti99Media));
    else if (facet === 'origin') setOrigins(flipped(origins(), value as Ti99Origin));
    else if (facet === 'genre') setGenres(flipped(genres(), value));
  }

  async function play(title: Ti99Title, file: Ti99File = title.files[0]): Promise<void> {
    const sources = library()?.sources;
    if (loading() || !sources) return;
    setLoading(file);
    setError('');
    try {
      const images = await Promise.all(file.dumps.map(dump => downloadLibraryFile(dump, sources, TI99_IMAGE_EXTENSIONS)));
      const cartridge = file.cartridge ?? EXTENDED_BASIC_ID;
      if (file.media === 'disk' && ti99Cartridge() !== cartridge) setTi99Cartridge(cartridge);
      // The chips of one cartridge: each joins the one before it.
      for (const [i, image] of images.entries()) {
        await loadFile(image, file.dumps[i].name, undefined, { autoBoot: true, swapCartridge: true, typed: file.start });
      }
      setMounted(file);
    } catch {
      setError(`Could not download "${title.title}" from archive.org.`);
    } finally { setLoading(null); }
  }

  return (
    <div class="library-browser">
      <div class="library-search">
        <div class="library-search-field">
          <input class="library-search-input" type="search" placeholder="Search TI-99/4A software…" value={query()} onInput={event => setQuery(event.currentTarget.value)} />
          <Show when={query()}><button class="library-search-clear" onClick={() => setQuery('')} aria-label="Clear search">×</button></Show>
        </div>
        <Show when={library()}>
          <div class="library-search-menu" classList={{ active: media().size + origins().size + genres().size > 0 }}>
            <DropDownMenuButton size="sm" icon={<HiOutlineFunnel />} title="Filter software" items={filterItems()} onSelect={toggleFilter} />
          </div>
        </Show>
      </div>
      <Show when={error()}><div class="library-status library-error">{error()}</div></Show>
      <Show when={library()} fallback={<Show when={!error()}><div class="library-status">Loading the library…</div></Show>}>
        <Show when={!query() && media().size + origins().size + genres().size === 0}><LibraryProviderNotice provider={library()?.provider} /></Show>
        <div class="library-status">{filtered().length === titles().length ? `${titles().length} titles` : `${filtered().length} of ${titles().length} titles`}</div>
        <div class="library-list">
          <For each={filtered()} fallback={<div class="library-status">No matches.</div>}>
            {title => (
              <div class="library-entry">
                <div
                  class="library-row"
                  classList={{
                    selected: selected() === title, loading: title.files.includes(loading()!),
                    mounted: title.files.includes(mounted()!) && selected() !== title,
                  }}
                  title={title.publisher}
                  onClick={() => setSelected(selected() === title ? null : title)}
                >
                  <span class="library-title">{title.title}</span>
                  <span class="library-meta">{title.year ?? ''}</span>
                  <span class="library-play" title="Load" onClick={event => { event.stopPropagation(); void play(title); }}>
                    <Show when={title.files.includes(loading()!)} fallback={<HiOutlinePlay />}><span class="library-spinner" /></Show>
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
