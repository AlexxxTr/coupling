<script lang="ts">
  import { onMount, tick, type Snippet } from 'svelte';
  import StaleNotice from '#lib/components/StaleNotice.svelte';
  import { brusselsNow, formatTime } from '#lib/time.ts';
  import type { Fetched } from '#lib/types.ts';
  import { afterNavigate, invalidate } from '$app/navigation';

  const REFRESH_MS = 60_000;
  const REACHABLE_TIMEOUT_MS = 10_000;

  interface Props {
    /** What the page's `load` passed to `depends`. */
    dependency: `coupling:${string}`;
    /** What the page shows now, or null when iRail gave nothing. */
    fetched: Fetched<unknown> | null;
    /** The start of "… updated at 16:37". */
    updatedLabel: string;
    /** Set when iRail has nothing here at all: a heading that says so replaces the button. */
    nothingFoundText?: string;
    /** Unix seconds. What we get after this won't change any more, so only the button refreshes. */
    finalAfterUnix?: number;
    /** Hidden inputs: the part of the address after the "?" that the button must keep. */
    children?: Snippet;
  }

  let {
    dependency, fetched, updatedLabel, nothingFoundText, finalAfterUnix = Infinity, children,
  }: Props = $props();

  /** Our own server could not be reached, so what we show is what we had. */
  let isUnreachable = $state(false);
  let isRefreshing = $state(false);
  /** Follows every attempt, because the page can stay open past midnight. */
  let today = $state(brusselsNow().date);
  let announcement = $state('');
  let heading = $state<HTMLElement>();

  // Counted from the last attempt, not the last success: errors must not cause more requests.
  let lastAttemptMs = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Goes up with every navigation, so that a refresh can tell that its page is gone. */
  let visitNumber = 0;

  /** Then only the button refreshes. */
  const isFinal = () => !!nothingFoundText || lastAttemptMs / 1000 > finalAfterUnix;

  function scheduleRefresh() {
    clearTimeout(timer);
    if (isFinal()) return;
    // eslint-disable-next-line @typescript-eslint/no-use-before-define -- a circle: it calls this
    timer = setTimeout(refreshIfDue, Math.max(0, lastAttemptMs + REFRESH_MS - Date.now()));
  }

  function currentSituation() {
    if (isUnreachable) return 'unreachable';
    if (!fetched) return 'unavailable';
    return fetched.stale ? 'stale' : 'fresh';
  }

  async function isServerReachable(): Promise<boolean> {
    try {
      const response = await fetch('/search?q=', {
        signal: AbortSignal.timeout(REACHABLE_TIMEOUT_MS),
        cache: 'no-store',
      });

      return response.ok;
    } catch {
      return false;
    }
  }

  function describeSituation(): string {
    if (isUnreachable) return 'No connection, the information is not refreshed';
    if (!fetched) return 'Train information is still unavailable';
    if (fetched.stale) return 'iRail is not answering, there is nothing newer';
    return `${updatedLabel} updated at ${formatTime(fetched.fetchedAt)}`;
  }

  async function refresh({ isByHand = false } = {}) {
    if (isRefreshing) return;

    isRefreshing = true;
    lastAttemptMs = Date.now();
    const startVisitNumber = visitNumber;
    const situationBefore = currentSituation();
    if (isByHand) announcement = '';

    // When `invalidate` can't reach the server, SvelteKit replaces the whole page by the error
    // page. So first check with a request that costs the server nothing.
    const isReachable = await isServerReachable();
    if (visitNumber !== startVisitNumber) return;

    isUnreachable = !isReachable;
    today = brusselsNow().date;
    const focusedBefore = document.activeElement;
    if (isReachable) await invalidate(dependency);
    await tick();
    if (visitNumber !== startVisitNumber) return;

    isRefreshing = false;
    scheduleRefresh();

    if (nothingFoundText) {
      // Whatever had the focus may be gone, such as the button. Then the heading is read out
      // instead.
      const lostFocus = document.activeElement === document.body && focusedBefore !== document.body;

      if (lostFocus) heading?.focus();
      else announcement = nothingFoundText;

      return;
    }

    // Every minute would be too much: by itself, only say it when something is different.
    if (isByHand || currentSituation() !== situationBefore) announcement = describeSituation();
  }

  function refreshIfDue() {
    if (document.visibilityState !== 'visible' || isFinal()) return;

    if (Date.now() - lastAttemptMs < REFRESH_MS) scheduleRefresh();
    else refresh();
  }

  // Also runs when the next page keeps this component, as from one train to another.
  afterNavigate(() => {
    visitNumber += 1;
    lastAttemptMs = Date.now();
    isRefreshing = false;
    isUnreachable = false;
    today = brusselsNow().date;
    announcement = '';
    scheduleRefresh();
  });

  onMount(() => {
    document.addEventListener('visibilitychange', refreshIfDue);

    return () => {
      visitNumber += 1;
      document.removeEventListener('visibilitychange', refreshIfDue);
      clearTimeout(timer);
    };
  });
</script>

{#if nothingFoundText}
  <h2 bind:this={heading} tabindex="-1">{nothingFoundText}</h2>
{:else}
  <!-- Without JavaScript the button loads this same address again. -->
  <form
    onsubmit={(event) => {
      event.preventDefault();
      refresh({ isByHand: true });
    }}
  >
    {@render children?.()}
    <span>{fetched ? `Updated ${formatTime(fetched.fetchedAt)}` : ''}</span>
    <button class="quiet" aria-disabled={isRefreshing}>Refresh</button>
  </form>
{/if}
<div class="visually-hidden" role="status">{announcement}</div>

{#if nothingFoundText}
  <!-- The heading says it all. -->
{:else if !fetched}
  <p class="message">Train information is unavailable right now. Try again in a minute.</p>
{:else if isUnreachable}
  <StaleNotice reason="Could not refresh." fetchedAtUnix={fetched.fetchedAt} {today} />
{:else if fetched.stale}
  <StaleNotice reason="iRail is not answering." fetchedAtUnix={fetched.fetchedAt} {today} />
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
