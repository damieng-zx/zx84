/**
 * Every licence and notice for the third-party work in zx84, from the App menu.
 * They ask to travel with each copy of the app, so they are shown here and not
 * only kept in the repository. The list is THIRD_PARTY.md itself.
 */

import { createEffect, createResource, createSignal, For, Match, onCleanup, Show, Switch } from 'solid-js';
import { type Block, type NoticeGroup, parseNotices, type Span } from '@/ui/notices.ts';

export const REPO_URL = 'https://github.com/damieng-zx/zx84';

const [licencesOpen, setLicencesOpen] = createSignal(false);

export function openLicences(): void {
  setLicencesOpen(true);
}

/** Loaded when first opened, as they are longer than most of the app's text. */
async function loadNotices(): Promise<NoticeGroup[]> {
  const thirdParty = await import('../../../THIRD_PARTY.md?raw');
  return parseNotices(thirdParty.default, `${REPO_URL}/blob/main/`);
}

function Link(props: { href: string; text: string }) {
  return <a href={props.href} target="_blank" rel="noopener noreferrer">{props.text}</a>;
}

function Spans(props: { spans: Span[] }) {
  return (
    <For each={props.spans}>{(s) => (
      <Switch fallback={s.text}>
        <Match when={s.kind === 'code'}><code>{s.text}</code></Match>
        <Match when={s.kind === 'bold'}><strong>{s.text}</strong></Match>
        <Match when={s.kind === 'link' && s}>{(l) => <Link href={l().href} text={l().text} />}</Match>
      </Switch>
    )}</For>
  );
}

function Blocks(props: { blocks: Block[] }) {
  return (
    <For each={props.blocks}>{(b) => (
      <Switch>
        <Match when={b.kind === 'text' && b}>{(t) => <p><Spans spans={t().spans} /></p>}</Match>
        <Match when={b.kind === 'list' && b}>{(l) =>
          <ul><For each={l().items}>{(i) => <li><Spans spans={i} /></li>}</For></ul>
        }</Match>
        <Match when={b.kind === 'pre' && b}>{(p) => <pre>{p().text}</pre>}</Match>
      </Switch>
    )}</For>
  );
}

function Licences() {
  const [groups] = createResource(loadNotices);
  const close = () => setLicencesOpen(false);

  createEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    onCleanup(() => document.removeEventListener('keydown', onKey));
  });

  return (
    <>
      <div class="changelog-backdrop" onClick={close} />
      <div class="licences-overlay" role="dialog" aria-label="Licences">
        <button class="licences-close" title="Close" aria-label="Close" onClick={close}>×</button>
        <h2>Licences</h2>
        <p>
          ZX84 is copyright © 2025-2026 Damien Guard, under the MIT licence. It also uses the work
          below, each part under the licence shown beside it. The source of all of it is
          at <Link href={REPO_URL} text="github.com/damieng-zx/zx84" />.
        </p>
        <Show when={!groups.error} fallback={
          <p>The list could not be loaded. It is in THIRD_PARTY.md at the address above.</p>
        }>
          <Show when={groups()} fallback={<p>Loading…</p>}>
            {(all) => <For each={all()}>{(group) => (
              <section>
                <h3>{group.title}</h3>
                <Blocks blocks={group.intro} />
                <For each={group.notices}>{(n) => (
                  <details>
                    <summary>{n.name}<span class="licences-kind">{n.licence}</span></summary>
                    <Blocks blocks={n.blocks} />
                  </details>
                )}</For>
              </section>
            )}</For>}
          </Show>
        </Show>
      </div>
    </>
  );
}

export function LicencesOverlay() {
  return <Show when={licencesOpen()}><Licences /></Show>;
}
