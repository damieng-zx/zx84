import { Show } from 'solid-js';
import type { LibraryProvider } from '@/library/library-source.ts';

/** Who the titles come from, seen until something is searched for. Only for a
 *  library none of whose files zx84 hosts, as its builder makes sure. */
export function LibraryProviderNotice(props: { provider?: LibraryProvider }) {
  return (
    <Show when={props.provider}>
      {provider => (
        <div class="library-provider">
          <strong>Provided by <a href={provider().url} target="_blank" rel="noopener noreferrer">{provider().name}</a></strong>
          <p>zx84 doesn't host these titles. The one you pick downloads from there straight to your browser.</p>
          <p>
            Rights remain with their owners. To have a file removed,{' '}
            <a href={provider().removal} target="_blank" rel="noopener noreferrer">contact {provider().name}</a>.
          </p>
        </div>
      )}
    </Show>
  );
}
