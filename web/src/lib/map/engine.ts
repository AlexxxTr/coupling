// The map engine as the site uses it: loads it, and starts it again after a crash.
import type { StationMeta } from '#lib/types.ts';
import Instance, { REFUSED, toUnsigned } from './instance.ts';
import MapUnavailable from './map-unavailable.ts';
import { labelMeasurer } from './painter.ts';
import { readTheme, STATION_LABEL, TOWN_LABEL } from './theme.ts';
import type { View } from './view.ts';

/**
 * `style` 10 is the red train, 11–16 are the journeys. Stations are positions in
 * `MapEngine.stations`.
 */
export interface HighlightLayer {
  style: number;
  legs: { allowRestricted: boolean; stations: number[] }[];
}

interface MapMeta { towns: string[]; stations: StationMeta[] }

interface LoadOptions {
  read?: (name: string) => Promise<ArrayBuffer>;
  /** The width in pixels of a name painted in this label style. */
  measure?: (text: string, style: number) => number;
  /** The first size of the draw list's buffer. */
  frameWords?: number;
}

/** Enough for all of Belgium. */
const FRAME_WORDS = 2 ** 17;

const labelsOf = ({ towns, stations }: MapMeta) => [...towns, ...stations.map(({ name }) => name)];

async function fetchFile(name: string): Promise<ArrayBuffer> {
  const response = await fetch(`/map/${name}`);
  if (!response.ok) throw new Error(`/map/${name} answered ${response.status}`);
  return response.arrayBuffer();
}

/** Measures names as the page paints them, so its fonts have to be there. */
async function pageMeasurer() {
  await document.fonts.ready;
  return labelMeasurer(readTheme());
}

function sendHighlight(instance: Instance, layers: HighlightLayer[]): number | null {
  const words = [layers.length];
  layers.forEach(({ style, legs }) => {
    words.push(style, legs.length);
    legs.forEach(({ allowRestricted, stations }) => {
      words.push(allowRestricted ? 1 : 0, stations.length, ...stations);
    });
  });
  const { calls, handle } = instance;
  const answer = instance.lend(Uint32Array.from(words), (at, length) => (
    calls.eng_set_highlight(handle, at, length)
  ));
  const missing = toUnsigned(answer);
  return missing === REFUSED ? null : missing;
}

const sendEmphasis = ({ calls, handle }: Instance, layer: number | null) => (
  calls.eng_set_emphasis(handle, layer ?? -1) !== 0
);

/**
 * When the engine crashes, it is started again with the same highlight, once. The map stays loaded
 * between pages, so that is once per page load. After that, every method throws MapUnavailable.
 */
export class MapEngine {
  /** Every name by label index: the towns, then the stations. */
  readonly labels: string[];

  /** Here a station's position is its index in the engine. */
  readonly stations: StationMeta[];

  #start: () => Instance;

  #instance: Instance | null;

  #restarted = false;

  #highlight: HighlightLayer[] = [];

  #emphasis: number | null = null;

  private constructor(meta: MapMeta, start: () => Instance) {
    this.stations = meta.stations;
    this.labels = labelsOf(meta);
    this.#start = start;
    this.#instance = start();
  }

  static async load({
    read = fetchFile, measure, frameWords = FRAME_WORDS,
  }: LoadOptions = {}): Promise<MapEngine> {
    try {
      const files = ['engine.wasm', 'map.bin', 'map-meta.json'];
      const [wasm, mapFile, metaFile] = await Promise.all(files.map(read));
      const module = await WebAssembly.compile(wasm!);
      const map = new Uint32Array(mapFile!);
      const meta: MapMeta = JSON.parse(new TextDecoder().decode(metaFile));
      // The engine only knows their sum.
      if (map[7] !== meta.towns.length || map[5] !== meta.stations.length) {
        throw new Error("map.bin and map-meta.json don't belong together");
      }
      const widthOf = measure ?? await pageMeasurer();
      const styleOf = (i: number) => (i < meta.towns.length ? TOWN_LABEL : STATION_LABEL);
      const widths = Float32Array.from(labelsOf(meta), (label, i) => widthOf(label, styleOf(i)));
      return new MapEngine(meta, () => new Instance(module, map, widths, frameWords));
    } catch (cause) {
      throw new MapUnavailable(cause);
    }
  }

  /** The draw list. It lies in the engine's memory: use or copy it before the next call. */
  frame(view: View, w: number, h: number): Float32Array {
    const { cx, cy, zoom } = view;
    return this.#run((instance) => instance.fill((at, words) => (
      instance.calls.eng_frame(instance.handle, cx, cy, zoom, w, h, at, words)
    )));
  }

  /** The station at a point of the map, or null when none is near. */
  hitTest(view: View, w: number, h: number, x: number, y: number): number | null {
    const { cx, cy, zoom } = view;
    const index = this.#run(({ calls, handle }) => (
      calls.eng_hit_test(handle, cx, cy, zoom, w, h, x, y)
    ));
    return index < 0 ? null : index;
  }

  /**
   * Replaces the routes on the map, without emphasis. Returns how many pairs of stops have no track
   * between them (normal for a train that goes abroad), or null when the engine refused the layers:
   * then there are no routes on the map.
   */
  setHighlight(layers: HighlightLayer[]): number | null {
    const missing = this.#run((instance) => sendHighlight(instance, layers));
    this.#highlight = missing === null ? [] : layers;
    this.#emphasis = null;
    return missing;
  }

  /** Fades all layers but this one. null: no layer stands out. */
  setEmphasis(layer: number | null) {
    const known = this.#run((instance) => sendEmphasis(instance, layer));
    if (known) this.#emphasis = layer;
  }

  /**
   * The closest view with all these stations at least `padding` from the sides. null when one
   * doesn't exist, or there are none.
   */
  fit(stations: number[], w: number, h: number, padding: number): View | null {
    return this.#run((instance) => {
      const { calls, handle } = instance;
      // Room for three f64 numbers.
      return instance.lend(new Uint32Array(6), (out) => {
        const found = instance.lend(Uint32Array.from(stations), (at, length) => (
          calls.eng_fit(handle, at, length, w, h, padding, out, 3)
        ));
        if (!found) return null;
        const [cx = 0, cy = 0, zoom = 0] = new Float64Array(calls.memory.buffer, out, 3);
        return { cx, cy, zoom };
      });
    });
  }

  #run<T>(call: (instance: Instance) => T): T {
    if (!this.#instance) throw new MapUnavailable('It crashed before');
    try {
      return call(this.#instance);
    } catch (cause) {
      this.#instance = null;
      if (this.#restarted) throw new MapUnavailable(cause);
      this.#restarted = true;
      console.warn('The map engine crashed and is started again', cause);
    }
    try {
      const instance = this.#start();
      if (this.#highlight.length) sendHighlight(instance, this.#highlight);
      if (this.#emphasis !== null) sendEmphasis(instance, this.#emphasis);
      const result = call(instance);
      this.#instance = instance;
      return result;
    } catch (cause) {
      throw new MapUnavailable(cause);
    }
  }
}
