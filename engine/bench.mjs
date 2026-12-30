// Times the built engine on the real map: `node engine/bench.mjs`. Exits with 1 when over a limit.
import { readFileSync } from 'node:fs';

const FRAME_LIMIT_MS = 8;
const HIGHLIGHT_LIMIT_MS = 50;
const [WIDTH, HEIGHT] = [1280, 800];

// Six journeys of ten stops, by station id: long lines, in both directions.
const JOURNEY_STATION_IDS = [
  // Oostende, Brugge, Gent, Brussels-South, -Central, -North, Leuven, Liège, Verviers, Welkenraedt
  ['8891702', '8891009', '8892007', '8814001', '8813003', '8812005', '8833001', '8841004', '8844008', '8844503'],
  // Arlon, Libramont, Namur, Brussels-North, -Central, -South, Gent, Brugge, Oostende, Brugge
  ['8866001', '8864501', '8863008', '8812005', '8813003', '8814001', '8892007', '8891009', '8891702', '8891009'],
  // Antwerp, Mechelen, Brussels-North, -Central, -South, Mons, Tournai, Kortrijk, Gent, Brugge
  ['8821006', '8822004', '8812005', '8813003', '8814001', '8881000', '8885001', '8896008', '8892007', '8891009'],
  // Genk, Hasselt, Leuven, Brussels-North, -Central, -South, Gent, Kortrijk, Tournai, Mons
  ['8831765', '8831005', '8833001', '8812005', '8813003', '8814001', '8892007', '8896008', '8885001', '8881000'],
  // Tournai, Mons, Charleroi, Namur, Liège, Hasselt, Leuven, Mechelen, Antwerp, Gent
  ['8885001', '8881000', '8872009', '8863008', '8841004', '8831005', '8833001', '8822004', '8821006', '8892007'],
  // Far apart, so that every search covers much of the country.
  ['8891702', '8866001', '8831765', '8885001', '8821006', '8866001', '8891009', '8844503', '8896008', '8863008'],
];

const readMapFile = (fileName) => (
  readFileSync(new URL(`../web/static/map/${fileName}`, import.meta.url))
);

const { instance } = await WebAssembly.instantiate(readMapFile('engine.wasm'), {});
const { __wasm_call_ctors: callConstructors, ...engine } = instance.exports;
callConstructors?.();

const print = (line) => process.stdout.write(`${line}\n`);

/** WebAssembly gives every 32-bit number as a signed one. */
// eslint-disable-next-line no-bitwise -- the only operator that reads the same bits as unsigned
const toUnsigned = (number) => number >>> 0;

/**
 * Copies 32-bit words into the engine's memory and returns [pointer, length]: the two arguments
 * that the engine takes for an array.
 */
function toArrayArguments(words) {
  const pointer = toUnsigned(engine.blood_alloc(Math.max(words.byteLength, 4), 16));
  if (!pointer) throw new Error('The engine is out of memory');

  const TypedArray = words.constructor;
  new TypedArray(engine.memory.buffer, pointer, words.length).set(words);

  return [pointer, words.length];
}

/** Calls a function many times. Gives the average, the first and the slowest time. */
function measure(callCount, call) {
  const durationsMs = Array.from({ length: callCount }, () => {
    const startMs = performance.now();
    call();

    return performance.now() - startMs;
  });

  return {
    firstMs: durationsMs[0],
    averageMs: durationsMs.reduce((sum, durationMs) => sum + durationMs, 0) / callCount,
    slowestMs: Math.max(...durationsMs),
  };
}

let isOverALimit = false;

/** The slowest call counts, so one slow frame is not hidden by fast ones. */
function report(name, { firstMs, averageMs, slowestMs }, limitMs) {
  const isFastEnough = slowestMs < limitMs;
  isOverALimit ||= !isFastEnough;

  const inMs = (durationMs) => `${durationMs.toFixed(2)} ms`;
  print(`${isFastEnough ? 'ok  ' : 'OVER'} ${name}: average ${inMs(averageMs)}, first ${inMs(firstMs)}, slowest ${inMs(slowestMs)} (limit ${limitMs} ms)`);
}

const meta = JSON.parse(readMapFile('map-meta.json'));
const labels = [...meta.towns, ...meta.stations.map((station) => station.name)];

const labelWidthsArguments = toArrayArguments(
  Float32Array.from(labels, (label) => label.length * 6.5),
);

const mapFile = readMapFile('map.bin');
const mapBytes = mapFile.buffer.slice(mapFile.byteOffset, mapFile.byteOffset + mapFile.length);
const mapWordsArguments = toArrayArguments(new Uint32Array(mapBytes));

// The engine reads the same words both as integers and as floats.
const handle = engine.eng_init(...mapWordsArguments, ...mapWordsArguments, ...labelWidthsArguments);
if (handle === 0n) throw new Error('The engine refused map.bin');

function stationNumberOf(shortId) {
  const stationNumber = meta.stations.findIndex(({ id }) => Number(id) === Number(shortId));
  if (stationNumber < 0) throw new Error(`No station ${shortId}`);

  return stationNumber;
}

// The words of a layer: its style, the number of legs, and for the one leg whether it may use
// restricted track, the number of stops and the stops.
const FIRST_JOURNEY_STYLE = 11;

const layers = JOURNEY_STATION_IDS.map((stationIds, i) => {
  const stationNumbers = stationIds.map(stationNumberOf);
  return [FIRST_JOURNEY_STYLE + i, 1, 0, stationNumbers.length, ...stationNumbers];
});

const highlightWordsArguments = toArrayArguments(
  Uint32Array.from([layers.length, ...layers.flat()]),
);

function setHighlight() {
  const missingPathCount = toUnsigned(engine.eng_set_highlight(handle, ...highlightWordsArguments));
  if (missingPathCount !== 0) throw new Error(`${missingPathCount} stop pairs without a path`);
}

/** The place of a latitude on the Web Mercator square: 0 in the north, 1 in the south. */
const mercatorY = (lat) => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2;

const drawListArguments = toArrayArguments(new Float32Array(400_000));
let drawnWordCount = 0;

function drawFrame({ lon, lat, zoom }) {
  const cx = (lon + 180) / 360;
  const cy = mercatorY(lat);

  drawnWordCount = toUnsigned(
    engine.eng_frame(handle, cx, cy, zoom, WIDTH, HEIGHT, ...drawListArguments),
  );

  if (drawnWordCount === 0 || drawnWordCount === 0xffffffff) throw new Error('No frame');
}

const COUNTRY_VIEW = { lon: 4.45, lat: 50.5, zoom: 7.5 };
const BRUSSELS_VIEW = { lon: 4.36, lat: 50.85, zoom: 12 };

report('country, zoom 7.5', measure(100, () => drawFrame(COUNTRY_VIEW)), FRAME_LIMIT_MS);
report('eng_set_highlight, 6 journeys of 10 stops', measure(50, setHighlight), HIGHLIGHT_LIMIT_MS);

report('country with 6 journeys, zoom 7.5', measure(100, () => drawFrame(COUNTRY_VIEW)), FRAME_LIMIT_MS);
print(`     ${drawnWordCount} words`);

report('Brussels with 6 journeys, zoom 12', measure(100, () => drawFrame(BRUSSELS_VIEW)), FRAME_LIMIT_MS);
print(`     ${drawnWordCount} words`);

process.exitCode = isOverALimit ? 1 : 0;
