// How a page tells the map in the layout what to show. It is a context, so on the server every
// visitor has their own.
import { getContext, setContext } from 'svelte';
import type { RouteLayer } from './highlight.ts';

export interface Shown {
  /**
   * What the page is about. The camera only moves when this changes, so not when the page
   * refreshes.
   */
  place: string;
  /** The camera fits all their stations. If there are none it stays where it is. */
  layers: RouteLayer[];
  /** The layer that stands out: its position in `layers`. */
  emphasis?: number | null;
  /** Shows the whole country instead. */
  country?: boolean;
}

class Channel {
  shown = $state.raw<Shown | null>(null);

  /**
   * Goes up with every search: then the camera goes to the page's place again, even if it is the
   * same.
   */
  searches = $state(0);
}

const KEY = Symbol('map');

/** For the layout. */
export const createMapChannel = () => setContext(KEY, new Channel());

/** For a page: keeps the map up to date as long as the page is there. */
export function showOnMap(content: () => Shown) {
  // Without the layout, as in a test, there is no map.
  const channel = getContext<Channel | undefined>(KEY);
  if (!channel) return;
  $effect(() => {
    const mine = content();
    channel.shown = mine;
    return () => {
      // The next page may have been faster.
      if (channel.shown === mine) channel.shown = null;
    };
  });
}
