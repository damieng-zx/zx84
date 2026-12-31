import { createSignal, onCleanup, onMount } from 'solid-js';

type Key = { readonly id: string } | { readonly code: string };
const keyId = (key: Key) => 'id' in key ? key.id : key.code;

/** Mirror physical and pointer key activity. Resolve the current machine once
 * per frame and publish a new set only when the highlighted caps change. */
export function useKeyLights<K extends Key, Source>(
  keys: () => readonly K[],
  source: () => Source | null | undefined,
  pressed: (key: K, source: Source) => boolean,
  release: () => void,
): (key: K) => boolean {
  const [lit, setLit] = createSignal<ReadonlySet<string>>(new Set());
  onMount(() => {
    const next = new Set<string>();
    const tick = () => {
      const current = lit();
      const input = source();
      next.clear();
      if (input) for (const key of keys()) if (pressed(key, input)) next.add(keyId(key));
      let changed = current.size !== next.size;
      if (!changed) for (const id of next) if (!current.has(id)) { changed = true; break; }
      if (changed) setLit(new Set(next));
      raf = requestAnimationFrame(tick);
    };
    let raf = requestAnimationFrame(tick);
    onCleanup(() => {
      cancelAnimationFrame(raf);
      release();
    });
  });
  return key => lit().has(keyId(key));
}
