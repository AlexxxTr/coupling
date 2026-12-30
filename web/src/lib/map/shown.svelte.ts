// How a page tells the map in the layout what to show. It is a context, so on the server every
// visitor has their own.
import { getContext, setContext } from 'svelte';
import type { RouteLayer } from './highlight.ts';

export interface Shown {
  /**
   * What the page is about. The camera only moves when this changes, so not when the page
   * refreshes.
   */
  subject: string;
  /** The camera fits all their stations. If there are none it stays where it is. */
  layers: RouteLayer[];
  /** The layer that stands out: its index in `layers`. */
  emphasisedLayerNumber?: number | null;
  /** Shows the whole country instead. */
  showsCountry?: boolean;
}

class MapChannel {
  shown = $state.raw<Shown | null>(null);

  /**
   * Goes up with every search: then the camera goes to the page's stations again, even if it is the
   * same.
   */
  searchCount = $state(0);
}

const CONTEXT_KEY = Symbol('map');

/** For the layout. */
export const createMapChannel = () => setContext(CONTEXT_KEY, new MapChannel());

/** For a page: keeps the map up to date as long as the page is there. */
export function showOnMap(getShown: () => Shown) {
  // Without the layout, as in a test, there is no map.
  const channel = getContext<MapChannel | undefined>(CONTEXT_KEY);
  if (!channel) return;

  $effect(() => {
    const shownByThisPage = getShown();
    channel.shown = shownByThisPage;

    return () => {
      // The next page may have been faster.
      if (channel.shown === shownByThisPage) channel.shown = null;
    };
  });
}
