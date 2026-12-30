// The map engine as the site uses it: loads it, and starts it again after a crash.
import type { StationMeta } from '#lib/types.ts';
import EngineInstance, { REFUSED, toUnsigned } from './instance.ts';
import MapUnavailable from './map-unavailable.ts';
import { labelMeasurer } from './painter.ts';
import { readTheme, STATION_LABEL_STYLE, TOWN_LABEL_STYLE } from './theme.ts';
import type { View } from './view.ts';

/**
 * `style` 10 is the red train, 11–16 are the journeys. A station number is the station's index in
 * `MapEngine.stations`.
 */
export interface HighlightLayer {
  style: number;
  legs: { allowRestricted: boolean; stationNumbers: number[] }[];
}

interface MapMeta { towns: string[]; stations: StationMeta[] }

interface LoadOptions {
  readFile?: (fileName: string) => Promise<ArrayBuffer>;
  /** The width in pixels of a name painted in this label style. */
  measureText?: (text: string, style: number) => number;
  /** The first size of the draw list's buffer. */
  frameWordCount?: number;
}

/** Enough for all of Belgium. */
const DEFAULT_FRAME_WORDS = 2 ** 17;

// Where map.bin has these counts, in words.
const STATION_COUNT_INDEX = 5;
const TOWN_COUNT_INDEX = 7;

const labelsOf = ({ towns, stations }: MapMeta) => [...towns, ...stations.map(({ name }) => name)];

async function fetchFile(fileName: string): Promise<ArrayBuffer> {
  const response = await fetch(`/map/${fileName}`);
  if (!response.ok) throw new Error(`/map/${fileName} answered ${response.status}`);
  return response.arrayBuffer();
}

/** Measures names as the page paints them, so its fonts have to be there. */
async function createPageMeasurer() {
  await document.fonts.ready;

  return labelMeasurer(readTheme());
}

/** Returns the number of stop pairs without a path, or null when the engine refused the layers. */
function sendHighlight(instance: EngineInstance, layers: HighlightLayer[]): number | null {
  const words = [layers.length];

  layers.forEach(({ style, legs }) => {
    words.push(style, legs.length);

    legs.forEach(({ allowRestricted, stationNumbers }) => {
      words.push(allowRestricted ? 1 : 0, stationNumbers.length, ...stationNumbers);
    });
  });

  const { wasmExports, handle } = instance;

  const answer = instance.lend(Uint32Array.from(words), (address, wordCount) => (
    wasmExports.eng_set_highlight(handle, address, wordCount)
  ));

  const missingPathCount = toUnsigned(answer);

  return missingPathCount === REFUSED ? null : missingPathCount;
}

/** Returns whether the engine knows this layer. */
const sendEmphasis = ({ wasmExports, handle }: EngineInstance, layerNumber: number | null) => (
  wasmExports.eng_set_emphasis(handle, layerNumber ?? -1) !== 0
);

/**
 * When the engine crashes, it is started again with the same highlight, once. The map stays loaded
 * between pages, so that is once per page load. After that, every method throws MapUnavailable.
 */
export class MapEngine {
  /** Every name by label index: the towns, then the stations. */
  readonly labels: string[];

  /** The index of a station here is its number in the engine. */
  readonly stations: StationMeta[];

  #startInstance: () => EngineInstance;

  #instance: EngineInstance | null;

  #hasRestarted = false;

  #highlight: HighlightLayer[] = [];

  #emphasisedLayerNumber: number | null = null;

  private constructor(meta: MapMeta, startInstance: () => EngineInstance) {
    this.stations = meta.stations;
    this.labels = labelsOf(meta);
    this.#startInstance = startInstance;
    this.#instance = startInstance();
  }

