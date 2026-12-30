// Times the built engine on the real map: `node engine/bench.mjs`. Exits with 1 when over a limit.
import { readFileSync } from 'node:fs';

const FRAME_LIMIT_MS = 8;
const HIGHLIGHT_LIMIT_MS = 50;
const [WIDTH, HEIGHT] = [1280, 800];

// Six journeys of ten stops, by station id: long lines, in both directions.
const JOURNEYS = [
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

const map = (file) => readFileSync(new URL(`../web/static/map/${file}`, import.meta.url));
const { instance } = await WebAssembly.instantiate(map('engine.wasm'), {});
const { __wasm_call_ctors: callConstructors, ...engine } = instance.exports;
callConstructors?.();

const print = (line) => process.stdout.write(`${line}\n`);

/** WebAssembly gives every 32-bit number as a signed one. */
// eslint-disable-next-line no-bitwise -- the only operator that reads the same bits as unsigned
const toUnsigned = (number) => number >>> 0;

/** Copies 32-bit words into the engine's memory and returns [pointer, length]: a slice argument. */
function slice(words) {
  const pointer = toUnsigned(engine.blood_alloc(Math.max(words.byteLength, 4), 16));
  if (!pointer) throw new Error('The engine is out of memory');
  const Words = words.constructor;
  new Words(engine.memory.buffer, pointer, words.length).set(words);
  return [pointer, words.length];
}

/** The average time of a call in milliseconds, and that of the first and the slowest one. */
function time(runs, call) {
  const times = Array.from({ length: runs }, () => {
    const start = performance.now();
    call();
    return performance.now() - start;
  });
  return {
    first: times[0],
    average: times.reduce((sum, duration) => sum + duration, 0) / runs,
    slowest: Math.max(...times),
  };
}

let failed = false;
/** The slowest call counts, so one slow frame is not hidden by fast ones. */
function report(name, { first, average, slowest }, limit) {
  const ok = slowest < limit;
  failed ||= !ok;
  const ms = (duration) => `${duration.toFixed(2)} ms`;
  print(`${ok ? 'ok  ' : 'OVER'} ${name}: average ${ms(average)}, first ${ms(first)}, slowest ${ms(slowest)} (limit ${limit} ms)`);
}

const meta = JSON.parse(map('map-meta.json'));
const labels = [...meta.towns, ...meta.stations.map((station) => station.name)];
const file = map('map.bin');
const words = slice(
  new Uint32Array(file.buffer.slice(file.byteOffset, file.byteOffset + file.length)),
);
const labelWidths = slice(Float32Array.from(labels, (label) => label.length * 6.5));
const handle = engine.eng_init(...words, ...words, ...labelWidths);
if (handle === 0n) throw new Error('The engine refused map.bin');

const layers = JOURNEYS.map((ids, i) => {
  const stops = ids.map((id) => {
    const index = meta.stations.findIndex((station) => Number(station.id) === Number(id));
    if (index < 0) throw new Error(`No station ${id}`);
    return index;
  });
  return [11 + i, 1, 0, stops.length, ...stops];
});
const highlight = slice(Uint32Array.from([layers.length, ...layers.flat()]));
const out = slice(new Float32Array(400_000));

const y = (lat) => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2;
let written = 0;
function frame(zoom, lon, lat) {
  written = toUnsigned(
    engine.eng_frame(handle, (lon + 180) / 360, y(lat), zoom, WIDTH, HEIGHT, ...out),
  );
  if (written === 0 || written === 0xffffffff) throw new Error('No frame');
}

report('country, zoom 7.5', time(100, () => frame(7.5, 4.45, 50.5)), FRAME_LIMIT_MS);
report(
  'eng_set_highlight, 6 journeys of 10 stops',
  time(50, () => {
    const missing = toUnsigned(engine.eng_set_highlight(handle, ...highlight));
    if (missing !== 0) throw new Error(`${missing} stop pairs without a path`);
  }),
  HIGHLIGHT_LIMIT_MS,
);
report('country with 6 journeys, zoom 7.5', time(100, () => frame(7.5, 4.45, 50.5)), FRAME_LIMIT_MS);
print(`     ${written} words`);
report('Brussels with 6 journeys, zoom 12', time(100, () => frame(12, 4.36, 50.85)), FRAME_LIMIT_MS);
print(`     ${written} words`);
process.exitCode = failed ? 1 : 0;
