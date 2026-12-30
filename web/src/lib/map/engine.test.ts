import { readFileSync } from 'node:fs';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { MapEngine, type HighlightLayer } from './engine.ts';
import MapUnavailable from './map-unavailable.ts';
import { fitBelgium, worldAt } from './view.ts';

const WIDTH = 1280;
const HEIGHT = 800;
const COUNTRY_VIEW = fitBelgium({ w: WIDTH, h: HEIGHT });

/** In the real map-meta.json. The labels of the towns come before those of the stations. */
const TOWN_COUNT = 373;

/** The real file, as fetch would give it. */
const readRealFile = (fileName: string): ArrayBuffer => {
  const bytes = readFileSync(new URL(`../../../static/map/${fileName}`, import.meta.url));
  return new Uint8Array(bytes).buffer;
};

const loadEngine = (options = {}) => MapEngine.load({
  readFile: async (fileName: string) => readRealFile(fileName),
  measureText: (text: string) => text.length * 6.5,
  ...options,
});

/** A file with something changed; the others stay real. */
const readWithChange = (
  changedFileName: string,
  change: (bytes: ArrayBuffer) => ArrayBuffer,
) => async (fileName: string) => {
  const bytes = readRealFile(fileName);
  return fileName === changedFileName ? change(bytes) : bytes;
};

/** Every wasm instance that was made, oldest first, to look at its memory and to make it trap. */
let instances: WebAssembly.Instance[];
const RealInstance = WebAssembly.Instance;

beforeEach(() => {
  instances = [];

  WebAssembly.Instance = class extends RealInstance {
    constructor(module: WebAssembly.Module, imports?: WebAssembly.Imports) {
      super(module, imports);
      instances.push(this);
    }
  };
});

afterEach(() => {
  WebAssembly.Instance = RealInstance;
  vi.restoreAllMocks();
});

/** A slice at address 0 is a real trap. After one, everything the instance is asked traps. */
function trap(instance = instances.at(-1)!) {
  type SetHighlight = (handle: bigint, address: number, wordCount: number) => number;
  const setHighlight = instance.exports.eng_set_highlight as SetHighlight;

  expect(() => setHighlight(0n, 0, 5)).toThrow(WebAssembly.RuntimeError);
}

const readMemorySize = () => {
  const memory = instances.at(-1)!.exports.memory as WebAssembly.Memory;
  return memory.buffer.byteLength;
};

// How the draw list is laid out, as in the plan's "Shared contracts".
const LINE_COMMAND = 1;
const DASHED_LINE_COMMAND = 4;

/** The command, the style and the number of points; after that, two words per point. */
const LINE_HEADER_WORDS = 3;

/** The length of a circle and of a label. */
const OTHER_COMMAND_WORDS = 5;

/** The styles of all commands in a draw list. */
function stylesIn(drawList: Float32Array): Set<number> {
  const styles = new Set<number>();

  for (let startIndex = 0; startIndex < drawList.length;) {
    const command = drawList[startIndex]!;
    const isLine = command === LINE_COMMAND || command === DASHED_LINE_COMMAND;
    styles.add(drawList[startIndex + 1]!);

    if (isLine) {
      const pointCount = drawList[startIndex + 2]!;
      startIndex += LINE_HEADER_WORDS + 2 * pointCount;
    } else {
      startIndex += OTHER_COMMAND_WORDS;
    }
  }

  return styles;
}

function stationNumberOf(engine: MapEngine, name: string): number {
  const stationNumber = engine.stations.findIndex((station) => station.name === name);

  expect(stationNumber, name).toBeGreaterThanOrEqual(0);

  return stationNumber;
}

/** A layer with one leg along these stations. */
function layerOf(engine: MapEngine, style: number, ...names: string[]): HighlightLayer {
  const stationNumbers = names.map((name) => stationNumberOf(engine, name));
  return { style, legs: [{ allowRestricted: false, stationNumbers }] };
}

