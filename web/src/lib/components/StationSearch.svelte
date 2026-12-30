<!--
  @component
  A text field that suggests stations (ARIA combobox pattern).

  With `onchoose`, it only reports the chosen station. Without it, it is a form field: once a
  station is chosen, the form sends that station's id as `name`. Otherwise (nothing chosen, or no
  JavaScript, which could not forget the id when the text changes) the form sends the text.
-->
<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import type { StationRef } from '#lib/types.ts';

  interface Props {
    label: string;
    name: string;
    text?: string;
    /** The station whose id the form sends. */
    chosen?: StationRef | null;
    required?: boolean;
    onchoose?: (station: StationRef) => void;
  }
  let {
    label,
    name,
    text = $bindable(''),
    chosen = $bindable(null),
    required = false,
    onchoose,
  }: Props = $props();

  const PAUSE_MS = 200;
  const id = $props.id();

  /** null: closed. */
  let found = $state<StationRef[] | null>(null);
  let active = $state(-1);
  let failed = $state(false);
  let root: HTMLElement;

  let timer: ReturnType<typeof setTimeout> | undefined;
  let request: AbortController | undefined;

  let mounted = $state(false);
  onMount(() => {
    mounted = true;
  });
  /**
   * Not when the browser, or a visitor who was quicker than our script, has put other text in the
   * field.
   */
  const sendsId = $derived(mounted && chosen !== null && chosen.name === text);

  const message = $derived.by(() => {
    if (failed) return 'Search is not available right now';
    if (!found) return '';
    if (found.length === 0) return 'No stations found';
    return found.length === 1 ? '1 station found' : `${found.length} stations found`;
  });

  /**
   * Also drops a question that is waiting or unanswered, so a late answer can't reopen the list.
   */
  function close() {
    clearTimeout(timer);
    request?.abort();
    found = null;
    failed = false;
    active = -1;
  }

  onDestroy(close);

  async function suggest() {
    request = new AbortController();
    const { signal } = request;
    let stations: StationRef[] = [];
    let ok = true;
    try {
      const response = await fetch(`/search?${new URLSearchParams({ q: text })}`, { signal });
      if (!response.ok) throw new Error(`search answered ${response.status}`);
      stations = await response.json();
    } catch {
      ok = false;
    }
    if (signal.aborted) return;
    found = ok ? stations : null;
    failed = !ok;
    active = -1;
    await tick();
    // Make room for the list above a phone's keyboard.
    if (matchMedia('(max-width: 767px)').matches) root.scrollIntoView({ block: 'start' });
  }

  function oninput() {
    chosen = null;
    active = -1;
    clearTimeout(timer);
    request?.abort();
    if (text.trim() === '') close();
    else timer = setTimeout(suggest, PAUSE_MS);
  }

  function choose(station: StationRef) {
    close();
    if (onchoose) {
      text = '';
      onchoose(station);
    } else {
      text = station.name;
      chosen = station;
    }
  }

  async function showActive() {
    await tick();
    root.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (found?.length) {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        active = active === -1 && step === -1
          ? found.length - 1
          : (active + step + found.length) % found.length;
        showActive();
      } else if (!found && text.trim() !== '') {
        close();
        suggest();
      }
    } else if (event.key === 'Escape' && (found || failed)) {
      event.preventDefault();
      close();
    } else if (event.key === 'Enter') {
      const station = found?.[active];
      if (station) {
        event.preventDefault();
        choose(station);
      } else close();
    }
  }
</script>

<div class="field" bind:this={root}>
  <label for="{id}-input">{label}</label>
  <div class="anchor">
    <input
      id="{id}-input"
      type="text"
      name={sendsId ? undefined : name}
      bind:value={text}
      {required}
      maxlength="100"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      enterkeyhint="search"
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={!!found?.length}
      aria-controls={found?.length ? `${id}-list` : undefined}
      aria-activedescendant={found?.[active] ? `${id}-${active}` : undefined}
      {oninput}
      {onkeydown}
      onblur={close}
    />
    {#if chosen && sendsId}<input type="hidden" {name} value={chosen.id} />{/if}

    {#if found?.length}
      <ul class="popup" id="{id}-list" role="listbox" aria-label="Stations">
        {#each found as station, i (station.id)}
          <!-- The keyboard is handled by the input, which keeps the focus. -->
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li
            id="{id}-{i}"
            role="option"
            aria-selected={i === active}
            onmousedown={(event) => event.preventDefault()}
            onclick={() => choose(station)}
          >
            {station.name}
          </li>
        {/each}
      </ul>
    {:else if message}
      <p class="popup" aria-hidden="true">{message}</p>
    {/if}
  </div>
  <div class="visually-hidden" role="status">{message}</div>
</div>

<style>
  .field {
    scroll-margin-top: 0.75rem;
  }

  label {
    display: block;
    margin-bottom: 0.25rem;
    font-weight: 600;
    font-size: 0.9rem;
  }

  .anchor {
    position: relative;
  }

  .popup {
    position: absolute;
    z-index: 10;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    margin: 0;
    padding: 0.25rem;
    list-style: none;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
  }

  p.popup {
    padding: 0.65rem 0.75rem;
    color: var(--ink-soft);
  }

  li {
    display: flex;
    align-items: center;
    min-height: 44px;
    padding: 0.4rem 0.6rem;
    border-radius: calc(var(--radius) - 3px);
    cursor: pointer;
  }

  li:hover {
    background: var(--surface-soft);
  }

  li[aria-selected='true'] {
    background: var(--accent);
    color: var(--on-accent);
  }
</style>
