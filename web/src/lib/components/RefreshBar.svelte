<script lang="ts">
  import { onMount, tick, type Snippet } from 'svelte';
  import StaleNotice from '#lib/components/StaleNotice.svelte';
  import { formatTime } from '#lib/time.ts';
  import type { Fetched } from '#lib/types.ts';
  import { afterNavigate, invalidate } from '$app/navigation';

  const REFRESH_MS = 60_000;

  interface Props {
    /** What the page's `load` passed to `depends`. */
    dependency: `coupling:${string}`;
    /** What the page shows now, or null when iRail gave nothing. */
    fetched: Fetched<unknown> | null;
    /** The start of "… updated at 16:37". */
    what: string;
    /** Set when iRail has nothing here at all: a heading that says so replaces the button. */
    nothing?: string;
    /** Unix seconds. What we get after this won't change any more, so only the button refreshes. */
    finalAfter?: number;
    /** Hidden inputs: the part of the address after the "?" that the button must keep. */
    children?: Snippet;
  }
  let {
    dependency, fetched, what, nothing, finalAfter = Infinity, children,
  }: Props = $props();

  /** Our own server could not be reached, so what we show is what we had. */
  let unreachable = $state(false);
  let refreshing = $state(false);
  let announcement = $state('');
  let heading = $state<HTMLElement>();

  // Counted from the last attempt, not the last success: errors must not cause more requests.
  let lastAttempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Goes up with every navigation, so that a refresh can tell that its page is gone. */
  let visit = 0;

  const isDone = () => !!nothing || lastAttempt / 1000 > finalAfter;

  function schedule() {
    clearTimeout(timer);
    if (isDone()) return;
    // eslint-disable-next-line @typescript-eslint/no-use-before-define -- a circle: it calls this
    timer = setTimeout(refreshIfDue, Math.max(0, lastAttempt + REFRESH_MS - Date.now()));
  }

  function situation() {
    if (unreachable) return 'unreachable';
    if (!fetched) return 'unavailable';
    return fetched.stale ? 'stale' : 'fresh';
  }

  async function isServerReachable(): Promise<boolean> {
    try {
      const signal = AbortSignal.timeout(10_000);
      return (await fetch('/search?q=', { signal, cache: 'no-store' })).ok;
    } catch {
      return false;
    }
  }

  function describe(): string {
    if (unreachable) return 'No connection, the information is not refreshed';
    if (!fetched) return 'Train information is still unavailable';
    if (fetched.stale) return 'iRail is not answering, there is nothing newer';
    return `${what} updated at ${formatTime(fetched.fetchedAt)}`;
  }

  async function refresh({ byHand = false } = {}) {
    if (refreshing) return;
    refreshing = true;
    lastAttempt = Date.now();
    const startedOn = visit;
    const before = situation();
    if (byHand) announcement = '';
    // When `invalidate` can't reach the server, SvelteKit replaces the whole page by the error
    // page. So first check with a request that costs the server nothing.
    const reachable = await isServerReachable();
    if (visit !== startedOn) return;
    unreachable = !reachable;
    const focused = document.activeElement;
    if (reachable) await invalidate(dependency);
    await tick();
    if (visit !== startedOn) return;
    refreshing = false;
    schedule();
    if (nothing) {
      // Whatever had the focus may be gone, such as the button. Then the heading is read out
      // instead.
      const lostFocus = document.activeElement === document.body && focused !== document.body;
      if (lostFocus) heading?.focus();
      else announcement = nothing;
      return;
    }
    // Every minute would be too much: by itself, only say it when something is different.
    if (byHand || situation() !== before) announcement = describe();
  }

  function refreshIfDue() {
    if (document.visibilityState !== 'visible' || isDone()) return;
    if (Date.now() - lastAttempt < REFRESH_MS) schedule();
    else refresh();
  }

  // Also runs when the next page keeps this component, as from one train to another.
  afterNavigate(() => {
    visit += 1;
    lastAttempt = Date.now();
    refreshing = false;
    unreachable = false;
    announcement = '';
    schedule();
  });

  onMount(() => {
    document.addEventListener('visibilitychange', refreshIfDue);
    return () => {
      visit += 1;
      document.removeEventListener('visibilitychange', refreshIfDue);
      clearTimeout(timer);
    };
  });
</script>

{#if nothing}
  <h2 bind:this={heading} tabindex="-1">{nothing}</h2>
{:else}
  <!-- Without JavaScript the button loads this same address again. -->
  <form
    onsubmit={(event) => {
      event.preventDefault();
      refresh({ byHand: true });
    }}
  >
    {@render children?.()}
    <span>{fetched ? `Updated ${formatTime(fetched.fetchedAt)}` : ''}</span>
    <button class="quiet" aria-disabled={refreshing}>Refresh</button>
  </form>
{/if}
<div class="visually-hidden" role="status">{announcement}</div>

{#if nothing}
  <!-- The heading says it all. -->
{:else if !fetched}
  <p class="message">Train information is unavailable right now. Try again in a minute.</p>
{:else if unreachable}
  <StaleNotice reason="Could not refresh." fetchedAt={fetched.fetchedAt} />
{:else if fetched.stale}
  <StaleNotice reason="iRail is not answering." fetchedAt={fetched.fetchedAt} />
{/if}

<style>
  h2 {
    margin-top: 1rem;
  }

  form {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 0.75rem 0;
    color: var(--ink-soft);
    font-size: 0.9rem;
  }

  button[aria-disabled='true'] {
    opacity: 0.6;
  }

  .message {
    margin-top: 1rem;
  }
</style>
