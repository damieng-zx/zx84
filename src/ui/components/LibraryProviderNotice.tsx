import { Show } from 'solid-js';
import type { LibraryProvider } from '@/library/library-source.ts';
import { libraryNotice, persistSetting, setLibraryNotice } from '@/store/settings.ts';

/** Who the titles come from, seen until something is searched for, or until it
 *  is dismissed, which is for every library and for good. Only for a library
 *  none of whose files zx84 hosts, as its builder makes sure. */
export function LibraryProviderNotice(props: { provider?: LibraryProvider }) {
  const dismiss = () => {
    setLibraryNotice(false);
    persistSetting('library-notice', 'off');
  };
  return (
    <Show when={libraryNotice() && props.provider}>
      {provider => (
        <div class="library-provider">
          <button class="library-provider-dismiss" onClick={dismiss} title="Dismiss" aria-label="Dismiss">×</button>
          We do not host these titles. They are downloaded directly from{' '}
          <a href={provider().url} target="_blank" rel="noopener noreferrer">{provider().name}</a>.
          Rights remain with their owners.
        </div>
      )}
    </Show>
  );
}
