import { createMemo, createSignal, For, onMount, Show } from 'solid-js';
import { HiOutlineArrowDownTray, HiOutlineFunnel, HiOutlinePlay } from 'solid-icons/hi';
import { DropDownMenuButton, type MenuItem } from '@/ui/components/DropDownMenuButton.tsx';
import { LibraryProviderNotice } from '@/ui/components/LibraryProviderNotice.tsx';
import { LibraryShots } from '@/ui/components/LibraryShots.tsx';
import { parseLibraryQuery } from '@/library/catalog.ts';
import { downloadLibraryFile, fetchLibrary } from '@/library/library-source.ts';
import { matchesTitle, modelForFile, versionForModel } from '@/library/title-match.ts';
import type { LibraryTitle, TitleFile, TitleLibraryDocument } from '@/library/title-library.ts';
import { switchModel } from '@/shell/lifecycle.ts';
import { currentModel } from '@/state/machine-state.ts';
import type { MachineModel } from '@/models.ts';

interface TitleLibraryOptions<F extends TitleFile> {
  /** The document's name on R2: "memotech". */
  readonly library: string;
  /** What to call the machine: "Memotech". */
  readonly machine: string;
  /** What a file with no label is called, before its number: "Tape". */
  readonly media: string;
  /** Image types to look for inside a downloaded zip. */
  readonly extensions: readonly string[];
  /** The machine's models by name, in the order to show them. */
  readonly models: Readonly<Record<string, string>>;
  /** A title's files are one program made for different models, so its play
   *  button starts the one for the current model and not just the first. */
  readonly versions?: boolean;
  /** Load a downloaded image and start it, on a model it runs on. */
  start(image: Uint8Array, file: F, library: TitleLibraryDocument<F>): Promise<void>;
}

/** The library pane of a machine whose list comes from 8bitdb with a model or
 *  more for each file. */
export function createTitleLibrary<F extends TitleFile>(options: TitleLibraryOptions<F>) {
  const modelNames = Object.keys(options.models);

  function Detail(props: { title: LibraryTitle<F>; loading: F | null; onPlay: (file: F) => void }) {
    const credits = () => [...new Set([props.title.publisher, props.title.developer])].filter(Boolean).join(' / ') || 'Unknown publisher';
    const models = () => modelNames.filter(model => props.title.files.some(file => file.models.includes(model)));
    const notes = () => [...new Set(props.title.files.map(file => file.note))].filter(Boolean);
    return (
      <div class="library-detail">
        <div class="library-detail-pub">
          <span class="library-detail-pubname">{[credits(), props.title.year].filter(Boolean).join(', ')}</span>
          <span class="library-detail-genre">{[props.title.genre, ...(props.title.tags ?? [])].join(' · ')}</span>
        </div>
        <LibraryShots library={options.library} id={props.title.id} title={props.title.title} shots={props.title.shots ?? []} models={modelNames} />
        <Show when={models().length < modelNames.length}>
          <div class="library-detail-note">Runs on the {models().map(model => options.models[model]).join(' and ')}.</div>
        </Show>
        <For each={notes()}>{note => <div class="library-detail-note">{note}</div>}</For>
        <Show when={props.title.files.length > 1}>
          <div class="library-dumps">
            <For each={props.title.files}>
              {(file, index) => (
                <div class="library-dump" classList={{ loading: props.loading === file }} title={file.swap ? `Put ${file.name} in the drive` : file.name} onClick={() => props.onPlay(file)}>
                  <span class="library-title">{file.label ?? `${options.media} ${index() + 1}`}</span>
                  <span class="library-meta">{Math.round([file, ...(file.parts ?? [])].reduce((size, part) => size + part.size, 0) / 1024)}K</span>
                  <span class="library-play">
                    <Show when={props.loading === file} fallback={file.swap ? <HiOutlineArrowDownTray /> : <HiOutlinePlay />}><span class="library-spinner" /></Show>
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
  const [library, setLibrary] = createSignal<TitleLibraryDocument<F> | null>(null);
  const [query, setQuery] = createSignal('');
  const [error, setError] = createSignal('');
  const [selected, setSelected] = createSignal<LibraryTitle<F> | null>(null);
  const [loading, setLoading] = createSignal<F | null>(null);
  const [mounted, setMounted] = createSignal('');
  const [genres, setGenres] = createSignal<ReadonlySet<string>>(new Set<string>());

  return function TitleLibrary() {
    onMount(async () => {
      if (library()) return;
      setError('');
      try { setLibrary(await fetchLibrary<TitleLibraryDocument<F>>(options.library)); }
      catch { setError(`Could not load the ${options.machine} software library.`); }
    });

    const titles = () => library()?.titles ?? [];
    const filtered = createMemo(() => {
      const parsed = parseLibraryQuery(query());
      return titles().filter(title => matchesTitle(title, parsed, genres()));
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

    const preferred = (title: LibraryTitle<F>) => (options.versions ? versionForModel(title.files, currentModel()) : title.files[0]);

    async function play(title: LibraryTitle<F>, file: F | undefined = preferred(title)): Promise<void> {
      const list = library();
      if (loading() || !file || !list) return;
      setLoading(() => file);
      setError('');
      try {
        const image = await downloadLibraryFile(file, list.sources, options.extensions);
        const model = modelForFile(file, currentModel());
        if (model !== currentModel()) await switchModel(model as MachineModel);
        await options.start(image, file, list);
        setMounted(file.crc32);
      } catch {
        setError(`Could not download "${title.title}".`);
      } finally { setLoading(null); }
    }

    const isMounted = (title: LibraryTitle<F>) => title.files.some(file => file.crc32 === mounted());
    const isLoading = (title: LibraryTitle<F>) => title.files.some(file => file === loading());

    return (
      <div class="library-browser">
        <div class="library-search">
          <div class="library-search-field">
            <input class="library-search-input" type="search" placeholder={`Search ${options.machine} software…`} value={query()} onInput={event => setQuery(event.currentTarget.value)} />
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
                    onClick={() => setSelected(() => (selected() === title ? null : title))}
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
  };
}
