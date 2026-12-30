// The Blood engine: loads it, and passes data in and out of its memory.
import type { StationMeta } from '#lib/types.ts';
import { labelMeasurer } from './painter.ts';
import { readTheme, STATION_LABEL, TOWN_LABEL } from './theme.ts';
import type { View } from './view.ts';

/** `style` 10 is the red train, 11–16 are the journeys. Stations are positions in `MapEngine.stations`. */
export interface HighlightLayer { style: number; legs: { allowRestricted: boolean; stations: number[] }[] }

/** The map could not be loaded, or its engine crashed twice. */
export class MapUnavailable extends Error {
  constructor(cause: unknown) {
    super('The map is not available', { cause });
    this.name = 'MapUnavailable';
  }
}

interface MapMeta { towns: string[]; stations: StationMeta[] }

interface LoadOptions {
  read?: (name: string) => Promise<ArrayBuffer>;
  /** The width in pixels of a name painted in this label style. */
  measure?: (text: string, style: number) => number;
  /** The first size of the draw list's buffer. */
  frameWords?: number;
}

interface Exports {
  memory: WebAssembly.Memory;
  __wasm_call_ctors(): void;
  /** 0 when there is no memory left. */
  blood_alloc(bytes: number, align: number): number;
  blood_free(at: number, bytes: number): void;
  // Every array is two arguments: its address and its length.
  eng_init(words: number, wordCount: number, floats: number, floatCount: number, widths: number, widthCount: number): bigint;
  eng_frame(hd: bigint, cx: number, cy: number, zoom: number, w: number, h: number, out: number, length: number): number;
  eng_hit_test(hd: bigint, cx: number, cy: number, zoom: number, w: number, h: number, x: number, y: number): number;
  eng_set_highlight(hd: bigint, words: number, length: number): number;
  eng_set_emphasis(hd: bigint, layer: number): number;
  eng_fit(hd: bigint, stations: number, length: number, w: number, h: number, padding: number, out: number, outLength: number): number;
}

/** Enough for all of Belgium. */
const FRAME_WORDS = 1 << 17;
/** 16 MB. No real frame comes near it, so something is wrong. */
const MAX_FRAME_WORDS = 1 << 22;
/** From eng_frame: the buffer is too small. From eng_set_highlight: the words make no sense. */
const REFUSED = 0xffffffff;

async function fetchFile(name: string): Promise<ArrayBuffer> {
  const response = await fetch(`/map/${name}`);
  if (!response.ok) throw new Error(`/map/${name} answered ${response.status}`);
  return response.arrayBuffer();
}

/** One wasm instance with the map in it. After a trap it can't be used any more. */
class Instance {
  readonly calls: Exports;

  readonly handle: bigint;

  #frame: { at: number; words: number };

  constructor(module: WebAssembly.Module, map: Uint32Array, labelWidths: Float32Array, frameWords: number) {
    this.calls = new WebAssembly.Instance(module, {}).exports as unknown as Exports;
    this.calls.__wasm_call_ctors();
    this.handle = this.lend(map, (words, count) => this.lend(labelWidths, (widths, widthCount) =>
      // The same bytes twice: the engine reads them both as u32 and as f32.
      this.calls.eng_init(words, count, words, count, widths, widthCount)));
    if (this.handle === 0n) throw new Error('The engine refused map.bin');
    this.#frame = { at: this.alloc(frameWords * 4), words: frameWords };
  }

  alloc(bytes: number): number {
    const at = this.calls.blood_alloc(bytes, 16) >>> 0;
    if (at === 0) throw new Error('The engine is out of memory');
    return at;
  }

  /** Copies an array into the engine's memory for one call. */
  lend<T>(data: Uint32Array | Float32Array, call: (at: number, length: number) => T): T {
    const bytes = Math.max(data.byteLength, 4);
    const at = this.alloc(bytes);
    new Uint8Array(this.calls.memory.buffer, at).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    const result = call(at, data.length);
    // Not in `finally`: after a trap this traps too, which would hide the first error.
    this.calls.blood_free(at, bytes);
    return result;
  }

  /** Lets `write` fill the frame buffer, with a larger one as long as it is too small. */
  fill(write: (at: number, words: number) => number): Float32Array {
    for (;;) {
      const { at, words } = this.#frame;
      const written = write(at, words) >>> 0;
      // A new view every time: when the memory grows, the old ones are cut off.
      if (written !== REFUSED) return new Float32Array(this.calls.memory.buffer, at, written);
      if (words * 2 > MAX_FRAME_WORDS) throw new Error('The frame does not fit in any buffer');
      this.calls.blood_free(at, words * 4);
      this.#frame = { at: this.alloc(words * 8), words: words * 2 };
    }
  }
}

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

  static async load({ read = fetchFile, measure, frameWords = FRAME_WORDS }: LoadOptions = {}): Promise<MapEngine> {
    try {
      const [wasm, mapFile, metaFile] = await Promise.all(['engine.wasm', 'map.bin', 'map-meta.json'].map(read));
      const module = await WebAssembly.compile(wasm!);
      const map = new Uint32Array(mapFile!);
      const meta: MapMeta = JSON.parse(new TextDecoder().decode(metaFile));
      // The engine only knows their sum.
      if (map[7] !== meta.towns.length || map[5] !== meta.stations.length) {
        throw new Error("map.bin and map-meta.json don't belong together");
      }
      if (!measure) {
        await document.fonts.ready;
        measure = labelMeasurer(readTheme());
      }
      const widths = Float32Array.from(labelsOf(meta), (label, i) => measure!(label, i < meta.towns.length ? TOWN_LABEL : STATION_LABEL));
      return new MapEngine(meta, () => new Instance(module, map, widths, frameWords));
    } catch (cause) {
      throw new MapUnavailable(cause);
    }
  }

  /** The draw list. It lies in the engine's memory: use or copy it before the next call. */
  frame(view: View, w: number, h: number): Float32Array {
    return this.#run((instance) => instance.fill((at, words) => instance.calls.eng_frame(instance.handle, view.cx, view.cy, view.zoom, w, h, at, words)));
  }

  /** The station at a point of the map, or null when none is near. */
  hitTest(view: View, w: number, h: number, x: number, y: number): number | null {
    const index = this.#run(({ calls, handle }) => calls.eng_hit_test(handle, view.cx, view.cy, view.zoom, w, h, x, y));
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

  /** The closest view with all these stations at least `padding` from the sides. null when one doesn't exist, or there are none. */
  fit(stations: number[], w: number, h: number, padding: number): View | null {
    return this.#run((instance) => {
      const { calls, handle } = instance;
      // Room for three f64 numbers.
      return instance.lend(new Uint32Array(6), (out) => {
        const found = instance.lend(Uint32Array.from(stations), (at, length) => calls.eng_fit(handle, at, length, w, h, padding, out, 3));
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

const labelsOf = ({ towns, stations }: MapMeta) => [...towns, ...stations.map(({ name }) => name)];

function sendHighlight(instance: Instance, layers: HighlightLayer[]): number | null {
  const words = [layers.length];
  for (const { style, legs } of layers) {
    words.push(style, legs.length);
    for (const { allowRestricted, stations } of legs) words.push(allowRestricted ? 1 : 0, stations.length, ...stations);
  }
  const missing = instance.lend(Uint32Array.from(words), (at, length) => instance.calls.eng_set_highlight(instance.handle, at, length));
  return missing >>> 0 === REFUSED ? null : missing >>> 0;
}

const sendEmphasis = ({ calls, handle }: Instance, layer: number | null) => calls.eng_set_emphasis(handle, layer ?? -1) !== 0;