  static async load({
    readFile = fetchFile, measureText, frameWordCount = DEFAULT_FRAME_WORDS,
  }: LoadOptions = {}): Promise<MapEngine> {
    try {
      const fileNames = ['engine.wasm', 'map.bin', 'map-meta.json'];
      const [wasmFile, mapFile, metaFile] = await Promise.all(fileNames.map(readFile));

      const module = await WebAssembly.compile(wasmFile!);
      const mapWords = new Uint32Array(mapFile!);
      const meta: MapMeta = JSON.parse(new TextDecoder().decode(metaFile));
      const { towns, stations } = meta;

      // The engine only knows their sum.
      const belongTogether = mapWords[TOWN_COUNT_INDEX] === towns.length
        && mapWords[STATION_COUNT_INDEX] === stations.length;

      if (!belongTogether) throw new Error("map.bin and map-meta.json don't belong together");

      const widthOf = measureText ?? await createPageMeasurer();

      const labelWidths = Float32Array.from(labelsOf(meta), (label, labelIndex) => {
        const isTown = labelIndex < towns.length;
        return widthOf(label, isTown ? TOWN_LABEL_STYLE : STATION_LABEL_STYLE);
      });

      return new MapEngine(meta, () => (
        new EngineInstance(module, mapWords, labelWidths, frameWordCount)
      ));
    } catch (cause) {
      throw new MapUnavailable(cause);
    }
  }

  /** The draw list. It lies in the engine's memory: use or copy it before the next call. */
  frame(view: View, w: number, h: number): Float32Array {
    const { cx, cy, zoom } = view;

    return this.#run((instance) => instance.fillFrame((address, wordCount) => (
      instance.wasmExports.eng_frame(instance.handle, cx, cy, zoom, w, h, address, wordCount)
    )));
  }

  /** The number of the station at a point of the map, or null when none is near. */
  hitTest(view: View, w: number, h: number, x: number, y: number): number | null {
    const { cx, cy, zoom } = view;

    const stationNumber = this.#run(({ wasmExports, handle }) => (
      wasmExports.eng_hit_test(handle, cx, cy, zoom, w, h, x, y)
    ));

    return stationNumber < 0 ? null : stationNumber;
  }

  /**
   * Replaces the routes on the map, without emphasis. Returns how many pairs of stops have no track
   * between them (normal for a train that goes abroad), or null when the engine refused the layers:
   * then there are no routes on the map.
   */
  setHighlight(layers: HighlightLayer[]): number | null {
    const missingPathCount = this.#run((instance) => sendHighlight(instance, layers));
    this.#highlight = missingPathCount === null ? [] : layers;
    this.#emphasisedLayerNumber = null;

    return missingPathCount;
  }

  /** Fades all layers but this one. null: no layer stands out. */
  setEmphasis(layerNumber: number | null) {
    const isKnownLayer = this.#run((instance) => sendEmphasis(instance, layerNumber));
    if (isKnownLayer) this.#emphasisedLayerNumber = layerNumber;
  }

  /**
   * The closest view with all these stations at least `paddingPx` from the sides. null when one
   * doesn't exist, or there are none.
   */
  fit(stationNumbers: number[], w: number, h: number, paddingPx: number): View | null {
    return this.#run((instance) => {
      const { wasmExports, handle } = instance;
      const roomForThreeFloat64s = new Uint32Array(6);

      return instance.lend(roomForThreeFloat64s, (outAddress) => {
        const isFound = instance.lend(Uint32Array.from(stationNumbers), (address, length) => (
          wasmExports.eng_fit(handle, address, length, w, h, paddingPx, outAddress, 3)
        ));

        if (!isFound) return null;

        const { buffer } = wasmExports.memory;
        const [cx = 0, cy = 0, zoom = 0] = new Float64Array(buffer, outAddress, 3);
        return { cx, cy, zoom };
      });
    });
  }

  #run<Result>(call: (instance: EngineInstance) => Result): Result {
    if (!this.#instance) throw new MapUnavailable('It crashed before');

    try {
      return call(this.#instance);
    } catch (cause) {
      this.#instance = null;
      if (this.#hasRestarted) throw new MapUnavailable(cause);

      this.#hasRestarted = true;
      console.warn('The map engine crashed and is started again', cause);
    }

    try {
      const instance = this.#startInstance();
      if (this.#highlight.length) sendHighlight(instance, this.#highlight);

      if (this.#emphasisedLayerNumber !== null) {
        sendEmphasis(instance, this.#emphasisedLayerNumber);
      }

      const result = call(instance);
      this.#instance = instance;

      return result;
    } catch (cause) {
      throw new MapUnavailable(cause);
    }
  }
}
