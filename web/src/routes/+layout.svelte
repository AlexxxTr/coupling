<script lang="ts">
  import '../app.css';
  import { untrack, type Snippet } from 'svelte';
  import MapView from '#lib/components/MapView.svelte';
  import StationSearch from '#lib/components/StationSearch.svelte';
  import { createMapChannel } from '#lib/map/shown.svelte.ts';
  import { navigating, page } from '$app/state';
  import { afterNavigate, goto } from '$app/navigation';

  let { children }: { children: Snippet } = $props();

  const mapChannel = createMapChannel();

  const openStation = ({ id }: { id: string }) => goto(`/station/${id}`);

  /**
   * On the map, the station of this very page can be clicked too. That shouldn't add a step to go
   * back.
   */
  const openStationFromMap = (station: { id: string }) => {
    const isOpenAlready = page.url.pathname === `/station/${station.id}`;
    if (!isOpenAlready) openStation(station);
  };

  const readQueryInAddress = () => page.url.searchParams.get('q') ?? '';
  let searchText = $state(untrack(readQueryInAddress));

  afterNavigate(({ type }) => {
    // On 'enter' the visitor may already have typed something.
    if (type !== 'enter') searchText = readQueryInAddress();

    // The station search and the forms. A refresh is no navigation, and the tabs are links.
    if (type === 'goto' || type === 'form') mapChannel.searchCount += 1;
  });
</script>

<a class="skip" href="#content">Skip to content</a>

<div class="panel">
  {#if navigating.to}<div class="progress"></div>{/if}
  <div class="visually-hidden" role="status">{navigating.to ? 'Loading' : ''}</div>

  <header>
    <a class="brand" href="/">Coupling</a>
    <form action="/" role="search">
      <StationSearch
        label="Find a station"
        name="q"
        bind:text={searchText}
        onchoose={openStation}
      />
      <button>Search</button>
    </form>
  </header>

  <main id="content" tabindex="-1">{@render children()}</main>

  <footer>
    Train data from <a href="https://irail.be">iRail</a>. Map data ©
    <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors.
  </footer>
</div>

<!-- Last, so that the keyboard reaches the panel first: that has all the information. -->
<div id="map-slot">
  <MapView
    shown={mapChannel.shown}
    searchCount={mapChannel.searchCount}
    onchoose={openStationFromMap}
  />
</div>

<style>
  /*
   * The page itself scrolls and the map stays put behind it. So on a narrow screen the panel is a
   * sheet that slides over the map by normal scrolling: no JavaScript and no nested scroll area.
   */
  #map-slot {
    position: fixed;
    inset: 0 var(--panel-width) 0 0;
    background: var(--map);
  }

  .panel {
    position: relative;
    z-index: 1; /* over the map */
    display: flex;
    flex-direction: column;
    width: var(--panel-width);
    min-height: 100vh;
    min-height: 100svh;
    margin-left: auto;
    padding: 1.25rem;
    background: var(--surface);
    box-shadow: var(--shadow);
  }

  header {
    margin-bottom: 1.5rem;
  }

  .brand {
    display: inline-block;
    margin-bottom: 0.75rem;
    color: var(--ink);
    font-size: 1.15rem;
    font-weight: 700;
    text-decoration: none;
  }

  form {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: end;
    gap: 0.5rem;
  }

  main {
    flex: 1;
  }

  main:focus {
    outline: none;
  }

  footer {
    margin-top: 2rem;
    padding-top: 0.75rem;
    border-top: 1px solid var(--line);
    color: var(--ink-soft);
    font-size: 0.85rem;
  }

  .skip {
    position: fixed;
    z-index: 20;
    top: 0.5rem;
    left: 0.5rem;
    padding: 0.6rem 1rem;
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: var(--shadow);
  }

  .skip:not(:focus) {
    transform: translateY(-200%);
  }

  .progress {
    position: fixed;
    z-index: 15;
    top: 0;
    right: 0;
    width: var(--panel-width);
    height: 3px;
    background: var(--accent);
    transform-origin: left;
    /* Starts late, so that fast pages don't flash. */
    animation: progress 8s 0.2s ease-out both;
  }

  @keyframes progress {
    from {
      transform: scaleX(0);
    }
    to {
      transform: scaleX(0.95);
    }
  }

  @media (max-width: 767px) {
    /* What shows above the sheet, and behind its round corners. */
    #map-slot {
      inset: 0 0 auto;
      height: calc(var(--map-peek) + var(--sheet-radius));
    }

    .panel {
      width: 100%;
      margin-top: var(--map-peek);
      padding: 1rem;
      border-radius: var(--sheet-radius) var(--sheet-radius) 0 0;
    }

    .progress {
      width: 100%;
    }
  }
</style>
