import { readFileSync } from 'node:fs';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { MapEngine, type HighlightLayer } from './engine.ts';
import MapUnavailable from './map-unavailable.ts';
import { fitBelgium, worldAt } from './view.ts';

const [W, H] = [1280, 800];
const COUNTRY = fitBelgium({ w: W, h: H });

/** The real file, as fetch would give it. */
const file = (name: string): ArrayBuffer => {
  const bytes = readFileSync(new URL(`../../../static/map/${name}`, import.meta.url));
  return new Uint8Array(bytes).buffer;
};
const read = async (name: string) => file(name);
const measure = (text: string) => text.length * 6.5;
const load = (options = {}) => MapEngine.load({ read, measure, ...options });

/** A file with something changed; the others stay real. */
const readWith = (
  changed: string,
  change: (bytes: ArrayBuffer) => ArrayBuffer,
) => async (name: string) => (name === changed ? change(file(name)) : file(name));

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
  type SetHighlight = (hd: bigint, at: number, length: number) => number;
  const setHighlight = instance.exports.eng_set_highlight as SetHighlight;
  expect(() => setHighlight(0n, 0, 5)).toThrow(WebAssembly.RuntimeError);
}

const memory = () => (instances.at(-1)!.exports.memory as WebAssembly.Memory).buffer.byteLength;

/** The styles of all commands in a draw list. */
function styles(list: Float32Array): Set<number> {
  const found = new Set<number>();
  for (let at = 0; at < list.length;) {
    const command = list[at]!;
    found.add(list[at + 1]!);
    at += command === 2 || command === 3 ? 5 : 3 + 2 * list[at + 2]!;
  }
  return found;
}

function station(engine: MapEngine, name: string): number {
  const index = engine.stations.findIndex((s) => s.name === name);
  expect(index, name).toBeGreaterThanOrEqual(0);
  return index;
}

function layer(engine: MapEngine, style: number, ...names: string[]): HighlightLayer {
  const stations = names.map((name) => station(engine, name));
  return { style, legs: [{ allowRestricted: false, stations }] };
}

