import type { MapEngine } from './engine.ts';
import { toEngineLayers, type RouteLayer } from './highlight.ts';
import type { Shown } from './shown.svelte.ts';

type RouteEngine = Pick<MapEngine, 'stations' | 'setHighlight' | 'setEmphasis'>;

/** Gives the engine the routes of the page, but only when they are not the ones it has already. */
export default class RouteUpdater {
  /** For every leg that the page shows: its stations. */
  stationNumbersByLeg: number[][] = [];

  #engine: RouteEngine;

  #stationNumbersById: Map<string, number>;

  /** The page's own layers, to see quickly that nothing changed. */
  #pageLayers: RouteLayer[] | null = null;

  /** The layers that the engine has, as text. */
  #layersInEngine = '[]';

  #emphasisedLayerNumber: number | null = null;

  constructor(engine: RouteEngine) {
    this.#engine = engine;
    this.#stationNumbersById = new Map(engine.stations.map(({ id }, i) => [id, i]));
  }

  update(shown: Shown | null) {
    this.#updateLayers(shown?.layers ?? null);
    this.#updateEmphasis(shown?.emphasisedLayerNumber ?? null);
  }

  #updateLayers(pageLayers: RouteLayer[] | null) {
    if (pageLayers === this.#pageLayers) return;

    const layers = toEngineLayers(pageLayers ?? [], this.#stationNumbersById);
    this.#pageLayers = pageLayers;

    this.stationNumbersByLeg = layers
      .flatMap(({ legs }) => legs.map(({ stationNumbers }) => stationNumbers));

    // After a refresh, it is nearly always the same.
    const layersAsText = JSON.stringify(layers);
    if (layersAsText === this.#layersInEngine) return;

    this.#engine.setHighlight(layers);
    this.#layersInEngine = layersAsText;
    this.#emphasisedLayerNumber = null;
  }

  #updateEmphasis(layerNumber: number | null) {
    if (layerNumber === this.#emphasisedLayerNumber) return;

    this.#engine.setEmphasis(layerNumber);
    this.#emphasisedLayerNumber = layerNumber;
  }
}
