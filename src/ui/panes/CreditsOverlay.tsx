/**
 * The thanks, and every licence and notice for the third-party work in zx84,
 * grouped by machine and opened at the one that is running. The notices ask to
 * travel with each copy of the app, so they are shown here and not only kept in
 * the repository. The lists are the README and THIRD_PARTY.md themselves.
 */

import { createEffect, createResource, createSignal, For, Match, onCleanup, Show, Switch } from 'solid-js';
import { machineDescriptor } from '@/state/machine-caps.ts';
import {
  type Block, CREDITS_HEADING, mergeCredits, type NoticeGroup, parseNotices, parseThanks, type Span,
} from '@/ui/notices.ts';

export const REPO_URL = 'https://github.com/damieng-zx/zx84';

const [creditsOpen, setCreditsOpen] = createSignal(false);

export function openCredits(): void {
  setCreditsOpen(true);
}

/** Loaded when first opened, as they are longer than most of the app's text. */
async function loadCredits(): Promise<NoticeGroup[]> {
  const [readme, thirdParty] = await Promise.all([
    import('../../../README.md?raw'), import('../../../THIRD_PARTY.md?raw'),
  ]);
  const base = `${REPO_URL}/blob/main/`;
  return mergeCredits(parseThanks(readme.default, base), parseNotices(thirdParty.default, base));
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

function Credits() {
  const [groups] = createResource(loadCredits);
  const heading = CREDITS_HEADING[machineDescriptor().kind];
  let body!: HTMLDivElement;
  // Once it is in the page. scrollIntoView would move the page behind as well.
  const showFirst = (section: HTMLElement) =>
    queueMicrotask(() => { body.scrollTop = section.offsetTop - body.offsetTop; });
  const close = () => setCreditsOpen(false);

  createEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    onCleanup(() => document.removeEventListener('keydown', onKey));
  });

  return (
    <>
      <div class="changelog-backdrop" onClick={close} />
      <div class="credits-overlay" role="dialog" aria-label="Credits and licences">
        <div class="credits-header">
          <h2>Credits and licences</h2>
          <button class="credits-close" title="Close" aria-label="Close" onClick={close}>×</button>
        </div>
        <div class="credits-body" ref={body}>
          <p>
            ZX84 is copyright © 2025-2026 Damien Guard, under the MIT licence. It also uses the work
            below, each part under the licence shown beside it. The source of all of it is
            at <Link href={REPO_URL} text="github.com/damieng-zx/zx84" />.
          </p>
          <Show when={!groups.error} fallback={
            <p>The list could not be loaded. It is in README.md and THIRD_PARTY.md at the address above.</p>
          }>
            <Show when={groups()} fallback={<p>Loading…</p>}>
              {(all) => <For each={all()}>{(group) => (
                <section ref={(el) => { if (group.title === heading) showFirst(el); }}>
                  <h3>{group.title}</h3>
                  <Blocks blocks={group.intro} />
                  <For each={group.notices}>{(n) => (
                    <details>
                      <summary>{n.name}<span class="credits-kind">{n.licence}</span></summary>
                      <Blocks blocks={n.blocks} />
                    </details>
                  )}</For>
                </section>
              )}</For>}
            </Show>
          </Show>
        </div>
      </div>
    </>
  );
}

export function CreditsOverlay() {
  return <Show when={creditsOpen()}><Credits /></Show>;
}