describe('MapEngine', () => {
  it('loads and returns a non-empty frame for Belgium', async () => {
    const engine = await load();
    const list = engine.frame(COUNTRY, W, H);
    expect(list.length).toBeGreaterThan(10_000);
    expect([...styles(list)].sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(engine.labels).toHaveLength(engine.stations.length + 373);
    expect(engine.labels[373]).toBe(engine.stations[0]!.name);
  });

  it('a too-small buffer is doubled and retried', async () => {
    const list = (await load()).frame(COUNTRY, W, H).slice();
    const small = await load({ frameWords: 16 });
    expect(small.frame(COUNTRY, W, H)).toEqual(list);
    expect(instances).toHaveLength(2); // one each: growing is not a restart
  });

  it('memory stays the same over thousands of frames and other calls', async () => {
    const engine = await load();
    const layers = [layer(engine, 11, 'Oostende', 'Liège-Guillemins'), layer(engine, 12, 'Arlon', 'Namur')];
    const round = (i: number) => {
      engine.frame({ ...COUNTRY, zoom: 7 + (i % 70) / 10 }, W, H);
      engine.hitTest(COUNTRY, W, H, i % W, 300);
      engine.fit([1, 2, 3], W, H, 40);
      if (i % 50 === 0) engine.setHighlight(layers);
    };
    for (let i = 0; i < 100; i += 1) round(i);
    const before = memory();
    for (let i = 0; i < 5000; i += 1) round(i);
    expect(memory()).toBe(before);
  }, 60_000); // takes about 4 s, and longer on a busy machine

  it('finds the station at a point', async () => {
    const engine = await load();
    const ghent = station(engine, 'Ghent-Sint-Pieters');
    const { lon, lat } = engine.stations[ghent]!;
    const { x: cx, y: cy } = worldAt(lon, lat);
    expect(engine.hitTest({ cx, cy, zoom: 12 }, W, H, W / 2 + 5, H / 2)).toBe(ghent);
    const sea = worldAt(2.4, 51.6);
    expect(engine.hitTest({ cx: sea.x, cy: sea.y, zoom: 12 }, W, H, W / 2, H / 2)).toBeNull();
  });

  it('fits stations in the view', async () => {
    const engine = await load();
    const view = engine.fit([station(engine, 'Oostende'), station(engine, 'Arlon')], W, H, 40)!;
    expect(view.zoom).toBeGreaterThan(7);
    expect(view.cx).toBeCloseTo(worldAt(4.37, 50.5).x, 3);
    expect(engine.fit([], W, H, 40)).toBeNull();
    expect(engine.fit([99_999], W, H, 40)).toBeNull();
  });

  it('draws a highlight, and fades the layers without emphasis', async () => {
    const engine = await load();
    const layers = [layer(engine, 11, 'Oostende', 'Brugge'), layer(engine, 12, 'Arlon', 'Libramont')];
    expect(engine.setHighlight(layers)).toBe(0);
    expect([...styles(engine.frame(COUNTRY, W, H))]).toEqual(expect.arrayContaining([8, 11, 12]));
    engine.setEmphasis(1);
    const faded = styles(engine.frame(COUNTRY, W, H));
    expect([faded.has(11), faded.has(31), faded.has(12)]).toEqual([false, true, true]);
    engine.setEmphasis(null);
    expect(styles(engine.frame(COUNTRY, W, H)).has(31)).toBe(false);
    engine.setHighlight([]);
    expect(styles(engine.frame(COUNTRY, W, H)).has(12)).toBe(false);
  });

  it('says so when the engine refuses a highlight, and then draws none', async () => {
    const engine = await load();
    engine.setHighlight([layer(engine, 10, 'Oostende', 'Brugge')]);
    expect(engine.setHighlight([layer(engine, 99, 'Oostende', 'Brugge')])).toBeNull();
    expect(styles(engine.frame(COUNTRY, W, H)).has(10)).toBe(false);
  });
});

describe('after a crash', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('a trap restarts the engine and restores the highlight', async () => {
    const engine = await load();
    engine.setHighlight([layer(engine, 11, 'Oostende', 'Brugge'), layer(engine, 12, 'Arlon', 'Libramont')]);
    engine.setEmphasis(0);
    const before = engine.frame(COUNTRY, W, H).slice();
    expect(styles(before).has(32)).toBe(true);
    trap();
    expect(engine.frame(COUNTRY, W, H)).toEqual(before);
    expect(instances).toHaveLength(2);
  });

  it.each<[string, (engine: MapEngine) => unknown]>([
    ['hitTest', (engine) => engine.hitTest(COUNTRY, W, H, 1, 1)],
    ['fit', (engine) => engine.fit([1], W, H, 0)],
    ['setHighlight', (engine) => engine.setHighlight([])],
    ['setEmphasis', (engine) => engine.setEmphasis(null)],
  ])('%s restarts the engine too', async (_, call) => {
    const engine = await load();
    const expected = call(engine);
    trap();
    expect(call(engine)).toEqual(expected);
  });

  it('a second trap throws MapUnavailable', async () => {
    const engine = await load();
    trap();
    engine.frame(COUNTRY, W, H);
    trap();
    expect(() => engine.frame(COUNTRY, W, H)).toThrow(MapUnavailable);
    // And it stays that way.
    expect(() => engine.hitTest(COUNTRY, W, H, 1, 1)).toThrow(MapUnavailable);
    expect(() => engine.setHighlight([])).toThrow(MapUnavailable);
    expect(instances).toHaveLength(2);
  });

  it('gives up when the new instance does not start', async () => {
    const engine = await load();
    trap();
    WebAssembly.Instance = function BrokenInstance() {
      throw new WebAssembly.RuntimeError('unreachable');
    } as unknown as typeof WebAssembly.Instance;
    expect(() => engine.frame(COUNTRY, W, H)).toThrow(MapUnavailable);
  });
});

describe('loading fails with MapUnavailable when', () => {
  const text = (content: string) => () => new TextEncoder().encode(content).buffer;
  const without = (list: 'towns' | 'stations') => (bytes: ArrayBuffer) => {
    const meta = JSON.parse(new TextDecoder().decode(bytes));
    meta[list].pop();
    meta[list === 'towns' ? 'stations' : 'towns'].push(meta[list][0]);
    return text(JSON.stringify(meta))();
  };

  it.each<[string, (name: string) => Promise<ArrayBuffer>]>([
    ['a file is missing', () => Promise.reject(new Error('404'))],
    ['engine.wasm is a web page', readWith('engine.wasm', text('<!doctype html>'))],
    ['map.bin is a web page', readWith('map.bin', text('<!doctype html>1'))],
    ['map.bin is cut off', readWith('map.bin', (bytes) => bytes.slice(0, 4000))],
    ['map.bin is not whole words', readWith('map.bin', (bytes) => bytes.slice(0, 4001))],
    ['map-meta.json is a web page', readWith('map-meta.json', text('<!doctype html>'))],
    ['map-meta.json is something else', readWith('map-meta.json', text('{}'))],
    // The total is right, so the engine itself can't notice.
    ['a town is missing', readWith('map-meta.json', without('towns'))],
    ['a station is missing', readWith('map-meta.json', without('stations'))],
  ])('%s', async (_, broken) => {
    await expect(load({ read: broken })).rejects.toThrow(MapUnavailable);
  });

  it('the browser has no WebAssembly', async () => {
    vi.stubGlobal('WebAssembly', undefined);
    try {
      await expect(load()).rejects.toThrow(MapUnavailable);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