describe('MapEngine', () => {
  it('loads and returns a non-empty frame for Belgium', async () => {
    const engine = await loadEngine();
    const drawList = engine.frame(COUNTRY_VIEW, WIDTH, HEIGHT);

    expect(drawList.length).toBeGreaterThan(10_000);
    expect([...stylesIn(drawList)].sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(engine.labels).toHaveLength(engine.stations.length + TOWN_COUNT);
    expect(engine.labels[TOWN_COUNT]).toBe(engine.stations[0]!.name);
  });

  it('a too-small buffer is doubled and retried', async () => {
    const expectedFrame = (await loadEngine()).frame(COUNTRY_VIEW, WIDTH, HEIGHT).slice();
    const engineWithSmallBuffer = await loadEngine({ frameWordCount: 16 });

    expect(engineWithSmallBuffer.frame(COUNTRY_VIEW, WIDTH, HEIGHT)).toEqual(expectedFrame);
    expect(instances).toHaveLength(2); // one each: growing is not a restart
  });

  it('memory stays the same over thousands of frames and other calls', async () => {
    const engine = await loadEngine();
    const layers = [layerOf(engine, 11, 'Oostende', 'Liège-Guillemins'), layerOf(engine, 12, 'Arlon', 'Namur')];

    const useEverything = (i: number) => {
      engine.frame({ ...COUNTRY_VIEW, zoom: 7 + (i % 70) / 10 }, WIDTH, HEIGHT);
      engine.hitTest(COUNTRY_VIEW, WIDTH, HEIGHT, i % WIDTH, 300);
      engine.fit([1, 2, 3], WIDTH, HEIGHT, 40);
      if (i % 50 === 0) engine.setHighlight(layers);
    };

    for (let i = 0; i < 100; i += 1) useEverything(i);
    const sizeBefore = readMemorySize();

    for (let i = 0; i < 5000; i += 1) useEverything(i);

    expect(readMemorySize()).toBe(sizeBefore);
  }, 60_000); // takes about 4 s, and longer on a busy machine

  it('finds the station at a point', async () => {
    const engine = await loadEngine();

    const ghentStationNumber = stationNumberOf(engine, 'Ghent-Sint-Pieters');
    const { lon, lat } = engine.stations[ghentStationNumber]!;
    const ghent = worldAt(lon, lat);
    const ghentView = { cx: ghent.x, cy: ghent.y, zoom: 12 };

    const besideGhent = { x: WIDTH / 2 + 5, y: HEIGHT / 2 };

    expect(engine.hitTest(ghentView, WIDTH, HEIGHT, besideGhent.x, besideGhent.y))
      .toBe(ghentStationNumber);

    const sea = worldAt(2.4, 51.6);
    const seaView = { cx: sea.x, cy: sea.y, zoom: 12 };

    expect(engine.hitTest(seaView, WIDTH, HEIGHT, WIDTH / 2, HEIGHT / 2)).toBeNull();
  });

  it('fits stations in the view', async () => {
    const engine = await loadEngine();
    const view = engine.fit([stationNumberOf(engine, 'Oostende'), stationNumberOf(engine, 'Arlon')], WIDTH, HEIGHT, 40)!;

    expect(view.zoom).toBeGreaterThan(7);
    expect(view.cx).toBeCloseTo(worldAt(4.37, 50.5).x, 3);
    expect(engine.fit([], WIDTH, HEIGHT, 40)).toBeNull();
    expect(engine.fit([99_999], WIDTH, HEIGHT, 40)).toBeNull();
  });

  it('draws a highlight, and fades the layers without emphasis', async () => {
    const engine = await loadEngine();
    const layers = [layerOf(engine, 11, 'Oostende', 'Brugge'), layerOf(engine, 12, 'Arlon', 'Libramont')];

    expect(engine.setHighlight(layers)).toBe(0);

    const allStyles = [...stylesIn(engine.frame(COUNTRY_VIEW, WIDTH, HEIGHT))];
    expect(allStyles).toEqual(expect.arrayContaining([8, 11, 12]));

    engine.setEmphasis(1);
    const styles = stylesIn(engine.frame(COUNTRY_VIEW, WIDTH, HEIGHT));
    expect([styles.has(11), styles.has(31), styles.has(12)]).toEqual([false, true, true]);

    engine.setEmphasis(null);
    expect(stylesIn(engine.frame(COUNTRY_VIEW, WIDTH, HEIGHT)).has(31)).toBe(false);

    engine.setHighlight([]);
    expect(stylesIn(engine.frame(COUNTRY_VIEW, WIDTH, HEIGHT)).has(12)).toBe(false);
  });

  it('says so when the engine refuses a highlight, and then draws none', async () => {
    const engine = await loadEngine();
    engine.setHighlight([layerOf(engine, 10, 'Oostende', 'Brugge')]);

    expect(engine.setHighlight([layerOf(engine, 99, 'Oostende', 'Brugge')])).toBeNull();
    expect(stylesIn(engine.frame(COUNTRY_VIEW, WIDTH, HEIGHT)).has(10)).toBe(false);
  });
});

describe('after a crash', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('a trap restarts the engine and restores the highlight', async () => {
    const engine = await loadEngine();
    engine.setHighlight([layerOf(engine, 11, 'Oostende', 'Brugge'), layerOf(engine, 12, 'Arlon', 'Libramont')]);
    engine.setEmphasis(0);
    const frameBefore = engine.frame(COUNTRY_VIEW, WIDTH, HEIGHT).slice();
    expect(stylesIn(frameBefore).has(32)).toBe(true);

    trap();

    expect(engine.frame(COUNTRY_VIEW, WIDTH, HEIGHT)).toEqual(frameBefore);
    expect(instances).toHaveLength(2);
  });

  it.each<[string, (engine: MapEngine) => unknown]>([
    ['hitTest', (engine) => engine.hitTest(COUNTRY_VIEW, WIDTH, HEIGHT, 1, 1)],
    ['fit', (engine) => engine.fit([1], WIDTH, HEIGHT, 0)],
    ['setHighlight', (engine) => engine.setHighlight([])],
    ['setEmphasis', (engine) => engine.setEmphasis(null)],
  ])('%s restarts the engine too', async (_, call) => {
    const engine = await loadEngine();
    const expected = call(engine);
    trap();

    expect(call(engine)).toEqual(expected);
  });

  it('a second trap throws MapUnavailable', async () => {
    const engine = await loadEngine();
    trap();
    engine.frame(COUNTRY_VIEW, WIDTH, HEIGHT);
    trap();

    expect(() => engine.frame(COUNTRY_VIEW, WIDTH, HEIGHT)).toThrow(MapUnavailable);
    // And it stays that way.
    expect(() => engine.hitTest(COUNTRY_VIEW, WIDTH, HEIGHT, 1, 1)).toThrow(MapUnavailable);
    expect(() => engine.setHighlight([])).toThrow(MapUnavailable);
    expect(instances).toHaveLength(2);
  });

  it('gives up when the new instance does not start', async () => {
    const engine = await loadEngine();
    trap();

    WebAssembly.Instance = function BrokenInstance() {
      throw new WebAssembly.RuntimeError('unreachable');
    } as unknown as typeof WebAssembly.Instance;

    expect(() => engine.frame(COUNTRY_VIEW, WIDTH, HEIGHT)).toThrow(MapUnavailable);
  });
});

