import { createMemo, createSignal, createEffect, onMount, onCleanup, Show, For } from 'solid-js';
import { HiOutlineFunnel, HiOutlinePlay, HiOutlineXMark } from 'solid-icons/hi';
import { DropDownMenuButton, type MenuItem } from '@/ui/components/DropDownMenuButton.tsx';
import { loadFile, ejectDisk, ejectCartridge } from '@/shell/media.ts';
import { switchModel, autoBootLoad } from '@/shell/lifecycle.ts';
import { setStatus } from '@/shell/context.ts';
import * as settings from '@/store/settings.ts';
import { currentModel, cartridgeName } from '@/state/machine-state.ts';
import { isPentagonClass, isScorpionClass, isTimexClass, type MachineModel } from '@/models.ts';
import { tapeName } from '@/state/tape-state.ts';
import { currentDiskName } from '@/state/disk-state.ts';
import {
  fetchCatalog, fileUrls, basename, resolveGame, parseLibraryQuery, planLoad, applyFilters, languageCounts, peripheralMenu, pickScreen,
  UNKNOWN_LANGUAGE, type Game, type LibraryFilters, type LibraryFormat, type LibraryMachine,
} from '@/library/catalog.ts';
import { nameMatches } from '@/library/name-match.ts';
import { languageFlag } from '@/library/zxdb-languages.ts';
import { renderScreenToCanvas } from '@/machines/spectrum/screen-to-canvas.ts';
import {
  catalog, setCatalog, query, setQuery,
  libraryLoading, setLibraryLoading, libraryError, setLibraryError,
  loadingGame, setLoadingGame, mounted, setMounted,
  genreFilter, toggleGenreFilter, toggleGenreGroup,
  formatFilter, toggleFormatFilter, toggleFormatGroup,
  machineFilter, toggleMachineFilter, toggleMachineGroup,
  languageFilter, toggleLanguageGroup,
  peripheralFilter, togglePeripheralGroup,
} from '@/state/library-state.ts';

const FORMAT_OPTIONS: { format: LibraryFormat; label: string }[] = [
  { format: 'tape', label: 'Tape' },
  { format: 'plus3-disk', label: '+3 Disk' },
  { format: 'mgt-disk', label: 'MGT Disk' },
  { format: 'beta-disk', label: 'Beta Disk' },
  { format: 'snapshot', label: 'Snapshot' },
  { format: 'rom', label: 'ROM' },
  { format: 'microdrive', label: 'Microdrive' },
];

const MACHINE_OPTIONS: { machine: LibraryMachine; label: string }[] = [
  { machine: '16', label: '16K' },
  { machine: '48', label: '48K' },
  { machine: '128', label: '128K' },
  { machine: '+3', label: '+3' },
];

/** The Machine filter options on offer: the four Sinclair ones always, plus
 *  Pentagon / Scorpion while running that machine and both Timexes on either (or
 *  while one is still ticked, so a persisted choice can always be unticked after
 *  switching away). */
function machineOptions(model: MachineModel, selected: ReadonlySet<LibraryMachine>): { machine: LibraryMachine; label: string }[] {
  const options = [...MACHINE_OPTIONS];
  if (isPentagonClass(model) || selected.has('pentagon')) options.push({ machine: 'pentagon', label: 'Pentagon' });
  if (isScorpionClass(model) || selected.has('scorpion')) options.push({ machine: 'scorpion', label: 'Scorpion' });
  if (isTimexClass(model) || selected.has('tc2048')) options.push({ machine: 'tc2048', label: 'TC2048' });
  if (isTimexClass(model) || selected.has('ts2068')) options.push({ machine: 'ts2068', label: 'Timex 2068' });
  return options;
}

/** Languages with fewer titles than this go in the Language filter's "Other" submenu. */
const COMMON_LANGUAGE_TITLES = 100;

/** A menu item standing for all of `members`: ticked when every one of them is on,
 *  and a dash when some are. */
