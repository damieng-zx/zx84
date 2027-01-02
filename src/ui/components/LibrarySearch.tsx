import { Show } from 'solid-js';
import { HiOutlineFunnel } from 'solid-icons/hi';
import { DropDownMenuButton, type MenuItem } from '@/ui/components/DropDownMenuButton.tsx';

interface LibrarySearchProps {
  placeholder: string;
  title?: string;
  query: string;
  onQuery(query: string): void;
  /** How many titles there are; missing until the library is here. */
  total?: number;
  /** How many of them match, or all of them when nothing is asked for. */
  count: number;
  /** The filter menu; missing until there is something to filter. */
  filters?: MenuItem[];
  filterTitle?: string;
  /** A filter is on, so its button is lit. */
  filtering: boolean;
  onFilter(value: string): void;
}

/** A library's search box, with the number of titles in it, and its filter
 *  button. They line up with the Load and Save buttons above them. */
export function LibrarySearch(props: LibrarySearchProps) {
  const counted = () => (props.count === props.total ? '' : `${props.count.toLocaleString()} of `) + `${props.total?.toLocaleString()} titles`;
  return (
    <div class="library-search">
      <div class="library-search-field">
        <input class="library-search-input" type="search" placeholder={props.placeholder} title={props.title} value={props.query} onInput={event => props.onQuery(event.currentTarget.value)} />
        <Show when={props.query}>
          <button class="library-search-clear" onClick={() => props.onQuery('')} title="Clear search" aria-label="Clear search">×</button>
        </Show>
        <Show when={props.total !== undefined}>
          <span class="library-search-count" title={counted()}>{props.count.toLocaleString()}</span>
        </Show>
      </div>
      <Show when={props.filters}>
        {filters => (
          <div class="library-search-menu" classList={{ active: props.filtering }}>
            <DropDownMenuButton size="sm" icon={<HiOutlineFunnel />} title={props.filterTitle ?? 'Filter software'} items={filters()} onSelect={props.onFilter} />
          </div>
        )}
      </Show>
    </div>
  );
}