describe('loading fails with MapUnavailable when', () => {
  const replaceBy = (content: string) => () => new TextEncoder().encode(content).buffer;

  /** Moves one item to the other list, so that the total stays right. */
  const moveOneOutOf = (listName: 'towns' | 'stations') => (bytes: ArrayBuffer) => {
    const meta = JSON.parse(new TextDecoder().decode(bytes));
    const otherListName = listName === 'towns' ? 'stations' : 'towns';
    meta[listName].pop();
    meta[otherListName].push(meta[listName][0]);

    return replaceBy(JSON.stringify(meta))();
  };

  it.each<[string, (name: string) => Promise<ArrayBuffer>]>([
    ['a file is missing', () => Promise.reject(new Error('404'))],
    ['engine.wasm is a web page', readWithChange('engine.wasm', replaceBy('<!doctype html>'))],
    ['map.bin is a web page', readWithChange('map.bin', replaceBy('<!doctype html>1'))],
    ['map.bin is cut off', readWithChange('map.bin', (bytes) => bytes.slice(0, 4000))],
    ['map.bin is not whole words', readWithChange('map.bin', (bytes) => bytes.slice(0, 4001))],
    ['map-meta.json is a web page', readWithChange('map-meta.json', replaceBy('<!doctype html>'))],
    ['map-meta.json is something else', readWithChange('map-meta.json', replaceBy('{}'))],
    // The total is right, so the engine itself can't notice.
    ['a town is missing', readWithChange('map-meta.json', moveOneOutOf('towns'))],
    ['a station is missing', readWithChange('map-meta.json', moveOneOutOf('stations'))],
  ])('%s', async (_, readFile) => {
    await expect(loadEngine({ readFile })).rejects.toThrow(MapUnavailable);
  });

  it('the browser has no WebAssembly', async () => {
    vi.stubGlobal('WebAssembly', undefined);

    try {
      await expect(loadEngine()).rejects.toThrow(MapUnavailable);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