function groupItem(
  value: string, label: string, members: readonly string[], on: ReadonlySet<string>, children: MenuItem[],
): MenuItem {
  const count = members.filter(m => on.has(m)).length;
  return { value, label, checked: count === members.length, indeterminate: count > 0 && count < members.length, children };
}

/** Fetch the first URL that returns 2xx; falls through to the next on error. */
async function fetchFirst(urls: string[]): Promise<Uint8Array> {
  let lastErr: unknown = new Error('No URL to fetch');
  for (const url of urls) {
    try {
      const resp = await fetch(url);
      if (resp.ok) return new Uint8Array(await resp.arrayBuffer());
      lastErr = new Error(`HTTP ${resp.status}`);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

// Cap rendered rows — the catalog holds tens of thousands of entries, far more
// than is useful (or performant) to render at once. Users narrow via search.
const RESULT_LIMIT = 500;

// Third (top) level of the genre filter. ZXDB top-level prefixes ("Arcade
// Game", "Utility", "Demoscene", …) are bucketed into a handful of broad
// super-categories, in this display order. Any prefix not listed here falls
// into a trailing "Other" bucket so new catalog genres never silently vanish.
const SUPER_CATEGORIES: { name: string; prefixes: string[] }[] = [
  { name: 'Games', prefixes: ['Adventure Game', 'Arcade Game', 'Casual Game', 'Game', 'Puzzle Game', 'Sport Game', 'Strategy Game'] },
  { name: 'Serious', prefixes: ['Emulator', 'General', 'Programming', 'Utility'] },
  { name: 'Fan', prefixes: ['Advertising', 'Animation', 'Demoscene', 'E-Book', 'Electronic Magazine', 'Tech Demo'] },
  { name: 'Compilations', prefixes: ['Box Set', 'Compilation', 'Covertape'] },
];

/** The ": "-prefix of a genre string ("Arcade Game: Action" → "Arcade Game"). */
function genrePrefix(g: string): string {
  const i = g.indexOf(': ');
  return i >= 0 ? g.slice(0, i) : g;
}

/** Expanded detail row: screenshot — a native .scr decoded to canvas, or a
 *  raster in-game/loading image (.gif/.png/.jpg) shown as-is — with the
 *  publisher name below it. */
function GameDetail(props: { game: Game }) {
  let canvasRef: HTMLCanvasElement | undefined;
  const picked = pickScreen(props.game);
  const [shot, setShot] = createSignal<'none' | 'loading' | 'canvas' | 'image' | 'error'>(
    picked ? 'loading' : 'none',
  );
  const [imgUrl, setImgUrl] = createSignal('');

  onMount(async () => {
    if (!picked) return;
    const screen = picked.link;
    try {
      const data = await fetchFirst(fileUrls(screen));
      if (picked.kind !== 'image') {
        setShot(canvasRef && renderScreenToCanvas(data, canvasRef, 'basic', picked.kind) ? 'canvas' : 'error');
      } else {
        // Raster screenshot — wrap the bytes in a blob URL for an <img>. Type it
        // by extension so the browser decodes it without content sniffing.
        const l = screen.toLowerCase();
        const mime = l.endsWith('.gif') ? 'image/gif' : l.endsWith('.png') ? 'image/png' : 'image/jpeg';
        setImgUrl(URL.createObjectURL(new Blob([data as unknown as BlobPart], { type: mime })));
        setShot('image');
      }
    } catch {
      setShot('error');
    }
  });

  // Free the blob URL when the detail row collapses.
  onCleanup(() => { if (imgUrl()) URL.revokeObjectURL(imgUrl()); });

  return (
    <div class="library-detail">
      <div class="library-detail-pub">
        <span class="library-detail-pubname">{props.game.publisher}{props.game.year !== null ? ` (${props.game.year})` : ''}</span>
        <Show when={props.game.genre}>
          <span class="library-detail-genre">{genrePrefix(props.game.genre)}</span>
        </Show>
      </div>
      <Show when={props.game.peripherals.length > 0}>
        <div class="library-detail-note">Works with: {props.game.peripherals.join(', ')}</div>
      </Show>
      <div class="library-shot">
        <canvas ref={canvasRef} class="library-shot-canvas" classList={{ hidden: shot() !== 'canvas' }} />
        <Show when={shot() === 'image'}>
          <img class="library-shot-canvas" src={imgUrl()} alt={`${props.game.title} screen`} />
        </Show>
        <Show when={shot() !== 'canvas' && shot() !== 'image'}>
          <div class="library-shot-empty">{shot() === 'loading' ? 'Loading…' : 'No screenshot'}</div>
        </Show>
      </div>
    </div>
  );
}

/** The software library browser — search box, genre filter, results list and
 *  expandable detail. Embedded in the Load/Save pane, toggled by its Library
 *  button (it has no Pane chrome of its own). */
export function LibraryBrowser() {
  const [selected, setSelected] = createSignal<Game | null>(null);

  // Resolve the compact entries once, when the catalog arrives.
  const games = createMemo<Game[]>(() => {
    const cat = catalog();
    return cat ? cat.games.map(g => resolveGame(g, cat)) : [];
  });

  // The languages on offer, split into the common ones and the rest. None with a
  // catalog that predates them, which must not have a saved choice hide it all.
  const languages = createMemo(() => {
    const counts = catalog()?.languages ? languageCounts(games()) : [];
    const isCommon = (o: { language: string; titles: number }) => o.language === UNKNOWN_LANGUAGE || o.titles >= COMMON_LANGUAGE_TITLES;
    return {
      all: counts.map(o => o.language),
      common: counts.filter(isCommon).map(o => o.language),
      other: counts.filter(o => !isCommon(o)).map(o => o.language),
    };
  });

  const peripherals = createMemo(() => peripheralMenu(catalog()));
  const peripheralNames = () => peripherals().flatMap(p => p.names);

  const filters = createMemo<LibraryFilters>(() => ({
    languages: catalog()?.languages ? languageFilter() : new Set<string>(),
    formats: formatFilter(),
    machines: machineFilter(),
    // A saved name that this catalog does not have must not hide everything.
    peripherals: new Set(peripheralNames().filter(name => peripheralFilter().has(name))),
  }));

  // True when any filter (genre or one of `filters`) is set — highlights
  // the funnel icon so the borderless in-box control still signals it's engaged.
  const filtersActive = createMemo(() => {
    return genreFilter().size > 0 || Object.values(filters()).some(set => set.size > 0);
  });

  // Active when any constraint is set: free text, year:/publisher: tokens, or a
  // filter from the menu. Inactive → the list shows nothing (just
  // the search box).
  const isActive = createMemo(() => {
    const { text, negTerms, yearMin, yearMax, publisher } = parseLibraryQuery(query());
    return text !== '' || negTerms.length > 0 || yearMin !== null || yearMax !== null || publisher !== '' || filtersActive();
  });

  // Positive title text + `-word` exclusions + year:/publisher: tokens + genre +
  // the menu's other filters, capped for render perf.
  const filtered = createMemo<Game[]>(() => {
    const { text, negTerms, yearMin, yearMax, publisher } = parseLibraryQuery(query());
    const genres = genreFilter();
    const menuFilters = filters();
    const hasYear = yearMin !== null || yearMax !== null;
    if (!isActive()) return [];
    const out: Game[] = [];
    for (const g of games()) {
      if (text && !nameMatches(g.title, text)) continue;
      if (negTerms.some(n => nameMatches(g.title, n))) continue;
      if (hasYear && (g.year === null || (yearMin !== null && g.year < yearMin) || (yearMax !== null && g.year > yearMax))) continue;
      if (publisher && !nameMatches(g.publisher, publisher)) continue;
      if (genres.size > 0 && !genres.has(g.genre)) continue;
      if (!applyFilters(g, menuFilters)) continue;
      out.push(g);
      if (out.length >= RESULT_LIMIT) break;
    }
    return out;
  });

  // Language filter: the common languages, then an "Other" flyout of the rest.
  function languageItems(): MenuItem[] {
    const { all, common, other } = languages();
    if (all.length === 0) return [];
    const sel = languageFilter();
    const leaf = (language: string): MenuItem => ({
      value: `lang:${language}`, label: language === UNKNOWN_LANGUAGE ? 'Unknown' : language, checked: sel.has(language),
      flag: languageFlag(language),
    });
    const children = common.map(leaf);
    if (other.length) children.push(groupItem('langother', 'Other', other, sel, other.map(leaf)));
    return [groupItem('langgrp', 'Language', all, sel, children)];
  }

  // Peripheral filter: the kinds of peripheral, each with a flyout of its devices.
  function peripheralItems(): MenuItem[] {
    if (peripherals().length === 0) return [];
    const sel = peripheralFilter();
    const children = peripherals().map(({ group, names }) => groupItem(`periphs:${group}`, group, names, sel,
      names.map(name => ({ value: `periph:${name}`, label: name, checked: sel.has(name) }))));
    return [groupItem('periphgrp', 'Peripheral', peripheralNames(), sel, children)];
  }

  // Genre filter menu — three levels. ZXDB genres are "Category: Sub-type"
  // strings (e.g. "Arcade Game: Action"). The part after ": " is the innermost
  // flyout (sub-type), the part before is the middle category, and categories
  // are bucketed into SUPER_CATEGORIES at the top. Clicking any level toggles
  // the whole subtree under it; hovering drills in. Counts roll up so a partly
  // selected branch shows a dash.
  const filterItems = createMemo<MenuItem[]>(() => {
    // Media format and compatible machine filters — always available,
    // independent of the catalog.
    const fmt = formatFilter();
    const reqChildren: MenuItem[] = FORMAT_OPTIONS.map(o => ({
      value: `fmt:${o.format}`, label: o.label, checked: fmt.has(o.format),
    }));
    const reqOn = FORMAT_OPTIONS.filter(o => fmt.has(o.format)).length;
    const selectedMachines = machineFilter();
    const machines = machineOptions(currentModel(), selectedMachines);
    const machineChildren: MenuItem[] = machines.map(o => ({
      value: `machine:${o.machine}`, label: o.label, checked: selectedMachines.has(o.machine),
    }));
    const machineOn = machines.filter(o => selectedMachines.has(o.machine)).length;
    const head: MenuItem[] = [
      {
        value: 'fmtgrp', label: 'Format',
        checked: reqOn === FORMAT_OPTIONS.length,
        indeterminate: reqOn > 0 && reqOn < FORMAT_OPTIONS.length,
        children: reqChildren,
      },
      {
        value: 'machinegrp', label: 'Machine',
        checked: machineOn === machines.length,
        indeterminate: machineOn > 0 && machineOn < machines.length,
        children: machineChildren,
      },
      ...languageItems(),
      ...peripheralItems(),
      { value: '_sep', label: '', separator: true },
      { value: '_genre', label: 'Genre', heading: true },
    ];

    const cat = catalog();
    const sel = genreFilter();
    if (!cat) return head;

    // Second level: group genres by their ": " prefix. `bare` is a genre equal
    // to the prefix with no sub-type (e.g. "Compilation" alongside
    // "Compilation: Games").
    const groups = new Map<string, { bare?: string; subs: { sub: string; value: string }[] }>();
    for (const g of cat.genres) {
      const i = g.indexOf(': ');
      const prefix = i >= 0 ? g.slice(0, i) : g;
      let grp = groups.get(prefix);
      if (!grp) { grp = { subs: [] }; groups.set(prefix, grp); }
      if (i >= 0) grp.subs.push({ sub: g.slice(i + 2), value: g });
      else grp.bare = g;
    }

    // Build the middle-level menu item for one prefix, plus the flat list of
    // genre strings it covers (used to roll counts up to the super-category).
    function buildGroup(prefix: string): { item: MenuItem; members: string[] } {
      const grp = groups.get(prefix)!;
      // No sub-types → a plain checkable genre.
      if (grp.subs.length === 0) {
        return {
          item: { value: `g:${grp.bare}`, label: prefix, checked: sel.has(grp.bare!) },
          members: [grp.bare!],
        };
      }
      const children: MenuItem[] = [];
      const members: string[] = [];
      if (grp.bare) {
        members.push(grp.bare);
        children.push({ value: `g:${grp.bare}`, label: '(general)', checked: sel.has(grp.bare) });
      }
      for (const { sub, value } of grp.subs.sort((a, b) => a.sub.localeCompare(b.sub))) {
        members.push(value);
        children.push({ value: `g:${value}`, label: sub, checked: sel.has(value) });
      }
      const on = members.filter(m => sel.has(m)).length;
      return {
        item: {
          value: `grp:${prefix}`,
          label: prefix,
          checked: on === members.length,
          indeterminate: on > 0 && on < members.length,
          children,
        },
        members,
      };
    }

    // Assign each present prefix to its super-category bucket, in the declared
    // order; unknown prefixes collect into a trailing "Other" bucket.
    const buckets = SUPER_CATEGORIES.map(s => ({ name: s.name, prefixes: [] as string[] }));
    const other: string[] = [];
    for (const prefix of groups.keys()) {
      const idx = SUPER_CATEGORIES.findIndex(s => s.prefixes.includes(prefix));
      if (idx >= 0) buckets[idx].prefixes.push(prefix); else other.push(prefix);
    }
    if (other.length) buckets.push({ name: 'Other', prefixes: other });

    const items: MenuItem[] = [];
    for (const bucket of buckets) {
      const prefixes = bucket.prefixes.sort((a, b) => a.localeCompare(b));
      if (prefixes.length === 0) continue;
      const children: MenuItem[] = [];
      const members: string[] = [];
      for (const prefix of prefixes) {
        const built = buildGroup(prefix);
        children.push(built.item);
        members.push(...built.members);
      }
      const on = members.filter(m => sel.has(m)).length;
      items.push({
        value: `sup:${bucket.name}`,
        label: bucket.name,
        checked: on === members.length,
        indeterminate: on > 0 && on < members.length,
        children,
      });
    }
    return [...head, ...items];
  });

  function onFilterSelect(value: string) {
    if (value === 'fmtgrp') { toggleFormatGroup(); return; }
    if (value.startsWith('fmt:')) { toggleFormatFilter(value.slice(4) as LibraryFormat); return; }
    if (value === 'machinegrp') { toggleMachineGroup(machineOptions(currentModel(), machineFilter()).map(o => o.machine)); return; }
    if (value.startsWith('machine:')) { toggleMachineFilter(value.slice(8) as LibraryMachine); return; }
    if (value === 'langgrp') { toggleLanguageGroup(languages().all); return; }
    if (value === 'langother') { toggleLanguageGroup(languages().other); return; }
    if (value.startsWith('lang:')) { toggleLanguageGroup([value.slice(5)]); return; }
    if (value === 'periphgrp') { togglePeripheralGroup(peripheralNames()); return; }
    if (value.startsWith('periphs:')) { togglePeripheralGroup(peripherals().find(p => p.group === value.slice(8))?.names ?? []); return; }
    if (value.startsWith('periph:')) { togglePeripheralGroup([value.slice(7)]); return; }
    if (value.startsWith('g:')) { toggleGenreFilter(value.slice(2)); return; }
    const cat = catalog();
    if (!cat) return;
    if (value.startsWith('grp:')) {
      const prefix = value.slice(4);
      toggleGenreGroup(cat.genres.filter(g => genrePrefix(g) === prefix));
      return;
    }
    if (value.startsWith('sup:')) {
      const name = value.slice(4);
      const sup = SUPER_CATEGORIES.find(s => s.name === name);
      // Named super → its declared prefixes; "Other" → every prefix that isn't
      // claimed by a named super.
      const inBucket = sup
        ? (g: string) => sup.prefixes.includes(genrePrefix(g))
        : (g: string) => !SUPER_CATEGORIES.some(s => s.prefixes.includes(genrePrefix(g)));
      toggleGenreGroup(cat.genres.filter(inBucket));
    }
  }

  async function ensureCatalog() {
    if (catalog() || libraryLoading()) return;
    setLibraryLoading(true);
    setLibraryError('');
    try {
      setCatalog(await fetchCatalog());
    } catch (err) {
      console.warn('Failed to load game catalog:', err);
      setLibraryError('Could not load the game library catalog.');
    } finally {
      setLibraryLoading(false);
    }
  }

  // Lazy-load the catalog the first time the browser mounts (i.e. is shown).
  onMount(ensureCatalog);

  async function play(game: Game) {
    // The filters pick the files too: under Spanish, a title loads its Spanish tape.
    // (A listed title always matches; the fallback covers a filter changed mid-click.)
    const plan = planLoad(applyFilters(game, filters()) ?? game, currentModel(), formatFilter());
    if (!plan || loadingGame()) return;
    const urls = fileUrls(plan.link);
    if (!urls.length) return;
    // Re-playing the game that is already mounted/active is a Side B /
    // next-part multi-load: the multi-file picker opens as usual (inside
    // loadFile), but we mount the chosen file IN PLACE without resetting —
    // so the running program keeps going and reads the freshly-swapped media.
    // Another file of the same game (a different language) is a new load.
    const remountOnly = mounted()?.game === game && mounted()?.link === plan.link;
    setLoadingGame(game);
    setLibraryError('');
    try {
      const data = await fetchFirst(urls);
      if (plan.peripheral === 'plusd') {
        settings.setPlusDEnabled(true);
        settings.persistSetting('plusd', 'on');
        settings.setInterface1Enabled(false);
        settings.persistSetting('interface1', 'off');
        settings.setBetaDiskEnabled(false);
        settings.persistSetting('betadisk', 'off');
      } else if (plan.peripheral === 'interface1') {
        settings.setInterface1Enabled(true);
        settings.persistSetting('interface1', 'on');
        settings.setPlusDEnabled(false);
        settings.persistSetting('plusd', 'off');
        settings.setBetaDiskEnabled(false);
        settings.persistSetting('betadisk', 'off');
      }
      // Switch to the model this load needs (if any), mount the media, then
      // reset + kick the loader (Enter on the 128K/+3 menu, or 48K ROM jump) —
      // unless this is an in-place remount, where we mount and leave the
      // machine running. (An active game already runs on the right model, so
      // the model-switch guard below never trips in the remount case.)
      if (plan.target !== currentModel() || plan.peripheral) await switchModel(plan.target);
      // A cartridge left in the slot starts instead of the new title: take it out. (A new
      // cartridge replaces it.)
      if (!remountOnly && plan.boot !== 'rom' && cartridgeName()) ejectCartridge();
      await loadFile(data, basename(plan.link));
      // A snapshot restores running state itself, and a ROM cartridge self-boots
      // on insert (loadFile's .rom routing already resets+starts the machine) —
      // neither needs a loader kick, and neither should eject a mounted disk.
      const isSnapshot = plan.boot === 'snapshot';
      const isRom = plan.boot === 'rom';
      // A Beta disk is a peripheral mount too; it differs only in being booted.
      const isPeripheral = plan.boot === 'peripheral' || plan.boot === 'trdos' || plan.boot === 'plusd';
      // A tape-only game on a +3/+2A must not find a disk in A: — the boot
      // menu's Loader boots the disk in preference to the tape. Eject any
      // mounted disk so the Loader falls through to the cassette loader.
      if (!remountOnly && !isSnapshot && !isRom && !isPeripheral && plan.kind !== 'plus3-disk' && currentDiskName()) ejectDisk(0);
      // Capture the mounted media name before the boot reset so the row stays
      // highlighted until it's ejected or replaced.
      if (isRom) {
        setMounted({ game, link: plan.link, name: cartridgeName(), kind: 'rom' });
      } else if (!isSnapshot && !isPeripheral) {
        const kind = plan.kind === 'plus3-disk' ? 'disk' : 'tape';
        setMounted({ game, link: plan.link, name: kind === 'disk' ? currentDiskName() : tapeName(), kind });
      } else {
        setMounted(null);
      }
      // Report the mounted media by kind and filename, overriding the media
      // manager's default "…loaded" message.
      const source = plan.kind === 'plus3-disk' ? '+3 disk' : plan.kind === 'mgt-disk' ? 'MGT disk' : plan.kind === 'beta-disk' ? 'Beta disk' : plan.kind;
      setStatus(`Loaded ${source} ${basename(plan.link)}`);
      // A +D disk is booted by typing RUN once the editor is up, and a Beta disk
      // by RANDOMIZE USR 15616 and RUN (autoBootLoad, which resets first);
      // Interface 1 cartridges remain mounted for the program's own LOAD * command.
      if (!remountOnly && plan.boot !== 'snapshot' && plan.boot !== 'rom' && plan.boot !== 'peripheral') autoBootLoad(plan.boot);
    } catch (err) {
      console.warn(`Failed to load "${game.title}":`, err);
      setLibraryError(`Could not download "${game.title}".`);
    } finally {
      setLoadingGame(null);
    }
  }

  // Clear the "mounted" highlight once that tape/disk/cartridge is ejected or replaced.
  createEffect(() => {
    const m = mounted();
    if (!m) return;
    const live = m.kind === 'disk' ? currentDiskName() : m.kind === 'rom' ? cartridgeName() : tapeName();
    if (live !== m.name) setMounted(null);
  });

  return (
    <div class="library-browser">
      <div class="library-search">
        <div class="library-search-field">
          <input
            type="search"
            class="library-search-input"
            placeholder="Search software…"
            title="Search by title. Also: -word (exclude), year:1987, year:1983-1989, publisher:ocean"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
          <Show when={query()}>
            <button
              type="button"
              class="library-search-clear"
              title="Clear search"
              aria-label="Clear search"
              onClick={() => setQuery('')}
            >
              {'×'}
            </button>
          </Show>
        </div>
        <div class="library-search-menu" classList={{ active: filtersActive() }}>
          <DropDownMenuButton
            size="sm"
            icon={<HiOutlineFunnel />}
            title="Filter by media format, compatible machine, language, peripheral, or genre"
            items={filterItems()}
            onSelect={onFilterSelect}
          />
        </div>
      </div>

      <Show when={libraryError()}>
        <div class="library-status library-error">{libraryError()}</div>
      </Show>

      <Show when={catalog() && !libraryLoading() && isActive()}>
        <div class="library-list">
          <For each={filtered()} fallback={<div class="library-status">No matches.</div>}>
            {(game) => (
              <div class="library-entry">
                <div
                  class={`library-row${loadingGame() === game ? ' loading' : ''}${mounted()?.game === game ? ' mounted' : ''}${selected() === game ? ' selected' : ''}`}
                  onClick={() => setSelected(selected() === game ? null : game)}
                  title={`${game.title}${game.publisher ? ` — ${game.publisher}` : ''}`}
                >
                  <span class="library-title">
                    {game.title}
                  </span>
                  <a
                    class="library-info"
                    href={`https://spectrumcomputing.co.uk/entry/${game.id}/`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="View on Spectrum Computing"
                    aria-label={`View ${game.title} on Spectrum Computing`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span class="library-info-i">i</span>
                  </a>
                  <Show
                    when={!game.denied}
                    fallback={<span class="library-denied" role="img" title="Distribution denied" aria-label="Distribution denied"><HiOutlineXMark /></span>}
                  >
                    <span
                      class="library-play"
                      title={loadingGame() === game ? 'Requesting file…' : 'Load'}
                      onClick={(e) => { e.stopPropagation(); play(game); }}
                    >
                      <Show when={loadingGame() === game} fallback={<HiOutlinePlay />}>
                        <span class="library-spinner" />
                      </Show>
                    </span>
                  </Show>
                </div>
                <Show when={selected() === game}>
                  <GameDetail game={game} />
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
